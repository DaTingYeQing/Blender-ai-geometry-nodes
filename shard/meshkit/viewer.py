# -*- coding: utf-8 -*-
"""meshkit.viewer —— 交互预览：读脚本 SCHEMA 生成控件，拖参数全量重建。

用法（cwd 在 shard/）：
    python -m meshkit.viewer <payload.json>

payload：
    {"script": "...", "params": {...}, "stage": "parts" | null, "log_path": "..."}
    params 是初始值（省略用 SCHEMA 的 default）；stage 省略 = 完整链

窗口由 pyvista(VTK) 负责：控件只改参数，重建仍走 build(**params, stage=...)，
相机在重建前后保持不变。启动失败时把 traceback 写进 log_path。
"""

from __future__ import annotations

import json
import os
import sys
import traceback

import numpy as np
import pyvista as pv

from .stage import ProbeError, _load_module, _read_params, _read_stages, classify
from .stats import mesh_to_polydata

_COLORS = ("#c9d7f0", "#f0d7c9", "#cbebd3", "#f2d6e6", "#e6e0b8", "#d2d2d2")


def to_datasets(value):
    """把一段的状态换成 [(kind, pv 数据)]；kind 是 "mesh" 或 "points"。"""
    kind, payload = classify(value)
    if kind == "pointcloud":
        return [("points", pv.PolyData(np.asarray(payload, dtype=float)))]
    if kind == "mesh_list":
        return [("mesh", mesh_to_polydata(mesh)) for mesh in payload]
    return [("mesh", mesh_to_polydata(payload))]


class Viewer:
    """一块窗口装三类东西：标题、控件、几何。控件变了就整条链重跑。"""

    def __init__(self, module, script, schema, stages, params, stage):
        self.module = module
        self.script = script
        self.schema = schema
        self.stages = stages
        self.params = dict(params)
        self.stage = stage

        self.pl = pv.Plotter(window_size=(1280, 800))
        self.pl.set_background("#1f1f1f")
        self.pl.add_axes()

        # 主题里的 modern 滑块太胖（tube 占对角线 4%，像素上是 60px 高的粗条），
        # 多个控件叠下来会互相压住。全局限一次瘦，控件才能一行一个。
        slim = pv.global_theme.slider_styles.modern
        slim.tube_width = 0.005
        slim.slider_width = 0.015
        slim.slider_length = 0.015

        self._actors = []
        # 一行 = 标题文字 + 滑条 ≈ 0.06；控件多时把行距收窄，保证不挤出屏幕
        self._step = min(0.085, 0.78 / (len(schema) + 1))
        self._next_y = 0.855

    # ---------- 文字 ----------
    def _title(self) -> str:
        kind = "完整链" if self.stage is None else f"跑到 {self.stage}"
        pairs = "  ".join(f"{key}={_fmt(self.params[key])}" for key in self.schema)
        return f"{os.path.basename(self.script)} · {kind}\n{pairs}"

    # ---------- 布局 ----------
    def _next_pos(self):
        y = self._next_y
        self._next_y -= self._step
        return y

    def _rows(self):
        """一行控件：左边一个标签坑，右边一条 0.05~0.35 的滑条"""
        y = self._next_pos()
        return dict(pointa=(0.05, y), pointb=(0.35, y), style="modern")

    def _add_stage_widget(self) -> None:
        names = ["完整链", *self.stages]

        def callback(value):
            index = int(round(value))
            index = max(0, min(index, len(names) - 1))
            stage = None if index == 0 else self.stages[index - 1]
            if stage == self.stage:
                return                       # 建控件时的首次回调，不是用户拖动
            self.stage = stage
            self._rebuild(reset_camera=False)

        y = self._next_pos()
        self.pl.add_slider_widget(
            callback,
            rng=(0, len(names) - 1),
            value=0 if self.stage is None else self.stages.index(self.stage) + 1,
            title="stage: " + " / ".join(names),
            pointa=(0.05, y),
            pointb=(0.35, y),
            style="modern",
        )

    def _add_widget(self, key: str, spec: dict) -> None:
        if not isinstance(spec, dict):
            raise ProbeError(f"SCHEMA[{key!r}] 必须是对象")
        kind = str(spec.get("type") or "float").lower()
        default = spec.get("default")
        if default is None:
            raise ProbeError(f"SCHEMA[{key!r}] 缺少 default")
        if kind in ("float", "int"):
            self._add_number(key, spec, kind, default)
        elif kind == "bool":
            self._add_bool(key, bool(default))
        elif kind == "choices":
            self._add_choices(key, spec, default)
        else:
            raise ProbeError(
                f"SCHEMA[{key!r}].type={kind!r} 不支持；"
                "可用 float / int / bool / choices"
            )

    def _add_number(self, key: str, spec: dict, kind: str, default) -> None:
        lo = float(spec.get("min", default))
        hi = float(spec.get("max", default))
        if lo > hi:
            lo, hi = hi, lo
        if lo == hi:
            lo, hi = lo - 1.0, hi + 1.0

        def callback(value):
            new = int(round(value)) if kind == "int" else float(value)
            if new == self.params.get(key):
                return                       # 建控件时的首次回调，不是用户拖动
            self.params[key] = new
            self._rebuild(reset_camera=False)

        y = self._next_pos()
        self.pl.add_slider_widget(
            callback,
            rng=(lo, hi),
            value=float(default),
            title=key,
            pointa=(0.05, y),
            pointb=(0.35, y),
            style="modern",
        )

    def _add_bool(self, key: str, default: bool) -> None:
        def callback(value):
            new = bool(round(value))
            if new == self.params.get(key):
                return
            self.params[key] = new
            self._rebuild(reset_camera=False)

        y = self._next_pos()
        self.pl.add_slider_widget(
            callback,
            rng=(0, 1),
            value=1.0 if default else 0.0,
            title=key,
            pointa=(0.05, y),
            pointb=(0.35, y),
            style="modern",
        )

    def _add_choices(self, key: str, spec: dict, default) -> None:
        options = list(spec.get("choices") or [])
        if not options:
            raise ProbeError(f"SCHEMA[{key!r}].choices 不能为空")
        if default not in options:
            raise ProbeError(f"SCHEMA[{key!r}].default 必须是 choices 之一")

        # 滑条标题直接从 options 里取，所以把 key 写进每个选项：拖动时标题自动变成「key = 选项」
        labels = [f"{key} = {option}" for option in options]

        def callback(text):
            if text not in labels:
                return
            new = options[labels.index(text)]
            if new == self.params.get(key):
                return                       # 建控件时的首次回调，不是用户拖动
            self.params[key] = new
            self._rebuild(reset_camera=False)

        row = self._rows()
        try:
            self.pl.add_text_slider_widget(
                callback, labels, value=options.index(default), title=key, **row
            )
        except TypeError:                       # pyvista ≥0.45 去掉了 title 参数
            self.pl.add_text_slider_widget(
                callback, labels, value=options.index(default), **row
            )

    # ---------- 几何 ----------
    def _put_text(self, name: str, text: str, position: str, color: str) -> None:
        """同名 add_text 会就地替换，标题和报错都靠这个刷新。"""
        self.pl.add_text(
            text,
            position=position,
            font_size=11,
            color=color,
            name=name,
            render=False,
        )

    def _drop_text(self, name: str) -> None:
        try:
            self.pl.remove_actor(name, render=False)
        except Exception:
            pass

    def _show_error(self, exc: Exception) -> None:
        message = f"{type(exc).__name__}: {exc}"
        self._put_text("error", message[:400], "lower_left", "#ff6b6b")
        self.pl.render()

    def _clear_error(self) -> None:
        self._drop_text("error")

    def _rebuild(self, reset_camera: bool) -> None:
        self._put_text("title", self._title(), "upper_left", "#dddddd")

        try:
            value = self.module.build(**self.params, stage=self.stage)
            datasets = to_datasets(value)
        except Exception as exc:  # 参数越界就地报，不关窗
            self._show_error(exc)
            return

        for actor in self._actors:
            try:
                self.pl.remove_actor(actor, render=False)
            except Exception:
                pass
        self._actors.clear()

        for index, (kind, data) in enumerate(datasets):
            color = _COLORS[index % len(_COLORS)]
            if kind == "points":
                actor = self.pl.add_mesh(
                    data,
                    color="#8ab4f8",
                    point_size=8,
                    render_points_as_spheres=True,
                    render=False,
                )
            else:
                actor = self.pl.add_mesh(
                    data,
                    color=color,
                    show_edges=True,
                    edge_color="#333333",
                    smooth_shading=False,
                    render=False,
                )
            self._actors.append(actor)

        self._clear_error()
        if reset_camera:
            self.pl.reset_camera()
        self.pl.render()

    def show(self) -> None:
        self._put_text("title", self._title(), "upper_left", "#dddddd")
        self._add_stage_widget()
        for key, spec in self.schema.items():
            self._add_widget(key, spec)
        self._rebuild(reset_camera=True)
        self.pl.show(title=f"mesh viewer · {os.path.basename(self.script)}")


