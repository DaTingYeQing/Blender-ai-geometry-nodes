# -*- coding: utf-8 -*-
"""gateway.driver —— 在 Blender 进程里跑的引导脚本（写成字符串，运行时落临时文件）。

它负责：注入 depsgraph 自动同步代理 → 读 job → 跑用户代码/脚本 → finally 存盘 →
算准退出码。这里只存放源码字符串，真正执行由 host 写入临时目录后交给 blender --python。

注意：字符串里的 `\\n` 是给 driver 源码用的转义，最终落盘后是 driver 里的 `\n`。
"""

DRIVER_SOURCE = '''# -*- coding: utf-8 -*-
"""gateway 的 Blender 内引导脚本（自动生成，请勿手改）。"""
import json
import os
import runpy
import sys
import traceback

_EXIT_CODE = 0

# 结构化运行元信息：存盘结果 / 是否真出过 traceback。
# 由 host 通过 GATEWAY_META 指一个文件路径，driver 在 finally 里写；host 读文件，
# 不再靠 grep stdout 里的 "[gateway] saved ->" 或 stderr 里的 "Traceback"。
_SAVED = None
_SAVE_ERROR = None
_SEEN_TRACEBACK = False


# ---------------------------------------------------------------------------
# 自动同步：把「改了值但没打 tag」在求值入口处补上
# ---------------------------------------------------------------------------
# 背景：几何节点修改器的 socket 值存在 ID 属性里，改它不会给 depsgraph 打脏
# 标记。而 bpy.context.view_layer.update() 只重算「已打标记」的 ID，所以不打
# tag 时它是 no-op —— 表现为「改了值，读到的还是旧几何，而且不报错」。
#
# 做法：执行用户代码之前，把 sys.modules["bpy"] 换成一个极薄的代理，只在两个
# 求值入口被调用前补一次 tag：
#     bpy.context.view_layer.update()
#     bpy.context.evaluated_depsgraph_get()
# 其余一切原样转发（data / ops / types / props），对用户代码透明。用户自己显式
# 调用它们时同样受益 —— 所以「AI 写不写刷新都生效」。
#
# 关闭：设 GATEWAY_NO_AUTOSYNC=1（在大循环里反复读几何、在意性能时）。
_AUTOSYNC_DISABLED = os.environ.get("GATEWAY_NO_AUTOSYNC") == "1"

if not _AUTOSYNC_DISABLED:
    try:
        import types as _types
        import bpy as _real_bpy

        def _sync_all():
            """给所有物体补 tag —— 补上之后 view_layer.update() 才有东西可算。"""
            for _o in _real_bpy.data.objects:
                try:
                    _o.update_tag(refresh={"DATA"})
                except Exception:
                    pass

        class _ViewLayerProxy:
            """只重写 update()，其余全部转发给真的 view_layer。"""

            def __init__(self, real):
                object.__setattr__(self, "_real", real)

            def update(self, *args, **kwargs):
                _sync_all()
                return self._real.update(*args, **kwargs)

            def __getattr__(self, name):
                return getattr(self._real, name)

            def __setattr__(self, name, value):
                setattr(self._real, name, value)

        class _ContextProxy:
            """只加工 view_layer 和 evaluated_depsgraph_get，其余转发。"""

            def __init__(self, real):
                object.__setattr__(self, "_real", real)

            @property
            def view_layer(self):
                return _ViewLayerProxy(self._real.view_layer)

            def evaluated_depsgraph_get(self, *args, **kwargs):
                _sync_all()
                return self._real.evaluated_depsgraph_get(*args, **kwargs)

            def __getattr__(self, name):
                return getattr(self._real, name)

            def __setattr__(self, name, value):
                setattr(self._real, name, value)

        class _BpyProxy(_types.ModuleType):
            """bpy 模块的替身：只有 context 被加工，其余原样透传。"""

            def __getattr__(self, name):
                if name == "context":
                    return _ContextProxy(_real_bpy.context)
                return getattr(_real_bpy, name)

        sys.modules["bpy"] = _BpyProxy("bpy")
    except Exception:
        # 注入失败绝不能影响主流程：退回「不注入」，一切照旧
        traceback.print_exc()
        sys.stderr.write("[gateway] 自动同步注入失败，本次不注入\\n")


def _fallback_sync():
    """存盘前的兜底同步：保证落盘的几何反映脚本最后改的值。

    与上面的代理相互独立：即使代理被 GATEWAY_NO_AUTOSYNC 关掉，
    这一步也照做（每轮只跑一次，开销可忽略）。
    """
    try:
        import bpy as _bpy_now
        for _o in _bpy_now.data.objects:
            try:
                _o.update_tag(refresh={"DATA"})
            except Exception:
                pass
        _bpy_now.context.view_layer.update()
    except Exception:
        pass


def _save_blend(path):
    """在 finally 里存盘：脚本就算崩了，结果也能落盘。"""
    global _EXIT_CODE, _SAVED, _SAVE_ERROR
    try:
        import bpy  # 只有身处 Blender 里才 import 得到
    except Exception as exc:
        traceback.print_exc()
        _SAVE_ERROR = "import bpy 失败：%s: %s" % (type(exc).__name__, exc)
        sys.stderr.write("[gateway] 无法 import bpy，存盘失败\\n")
        _EXIT_CODE = 1
        return
    try:
        parent = os.path.dirname(path)
        if parent:
            os.makedirs(parent, exist_ok=True)
        bpy.ops.wm.save_as_mainfile(filepath=path)
        _SAVED = path
        sys.stdout.write("[gateway] saved -> %s\\n" % path)
    except Exception as exc:
        _SAVE_ERROR = "%s: %s" % (type(exc).__name__, exc)
        traceback.print_exc()
        sys.stderr.write("[gateway] 存盘失败 -> %s\\n" % path)
        _EXIT_CODE = 1


def _write_meta():
    """把本次运行的元信息写给 host；没有 GATEWAY_META 就什么都不做。"""
    path = os.environ.get("GATEWAY_META", "")
    if not path:
        return
    try:
        with open(path, "w", encoding="utf-8") as f:
            json.dump({
                "saved": _SAVED,
                "save_error": _SAVE_ERROR,
                "traceback": _SEEN_TRACEBACK,
            }, f, ensure_ascii=False)
    except Exception:
        pass


def _load_job():
    """从环境变量读任务文件路径（不放 argv 里，避免引号/顺序问题）。"""
    raw = os.environ.get("GATEWAY_JOB", "")
    if not raw:
        sys.stderr.write("[gateway] 缺少 GATEWAY_JOB 环境变量\\n")
        return None
    try:
        with open(raw, "r", encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        traceback.print_exc()
        return None


def main():
    global _EXIT_CODE, _SEEN_TRACEBACK

    job = _load_job()
    if job is None:
        _write_meta()
        return 2

    kind = job.get("kind")
    src = job.get("src")
    save = job.get("save")
    label = job.get("label") or "<gateway>"

    try:
        if kind == "file":
            # 把脚本所在目录插到 sys.path[0]，脚本里 import 同目录模块才找得到
            src_dir = os.path.dirname(os.path.abspath(src))
            if src_dir and (not sys.path or sys.path[0] != src_dir):
                sys.path.insert(0, src_dir)
            runpy.run_path(src, run_name="__main__")
        elif kind == "code":
            code_obj = compile(src, label, "exec")
            globs = {
                "__name__": "__main__",
                "__file__": label,
                "__builtins__": __builtins__,
            }
            exec(code_obj, globs)
        else:
            sys.stderr.write("[gateway] 未知 kind: %r\\n" % (kind,))
            _EXIT_CODE = 2
    except SystemExit as exc:
        # 显式退出：取它的 code 当退出码，不打印 traceback
        code = exc.code
        if code is None:
            _EXIT_CODE = 0
        elif isinstance(code, int):
            _EXIT_CODE = code
        else:
            sys.stderr.write("%s\\n" % (code,))
            _EXIT_CODE = 1
    except BaseException:
        _SEEN_TRACEBACK = True
        traceback.print_exc()
        _EXIT_CODE = 1
    finally:
        # 存盘放 finally：即使上面抛了异常，这里也一定跑到
        # 存盘前先兜底同步，否则落盘的是脚本改值之前的旧几何
        _fallback_sync()
        if save:
            _save_blend(save)
        _write_meta()

    try:
        sys.stdout.flush()
    except Exception:
        pass
    try:
        sys.stderr.flush()
    except Exception:
        pass
    return _EXIT_CODE


if __name__ == "__main__":
    # 注意：绝不修改 sys.argv —— 目标脚本靠扫 sys.argv 拿自己的参数
    sys.exit(main())
'''
