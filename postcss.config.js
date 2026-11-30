// PostCSS：Tailwind + Autoprefixer + 主题前缀。
//
// 主题前缀插件：三套渲染主题（src/styles/themes/**）与 github 基底
// （node_modules/github-markdown-css）同时进 bundle，靠 [data-md-style="x"] 前缀
// 隔离，运行时 <html data-md-style> 切换。只对「主题相关」文件加前缀，
// tokens/共享 markdown.css 等公共层不动（它们无条件生效）。
import tailwindcss from "tailwindcss";
import autoprefixer from "autoprefixer";

const THEME_PREFIX_MAP = [
  { match: /github-markdown-css[\\/].*\.css$/, prefix: '[data-md-style="github"]' },
  { match: /styles[\\/]themes[\\/]github\.css$/, prefix: '[data-md-style="github"]' },
  { match: /styles[\\/]themes[\\/]reading([\\/].*)?\.css$/, prefix: '[data-md-style="reading"]' },
  { match: /styles[\\/]themes[\\/]modern([\\/].*)?\.css$/, prefix: '[data-md-style="modern"]' },
];

function themePrefixer() {
  return {
    postcssPlugin: "theme-prefix-selector",
    Once(root) {
      const file = root.source?.input?.file ?? "";
      const hit = THEME_PREFIX_MAP.find((entry) => entry.match.test(file));
      if (!hit) return;
      const { prefix } = hit;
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
        rule.selectors = rule.selectors.map((selector) => {
          const trimmed = selector.trim();
          if (trimmed === ":root" || trimmed === "html") return prefix;
          return `${prefix} ${trimmed}`;
        });
      });
    },
  };
}
themePrefixer.postcss = true;

export default {
  plugins: [themePrefixer(), tailwindcss, autoprefixer],
};
