# -*- coding: utf-8 -*-
"""gateway.contract —— 请求/回复的唯一信封契约。

无论走一次性子进程还是常驻会话，对外都返回同一形状的 dict（本模块负责造它）：
    {
      "ok":         bool,          # 通道成功 **且** 钩子没报业务失败
      "channel_ok": bool,          # 只看通道：error 为 None、exit_code==0、无 traceback
      "result":     dict | None,   # 钩子打的 `RESULT {json}` 行解析结果（没打为 None）
      "exit_code":  int,           # Blender 退出码；通道自身出错为 -1
      "stdout":     str,
      "stderr":     str,
      "traceback":  str | None,    # 从 stderr 抠出的 Traceback 段
      "blend":      str | None,    # 实际用的工作档（"new"=空场景）
      "saved":      str | None,    # 实际存到哪个档（没存为 None）
      "duration_ms": int,
      "error":      str | None,    # 通道自身的问题（不是 Blender 的）
      "command":    list[str],
    }

一次性钩子的出口协议：
  - 输入仍是 catalog 整好的 argv；
  - 干活期间的业务输出随便打；**最后**打一行 `RESULT {json}`，json 必须带 "ok"；
  - 正常跑完（哪怕业务 ok=false）退出码 0；通道级崩溃才非 0（带 traceback）。
  没有 RESULT 行的老钩子按“业务不表态”处理，只剩通道判据。

session 钩子直接返回 dict，由 session_driver 包进同一个信封。
"""

import json
import time

TRACEBACK_MARKER = "Traceback (most recent call last)"
RESULT_PREFIX = "RESULT "


def empty_result():
    """造一个“全失败”的初始结果 dict。"""
    return {
        "ok": False,
        "channel_ok": False,
        "result": None,
        "exit_code": -1,
        "stdout": "",
        "stderr": "",
        "traceback": None,
        "blend": None,
        "saved": None,
        "duration_ms": 0,
        "error": None,
        "command": [],
    }


def fail(result, message, started):
    """把结果标成失败并写错误信息，返回同一个 dict。"""
    result["error"] = message
    result["ok"] = False
    result["channel_ok"] = False
    result["duration_ms"] = int((time.monotonic() - started) * 1000)
    return result


def is_ok(result, traceback_seen=None):
    """通道判据：error 无、退出码 0、无 traceback。不含业务成败。

    traceback_seen：driver 结构化报告的“是否真出过 traceback”。传 None 时退回
    扫 stderr 里的标记（兼容没有 meta 的旧通道）。
    """
    if traceback_seen is None:
        traceback_seen = TRACEBACK_MARKER in (result.get("stderr") or "")
    return (
        result.get("error") is None
        and result.get("exit_code") == 0
        and not traceback_seen
    )


def extract_result(stdout):
    """取 stdout 里最后一条 `RESULT {json}`；没有或不是对象返回 None。"""
    for line in reversed((stdout or "").splitlines()):
        text = line.strip()
        if not text.startswith(RESULT_PREFIX):
            continue
        try:
            payload = json.loads(text[len(RESULT_PREFIX):])
        except ValueError:
            continue
        return payload if isinstance(payload, dict) else None
    return None


def business_ok(result_payload):
    """钩子对业务成败的表态；没打 RESULT 或没写 ok 字段都算“不表态”（True）。"""
    if isinstance(result_payload, dict) and result_payload.get("ok") is False:
        return False
    return True
