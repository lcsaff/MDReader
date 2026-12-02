/**
 * 用户设置 store —— 对应 DG 7.3「settings.json」（主题、字号、缩放、正文列宽、
 * 导出偏好、代码折行、frontmatter 显示、大纲钉住态、左栏宽度/折叠、窗口几何）。
 *
 * 【契约】本 store 的持久化字段 = `types/Settings` = Rust `settings::Settings`，
 * wire 格式 camelCase，三处必须逐字段一致（审计 2026-08-18 blocker：字段名对不上
 * 导致保存即静默丢失，且未发送的字段被反向覆写成默认值）。
 *
 * 窗口几何虽然由 Rust 侧在 setup / CloseRequested 时直接读写，但它是 settings.json 的
 * 一部分：前端 persist 时必须把 window 原样带回去，否则每次保存都会把几何抹成默认值。
 */

import { create } from "zustand";

import { loadSettings, saveSettings, setWebviewZoom } from "../services/ipc";
import type {
  ExportHtmlMode,
  FrontmatterDisplay,
  ReadingStyleVars,
  ReadingWidth,
  RenderFont,
  RenderTheme,
  ResolvedTheme,
  Settings,
  SidebarView,
  Theme,
  WindowGeometry,
} from "../types";

/* ── 合法区间（与 Rust settings.rs 的同名常量必须一一对应） ──── */

/** 视图缩放范围与默认值：50–200，界面+内容整体缩放（等价 VS Code Ctrl+=/-/0） */
export const ZOOM_MIN = 50;
export const ZOOM_MAX = 200;
export const ZOOM_DEFAULT = 100;
/** Ctrl+滚轮 / Ctrl+= / Ctrl+- 的单步幅度（约 10%，允许落在档位之外微调） */
export const ZOOM_STEP = 10;
/** 视图缩放档位（设置页 chips 与状态栏 zoom% 循环菜单共用同一张表，不许各写一份） */
export const ZOOM_PRESETS: readonly number[] = [50, 80, 100, 125, 150, 200];

/** 内容字号档位（正文渲染基准，DG 6.7） */
export const FONT_SIZE_MIN = 14;
export const FONT_SIZE_MAX = 20;
export const FONT_SIZE_DEFAULT = 16;

/**
 * 内容字号可选档位（设置页逐档列出，14–20 全档）。
 *
 * 刻意是「每 px 一档」而不是加减按钮：范围只有 7 档，一次点击直达比连点加号快，
 * 也不会出现「按住加号冲过头再退回来」这种在只读查看器里毫无必要的操作。
 */
export const FONT_SIZE_PRESETS: readonly number[] = [14, 15, 16, 17, 18, 19, 20];

/**
 * 界面基准字号（顶栏/侧栏/状态栏/设置等 chrome 文字的换算基准）。
 * 默认 16 = 现状观感：chrome 文字按 0.875/0.8125/0.75 比例换算成 14/13/12 px，
 * 与 tailwind.config 的 text-ui 系列一致，改这个值整套 chrome 文字等比呼吸。
 */
export const UI_FONT_SIZE_MIN = 14;
export const UI_FONT_SIZE_MAX = 20;
export const UI_FONT_SIZE_DEFAULT = 16;
/** 界面基准字号可选档位（设置页逐档列出，与内容字号同为 14–20 七档） */
export const UI_FONT_SIZE_PRESETS: readonly number[] = [14, 15, 16, 17, 18, 19, 20];

/**
 * 正文列宽三档（值即 CSS 的 `[data-reading-width="…"]`，见 styles/markdown.css）。
 * 默认 fluid：正文宽度跟随窗口，是 MPE 的行为；另外两档是可选的固定列宽。
 */
export const READING_WIDTHS: readonly ReadingWidth[] = ["fluid", "medium", "wide"];

/**
 * 渲染主题三态（设置页顺序取此表 = 迁移白名单 = UI 顺序，单一源）。
 * 默认 github = 现状 GitHub 观感，存量用户零变化。
 */
