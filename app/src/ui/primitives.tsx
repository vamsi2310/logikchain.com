import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from "react";
import { WarningCircle, ArrowClockwise, X } from "@phosphor-icons/react";

export type BadgeTone = "neutral" | "accent" | "warning" | "danger" | "info";

const BADGE_CLASSES: Record<BadgeTone, string> = {
  neutral: "bg-[#F0F2EF] text-[#526058] border-[#E2E6E1]",
  accent: "bg-[#ECFDF3] text-[#166534] border-[#BBF7D0]",
  warning: "bg-[#FEF3C7] text-[#92400E] border-[#FDE68A]",
  danger: "bg-[#FEE2E2] text-[#991B1B] border-[#FECACA]",
  info: "bg-[#E0F2FE] text-[#075985] border-[#BAE6FD]",
};

export function Badge({
  children,
  tone = "neutral",
  className = "",
}: {
  children: ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold leading-5 whitespace-nowrap ${BADGE_CLASSES[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

export function Card({
  children,
  className = "",
  padding = "p-5",
}: {
  children: ReactNode;
  className?: string;
  padding?: string;
}) {
  return (
    <div
      className={`rounded-[12px] border border-[#E2E6E1] bg-white ${padding} ${className}`}
    >
      {children}
    </div>
  );
}

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary:
    "bg-[#166534] text-white border-[#166534] hover:bg-[#14532D] disabled:bg-[#94A39A] disabled:border-[#94A39A]",
  secondary:
    "bg-white text-[#141A16] border-[#CBD2C9] hover:bg-[#F7F8F6] disabled:text-[#8E9B93]",
  ghost:
    "bg-transparent text-[#526058] border-transparent hover:bg-[#F0F2EF] hover:text-[#141A16]",
  danger:
    "bg-[#B91C1C] text-white border-[#B91C1C] hover:bg-[#991B1B] disabled:bg-[#E5A3A3]",
};

export function Button({
  variant = "primary",
  size = "md",
  loading = false,
  children,
  className = "",
  disabled,
  type = "button",
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: "sm" | "md" | "lg";
  loading?: boolean;
}) {
  const sizeClass =
    size === "sm"
      ? "min-h-[40px] px-3.5 text-xs"
      : size === "lg"
        ? "min-h-[54px] px-6 text-base"
        : "min-h-[48px] px-4 text-sm";

  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={`inline-flex items-center justify-center gap-2 rounded-[10px] border font-semibold whitespace-nowrap transition-colors transition-transform active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#166534] focus-visible:ring-offset-1 disabled:cursor-not-allowed ${sizeClass} ${BUTTON_VARIANTS[variant]} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function Input({
  label,
  error,
  hint,
  className = "",
  id,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & {
  label?: string;
  error?: string;
  hint?: string;
}) {
  const inputId = id || (label ? label.toLowerCase().replace(/[^a-z0-9]+/g, "-") : undefined);
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={inputId} className="text-xs font-semibold text-[#141A16]">
          {label}
        </label>
      )}
      <input
        id={inputId}
        className={`min-h-[44px] w-full rounded-[8px] border bg-white px-3.5 text-[#141A16] placeholder:text-[#6E7C74] transition-colors ${
          error ? "border-[#B91C1C]" : "border-[#CBD2C9] hover:border-[#9CA8A0]"
        } ${className}`}
        {...rest}
      />
      {error && (
        <p role="alert" className="text-xs font-medium text-[#B91C1C]">
          {error}
        </p>
      )}
      {!error && hint && <p className="text-xs text-[#526058]">{hint}</p>}
    </div>
  );
}

export function Select({
  label,
  error,
  children,
  className = "",
  id,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & {
  label?: string;
  error?: string;
}) {
  const selectId = id || (label ? label.toLowerCase().replace(/[^a-z0-9]+/g, "-") : undefined);
  return (
    <div className="flex flex-col gap-1.5">
      {label && (
        <label htmlFor={selectId} className="text-xs font-semibold text-[#141A16]">
          {label}
        </label>
      )}
      <select
        id={selectId}
        className={`min-h-[44px] w-full rounded-[8px] border bg-white px-3.5 text-[#141A16] transition-colors ${
          error ? "border-[#B91C1C]" : "border-[#CBD2C9] hover:border-[#9CA8A0]"
        } ${className}`}
        {...rest}
      >
        {children}
      </select>
      {error && (
        <p role="alert" className="text-xs font-medium text-[#B91C1C]">
          {error}
        </p>
      )}
    </div>
  );
}

export function Skeleton({ className = "h-4 w-full" }: { className?: string }) {
  return <div aria-hidden="true" className={`lc-skeleton rounded-[8px] ${className}`} />;
}

export function CardSkeleton({ lines = 3 }: { lines?: number }) {
  return (
    <Card className="space-y-3">
      <Skeleton className="h-5 w-1/3" />
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} className={`h-4 ${i === lines - 1 ? "w-2/3" : "w-full"}`} />
      ))}
    </Card>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: ReactNode;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <Card className="flex flex-col items-center justify-center py-12 px-6 text-center">
      <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-xl border border-[#E2E6E1] bg-[#F7F8F6] text-[#526058]">
        {icon}
      </div>
      <h3 className="text-base font-semibold text-[#141A16]">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-[#526058] leading-relaxed">{description}</p>
      {action && <div className="mt-5">{action}</div>}
    </Card>
  );
}

export function StatTile({
  label,
  value,
  meta,
  icon,
}: {
  label: string;
  value: string | number;
  meta?: string;
  icon?: ReactNode;
}) {
  return (
    <Card padding="p-4" className="flex flex-col justify-between gap-2">
      <div className="flex items-center justify-between text-xs font-medium text-[#526058]">
        <span>{label}</span>
        {icon && <span className="text-[#166534]">{icon}</span>}
      </div>
      <div className="text-2xl font-bold tracking-tight text-[#141A16] tabular-nums">{value}</div>
      {meta && <div className="text-xs text-[#526058]">{meta}</div>}
    </Card>
  );
}

export function ErrorBanner({
  title,
  message,
  code,
  hint,
  tone = "danger",
  onRetry,
  onDismiss,
}: {
  title: string;
  message: string;
  code?: string;
  hint?: string;
  tone?: "danger" | "warning";
  onRetry?: () => void;
  onDismiss?: () => void;
}) {
  const styles =
    tone === "warning"
      ? "border-[#FDE68A] bg-[#FEF3C7]/60 text-[#78350F]"
      : "border-[#FECACA] bg-[#FEE2E2]/60 text-[#991B1B]";
  return (
    <div role="alert" className={`rounded-[12px] border p-4 flex items-start gap-3 ${styles}`}>
      <WarningCircle size={20} weight="fill" className="mt-0.5 shrink-0" />
      <div className="flex-1 space-y-1 text-sm">
        <div className="flex flex-wrap items-center gap-2 font-bold">
          <span>{title}</span>
          {code && (
            <code className="rounded bg-white/80 px-1.5 py-0.5 text-[11px] font-mono font-semibold">
              {code}
            </code>
          )}
        </div>
        <p className="text-xs leading-relaxed opacity-95">{message}</p>
        {hint && <p className="text-xs font-medium opacity-85">{hint}</p>}
        {onRetry && (
          <div className="pt-1">
            <Button size="sm" variant="secondary" onClick={onRetry}>
              <ArrowClockwise size={14} />
              Retry
            </Button>
          </div>
        )}
      </div>
      {onDismiss && (
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss error"
          className="min-h-[28px] min-w-[28px] flex items-center justify-center rounded hover:bg-black/5"
        >
          <X size={16} />
        </button>
      )}
    </div>
  );
}
