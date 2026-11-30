#!/usr/bin/env node
// 拉取并消毒渲染主题 fork 基底（去外链，红线 8）。仿 scripts/fetch-vditor.mjs。
// 用法: node scripts/fetch-themes.mjs
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// 仅取 MIT/Apache 系开源主题；URL 锁定 raw 主样式表（commit SHA 锚定，不跟浮动分支）
const THEMES = [
  {
    id: "reading",
    source:
      "https://raw.githubusercontent.com/HanryYu/typora-blubook-theme/ee867cec7c32eaf36495f78da980d8c0975d8b4c/blubook.css",
    license: "Apache-2.0",
    note: "Typora 衬线阅读主题（暖纸、宽松呼吸）blubook",
  },
  {
    id: "modern",
    source:
      "https://raw.githubusercontent.com/blinkfox/typora-vue-theme/589efbb34d806fa27e6dc290e969c93c894a6394/vue.css",
    license: "Apache-2.0",
    note: "typora-vue-theme（Vue 文档站现代风）",
  },
];

// 去外链：删 @import(url) 外链；url(https|//|http) 外链地址一律换 none（红线 8：产物无公共 CDN/公网字体）
function sanitize(css) {
  let out = css.replace(/@import\s+url\((['"]?)https?:\/\/[^)]+\)\s*;/gi, "");
  out = out.replace(/@import\s+url\((['"]?)\/\/[^)]+\)\s*;/gi, "");
  // 相对 @import（blubook/fonts.css、vue/fonts.css 这类 webfont 入口）同样删：
  // fork 基底必须自包含（相对引用的目标不随行），字体一律走系统栈（红线 8：产物无公网字体）
  out = out.replace(/@import\s+url\((['"]?)(?:\.\.?\/)?[^'")]*\1\)\s*;/gi, "");
  out = out.replace(/@import\s+(['"])[^'"]*\1\s*;/gi, "");
  out = out.replace(/url\(\s*(['"]?)(?:https?:)?\/\/[^)]*\1\s*\)/gi, "none");
  return out;
}

for (const theme of THEMES) {
  const res = await fetch(theme.source);
  if (!res.ok) throw new Error(`fetch ${theme.id} failed: HTTP ${res.status}`);
  const raw = await res.text();
  const css = sanitize(raw);
  const banner = `/*\n * 渲染主题「${theme.id}」fork 基底 —— ${theme.note}\n * 来源: ${theme.source}\n * 许可证: ${theme.license}\n * 改动: 去外链资源（红线 8）。排版美学未改。\n */\n`;
  const target = join(ROOT, "src", "styles", "themes", theme.id, "base.css");
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, banner + css, "utf8");
  console.log(`[fetch-themes] wrote ${target}`);
}
