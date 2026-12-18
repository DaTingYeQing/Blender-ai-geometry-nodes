"""读出 workflow_state.json 的内容，供前端（TS 扩展）复用后端的查找规则。

查找规则只有一份：blender_channel.find_state_file（Pi Flow 查 flow，终端查 cwd/工作区）。
本脚本不实现规则，只调用并打印结果，避免前端再抄一份。

用法：
  python state_cli.py [--cwd=<目录>] [--state=<json路径>]
输出：
  找到 → stdout 打印 JSON（state_path + project/blend/flowId/group 等原字段），exit 0
  找不到 → stderr 说明，exit 1
"""

import argparse
import json
import os
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

import blender_channel  # noqa: E402


def main(argv):
    ap = argparse.ArgumentParser(add_help=False)
    ap.add_argument("--cwd", default=None)
    ap.add_argument("--state", default=None)
    ns, _ = ap.parse_known_args(argv)

    sp = blender_channel.find_state_file(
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
