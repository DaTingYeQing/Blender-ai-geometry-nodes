# -*- coding: utf-8 -*-
"""gateway.config —— Python 侧地址解析处（blender.exe / python.exe）。

取值顺序：BLENDER_EXE 环境变量优先（临时覆盖用），其余一律读地址簿：
    PI_ENV_JSON（由 TS 传入，指向安装器生成的那份）→ 否则从本文件向上找 py_environment.json。
工作区根不在这里解析：由 Node 侧 shared/workspace.mjs 解析后通过 PI_WORKSPACE_ROOT 注入。
"""

import json
import os

_ENV_NAME = "py_environment.json"
_MAX_UP = 6

_cached_path = None
_cached_data = None


def _find_env_json():
    """找 py_environment.json：PI_ENV_JSON 覆盖优先，否则从 gateway/ 向上逐层找。"""
    override = (os.environ.get("PI_ENV_JSON") or "").strip()
    if override and os.path.exists(override):
        return os.path.abspath(override)
    p = os.path.dirname(os.path.abspath(__file__))  # shard/gateway/
    for _ in range(_MAX_UP):
        cand = os.path.join(p, _ENV_NAME)
        if os.path.exists(cand):
            return cand
        parent = os.path.dirname(p)
        if parent == p:
            break
        p = parent
    return None


def load():
    """读一次地址簿并记住。返回 (dict, 路径|None)。读失败返回 ({}, 路径)。"""
    global _cached_path, _cached_data
    if _cached_data is not None:
        return _cached_data, _cached_path
    path = _find_env_json()
    data = {}
    if path:
        try:
            with open(path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
            if isinstance(loaded, dict):
                data = loaded
        except Exception:
            data = {}
    _cached_path, _cached_data = path, data
    return _cached_data, _cached_path


def env_json_path():
    """地址簿自身路径（可能为 None）。"""
    return _find_env_json()


def _section(name):
    data, _ = load()
    section = data.get(name)
    return section if isinstance(section, dict) else {}


def blender_exe():
    """内层：带 bpy 跑的 blender.exe。空串表示未配置。"""
    value = (os.environ.get("BLENDER_EXE") or "").strip()
    if value:
        return value
    return str(_section("blender").get("exe") or "").strip()


def python_exe():
    """外层：跑不碰 bpy 的胶水脚本的 python.exe。空串表示未配置。"""
    return str(_section("python").get("exe") or "").strip()


def workspace():
    """工作区根：由 Node 侧解析后通过 PI_WORKSPACE_ROOT 注入，这里不再自己读配置。"""
    return (os.environ.get("PI_WORKSPACE_ROOT") or "").strip()


def workflow_root():
    """工程根：PI_WORKFLOW_ROOT 优先，否则地址簿的 workflow.root（相对地址簿解析）。"""
    wr = (os.environ.get("PI_WORKFLOW_ROOT") or "").strip()
    if wr:
        return wr
    data, path = load()
    raw = str((data.get("workflow") or {}).get("root") or "").strip()
    if raw and path and not os.path.isabs(raw):
        raw = os.path.normpath(os.path.join(os.path.dirname(path), raw))
    return raw


def resolve_out_dir(explicit=None):
    """产物目录（构建脚本 / 结构 JSON / 快照）写哪儿 —— 全系统唯一解析处。

    顺序：显式 out_dir → workspace()。**故意不兜到脚本所在目录**：
    产物绝不能落进 skill 源码目录，否则会把代码树弄脏。

    返回 (out_dir, source, error)：source 说明取自哪（"payload" / "工作区(gateway.config.workspace)"），
    error 非 None 时调用方应直接把文案报给用户（里面已写清怎么配）。
    """
    text = str(explicit or "").strip()
    if text:
        out_dir, source = text, "payload"
    else:
        ws = workspace()
        if not ws:
            return "", "", ("没给 out_dir，也拿不到工作区：环境变量 PI_WORKSPACE_ROOT 未设置。"
                            "请从 Pi Flow 启动，或者在 payload 里显式传 out_dir。")
        out_dir, source = ws, "工作区(gateway.config.workspace)"
    try:
        os.makedirs(out_dir, exist_ok=True)
    except Exception as e:
        return "", "", f"产物目录建不出来：{out_dir}（{type(e).__name__}: {e}）"
    return out_dir, source, None
