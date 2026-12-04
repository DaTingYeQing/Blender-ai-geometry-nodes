# -*- coding: utf-8 -*-
"""gateway.session_driver —— 常驻 Blender 里的引擎循环（自动生成/请勿手改）。

由 host 的 session 管理器用 `blender --background [<blend>] --python session_driver.py`
拉起。它常驻读 stdin，每条一行 JSON：{id, op, args}，查 gateway.catalog 找到 session
钩子模块，调用 fn(ctx, args)，把结果按 @@GW@@ 前缀写回 stdout（协议通道）。

约定：
  - 协议回复走真正的 stdout，且带 @@GW@@ 前缀；钩子的 print 一律改道 stderr（日志）。
  - 钩子只返回普通 dict；包信封由本驱动负责（没有独立的“返回模块”）。
  - op=bye 结束循环。
"""

import importlib
import json
import os
import sys
import traceback

_PREFIX = "@@GW@@"
_REAL_OUT = sys.stdout


def _reply(payload):
    _REAL_OUT.write(_PREFIX + " " + json.dumps(payload, ensure_ascii=False) + "\n")
    try:
        _REAL_OUT.flush()
    except Exception:
        pass


def _add_paths():
    raw = os.environ.get("GATEWAY_SESSION_SYS_PATH", "")
    for part in raw.split(os.pathsep):
        part = part.strip()
        if part and part not in sys.path:
            sys.path.insert(0, part)


def main():
    _add_paths()
    # 钩子的 print 走 stderr，协议通道只留 @@GW@@
    sys.stdout = sys.stderr

    try:
        import bpy
        import gateway.catalog as catalog
        _reply({
            "op": "ready",
            "ok": True,
            "result": {"blender": bpy.app.version_string, "pid": os.getpid()},
        })
    except BaseException as exc:
        _reply({
            "op": "ready",
            "ok": False,
            "error": "%s: %s" % (type(exc).__name__, exc),
            "traceback": traceback.format_exc(),
        })
        return 2

    ctx = {"pid": os.getpid()}

    for raw in sys.stdin.buffer:
        line = raw.decode("utf-8", errors="replace").strip()
        if not line:
            continue
        request_id = None
        op = None
        try:
            req = json.loads(line)
            request_id = req.get("id")
            op = req.get("op")
            args = req.get("args") or {}

            if op == "bye":
                _reply({"id": request_id, "op": "bye", "ok": True, "result": {}})
                break

            card = catalog.get(op)
            if card is None or not card.session_module:
                raise ValueError("没有可用的 session 钩子: %r" % (op,))
            module = importlib.import_module(card.session_module)
            fn = getattr(module, card.session_func or "run")
            result = fn(ctx, args) or {}
            _reply({"id": request_id, "op": op, "ok": True, "result": result})
        except BaseException as exc:
            _reply({
                "id": request_id,
                "op": op,
                "ok": False,
                "error": "%s: %s" % (type(exc).__name__, exc),
                "traceback": traceback.format_exc(),
            })

    return 0


if __name__ == "__main__":
    sys.exit(main())
