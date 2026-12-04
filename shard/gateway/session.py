# -*- coding: utf-8 -*-
"""gateway.session —— 常驻会话传输（host 侧）。

按 .blend 维护一个常驻 Blender 进程池：
  - 首次调用时 `blender --background [<blend>] --python session_driver.py` 拉起；
  - 之后用 JSON-lines + 请求 id 复用同一进程（省掉每次几秒的启动）；
  - 真档（非 "new"）在会话期间持锁，close 时释放。长任务（拟合）期间同一档的
    其它调用会等锁直到各自超时 —— 这是“同一 .blend 只能有一个 Blender 在写”的
    既定语义，不是死锁；不要删锁文件。
  - 崩溃/超时 → 进程标记死亡并清理，调用方拿到 ok=False 的信封。

并发约定：
  - 同一个会话的请求串行执行（Blender 一次只跑一个 op）；多个调用方并发
    进来时排队，不会互相吞掉回复；
  - 不同 .blend 的会话各自启动，互不阻塞。

对上层仍是一份信封：{ok, op, result, error, traceback, pid, duration_ms}。
"""

import atexit
import collections
import json
import os
import queue
import subprocess
import threading
import time

from . import config, lock as _flock

_PREFIX = "@@GW@@"
_SESSIONS = {}
_MU = threading.Lock()


def _shard_root():
    return os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def _driver_path():
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), "session_driver.py")


def _session_key(blend):
    text = "" if blend is None else str(blend).strip()
    if not text or text.lower() == "new":
        return "__new__"
    return os.path.normcase(os.path.abspath(text))


class _Session:
    def __init__(self, blend, cwd, startup_timeout):
        exe = config.blender_exe()
        if not exe:
            raise RuntimeError(
                "找不到 blender.exe（在 py_environment.json 里配好，或设 BLENDER_EXE）"
            )

        self.key = _session_key(blend)
        self.cwd = cwd
        self.lock_path = None
        self.proc = None
        self.pid = None
        self.alive = False
        self._ready = {}
        self._q = queue.Queue()
        self._logs = collections.deque(maxlen=200)
        self._next_id = 0
        self._req_lock = threading.Lock()

        cmd = [exe, "--background"]
        blend_path = None
        if self.key != "__new__":
            blend_path = os.path.abspath(str(blend))
            cmd.append(blend_path)
        cmd += ["--python", _driver_path()]

        if blend_path and os.path.isfile(blend_path):
            self.lock_path, lock_err = _flock.acquire(blend_path, startup_timeout)
            if lock_err:
                raise RuntimeError(lock_err)

        env = dict(os.environ)
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUNBUFFERED"] = "1"
        env["GATEWAY_SESSION_SYS_PATH"] = _shard_root()

        try:
            self.proc = subprocess.Popen(
                cmd,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                cwd=cwd or None,
                env=env,
            )
            self.pid = self.proc.pid
            self.alive = True
            threading.Thread(target=self._read_stdout, daemon=True).start()
            threading.Thread(target=self._read_stderr, daemon=True).start()
            self._wait_ready(startup_timeout)
        except BaseException:
            self._kill()
            raise

    # -- 管道读取 --------------------------------------------------------
    def _read_stdout(self):
        try:
            for raw in self.proc.stdout:
                line = raw.decode("utf-8", errors="replace").strip()
                if not line or not line.startswith(_PREFIX):
                    continue
                try:
                    payload = json.loads(line[len(_PREFIX):].strip())
                except ValueError:
                    continue
                self._q.put(payload)
        except Exception:
            pass
        finally:
            self._q.put(None)  # EOF 哨兵

    def _read_stderr(self):
        try:
            for raw in self.proc.stderr:
                line = raw.decode("utf-8", errors="replace").rstrip()
                if line:
                    self._logs.append(line)
        except Exception:
            pass

    def _wait_ready(self, timeout):
        deadline = time.monotonic() + max(float(timeout), 1.0)
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise TimeoutError("会话启动超时（%.0fs）%s" % (timeout, self._log_tail()))
            try:
                item = self._q.get(timeout=remaining)
            except queue.Empty:
                raise TimeoutError("会话启动超时（%.0fs）%s" % (timeout, self._log_tail()))
            if item is None:
                raise RuntimeError("会话进程启动即退出%s" % self._log_tail())
            if item.get("op") == "ready":
                if not item.get("ok"):
                    raise RuntimeError(item.get("error") or "会话初始化失败")
                self._ready = item.get("result") or {}
                return

    def _log_tail(self):
        tail = "\n".join(list(self._logs)[-8:])
        return ("\n[blender log]\n" + tail) if tail else ""

    # -- 请求/回复 -------------------------------------------------------
    def request(self, op, args, timeout):
        # 同一个 Blender 一次只能跑一个 op：串行化，避免两个调用方抢同一条回复。
        with self._req_lock:
            return self._request(op, args, timeout)

    def _request(self, op, args, timeout):
        if not self.alive or self.proc.poll() is not None:
            raise RuntimeError("会话已结束" + self._log_tail())
        self._next_id += 1
        rid = self._next_id
        line = json.dumps({"id": rid, "op": op, "args": args or {}},
                          ensure_ascii=False) + "\n"
        try:
            self.proc.stdin.write(line.encode("utf-8"))
            self.proc.stdin.flush()
        except Exception as exc:
            self._kill()
            raise RuntimeError("写入会话失败：%s%s" % (exc, self._log_tail()))

        deadline = time.monotonic() + max(float(timeout), 1.0)
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                self._kill()
                raise TimeoutError("op=%s 超时（%.0fs）%s" % (op, timeout, self._log_tail()))
            try:
                item = self._q.get(timeout=remaining)
            except queue.Empty:
                self._kill()
                raise TimeoutError("op=%s 超时（%.0fs）%s" % (op, timeout, self._log_tail()))
            if item is None:
                self.alive = False
                raise RuntimeError("会话进程已退出%s" % self._log_tail())
            if item.get("id") == rid:
                return item
            # 其它消息（迟到的回复等）忽略

    def close(self):
        # 尽量等当前请求跑完再发 bye，避免和请求行在 stdin 上交错；
        # 等太久（请求卡住）就直接杀，别拖住退出。
        if self._req_lock.acquire(timeout=5):
            try:
                if self.proc is not None and self.alive:
                    try:
                        self.proc.stdin.write(
                            (json.dumps({"op": "bye"}) + "\n").encode("utf-8")
                        )
                        self.proc.stdin.flush()
                        self.proc.wait(timeout=5)
                    except Exception:
                        pass
            finally:
                self._req_lock.release()
        self._kill()

    def _kill(self):
        self.alive = False
        if self.proc is not None:
            try:
                if self.proc.poll() is None:
                    self.proc.terminate()
                    try:
                        self.proc.wait(timeout=5)
                    except Exception:
                        self.proc.kill()
            except Exception:
                pass
        if self.lock_path:
            _flock.release(self.lock_path)
            self.lock_path = None


