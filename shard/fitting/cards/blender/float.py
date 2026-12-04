# -*- coding: utf-8 -*-
"""float 卡片：单个标量搜索维度。"""

from ...contract import DIST_CATEGORICAL, DIST_FLOAT, Component, bounds_errors
from ...errors import ConfigError
from ._common import pack, param_with

KIND = "float"


def build(param, spec):
    if "choices" in spec:
        choices = spec["choices"]
        if not all(
            isinstance(item, (int, float)) and not isinstance(item, bool)
            for item in choices
        ):
            raise ConfigError("%s 是 float，choices 只能是数字" % param.identifier)
        component = Component(
            key=param.key, type=DIST_CATEGORICAL, choices=tuple(choices)
        )
        return param_with(param, (component,))

    if spec.get("min") is None:
        raise ConfigError("%s 需要给 min/max 或 choices" % param.identifier)
    low, high = float(spec["min"]), float(spec["max"])
    step = spec.get("step")
    log = bool(spec.get("log")) if spec.get("log") is not None else False
    problems = bounds_errors(param.identifier, low, high, log=log, step=step)
    if problems:
        raise ConfigError(problems[0])
    component = Component(
        key=param.key, type=DIST_FLOAT, low=low, high=high, step=step, log=log
    )
    return param_with(param, (component,))


__all__ = ["KIND", "build", "pack"]
