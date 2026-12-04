# -*- coding: utf-8 -*-
"""gateway.host —— 一次性子进程传输层（把请求送进 Blender，把结果收回来）。

这是 host 侧 gateway 的核心：找 blender.exe、定工作档、加锁、写 driver+job、
spawn blender、按字节收输出并逐行解码、算 ok。常驻会话（P2）会作为另一种 transport
接进来，但对外仍是同一份 contract 信封。

对外只有 run(...)，保证任何情况下都不抛异常（KeyboardInterrupt / SystemExit 除外）。
"""

import json
import math
import os
import shutil
import subprocess
import tempfile
import time
import traceback

from . import config, lock, state
from .contract import (
    TRACEBACK_MARKER, business_ok, empty_result, extract_result, fail, is_ok,
)
from .driver import DRIVER_SOURCE


# ============================================================================
# 输出解码（按字节收，逐行判断编码，解决中英混排乱码）
# ============================================================================
def _decode_one_line(raw: bytes) -> str:
    """解一行：先按 utf-8，再按 gbk，再兜底 utf-8 replace。"""
    for enc in ("utf-8", "gbk"):
        try:
            return raw.decode(enc)
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def _decode_stream(data: bytes) -> str:
    """把一坨字节解码成文字，顺手把 Windows 的 \\r\\n 收成 \\n。

    先用整块试 utf-8、再试 gbk（绝大多数情况一步到位，不会逐行猜错）；
    两种都失败（中英/多编码混排）才退回逐行判断。
    """
    if not data:
        return ""
    for enc in ("utf-8", "gbk"):
        try:
            return data.decode(enc).replace("\r\n", "\n").replace("\r", "\n")
        except UnicodeDecodeError:
            continue
    out = []
    for line in data.split(b"\n"):
        if line.endswith(b"\r"):
            line = line[:-1]
        out.append(_decode_one_line(line))
    return "\n".join(out)


def _extract_traceback(stderr: str):
    """从 stderr 里抠出 Traceback 那一段；没有就返回 None。"""
    if not stderr or TRACEBACK_MARKER not in stderr:
        return None
    idx = stderr.find(TRACEBACK_MARKER)
    return stderr[idx:].strip()


def _read_meta(path):
    """读 driver 写的结构化运行元信息；没有或坏掉返回 None。"""
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else None
    except (OSError, ValueError):
        return None


# ============================================================================
# 找 blender.exe
# ============================================================================
def _resolve_blender_exe():
    """返回 (blender.exe 路径, 错误信息)。找不到时给出友好指引。"""
    exe = config.blender_exe()
    if exe:
        return exe, None
    where = config.env_json_path() or "(没找到 py_environment.json)"
    return None, (
        "ERROR: 找不到 blender.exe 的路径。\n"
        "请在 py_environment.json 里配好 blender.exe（或临时设 BLENDER_EXE 环境变量）。\n"
        "地址簿：%s" % where
    )


# ============================================================================
# 参数规整（把外面递进来的脏值挡在门口，保证 run() 不抛异常）
# ============================================================================
def _coerce_timeout(timeout):
    """把 timeout 规整成 ≥ 1 的秒数（float）。不合法返回 (None, 错误信息)。"""
    if timeout is None:
        return 120.0, None
    if isinstance(timeout, bool):
        return None, "ERROR: timeout 需要是数字，收到的是 %s" % type(timeout).__name__
    if isinstance(timeout, (int, float)):
        val = float(timeout)
        shown = timeout
    elif isinstance(timeout, str):
        try:
            val = float(timeout.strip())
        except ValueError:
            return None, "ERROR: timeout 需要是数字，收到的是 %r" % timeout
        shown = timeout.strip()
    else:
        return None, "ERROR: timeout 需要是数字，收到的是 %s" % type(timeout).__name__
    if not math.isfinite(val) or val < 1.0:
        return None, (
            "ERROR: timeout 需要 ≥ 1 的秒数（收到 %s）；"
            "要更长时间请直接给更大的秒数" % shown
        )
    return val, None


def _coerce_script_args(script_args):
    """把 script_args 规整成 list[str]。不合法返回 (None, 错误信息)。"""
    if script_args is None:
        return [], None
    if isinstance(script_args, (str, bytes)):
        return None, (
            "ERROR: script_args 需要是一个字符串列表，收到的是 %s。"
            "如果要传单个参数，请写成 [\"参数\"]" % type(script_args).__name__
        )
    if isinstance(script_args, (list, tuple)):
        out = []
        for item in script_args:
            if isinstance(item, str):
                out.append(item)
            elif isinstance(item, os.PathLike):
                out.append(os.fspath(item))
            elif item is None:
                out.append("")
            else:
                out.append(str(item))
        return out, None
    return None, (
        "ERROR: script_args 需要是一个字符串列表，收到的是 %s"
        % type(script_args).__name__
    )


