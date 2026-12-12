# -*- coding: utf-8 -*-
"""gateway.state —— workflow_state.json 的唯一解析处（工作档 / 组 / 物体）。

查找规则只有这一份：
  Pi Flow 内（有 PI_FLOW_*）：显式 state_path → 当前 run 的 inputs → output
      → 同一 flow 的所有项目里最新的一份。
  终端模式（无 PI_FLOW_*）：显式 state_path → cwd → 工作区。

blend / save 的默认值也在这里算，保证“用哪个档、存不存”只有一套规矩。
读取时还会顺手修 blend 路径（工作区被搬走 / 拷贝后绝对路径会失效）。
"""

import json
import os

from . import config

STATE_NAME = "workflow_state.json"

NO_BLEND_MESSAGE = "还没建档。请先 wf_plan 建档（会创建并锁定唯一工作档 .blend），再 run。"


def _read_state(path):
    """读 state 文件；读不出来返回 None，非对象包成 {"value": ...}。"""
    try:
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
    except Exception:
        return None
    return data if isinstance(data, dict) else {"value": data}


def _write_state(path, data):
    """原地重写 state；先写临时文件再替换，避免并发读到半截。"""
    tmp = str(path) + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, indent=2)
        f.write("\n")
    os.replace(tmp, path)


def _is_inside(child, parent):
    """child 是否落在 parent 目录内（跨盘符时返回 False）。"""
    try:
        return os.path.commonpath(
            [os.path.abspath(child), os.path.abspath(parent)]
        ) == os.path.abspath(parent)
    except ValueError:
        return False


def heal_state(state_path):
    """把 state 里的 blend 修到当前工作区里真实存在的那份。

    返回值的 blend 一律是绝对路径（工具直接拿去开 Blender）；落盘时能保持
    相对就保持相对，工作区可以整体搬移。规则（只在能确定唯一目标时改写）：
      1. state 同目录有 <project>.blend → 用它（wf_plan 的默认布局）；
      2. 否则记录值存在（相对路径按 state 目录解析）→ 用它；
      3. 否则同目录只有一份 .blend → 用它；
      4. 都确定不了 → 原样返回，让工具自己报错。
    写回失败不影响本次使用；返回 dict，读不出来返回 None。
    """
    data = _read_state(state_path)
    if data is None:
        return None

    base = os.path.dirname(os.path.abspath(state_path)) or os.getcwd()
    raw = data.get("blend")
    recorded = raw.strip() if isinstance(raw, str) else ""
    recorded_abs = ""
    if recorded:
        recorded_abs = (
            recorded if os.path.isabs(recorded)
            else os.path.abspath(os.path.join(base, recorded))
        )

    project = str(data.get("project") or "").strip()
    local = os.path.abspath(os.path.join(base, project + ".blend")) if project else ""

    target = ""
    if local and os.path.isfile(local):
        target = local
    elif recorded_abs and os.path.isfile(recorded_abs):
        target = os.path.abspath(recorded_abs)
    else:
        try:
            blends = [
                name for name in os.listdir(base)
                if name.lower().endswith(".blend")
                and os.path.isfile(os.path.join(base, name))
            ]
        except OSError:
            blends = []
        if len(blends) == 1:
            target = os.path.abspath(os.path.join(base, blends[0]))

    if not target:
        return data

    resolved = os.path.abspath(target)
    # 给调用方的永远是绝对路径；落盘尽量保持相对，工作区才能整体搬移。
    if (
        recorded and not os.path.isabs(recorded)
        and os.path.normcase(recorded_abs) == os.path.normcase(resolved)
    ):
        stored = recorded
    elif _is_inside(resolved, base):
        stored = os.path.relpath(resolved, base).replace(os.sep, "/")
    else:
        stored = resolved

    result = dict(data)
    result["blend"] = resolved
    if stored != recorded:
        data["blend"] = stored
        try:
            _write_state(state_path, data)
        except OSError:
            pass
    return result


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
        data = heal_state(sp)
        if isinstance(data, dict):
            val = data.get("blend")
            if isinstance(val, str) and val.strip():
                return val.strip()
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
