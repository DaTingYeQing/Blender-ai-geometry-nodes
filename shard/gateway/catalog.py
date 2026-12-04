# -*- coding: utf-8 -*-
"""gateway.catalog —— 能力目录（op → 钩子 + 参数映射），邮局的“路由表”。

这是“人”和“邮局”共享的**唯一一份**词汇表：
  - 适配层查它：我该对哪个 op、传哪些字段；
  - host 侧 client 查它：这个 op 对应哪个钩子脚本、怎么把 args 拼成 argv。

只放“路由 + 参数整形”，不放业务实现、不 import bpy、不 import 钩子。
新增能力 = 在这里加一张卡（op → script/argv），适配层用一个字符串就接上。
钩子的输入是这里整好的 argv，出口协议（RESULT 行 / 退出码）见 gateway.contract。

安全边界：op=math 的 script_key 会执行调用方给的脚本路径（在 Blender 内），
信任边界是本地 agent/用户，不是沙箱。不要把 gateway 直接暴露给不可信输入。
"""

import os
from dataclasses import dataclass
from typing import Callable, Optional

_SHARD = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_BUILD = os.path.join(_SHARD, "build")
_MESH = os.path.join(_SHARD, "meshkit")


@dataclass(frozen=True)
class Card:
    """一张能力卡：op 名、默认模式、钩子定位、（可选）参数整形。

    mode="oneshot"：script/script_key + argv 决定一次性子进程跑哪个脚本；
    mode="session"：session_module/session_func 决定常驻引擎里调哪个函数。
    """

    op: str
    mode: str = "oneshot"                 # "oneshot" | "session"
    script: Optional[str] = None          # 一次性：静态钩子脚本（绝对路径）
    script_key: Optional[str] = None      # 一次性：动态钩子，从 args 的这个键取脚本路径
    argv: Optional[Callable[[dict], list]] = None  # 一次性：args -> 传给脚本的参数列表
    session_module: Optional[str] = None  # 会话：钩子模块（import 名）
    session_func: str = "run"             # 会话：模块里的函数名
    description: str = ""


def _req(args, key):
    value = args.get(key)
    if value is None or str(value).strip() == "":
        raise KeyError(key)
    return value


def _argv_batch(a):
    return [str(_req(a, "batch"))]


def _argv_math(a):
    return list(a.get("argv") or [])


def _argv_export(a):
    out = [str(_req(a, "blend")), str(_req(a, "object")),
           str(_req(a, "modifier")), str(_req(a, "node")), str(_req(a, "out"))]
    frame = a.get("frame")
    if frame is not None and str(frame).strip() != "":
        out.append(str(int(frame)))
    return out


def _argv_export_attr(a):
    return [str(_req(a, "blend")), str(_req(a, "object")), str(_req(a, "modifier")),
            str(_req(a, "out")), "--attr", str(_req(a, "attribute"))]


def _argv_writeback(a):
    return [str(_req(a, "blend")), str(_req(a, "object")), str(_req(a, "modifier")),
            str(_req(a, "target_node")), str(_req(a, "target_input")),
            str(_req(a, "attribute")), str(a.get("domain") or "POINT"),
            str(_req(a, "data_type")), str(_req(a, "values_path"))]


CATALOG = {
    "node_builder": Card(
        op="node_builder",
        script=os.path.join(_BUILD, "node_builder.py"),
        argv=_argv_batch,
        description="节点树构建/查询载荷（batch.json 进，result/screen 出）",
    ),
    "math": Card(
        op="math",
        script_key="script",
        argv=_argv_math,
        description="运行 math_compile 生成的构建脚本（动态钩子；会执行传入的脚本路径）",
    ),
    "export": Card(
        op="export",
        script=os.path.join(_MESH, "export_by_name.py"),
        argv=_argv_export,
        description="按 物体+几何节点 导出几何为 PLY",
    ),
    "export_attributes": Card(
        op="export_attributes",
        script=os.path.join(_MESH, "export_attributes.py"),
        argv=_argv_export_attr,
        description="导出“存储已命名属性”数据为 JSON",
    ),
    "writeback": Card(
        op="writeback",
        script=os.path.join(_MESH, "writeback_domain.py"),
        argv=_argv_writeback,
        description="接上外部域数据求值（不保存 .blend）",
    ),
    "ping": Card(
        op="ping",
        mode="session",
        session_module="gateway.sesshooks",
        session_func="ping",
        description="常驻会话探活（版本 / pid / python）",
    ),
    "scene_info": Card(
        op="scene_info",
        mode="session",
        session_module="gateway.sesshooks",
        session_func="scene_info",
        description="常驻会话内只读场景摘要（物体 / 修改器 / 节点数）",
    ),
    "fit_schema": Card(
        op="fit_schema",
        mode="session",
        session_module="fitting.fit_hooks",
        session_func="schema",
        description="拟合目标节点的输入/输出描述（含多节点映射）",
    ),
    "fit_eval": Card(
        op="fit_eval",
        mode="session",
        session_module="fitting.fit_hooks",
        session_func="run_eval",
        description="写值 → 求值 → 导出网格（拟合主循环用）",
    ),
}


def get(op):
    return CATALOG.get(op)


def describe():
    return {op: card.description for op, card in CATALOG.items()}
