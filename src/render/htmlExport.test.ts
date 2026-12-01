/**
 * buildDocument 组装不变式单测（样式同源：导出件 <html> 必带 data-md-style）。
 *
 * 锁一件事：导出文档的 <html> 根上落 `data-md-style` —— 三套渲染主题的规则全挂在
 * 这个属性前缀下，导出件漏了它会**静默**退回默认观感，用户只有打开文件才发现主题不对。
 *
 * buildDocument 是纯字符串组装（不碰 DOM / IPC），node 环境直接跑：
 * mock 掉 ipc 后 import 链不会拉起 @tauri-apps/*（同 stores/settings.test.ts）。
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("../services/ipc", () => ({
  loadSettings: () => Promise.resolve({}),
  saveSettings: () => Promise.resolve(),
  emitPrintReady: () => Promise.resolve(),
  toAssetUrl: (path: string) => path,
}));

import { buildDocument } from "./htmlExport";

/** 最小合法参数：styles / body 与本测无关，留最小值即可 */
const base = {
  title: "测试文档",
  theme: "light" as const,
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
});
