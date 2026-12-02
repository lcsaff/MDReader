/**
 * 打印文档根属性镜像语义单测（长图链复用打印模板，本测即其语义锁）。
 *
 * 「样式同源」依赖一条两段式语义链，两段都要锁住：
 *   ① buildPrintDocument 的 <html> 携带 renderRootAttrs 产物——data-md-style 恒有，
 *      data-md-typography / data-md-font 缺省 = 不写（与阅读区根属性同一套语义）；
 *   ② mountPrintDocument 把 <html> 的**全部**属性搬到目标文档根，data-md-* 一个不丢。
 * longImage.ts 刻意复用这两个函数而不另起渲染路径，长图文档根的镜像由此继承。
 *
 * 本文件在 node 环境直接跑，无 jsdom（同 stores/settings.test.ts 的 mock 纪律）：
 * renderMarkdown / renderStage 用桩替身（本测只关心文档根属性，不关心正文与版面），
 * DOMParser / document 用最小替身——DOMParser 桩只解析 <html> 起始标签的属性，
 * 真实 DOM 解析不在本测覆盖面内（取舍已在外层任务报告说明）。
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("../services/ipc", () => ({
  loadSettings: () => Promise.resolve({}),
  saveSettings: () => Promise.resolve(),
  setWebviewZoom: () => Promise.resolve(),
  emitPrintReady: () => Promise.resolve(),
  emitHeadlessExportDone: () => Promise.resolve(),
  exportHtml: () => Promise.resolve(),
  readMarkdown: () => Promise.resolve({ content: "", title: "" }),
  toAssetUrl: (path: string) => path,
}));

/** 离屏舞台桩：buildPrintDocument 只读 stage.host.innerHTML，不碰真实 DOM 布局 */
const stageStub = vi.hoisted(() => ({ host: { innerHTML: "" } }));

vi.mock("../utils/renderStage", () => ({
  createRenderStage: () => ({ host: stageStub.host, dispose: () => {} }),
}));

vi.mock("./preview", () => ({
  renderMarkdown: async (options: { container: { innerHTML: string } }) => {
    options.container.innerHTML = "<p>正文</p>";
    return { committed: true, outline: [], dispose: () => {} };
  },
}));

/* ── 最小 document / DOMParser 替身（仅被测代码触碰的那部分） ── */

class FakeElement {
  readonly attributes = new Map<string, string>();
  innerHTML = "";
  setAttribute(name: string, value: string): void {
    this.attributes.set(name, value);
  }
  replaceChildren(..._nodes: unknown[]): void {}
}

const targetRoot = new FakeElement();
const targetHead = new FakeElement();
const targetBody = new FakeElement();

(globalThis as Record<string, unknown>).document = {
  baseURI: "app://test/",
  // collectPrintStyles 的样式来源：本测不关心样式，给空集即可
  querySelectorAll: () => [],
  documentElement: targetRoot,
  head: targetHead,
  body: targetBody,
  importNode: (node: unknown) => node,
};

/** 桩只解析 <html …> 起始标签的属性（属性值恒为双引号形态，出自本应用自己的模板） */
(globalThis as Record<string, unknown>).DOMParser = class FakeDOMParser {
  parseFromString(html: string): unknown {
    const openTag = /<html([^>]*)>/.exec(html)?.[1] ?? "";
    const attributes = Array.from(
      openTag.matchAll(/([A-Za-z0-9_:.-]+)="([^"]*)"/g),
      (matched) => ({ name: matched[1], value: matched[2] }),
    );
    return {
      documentElement: { attributes },
      head: { childNodes: [] },
      body: { attributes: [], childNodes: [] },
    };
  }
};

import { useSettingsStore } from "../stores/settings";
import type { RenderFont, RenderTheme } from "../types";
import { buildPrintDocument, mountPrintDocument } from "./printTemplate";

/** 按需设定三个根属性开关（直接 setState，不走 setter，避免触发持久化） */
function setRootSettings(
  renderTheme: RenderTheme,
  unified: boolean,
  renderFont: RenderFont,
): void {
  useSettingsStore.setState({ renderTheme, unifiedTypography: unified, renderFont });
}

describe("打印文档根属性镜像（长图镜像语义）", () => {
  it("buildPrintDocument 的 <html> 携带 renderRootAttrs 产物；缺省 = 不写", async () => {
    setRootSettings("github", false, "theme");
    const plain = await buildPrintDocument("# 标题", { includeToc: false, baseDir: null });
    expect(plain).toContain('<html lang="zh-CN" data-theme="light" data-md-style="github">');
    expect(plain).not.toContain("data-md-typography");
    expect(plain).not.toContain("data-md-font");

    setRootSettings("reading", true, "serif");
    const full = await buildPrintDocument("# 标题", { includeToc: false, baseDir: null });
    expect(full).toContain(
      '<html lang="zh-CN" data-theme="light" data-md-style="reading"' +
        ' data-md-typography="unified" data-md-font="serif">',
    );
  });

  it("mountPrintDocument 把 <html> 的 data-md-* 属性全量搬到目标文档根", async () => {
    setRootSettings("modern", true, "mono");
    const html = await buildPrintDocument("# 标题", { includeToc: false, baseDir: null });

    mountPrintDocument(html);

    expect(targetRoot.attributes.get("lang")).toBe("zh-CN");
    expect(targetRoot.attributes.get("data-theme")).toBe("light");
    expect(targetRoot.attributes.get("data-md-style")).toBe("modern");
    expect(targetRoot.attributes.get("data-md-typography")).toBe("unified");
    expect(targetRoot.attributes.get("data-md-font")).toBe("mono");
  });
});
