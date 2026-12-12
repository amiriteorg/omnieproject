import type { IssueJson } from "@omnie/contracts";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { ApiError, useInfo } from "../lib/api.ts";
import { useI18n } from "../lib/i18n.tsx";

// Small building blocks shared by the pages. Status is never colour alone: every state has an icon and words.

export function Section({
  title,
  aside,
  children,
  className = "",
}: {
  title?: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`border border-line bg-surface ${className}`}>
      {title || aside ? (
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-2.5">
          {typeof title === "string" ? <h2 className="label !text-ink-2">{title}</h2> : (title ?? <span />)}
          {aside}
        </header>
      ) : null}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Kpi({ label, value, sub, hint }: { label: string; value: ReactNode; sub?: ReactNode; hint?: string | undefined }) {
  return (
    <div className="min-w-0 border border-line bg-surface px-4 py-3" title={hint}>
      <div className="label line-clamp-2 min-h-[2.6em] leading-[1.3]">{label}</div>
      <div className="mt-1 truncate text-[22px] font-medium leading-tight tracking-tight">{value}</div>
      {sub ? <div className="mt-1 line-clamp-2 text-[12px] leading-snug text-muted">{sub}</div> : null}
    </div>
  );
}

export function Badge({
  children,
  tone = "neutral",
  title,
}: {
  children: ReactNode;
  tone?: "neutral" | "accent" | "good" | "warning" | "critical" | "muted";
  title?: string | undefined;
  ariaLabel?: string | undefined;
}) {
  const cls = {
    neutral: "border-line-strong text-ink-2",
    accent: "border-ember text-ember",
    good: "border-line-strong text-ink-2",
    warning: "border-line-strong text-ink-2",
    critical: "border-line-strong text-ink-2",
    muted: "border-line text-muted",
  }[tone];
  const dot = { good: "bg-good", warning: "bg-warning", critical: "bg-critical" } as Record<string, string>;
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap border px-1.5 py-px font-mono text-[10px] uppercase tracking-[0.1em] ${cls}`}
      title={title}
    >
      {dot[tone] ? <span aria-hidden className={`h-1.5 w-1.5 ${dot[tone]}`} /> : null}
      {children}
    </span>
  );
}

export function SeverityIcon({ severity }: { severity: IssueJson["severity"] }) {
  const label = { info: "i", warning: "!", error: "×" }[severity];
  const color = { info: "text-muted border-line-strong", warning: "text-warning border-warning", error: "text-critical border-critical" }[
    severity
  ];
  return (
    <span
      aria-hidden
      className={`inline-flex h-4 w-4 shrink-0 items-center justify-center border font-mono text-[10px] font-semibold ${color}`}
    >
      {label}
    </span>
  );
}

const MONEY_PARAMS = new Set(["amount", "sum", "total"]);
const MONTH_PARAMS = new Set(["month", "previousMonth"]);

export const issueKey = (i: IssueJson) => `${i.code}|${i.file ?? ""}|${i.cell ?? ""}|${JSON.stringify(i.params)}`;

export function useIssueText() {
  const { t, f } = useI18n();
  return (i: IssueJson) => {
    const template = (t.issues as Record<string, string>)[i.code] ?? f.fill(t.issues.unknownCode, { code: i.code });
    const params: Record<string, string> = {};
    for (const [k, v] of Object.entries(i.params)) {
      params[k] =
        MONEY_PARAMS.has(k) && /^-?\d+(\.\d+)?$/.test(v)
          ? `${f.amount(v)} ${t.app.kr}`
          : MONTH_PARAMS.has(k) && /^\d{4}-\d{2}$/.test(v)
            ? f.month(v)
            : k === "what" && (v === "revenue" || v === "costs")
              ? t.issueValues[v]
              : v;
    }
    return f.fill(template, params);
  };
}

export function IssueList({ issues, empty }: { issues: readonly IssueJson[]; empty?: string }) {
  const text = useIssueText();
  const { t, f } = useI18n();
  if (issues.length === 0) return <p className="text-muted">{empty ?? t.project.issuesEmpty}</p>;
  return (
    <ul className="space-y-2">
      {issues.map((i) => (
        <li key={issueKey(i)} className="flex gap-2.5">
          <SeverityIcon severity={i.severity} />
          <span className="sr-only">{t.app.severity[i.severity]}: </span>
          <span className="min-w-0">
            {text(i)}
            {i.cell ? <span className="ml-1.5 font-mono text-[11px] text-muted">{f.fill(t.issues.cell, { cell: i.cell })}</span> : null}
          </span>
        </li>
      ))}
    </ul>
  );
}

export function Button({
  children,
  onClick,
  variant = "secondary",
  disabled,
  type = "button",
  title,
  ariaLabel,
}: {
  children: ReactNode;
  onClick?: () => void;
  variant?: "primary" | "secondary" | "ghost";
  disabled?: boolean;
  type?: "button" | "submit";
  title?: string | undefined;
  ariaLabel?: string | undefined;
}) {
  const cls = {
    primary: "border-ember bg-ember text-ember-ink hover:brightness-110",
    secondary: "border-line-strong text-ink hover:border-ink",
    ghost: "border-transparent text-ink-2 hover:text-ink",
  }[variant];
  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      className={`inline-flex items-center gap-2 border px-3 py-1.5 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${cls}`}
    >
      {children}
    </button>
  );
}

// A decision with a rationale, in the platform's modal dialog (focus handling and Escape come with it).
export function RationaleDialog({
  open,
  title,
  hint,
  confirm,
  required = true,
  busy,
  error,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  hint?: string;
  confirm: string;
  required?: boolean;
  busy?: boolean;
  error?: string | null;
  onConfirm: (rationale: string) => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState("");
  const { t } = useI18n();
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      setText("");
      d.showModal();
    } else if (!open && d.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      aria-labelledby={`${id}-title`}
      className="m-auto w-[min(520px,calc(100vw-32px))] border border-line-strong bg-surface p-0 text-ink backdrop:bg-black/50"
    >
      <form
        method="dialog"
        className="space-y-3 p-5"
        onSubmit={(e) => {
          e.preventDefault();
          if (required && !text.trim()) return;
          onConfirm(text.trim());
        }}
      >
        <h2 id={`${id}-title`} className="text-[15px] font-semibold">
          {title}
        </h2>
        <label className="block space-y-1.5">
          <span className="label">{t.forecast.rationale}</span>
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            rows={3}
            maxLength={2000}
            required={required}
            className="w-full"
          />
        </label>
        {hint ? <p className="text-[12px] text-muted">{hint}</p> : null}
        {error ? (
          <p role="alert" className="text-[13px] text-neg">
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2 pt-1">
          <Button variant="ghost" onClick={onClose}>
            {t.app.cancel}
          </Button>
          <Button type="submit" variant="primary" disabled={busy || (required && !text.trim())}>
            {confirm}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

export function Freshness({ source }: { source: { status: "available" | "partial" | "unavailable"; retrievedAt: string | null } }) {
  const { t, f } = useI18n();
  const info = useInfo();
  // An organization's booked figures come from its Budgetarks for now: say so, not "read from e-conomic".
  // Nothing until the workspace says which.
  if (!info.data) return null;
  if (info.data.actuals === "workbooks") return <span className="text-[12px] text-muted">{t.freshness.workbook}</span>;
  if (source.status === "unavailable" || !source.retrievedAt) {
    return (
      <span className="inline-flex items-center gap-2 text-[12px] text-ink-2" role="status">
        <SeverityIcon severity="error" />
        {t.freshness.unavailable}
      </span>
    );
  }
  const text = f.fill(source.status === "available" ? t.freshness.available : t.freshness.partial, { time: f.ago(source.retrievedAt) });
  return (
    <span className="inline-flex items-center gap-2 text-[12px] text-muted" title={f.dateTime(source.retrievedAt)}>
      <span aria-hidden className={`h-1.5 w-1.5 ${source.status === "available" ? "bg-good" : "bg-warning"}`} />
      {text} · {t.freshness.viaConnect}
    </span>
  );
}

// What to show for a failed request: the API's own message (already in the chosen language), else ours.
export function errorText(error: unknown, fallback: string): string {
  // Only the API's own messages are shown; a browser's ("Failed to fetch") isn't in the chosen language.
  return error instanceof ApiError && error.message ? error.message : fallback;
}

export function Loading() {
  const { t } = useI18n();
  return (
    <div className="py-16 text-center text-muted" role="status">
      {t.app.loading}
    </div>
  );
}

export function Failed({ error, retry }: { error: unknown; retry?: () => void }) {
  const { t } = useI18n();
  return (
    <div className="border border-line bg-surface p-6" role="alert">
      <p className="font-medium">{t.app.failed}</p>
      <p className="mt-1 text-[13px] text-muted">{errorText(error, t.app.invalidResponse)}</p>
      {retry ? (
        <div className="mt-3">
          <Button onClick={retry}>{t.app.retry}</Button>
        </div>
      ) : null}
    </div>
  );
}

export function PageTitle({ title, sub, aside }: { title: ReactNode; sub?: ReactNode; aside?: ReactNode }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="display text-[26px] leading-tight">{title}</h1>
        {sub ? <div className="mt-1.5 text-[13px] text-muted">{sub}</div> : null}
      </div>
      {aside}
    </div>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
}: {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (v: T) => void;
  label: string;
}) {
  return (
    <fieldset className="inline-flex border border-line-strong">
      <legend className="sr-only">{label}</legend>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={o.value === value}
          onClick={() => onChange(o.value)}
          className={`px-2.5 py-1 font-mono text-[11px] uppercase tracking-[0.08em] transition-colors ${o.value === value ? "bg-ink text-bg" : "text-ink-2 hover:text-ink"}`}
        >
          {o.label}
        </button>
      ))}
    </fieldset>
  );
}
