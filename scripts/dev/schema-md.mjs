#!/usr/bin/env node
/**
 * fields.ts <-> fields.md 双向同步。
 *
 *   node scripts/dev/schema-md.mjs            从 fields.ts 生成 fields.md
 *   node scripts/dev/schema-md.mjs --sync     读取 fields.md，写回 fields.ts
 *
 * fields.md 是给人看的：工具说明 + 每个字段的「名字 / 必填 / 说明」。
 * 只同步字段名、必填、说明和工具说明；字段类型与嵌套结构仍在 fields.ts 里改。
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(here, "../..");
const FIELDS = path.join(ROOT, "shard", "lib", "schema", "fields.ts");
const MD = path.join(ROOT, "shard", "lib", "schema", "fields.md");

const INDENT = "  ";
const INLINE_LIMIT = 1000;

const isIdent = (k) => /^[A-Za-z_$][\w$]*$/.test(k);
const key = (k) => (isIdent(k) ? k : JSON.stringify(k));

function fmt(value, indent) {
	const inline = JSON.stringify(value);
	if (value === null || typeof value !== "object") return inline;
	if (inline.length <= INLINE_LIMIT) return inline;
	if (Array.isArray(value)) {
		const parts = value.map((v) => INDENT.repeat(indent + 1) + fmt(v, indent + 1));
		return "[\n" + parts.join(",\n") + "\n" + INDENT.repeat(indent) + "]";
	}
	const parts = Object.entries(value).map(
		([k, v]) => INDENT.repeat(indent + 1) + key(k) + ": " + fmt(v, indent + 1),
	);
	return "{\n" + parts.join(",\n") + "\n" + INDENT.repeat(indent) + "}";
}

function readHeader() {
	const src = fs.readFileSync(FIELDS, "utf8");
	const cut = src.indexOf("export const TOOL_PARAMS");
	return src.slice(0, cut).replace(/\s+$/, "\n");
}

function renderFields(params, descriptions) {
	const lines = ["export const TOOL_PARAMS = {"];
	const tools = Object.entries(params);
	tools.forEach(([name, schema], i) => {
		lines.push(INDENT + key(name) + ": " + fmt(schema, 1) + (i === tools.length - 1 ? "" : ","));
	});
	lines.push("};", "");
	lines.push("/** 工具级说明（工具名 -> 说明），由 schema-md 同步。 */");
	lines.push("export const TOOL_DESCRIPTIONS = {");
	for (const [name, text] of Object.entries(descriptions)) {
		lines.push(INDENT + key(name) + ": " + JSON.stringify(text) + ",");
	}
	lines.push("};");
	return readHeader() + lines.join("\n") + "\n";
}

const cell = (text) =>
	String(text ?? "")
		.replace(/\|/g, "\\|")
		.replace(/\r?\n/g, "<br>");
const uncell = (text) =>
	String(text)
		.replace(/<br>/g, "\n")
		.replace(/\\\|/g, "|")
		.replace(/\\([_*[\]])/g, "$1")
		.trim();

function renderMarkdown(params, descriptions) {
	const lines = [
		"# 工具参数表",
		"",
		"> 手改本文件后运行 `node scripts/dev/schema-md.mjs --sync` 写回 fields.ts。",
		"> 表格行的顺序必须与 fields.ts 一致，不要增删行；增删字段请直接改代码。",
		"> 必填列只写「是」或「否」；单元格里的 `<br>` 表示换行。",
		"",
	];
	for (const [name, schema] of Object.entries(params)) {
		const props = schema.properties || {};
		const required = new Set(schema.required || []);
		lines.push(`## ${name}`);
		lines.push(`说明：${cell(descriptions[name] ?? "")}`);
		lines.push("");
		lines.push("| 字段 | 必填 | 说明 |");
		lines.push("| --- | --- | --- |");
		for (const [field, def] of Object.entries(props)) {
			lines.push(`| ${cell(field)} | ${required.has(field) ? "是" : "否"} | ${cell(def.description ?? "")} |`);
		}
		lines.push("");
	}
	return lines.join("\n");
}

