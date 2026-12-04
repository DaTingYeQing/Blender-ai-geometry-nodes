# -*- coding: utf-8 -*-
"""拟合子系统的共享数据契约。

这里只有纯数据定义和常量，不 import bpy、optuna、numpy。
引擎、Blender 人、Optuna 人、翻译官都只依赖本文件，彼此之间不互相 import。

一个回合的数据流：

    Blender socket 描述 ──schema_to_space──► 搜索空间
                                     │
                              Optuna 采样
                                     ▼
                                  原始值 ──raw_to_packed──► 打包值
                                                              │
                                                    packed_to_native
                                                              ▼
                                                    Blender 可赋值对象

"打包值"一律是普通 dict/list/number/str，可以直接 JSON 传输；
只有 packed_to_native 需要 mathutils（在 Blender 内调用）。
"""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any, Iterator, Tuple

from .errors import ConfigError

# ---------------------------------------------------------------- 字段类型

KIND_FLOAT = "float"
KIND_INT = "int"
KIND_BOOL = "bool"
KIND_VECTOR = "vector"
KIND_COLOR = "color"
KIND_ROTATION = "rotation"
KIND_MATRIX = "matrix"
KIND_GEOMETRY = "geometry"
KIND_FIXED = "fixed"

# Blender socket 归一化后的基类型 → 字段类型。
SOCKET_TO_KIND = {
    "Float": KIND_FLOAT,
    "Int": KIND_INT,
    "Bool": KIND_BOOL,
    "Vector": KIND_VECTOR,
    "Color": KIND_COLOR,
    "Rotation": KIND_ROTATION,
    "Matrix": KIND_MATRIX,
    "Geometry": KIND_GEOMETRY,
}

# ---------------------------------------------------------------- 分布类型

DIST_FLOAT = "float"
DIST_INT = "int"
DIST_CATEGORICAL = "categorical"

# ---------------------------------------------------------------- 数据结构


@dataclass(frozen=True)
class Component:
    """一个可采样的标量维度，对应 Optuna 的一次 suggest_*。"""

    key: str
    type: str
    low: float | None = None
    high: float | None = None
    step: float | None = None
    log: bool = False
    choices: Tuple[Any, ...] = ()


@dataclass(frozen=True)
class ParamSpec:
    """一个 Blender socket 的完整描述，可能展开成多个 Component。

    node 为空表示沿用目标节点（老配置）；多节点时每个参数都带自己的节点名。
    key 是 Optuna 里的唯一名（单节点时等于 identifier，多节点时是 "节点.identifier"）。
    """

    key: str
    label: str
    identifier: str
    kind: str
    components: Tuple[Component, ...] = ()
    fixed: bool = False
    default: Any = None
    node: str | None = None


@dataclass(frozen=True)
class SearchSpace:
    """一次实验的完整搜索空间。"""

    params: Tuple[ParamSpec, ...]

    def components(self) -> Iterator[Tuple[ParamSpec, Component]]:
        """按参数顺序展开所有可采样维度。"""
        for param in self.params:
            for component in param.components:
                yield param, component

    def component_keys(self) -> list[str]:
        return [component.key for _, component in self.components()]


# ---------------------------------------------------------------- 通用值转换
# as_text / as_number 原先在 config / translator / score_grouped 各有一份逐字
# 相同的实现，收敛到这里作为唯一实现，上层一律 import 这两个用。

def as_text(value: Any) -> str:
    """None → ""；其余 str() 后去首尾空白。"""
    return str(value).strip() if value is not None else ""


def as_number(value: Any, name: str) -> float:
    """把 JSON 值收敛成有限 float；不合规时抛 ConfigError（文案里带字段名）。"""
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ConfigError("%s 需要是数字，收到 %r" % (name, value))
    number = float(value)
    if not math.isfinite(number):
        raise ConfigError("%s 需要是有限数字，收到 %r" % (name, value))
    return number


# ---------------------------------------------------------------- 范围约束
# min<max 与 log 的约束原先散在 config / 卡片 / translator 各校验一遍，
# 文案还各写各的。收敛到这里，调用方只管拿文案（或直接拿来抛 ConfigError）。


def bounds_errors(name: str, low: float, high: float, *, log: bool = False,
                  step: Any = None, integer: bool = False) -> list[str]:
    """一段连续区间是否合规，返回所有违规文案（空列表 = 通过）。

    integer=True 时用 suggest_int 的语义：上下限可以相等（单点），
    log 下界要求 >=1；浮点要求 low<high 且 log 下界 >0，log 与 step 互斥。
    """
    problems: list[str] = []
    if integer:
        if not float(low) <= float(high):
            problems.append("%s 的 min 不能大于 max" % name)
        if log and float(low) < 1:
            problems.append("%s 开了 log，min 必须大于等于 1" % name)
        return problems
    if not low < high:
        problems.append("%s 的 min 必须小于 max" % name)
    if log and low <= 0:
        problems.append("%s 开了 log，min 必须大于 0" % name)
    if log and step is not None:
        problems.append("%s 不能同时开 log 和给 step" % name)
    return problems