def _coerce_path_value(value, name):
    """把路径类参数规整成 str。None 原样放行；其它类型一律返回错误，不抛异常。"""
    if value is None:
        return None, None
    if isinstance(value, bool):
        return None, "ERROR: %s 需要是路径字符串，收到的是布尔值" % name
    if isinstance(value, str):
        return value, None
    if isinstance(value, os.PathLike):
        try:
            return os.fspath(value), None
        except TypeError:
            return None, (
                "ERROR: %s 需要是路径字符串，收到的是 %s"
                % (name, type(value).__name__)
            )
    return None, (
        "ERROR: %s 需要是路径字符串，收到的是 %s" % (name, type(value).__name__)
    )


# ============================================================================
# 核心入口 run()
# ============================================================================
def run(code=None, *, script=None, blend=None, save=None,
        cwd=None, state_path=None, timeout=120, script_args=None) -> dict:
    """让 Blender 后台跑一段代码/一个脚本，把结果作为 dict 返回。

    参数：
      code        要执行的 Python 代码字符串（与 script 二选一）。
      script      要执行的 .py 脚本路径（与 code 二选一）。
      blend       要打开的 .blend 路径、"new"（空场景）或 None（读工作档）。
      save        存到的路径、False/"no"（不存）或 None（默认存回工作档）。
      cwd         Blender 子进程的工作目录；终端模式下也用于找 state（Pi Flow 内忽略）。
      state_path  直接指定 workflow_state.json 路径（优先于 flow / 工作区查找）。
      timeout     超时秒数，默认 120。接受 int / float / 纯数字字符串。
      script_args 传给目标脚本的参数列表（放在 `--` 之后）。

    返回：见 contract 的 dict。保证任何情况下都不抛异常
    （KeyboardInterrupt / SystemExit 除外）。
    """
    started = time.monotonic()
    result = empty_result()
    try:
        return _run_impl(
            result, started,
            code=code, script=script, blend=blend, save=save,
            cwd=cwd, state_path=state_path, timeout=timeout,
            script_args=script_args,
        )
    except (KeyboardInterrupt, SystemExit):
        raise
    except BaseException as exc:
        fail(
            result,
            "ERROR: 通道内部异常（%s）：%s" % (type(exc).__name__, exc),
            started,
        )
        result["traceback"] = traceback.format_exc()
        return result


