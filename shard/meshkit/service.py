# -*- coding: utf-8 -*-
"""meshkit.service —— 工具和 meshkit 之间唯一的文件单子。

用法（cwd 在 shard/）：
    python -m meshkit.service <request.json>

request 至少带 op；result_path 给了就把结果写回去：
    {"op": "from_blend",  "blend": "...", "object": "...", "modifier": "...",
     "node": "...", "kind": "mesh", "fields": [...], "frame": 1,
     "result_path": "..."}
    {"op": "compare",     "blend": "...", "object": "...", "modifier": "...",
     "node": "...", "kind": "mesh", "script": "...", "stage": "parts",
     "params": {...}, "frame": 1, "result_path": "..."}
    {"op": "export_blend","blend": "...", "object": "...", "modifier": "...",
     "node": "...", "out_path": "...", "frame": 1, "result_path": "..."}
    {"op": "stage",       "script": "...", "params": {...}, "out_dir": "...",
     "result_path": "..."}
    {"op": "mesh_file",   "path": "...", "kind": "auto|mesh|pointcloud",
     "fields": [...], "result_path": "..."}
    {"op": "domain_test", "blend": "...", "object": "...", "modifier": "...",
     "attribute": "...", "code": "...", "atol": 1e-7, "rtol": 1e-5,
     "target_node": "...", "target_input": "...", "result_path": "..."}

统一返回 {"ok": true/false, "op": "...", ...}；失败时带 error。
"""

import json
import os
import shutil
import subprocess
import sys
import tempfile
import traceback

import trimesh

from . import export_from_blender, load_mesh, mesh_summary, pointcloud_summary, summarize_from_blender
from .env import blender_exe

_OPS = ("from_blend", "compare", "export_blend", "stage", "mesh_file", "domain_test")


def _text(value) -> str:
    return str(value or "").strip()


def _require(req: dict, key: str) -> str:
    value = _text(req.get(key))
    if not value:
        raise ValueError(f"op={req.get('op')!r} 需要 {key}")
    return value


def _fields(req: dict):
    fields = req.get("fields")
    if fields is None:
        return None
    if isinstance(fields, str):
        return [part for part in fields.replace(",", " ").split() if part]
    return list(fields)


def _frame(req: dict):
    value = req.get("frame")
    return None if value in (None, "") else int(value)


def _as_mesh(loaded):
    if isinstance(loaded, trimesh.Trimesh):
        return loaded
    if isinstance(loaded, trimesh.Scene):
        meshes = [g for g in loaded.geometry.values() if isinstance(g, trimesh.Trimesh)]
        if not meshes:
            raise ValueError("文件里没有网格几何（只有点云或空场景）")
        return trimesh.util.concatenate(meshes)
    raise ValueError(f"文件加载成 {type(loaded).__name__}，不是网格")


def _from_blend(req: dict) -> dict:
    kind = _text(req.get("kind")) or "mesh"
    if kind not in ("mesh", "pointcloud", "all"):
        raise ValueError('kind 必须是 mesh / pointcloud / all')
    summary = "all" if kind == "all" else f'out("{kind}")'
    result = summarize_from_blender(
        _require(req, "blend"),
        _require(req, "object"),
        _require(req, "modifier"),
        _require(req, "node"),
        summary=summary,
        frame=_frame(req),
        fields=_fields(req),
    )
    return {"op": "from_blend", **result}


