/**
 * tools.json ↔ extensions/*.ts 一致性检查。
 *
 * schema 只有一份源：shard/lib/schema/tools.json。
 * 扩展用 defineTool({ ...toolMeta("名字"), execute }) 注册工具，
 * 这里校验：名字在 JSON 里存在、file 对得上、每个 JSON 工具恰好注册一次、
 * 没有 JSON 之外的工具，参数结构是 object schema。
 *
 * 用法：
 *   node scripts/dev/schema-extract.mjs          检查（有差异退出码 1）
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "../..");
const SCHEMA_DIR = path.join(ROOT, "shard", "lib", "schema");
const TOOLS_FILE = path.join(SCHEMA_DIR, "tools.json");
const EXT_DIR = path.join(ROOT, "shard", "extensions");

const errors = [];

let tools;
try {
	tools = JSON.parse(fs.readFileSync(TOOLS_FILE, "utf8")).tools;
} catch (error) {
	console.error(`读不了 ${path.relative(ROOT, TOOLS_FILE)}：${error.message}`);
	process.exit(1);
}
if (!tools || typeof tools !== "object") {
	console.error("tools.json 缺少 tools 对象");
	process.exit(1);
}

const extFiles = fs
	.readdirSync(EXT_DIR)
	.filter((name) => name.endsWith(".ts"))
	.sort();

const registered = new Map(); // toolName -> extFile

for (const file of extFiles) {
	const text = fs.readFileSync(path.join(EXT_DIR, file), "utf8");
	const defineCount = (text.match(/defineTool\(\{/g) || []).length;
	const names = [...text.matchAll(/\.\.\.toolMeta\(\s*"([^"]+)"\s*\)/g)].map((m) => m[1]);

	if (defineCount !== names.length) {
		errors.push(`${file}: 有 ${defineCount} 个 defineTool，但只有 ${names.length} 处 ...toolMeta(...)；扩展只能通过 toolMeta 注册 schema`);
	}
	for (const name of names) {
		if (!tools[name]) {
			errors.push(`${file}: 注册了 tools.json 里没有的工具 ${name}`);
			continue;
		}
		if (registered.has(name)) {
			errors.push(`${name}: 在 ${registered.get(name)} 和 ${file} 里重复注册`);
			continue;
		}
		registered.set(name, file);
		const meta = tools[name];
		if (meta.file !== file) {
			errors.push(`${name}: tools.json 里 file=${meta.file}，实际在 ${file}`);
		}
	}
}

for (const [name, meta] of Object.entries(tools)) {
	if (!meta.file || !fs.existsSync(path.join(EXT_DIR, meta.file))) {
		errors.push(`${name}: file 指向的 ${meta.file || "(空)"} 不存在`);
	}
	if (!meta.label || typeof meta.label !== "string") {
		errors.push(`${name}: 缺少 label`);
	}
	if (!meta.description || typeof meta.description !== "string") {
		errors.push(`${name}: 缺少 description`);
	}
	const params = meta.parameters;
	if (!params || params.type !== "object" || typeof params.properties !== "object") {
		errors.push(`${name}: parameters 必须是以 properties 为字段的 object schema`);
	}
	if (!registered.has(name)) {
		errors.push(`${name}: tools.json 里有，但没有扩展注册它`);
	}
}

if (errors.length) {
	for (const line of errors) console.error("✗ " + line);
	console.error(`\nschema 检查失败：${errors.length} 处不一致。源文件 ${path.relative(ROOT, TOOLS_FILE)}`);
	process.exit(1);
}

console.log(
	`schema 一致：${Object.keys(tools).length} 个工具 / ${extFiles.length} 个扩展文件（源 ${path.relative(ROOT, TOOLS_FILE)}）`,
);