export const RENDER_THEMES: readonly RenderTheme[] = ["github", "reading", "modern"];

/**
 * 正文字体四档（设置页顺序取此表 = 迁移白名单 = UI 顺序，单一源）。
 * 默认 theme = 各主题自带字体，存量用户零变化。
 */
export const RENDER_FONTS: readonly RenderFont[] = ["theme", "sans", "serif", "mono"];

/**
 * 左栏宽度（DG 5.2）。此前 uiState（200–360）、tokens.css（264–420）、Rust（260）
 * 三处打架，本次按 UPGRADE_PLAN 4.3 与全局契约统一为 264–420，默认 280（= tokens.css）。
 */
export const SIDEBAR_WIDTH_MIN = 264;
export const SIDEBAR_WIDTH_MAX = 420;
export const SIDEBAR_WIDTH_DEFAULT = 280;

/** 最近文件夹上限（F20，DG 5.3.1；与 Rust `RECENT_FOLDERS_LIMIT` 一致） */
export const RECENT_FOLDERS_LIMIT = 12;
/** 展开目录集上限（脏数据防御；与 Rust `FOLDER_EXPANDED_LIMIT` 一致） */
export const FOLDER_EXPANDED_LIMIT = 512;

/** 窗口默认几何：x/y 为 null 表示无记录，由 Rust 侧回落主屏居中 */
export const DEFAULT_WINDOW_GEOMETRY: WindowGeometry = {
  x: null,
  y: null,
  width: 1200,
  height: 800,
  maximized: false,
};

export const DEFAULT_SETTINGS: Settings = {
  theme: "system",
  renderTheme: "github",
  unifiedTypography: false,
  renderFont: "theme",
  uiFontSize: UI_FONT_SIZE_DEFAULT,
  fontSize: FONT_SIZE_DEFAULT,
  zoomPercent: ZOOM_DEFAULT,
  readingWidth: "fluid",
  codeWrap: false,
  frontmatterDisplay: "card",
  outlinePinned: false,
  sidebarWidth: SIDEBAR_WIDTH_DEFAULT,
  sidebarCollapsed: false,
  htmlExportMode: "single-file",
  sidebarView: "recent",
  folderRoot: null,
  folderExpanded: [],
  recentFolders: [],
  window: DEFAULT_WINDOW_GEOMETRY,
};

interface SettingsState extends Settings {
  loaded: boolean;
  /** system 解析后的实际主题，供渲染管线取用（hljs 主题 / Mermaid 主题） */
  resolvedTheme: ResolvedTheme;

