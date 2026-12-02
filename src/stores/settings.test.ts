/**
 * settings 契约对拍单测（UPGRADE_PLAN 1.3）。
 *
 * 锁两件事：
 *   1. TS 侧 Settings 的**键集合**与 Rust `settings::Settings` 的 camelCase 序列化逐字一致
 *      （Rust 侧同名快照测在 src-tauri/src/settings.rs，两边改一处就会红一处）；
 *   2. 旧格式（readingFontSize / zoom / exportHtmlMode / showMetadata）能被迁移到新字段，
 *      用户升级后配置不失效。
 */

import { describe, expect, it, vi } from "vitest";

// 本测只验纯逻辑（契约键集合 / 迁移 / 排版变量），不碰 Tauri：
// mock 掉 ipc 后，settings.ts 的 import 链不会拉起 @tauri-apps/*，node 环境下可直接跑。
vi.mock("../services/ipc", () => ({
  loadSettings: () => Promise.resolve({}),
  saveSettings: () => Promise.resolve(),
  setWebviewZoom: () => Promise.resolve(),
}));

import { SETTINGS_KEYS } from "../types";
import {
  DEFAULT_SETTINGS,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  SIDEBAR_WIDTH_MAX,
  SIDEBAR_WIDTH_MIN,
  UI_FONT_SIZE_MAX,
  UI_FONT_SIZE_MIN,
  ZOOM_MAX,
  ZOOM_MIN,
  hasLegacySettingsKeys,
  migrateSettings,
  readingStyleVars,
  renderRootAttrs,
} from "./settings";

/** 与 src-tauri/src/settings.rs 的 Settings 字段逐字对应（camelCase 序列化后） */
const RUST_WIRE_KEYS = [
  "theme",
  "renderTheme",
  "unifiedTypography",
  "renderFont",
  "uiFontSize",
  "fontSize",
  "zoomPercent",
  // 与 Rust 侧一致：正文列宽紧挨着字号/缩放（同属排版一族）。
  // 契约测比的是集合不是顺序，这里跟着 Rust 的字段顺序排只为对照时好读。
  "readingWidth",
  "codeWrap",
  "frontmatterDisplay",
  "outlinePinned",
  "sidebarWidth",
  "sidebarCollapsed",
  "htmlExportMode",
  // F20 文件夹模式四字段（批次 5）
  "sidebarView",
  "folderRoot",
  "folderExpanded",
  "recentFolders",
  "window",
];

describe("settings 前后端字段契约", () => {
  it("键集合与 Rust 侧逐字一致", () => {
    expect([...SETTINGS_KEYS].sort()).toEqual([...RUST_WIRE_KEYS].sort());
  });

  it("默认值对象只含契约字段", () => {
    expect(Object.keys(DEFAULT_SETTINGS).sort()).toEqual([...RUST_WIRE_KEYS].sort());
  });

  it("window 几何字段齐全", () => {
    expect(Object.keys(DEFAULT_SETTINGS.window).sort()).toEqual(
      ["height", "maximized", "width", "x", "y"].sort(),
    );
  });
});