# -- 会话池 --------------------------------------------------------------
_START_LOCKS = {}


def _live_session(key):
    with _MU:
        sess = _SESSIONS.get(key)
    if sess is not None and sess.alive and sess.proc.poll() is None:
        return sess
    return None


def _start_lock(key):
    """每个 blend 一把启动锁：同一档只允许一个线程拉起 Blender。"""
    with _MU:
        lk = _START_LOCKS.get(key)
        if lk is None:
            lk = _START_LOCKS[key] = threading.Lock()
        return lk


def _get_or_open(blend, cwd, startup_timeout):
    key = _session_key(blend)
    sess = _live_session(key)
    if sess is not None:
        return sess

    # 启动过程（含等 .blend 锁）放在全局 _MU 之外：不同 blend 并行拉起，互不阻塞。
    with _start_lock(key):
        sess = _live_session(key)
        if sess is not None:
            return sess
        with _MU:
            dead = _SESSIONS.pop(key, None)
        if dead is not None:
            dead._kill()
        sess = _Session(blend, cwd, startup_timeout)
        with _MU:
            _SESSIONS[key] = sess
        return sess


def call(blend=None, *, op, args=None, timeout=120, cwd=None, startup_timeout=60):
    """在常驻会话里调一次 op，返回信封 dict（任何情况下都不抛异常）。"""
    started = time.monotonic()
    try:
        sess = _get_or_open(blend, cwd, startup_timeout)
        payload = sess.request(op, args or {}, timeout)
        channel_ok = bool(payload.get("ok"))
        result = payload.get("result")
        # 与一次性钩子同一套语义：钩子返回 dict 里显式 ok=false 时，业务判失败。
        ok = channel_ok and not (
            isinstance(result, dict) and result.get("ok") is False
        )
        return {
            "ok": ok,
            "channel_ok": channel_ok,
            "op": op,
            "result": result,
            "error": payload.get("error"),
            "traceback": payload.get("traceback"),
            "pid": sess.pid,
            "duration_ms": int((time.monotonic() - started) * 1000),
        }
    except (KeyboardInterrupt, SystemExit):
        raise
    except BaseException as exc:
        return {
            "ok": False,
            "channel_ok": False,
            "op": op,
            "result": None,
            "error": "ERROR: 会话调用失败（%s）：%s" % (type(exc).__name__, exc),
            "traceback": None,
            "pid": None,
            "duration_ms": int((time.monotonic() - started) * 1000),
        }


def is_alive(blend=None):
    """该 blend 的会话是否仍在运行。"""
    key = _session_key(blend)
    with _MU:
        sess = _SESSIONS.get(key)
    return bool(sess is not None and sess.alive and sess.proc.poll() is None)


def close(blend=None):
    key = _session_key(blend)
    with _MU:
        sess = _SESSIONS.pop(key, None)
    if sess is not None:
        sess.close()


def close_all():
    with _MU:
        items = list(_SESSIONS.items())
        _SESSIONS.clear()
    for _, sess in items:
        try:
            sess.close()
        except Exception:
            pass


atexit.register(close_all)
