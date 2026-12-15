# 发布流程

构建入口是 `npm run pack:full`（底层脚本是 `lifecycle/release/pack.mjs`）。

更新策略是**全量下载安装包覆盖安装**：应用内不下载运行时，只比版本并提示去 Release。

## 1. 前置

- Node.js 22+，依赖已安装（`electron`、`electron-builder`）。
- 运行时包就位：
  - `resources/blender/blender-4.5.0-trace-win64.zip`
  - `resources/blender/covtrace-toolchain.zip`
- 离线小工具就位：`npm run fetch:bundles`（只缺 Git / fd / rg）。

## 2. 版本

- 程序版本只有一个来源：`package.json` 的 `version`，发布 tag 用 `v<version>`。
- `shard/versions.json`：
  - `blenderBuild` / `covtraceVersion` 由 `npm run versions:sync` 按压缩包哈希生成，不要手改；
  - 只有 `runtimeLayout` / `configVersion` / `dataSchemaVersion` 语义变化时才手动 +1。

## 3. 构建

```powershell
npm run pack:full   # 完整离线版：release/full/（发布用这个）
npm run pack        # 在线版：release/（不含运行时，仅内部调试用）
```

`pack:full` 会依次执行：同步工具版本 → 校验离线工具 → electron-builder 构建完整版 → 生成 `update.json` → 清理 `win-unpacked`，并删掉 `latest.yml` / blockmap（完整版不走自动更新）。

## 4. 产物

`release/full/Pi Flow Setup Full <version>.exe`，约 930MB，内含 Blender / CovTrace / Git / fd / rg；同目录下的 `update.json` 是版本清单。

在线版 `release/` 同样产出 `update.json`，但不含运行时的安装包只用于内部调试——首装会因缺运行时直接报错。

## 5. 上传

1. 在 GitHub 创建 Release，tag 必须等于 `v<package.json version>`。
2. 上传 `release/full/Pi Flow Setup Full <version>.exe`。
3. 再上传 `release/full/update.json`（顶层 `version` 字段与安装包版本一致；不上传的话应用内“检查更新”会报 404）。

## 6. 校验

安装包装上后确认：

- Blender / CovTrace 已解压到 `%APPDATA%/Pi Flow/runtime/blender-src`；
- `%APPDATA%/Pi Flow/setup-result.json` 里的 `appVersion`、`blenderBuild`、`covtraceVersion` 与本版一致；
- 启动不触发重复 setup。

## 7. 回滚

- 客户端只认“远端版本比本地新”，旧清单不会触发降级。
- 回滚方式：撤回 Release，或重新上传上一个版本的安装包并更新 `update.json` 的 `version`。
- 用户本地已装内容不受影响；覆盖安装只替换程序文件和运行时，用户数据、工作区保留。

## 8. 安全

- `update.json` 只用于版本比对，不触发下载，签名不是必要项。
- 安装包本身依赖 GitHub Release 的 HTTPS；如需额外校验，可在 Release 页附上 sha256。
