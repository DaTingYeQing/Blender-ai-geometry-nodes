/* 路径约定：只做字符串拼接，不依赖 Electron、不读环境变量。 */
import path from "node:path";

export function runtimePaths(root) {
  const runtime = path.join(root, "runtime");
  const blenderSrc = path.join(runtime, "blender-src");
  return {
    root,
    runtime,
    blenderSrc,
    config: path.join(root, "config", "py_environment.json"),
    configBaseline: path.join(root, "config", ".pi-flow-generated.json"),
    result: path.join(root, "setup-result.json"),
    log: path.join(root, "setup.log"),
    workspace: path.join(root, "workspace"),
    // setup 真正解压过压缩包才会写这两个标记；是“实际状态”的权威来源。
    blenderBuildMarker: path.join(blenderSrc, "blender", ".pi-flow-build"),
    covtraceVersionMarker: path.join(blenderSrc, ".covtrace-version"),
  };
}
