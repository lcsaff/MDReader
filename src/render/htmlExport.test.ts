/**
 * buildDocument 组装不变式单测（样式同源：导出件 <html> 必带 data-md-style）
 * + collectSheet 取材不变式单测（样式取原文，绝不走 rule.cssText）。
 *
 * 锁两件事：
 * ① 导出文档的 <html> 根上落 `data-md-style` —— 三套渲染主题的规则全挂在
 *    这个属性前缀下，导出件漏了它会**静默**退回默认观感，用户只有打开文件才发现主题不对。
 * ② 样式收集取「作者原文」——Blink 的 rule.cssText 会把值里含 var() 的多分量简写
 *    （background: linear-gradient(…var()…) / font: / border:）摊成空值 longhand，
 *    导出件渐变、kbd 描边等会静默失效（2026-12-01 产出物抽查实锤的缺陷）。
 *
 * 本文件在 node 环境直接跑：buildDocument 是纯字符串组装；collectSheet 只在
 * instanceof 分流处用到三个 DOM 全局（HTMLStyleElement / CSSImportRule / document），
 * 无 jsdom 依赖，用桩替身即可（同 stores/settings.test.ts 的 mock 纪律）。
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("../services/ipc", () => ({
  loadSettings: () => Promise.resolve({}),
  saveSettings: () => Promise.resolve(),
  emitPrintReady: () => Promise.resolve(),
  toAssetUrl: (path: string) => path,
}));

/* ── collectSheet 需要的 DOM 全局桩（仅 instanceof 与 baseURI 两处触碰） ── */
class FakeStyleElement {
  constructor(public textContent: string | null) {}
}
(globalThis as Record<string, unknown>).HTMLStyleElement = FakeStyleElement;
(globalThis as Record<string, unknown>).CSSImportRule = class FakeImportRule {};
(globalThis as Record<string, unknown>).document = { baseURI: "app://test/" };

import { collectSheet, buildDocument } from "./htmlExport";

/** 最小合法参数：styles / body 与本测无关，留最小值即可 */
const base = {
  title: "测试文档",
  theme: "light" as const,
  unifiedTypography: false,
  renderFont: "theme" as const,
  styles: "",
  body: "<p>正文</p>",
};

describe("导出文档样式同源（data-md-style）", () => {
  it("renderTheme=modern 时 <html> 带 data-md-style=\"modern\"", () => {
    expect(buildDocument({ ...base, renderTheme: "modern" })).toContain(
      '<html lang="zh-CN" data-theme="light" data-md-style="modern">',
    );
  });

  it("renderTheme=github（默认零变化）时 <html> 带 data-md-style=\"github\"", () => {
    expect(buildDocument({ ...base, renderTheme: "github" })).toContain(
      '<html lang="zh-CN" data-theme="light" data-md-style="github">',
    );
  });

  it("unifiedTypography=true 时 <html> 带 data-md-typography=\"unified\"", () => {
    expect(
      buildDocument({ ...base, renderTheme: "reading", unifiedTypography: true }),
    ).toContain(
      '<html lang="zh-CN" data-theme="light" data-md-style="reading" data-md-typography="unified">',
    );
  });

  it("renderFont 非 theme 时带 data-md-font；theme（默认）不带", () => {
    expect(buildDocument({ ...base, renderTheme: "github", renderFont: "serif" })).toContain(
      'data-md-style="github" data-md-font="serif">',
    );
    expect(buildDocument({ ...base, renderTheme: "github" })).not.toContain("data-md-font");
    expect(buildDocument({ ...base, renderTheme: "github" })).not.toContain(
      "data-md-typography",
    );
  });
});

/* ── collectSheet：样式取原文，绝不走 rule.cssText ───────────────────────── */

type Chunk = { css: string | null; base: string; href: string | null };

/** Blink cssText 对含 var() 简写的真实形态：摊成空值 longhand，注释与简写全丢 */
const GUTTED_CSS_TEXT = ".x { background-image: ; background-position-x: ; }";

describe("collectSheet 取材不变式（原文优先）", () => {
  it("<style> 表取 textContent 原文，忽略被 CSSOM 弄残的 cssText", () => {
    const authored = "/* keep-me */ .x{background:linear-gradient(90deg,var(--a),var(--b))}";
    const sheet = {
      href: null,
      ownerNode: new FakeStyleElement(authored),
      cssRules: [{ cssText: GUTTED_CSS_TEXT }],
    } as unknown as CSSStyleSheet;

    const chunks: Chunk[] = [];
    collectSheet(sheet, chunks);

    expect(chunks).toEqual([{ css: authored, base: "app://test/", href: null }]);
  });

  it("<link> 表不走 cssRules，留 href 现抓原文（与打印链路同策略）", () => {
    const sheet = {
      href: "app://test/assets/index.css",
      ownerNode: {}, // <link> 不是 HTMLStyleElement
      cssRules: [{ cssText: GUTTED_CSS_TEXT }],
    } as unknown as CSSStyleSheet;

    const chunks: Chunk[] = [];
    collectSheet(sheet, chunks);

    expect(chunks).toEqual([
      { css: null, base: "app://test/assets/index.css", href: "app://test/assets/index.css" },
    ]);
  });
});
