/**
 * 渲染产物的后处理（HTML 导出 / 富文本分享共用）：摘交互壳、还原外链图、本地图片换 token。
 *
 * 收敛自 `render/htmlExport.ts` 与 `components/shareRichText.ts` 各持一份的同构副本
 * （连同两处「契约：改字面量必须手动同步」的注释一并消除——现在只有一份）。
 *
 * 两份副本原有的两处微差，按「最终产物逐字节不变」合并成 htmlExport 侧的超集行为：
 * * `restoreExternalImages` 多带的 `referrerpolicy=no-referrer`——分享链稍后由
 *   `inlineComputedStyles` 的 KEEP_ATTRS 白名单清掉它，到不了最终粘贴内容；
 * * `extractLocalAssets` 顺手清掉的 `data-local-path` / `data-preview-image` / `loading`
 *   ——分享链反正也会在样式内联那一步清掉，提前清不改变产物。
 */

/**
 * `enhanceCodeBlocks`（preview.ts）给代码块套的壳标记：preview.ts 打标记（并据此
 * 做增强的幂等判断——已在壳里的不再包），本模块的 [`stripCodeBlockChrome`] 摘壳。
 */
export const CODE_BLOCK_MARKER = "data-code-block";

/**
 * 本地图片占位 token 的协议前缀（Rust `export_html.rs` / `share/` 有同名常量，
 * 改一侧必须同步另一侧）。
 *
 * 为什么用「假协议 + 序号」而不是把绝对路径直接写进 src：
 *   ① Rust 侧只需按**整串相等**做字符串替换，不必在后端解析 HTML（解析 HTML
 *      是导出功能的第二大 bug 源，仅次于路径重写本身）；
 *   ② 万一某张图替换失败，浏览器只会当成一个无法识别的协议、显示 alt 文本，
 *      而不是把用户的本机绝对路径明晃晃地印在页面里。
 */
const ASSET_TOKEN_SCHEME = "mdnaonao-asset";

/** 生成第 index 张本地图片的占位 token（与 Rust 的 `asset_token()` 逐字一致） */
function assetToken(index: number): string {
  return `${ASSET_TOKEN_SCHEME}://${index}`;
}

/** 一张待处理的本地图片：HTML 里的占位 token ↔ 本机绝对路径 */
export interface RenderAsset {
  token: string;
  path: string;
}

/**
 * 摘掉代码块的 hover 工具条与外壳，把 `<pre>` 还原到原位。
 * 导出件/分享件里既没有 hover 也没有剪贴板权限，留着只会是一坨点不动的死按钮。
 */
export function stripCodeBlockChrome(host: HTMLElement): void {
  for (const wrapper of Array.from(host.querySelectorAll<HTMLElement>(`[${CODE_BLOCK_MARKER}]`))) {
    const pre = wrapper.querySelector("pre");
    if (pre === null) {
      wrapper.remove();
      continue;
    }
    wrapper.replaceWith(pre);
  }
}

/**
 * 外链图片：把「点击加载」占位块换回真正的 `<img>`。
 *
 * 红线 4 约束的是**本应用运行时**不得擅自发起外部请求；导出件/分享件是交给别人的文档，
 * 里面留一个点不动的占位块才是真的丢信息。加载与否由打开它的那个浏览器/编辑器决定，
 * 与本应用的网络行为无关。`referrerpolicy=no-referrer` 一并带上，别把来路泄出去。
 */
export function restoreExternalImages(host: HTMLElement): void {
  for (const placeholder of Array.from(host.querySelectorAll<HTMLElement>("[data-external-image]"))) {
    const source = placeholder.getAttribute("data-external-image") ?? "";
    if (source === "") {
      placeholder.remove();
      continue;
    }
    const image = document.createElement("img");
    image.setAttribute("src", source);
    image.setAttribute("referrerpolicy", "no-referrer");
    // 占位块上的替代文字（preview.ts 记录的 data-external-alt），没有则退回空 alt
    image.setAttribute("alt", placeholder.getAttribute("data-external-alt") ?? "");
    placeholder.replaceWith(image);
  }
}

/**
 * 本地图片 → 占位 token，并收集「token ↔ 绝对路径」清单。
 *
 * 同一张图在文中出现多次时共用一个 token：Rust 侧因此只读一次盘、只拷一份文件，
 * 单文件模式下也不会把同一段 base64 塞进文档两遍（大图重复出现时体积差好几倍）。
 */
export function extractLocalAssets(host: HTMLElement): RenderAsset[] {
  const assets: RenderAsset[] = [];
  const tokenByPath = new Map<string, string>();

  for (const image of Array.from(host.querySelectorAll<HTMLImageElement>("img[data-local-path]"))) {
    const path = image.getAttribute("data-local-path") ?? "";
    image.removeAttribute("data-local-path");
    image.removeAttribute("data-preview-image");
    image.removeAttribute("loading");
    if (path === "") {
      continue;
    }
    let token = tokenByPath.get(path);
    if (token === undefined) {
      token = assetToken(assets.length);
      tokenByPath.set(path, token);
      assets.push({ token, path });
    }
    image.setAttribute("src", token);
  }
  return assets;
}