  load: () => Promise<void>;
  setTheme: (theme: Theme) => void;
  /** 切换渲染主题（正文+界面一体换肤，落到 <html data-md-style>，纯 CSS 属性切换、瞬时生效） */
  setRenderTheme: (renderTheme: RenderTheme) => void;
  /** 排版一致性（reading/modern 排版度量强制取 github 有效值，落到 <html data-md-typography>） */
  setUnifiedTypography: (unified: boolean) => void;
  /** 正文字体（仅正文与标题，code/pre/kbd/samp 恒等宽，落到 <html data-md-font>） */
  setRenderFont: (renderFont: RenderFont) => void;
  /** 状态栏月亮钮：system → light → dark → system（UPGRADE_PLAN 1.5） */
  cycleTheme: () => void;
  setResolvedTheme: (theme: ResolvedTheme) => void;
  /** 内容字号（正文渲染基准） */
  setFontSize: (size: number) => void;
  /** 界面基准字号（chrome 文字） */
  setUiFontSize: (size: number) => void;
  /** 视图缩放（界面+内容整体，webview 级） */
  setZoomPercent: (zoom: number) => void;
  /** Ctrl+滚轮 / Ctrl+= / Ctrl+-：在当前值上增减（内部已钳位） */
  nudgeZoom: (delta: number) => void;
  resetZoom: () => void;
  /** 正文列宽三态（设置页）；非法值不会到这里——UI 只给三个档位 */
  setReadingWidth: (width: ReadingWidth) => void;
  setCodeWrap: (wrap: boolean) => void;
  setFrontmatterDisplay: (display: FrontmatterDisplay) => void;
  setOutlinePinned: (pinned: boolean) => void;
  setSidebarWidth: (width: number) => void;
  setSidebarCollapsed: (collapsed: boolean) => void;
  setWindowGeometry: (geometry: WindowGeometry) => void;
  setHtmlExportMode: (mode: ExportHtmlMode) => void;
  /** F20：切换左栏视图；folderRoot 为 null 时强制回 recent（不变式与 Rust 一致） */
  setSidebarView: (view: SidebarView) => void;
  /**
   * F20：挂载/卸载文件夹根。挂载时自动切树视图、清空展开集（新根的展开态从零开始）
   * 并登记进最近文件夹；null = 卸载，视图退回 recent。
   */
  setFolderRoot: (root: string | null) => void;
  setFolderExpanded: (paths: string[]) => void;
  /** F20：从最近文件夹列表移除一条（失效路径显示时剔除用） */
  removeRecentFolder: (path: string) => void;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/* ── 旧格式迁移（1.3：别让用户旧配置失效） ───────────────────── */

const THEMES: readonly Theme[] = ["system", "light", "dark"];
const FRONTMATTER_DISPLAYS: readonly FrontmatterDisplay[] = ["card", "hidden", "raw"];
const HTML_EXPORT_MODES: readonly ExportHtmlMode[] = ["single-file", "with-assets"];
const SIDEBAR_VIEWS: readonly SidebarView[] = ["recent", "tree"];

/** 旧版本（≤ 2026-08-18）写下的字段名，读到就映射到新名并回写一次 */
const LEGACY_KEYS = ["readingFontSize", "zoom", "exportHtmlMode", "showMetadata"] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pickNumber(value: unknown, fallback: number, min: number, max: number): number {
  return typeof value === "number" && Number.isFinite(value)
    ? clamp(Math.round(value), min, max)
    : fallback;
}

function pickBoolean(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function pickEnum<T extends string>(
  value: unknown,
  allowed: readonly T[],
  fallback: T,
): T {
  return typeof value === "string" && (allowed as readonly string[]).includes(value)
    ? (value as T)
    : fallback;
}

/** 可空整数（窗口坐标）：非法值一律退化为 null，交 Rust 侧回落主屏居中 */
function pickNullableInt(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.round(value) : null;
}

/** 可空非空串（F20 folderRoot）：空串/纯空白与非字符串一律 null（= 未挂载） */
function pickNullableString(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value : null;
}

/** 字符串数组（F20 folderExpanded/recentFolders）：滤掉非字符串与空串，超限截断 */
function pickStringArray(value: unknown, cap: number): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === "string" && item.trim() !== "") {
      out.push(item);
      if (out.length >= cap) {
        break;
      }
    }
  }
  return out;
}

function normalizeWindow(value: unknown): WindowGeometry {
  if (!isRecord(value)) {
    return DEFAULT_WINDOW_GEOMETRY;
  }
  return {
    x: pickNullableInt(value["x"]),
    y: pickNullableInt(value["y"]),
    width: pickNumber(value["width"], DEFAULT_WINDOW_GEOMETRY.width, 800, 32_000),
    height: pickNumber(value["height"], DEFAULT_WINDOW_GEOMETRY.height, 600, 32_000),
    maximized: pickBoolean(value["maximized"], false),
  };
}

/** 读到的配置里是否带旧字段（带 = 需要迁移后回写一次新格式） */
export function hasLegacySettingsKeys(raw: unknown): boolean {
  return isRecord(raw) && LEGACY_KEYS.some((key) => key in raw);
}

/**
 * 把任意来源的配置对象归一化为当前 Settings：
 * 新字段优先，缺失时回落旧字段（readingFontSize→fontSize、zoom→zoomPercent、
 * exportHtmlMode→htmlExportMode、showMetadata:boolean→frontmatterDisplay 三态），
 * 全部越界值钳回区间。任何异常输入都回落默认值——配置读不出来不该演变成界面打不开。
 */