def _is_num(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _list_max_delta(left, right):
    if len(left) != len(right):
        return None
    deltas = []
    for a, b in zip(left, right):
        if not (_is_num(a) and _is_num(b)):
            return None
        deltas.append(abs(float(b) - float(a)))
    return max(deltas) if deltas else 0.0


def diff_summary(blend: dict, script: dict, rel_tol: float = 1e-6) -> dict:
    """逐字段对比两份摘要：只报不同项，相同字段只计数。"""
    diff = {}
    skipped = []
    for key in sorted(set(blend) | set(script)):
        if key not in blend or key not in script:
            diff[key] = {
                "blend": blend.get(key),
                "script": script.get(key),
                "missing": "blend" if key not in blend else "script",
            }
            continue
        left, right = blend[key], script[key]
        if isinstance(left, dict) or isinstance(right, dict):
            skipped.append(key)
            continue
        if isinstance(left, bool) or isinstance(right, bool):
            if left != right:
                diff[key] = {"blend": left, "script": right}
            continue
        if _is_num(left) and _is_num(right):
            delta = float(right) - float(left)
            scale = max(abs(float(left)), abs(float(right)), 1e-12)
            rel = abs(delta) / scale
            if rel > rel_tol:
                diff[key] = {"blend": left, "script": right, "delta": delta, "rel": round(rel, 6)}
            continue
        if isinstance(left, list) and isinstance(right, list):
            if left != right:
                entry = {"blend": left, "script": right}
                delta = _list_max_delta(left, right)
                if delta is not None:
                    entry["max_abs_delta"] = delta
                diff[key] = entry
            continue
        if left != right:
            diff[key] = {"blend": left, "script": right}
    return {
        "n_fields": len(set(blend) | set(script)),
        "n_diff": len(diff),
        "skipped": skipped,
        "diff": diff,
    }


def _compare(req: dict) -> dict:
    """对比验收：blend 节点输出 vs 程序化脚本的指定段。"""
    kind = _text(req.get("kind")) or "mesh"
    if kind not in ("mesh", "pointcloud"):
        raise ValueError("kind 必须是 mesh / pointcloud")

    blend = summarize_from_blender(
        _require(req, "blend"),
        _require(req, "object"),
        _require(req, "modifier"),
        _require(req, "node"),
        summary=f'out("{kind}")',
        frame=_frame(req),
    )
    if blend.get("status") != "ok":
        raise ValueError(f"blend 侧没有取到 {kind}：{blend}")

    from . import stage as stage_runner

    script = _require(req, "script")
    stage_name = _text(req.get("stage"))
    if not stage_name:
        raise ValueError("对比验收需要 stage（脚本 STAGES 里的段名，如 seeds / cells / parts）")

    module = stage_runner._load_module(script)
    stages = stage_runner._read_stages(module)
    if stage_name not in stages:
        raise ValueError(f"stage {stage_name!r} 不在脚本 STAGES 里；可用：{list(stages)}")

    out_dir = tempfile.mkdtemp(prefix="bpy_compare_")
    try:
        run = stage_runner.run({
            "script": script,
            "params": req.get("params") or {},
            "stage": stages.index(stage_name) + 1,
            "out_dir": out_dir,
        })
        with open(run["stages"][-1]["file"], "r", encoding="utf-8") as handle:
            produced = json.load(handle)
    finally:
        shutil.rmtree(out_dir, ignore_errors=True)

    script_kind = produced.get("kind")
    if script_kind == "pointcloud":
        expected = "pointcloud"
    elif script_kind in ("mesh", "mesh_list"):
        expected = "mesh"
    else:
        raise ValueError(f"脚本段 {stage_name!r} 产出了不认识的类型：{script_kind!r}")
    if expected != kind:
        raise ValueError(
            f"两边类型对不上：脚本段 {stage_name!r} 是 {script_kind}，blend 侧却按 {kind} 取；"
            "脚本是点云就把 summary 填 pointcloud，是网格就填 mesh。"
        )

    return {
        "op": "compare",
        "blend": {"kind": kind, "node": _require(req, "node")},
        "script": {
            "script": script,
            "stage": {"name": stage_name},
            "kind": script_kind,
        },
        "diff": diff_summary(blend.get("summary") or {}, produced.get("summary") or {}),
    }


def _export_blend(req: dict) -> dict:
    result = export_from_blender(
        _require(req, "blend"),
        _require(req, "object"),
        _require(req, "modifier"),
        _require(req, "node"),
        out_path=_text(req.get("out_path")) or None,
        summary="all",
        frame=_frame(req),
    )
    return {
        "op": "export_blend",
        "components": result.get("components", []),
        "files": result.get("files", {}),
        "skipped": result.get("skipped", []),
    }


def _stage(req: dict) -> dict:
    from .stage import run as run_stage

    result = run_stage(req)
    return {"op": "stage", **result}


_ATTR_SCRIPT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "export_attributes.py")


