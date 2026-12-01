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

// 去外链 + 去 !important：fork 基底必须自包含（红线 8），且不得靠 !important
// 压过桥接/共享层（覆盖契约：桥接层靠特异性与源顺序赢，基底内部级联保持原相对关系）
function sanitize(css) {
  let out = css;
  // @import 整句删（到 ; 为止，尾随媒体查询一并吞掉）：引号 / url() / 裸写、空白随意，
  // 覆盖 @import 'x'; / @import url( 'x' ); / @import url(x.css) screen and (...) 等形态。
  // 引用目标只有两类——外链（红线 8）或相对资源（blubook/fonts.css 这类 webfont 入口，
  // 不随行）——本应用都不要：字体一律走系统栈。
  out = out.replace(/@import\s+(?:url\s*\(\s*)?(['"]?)[^'")]*\1\s*\)?[^;]*;/gi, "");
  // 外链 url() 地址一律换 none（红线 8：产物无公共 CDN/公网字体）；data: 内联不动
  out = out.replace(/url\(\s*(['"]?)(?:https?:)?\/\/[^)]*\1\s*\)/gi, "none");
  // !important 一律剥（连同其前的水平空白，不悬空、不动缩进）：
  // 单一作者表内所有 !important 同步消失，彼此的相对级联不变；
  // 桥接/共享层不再被压死，深浅主题与字号引擎得以正常覆盖基底。
  out = out.replace(/[ \t]*!important\b/gi, "");
  // 兜底断言：上面正则有漏网就当场炸掉，绝不带 @import / 外链进产物（红线 8）
  if (/@import|url\s*\(\s*['"]?(?:https?:)?\/\//i.test(out)) {
    throw new Error("sanitize 漏网：产物仍含 @import 或外链 url()，拒绝写出");
  }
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
