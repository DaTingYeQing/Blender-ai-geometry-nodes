# -*- coding: utf-8 -*-
"""gateway.client —— 适配层（“人”）调用邮局的唯一 SDK。

适配层只说：`call("build", {字段...})`。它不需要知道钩子脚本在哪、用什么参数顺序 ——
这些都在 catalog 里。client 负责把 op 解析成“钩子脚本 + argv”，再交给 host 去起进程。

约定：
  - 只 import 契约/目录/host/state，不 import 任何钩子实现；
  - 与 host.run 一样，任何情况下都不抛异常，失败返回 ok=False 的信封
    （参数整形出错也算失败，不把异常漏给调用方）；
  - session 模式先按 state_path 把 blend 解析出来，不静默丢参数。
"""

import time

from . import catalog, host, state
from .contract import empty_result, fail


def call(op, args=None, *, mode=None, blend=None, save=None,
         cwd=None, state_path=None, timeout=120, startup_timeout=60):
    """按 op 调一次钩子。返回信封 dict（one-shot 见 host.run，session 见 session.call）。

    参数：
      op              能力名（catalog 里的键）
      args            该 op 的业务字段（见 catalog 的参数整形 / 会话钩子签名）
      mode            "oneshot" | "session"；None/"auto" 用卡片默认
      blend / save / cwd / state_path / timeout  同 host.run；session 用 blend 当会话键
      startup_timeout session 首次拉起进程的等待上限
    """
    started = time.monotonic()
    result = empty_result()

    card = catalog.get(op)
    if card is None:
        return fail(
            result,
            "ERROR: 未知 op %r（可用：%s）" % (op, ", ".join(sorted(catalog.CATALOG))),
            started,
        )

    if args is None:
        args = {}
    if not isinstance(args, dict):
        return fail(
            result,
            "ERROR: op=%s 的 args 必须是对象，收到的是 %s"
            % (op, type(args).__name__),
            started,
        )

    use_mode = str(mode or card.mode or "oneshot").strip().lower()
    if use_mode == "auto":
        use_mode = card.mode or "oneshot"
    if use_mode not in ("oneshot", "session"):
        return fail(
            result,
            "ERROR: op=%s 的 mode 只能是 oneshot / session，收到 %r"
            % (op, mode),
            started,
        )

    if use_mode == "session":
        if not card.session_module:
            return fail(
                result,
                "ERROR: op=%s 不支持 session 模式（请用 oneshot）" % op,
                started,
            )
        # 会话按 .blend 复用进程；state_path 在这里先解析成具体档，避免被静默丢掉。
        if blend is None and state_path:
            blend = state.resolve_blend(None, cwd, state_path)
            if blend is None:
                return fail(result, state.NO_BLEND_MESSAGE, started)
        from . import session as _session
        return _session.call(
            blend, op=op, args=args, timeout=timeout,
            cwd=cwd, startup_timeout=startup_timeout,
        )

    # --- one-shot ---
    try:
        if card.script_key:
            script = args.get(card.script_key)
            if script is None or str(script).strip() == "":
                raise KeyError(card.script_key)
            script = str(script)
        else:
            script = card.script
        script_args = card.argv(args) if card.argv else []
    except KeyError as exc:
        key = exc.args[0] if exc.args else "?"
        return fail(result, "ERROR: op=%s 缺少参数 %s" % (op, key), started)
    except Exception as exc:
        # argv 整形也会遇到脏值（如 frame 不是整数），一律收成信封，不往外抛。
        return fail(
            result,
            "ERROR: op=%s 参数整形失败（%s）：%s"
            % (op, type(exc).__name__, exc),
            started,
        )

    return host.run(
        script=script,
        blend=blend,
        save=save,
        cwd=cwd,
        state_path=state_path,
        timeout=timeout,
        script_args=script_args,
    )
