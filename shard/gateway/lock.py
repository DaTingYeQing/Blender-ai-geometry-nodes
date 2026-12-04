# -*- coding: utf-8 -*-
"""gateway.lock —— 同一个 .blend 的串行化锁（防止并发请求互相覆盖）。

陈旧锁的判定看锁文件里记的 pid：进程活着就一直等（长任务持锁再久也不抢），
进程死了立刻接管。只有读不出 pid 的瞬间（旧格式 / 刚创建还没写入）才退回按
mtime 判断。
"""

import hashlib
import os
import sys
import tempfile
import time


def _read_pid(lock_path):
    """读锁文件里记录的 pid；读不出或不是数字返回 None。"""
    try:
        with open(lock_path, "r", encoding="ascii", errors="ignore") as f:
            text = f.read().strip()
        return int(text) if text else None
    except (OSError, ValueError):
        return None


def _pid_alive(pid):
    """进程还活着返回 True。拿不到权限也当活着 —— 宁可不抢锁，也不能双开写同一档。"""
    if not pid or pid <= 0:
        return False
    try:
        os.kill(pid, 0)
        return True
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    except OSError:
        # Windows 上进程不存在时 OpenProcess 抛的是普通 OSError，不是 ProcessLookupError
        return False


def acquire(blend_path, timeout):
    """给目标档加锁。返回 (锁文件路径, None) 或 (None, 错误信息)。"""
    key = os.path.normcase(os.path.abspath(blend_path))
    digest = hashlib.md5(key.encode("utf-8")).hexdigest()
    lock_path = os.path.join(
        tempfile.gettempdir(), "gateway_" + digest + ".lock"
    )
    warn_pending = True
    deadline = time.monotonic() + max(int(timeout), 1)

    while True:
        try:
            fd = os.open(lock_path, os.O_CREAT | os.O_EXCL | os.O_WRONLY)
            try:
                os.write(fd, str(os.getpid()).encode("ascii"))
            finally:
                os.close(fd)
            return lock_path, None
        except FileExistsError:
            pid = _read_pid(lock_path)
            if pid is not None:
                # 有 pid 就以进程存活为准：活着就等，死了立刻接管。
                stale = not _pid_alive(pid)
                why = "持有进程 %s 已退出" % pid
            else:
                # 读不出 pid（旧格式 / 刚创建还没写入）：退回按 mtime 判断。
                try:
                    age = time.time() - os.path.getmtime(lock_path)
                except OSError:
                    age = 0
                stale = age > timeout * 2
                why = "超过 %.0f 秒未更新" % (timeout * 2)

            if stale:
                if warn_pending:
                    sys.stderr.write(
                        "[gateway] 检测到陈旧锁（%s），强制接管：%s\n"
                        % (why, lock_path)
                    )
                    warn_pending = False
                # 接管前先确认锁文件里还是刚才那个死 pid：另一个等待者可能已经
                # 接管并重建了新锁，直接 remove 会误删别人的活锁（双开风险）。
                if pid is not None:
                    current = _read_pid(lock_path)
                    if current is not None and current != pid:
                        continue  # 锁已换主，回到等待循环按新持有者重新判断
                try:
                    os.remove(lock_path)
                except OSError:
                    pass
                continue

            if time.monotonic() >= deadline:
                owner = _read_pid(lock_path)
                who = ("持有进程 pid=%s" % owner) if owner is not None else "持有进程未知"
                return None, (
                    "ERROR: 工作档正被占用（%s），等待超过 %.0f 秒仍拿不到锁。\n"
                    "长任务（如拟合）会在整个会话期间持锁；请等它结束后再试，"
                    "不要删锁文件。" % (who, timeout)
                )
            time.sleep(0.05)
        except OSError as exc:
            return None, "ERROR: 无法创建锁文件 %s：%s" % (lock_path, exc)


def release(lock_path):
    """释放锁；出错也无所谓，别影响主流程。"""
    if not lock_path:
        return
    try:
        os.remove(lock_path)
    except OSError:
        pass
