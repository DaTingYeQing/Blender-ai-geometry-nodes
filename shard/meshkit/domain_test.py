# -*- coding: utf-8 -*-
"""meshkit.domain_test —— 把 AI 的公式跑在导出的域数据上，与 blend 属性逐元素对账。

用在 py 工具的「域测试」模式：
    blend 导出的属性值（float32 精度） vs AI 脚本 compute() 算出的值（float64）
    按 atol + rtol * max(|expected|, |actual|) 判等，给出差异统计和最大偏差位置。

脚本约定：
    def compute(attrs):
        # attrs: {"属性名": values}，values 是标量 list 或 vec 的 list[list]
        return attrs["height"] * 2      # 单属性可以直接返回数组
        # 也可以 return {"height": ...}
"""

import numpy as np


def _plain(value):
    if isinstance(value, (np.floating, float)):
        return float(value)
    if isinstance(value, (np.integer, int)):
        return int(value)
    return value


def _stats(expected, actual, atol: float, rtol: float) -> dict:
    exp = np.asarray(expected, dtype=np.float64)
    act = np.asarray(actual, dtype=np.float64)
    if exp.shape != act.shape:
        raise ValueError(
            "形状对不上：blend 导出 %s，脚本返回 %s；公式要按原形状返回"
            % (exp.shape, act.shape)
        )

    is_vec = exp.ndim > 1
    per_element = int(np.prod(exp.shape[1:])) if is_vec else 1
    n_elements = int(exp.shape[0]) if exp.ndim >= 1 else 1

    diff = np.abs(exp - act)
    finite = np.isfinite(diff)
    nonfinite = ~(np.isfinite(exp) & np.isfinite(act))
    tol = atol + rtol * np.maximum(np.abs(exp), np.abs(act))
    bad = (diff > tol) | nonfinite

    n_bad = int(np.count_nonzero(bad))
    if diff.size == 0:
        max_abs = 0.0
        max_rel = 0.0
    else:
        max_abs = float(diff[finite].max()) if finite.any() else float("inf")
        denom = np.maximum(np.abs(exp), np.maximum(np.abs(act), 1e-12))
        rel = (diff / denom)[finite]
        max_rel = float(rel.max()) if rel.size else float("inf")

    worst = None
    if n_bad:
        score = np.where(finite, diff, np.inf)
        score = np.where(bad, score, -1.0)
        flat = int(np.argmax(score))
        element = flat // per_element
        peak = float(score.reshape(-1)[flat])
        worst = {
            "index": element,
            "flat_index": flat,
            "blend": _plain(exp.reshape(-1)[flat]),
            "script": _plain(act.reshape(-1)[flat]),
            "abs": peak if np.isfinite(peak) else None,
        }
        if is_vec and per_element > 1:
            worst["component"] = flat % per_element

    return {
        "n_elements": n_elements,
        "n_values": int(exp.size),
        "n_bad": n_bad,
        "atol": float(atol),
        "rtol": float(rtol),
        "max_abs": max_abs if np.isfinite(max_abs) else None,
        "max_rel": max_rel if np.isfinite(max_rel) else None,
        "worst": worst,
    }


def _load_compute(code: str):
    namespace = {}
    exec(compile(code, "<domain_test>", "exec"), namespace)
    compute = namespace.get("compute")
    if not callable(compute):
        raise ValueError(
            "脚本必须定义 compute(attrs)：接收 {'属性名': 值数组}，返回同样形状的结果"
        )
    return compute


def run(payload: dict, code: str, atol: float = 1e-7, rtol: float = 1e-5,
        collect: bool = False):
    records = payload.get("attributes") or []
    if not records:
        raise ValueError("导出的 JSON 里没有属性数据")

    expected = {record["name"]: record for record in records}
    attrs = {name: record["values"] for name, record in expected.items()}

    produced = _load_compute(code)(attrs)

    if isinstance(produced, list):
        if len(expected) != 1:
            raise ValueError("脚本只返回了一个数组，但导出里有多个属性；请返回 {属性名: 数组}")
        produced = {next(iter(expected)): produced}
    if not isinstance(produced, dict):
        raise ValueError("compute 必须返回 {属性名: 数组}（单属性时也可以直接返回数组）")

    result = {
        "blend": payload.get("blend"),
        "object": payload.get("object"),
        "modifier": payload.get("modifier") or payload.get("node_group"),
        "attributes": {},
        "missing": sorted(set(expected) - set(produced)),
        "extra": sorted(set(produced) - set(expected)),
    }
    for name, values in produced.items():
        if name not in expected:
            continue
        meta = expected[name]
        stats = _stats(meta["values"], values, atol, rtol)
        result["attributes"][name] = {
            "domain": meta.get("domain"),
            "data_type": meta.get("data_type"),
            "value_shape": meta.get("value_shape"),
            **stats,
        }
    if collect:
        return result, produced
    return result
