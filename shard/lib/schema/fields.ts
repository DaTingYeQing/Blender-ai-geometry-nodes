/**
 * 工具 schema 的唯一源是同目录的 tools.json（全展开 JSON，直接读即可）。
 * 扩展只实现 execute；name / label / description / parameters 都从 toolMeta() 取。
 */
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface ToolMeta {
	file: string;
	label: string;
	description: string;
	parameters: Record<string, unknown>;
}

const TOOLS_FILE = join(dirname(fileURLToPath(import.meta.url)), "tools.json");

export const TOOL_META = JSON.parse(readFileSync(TOOLS_FILE, "utf8")).tools as Record<string, ToolMeta>;

export function toolMeta(name: string): {
	name: string;
	label: string;
	description: string;
	parameters: Record<string, unknown>;
} {
	const meta = TOOL_META[name];
	if (!meta) throw new Error(`tools.json 里没有工具 ${name}`);
	return { name, label: meta.label, description: meta.description, parameters: meta.parameters };
}
