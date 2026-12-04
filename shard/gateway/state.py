# -*- coding: utf-8 -*-
"""gateway.state —— workflow_state.json 的唯一解析处（工作档 / 组 / 物体）。

查找规则只有这一份：
  Pi Flow 内（有 PI_FLOW_*）：显式 state_path → 当前 run 的 inputs → output
      → 同一 flow 的所有项目里最新的一份。
  终端模式（无 PI_FLOW_*）：显式 state_path → cwd → 工作区。

blend / save 的默认值也在这里算，保证“用哪个档、存不存”只有一套规矩。
"""

import json
import os

from . import config

STATE_NAME = "workflow_state.json"

NO_BLEND_MESSAGE = "还没建档。请先 wf_plan 建档（会创建并锁定唯一工作档 .blend），再 run。"


def _flow_state_dirs():
    """当前工作区里按优先级查找 state 的目录。"""
    return [
        (os.environ.get("PI_FLOW_INPUT_DIR") or "").strip(),
        (os.environ.get("PI_FLOW_OUTPUT_DIR") or "").strip(),
    ]


def _flow_root():
    """当前工作区根：Agent 的项目目录（文件直接在这里读写）。"""
    workspace = (
        os.environ.get("PI_FLOW_WORKSPACE")
        or os.environ.get("PI_FLOW_OUTPUT_DIR")
        or ""
    ).strip()
    return os.path.abspath(workspace) if workspace else ""


def _flow_roots():
    """当前工作区（文件直接在这里读写，不再有 flow 目录）。"""
    root = _flow_root()
    return [root] if root else []


def find_state_file(state_path=None, cwd=None):
    """找 workflow_state.json，找不到返回 None。"""
    if state_path:
        p = os.path.abspath(str(state_path))
        if os.path.isfile(p):
            return p

    roots = _flow_roots()
    if not roots:
        bases = []
        for base in (str(cwd or "").strip(), (config.workspace() or "").strip()):
            if base and base not in bases:
                bases.append(base)
        for base in bases:
            p = os.path.join(base, STATE_NAME)
            if os.path.isfile(p):
                return p
        return None

    for d in _flow_state_dirs():
        if not d:
            continue
        p = os.path.join(d, STATE_NAME)
        if os.path.isfile(p):
            return p

    found = []
    for root in roots:
        if not os.path.isdir(root):
            continue
        base_depth = root.rstrip(os.sep).count(os.sep)
        for dirpath, dirnames, filenames in os.walk(root):
            if dirpath.rstrip(os.sep).count(os.sep) - base_depth >= 5:
                dirnames[:] = []
            if STATE_NAME in filenames:
                p = os.path.join(dirpath, STATE_NAME)
                if os.path.isfile(p):
                    try:
                        found.append((os.path.getmtime(p), p))
                    except OSError:
                        pass
    if not found:
        return None
    found.sort(reverse=True)
    return found[0][1]


def resolve_blend(blend, cwd, state_path):
    """算出这次要用哪个 .blend；算不出返回 None。

    1. 调用方显式给了 blend → 用它（空串视为没给，回落 state）。
    2. 读 workflow_state.json 的 "blend" 字段。
    3. 翻不到 → None（调用方据此报 NO_BLEND_MESSAGE）。
    """
    if blend is not None:
        b = str(blend).strip()
        if b:
            return b

    sp = find_state_file(state_path, cwd)
    if sp:
        try:
            with open(sp, "r", encoding="utf-8") as f:
                data = json.load(f)
            val = data.get("blend")
            if isinstance(val, str) and val.strip():
                return val.strip()
        except Exception:
            pass
    return None


def normalize_save(save, blend):
    """算出这次要不要存、存到哪；不存返回 None。"""
    if isinstance(save, bool):
        if not save:
            return None
        save = None  # True → 用默认（存回工作档）
    if save is None:
        if blend and blend != "new":
            return blend
        return None
    s = str(save).strip()
    if s == "" or s.lower() == "no":
        return None
    return s