export function migrateSettings(raw: unknown): Settings {
  if (!isRecord(raw)) {
    return { ...DEFAULT_SETTINGS };
  }

  // showMetadata:false 曾经等价于「隐藏元数据」，true 等价于「卡片」；raw 模式旧版没有
  const legacyFrontmatter: FrontmatterDisplay | undefined =
    typeof raw["showMetadata"] === "boolean"
      ? raw["showMetadata"]
        ? "card"
        : "hidden"
      : undefined;

  // F20：根先算出来——sidebarView/folderExpanded 的归一化都以「有没有根」为前提
  const folderRoot = pickNullableString(raw["folderRoot"]);

  return {
    theme: pickEnum(raw["theme"], THEMES, DEFAULT_SETTINGS.theme),
    renderTheme: pickEnum(raw["renderTheme"], RENDER_THEMES, DEFAULT_SETTINGS.renderTheme),
    // 旧配置（≤ 本批次）没有这两个键：pickBoolean/pickEnum 落到默认 false / theme
    unifiedTypography: pickBoolean(
      raw["unifiedTypography"],
      DEFAULT_SETTINGS.unifiedTypography,
    ),
    renderFont: pickEnum(raw["renderFont"], RENDER_FONTS, DEFAULT_SETTINGS.renderFont),
    // 旧配置（≤ 本批次）没有这个键，pickNumber 落到默认 16 = 现状观感
    uiFontSize: pickNumber(
      raw["uiFontSize"],
      DEFAULT_SETTINGS.uiFontSize,
      UI_FONT_SIZE_MIN,
      UI_FONT_SIZE_MAX,
    ),
    fontSize: pickNumber(
      raw["fontSize"] ?? raw["readingFontSize"],
      DEFAULT_SETTINGS.fontSize,
      FONT_SIZE_MIN,
      FONT_SIZE_MAX,
    ),
    zoomPercent: pickNumber(
      raw["zoomPercent"] ?? raw["zoom"],
      DEFAULT_SETTINGS.zoomPercent,
      ZOOM_MIN,
      ZOOM_MAX,
    ),
    // 旧配置（≤ 本批次）没有这个键，pickEnum 会落到 fluid —— 升级后不会突然被钉成固定列宽
    readingWidth: pickEnum(raw["readingWidth"], READING_WIDTHS, DEFAULT_SETTINGS.readingWidth),
    codeWrap: pickBoolean(raw["codeWrap"], DEFAULT_SETTINGS.codeWrap),
    frontmatterDisplay: pickEnum(
      raw["frontmatterDisplay"],
      FRONTMATTER_DISPLAYS,
      legacyFrontmatter ?? DEFAULT_SETTINGS.frontmatterDisplay,
    ),
    outlinePinned: pickBoolean(raw["outlinePinned"], DEFAULT_SETTINGS.outlinePinned),
    sidebarWidth: pickNumber(
      raw["sidebarWidth"],
      DEFAULT_SETTINGS.sidebarWidth,
      SIDEBAR_WIDTH_MIN,
      SIDEBAR_WIDTH_MAX,
    ),
    sidebarCollapsed: pickBoolean(
      raw["sidebarCollapsed"],
      DEFAULT_SETTINGS.sidebarCollapsed,
    ),
    htmlExportMode: pickEnum(
      raw["htmlExportMode"] ?? raw["exportHtmlMode"],
      HTML_EXPORT_MODES,
      DEFAULT_SETTINGS.htmlExportMode,
    ),
    // F20 不变式与 Rust sanitize 同款：未挂载根 → 视图退回 recent、展开集清空
    sidebarView:
      folderRoot === null
        ? "recent"
        : pickEnum(raw["sidebarView"], SIDEBAR_VIEWS, DEFAULT_SETTINGS.sidebarView),
    folderRoot,
    // 展开集追加在尾 → 超限时保**尾**（最新展开的）；最近文件夹新的插头 → 保头
    folderExpanded:
      folderRoot === null
        ? []
        : pickStringArray(raw["folderExpanded"], Number.MAX_SAFE_INTEGER).slice(
            -FOLDER_EXPANDED_LIMIT,
          ),
    recentFolders: pickStringArray(raw["recentFolders"], RECENT_FOLDERS_LIMIT),
    window: normalizeWindow(raw["window"]),
  };
}

