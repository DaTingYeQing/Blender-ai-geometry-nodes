---
name: "node-information"
description: "Blender 4.5 节点查询与项目初始化。需要查节点数据、初始化项目时调用。"
---


## 核心概念：idname

- **idname** 是节点的唯一类型名，如 `GeometryNodeSetPosition`。所有查节点都是用 idname。
- 不知道节点的 idname？用 `node_find` 拿词找。

## 工作流程

1. **思考**：任务大概怎么拆？
2. **查节点**：不知道 idname 先 `node_find`；每个节点用 `node_full` 查信息。
3. **建档**：用 `wf_plan` 填项目名，创建工作档 `workflow_state.json`。
4. **最后才动手**：写脚本 / 执行命令。

## 硬规则
- 现在所有数据都只需知道 idname：通过 TS 工具（`node_find` 找名 → `node_full` 查信息 ）
- 不知道 idname 就 `node_find`，别凭记忆猜。
- 写文件/执行命令前必须已有 `workflow_state.json`（用 `wf_plan` 建档，只需项目名）。