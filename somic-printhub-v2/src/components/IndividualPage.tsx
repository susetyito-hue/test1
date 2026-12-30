import React, { useEffect, useRef, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Cell,
  LabelList,
} from 'recharts';
import { Download, ArrowLeft } from 'lucide-react';
import { apiRequest } from '../lib/api';
import {
  CMYK_PALETTE,
  exportContainerSvgToPng,
  fmtAngka,
  fmtRp,
  getMetricColor,
  getPrinterColor,
  initialsFromName,
  namaBulan,
  type MetricKey,
} from '../lib/format';
import { MetricFilterButtons, Segmented, Skeleton } from './Ui';
import { NumberTicker } from './MotionControls';
import type { MetaResponse, UserAnalysisResponse, UserListRow } from '../types';

export function IndividualPage({
  meta,
  tahun,
  bulan,
  selectedUserId,
  darkMode,
  refreshKey,
  onSelectUser,
  onBack,
  toast,
}: {
  meta: MetaResponse;
  tahun: number | null;
  bulan: number | null;
  selectedUserId: string | null;
  darkMode: boolean;
  refreshKey: number;
  onSelectUser: (id: string) => void;
  onBack: () => void;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) {
  const [users, setUsers] = useState<UserListRow[]>([]);
  const [viewMode, setViewMode] = useState<'printer' | 'detail' | 'trend'>('trend');
  const [printerFilter, setPrinterFilter] = useState('ALL');
  const [metrics, setMetrics] = useState<MetricKey[]>([
    'bw_copy',
    'color_copy',
    'bw_print',
    'color_print',
  ]);
  const [analysis, setAnalysis] = useState<UserAnalysisResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const chartRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ rows: UserListRow[] }>('/api/users?sort=nama&dir=asc')
      .then((res) => {
        if (!cancelled) setUsers(res.rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  useEffect(() => {
    let cancelled = false;
    if (!selectedUserId) {
      setAnalysis(null);
      return;
    }
    setLoading(true);
    const qs = new URLSearchParams({
      tahun: String(tahun || 0),
      bulan: String(bulan || 0),
      printer: printerFilter,
      metrics: metrics.join(','),
    });
    apiRequest<UserAnalysisResponse>(
      `/api/users/${encodeURIComponent(selectedUserId)}/analysis?${qs.toString()}`
    )
      .then((res) => {
        if (!cancelled) setAnalysis(res);
      })
      .catch((err) => {
        if (!cancelled) {
          setAnalysis(null);
          toast(err instanceof Error ? err.message : 'Gagal memuat profil pemakaian.', 'error');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedUserId, tahun, bulan, printerFilter, metrics, refreshKey, toast]);

  function toggleMetric(key: MetricKey) {
    setMetrics((prev) =>
      prev.includes(key) ? (prev.length > 1 ? prev.filter((k) => k !== key) : prev) : [...prev, key]
    );
  }

  function handleExport() {
    if (!analysis) return;
    const ok = exportContainerSvgToPng(
      chartRef.current,
      `Profil_${analysis.user.user_id}_${namaBulan(bulan)}_${tahun}`,
      darkMode,
      `${analysis.user.nama} · ID ${analysis.user.user_id} · ${analysis.user.department}`
    );
    if (ok) toast('Grafik berhasil disimpan sebagai PNG.', 'success');
    else toast('Grafik belum tersedia.', 'info');
  }

  const axisColor = darkMode ? '#94a3b8' : '#64748b';
  const gridColor = darkMode ? '#1e293b' : '#e2e8f0';

  const chartData =
    viewMode === 'printer'
      ? (analysis?.perPrinter || []).map((p, idx) => ({
          name: p.label,
          value: p.total,
          sub: '',
          fill: getPrinterColor(p.kode, idx, darkMode),
          opacity: 1,
        }))
      : viewMode === 'detail'
      ? (analysis?.perJenis || []).map((j) => ({
          name: j.label,
          value: j.jumlah,
          sub: fmtRp(j.rp),
          fill: getMetricColor(j.key, darkMode),
          opacity: 1,
        }))
      : (analysis?.tren || []).map((t) => ({
          name: t.label,
          value: t.total,
          sub: `${namaBulan(t.bulan)} ${t.tahun}`,
          fill: darkMode ? CMYK_PALETTE.cyanDark : CMYK_PALETTE.cyan,
          opacity: t.isSelected ? 1 : 0.28,
        }));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          Daftar Karyawan
        </button>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={selectedUserId || ''}
            onChange={(e) => onSelectUser(e.target.value)}
            className="min-w-[220px] px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-800 dark:text-slate-100 cursor-pointer"
          >
            <option value="">Pilih karyawan</option>
            {users.map((u) => (
              <option key={u.user_id} value={u.user_id}>
                {u.nama} · {u.department}
              </option>
            ))}
          </select>
          <button
            type="button"
            disabled={!analysis}
            onClick={handleExport}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
          >
            <Download className="w-3.5 h-3.5" />
            Simpan PNG
          </button>
        </div>
      </div>

      {/* Unified Profile Strip */}
      <section className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg p-6 flex flex-col md:flex-row md:items-center md:justify-between gap-6">
        <div className="flex items-center gap-4">
          <div className="w-12 h-12 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-base font-bold flex items-center justify-center shrink-0">
            {analysis ? initialsFromName(analysis.user.nama) : '?'}
          </div>
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-white">
              {analysis ? analysis.user.nama : 'Pilih Karyawan'}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
              {analysis
                ? `ID ${analysis.user.user_id} · ${analysis.user.department}`
                : 'Gunakan pilihan karyawan di kanan atas'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-8 sm:gap-10">
          <div>
            <div className="text-[11px] uppercase tracking-[0.05em] text-slate-500">
              Total ({namaBulan(bulan)} {tahun})
            </div>
            <div className="mt-1 text-2xl font-bold font-data text-slate-900 dark:text-white">
              {analysis ? <NumberTicker value={analysis.totalKlik} format="number" /> : '-'}
            </div>
          </div>
          <div>
            <div className="text-[11px] uppercase tracking-[0.05em] text-slate-500">
              Nilai Bruto
            </div>
            <div className="mt-1 text-2xl font-bold font-data text-slate-900 dark:text-white">
              {analysis ? <NumberTicker value={analysis.estimasiBiaya} format="currency" /> : '-'}
            </div>
          </div>
        </div>
      </section>

      {/* Chart Section */}
      <section className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <Segmented
            value={viewMode}
            onChange={setViewMode}
            options={[
              { value: 'trend', label: 'Tren Bulanan' },
              { value: 'printer', label: 'Per Unit' },
              { value: 'detail', label: 'Copy / Print' },
            ]}
          />
          {viewMode === 'detail' ? (
            <select
              value={printerFilter}
              onChange={(e) => setPrinterFilter(e.target.value)}
              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a]"
            >
              <option value="ALL">Semua Unit</option>
              {meta.printers.map((p) => (
                <option key={p.kode} value={p.kode}>
                  Printer {p.kode}
                </option>
              ))}
            </select>
          ) : (
            <MetricFilterButtons selected={metrics} onToggle={toggleMetric} darkMode={darkMode} />
          )}
        </div>

        <div ref={chartRef} className="p-6 min-h-[340px]">
          {loading ? (
            <Skeleton className="h-[320px] w-full rounded-lg" />
          ) : !analysis ? (
            <div className="h-[320px] flex items-center justify-center text-xs text-slate-500">
              Pilih karyawan untuk menampilkan grafik pemakaian.
            </div>
          ) : (
            <ResponsiveContainer width="100%" height={330}>
              <BarChart data={chartData} margin={{ top: 26, right: 16, left: 4, bottom: 8 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
                <XAxis
                  dataKey="name"
                  tick={{ fill: axisColor, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                />
                <YAxis
                  tick={{ fill: axisColor, fontSize: 11 }}
                  axisLine={false}
                  tickLine={false}
                  tickFormatter={(v) => fmtAngka(v)}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: darkMode ? '#12141a' : '#ffffff',
                    borderColor: darkMode ? '#1e293b' : '#e2e8f0',
                    borderRadius: 8,
                    fontSize: 12,
                  }}
                  formatter={(val, _name, item) => [
                    `${fmtAngka(Number(val))} klik${item?.payload?.sub ? ` (${item.payload.sub})` : ''}`,
                    'Pemakaian',
                  ]}
                />
                <Bar dataKey="value" radius={[6, 6, 0, 0]} maxBarSize={64}>
                  {chartData.map((entry, idx) => (
                    <Cell key={idx} fill={entry.fill} fillOpacity={entry.opacity} />
                  ))}
                  <LabelList
                    dataKey="value"
                    position="top"
                    formatter={(v) => fmtAngka(Number(v))}
                    style={{ fill: darkMode ? '#e2e8f0' : '#0f172a', fontSize: 11, fontWeight: 600 }}
                  />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </section>

      {/* Per-unit breakdown table for selected period */}
      {analysis && analysis.rawLogsCurrentMonth.length > 0 && (
        <section className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-50">
              Rincian Log · {namaBulan(bulan)} {tahun}
            </h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-[11px] uppercase tracking-[0.04em] text-slate-500">
                <tr>
                  <th className="py-2.5 px-5 text-left font-medium">Unit Printer</th>
                  <th className="py-2.5 px-3 text-right font-medium">B&amp;W Copy</th>
                  <th className="py-2.5 px-3 text-right font-medium">B&amp;W Print</th>
                  <th className="py-2.5 px-3 text-right font-medium">Color Copy</th>
                  <th className="py-2.5 px-3 text-right font-medium">Color Print</th>
                  <th className="py-2.5 px-5 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 font-data">
                {analysis.rawLogsCurrentMonth.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3 px-5 font-sans font-medium text-slate-900 dark:text-slate-100">
                      Printer {log.printer_kode}
                    </td>
                    <td className="py-3 px-3 text-right text-slate-600 dark:text-slate-400">
                      {fmtAngka(log.bw_copy)}
                    </td>
                    <td className="py-3 px-3 text-right text-slate-600 dark:text-slate-400">
                      {fmtAngka(log.bw_print)}
                    </td>
                    <td className="py-3 px-3 text-right text-slate-600 dark:text-slate-400">
                      {fmtAngka(log.color_copy)}
                    </td>
                    <td className="py-3 px-3 text-right text-slate-600 dark:text-slate-400">
                      {fmtAngka(log.color_print)}
                    </td>
                    <td className="py-3 px-5 text-right font-semibold text-slate-900 dark:text-slate-100">
                      {fmtAngka(log.bw_copy + log.bw_print + log.color_copy + log.color_print)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
