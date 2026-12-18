# -*- coding: utf-8 -*-
"""gateway.cli —— 命令行入口（`python -m gateway.cli ...`）。

    python -m gateway.cli -e "<代码>" [选项] [-- 脚本参数...]
    python -m gateway.cli --check

参数与返回沿用既有约定，TS 侧可零改动迁移。
"""

import json
import os
import sys

from . import config, state
from .host import run, _resolve_blender_exe


def _parse_argv(argv):
    """解析命令行。返回 (选项字典, 错误信息)。错误信息非 None 时表示参数有问题。"""
    opts = {
        "check": False,
        "json": False,
        "code": None,
        "script": None,
        "blend": None,
        "save": None,
        "cwd": None,
        "state": None,
        "timeout": 120,
        "script_args": [],
    }

    if "--" in argv:
        i = argv.index("--")
        head = list(argv[:i])
        opts["script_args"] = list(argv[i + 1:])
    else:
        head = list(argv)

    positional = []
    j = 0
    while j < len(head):
        a = head[j]
        if a == "-e":
            if j + 1 >= len(head):
                return None, "ERROR: -e 后面需要跟一段 Python 代码"
            opts["code"] = head[j + 1]
            j += 2
            continue
        if a == "--check":
            opts["check"] = True
        elif a == "--json":
            opts["json"] = True
        elif a.startswith("--read="):
            v = a.split("=", 1)[1].strip()
            opts["blend"] = v or None
        elif a.startswith("--save="):
            v = a.split("=", 1)[1].strip()
            opts["save"] = v or None
        elif a.startswith("--cwd="):
            v = a.split("=", 1)[1].strip()
            opts["cwd"] = v or None
        elif a.startswith("--state="):
            v = a.split("=", 1)[1].strip()
            opts["state"] = v or None
        elif a.startswith("--timeout="):
            v = a.split("=", 1)[1].strip()
            try:
                opts["timeout"] = int(v)
            except ValueError:
                return None, "ERROR: --timeout 需要是整数秒，收到：%r" % v
        elif a.startswith("-") and a != "-":
            return None, "ERROR: 未知选项 %s" % a
        else:
            positional.append(a)
        j += 1

    if opts["check"]:
        if opts["code"] is not None or positional:
            return None, "ERROR: --check 不能和代码/脚本一起用"
        return opts, None

    if opts["code"] is not None and opts["code"].strip() == "":
        return None, "ERROR: -e 后面是空的，需要给一段 Python 代码"

    if positional:
        return None, "ERROR: 不支持直接传脚本文件，请用 -e <代码>（或用 --check 自检）"
    if opts["code"] is None:
        return None, "ERROR: 需要给 -e <代码>（或用 --check 自检）"
    return opts, None


def _do_check() -> int:
    """自检：打印 blender.exe 路径、Blender 版本、工作区建档状况。"""
    print("=== gateway 自检 ===")
    print("地址簿      : %s" % (config.env_json_path() or "(没找到 py_environment.json)"))

    exe, err = _resolve_blender_exe()
    if err:
        print("blender.exe : 未找到")
        print(err)
        return 1
    print("blender.exe : %s" % exe)
    if not os.path.exists(exe):
        print("警告        : 这个文件不存在，请检查 py_environment.json")

    try:
        import subprocess
        proc = subprocess.run([exe, "--version"], capture_output=True, timeout=60)
        text = (proc.stdout or b"").decode("utf-8", errors="replace").strip()
        first = text.splitlines()[0] if text else ""
        print("Blender 版本: %s" % (first or "(无法获取)"))
    except Exception as exc:
        print("Blender 版本: 获取失败（%s）" % exc)

    print("工作区      : %s" % (config.workspace() or "(拿不到)"))
    sp = state.find_state_file()
    if sp:
        print("workflow_state.json : %s" % sp)
        try:
            with open(sp, "r", encoding="utf-8") as f:
                data = json.load(f)
            b = data.get("blend")
            print("  blend     : %s" % (b if b else "(没有 blend 字段)"))
        except Exception as exc:
            print("  （解析失败：%s）" % exc)
    else:
        print("workflow_state.json : 不存在（还没选择工程或建档：请先选择工程，新工程用 wf_plan 建档）")
    return 0


def main(argv) -> int:
    """命令行主函数，返回进程退出码。"""
    opts, err = _parse_argv(argv)
    if err:
        sys.stderr.write(err + "\n")
        return 2

    if opts["check"]:
        return _do_check()

    result = run(
        code=opts["code"],
        script=None,
        blend=opts["blend"],
        save=opts["save"],
        cwd=opts["cwd"],
        state_path=opts["state"],
        timeout=opts["timeout"],
        script_args=opts["script_args"],
    )

    if opts["json"]:
        sys.stdout.write(json.dumps(result, ensure_ascii=False, indent=2) + "\n")
        if result["ok"]:
            return 0
        code = result["exit_code"]
        return code if isinstance(code, int) and code > 0 else 1

    if result["stdout"]:
        sys.stdout.write(result["stdout"])
    if result["stderr"]:
        sys.stderr.write(result["stderr"])
    if result["error"]:
        sys.stderr.write(result["error"] + "\n")

    code = result["exit_code"]
    if not isinstance(code, int) or code < 0:
        code = 0 if result["ok"] else 1
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