/* ── 主题解析与系统跟随（1.5） ───────────────────────────────── */

const DARK_QUERY = "(prefers-color-scheme: dark)";

function matchDarkQuery(): MediaQueryList | null {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return null;
  }
  return window.matchMedia(DARK_QUERY);
}

/** 当前系统偏好；拿不到 matchMedia（单测/非浏览器环境）时按浅色处理 */
export function systemResolvedTheme(): ResolvedTheme {
  return matchDarkQuery()?.matches === true ? "dark" : "light";
}

/** 把 Theme 落到 <html data-theme>：system 时移除属性，交给 CSS 的 prefers-color-scheme 兜底 */
export function applyThemeAttribute(theme: Theme): ResolvedTheme {
  if (typeof document !== "undefined") {
    const root = document.documentElement;
    if (theme === "system") {
      root.removeAttribute("data-theme");
    } else {
      root.setAttribute("data-theme", theme);
    }
  }
  return theme === "system" ? systemResolvedTheme() : theme;
}

/* ── 渲染根属性名（applyXxxAttribute 与 renderRootAttrs 共用的契约字面量） ── */
/* 这些名字是 typography.css 门控选择器的契约，抽取成模块常量保证
   「写 DOM」与「拼文档根属性串」两处永远同名，不许再各写一份。 */

/** 渲染主题根属性：三套主题 CSS 全挂在它的前缀选择器下 */
const ATTR_RENDER_STYLE = "data-md-style";
/** 排版一致性根属性：开启态取值恒为 TYPOGRAPHY_UNIFIED，关闭 = 不写 */
const ATTR_TYPOGRAPHY = "data-md-typography";
const TYPOGRAPHY_UNIFIED = "unified";
/** 正文字体根属性：theme（跟随主题）= 不写 */
const ATTR_RENDER_FONT = "data-md-font";

/**
 * 把渲染主题落到 <html data-md-style>：三套主题 CSS 靠此属性前缀选择器隔离，
 * 切换是纯 CSS 属性切换（瞬时、无重渲染、不动滚动）。
 * 导出/打印/长图把同一属性写到各自文档根，样式与阅读区同源。
 */
export function applyRenderThemeAttribute(renderTheme: RenderTheme): void {
  if (typeof document !== "undefined") {
    document.documentElement.setAttribute(ATTR_RENDER_STYLE, renderTheme);
  }
}

/**
 * 把排版一致性落到 <html data-md-typography="unified">：开启 = 排版统一层生效，
 * 关闭 = 移除属性（各走各的默认）。导出/打印/长图由 renderRootAttrs 镜像同一属性。
 */
export function applyTypographyAttribute(unifiedTypography: boolean): void {
  if (typeof document !== "undefined") {
    if (unifiedTypography) {
      document.documentElement.setAttribute(ATTR_TYPOGRAPHY, TYPOGRAPHY_UNIFIED);
    } else {
      document.documentElement.removeAttribute(ATTR_TYPOGRAPHY);
    }
  }
}

/**
 * 把正文字体落到 <html data-md-font="sans|serif|mono">：theme = 移除属性（跟随主题）。
 * 同上，导出/打印/长图由 renderRootAttrs 镜像。
 */
export function applyFontAttribute(renderFont: RenderFont): void {
  if (typeof document !== "undefined") {
    if (renderFont === "theme") {
      document.documentElement.removeAttribute(ATTR_RENDER_FONT);
    } else {
      document.documentElement.setAttribute(ATTR_RENDER_FONT, renderFont);
    }
  }
}

/**
 * 渲染根属性片段（导出/打印文档根镜像用）。与 applyXxxAttribute 同一套属性名与
 * 「缺省 = 不写」语义——属性名是 typography.css 门控的契约，两处不许各写一份。
 */
