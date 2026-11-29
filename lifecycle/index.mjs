/* 生命周期唯一对外入口：app 与 electron-ipc 只 import 这里。
 * 内部的 state / update / install 可以自由调整，只要工厂方法签名不变。 */
export { createLifecycle } from "./facade.mjs";
// Electron 适配器需要同一套路径约定，避免自己再拼一遍。
export { runtimePaths } from "./shared/paths.mjs";
