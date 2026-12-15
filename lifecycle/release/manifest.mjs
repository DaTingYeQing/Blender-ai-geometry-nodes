// 生成更新清单 update.json：只记录一个字段——程序版本。
//
// 用法：
//   node lifecycle/release/manifest.mjs
//   node lifecycle/release/manifest.mjs --check
//   node lifecycle/release/manifest.mjs --release-dir <目录>
//
// 约定：安装包与 update.json 的版本都来自 package.json，tag 必须一致。
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");

function argValue(name, fallback = "") {
  const index = process.argv.indexOf(name);
  if (index < 0) return fallback;
  return process.argv[index + 1] || fallback;
}

const RELEASE_DIR = path.resolve(argValue("--release-dir", path.join(ROOT, "release")));
const CHECK_ONLY = process.argv.includes("--check");
const STDOUT = process.argv.includes("--stdout");

const pkg = JSON.parse(
  fs.readFileSync(path.join(ROOT, "package.json"), "utf8").replace(/^\uFEFF/, ""),
);

const manifest = {
  schema: 2,
  version: pkg.version,
};

const output = JSON.stringify(manifest, null, 2) + "\n";

if (STDOUT) {
  process.stdout.write(output);
} else {
  const target = path.join(RELEASE_DIR, "update.json");
  if (CHECK_ONLY) {
    if (!fs.existsSync(target)) throw new Error(`缺少 ${target}`);
    const current = fs.readFileSync(target, "utf8");
    if (current !== output) throw new Error(`${target} 与当前文件不一致`);
    console.log(`更新清单校验通过：${target}`);
  } else {
    await fsp.mkdir(RELEASE_DIR, { recursive: true });
    await fsp.writeFile(target, output, "utf8");
    console.log(`已写入 ${target}（版本 ${pkg.version}）`);
  }
}
