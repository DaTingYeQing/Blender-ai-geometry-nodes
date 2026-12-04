# -*- coding: utf-8 -*-
"""meshkit —— 网格能力层：Blender 导出 + 字段计算。

- stats.py            纯字段计算（trimesh / pyvista / manifold3d），不碰 bpy
- blender_export.py   Blender 内的几何导出（改接组输出 / Realize / 恢复）
- export_by_name.py   Blender 侧的一次性导出脚本

对外 API 保持不变：
    summarize_from_blender / export_from_blender / load_mesh /
    mesh_summary / pointcloud_summary
"""

import json
import os
import re
import tempfile

import gateway

from .stats import SUPPORTED, load_mesh, mesh_summary, pointcloud_summary  # noqa: F401


RESULT_PREFIX = "RESULT "


def _parse_result(stdout: str):
    """从 Blender 的 stdout 里取唯一的结构化结果行（RESULT {json}）。

    其余 stdout 只当日志，不参与解析——避免改一句中文文案就悄悄失配。
    """
    for line in (stdout or "").splitlines():
        text = line.strip()
        if not text.startswith(RESULT_PREFIX):
            continue
        raw = text[len(RESULT_PREFIX):]
        try:
            return json.loads(raw)
        except ValueError as exc:
            raise RuntimeError(
                f"Blender 的结果行不是合法 JSON：{exc}\n{raw[:400]}"
            ) from exc
    return None


def export_from_blender(
    blend_path: str,
    object_name: str,
    modifier_name: str,
    node_name: str,
    out_path: str = None,
    summary: str = None,
    frame: int = None,
):
    """从 Blender 按「物体 + 几何节点」导出并加载（GeometrySet 全量模式）。"""
    if summary is None or not str(summary).strip():
        raise ValueError("请写要探测什么数据（summary 必填）。")
    if modifier_name is None or not modifier_name.strip():
        raise ValueError(
            "必须指定几何节点修改器名字（modifier_name）。"
            "AI 需先打开场景确认物体上生效的几何节点修改器名字再调用。"
        )
    if out_path is None:
        # 每次调用独占一个临时目录，避免同名物体并发互相覆盖。
        out_path = os.path.join(tempfile.mkdtemp(prefix="meshkit_"), "mesh.ply")

    # 经总端进 Blender：脚本自己 open_mainfile，所以总端开空场景、不存盘，
    # blend 等作为业务字段交给 op=export（op→钩子脚本的映射在 gateway.catalog）。
    channel = gateway.call(
        "export",
        {
            "blend": blend_path,
            "object": object_name,
            "modifier": modifier_name,
            "node": node_name,
            "out": out_path,
            "frame": frame,
        },
        blend="new",
        save=False,
        timeout=300,
    )
    if not channel.get("ok"):
        combined = ((channel.get("stdout") or "") + (channel.get("stderr") or "")).strip()
        raise RuntimeError(
            f"Blender 导出失败: {blend_path} / '{object_name}'\n"
            f"（通道退出码 {channel.get('exit_code')}）\n"
            f"{combined or channel.get('error') or '(无输出)'}"
        )

    payload = channel.get("result")
    if not isinstance(payload, dict):
        payload = _parse_result(channel.get("stdout") or "")
    if payload is None:
        raise RuntimeError(
            "Blender 没有返回结果行（RESULT ...），无法判断导出结果。\n"
            f"stdout:\n{channel.get('stdout')}\nstderr:\n{channel.get('stderr')}"
        )

    files = {
        label: path
        for label, path in (payload.get("files") or {}).items()
        if path
    }
    loaded = {label: load_mesh(path) for label, path in files.items()}
    return {
        "components": payload.get("components") or list(files),
        "mesh": loaded.get("mesh"),
        "pointcloud": loaded.get("pointcloud"),
        "files": files,
        "skipped": payload.get("skipped") or [],
        # Blender 侧的原始计数，供摘要与 Blender 统计面板对齐
        "n_vertices": payload.get("n_vertices"),
        "n_faces": payload.get("n_faces"),
        "n_edges": payload.get("n_edges"),
    }


# 摘要类型注册表（新增类型 = 写一个 xxx_summary 函数 + 这里加一行）
_SUMMARY_TYPES = {"mesh": mesh_summary, "pointcloud": pointcloud_summary}
_UNSUPPORTED_SUMMARY_TYPES = ("curves", "volume")

_OUT_RE = re.compile(r"out\s*\(\s*['\"]?([a-zA-Z]+)['\"]?\s*\)", re.IGNORECASE)


def _parse_out(summary: str):
    match = _OUT_RE.search(summary)
    return match.group(1).lower() if match else None


def summarize_from_blender(
    blend_path: str,
    object_name: str,
    modifier_name: str,
    node_name: str,
    summary: str = None,
    frame: int = None,
    fields=None,
) -> dict:
    """从 Blender 按「物体 + 几何节点」取摘要（统一入口）。"""
    if summary is None or not str(summary).strip():
        raise ValueError("请写要探测什么数据（summary 必填）。")

    data_type = _parse_out(summary) or "all"

    if data_type in _UNSUPPORTED_SUMMARY_TYPES:
        return {
            "status": "type_unsupported",
            "requested": data_type,
            "available": None,
            "summary": None,
        }

    if data_type != "all" and data_type not in _SUMMARY_TYPES:
        raise ValueError(
            f"未知数据类型 '{data_type}'，可选: mesh / pointcloud / curves / volume / all"
        )

    try:
        result = export_from_blender(
            blend_path, object_name, modifier_name, node_name,
            out_path=None, summary=summary, frame=frame,
        )
    except RuntimeError as exc:
        if "没有此类型" in str(exc):
            return {
                "status": "type_not_found",
                "requested": data_type,
                "available": [],
                "summary": None,
            }
        raise

    counts = {
        "n_vertices": result.get("n_vertices"),
        "n_faces": result.get("n_faces"),
        "n_edges": result.get("n_edges"),
    }

    if data_type == "all":
        summaries = {}
        for component in result["components"]:
            if component == "mesh":
                summaries[component] = mesh_summary(
                    result[component], keys=fields, counts=counts
                )
            else:
                summaries[component] = _SUMMARY_TYPES[component](
                    result[component], keys=fields
                )
        return {
            "status": "ok",
            "requested": "all",
            "available": result["components"],
            "summary": summaries,
        }

    if data_type not in result["components"]:
        return {
            "status": "type_not_found",
            "requested": data_type,
            "available": result["components"],
            "summary": None,
        }

    if data_type == "mesh":
        summary = mesh_summary(result[data_type], keys=fields, counts=counts)
    else:
        summary = _SUMMARY_TYPES[data_type](result[data_type], keys=fields)

    return {
        "status": "ok",
        "requested": data_type,
        "available": result["components"],
        "summary": summary,
    }
