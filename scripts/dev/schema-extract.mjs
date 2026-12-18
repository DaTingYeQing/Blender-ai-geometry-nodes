/**
 * 把 extensions/*.ts 里的 defineTool 参数 schema 静态抽成 JSON。
 *
 * 用途：重构前生成基线快照；重构后用 --check 对比，保证 AI 看到的
 * 工具名 / 字段名 / 类型 / 必填 / 说明与重构前逐字一致。
 *
 * 用法：
 *   node scripts/dev/schema-extract.mjs             刷新基线（有意改完字段后执行）
 *   node scripts/dev/schema-extract.mjs --check     与基线对比，有差异则退出码 1
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "../..");
const EXT_DIR = path.join(ROOT, "shard", "extensions");
const BASELINE = path.join(here, "schema-baseline.json");

// ===== TypeBox 桩：把 Type.* 调用转成可比较的 JSON Schema =====

function withDescription(schema, opts) {
	if (opts && opts.description !== undefined) schema.description = opts.description;
	return schema;
}

const Type = {
	Object(props, opts) {
		const properties = {};
		const required = [];
		for (const [key, value] of Object.entries(props || {})) {
			if (value && value.__optional) {
				const { __optional, ...rest } = value;
				properties[key] = rest;
			} else {
				properties[key] = value;
				required.push(key);
			}
		}
		const schema = { type: "object", properties };
		if (required.length) schema.required = required;
		return withDescription(schema, opts);
	},
	Optional(schema) {
		return { ...schema, __optional: true };
	},
	String(opts) {
		return withDescription({ type: "string" }, opts);
	},
	Integer(opts) {
		return withDescription({ type: "integer" }, opts);
	},
	Number(opts) {
		return withDescription({ type: "number" }, opts);
	},
	Boolean(opts) {
		return withDescription({ type: "boolean" }, opts);
	},
	Any(opts) {
		// JSON Schema 里没有 any 类型，空 schema {} 才等价于任意值
		return withDescription({}, opts);
	},
	Array(items, opts) {
		return withDescription({ type: "array", items }, opts);
	},
	Union(variants, opts) {
		return withDescription({ anyOf: variants }, opts);
	},
	Literal(value) {
		return { const: value };
	},
};

function StringEnum(values, opts) {
	return withDescription({ type: "string", enum: values }, opts);
}

// ===== 文本扫描：找到 defineTool({ ... }) 里的 schema 片段 =====

/** 从 openIndex 处的 ( { [ 开始，返回配对闭合符的下标。跳过字符串和注释。 */
function findClose(text, openIndex) {
	const pairs = { "(": ")", "{": "}", "[": "]" };
	const stack = [];
	let quote = null;
	let escaped = false;
	let lineComment = false;
	let blockComment = false;

	for (let i = openIndex; i < text.length; i++) {
		const ch = text[i];
		const next = text[i + 1];

		if (lineComment) {
			if (ch === "\n") lineComment = false;
			continue;
		}
		if (blockComment) {
			if (ch === "*" && next === "/") {
				blockComment = false;
				i++;
			}
			continue;
		}
		if (quote) {
			if (escaped) {
				escaped = false;
			} else if (ch === "\\") {
				escaped = true;
			} else if (ch === quote) {
				quote = null;
			}
			continue;
		}
		if (ch === "/" && next === "/") {
			lineComment = true;
			i++;
			continue;
		}
		if (ch === "/" && next === "*") {
			blockComment = true;
			i++;
			continue;
		}
		if (ch === '"' || ch === "'" || ch === "`") {
			quote = ch;
			continue;
		}
		if (pairs[ch]) {
			stack.push(pairs[ch]);
			continue;
		}
		if (ch === ")" || ch === "}" || ch === "]") {
			if (stack.pop() !== ch) {
				throw new Error(`括号不配对，位置 ${i}`);
			}
			if (!stack.length) return i;
		}
	}
	throw new Error("找不到配对闭合符，文件可能被截断");
}

/** 取 `description: <表达式>` 直到下一个顶层 `parameters:` / `promptGuidelines:`。 */
function readStringExpr(text, startIndex, stopWords) {
	let end = text.length;
	for (const word of stopWords) {
		const idx = text.indexOf(word, startIndex);
		if (idx !== -1 && idx < end) end = idx;
	}
	let expr = text.slice(startIndex, end).trim();
	expr = expr.replace(/,\s*$/, "").trim();
	return Function(`"use strict"; return (${expr});`)();
}

