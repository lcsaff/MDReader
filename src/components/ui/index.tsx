/**
 * 微型 UI 基元 —— 全应用共用的图标骨架 / 微 spinner / 选项行，止血清理批次收敛自
 * App.tsx 与各对话框里的同名副本（Glyph 曾有 8 份拷贝，其余各存 2~4 份）。
 *
 * 【为什么收在一处】这些小件此前靠注释里的一句「与 XX 同一套画法」维系同步，
 * 拷贝一旦漂移（默认尺寸、描边、类名），不同卡片就会出现两种手感而没有任何报错；
 * SettingsDialog 那份还把 shrink-0 焊死在 svg 上，与其余七份已经不是同一个签名。
 *
 * 【边界】本文件只做展示与交互骨架，不认识 i18n、不认识任何业务状态：
 * 文案（label / hint）与选项表全部由调用方传入；各卡独有的图标（如导出结果的
 * 成败图标）留在各自文件里，不往这里塞。
 *
 * 纪律：不 import @tauri-apps/api（ESLint 强制）；不写内联中文文案（注释除外）。
 */

import type { ReactNode } from "react";

/* ── 常量（技术值，不是文案） ─────────────────────────────────── */

/** 超过这个时长才显示进度说明（DG 6.6：导出中 >2s 追加提示，避免"点了没反应"） */
export const SLOW_HINT_MS = 2000;

/* ── 图标骨架（内联手绘，不引依赖） ───────────────────────────── */

/**
 * 所有图标共用的骨架：24 视窗 / stroke 1.5 / currentColor / 圆角线端——
 * 同一套画法在任何尺寸下描边观感一致（App / ContextMenu / 各对话框同一口径）。
 *
 * `size` 默认 16（对话框里最常用的一档），App 那批图标另传 12/14/16 三档。
 * `className` 由调用方透传而不是焊死：SettingsDialog 的每个用点要挂 shrink-0
 * （flex 行里不许被压扁，原副本把它焊在 svg 上），其余用点不传、svg 上无类名，
 * 输出与各自的原副本逐字节一致。
 */
export function Glyph({
  size = 16,
  className,
  children,
}: {
  readonly size?: number;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      className={className}
    >
      {children}
    </svg>
  );
}

/** 单选：选中时圆心实心点（不用色块，避免在 hover 底色上出现第二枚色块） */
export function IconRadio({ checked }: { readonly checked: boolean }) {
  return (
    <Glyph size={16}>
      <circle cx="12" cy="12" r="8" />
      {checked ? <circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none" /> : null}
    </Glyph>
  );
}

/** 复选：方框 + 对勾 */
export function IconCheckbox({ checked }: { readonly checked: boolean }) {
  return (
    <Glyph size={16}>
      <rect x="4" y="4" width="16" height="16" rx="4" />
      {checked ? <path d="m8 12.3 2.8 2.8L16.2 9.5" /> : null}
    </Glyph>
  );
}

/** 按钮内的 10px 微 spinner：颜色跟随按钮文字（brand 底上是反白，卡片上是墨色） */
export function MicroSpinner() {
  return (
    <span
      aria-hidden
      className="h-2.5 w-2.5 shrink-0 animate-spin-micro rounded-full border-[1.5px]"
      // 关键词而非色值（红线 14 禁的是裸色值）：借按钮自身的 currentColor，
      // 主按钮反白、次按钮墨色，两种底色下都看得见
      style={{ borderColor: "currentColor", borderTopColor: "transparent" }}
    />
  );
}

/* ── 选项行 ─────────────────────────────────────────────────── */

export interface OptionRowProps {
  readonly role: "radio" | "checkbox";
  readonly checked: boolean;
  readonly label: string;
  readonly hint?: string;
  readonly disabled: boolean;
  readonly onSelect: () => void;
}

/**
 * 一行可选项：左侧 16px 标记槽 + 主文案 + 可选的一行淡字说明。
 * 用 button + role 而非原生 input：原生控件带浏览器默认外观与聚焦环，
 * 和本项目"反馈只换背景色"的语言对不上；语义靠 role/aria-checked 补齐。
 */
export function OptionRow({ role, checked, label, hint, disabled, onSelect }: OptionRowProps) {
  return (
    <button
      type="button"
      role={role}
      aria-checked={checked}
      aria-disabled={disabled ? true : undefined}
      onClick={disabled ? undefined : onSelect}
      className={`flex w-full items-start gap-2 rounded-row px-2 py-1.5 text-left ${
        disabled ? "cursor-default opacity-40" : "hover:bg-hover"
      }`}
    >
      <span
        aria-hidden
        className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center ${
          checked ? "text-primary" : "text-tertiary"
        }`}
      >
        {role === "radio" ? <IconRadio checked={checked} /> : <IconCheckbox checked={checked} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-ui text-primary">{label}</span>
        {hint === undefined ? null : (
          <span className="block text-ui-xs text-tertiary">{hint}</span>
        )}
      </span>
    </button>
  );
}
