/**
 * 外层工具入口清单 —— 扩展唯一的脚本地址来源。
 *
 * 只登记“由 TS 直接拉起的外层入口”（脚本路径 / -m 模块名）；
 * Blender 内部钩子的路由不在这里，在 gateway/catalog.py。
 * 新增/移动外层脚本时只改本文件，扩展里不要再写 path.join(HOME, ...)。
 */
import * as path from "node:path";
import { HOME } from "./env.ts";

const at = (...parts: string[]) => path.join(HOME, ...parts);

export const TOOLKIT = {
	/** `python -m gateway.cli`（一次性进 Blender 的命令行入口） */
	gatewayCli: "gateway.cli",
	/** 节点批次适配层（payload 进，JSON 摘要出） */
	nodeBuild: at("build", "node_build.py"),
	/** 节点树只读快照适配层 */
	screen: at("build", "screen.py"),
	/** math/ 下的脚本（math_compile.py / math_eval.py） */
	math: (name: string) => at("math", name),
	/** node_information/ 目录（节点查询脚本） */
	nodeInfo: at("node_information"),
	/** meshkit 常驻胶水服务（bpy / py 工具） */
	meshkitService: "meshkit.service",
	/** meshkit 网格查看器（mesh_view 工具） */
	meshkitViewer: "meshkit.viewer",
	/** 拟合引擎（blender_fit 工具） */
	fittingEngine: "fitting.engine",
} as const;