def _run_impl(result, started, *, code=None, script=None, blend=None, save=None,
              cwd=None, state_path=None, timeout=120, script_args=None) -> dict:
    # --- 0. 入口参数规整 ---
    timeout, err = _coerce_timeout(timeout)
    if err:
        return fail(result, err, started)

    script_args, err = _coerce_script_args(script_args)
    if err:
        return fail(result, err, started)

    cwd, err = _coerce_path_value(cwd, "cwd")
    if err:
        return fail(result, err, started)

    state_path, err = _coerce_path_value(state_path, "state_path")
    if err:
        return fail(result, err, started)

    blend, err = _coerce_path_value(blend, "blend")
    if err:
        return fail(result, err, started)

    if save is not None and not isinstance(save, bool):
        save, err = _coerce_path_value(save, "save")
        if err:
            return fail(result, err, started)

    # --- 1. code / script 二选一 ---
    code_given = code is not None
    script_given = script is not None
    has_code = code_given and str(code).strip() != ""
    has_script = script_given and str(script).strip() != ""
    if has_code and has_script:
        return fail(result, "ERROR: code 和 script 只能给一个", started)
    if not has_code and not has_script:
        if code_given and not has_code:
            return fail(
                result, "ERROR: -e 后面是空的，需要给一段 Python 代码", started
            )
        if script_given and not has_script:
            return fail(
                result, "ERROR: 脚本路径是空的，需要给一个 .py 文件路径", started
            )
        return fail(result, "ERROR: 需要给 code 或 script 之一", started)

    # --- 2. 找 blender.exe ---
    exe, exe_err = _resolve_blender_exe()
    if exe_err:
        return fail(result, exe_err, started)

    # --- 3. 定工作档 ---
    resolved_blend = state.resolve_blend(blend, cwd, state_path)
    if resolved_blend is None:
        return fail(result, state.NO_BLEND_MESSAGE, started)
    result["blend"] = resolved_blend

    # --- 4. save 默认值 ---
    resolved_save = state.normalize_save(save, resolved_blend)

    # --- 5. 准备来源（代码 或 脚本路径） ---
    base = cwd or os.getcwd()
    if has_code:
        kind = "code"
        src = code if isinstance(code, str) else str(code)
        label = "<gateway -e>"
    else:
        kind = "file"
        p = script if isinstance(script, str) else str(script)
        if not os.path.isabs(p):
            p = os.path.join(base, p)
        p = os.path.abspath(p)
        if not os.path.isfile(p):
            return fail(result, "ERROR: 找不到脚本文件：%s" % p, started)
        src = p
        label = p

    args = list(script_args) if script_args else []

    # --- 6. 拿锁（只有真正用档时才需要） ---
    lock_path = None
    if resolved_blend != "new":
        lock_path, lock_err = lock.acquire(resolved_blend, timeout)
        if lock_err:
            return fail(result, lock_err, started)

    tmpdir = None
    try:
        tmpdir = tempfile.mkdtemp(prefix="gateway_")
        driver_path = os.path.join(tmpdir, "gateway_driver.py")
        job_path = os.path.join(tmpdir, "gateway_job.json")
        meta_path = os.path.join(tmpdir, "gateway_meta.json")
        with open(driver_path, "w", encoding="utf-8") as f:
            f.write(DRIVER_SOURCE)
        job = {"src": src, "kind": kind, "save": resolved_save, "label": label}
        with open(job_path, "w", encoding="utf-8") as f:
            json.dump(job, f, ensure_ascii=False)

        # 拼命令行：档位置参数必须在 --python 之前
        cmd = [exe, "--background", "--python-exit-code", "1"]
        if resolved_blend != "new":
            cmd.append(resolved_blend)
        cmd += ["--python", driver_path]
        if args:
            cmd += ["--"] + args
        result["command"] = cmd

        env = dict(os.environ)
        env["GATEWAY_JOB"] = job_path
        env["GATEWAY_META"] = meta_path
        env["PYTHONIOENCODING"] = "utf-8"
        env["PYTHONUNBUFFERED"] = "1"

        try:
            proc = subprocess.run(
                cmd, capture_output=True, cwd=base, env=env, timeout=timeout
            )
            out_bytes = proc.stdout or b""
            err_bytes = proc.stderr or b""
            result["exit_code"] = proc.returncode
        except subprocess.TimeoutExpired as exc:
            out_bytes = getattr(exc, "stdout", None) or b""
            err_bytes = getattr(exc, "stderr", None) or b""
            result["stdout"] = _decode_stream(out_bytes)
            result["stderr"] = _decode_stream(err_bytes)
            result["traceback"] = _extract_traceback(result["stderr"])
            result["exit_code"] = -1
            return fail(
                result,
                "ERROR: 超过 %.0f 秒还没跑完，已强制结束。"
                "（Blender 被中断，工作档可能没来得及完整保存）" % timeout,
                started,
            )
        except OSError as exc:
            return fail(
                result,
                "ERROR: 无法启动 Blender：%s\n"
                "请检查环境卡片里的 blender.exe 是否真的存在。" % exc,
                started,
            )

        # --- 解码 + 判据 ---
        result["stdout"] = _decode_stream(out_bytes)
        result["stderr"] = _decode_stream(err_bytes)
        result["traceback"] = _extract_traceback(result["stderr"])
        result["result"] = extract_result(result["stdout"])

        # 优先用 driver 写的结构化 meta；拿不到（旧通道 / 被强杀）才退回字符串判据。
        meta = _read_meta(meta_path)
        if meta is not None:
            if meta.get("saved"):
                result["saved"] = meta["saved"]
            if meta.get("save_error") and result["error"] is None:
                result["error"] = "ERROR: 存盘失败：%s" % meta["save_error"]
            traceback_seen = bool(meta.get("traceback"))
        else:
            traceback_seen = TRACEBACK_MARKER in result["stderr"]
            if resolved_save and "[gateway] saved ->" in result["stdout"]:
                result["saved"] = resolved_save

        # 通道成败与业务成败分开：钩子打 RESULT {"ok": false} 时进程可能退出 0。
        result["channel_ok"] = is_ok(result, traceback_seen)
        result["ok"] = result["channel_ok"] and business_ok(result["result"])
    finally:
        if tmpdir and os.environ.get("GATEWAY_KEEP_TEMP") != "1":
            shutil.rmtree(tmpdir, ignore_errors=True)
        lock.release(lock_path)

    result["duration_ms"] = int((time.monotonic() - started) * 1000)
    return result
