# MDReader (MDNaonao)

## 项目名称
- MDReader（产品名 MDNaonao for Windows）

## 项目目的
- 本地优先的 Windows Markdown 只读查看器：双击 / 拖放打开 `.md/.markdown/.mdown/.mkd/.mkdn`，支持最近文件、目录跳转、全文搜索、主题与字体缩放，内容不上云

## 当前状态
- active

## 默认工具
- codex

## 关键路径
- 项目根目录：`projects/external/MDReader`

## 启动注意事项
- 技术栈：Tauri 2（Rust + WebView2）+ React 18 + TypeScript + Vite + Vditor，包管理 pnpm（`packageManager: pnpm@11.22.0`，要求 Node >= 20）
- 仓库自带 `CLAUDE.md` / `AI_DEV_GUIDE.md` / `DEV_GUIDE.md`，其中的安装/构建指令未执行，需要时先确认再跑
- 发布产物：`MDNaonao_x.y.z_x64-setup.exe`（NSIS 安装版）与 `MDNaonao_x.y.z_x64_portable.zip`（便携版，配置存 `data\`），打包脚本 `pnpm package`
- `check:no-cdn` 脚本强制资源不走 CDN，渲染完全本地化
- 无 git 子模块

## 已知限制
- 严格只读，不是 Markdown 编辑器
- 面向 Windows 10/11 x64（依赖 WebView2）