def _fmt(value) -> str:
    if isinstance(value, float):
        return f"{value:.4g}"
    return str(value)


def run(payload: dict) -> None:
    script = os.path.abspath(str(payload.get("script") or "").strip())
    if not script or not os.path.isfile(script):
        raise ProbeError(f"找不到脚本：{script or '(空)'}")

    module = _load_module(script)
    schema = getattr(module, "SCHEMA", None)
    if not isinstance(schema, dict) or not schema:
        raise ProbeError("脚本缺少 SCHEMA：参数表和 build 的 key 必须对应")
    stages = _read_stages(module)
    build = getattr(module, "build", None)
    if not callable(build):
        raise ProbeError("脚本缺少 build(**params, stage=None)")

    params = _read_params(module, payload.get("params") or {})

    raw_stage = payload.get("stage")
    stage = str(raw_stage).strip() if raw_stage not in (None, "") else ""
    stage = stage or None
    if stage is not None and stage not in stages:
        raise ProbeError(f"stage 必须是 {stages} 之一，收到 {stage!r}")

    Viewer(module, script, schema, stages, params, stage).show()


def main(argv) -> int:
    if len(argv) != 2:
        sys.stderr.write("ERROR: 用法 python -m meshkit.viewer <payload.json>\n")
        return 2

    payload_path = argv[1]
    log_path = ""
    try:
        with open(payload_path, "r", encoding="utf-8") as handle:
            payload = json.load(handle)
        log_path = str(payload.get("log_path") or "").strip()
        run(payload)
        return 0
    except BaseException as exc:
        detail = traceback.format_exc()
        if log_path:
            try:
                with open(log_path, "w", encoding="utf-8") as handle:
                    handle.write(detail)
            except OSError:
                pass
        sys.stderr.write(detail)
        return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
