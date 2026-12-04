# -*- coding: utf-8 -*-
"""slim_prebuilt.py —— 把 prebuilt 节点 JSON 压掉冗余，但保留全部有用信息。

冗余主要来自：
  - dynamic：每个枚举变体都把整套 socket 重抄一遍，其实变体之间只差 enabled（少数差 type/default）。
  - socket 里的 hide_value / is_multi_input:false / enabled:true / default:null / name==identifier。
  - identity 里的 nclass / created_in_tree。
  - 顶层 found / blender / supports_note。

压缩后结构保持原有键名（runtime_sockets / runtime_properties / dynamic），只做瘦身：
  - socket：保留 identifier/type/default，enabled 只在 false 时保留，is_multi_input 只在 true 时保留，
            name 只在 != identifier 时保留，subtype 只在非 NONE 时保留。
  - dynamic 变体：{"value", "disabled":[该模式禁用的口], "changed":{口:{type?/default?}}}。
  - runtime_properties：去掉 readonly:false / subtype:NONE。
  - identity：只留 category + description。
  - 顶层：去掉 found / blender / supports_note；保留 supports。

用法：
  python slim_prebuilt.py [--dir <prebuilt_node 目录>] [--check]
  默认原地重写；--check 只校验不改。
"""

import argparse
import glob
import json
import os
import sys


# ---------------------------------------------------------------- 压缩

def _slim_socket(s):
    sid = s.get("identifier") or s.get("name") or ""
    out = {"identifier": sid}
    t = s.get("type")
    if t:
        out["type"] = t
    name = s.get("name")
    if name and name != sid:
        out["name"] = name
    if s.get("default") is not None:
        out["default"] = s["default"]
    if s.get("enabled") is False:
        out["enabled"] = False
    if s.get("is_multi_input"):
        out["is_multi_input"] = True
    sub = s.get("subtype")
    if sub and sub != "NONE":
        out["subtype"] = sub
    return out


def _slim_prop(p):
    out = {}
    for k, v in p.items():
        if k == "readonly" and not v:
            continue
        if k == "subtype" and v in (None, "NONE"):
            continue
        out[k] = v
    return out


def _slim_dynamic(dynamic, base_inputs):
    base = {s.get("identifier"): s for s in base_inputs}
    entries = []
    for entry in dynamic or []:
        variants = []
        for var in entry.get("variants") or []:
            # 已经是精简格式（无 inputs，只有 disabled/changed）：原样保留，保证幂等
            if "inputs" not in var:
                item = {"value": var.get("value")}
                if var.get("disabled"):
                    item["disabled"] = var["disabled"]
                if var.get("changed"):
                    item["changed"] = var["changed"]
                variants.append(item)
                continue
            disabled = []
            changed = {}
            for s in var.get("inputs") or []:
                sid = s.get("identifier")
                if s.get("enabled") is False:
                    disabled.append(sid)
                b = base.get(sid)
                if b is not None:
                    delta = {}
                    if s.get("type") != b.get("type"):
                        delta["type"] = s.get("type")
                    if s.get("default") != b.get("default"):
                        delta["default"] = s.get("default")
                    if delta:
                        changed[sid] = delta
            item = {"value": var.get("value")}
            if disabled:
                item["disabled"] = disabled
            if changed:
                item["changed"] = changed
            variants.append(item)
        entries.append({"property": entry.get("property"), "variants": variants})
    return entries


def slim(doc):
    rs = doc.get("runtime_sockets") or {}
    base_inputs = rs.get("inputs") or []
    ident = doc.get("identity") or {}

    identity = {}
    if ident.get("category"):
        identity["category"] = ident["category"]
    if ident.get("description"):
        identity["description"] = ident["description"]

    out = {"idname": doc.get("idname")}
    if identity:
        out["identity"] = identity
    out["runtime_sockets"] = {
        "inputs": [_slim_socket(s) for s in base_inputs],
        "outputs": [_slim_socket(s) for s in (rs.get("outputs") or [])],
    }
    out["runtime_properties"] = {
        k: _slim_prop(v) for k, v in (doc.get("runtime_properties") or {}).items()
    }
    out["dynamic"] = _slim_dynamic(doc.get("dynamic") or [], base_inputs)
    if "supports" in doc:
        out["supports"] = doc["supports"]
    return out


# ---------------------------------------------------------------- 无损校验

def _enabled_ids(inputs):
    return {s.get("identifier") for s in inputs if s.get("enabled") is not False}


def _lookup(inputs):
    return {s.get("identifier"): s for s in inputs}