export function renderRootAttrs(state: {
  renderTheme: RenderTheme;
  unifiedTypography: boolean;
  renderFont: RenderFont;
}): string {
  return (
    ` ${ATTR_RENDER_STYLE}="${state.renderTheme}"` +
    (state.unifiedTypography ? ` ${ATTR_TYPOGRAPHY}="${TYPOGRAPHY_UNIFIED}"` : "") +
    (state.renderFont === "theme" ? "" : ` ${ATTR_RENDER_FONT}="${state.renderFont}"`)
  );
}

let disposeSystemThemeWatch: (() => void) | null = null;

/** 撤销系统深浅色监听（卸载时调用；未挂过则为 no-op） */
export function stopSystemThemeWatch(): void {
  disposeSystemThemeWatch?.();
}

/**
 * 系统深浅色监听（审计：theme==="system" 时运行中切系统主题，hljs/Mermaid 停在旧主题）。
 *
 * 只更新 resolvedTheme，不写盘（系统偏好不是用户设置）。返回取消订阅函数；
 * `load()` 会自动挂一次，App 侧若要显式管理生命周期，可在 effect 中调用本函数并在
 * 卸载时执行返回值（重复调用安全：内部先撤旧监听）。
 */
export function startSystemThemeWatch(): () => void {
  stopSystemThemeWatch();
  const query = matchDarkQuery();
  if (!query) {
    return () => undefined;
  }
  const listener = (event: MediaQueryListEvent): void => {
    if (useSettingsStore.getState().theme === "system") {
      useSettingsStore.getState().setResolvedTheme(event.matches ? "dark" : "light");
    }
  };
  query.addEventListener("change", listener);
  disposeSystemThemeWatch = () => {
    query.removeEventListener("change", listener);
    disposeSystemThemeWatch = null;
  };
  return stopSystemThemeWatch;
}

/* ── 排版变量与视图缩放（1.4：CSS 由样式代理消费，DOM 注入由 App 代理做） ── */

/**
 * 阅读容器要注入的 CSS 变量 —— 现在只剩内容字号一个。
 *
 * 刻意做成**纯函数**而不是 store 方法/选择器：zustand 选择器每次返回新对象会触发
 * React 18 的 getSnapshot 缓存告警，调用方按 `useMemo(() => readingStyleVars(fontSize), [fontSize])`
 * 消费即可。`.md-content` 侧对应 `--md-reading-size: var(--md-reading-font)`。
 *
 * 视图缩放**不进**正文变量：它是 webview 级整窗缩放（见 `applyViewStyles`），
 * 界面与内容一起等比，等价 VS Code 的 Ctrl+=/-/0。
 */
export function readingStyleVars(fontSize: number): ReadingStyleVars {
  return {
    "--md-reading-font": `${clamp(Math.round(fontSize), FONT_SIZE_MIN, FONT_SIZE_MAX)}px`,
  };
}

/**
 * 把「视图缩放 + 界面基准字号」落到实际观感（load 与两者的 setter 都会调）：
 *
 * - 视图缩放走 **webview 级缩放**（WebView2 ZoomFactor）：界面与内容整体等比、
 *   媒体查询随之响应，与 VS Code 的 Ctrl+=/-/0 同款。刻意不用 CSS `zoom`——
 *   它会分裂坐标空间（rect/clientX 缩放、offsetWidth/scrollTop 不缩放），
 *   拖拽调宽、菜单定位、滚动定位全要跟着除系数，漏一处就是一处 bug。
 * - 界面基准字号写 <html> 的 inline style `--md-ui-font`：inline 不进导出/打印
 *   （导出链路只收样式表原文），导出件永远吃 :root 的中性回退 16px。
 */