def _run_attr_export(blend: str, obj: str, modifier: str, attribute: str, out_path: str) -> None:
    """在 blender.exe 里把指定属性导出成 JSON（供域测试对账）。"""
    exe = (blender_exe() or "").strip()
    if not exe or not os.path.isfile(exe):
        raise RuntimeError(
            "找不到 blender.exe 的路径。\n"
            "请检查环境变量 BLENDER_EXE，或 shard/py_environment.json 里的 blender.exe。"
        )
    cmd = [
        exe, "--background", "--python", _ATTR_SCRIPT, "--",
        blend, obj, modifier, out_path, "--attr", attribute,
    ]
    try:
        result = subprocess.run(
            cmd, capture_output=True, text=True, timeout=300,
            encoding="utf-8", errors="replace",
        )
    except subprocess.TimeoutExpired:
        raise RuntimeError(f"Blender 导出属性超时（300 秒）：{blend}")

    combined = (result.stdout or "") + (result.stderr or "")
    if result.returncode != 0 or "Traceback (most recent call last)" in combined:
        raise RuntimeError(
            f"Blender 导出属性失败：{blend} / '{obj}' / '{modifier}' / '{attribute}'\n"
            f"{result.stdout}\n{result.stderr}"
        )
    if not os.path.isfile(out_path):
        raise RuntimeError(
            f"Blender 没有产出属性 JSON：{attribute}\n{result.stdout}\n{result.stderr}"
        )


def _result_json(stdout: str):
    """从 Blender 的 stdout 里取 RESULT {json} 行。"""
    for line in (stdout or "").splitlines():
        text = line.strip()
        if text.startswith("RESULT "):
            try:
                return json.loads(text[len("RESULT "):])
            except ValueError:
                return None
    return None


_WRITEBACK_SCRIPT = os.path.join(
    os.path.dirname(os.path.abspath(__file__)), "writeback_domain.py"
)


def _require_blender() -> str:
    exe = (blender_exe() or "").strip()
    if not exe or not os.path.isfile(exe):
        raise RuntimeError(
            "找不到 blender.exe 的路径。\n"
            "请检查环境变量 BLENDER_EXE，或 shard/py_environment.json 里的 blender.exe。"
        )
    return exe


def _run_writeback(blend: str, obj: str, modifier: str, target_node: str,
                   target_input: str, attribute: str, domain: str,
                   data_type: str, values_path: str) -> dict:
    """把外部数组接回节点组的目标输入口，并保存 .blend。"""
    cmd = [
        _require_blender(), "--background", "--python", _WRITEBACK_SCRIPT, "--",
        blend, obj, modifier, target_node, target_input,
        attribute, domain or "POINT", data_type, values_path,
    ]
    try:
        result = subprocess.run(
            cmd, capture_output=True, text=True, timeout=300,
            encoding="utf-8", errors="replace",
        )
    except subprocess.TimeoutExpired:
        raise RuntimeError(f"Blender 写回超时（300 秒）：{blend}")

    payload = _result_json(result.stdout)
    if result.returncode != 0 or payload is None:
        detail = ((result.stdout or "") + "\n" + (result.stderr or "")).strip()
        raise RuntimeError("Blender 写回失败：\n" + (detail[-1600:] or "(无输出)"))
    return payload