def validate(orig, slim_doc):
    """确认压缩没丢信息：基础态和每个变体的 enabled / type / default 都能从 slim 重建一致。"""
    errs = []

    # 基础态
    o_base = _lookup((orig.get("runtime_sockets") or {}).get("inputs") or [])
    s_base = _lookup((slim_doc.get("runtime_sockets") or {}).get("inputs") or [])
    if set(o_base) != set(s_base):
        errs.append("base 口集合不一致：%r" % (set(o_base) ^ set(s_base),))
    for sid, osock in o_base.items():
        ssock = s_base.get(sid)
        if not ssock:
            continue
        if bool(osock.get("enabled", True)) != bool(ssock.get("enabled", True)):
            errs.append("base %s enabled 丢了" % sid)
        if osock.get("type") != ssock.get("type"):
            errs.append("base %s type 丢了" % sid)
        if osock.get("default") != ssock.get("default"):
            errs.append("base %s default 丢了" % sid)

    # 每个变体：用 slim 的 disabled + changed 重建，和原文逐口比
    o_dyn = {(e.get("property")): e for e in (orig.get("dynamic") or [])}
    s_dyn = {(e.get("property")): e for e in (slim_doc.get("dynamic") or [])}
    if set(o_dyn) != set(s_dyn):
        errs.append("dynamic 属性集合不一致")
    for prop, oe in o_dyn.items():
        se = s_dyn.get(prop) or {}
        svars = {v.get("value"): v for v in (se.get("variants") or [])}
        for ovar in oe.get("variants") or []:
            val = ovar.get("value")
            svar = svars.get(val)
            if svar is None:
                errs.append("%s/%s 变体丢了" % (prop, val))
                continue
            # 原文已是精简格式：直接比 disabled/changed
            if "inputs" not in ovar:
                if set(ovar.get("disabled") or []) != set(svar.get("disabled") or []):
                    errs.append("%s/%s disabled 不一致" % (prop, val))
                if (ovar.get("changed") or {}) != (svar.get("changed") or {}):
                    errs.append("%s/%s changed 不一致" % (prop, val))
                continue
            disabled = set(svar.get("disabled") or [])
            changed = svar.get("changed") or {}
            for sock in ovar.get("inputs") or []:
                sid = sock.get("identifier")
                want_enabled = sock.get("enabled") is not False
                got_enabled = sid not in disabled
                if want_enabled != got_enabled:
                    errs.append("%s/%s %s enabled 不一致" % (prop, val, sid))
                b = o_base.get(sid)
                want_type = changed.get(sid, {}).get("type", b.get("type") if b else sock.get("type"))
                want_default = changed.get(sid, {}).get("default", b.get("default") if b else sock.get("default"))
                if sock.get("type") != want_type:
                    errs.append("%s/%s %s type 不一致" % (prop, val, sid))
                if sock.get("default") != want_default:
                    errs.append("%s/%s %s default 不一致" % (prop, val, sid))
    return errs


# ---------------------------------------------------------------- CLI

def main(argv):
    base = os.path.dirname(os.path.abspath(__file__))
    ap = argparse.ArgumentParser()
    ap.add_argument("--dir", default=os.path.join(base, "prebuilt_node"))
    ap.add_argument("--check", action="store_true", help="只校验，不写回")
    args = ap.parse_args(argv)

    files = sorted(glob.glob(os.path.join(args.dir, "*.json")))
    before = after = 0
    fails = []
    for path in files:
        raw = open(path, encoding="utf-8").read()
        try:
            orig = json.loads(raw)
        except Exception as e:
            fails.append((path, "parse: %s" % e))
            continue
        s = slim(orig)
        errs = validate(orig, s)
        if errs:
            fails.append((path, "; ".join(errs[:3])))
            continue
        text = json.dumps(s, ensure_ascii=False, indent=2) + "\n"
        before += len(raw.encode("utf-8"))
        after += len(text.encode("utf-8"))
        if not args.check:
            with open(path, "w", encoding="utf-8", newline="") as f:
                f.write(text)

    print("files=%d  before=%d B (%.1f KB)  after=%d B (%.1f KB)  saved=%.1f%%"
          % (len(files), before, before / 1024, after, after / 1024,
             (1 - after / before) * 100 if before else 0))
    if fails:
        print("!! 校验失败 %d 个：" % len(fails))
        for p, e in fails[:10]:
            print("   ", os.path.basename(p), e)
        return 1
    print("校验通过：所有变体的 enabled/type/default 均可从压缩结果无损重建")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
