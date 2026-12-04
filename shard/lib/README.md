# 工具参数改动指南

工具 schema 只有一份源：[schema/tools.json](schema/tools.json)。每个工具一条：

```json
"blender_build": {
  "file": "blender_build.ts",
  "label": "Blender Build",
  "description": "工具说明，换行写 \\n",
  "parameters": { "type": "object", "properties": { ... }, "required": [ ... ] }
}
```

[schema/fields.ts](schema/fields.ts) 只是 loader：读 `tools.json`，导出 `toolMeta(name)` 和 `TOOL_META`。
扩展里不再写 schema，只保留执行逻辑：

```ts
const pyTool = defineTool({
	...toolMeta("py"),
	async execute(_toolCallId, params, _signal, _onUpdate, ctx) { ... },
});
```

## 改说明 / 字段

直接改 `tools.json` 的 `description` 或 `parameters`，然后把扩展里读 `params.旧字段名` 的地方一并改掉：

```powershell
rg "params\.旧字段名" shard/extensions
```

只改 JSON 不改扩展，运行时会拿到 `undefined`（报“需要 xxx”或静默用默认值），这一步不能省。

## 加 / 删工具

1. `tools.json` 里增删条目，`file` 写实际注册它的扩展文件名（同一文件可注册多个工具，如 `node_query.ts`）。
2. 扩展里加/删 `defineTool({ ...toolMeta("名字"), ... })`。
3. 跑检查：

```powershell
node scripts/dev/schema-extract.mjs   # tools.json ↔ 扩展一致性
node scripts/dev/check-syntax.mjs     # .mjs/.js 语法
```

`schema-extract.mjs` 校验：名字在 JSON 里存在、`file` 对得上、每个工具恰好注册一次、
没有 JSON 之外的工具、`parameters` 是带 `properties` 的 object schema、`label` / `description` 非空。
它不比较说明文字，也不做编译期类型检查——参数类型写错只能靠实际调用发现。

## 字段约定

类型对应 JSON Schema：`string` / `integer` / `number` / `boolean` / `array` / `object`。

```json
"mode": { "enum": ["add", "del"], "description": "本次要做的操作" },
"ids": { "type": "array", "items": { "type": "string" }, "description": "节点 name 数组" },
"params": { "description": "任意值（对象/数字/布尔都行）" }
```

- 可选字段不进 `required`。
- 嵌套对象写在 `properties` 里，必要时字段带自己的 `required`。

## 不要改的地方

- 扩展内部的 payload 字段名可以保持不变，扩展里做映射即可。
- `agents.json`、`.pi/agent.json`、`sync.mjs` 与参数表无关。