function parseMarkdown(text) {
	const sections = [];
	let current = null;
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trimEnd();
		const head = /^##\s+(.+?)\s*$/.exec(line);
		if (head) {
			current = { name: uncell(head[1]), summary: "", rows: [] };
			sections.push(current);
			continue;
		}
		if (!current) continue;
		const sum = /^说明[:：]\s*(.*)$/.exec(line);
		if (sum) {
			current.summary = uncell(sum[1]);
			continue;
		}
		if (!line.startsWith("|")) continue;
		const cols = line
			.replace(/^\|/, "")
			.replace(/\|$/, "")
			.split(/(?<!\\)\|/)
			.map((c) => c.trim());
		if (cols.length < 3) continue;
		if (cols[0] === "字段" || /^-+$/.test(cols[0])) continue;
		current.rows.push({ name: uncell(cols[0]), required: cols[1], desc: uncell(cols[2]) });
	}
	return sections;
}

function parseRequired(value, tool, field) {
	const v = value.trim();
	if (["是", "必填", "yes", "true"].includes(v)) return true;
	if (["否", "可选", "no", "false", ""].includes(v)) return false;
	throw new Error(`${tool}.${field} 的必填列只能是「是」或「否」，当前：${JSON.stringify(value)}`);
}

async function loadFields() {
	const mod = await import(pathToFileURL(FIELDS).href);
	return { params: mod.TOOL_PARAMS, descriptions: mod.TOOL_DESCRIPTIONS ?? {} };
}

async function exportMd() {
	const { params, descriptions } = await loadFields();
	fs.writeFileSync(MD, renderMarkdown(params, descriptions), "utf8");
	console.log(`已生成 ${path.relative(ROOT, MD)}`);
}

async function sync() {
	if (!fs.existsSync(MD)) {
		throw new Error(`缺少 ${path.relative(ROOT, MD)}，先直接运行一次生成`);
	}
	const { params } = await loadFields();
	const sections = parseMarkdown(fs.readFileSync(MD, "utf8"));
	const disk = Object.keys(params);
	const fromMd = sections.map((s) => s.name);
	if (disk.length !== fromMd.length || disk.some((n, i) => n !== fromMd[i])) {
		throw new Error(
			`fields.md 的工具与 fields.ts 不一致。\nfields.ts：${disk.join(", ")}\nfields.md：${fromMd.join(", ")}\n增删工具请直接改代码后重新生成。`,
		);
	}

	const nextParams = {};
	const nextDescriptions = {};
	for (const section of sections) {
		const schema = params[section.name];
		const entries = Object.entries(schema.properties || {});
		if (entries.length !== section.rows.length) {
			throw new Error(
				`${section.name} 字段数不一致：fields.ts ${entries.length} 个，fields.md ${section.rows.length} 行。增删字段请直接改代码。`,
			);
		}
		const seen = new Set();
		for (const row of section.rows) {
			if (!row.name) throw new Error(`${section.name} 有字段名为空的行`);
			if (seen.has(row.name)) throw new Error(`${section.name} 字段名重复：${row.name}`);
			seen.add(row.name);
		}
		const properties = {};
		const required = [];
		entries.forEach(([oldKey, def], i) => {
			const row = section.rows[i];
			if (!row.name) throw new Error(`${section.name} 第 ${i + 1} 行字段名为空`);
			properties[row.name] = { ...def, description: row.desc };
			if (parseRequired(row.required, section.name, row.name)) required.push(row.name);
			void oldKey;
		});
		const next = { ...schema, properties };
		if (required.length) next.required = required;
		else delete next.required;
		nextParams[section.name] = next;
		nextDescriptions[section.name] = section.summary;
	}

	fs.writeFileSync(FIELDS, renderFields(nextParams, nextDescriptions), "utf8");
	console.log("已写回 fields.ts，接着跑：");
	console.log("  node scripts/dev/schema-extract.mjs --check");
	console.log("  node scripts/dev/check-syntax.mjs");
}

try {
	if (process.argv.includes("--sync")) await sync();
	else await exportMd();
} catch (e) {
	console.error(`失败：${e instanceof Error ? e.message : String(e)}`);
	process.exit(1);
}