function extractFile(file) {
	const text = fs.readFileSync(file, "utf8").replace(/\s+as\s+const\b/g, "");
	const tools = [];
	const re = /defineTool\s*\(\s*\{/g;
	let match;

	while ((match = re.exec(text))) {
		const toolStart = match.index;

		const nameMatch = /(?:^|[\s,{])name:\s*("(?:[^"\\]|\\.)*")/.exec(text.slice(toolStart));
		if (!nameMatch) throw new Error(`${file}: defineTool 里找不到 name`);
		const name = Function(`"use strict"; return (${nameMatch[1]});`)();

		const labelMatch = /(?:^|[\s,{])label:\s*("(?:[^"\\]|\\.)*")/.exec(text.slice(toolStart));
		const label = labelMatch ? Function(`"use strict"; return (${labelMatch[1]});`)() : "";
		const labelIndex = labelMatch ? toolStart + labelMatch.index : -1;

		const descIndex = text.indexOf("description:", toolStart);
		const paramsIndex = text.indexOf("parameters:", toolStart);
		if (paramsIndex === -1) throw new Error(`${file}: ${name} 找不到 parameters`);

		let description = "";
		if (descIndex !== -1 && descIndex < paramsIndex) {
			try {
				description = readStringExpr(text, descIndex + "description:".length, [
					"parameters:",
					"promptGuidelines:",
				]);
			} catch {
				// 已迁移的工具写成 description: TOOL_DESCRIPTIONS.xxx，由 collect() 从集中表补
				description = "";
			}
		}

		const objectCall = text.indexOf("Type.Object(", paramsIndex);
		// 已迁移到集中总表的工具，parameters 是 TOOL_PARAMS.xxx，源码里没有 Type.Object
		if (objectCall === -1) {
			tools.push({ name, label, description, parameters: null });
			re.lastIndex = paramsIndex;
			continue;
		}
		const openParen = text.indexOf("(", objectCall + "Type.Object".length);
		const closeParen = findClose(text, openParen);
		const argsText = text.slice(openParen, closeParen + 1);

		const parameters = Function("Type", "StringEnum", `"use strict"; return Type.Object${argsText};`)(Type, StringEnum);

		tools.push({ name, label, description, parameters });
		// 跳过已解析的工具，避免在 parameters 里再次匹配到 defineTool（当前没有，稳妥起见）
		re.lastIndex = closeParen;
	}

	return tools;
}

async function collect() {
	const files = fs.readdirSync(EXT_DIR).filter((name) => name.endsWith(".ts")).sort();
	const result = { tools: {} };
	for (const file of files) {
		for (const tool of extractFile(path.join(EXT_DIR, file))) {
			if (result.tools[tool.name]) throw new Error(`工具名重复：${tool.name}`);
			result.tools[tool.name] = { file, label: tool.label, description: tool.description, parameters: tool.parameters };
		}
	}

	// 已迁移的工具：源码里只剩 TOOL_PARAMS.xxx / TOOL_DESCRIPTIONS.xxx，内容从集中总表取
	const fieldsPath = path.join(ROOT, "shard", "lib", "schema", "fields.ts");
	if (fs.existsSync(fieldsPath)) {
		const { TOOL_PARAMS, TOOL_DESCRIPTIONS } = await import(pathToFileURL(fieldsPath).href);
		for (const [name, parameters] of Object.entries(TOOL_PARAMS || {})) {
			if (!result.tools[name]) {
				result.tools[name] = { file: "fields.ts", label: "", description: "", parameters, fromCatalog: true };
			} else {
				result.tools[name].parameters = parameters;
			}
		}
		for (const [name, description] of Object.entries(TOOL_DESCRIPTIONS || {})) {
			if (result.tools[name]) result.tools[name].description = description;
		}
	}
	return result;
}

function stable(value) {
	return JSON.stringify(value, null, 2);
}

const current = await collect();
const names = Object.keys(current.tools).sort();

if (process.argv.includes("--check")) {
	if (!fs.existsSync(BASELINE)) {
		console.error(`没有基线：${BASELINE}。先直接运行一次生成。`);
		process.exit(1);
	}
	const baseline = JSON.parse(fs.readFileSync(BASELINE, "utf8"));
	const diffs = [];
	for (const name of names) {
		const before = baseline.tools[name];
		const after = current.tools[name];
		if (!before) diffs.push(`新增工具：${name}`);
		else if (stable(before.parameters) !== stable(after.parameters)) diffs.push(`schema 有变化：${name}`);
	}
	for (const name of Object.keys(baseline.tools)) {
		if (!current.tools[name]) diffs.push(`工具被删除：${name}`);
	}
	if (diffs.length) {
		console.error(diffs.join("\n"));
		process.exit(1);
	}
	console.log(`schema 与基线一致：${names.length} 个工具。`);
	process.exit(0);
}

// 刷新基线时保留旧基线里的 label / description（集中总表只存 parameters）
const previous = fs.existsSync(BASELINE) ? JSON.parse(fs.readFileSync(BASELINE, "utf8")) : { tools: {} };
const next = { tools: {} };
for (const name of names) {
	const old = previous.tools?.[name] ?? {};
	const now = current.tools[name];
	next.tools[name] = {
		file: old.file ?? now.file,
		label: old.label ?? now.label,
		description: old.description ?? now.description,
		parameters: now.parameters,
	};
}

fs.writeFileSync(BASELINE, stable(next) + "\n", "utf8");
const fieldCount = names.reduce((sum, name) => {
	const props = current.tools[name].parameters.properties || {};
	return sum + Object.keys(props).length;
}, 0);
console.log(`已生成 ${path.relative(ROOT, BASELINE)}`);
console.log(`工具 ${names.length} 个，顶层字段 ${fieldCount} 个：`);
for (const name of names) {
	const props = Object.keys(current.tools[name].parameters.properties || {});
	console.log(`  ${name.padEnd(16)} ${props.length.toString().padStart(2)}  ${props.join(", ")}`);
}
