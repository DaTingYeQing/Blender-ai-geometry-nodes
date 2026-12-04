# -*- coding: utf-8 -*-
"""gateway —— 通往 Blender 的总端（唯一入口）。

分层：
    config.py    地址唯一解析处（blender.exe / python.exe / 工作区）
    contract.py  请求/回复的信封契约
    state.py     workflow_state.json 唯一解析处
    lock.py      同一 .blend 的串行化锁
    driver.py    in-Blender 引导脚本（字符串）
    host.py      一次性子进程传输层（run）
    catalog.py   能力目录（op → 钩子 + 参数映射）
    client.py    适配层 SDK（call(op, args)）
    cli.py       命令行入口

对外暴露 run / call / find_state_file。
常驻会话传输（session）会作为另一种 transport 接进来，契约不变。
"""

from .host import run
from .client import call
from .state import find_state_file

__all__ = ["run", "call", "find_state_file"]
