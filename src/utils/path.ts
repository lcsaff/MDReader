/**
 * 路径小工具（纯字符串处理；wire 上路径就是字符串，不用 URL/Path API）。
 *
 * 与 `stores/folderTree.ts` 的 `parentOf` **刻意不合并**（逐对 diff 过）：
 * `parentOf` 多做两件事——裁掉尾部 `\`（`D:\a\` 与 `D:\a` 在文件夹树里同一条）、
 * 盘根（`C:`）补回 `\` 保持绝对路径形状；而本模块的 `parentDirOf` 只是
 * 「本地图片相对路径的解析基准」，两种分隔符都认、不修形。
 * 把任何一侧的语义并进来都会改变另一侧的判定结果。
 */

/** 取父目录（本地图片相对路径的解析基准）；无分隔符（裸文件名）返回 null */
export function parentDirOf(path: string): string | null {
  const index = Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/"));
  return index > 0 ? path.slice(0, index) : null;
}
