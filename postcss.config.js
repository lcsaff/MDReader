// PostCSS：Tailwind + Autoprefixer + 主题前缀。
//
// 主题前缀插件：三套渲染主题（src/styles/themes/**）与 github 基底
// （node_modules/github-markdown-css）同时进 bundle，靠 [data-md-style="x"] 前缀
// 隔离，运行时 <html data-md-style> 切换。只对「主题相关」文件加前缀，
// tokens/共享 markdown.css 等公共层不动（它们无条件生效）。
//
// 两种前缀模式（按文件路径分流）：
//
// ① 容器模式 —— 仅 fork 基底 styles/themes/<id>/base.css（reading / modern）。
//    上游是给 Typora 全局写的样式表（html / body / 元素选择器遍地），
//    原样挂根前缀会把 html{font-size}、html,body{background} 这类规则漏进应用外壳
//    （Tailwind rem 全体缩放、深浅主题被刷白、绕过字号引擎）。故整体搬进阅读区容器
//    .md-content（App.tsx 上 .markdown-body.md-content 同一个 div）：
//      - 通用选择器 → :where([data-md-style="x"] .md-content) <selector>（零特异性后代）
//      - 首部精确复合 :root / html / body 逐个剥掉（连同其后的空白；显式组合符
//        > + ~ 保留，语义跟原文走）：
//          p            → :where([data-md-style="x"] .md-content) p
//          body p       → :where([data-md-style="x"] .md-content) p
//          body > .intro→ :where([data-md-style="x"] .md-content) > .intro
//      - 整条被剥空（html body / :root / html, body）→ 规则本体改指容器自身：
//          :where([data-md-style="x"]) .md-content
//      - html.dark / :root[data-theme] 这类**非精确**复合不剥，走通用分支
//        （容器内的死规则，可接受）。
//
// ② 根模式 —— github-markdown-css 基底、themes/github.css / reading.css / modern.css
//    桥接文件（行为与拆分前完全一致）：
//      - 单独成规则的 :root / html → 光前缀（零特异性属性选择器即命中 <html>）
//      - 首复合以 :root / html 开头（但非精确）→ 属性注入进首个复合
//      - 其余 → :where([data-md-style="x"]) <selector> 零特异性前缀
//    github 基底**不能**进容器模式：它与 .markdown-body 同层共设计，
//    而 .markdown-body 与 .md-content 是同一个元素，写成后代永远命不中。
import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";

const THEME_PREFIX_MAP = [
  // 容器模式：fork 基底（前缀从路径捕获的 theme id 派生）。
  // 必须排在最前——下面的 reading / modern 宽条目同样会命中 base.css 路径。
  { match: /styles[\\/]themes[\\/]([^\\/]+)[\\/]base\.css$/, mode: "container" },
  // 根模式（现状不变）
  { match: /github-markdown-css[\\/].*\.css$/, prefix: '[data-md-style="github"]' },
  { match: /styles[\\/]themes[\\/]github\.css$/, prefix: '[data-md-style="github"]' },
  { match: /styles[\\/]themes[\\/]reading([\\/].*)?\.css$/, prefix: '[data-md-style="reading"]' },
  { match: /styles[\\/]themes[\\/]modern([\\/].*)?\.css$/, prefix: '[data-md-style="modern"]' },
];

// 容器模式逐段剥除时认「精确复合」的三个开头（:root[data-theme] / html.dark 不算）
const DOCUMENT_COMPOUNDS = new Set([":root", "html", "body"]);

// 拆出首个复合选择器（到第一个组合符为止；[] / () 内的空白与 + ~ > 不算组合符）
function splitFirstCompound(selector) {
  let depth = 0;
  for (let i = 0; i < selector.length; i++) {
    const ch = selector[i];
    if (ch === "[" || ch === "(") depth += 1;
    else if (ch === "]" || ch === ")") depth -= 1;
    else if (depth === 0 && /[\s>+~]/.test(ch)) {
      return [selector.slice(0, i), selector.slice(i)];
    }
  }
  return [selector, ""];
}

// 容器模式：把「文档级」选择器搬进阅读区容器（逐成员独立处理，见文件头注释）
function toContainerSelector(selector, prefix) {
  let rest = selector;
  let link = " "; // 首复合与剩余部分之间的组合符（" " = 后代）
  for (;;) {
    const [first, tail] = splitFirstCompound(rest);
    if (!DOCUMENT_COMPOUNDS.has(first)) break;
    if (!tail.trim()) {
      // 整条被 :root / html / body 吃光 → 规则本体作用于文档/主体 → 改指容器自身
      return `:where(${prefix}) .md-content`;
    }
    // 剥掉复合与其后的空白；显式组合符 > + ~ 保留（body > .intro 的直接子级语义不能丢）
    const combinator = /^[\t ]*([>+~])?[\t ]*/.exec(tail);
    link = combinator[1] ?? " ";
    rest = tail.slice(combinator[0].length);
  }
  return `:where(${prefix} .md-content)${link === " " ? " " : ` ${link} `}${rest}`;
}

function themePrefixer() {
  return {
    postcssPlugin: "theme-prefix-selector",
    Once(root) {
      const file = root.source?.input?.file ?? "";
      const hit = THEME_PREFIX_MAP.find((entry) => entry.match.test(file));
      if (!hit) return;
      const container = hit.mode === "container";
      const prefix = container
        ? `[data-md-style="${hit.match.exec(file)[1]}"]`
        : hit.prefix;
      root.walkRules((rule) => {
        // @keyframes / @font-face / @page / @property 内的选择器不前缀
        const parent = rule.parent;
        if (
          parent &&
          (parent.type === "atrule" &&
            /^(keyframes|-webkit-keyframes|font-face|page|property)$/.test(parent.name))
        ) {
          return;
        }
        if (container) {
          // 逐成员独立处理后去重（html, body 两个成员都映射到容器自身）
          rule.selectors = [
            ...new Set(rule.selectors.map((selector) => toContainerSelector(selector.trim(), prefix))),
          ];
          return;
        }
        const soloRoot = rule.selectors.length === 1;
        rule.selectors = rule.selectors.map((selector) => {
          const trimmed = selector.trim();
          // 单独成规则的精确 :root / html → 光前缀（零特异性属性选择器即命中 <html>）
          if (soloRoot && (trimmed === ":root" || trimmed === "html")) return prefix;
          const [first, rest] = splitFirstCompound(trimmed);
          // 首个复合以 :root / html 开头（但非精确 :root / html）→ 属性注入进首个复合，
          // 避免出现 [data-md-style="x"] html body 这种永远命不中的死选择器
          if (/^(:root|html)(?![\w-])/.test(first)) {
            return `${first}${prefix}${rest}`;
          }
          // 通用场景：:where() 零特异性后代前缀，保持与共享层的特异性/源顺序竞争不变
          return `:where(${prefix}) ${trimmed}`;
        });
      });
    },
  };
}
themePrefixer.postcss = true;

export default {
  plugins: [themePrefixer(), tailwindcss, autoprefixer],
};