def _domain_test(req: dict) -> dict:
    """域测试：导出属性 → 跑 compute() 对账 →（可选）把结果接回目标接口。"""
    code = _text(req.get("code"))
    if not code:
        raise ValueError("op=domain_test 需要 code（定义 compute(attrs) 的脚本）")

    target_node = _text(req.get("target_node"))
    target_input = _text(req.get("target_input"))
    if bool(target_node) != bool(target_input):
        raise ValueError("写回时 target_node 和 target_input 必须同时给；都不给就只对账")

    atol = float(req.get("atol", 1e-7))
    rtol = float(req.get("rtol", 1e-5))
    out_dir = tempfile.mkdtemp(prefix="domain_test_")
    try:
        json_path = os.path.join(out_dir, "attributes.json")
        _run_attr_export(
            _require(req, "blend"),
            _require(req, "object"),
            _require(req, "modifier"),
            _require(req, "attribute"),
            json_path,
        )
        with open(json_path, "r", encoding="utf-8") as handle:
            payload = json.load(handle)
        from .domain_test import run as run_domain

        result, produced = run_domain(
            payload, code=code, atol=atol, rtol=rtol, collect=True
        )
        out = {"op": "domain_test", **result}

        if target_node:
            records = payload.get("attributes") or []
            meta = records[0]
            name = meta["name"]
            if name not in produced:
                raise ValueError(
                    "脚本没有返回属性 %r 的结果，无法写回；compute 要返回 {属性名: 数组}" % name
                )
            values_path = os.path.join(out_dir, "values.json")
            with open(values_path, "w", encoding="utf-8") as handle:
                json.dump(produced[name], handle, ensure_ascii=False)
            out["writeback"] = _run_writeback(
                _require(req, "blend"),
                _require(req, "object"),
                _require(req, "modifier"),
                target_node,
                target_input,
                name,
                meta.get("domain"),
                meta.get("data_type"),
                values_path,
            )
        return out
    finally:
        shutil.rmtree(out_dir, ignore_errors=True)


def _mesh_file(req: dict) -> dict:
    loaded = load_mesh(_require(req, "path"))
    kind = _text(req.get("kind")) or "auto"
    if kind == "auto":
        kind = "pointcloud" if isinstance(loaded, trimesh.PointCloud) else "mesh"
    if kind == "mesh":
        summary = mesh_summary(_as_mesh(loaded), keys=_fields(req))
    elif kind == "pointcloud":
        summary = pointcloud_summary(loaded, keys=_fields(req))
    else:
        raise ValueError('kind 必须是 auto / mesh / pointcloud')
    return {"op": "mesh_file", "kind": kind, "summary": summary}


def run_request(req: dict) -> dict:
    if not isinstance(req, dict):
        raise ValueError("request 必须是 JSON 对象")
    op = _text(req.get("op"))
    if not op:
        raise ValueError(f"request 缺少 op；可用：{_OPS}")
    if op == "from_blend":
        return _from_blend(req)
    if op == "compare":
        return _compare(req)
    if op == "export_blend":
        return _export_blend(req)
    if op == "stage":
        return _stage(req)
    if op == "mesh_file":
        return _mesh_file(req)
    if op == "domain_test":
        return _domain_test(req)
    raise ValueError(f"未知 op {op!r}；可用：{_OPS}")


def _write(path: str, data: dict) -> None:
    with open(path, "w", encoding="utf-8") as handle:
        json.dump(data, handle, ensure_ascii=False, indent=2)


def main(argv) -> int:
    if len(argv) != 2:
        sys.stderr.write("ERROR: 用法 python -m meshkit.service <request.json>\n")
        return 2

    request_path = argv[1]
    result_path = ""
    try:
        with open(request_path, "r", encoding="utf-8") as handle:
            req = json.load(handle)
        result_path = _text(req.get("result_path"))
        result = run_request(req)
        result["ok"] = True
        if result_path:
            _write(result_path, result)
        print("[meshkit] %s ok" % result.get("op"))
        return 0
    except BaseException as exc:
        if result_path:
            try:
                _write(result_path, {"ok": False, "error": str(exc)})
            except Exception:
                pass
        traceback.print_exc()
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
