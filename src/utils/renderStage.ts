/**
 * 离屏渲染舞台工厂（preview / htmlExport / printTemplate / share 四条链共用的骨架）。
 *
 * 「离屏舞台」= 挂在 document 上、`visibility:hidden` 的一块真实布局区域，
 * 供 renderMarkdown / Mermaid / KaTeX 做版面测量后再把成品搬进最终去处。
 *
 * 四条链的骨架逐字同构，差异全部收在 [`RenderStageOptions`]（原四份副本的对照结论）：
 *
 * | 维度     | preview          | htmlExport | printTemplate | share        |
 * | -------- | ---------------- | ---------- | ------------- | ------------ |
 * | 标记     | data-render-stage | data-html-export-stage | data-print-stage | data-share-stage |
 * | 宽度来源 | 真实容器 clientWidth（0 时回退） | 固定 812  | 固定 717（A4 正文宽） | 固定 680 |
 * | 中间列层 | 无（host 直挂）   | data-reading-width  | 无            | data-reading-width |
 * | host 类名 | 镜像真实容器     | 四件套     | 四件套 + md-print-root | 四件套     |
 * | host 内联 | 镜像真实容器 style | 排版变量  | 宽度 + 排版变量 | 排版变量     |
 * | 舞台级覆盖 | 无              | 无         | 无            | data-theme=light + 浅色 tokens + color-scheme |
 *
 * 三条约束缺一不可（四份原副本各记了一份，合并于此）：
 *   1. **必须挂到 document 上**——脱离文档树的节点没有布局，Mermaid 的 getBBox()
 *      与 KaTeX 的宽度测量会全部拿到 0，图表会缩成一团。
 *   2. **只能用 visibility:hidden，不能用 display:none**——后者同样没有布局盒，
 *      `getComputedStyle` 拿到的尺寸类属性全是 0/auto。
 *   3. **宽度必须等于最终呈现的内容宽度**——否则表格列宽、代码块折行、Mermaid 版面
 *      都会按错误宽度算一遍，搬进最终容器以后再抖一次，等于白做双缓冲。
 * height:0 + overflow:hidden 则保证它不参与页面滚动、不撑出任何滚动条。
 *
 * dispose 只做一件事——`stage.remove()`；调用方自己决定销毁时机
 * （导出/分享链都在就绪等待与序列化之后才拆，勿前移）。
 */

export interface RenderStage {
  /** 正文容器：渲染管线往这里吐成品，调用方从这里取内容 */
  readonly host: HTMLDivElement;
  readonly dispose: () => void;
}

export interface RenderStageOptions {
  /** 标记值：舞台写 `data-<marker>-stage="true"`，调试时一眼分辨是哪条链路的舞台 */
  marker: string;
  /** 舞台宽度（CSS px）——测量、折行、版面都按它算 */
  width: number;
  /** 正文容器类名 */
  hostClassName: string;
  /** 正文容器附加属性（如 `data-code-wrap` / 镜像来的 data-*） */
  hostAttrs?: Readonly<Record<string, string>>;
  /** 正文容器 inline style 声明（排版变量等，走 `setProperty`） */
  hostCss?: Readonly<Record<string, string>>;
  /** 正文容器 inline style 的整段原文（preview 镜像真实容器 / print 的固定版式）；
   *  与 `hostCss` 可叠加，先整段后逐条 */
  hostStyleText?: string;
  /** 中间列层（挂列宽档的三层结构）；缺省 = 正文容器直接挂舞台 */
  column?: {
    attrs?: Readonly<Record<string, string>>;
    css?: Readonly<Record<string, string>>;
  };
  /** 舞台外壳附加属性（分享链的 `data-theme=light`） */
  stageAttrs?: Readonly<Record<string, string>>;
  /** 舞台外壳额外样式声明（分享链的 `color-scheme:light`） */
  stageCss?: Readonly<Record<string, string>>;
  /** 舞台外壳 CSS 变量覆盖（分享链的浅色 tokens）；在 cssText 之后应用 */
  stageVars?: Iterable<readonly [string, string]>;
}

/** 按插入序写一组属性 */
function applyAttrs(element: HTMLElement, attrs?: Readonly<Record<string, string>>): void {
  for (const [name, value] of Object.entries(attrs ?? {})) {
    element.setAttribute(name, value);
  }
}

/** 按插入序写一组 inline style 声明 */
function applyCss(element: HTMLElement, css?: Readonly<Record<string, string>>): void {
  for (const [name, value] of Object.entries(css ?? {})) {
    element.style.setProperty(name, value);
  }
}

export function createRenderStage(options: RenderStageOptions): RenderStage {
  const stage = document.createElement("div");
  stage.setAttribute(`data-${options.marker}-stage`, "true");
  stage.setAttribute("aria-hidden", "true");
  applyAttrs(stage, options.stageAttrs);
  stage.style.cssText = [
    "position:absolute",
    "left:0",
    "top:0",
    `width:${options.width}px`,
    "height:0",
    "overflow:hidden",
    "visibility:hidden",
    "pointer-events:none",
    "z-index:-1",
    ...Object.entries(options.stageCss ?? {}).map(([name, value]) => `${name}:${value}`),
  ].join(";");
  if (options.stageVars !== undefined) {
    for (const [name, value] of options.stageVars) {
      stage.style.setProperty(name, value);
    }
  }

  let mount = stage;
  if (options.column !== undefined) {
    const column = document.createElement("div");
    applyAttrs(column, options.column.attrs);
    applyCss(column, options.column.css);
    stage.appendChild(column);
    mount = column;
  }

  const host = document.createElement("div");
  host.className = options.hostClassName;
  applyAttrs(host, options.hostAttrs);
  if (options.hostStyleText !== undefined) {
    host.setAttribute("style", options.hostStyleText);
  }
  applyCss(host, options.hostCss);

  mount.appendChild(host);
  document.body.appendChild(stage);
  return {
    host,
    dispose: () => {
      stage.remove();
    },
  };
}
