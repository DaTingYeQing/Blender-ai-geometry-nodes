# -*- coding: utf-8 -*-
"""底座：把 fit 的“写值 → 求值 → 导出网格”接到常驻总端会话上。

旧实现自起常驻 Blender；现在统一走 gateway.session：
同一个 .blend 的常驻进程由总端池管理，底座只按 op 发业务请求。

对外 API 保持不变（engine 与卡片零改动）：
    start / stop / kill / __enter__ / __exit__
    read_schema / evaluate / ping
    alive / pid / ready

op 到 in-Blender 钩子的映射在 gateway.catalog（fit_schema / fit_eval）。
"""

from __future__ import annotations

import os
import subprocess
import sys
import tempfile
from typing import Sequence

import gateway
from gateway.config import blender_exe


class EngineError(RuntimeError):
    """底座出错：启动失败、请求失败、进程退出等。"""


class EngineTimeout(EngineError):
    """等待响应超时；抛出后底座已被终止，不可继续使用。"""


class BlenderBase:
    """常驻 Blender 会话（经 gateway.session）。生命周期：start → read_schema/evaluate → stop。"""

    def __init__(
        self,
        blend: str,
        *,
        object_name: str,
        modifier_name: str,
        node_name: str,
        input_nodes: Sequence[str] | None = None,
        frame: int | None = None,
        blender_exe: str | None = None,
        startup_timeout: float = 180.0,
        eval_timeout: float = 300.0,
    ) -> None:
        self.blend = os.path.abspath(blend) if blend else blend
        self.object_name = object_name
        self.modifier_name = modifier_name
        self.node_name = node_name
        self.input_nodes = [str(name) for name in (input_nodes or [])]
        self.frame = int(frame) if frame is not None else None
        self.blender_exe = blender_exe
        self.startup_timeout = float(startup_timeout)
        self.eval_timeout = float(eval_timeout)

        self._started = False
        self._schema: dict | None = None
        self._ready: dict | None = None
        self._last_pid: int | None = None

    # ------------------------------------------------------------- 生命周期

    def _cfg(self) -> dict:
        cfg = {
            "object": self.object_name,
            "modifier": self.modifier_name,
            "node": self.node_name,
            "input_nodes": list(self.input_nodes),
        }
        if self.frame is not None:
            cfg["frame"] = self.frame
        return cfg

    def _call(self, op: str, extra: dict | None = None, timeout: float | None = None) -> dict:
        args = self._cfg()
        if extra:
            args.update(extra)
        env = gateway.call(
            op,
            args,
            mode="session",
            blend=self.blend,
            timeout=timeout if timeout is not None else self.eval_timeout,
            startup_timeout=self.startup_timeout,
        )
        if env.get("pid"):
            self._last_pid = env["pid"]
        if not env.get("ok"):
            error = env.get("error") or "未知错误"
            tb = env.get("traceback")
            message = error + (("\n" + tb) if tb else "")
            if "TimeoutError" in error or "超时" in error:
                raise EngineTimeout(message)
            raise EngineError(message)
        return env.get("result") or {}

    def start(self) -> "BlenderBase":
        if self.blender_exe:
            os.environ["BLENDER_EXE"] = self.blender_exe
        if not self.blend or not os.path.isfile(self.blend):
            raise EngineError("找不到 .blend：%r" % (self.blend,))
        try:
            # 打开会话并校验目标（等价于旧 host 启动时解析 target + 推进帧）
            self._schema = self._call("fit_schema", timeout=self.startup_timeout)
            self._started = True
            self._ready = {"pid": self._last_pid}
            return self
        except BaseException:
            self.stop()
            raise

    def stop(self) -> None:
        try:
            gateway.session.close(self.blend)
        except Exception:
            pass
        self._started = False

    def kill(self) -> None:
        self.stop()

    def __enter__(self) -> "BlenderBase":
        return self.start()

    def __exit__(self, exc_type, exc, tb) -> None:
        self.stop()

    # ------------------------------------------------------------- 公开操作

    @property
    def pid(self) -> int | None:
        return self._last_pid

    @property
    def alive(self) -> bool:
        if not self._started:
            return False
        try:
            return gateway.session.is_alive(self.blend)
        except Exception:
            return False

    @property
    def ready(self) -> dict | None:
        return self._ready

    def ping(self) -> dict:
        env = gateway.call(
            "ping", {}, mode="session", blend=self.blend,
            timeout=min(self.eval_timeout, 30.0), startup_timeout=self.startup_timeout,
        )
        if env.get("pid"):
            self._last_pid = env["pid"]
        if not env.get("ok"):
            raise EngineError(env.get("error") or "ping 失败")
        return env.get("result") or {}

    def read_schema(self) -> dict:
        """目标节点的 {node, inputs, outputs} 描述；多节点时还带 nodes 映射。"""
        if self._schema is not None:
            return self._schema
        return self._call("fit_schema", timeout=self.eval_timeout)

    def evaluate(self, packed, mesh_path: str | None = None) -> dict:
        """写值、求值、导出网格（网格写临时文件，下一轮覆盖）。"""
        if mesh_path is None:
            mesh_path = os.path.join(tempfile.gettempdir(), "fit_current.ply")
        params = packed if isinstance(packed, dict) else list(packed)
        return self._call(
            "fit_eval",
            {"params": params, "mesh_path": mesh_path},
            timeout=self.eval_timeout,
        )


def main(argv: Sequence[str] | None = None) -> int:
    """命令行自检：python -m fitting.base --check"""
    import argparse

    parser = argparse.ArgumentParser(prog="python -m fitting.base")
    parser.add_argument("--check", action="store_true", help="打印 Blender 路径与版本")
    args = parser.parse_args(argv)

    exe = blender_exe()
    print("blender.exe : %s" % exe)
    if not os.path.isfile(exe):
        print("警告        : 文件不存在")
        return 1
    if args.check:
        proc = subprocess.run([exe, "--version"], capture_output=True, timeout=120)
        text = (proc.stdout or b"").decode("utf-8", errors="replace")
        first = text.strip().splitlines()[0] if text.strip() else "(无法获取)"
        print("版本        : %s" % first)
    return 0


if __name__ == "__main__":
    sys.exit(main())
