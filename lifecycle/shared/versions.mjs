/** 把版本统一成 x.y.z 再比较：Blender 的 ProductVersion 是 "4.5"，压缩包名里是 "4.5.0"。 */
export function normalizeVersion(value) {
  const match = /^(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(value || "").trim());
  if (!match) return "";
  return `${match[1]}.${match[2]}.${match[3] || 0}`;
}

/** 只比较数字段；a > b 返回正数，相等返回 0。 */
export function compareVersions(a, b) {
  const left = normalizeVersion(a).split(".").map(Number);
  const right = normalizeVersion(b).split(".").map(Number);
  if (!left.length || !right.length) return 0;
  for (let i = 0; i < 3; i += 1) {
    const diff = (left[i] || 0) - (right[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}
