/**
 * DOM / 异步等待 / 文本转义小工具。
 *
 * 收敛自 `render/longImage.ts` 与 `render/printTemplate.ts` 各持一份的同构副本
 * （外加 `render/preview.ts` 的 `nextFrame`、`render/htmlExport.ts` 的 `escapeHtml`）。
 * 有行为差异的两组**参数化**保留，差异记录在各自 doc，不做盲目统一：
 * * `settleAfterMount`：长图额外等 `<img>` 解码（分享出去的图里不能有白图位），
 *   扫印模板不等——由 `imageTimeoutMs: null` 表达；
 * * `escapeHtml`：HTML 导出多转义 `'`（`&#39;`），打印模板不转义；
 *   历史产物要逐字节稳定，故用 `escapeApostrophe` 参数区分而不是取并集。
 *
 * 刻意**没收**进来的近亲：`stores/settings.ts` 的 `isRecord`（多一条
 * `!Array.isArray`，配置解析要挡数组）、`render/preview.ts` 的 `delay`
 * （带可取消的 timers 集合）——语义不同，留在原模块。
 */

/** 渲染失败兜底页的错误信息属性名。写在 `<html>` 上，供事后排查定位。 */
export const PRINT_ERROR_ATTR = "data-print-error";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

export function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    window.requestAnimationFrame(() => {
      resolve();
    });
  });
}

/**
 * 等所有 `<img>` 解码完成（含失败）。
 *
 * `mountPrintDocument` 是把节点 importNode 进当前文档，图片会**重新发起一次加载**，
 * 渲染管线里那次等待不算数。截图/开印前不等，图位就是一块白。
 */
async function waitForImages(timeoutMs: number): Promise<void> {
  const pending = Array.from(document.images).filter((image) => !image.complete);
  if (pending.length === 0) {
    return;
  }
  const settled = Promise.all(
    pending.map(
      (image) =>
        new Promise<void>((resolve) => {
          // error 也 resolve：一张加载不出来的图不该把整次导出拖到超时
          image.addEventListener("load", () => resolve(), { once: true });
          image.addEventListener("error", () => resolve(), { once: true });
        }),
    ),
  );
  await Promise.race([settled, delay(timeoutMs)]);
}

/**
 * 装载之后再等一轮：内联样式表是新解析的，字体会重新触发一次加载，布局要重走一遍。
 * 不等就继续，可能停在「样式刚生效、行高还没稳」的那一帧上。
 *
 * @param fontTimeoutMs 等字体的上限（KaTeX 字体是按需触发的）
 * @param imageTimeoutMs 等 `<img>` 解码的上限；`null` = 不等图片
 *   （长图分享要图，给 15s；打印模板维持原行为不等）
 */
export async function settleAfterMount(options: {
  fontTimeoutMs: number;
  imageTimeoutMs: number | null;
}): Promise<void> {
  if (typeof document.fonts !== "undefined") {
    await Promise.race([document.fonts.ready, delay(options.fontTimeoutMs)]);
  }
  if (options.imageTimeoutMs !== null) {
    await waitForImages(options.imageTimeoutMs);
  }
  await nextFrame();
  await nextFrame();
}

/**
 * 渲染失败时的兜底页：把错误信息原样画出来（PDF 印在纸上 / 长图画进图里）。
 *
 * 为什么失败也照样 emit PRINT_READY：不发信号的话 Rust 只能干等到超时（默认 20s），
 * 用户面对的是「点了导出/分享，长时间没反应，最后拿到一片空白」。
 * 发信号 + 把原因带进产物，等待时间恢复正常，且拿到的 PDF/图自己解释了发生什么。
 * 文案刻意只放原始错误信息（技术值，非 UI 文案），不引 i18n——
 * 见交付说明里关于 `t.print.renderFailed` 的后续建议。
 */
export function mountFailurePage(error: unknown): void {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  document.documentElement.setAttribute("data-theme", "light");
  document.documentElement.setAttribute(PRINT_ERROR_ATTR, message);
  const block = document.createElement("pre");
  block.className = "md-print-failure";
  block.textContent = message;
  document.body.replaceChildren(block);
}

/**
 * HTML 转义（& < > "，可选 '）。
 *
 * `escapeApostrophe` 区分两条链路的历史产物（逐字节稳定优先于统一）：
 * HTML 导出一直把 `'` 转成 `&#39;`（属性值包裹也稳），打印模板一直不转。
 * 合并前两份实现已经在这里漂移过一次，故用参数钉死而不是各留一份。
 */
export function escapeHtml(text: string, escapeApostrophe: boolean): string {
  let out = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  if (escapeApostrophe) {
    out = out.replace(/'/g, "&#39;");
  }
  return out;
}

/** CSS `url()` 引用（带可选引号成对捕获）。 */
export const CSS_URL_RE = /url\(\s*(["']?)([^"')]*)\1\s*\)/g;

/** `absolutizeCssUrls` 的改写策略——两条链路的行为差异全部收在这里。 */
export interface CssUrlPolicy {
  /** 放行不改写的引用前缀。打印模板放行任何 scheme / `//` / `#`；HTML 导出只放行
   * data:/blob:/about:/#（其余绝对地址照样重新包引号）。**刻意不同**，勿互相抄。 */
  passthrough: RegExp;
  /** 引用先裁掉首尾空白再判定/解析。HTML 导出裁、打印模板不裁。 */
  trimReference: boolean;
  /** 输出引号形态：打印模板保留原文形态，HTML 导出统一双引号。 */
  forceDoubleQuotes: boolean;
}

/**
 * 把 CSS 里相对的 `url()` 就地换成绝对地址（按 `baseUrl` 解析）。
 *
 * 不做这一步最典型的翻车是 KaTeX：katex.min.css 里写的是 `url(fonts/KaTeX_Main-Regular.woff2)`，
 * 相对的是 `/vditor/dist/js/katex/`；一旦被内联进别处的 `<style>`，
 * 它就会去要 `/fonts/KaTeX_Main-Regular.woff2` —— 404，公式全部退化成系统字体。
 *
 * 收敛自 `render/printTemplate.ts`（`absolutizeCssUrls`）与
 * `render/htmlExport.ts`（`absolutizeUrls`）两份同构副本；行为差异见 [`CssUrlPolicy`]。
 */
export function absolutizeCssUrls(css: string, baseUrl: string, policy: CssUrlPolicy): string {
  return css.replace(CSS_URL_RE, (whole, quote: string, raw: string): string => {
    const reference = policy.trimReference ? raw.trim() : raw;
    // 空引用、放行集合（绝对 URL / 协议相对 / 纯 fragment 等，按各链路策略）原样保留
    if (reference === "" || policy.passthrough.test(reference)) {
      return whole;
    }
    try {
      const quoteOut = policy.forceDoubleQuotes ? '"' : quote;
      return `url(${quoteOut}${new URL(reference, baseUrl).href}${quoteOut})`;
    } catch {
      return whole;
    }
  });
}