export function applyViewStyles(zoomPercent: number, uiFontSize: number): void {
  const zoom = clamp(Math.round(zoomPercent), ZOOM_MIN, ZOOM_MAX);
  void setWebviewZoom(zoom / 100).catch((error: unknown) => {
    console.warn("[settings] webview zoom failed", error);
  });
  if (typeof document !== "undefined") {
    document.documentElement.style.setProperty(
      "--md-ui-font",
      `${clamp(Math.round(uiFontSize), UI_FONT_SIZE_MIN, UI_FONT_SIZE_MAX)}px`,
    );
  }
}

/* ── 写盘节流 ────────────────────────────────────────────────── */

/**
 * Rust 侧每次 save 都是「临时文件 + fsync + rename」的原子写，
 * 而 Ctrl+滚轮缩放会在一次手势里连发十几次变更——必须节流，否则一路 fsync。
 * 尾沿触发，间隔取 200ms（人类连续操作的间隙都大于它，感知不到延迟）。
 */
const PERSIST_DEBOUNCE_MS = 200;

let persistTimer: ReturnType<typeof setTimeout> | null = null;
let persistPending = false;

function writeSettings(settings: Settings): void {
  void saveSettings(settings).catch((error: unknown) => {
    console.warn("[settings] persist failed", error);
  });
}

/** 立即落盘挂起的变更（窗口关闭前可调用，避免最后一次改动丢失） */
export function flushSettings(): void {
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  if (!persistPending) {
    return;
  }
  persistPending = false;
  writeSettings(snapshotSettings());
}

/** 从 store 取出「只含契约字段」的快照——多发字段会被 Rust 忽略，少发字段会被覆写成默认值 */
function snapshotSettings(): Settings {
  const state = useSettingsStore.getState();
  return {
    theme: state.theme,
    renderTheme: state.renderTheme,
    unifiedTypography: state.unifiedTypography,
    renderFont: state.renderFont,
    uiFontSize: state.uiFontSize,
    fontSize: state.fontSize,
    zoomPercent: state.zoomPercent,
    readingWidth: state.readingWidth,
    codeWrap: state.codeWrap,
    frontmatterDisplay: state.frontmatterDisplay,
    outlinePinned: state.outlinePinned,
    sidebarWidth: state.sidebarWidth,
    sidebarCollapsed: state.sidebarCollapsed,
    htmlExportMode: state.htmlExportMode,
    sidebarView: state.sidebarView,
    folderRoot: state.folderRoot,
    folderExpanded: state.folderExpanded,
    recentFolders: state.recentFolders,
    window: state.window,
  };
}

function persist(): void {
  persistPending = true;
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
  }
  persistTimer = setTimeout(() => {
    persistTimer = null;
    persistPending = false;
    writeSettings(snapshotSettings());
  }, PERSIST_DEBOUNCE_MS);
}

