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
