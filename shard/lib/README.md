# 工具参数改动指南

所有工具的参数字段集中在本目录的 [schema/fields.ts](schema/fields.ts)（`TOOL_PARAMS` 和 `TOOL_DESCRIPTIONS`）。
扩展文件只写 `parameters: TOOL_PARAMS.<工具名>`、`description: TOOL_DESCRIPTIONS.<工具名>`，不再内联 TypeBox。

## 改名字 / 改描述：改 fields.md

[schema/fields.md](schema/fields.md) 是给人看的转写：每个工具的说明 + 每个字段的「名字 / 必填 / 说明」。

1. 直接改 `fields.md` 的字段名、必填列、说明列或工具说明。
2. 同步回代码并校验：

```powershell
node scripts/dev/schema-md.mjs --sync        # fields.md -> fields.ts
node scripts/dev/schema-extract.mjs --check  # 与基线比对
node scripts/dev/check-syntax.mjs
```

字段名变了，还要同步扩展里读取旧名的地方：

```powershell
rg "params\.旧字段名" shard/extensions
```

只同步 `fields.ts` 不改扩展，运行时会拿到 `undefined`（报“需要 xxx”或静默用默认值），所以这一步不能省。

`fields.md` 的约定：
- 表格**行顺序必须与 fields.ts 一致**，不要增删行。
- 必填列只写「是」或「否」。
- 单元格里的 `<br>` 表示换行，`\|` 表示竖线。

## 改类型 / 加字段：改 fields.ts

字段类型、嵌套结构（如 `links`、`sets` 里的子字段）、增删字段，仍直接改 `schema/fields.ts`，改完重新生成 md：

```powershell
node scripts/dev/schema-md.mjs               # fields.ts -> fields.md
node scripts/dev/schema-extract.mjs          # 刷新基线
node scripts/dev/schema-extract.mjs --check  # 再校验
node scripts/dev/check-syntax.mjs
```

## 各种改法

```ts
// 加可选字段：加到 properties，不进 required
"新字段": { "type": "string", "description": "说明" },

// 改必填 / 可选：只动 required 数组
"required": ["mode", "blend_path"]

// 枚举：anyOf + const
"action": { "anyOf": [{ "const": "add" }, { "const": "del" }], "description": "..." }

// 数组
"ids": { "type": "array", "items": { "type": "string" }, "description": "..." }

// 任意值（对象/数字/布尔都行）：空 schema
"params": { "description": "..." }
```

类型对应 JSON Schema：`string` / `integer` / `number` / `boolean` / `array` / `object`。

## 不要改的地方

- 工具级 `description` 已集中到 `TOOL_DESCRIPTIONS`（在 `fields.md` 里改）；`label` 仍写在扩展里。`--check` 只校验 `parameters`，不校验说明文字。
- 发给 Python 后端的 payload 字段名可以保持不变，扩展内部做映射即可。
- `agents.json`、`.pi/agent.json`、`sync.mjs` 与参数表无关。

## 坑

- `fields.ts` 是手写 JSON Schema，**没有编译期类型检查**：类型写错、`required` 漏改，TS 不会报错，只能靠 `--check` 和实际调用发现。
- `--check` 只比较参数结构（字段名 / 类型 / 必填 / 描述）。排版随便折行不影响结果。
- 刷新基线时脚本会保留旧的 `label` / `description`，所以工具级描述改了不会出现在基线 diff 里。
- 新增或删除工具时，`--check` 会报“新增工具 / 工具被删除”，确认无误后再刷新基线。