export const useSettingsStore = create<SettingsState>()((set, get) => ({
  ...DEFAULT_SETTINGS,
  loaded: false,
  // 初值直接读系统偏好，而不是硬编码——settings 加载完成前打开的文档不会先按错误主题渲染一遍
  resolvedTheme: systemResolvedTheme(),

  load: async () => {
    let raw: unknown;
    try {
      raw = await loadSettings();
    } catch (error: unknown) {
      console.warn("[settings] load failed", error);
      raw = null;
    }

    const settings = migrateSettings(raw);
    set({
      ...settings,
      loaded: true,
      resolvedTheme: applyThemeAttribute(settings.theme),
    });
    applyRenderThemeAttribute(settings.renderTheme);
    applyTypographyAttribute(settings.unifiedTypography);
    applyFontAttribute(settings.renderFont);
    applyViewStyles(settings.zoomPercent, settings.uiFontSize);
    startSystemThemeWatch();

    // 读到旧字段：迁移结果立刻回写一次，把 settings.json 升到新格式
    if (hasLegacySettingsKeys(raw)) {
      persist();
    }
  },

  setTheme: (theme) => {
    set({ theme, resolvedTheme: applyThemeAttribute(theme) });
    persist();
  },

  setRenderTheme: (renderTheme) => {
    set({ renderTheme });
    applyRenderThemeAttribute(renderTheme);
    persist();
  },

  setUnifiedTypography: (unified) => {
    set({ unifiedTypography: unified });
    applyTypographyAttribute(unified);
    persist();
  },

  setRenderFont: (renderFont) => {
    set({ renderFont });
    applyFontAttribute(renderFont);
    persist();
  },

  cycleTheme: () => {
    const order: readonly Theme[] = ["system", "light", "dark"];
    const next = order[(order.indexOf(get().theme) + 1) % order.length] ?? "system";
    get().setTheme(next);
  },

  setResolvedTheme: (theme) => {
    set({ resolvedTheme: theme });
  },

  setFontSize: (size) => {
    set({ fontSize: clamp(Math.round(size), FONT_SIZE_MIN, FONT_SIZE_MAX) });
    persist();
  },

  setUiFontSize: (size) => {
    const uiFontSize = clamp(Math.round(size), UI_FONT_SIZE_MIN, UI_FONT_SIZE_MAX);
    set({ uiFontSize });
    applyViewStyles(get().zoomPercent, uiFontSize);
    persist();
  },

  setZoomPercent: (zoom) => {
    const zoomPercent = clamp(Math.round(zoom), ZOOM_MIN, ZOOM_MAX);
    set({ zoomPercent });
    applyViewStyles(zoomPercent, get().uiFontSize);
    persist();
  },

  nudgeZoom: (delta) => {
    get().setZoomPercent(get().zoomPercent + delta);
  },

  resetZoom: () => {
    get().setZoomPercent(ZOOM_DEFAULT);
  },

  setReadingWidth: (width) => {
    set({ readingWidth: width });
    persist();
  },

  setCodeWrap: (wrap) => {
    set({ codeWrap: wrap });
    persist();
  },

  setFrontmatterDisplay: (display) => {
    set({ frontmatterDisplay: display });
    persist();
  },

  setOutlinePinned: (pinned) => {
    set({ outlinePinned: pinned });
    persist();
  },

  setSidebarWidth: (width) => {
    set({
      sidebarWidth: clamp(Math.round(width), SIDEBAR_WIDTH_MIN, SIDEBAR_WIDTH_MAX),
    });
    persist();
  },

  setSidebarCollapsed: (collapsed) => {
    set({ sidebarCollapsed: collapsed });
    persist();
  },

  setWindowGeometry: (geometry) => {
    set({ window: normalizeWindow(geometry) });
    persist();
  },

  setHtmlExportMode: (mode) => {
    set({ htmlExportMode: mode });
    persist();
  },

  setSidebarView: (view) => {
    // 不变式：没有根就没有树视图（与 Rust sanitize 同款，双侧都守）
    set({ sidebarView: get().folderRoot === null ? "recent" : view });
    persist();
  },

  setFolderRoot: (root) => {
    const normalized = root !== null && root.trim() !== "" ? root : null;
    if (normalized === null) {
      set({ folderRoot: null, folderExpanded: [], sidebarView: "recent" });
      persist();
      return;
    }
    // 挂载即切树视图；最近文件夹去重后插到最前（大小写/分隔符不敏感的比较
    // 交给调用方 normalizePath 口径——settings 只做字面去重兜底）
    const rest = get().recentFolders.filter((item) => item !== normalized);
    set({
      folderRoot: normalized,
      folderExpanded: [],
      sidebarView: "tree",
      recentFolders: [normalized, ...rest].slice(0, RECENT_FOLDERS_LIMIT),
    });
    persist();
  },

  setFolderExpanded: (paths) => {
    // 弃头保尾：folderTree.setExpanded 把新展开项**追加在尾**，slice(0, cap) 会
    // 恰好丢掉刚展开的那一条——攒满上限后目录从此点不开（复审确认项）。
    // 先 filter 再追加的写法让 slice(-cap) 天然构成 LRU。Rust sanitize 同向（drain 头部）。
    set({ folderExpanded: paths.slice(-FOLDER_EXPANDED_LIMIT) });
    persist();
  },

  removeRecentFolder: (path) => {
    set({ recentFolders: get().recentFolders.filter((item) => item !== path) });
    persist();
  },
}));
