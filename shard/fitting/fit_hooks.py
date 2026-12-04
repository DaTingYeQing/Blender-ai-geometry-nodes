# -*- coding: utf-8 -*-
"""fitting.fit_hooks —— fit 在常驻会话里的钩子（复用 fitting/host.py 的逻辑）。

session 驱动按 catalog 的 fit_schema/fit_eval 调到这里。
目标（object/modifier/node + 可选 input_nodes/frame）随每次调用的 args 传入，
首次解析后按签名缓存；frame 只在首次解析时推进一次。
"""

import fitting.host as host

_TARGETS = {}


def _config(args):
    return {
        "object": str(args.get("object") or "").strip(),
        "modifier": str(args.get("modifier") or "").strip(),
        "node": str(args.get("node") or "").strip(),
        "input_nodes": [str(x) for x in (args.get("input_nodes") or [])],
    }


def _target(bpy, args):
    cfg = _config(args)
    key = (cfg["object"], cfg["modifier"], cfg["node"], tuple(cfg["input_nodes"]))
    target = _TARGETS.get(key)
    if target is None:
        target = host._resolve_target(bpy, cfg)
        frame = args.get("frame")
        if frame is not None:
            from meshkit.blender_export import advance_to_frame

            advance_to_frame(int(frame))
        _TARGETS[key] = target
    return target


def schema(ctx, args):
    import bpy

    return host._handle(bpy, _target(bpy, args), {"op": "schema"})


def run_eval(ctx, args):
    import bpy

    return host._handle(
        bpy,
        _target(bpy, args),
        {
            "op": "eval",
            "params": args.get("params") or {},
            "mesh_path": args.get("mesh_path"),
        },
    )
