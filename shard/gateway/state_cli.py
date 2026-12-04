# -*- coding: utf-8 -*-
"""gateway.state_cli —— 读出 workflow_state.json，供前端（TS）复用后端查找规则。

查找规则只有一份：gateway.state.find_state_file。本脚本只调用并打印结果。

用法（两种都支持）：
  python -m gateway.state_cli [--cwd=<目录>] [--state=<json路径>]
  python <shard>/gateway/state_cli.py [--cwd=...]
输出：找到 → stdout JSON（state_path + 原字段），exit 0；找不到 → stderr，exit 1。
"""

import argparse
import json
import os
import sys

_SHARD = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _SHARD not in sys.path:
    sys.path.insert(0, _SHARD)

from gateway.state import find_state_file  # noqa: E402


def main(argv):
    ap = argparse.ArgumentParser(add_help=False)
    ap.add_argument("--cwd", default=None)
    ap.add_argument("--state", default=None)
    ns, _ = ap.parse_known_args(argv)

    sp = find_state_file(
        state_path=(ns.state or "").strip() or None,
        cwd=(ns.cwd or "").strip() or None,
    )
    if not sp:
        print("没找到 workflow_state.json（先 wf_plan 建档）", file=sys.stderr)
        return 1
    try:
        with open(sp, "r", encoding="utf-8") as f:
            data = json.load(f)
    except Exception as e:
        print("读不了 %s（%s: %s）" % (sp, type(e).__name__, e), file=sys.stderr)
        return 1
    if not isinstance(data, dict):
        data = {"value": data}
    out = {"state_path": sp}
    out.update(data)
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