describe("旧格式迁移", () => {
  const legacy = {
    theme: "dark",
    readingFontSize: 18,
    zoom: 125,
    codeWrap: true,
    showMetadata: false,
    outlinePinned: true,
    exportHtmlMode: "with-assets",
  };

  it("识别出旧字段", () => {
    expect(hasLegacySettingsKeys(legacy)).toBe(true);
    expect(hasLegacySettingsKeys(DEFAULT_SETTINGS)).toBe(false);
  });

  it("旧字段映射到新字段且不丢值", () => {
    const migrated = migrateSettings(legacy);
    expect(migrated.theme).toBe("dark");
    expect(migrated.fontSize).toBe(18);
    expect(migrated.zoomPercent).toBe(125);
    expect(migrated.codeWrap).toBe(true);
    expect(migrated.outlinePinned).toBe(true);
    expect(migrated.htmlExportMode).toBe("with-assets");
    // showMetadata:false → 三态的 hidden
    expect(migrated.frontmatterDisplay).toBe("hidden");
    // 旧格式没有的字段回落默认值
    expect(migrated.sidebarWidth).toBe(DEFAULT_SETTINGS.sidebarWidth);
    expect(migrated.window).toEqual(DEFAULT_SETTINGS.window);
  });

  it("新字段优先于同义旧字段", () => {
    const mixed = { ...legacy, fontSize: 14, zoomPercent: 90, frontmatterDisplay: "raw" };
    const migrated = migrateSettings(mixed);
    expect(migrated.fontSize).toBe(14);
    expect(migrated.zoomPercent).toBe(90);
    expect(migrated.frontmatterDisplay).toBe("raw");
  });

  it("越界/脏值一律钳位或回落，不抛错", () => {
    const dirty = migrateSettings({
      theme: "neon",
      fontSize: 999,
      zoomPercent: 1,
      sidebarWidth: 10_000,
      htmlExportMode: "zip",
      window: { x: "left", y: null, width: 10, height: 0, maximized: "yes" },
    });
    expect(dirty.theme).toBe("system");
    expect(dirty.fontSize).toBe(FONT_SIZE_MAX);
    expect(dirty.zoomPercent).toBe(ZOOM_MIN);
    expect(dirty.sidebarWidth).toBe(SIDEBAR_WIDTH_MAX);
    expect(dirty.htmlExportMode).toBe("single-file");
    expect(dirty.window.x).toBeNull();
    expect(dirty.window.width).toBe(800);
    expect(dirty.window.maximized).toBe(false);

    expect(migrateSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(migrateSettings("nonsense")).toEqual(DEFAULT_SETTINGS);
    expect(migrateSettings({ fontSize: 1, sidebarWidth: 1, zoomPercent: 999 })).toMatchObject({
      fontSize: FONT_SIZE_MIN,
      sidebarWidth: SIDEBAR_WIDTH_MIN,
      zoomPercent: ZOOM_MAX,
    });
  });
});

describe("F20 文件夹模式不变式（与 Rust sanitize 同款）", () => {
  it("没有根就没有树：view 退回 recent、展开集清空", () => {
    const migrated = migrateSettings({
      sidebarView: "tree",
      folderRoot: "  ",
      folderExpanded: ["C:\\notes\\a", "C:\\notes\\b"],
    });
    expect(migrated.folderRoot).toBeNull();
    expect(migrated.sidebarView).toBe("recent");
    expect(migrated.folderExpanded).toEqual([]);
  });

  it("有根时保留视图与展开集，脏项过滤", () => {
    const migrated = migrateSettings({
      sidebarView: "tree",
      folderRoot: "C:\\notes",
      folderExpanded: ["C:\\notes\\a", 42, "", "C:\\notes\\b"],
      recentFolders: ["C:\\notes", null, "D:\\docs"],
    });
    expect(migrated.folderRoot).toBe("C:\\notes");
    expect(migrated.sidebarView).toBe("tree");
    expect(migrated.folderExpanded).toEqual(["C:\\notes\\a", "C:\\notes\\b"]);
    expect(migrated.recentFolders).toEqual(["C:\\notes", "D:\\docs"]);
  });
});

describe("阅读区排版变量", () => {
  it("内容字号带 px，只回单变量（视图缩放走 webview 级，不进正文变量）", () => {
    expect(readingStyleVars(16)).toEqual({ "--md-reading-font": "16px" });
    expect(readingStyleVars(18)).toEqual({ "--md-reading-font": "18px" });
  });

  it("越界入参同样钳位（防止 UI 传入脏值把正文撑爆）", () => {
    expect(readingStyleVars(99)).toEqual({ "--md-reading-font": `${FONT_SIZE_MAX}px` });
    expect(readingStyleVars(1)).toEqual({ "--md-reading-font": `${FONT_SIZE_MIN}px` });
  });
});

describe("界面字号 uiFontSize", () => {
  it("旧配置没有该键时回落默认 16（= 现状观感）", () => {
    expect(migrateSettings({}).uiFontSize).toBe(DEFAULT_SETTINGS.uiFontSize);
    expect(DEFAULT_SETTINGS.uiFontSize).toBe(16);
  });

  it("越界/脏值钳位到 14–20", () => {
    expect(migrateSettings({ uiFontSize: 999 }).uiFontSize).toBe(UI_FONT_SIZE_MAX);
    expect(migrateSettings({ uiFontSize: 3 }).uiFontSize).toBe(UI_FONT_SIZE_MIN);
    expect(migrateSettings({ uiFontSize: "big" }).uiFontSize).toBe(
      DEFAULT_SETTINGS.uiFontSize,
    );
  });
});

describe("renderTheme 渲染主题", () => {
  it("缺失 renderTheme 时回落默认 github", () => {
    const migrated = migrateSettings({ theme: "dark" });
    expect(migrated.renderTheme).toBe("github");
  });

  it("合法 renderTheme 原样保留", () => {
    const migrated = migrateSettings({ renderTheme: "reading" });
    expect(migrated.renderTheme).toBe("reading");
    expect(migrateSettings({ renderTheme: "modern" }).renderTheme).toBe("modern");
  });

  it("未知 renderTheme 回落 github，不报错", () => {
    expect(migrateSettings({ renderTheme: "neon" }).renderTheme).toBe("github");
    expect(migrateSettings({ renderTheme: 42 }).renderTheme).toBe("github");
  });
});

describe("排版一致性开关 unifiedTypography", () => {
  it("缺失时回落默认 false（= 默认零变化）", () => {
    expect(migrateSettings({}).unifiedTypography).toBe(false);
  });

  it("boolean 原样保留", () => {
    expect(migrateSettings({ unifiedTypography: true }).unifiedTypography).toBe(true);
  });

  it("脏值回落 false，不抛错", () => {
    expect(migrateSettings({ unifiedTypography: "yes" }).unifiedTypography).toBe(false);
    expect(migrateSettings({ unifiedTypography: 42 }).unifiedTypography).toBe(false);
  });
});

describe("正文字体 renderFont", () => {
  it("缺失时回落默认 theme（跟随主题）", () => {
    expect(migrateSettings({}).renderFont).toBe("theme");
  });

  it("合法值原样保留", () => {
    expect(migrateSettings({ renderFont: "sans" }).renderFont).toBe("sans");
    expect(migrateSettings({ renderFont: "serif" }).renderFont).toBe("serif");
    expect(migrateSettings({ renderFont: "mono" }).renderFont).toBe("mono");
  });

  it("未知值回落 theme，不抛错", () => {
    expect(migrateSettings({ renderFont: "neon" }).renderFont).toBe("theme");
    expect(migrateSettings({ renderFont: 42 }).renderFont).toBe("theme");
  });
});

describe("renderRootAttrs 根属性片段（导出/打印文档根镜像）", () => {
  it("全默认：只有 data-md-style（缺省 = 不写，零变化不变式）", () => {
    expect(
      renderRootAttrs({ renderTheme: "github", unifiedTypography: false, renderFont: "theme" }),
    ).toBe(' data-md-style="github"');
  });

  it("unifiedTypography 开启追加 data-md-typography=\"unified\"", () => {
    expect(
      renderRootAttrs({ renderTheme: "reading", unifiedTypography: true, renderFont: "theme" }),
    ).toBe(' data-md-style="reading" data-md-typography="unified"');
  });

  it("renderFont 非 theme 追加 data-md-font，顺序固定 style → typography → font", () => {
    expect(
      renderRootAttrs({ renderTheme: "modern", unifiedTypography: true, renderFont: "serif" }),
    ).toBe(' data-md-style="modern" data-md-typography="unified" data-md-font="serif"');
    expect(
      renderRootAttrs({ renderTheme: "modern", unifiedTypography: false, renderFont: "mono" }),
    ).toBe(' data-md-style="modern" data-md-font="mono"');
  });
});
