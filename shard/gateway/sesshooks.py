# -*- coding: utf-8 -*-
"""gateway.sesshooks —— 常驻会话的基础钩子（只读、安全）。

每个钩子签名：fn(ctx, args) -> dict。ctx 是驱动给的最小上下文（pid 等）。
之后真正的 session 业务（如 fit）也按同样签名注册成卡片即可。
"""

import os


def ping(ctx, args):
    """探活：返回 Blender/Python 版本与进程号（重复调用 pid 不变 = 证明复用同一进程）。"""
    import sys

    import bpy

    return {
        "blender": bpy.app.version_string,
        "python": sys.version.split()[0],
        "pid": os.getpid(),
    }


def scene_info(ctx, args):
    """只读场景摘要：每个物体的几何节点修改器与节点数。"""
    import bpy

    objects = []
    for obj in bpy.data.objects:
        mods = []
        for mod in obj.modifiers:
            if getattr(mod, "type", "") in ("NODES", "NODE_GROUP") and mod.node_group:
                mods.append({
                    "modifier": mod.name,
                    "group": mod.node_group.name,
                    "n_nodes": len(mod.node_group.nodes),
                })
        objects.append({"object": obj.name, "modifiers": mods})
    return {"objects": objects, "pid": os.getpid()}
