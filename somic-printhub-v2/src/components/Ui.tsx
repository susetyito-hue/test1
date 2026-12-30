import React from 'react';
import { X, AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { METRICS_META, getMetricColor, type MetricKey } from '../lib/format';
import { MagneticButton } from './MotionControls';
import type { ToastItem } from '../types';

export function QuotaBar({ percent, height = 'h-1.5' }: { percent: number; height?: string }) {
  const pct = Math.max(0, percent);
  const scale = Math.max(pct, 100);
  const safeWidth = `${(Math.min(pct, 100) / scale) * 100}%`;
  const overWidth = pct > 100 ? `${((pct - 100) / scale) * 100}%` : '0%';
  const barColor =
    pct < 85 ? 'bg-[#0096c7] dark:bg-[#48cae4]' : pct <= 100 ? 'bg-amber-500' : 'bg-amber-500';
  return (
    <div className={`${height} w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden flex`}>
      <div className={`${barColor} h-full transition-all duration-500`} style={{ width: safeWidth }} />
      {pct > 100 && (
        <div
          className="bg-rose-600 dark:bg-rose-500 h-full border-l border-white dark:border-[#12141a]"
          style={{ width: overWidth }}
        />
      )}
    </div>
  );
}

export function KpiCard({
  title,
  value,
  unit,
  sub,
  footer,
  footerTone = 'muted',
  quotaPercent,
}: {
  title: string;
  value: React.ReactNode;
  unit?: string;
  sub: string;
  footer: string;
  footerTone?: 'muted' | 'danger' | 'success';
  quotaPercent?: number;
}) {
  const footerClass =
    footerTone === 'danger'
      ? 'text-rose-600 dark:text-rose-400 font-medium'
      : footerTone === 'success'
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-slate-500 dark:text-slate-400';

  return (
    <div className="p-5 flex flex-col justify-between gap-3.5">
      <div>
        <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
          {title}
        </div>
        <div className="mt-2 flex items-baseline gap-1.5 min-w-0">
          <span className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50 font-data truncate">
            {value}
          </span>
          {unit && (
            <span className="text-xs font-medium text-slate-500 dark:text-slate-400 shrink-0">
              {unit}
            </span>
          )}
        </div>
        <div className="mt-1 text-xs text-slate-500 dark:text-slate-400">{sub}</div>
      </div>

      <div className="space-y-2">
        {quotaPercent !== undefined && <QuotaBar percent={quotaPercent} />}
        <div className={`text-xs leading-relaxed ${footerClass}`}>{footer}</div>
      </div>
    </div>
  );
}

export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div className={`animate-pulse rounded bg-slate-200/70 dark:bg-slate-800/70 ${className}`} />
  );
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string }>;
  value: T;
  onChange: (val: T) => void;
}) {
  return (
    <div className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800/90 border border-slate-200/70 dark:border-slate-700/70 max-w-full overflow-x-auto">
      {options.map((opt) => {
        const active = opt.value === value;
        return (
          <button
            key={opt.value}
            type="button"
            onClick={() => onChange(opt.value)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              active
                ? 'bg-white dark:bg-[#12141a] text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            {opt.label}
          </button>
        );
      })}
    </div>
  );
}

export function MetricFilterButtons({
  selected,
  onToggle,
  darkMode = false,
}: {
  selected: MetricKey[];
  onToggle: (key: MetricKey) => void;
  darkMode?: boolean;
}) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {METRICS_META.map((m) => {
        const active = selected.includes(m.key);
        const color = getMetricColor(m.key, darkMode);
        return (
          <button
            key={m.key}
            type="button"
            onClick={() => onToggle(m.key)}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              active
                ? 'bg-slate-900 dark:bg-slate-100 border-slate-900 dark:border-slate-100 text-white dark:text-slate-900'
                : 'bg-white dark:bg-[#12141a] border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:border-slate-300 dark:hover:border-slate-700 hover:text-slate-900 dark:hover:text-slate-100'
            }`}
          >
            <span
              className="w-2 h-2 rounded-[2px] shrink-0"
              style={{ backgroundColor: active ? color : '#94a3b8' }}
            />
            {m.label}
          </button>
        );
      })}
    </div>
  );
}

export function Modal({
  open,
  title,
  description,
  onClose,
  maxWidth = 'max-w-lg',
  children,
}: {
  open: boolean;
  title: string;
  description?: string;
  onClose: () => void;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-[2px]">
      <div
        className={`w-full ${maxWidth} bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg shadow-2xl overflow-hidden max-h-[90vh] flex flex-col`}
      >
        <div className="flex items-start justify-between gap-4 px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">{title}</h3>
            {description && (
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                {description}
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function Drawer({
  open,
  title,
  subtitle,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      <div
        className="absolute inset-0 bg-slate-950/45 backdrop-blur-[1px]"
        onClick={onClose}
      />
      <div className="relative w-full max-w-xl bg-white dark:bg-[#12141a] border-l border-slate-200 dark:border-slate-800 h-full shadow-2xl flex flex-col animate-drawer">
        <div className="px-6 py-4.5 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50 truncate">{title}</h3>
            {subtitle && (
              <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{subtitle}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel"
            className="p-1.5 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-6">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmModal({
  open,
  title,
  message,
  confirmLabel = 'Hapus',
  danger = true,
  loading = false,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  return (
    <Modal open={open} title={title} onClose={onClose} maxWidth="max-w-md">
      <div className="flex items-start gap-3">
        <AlertTriangle
          className={`w-4 h-4 shrink-0 mt-0.5 ${
            danger ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'
          }`}
        />
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{message}</p>
      </div>
      <div className="mt-6 flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          disabled={loading}
          className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
        >
          Batal
        </button>
        <MagneticButton
          type="button"
          onClick={onConfirm}
          disabled={loading}
          strength={0.14}
          maxOffset={4}
          className={`px-3.5 py-2 text-xs font-medium rounded-lg text-white cursor-pointer disabled:opacity-50 ${
            danger
              ? 'bg-rose-600 hover:bg-rose-700'
              : 'bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#0077b6]'
          }`}
        >
          {loading ? 'Memproses...' : confirmLabel}
        </MagneticButton>
      </div>
    </Modal>
  );
}

export function EmptyState({
  title,
  description,
  actions,
}: {
  title: string;
  description: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg px-6 py-16 text-center">
      <h3 className="text-base font-semibold text-slate-900 dark:text-slate-50">{title}</h3>
      <p className="mt-2 text-sm text-slate-500 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
        {description}
      </p>
      {actions && (
        <div className="mt-6 flex flex-wrap items-center justify-center gap-2.5">{actions}</div>
      )}
    </div>
  );
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: number) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div className="fixed bottom-5 right-5 z-[60] flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0">
      {toasts.map((t) => {
        const Icon =
          t.type === 'error' ? AlertTriangle : t.type === 'success' ? CheckCircle2 : Info;
        const tone =
          t.type === 'error'
            ? 'bg-rose-600 text-white'
            : t.type === 'success'
            ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
            : 'bg-[#0077b6] dark:bg-[#0096c7] text-white';
        return (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-2.5 rounded-lg px-4 py-3 text-xs font-medium shadow-lg ${tone}`}
          >
            <Icon className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="flex-1 leading-relaxed">{t.message}</span>
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="Tutup notifikasi"
              className="opacity-70 hover:opacity-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
