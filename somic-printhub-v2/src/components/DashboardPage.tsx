import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Cell,
  PieChart,
  Pie,
  AreaChart,
  Area,
} from 'recharts';
import {
  Download,
  Printer as PrinterIcon,
  AlertTriangle,
  ArrowUpRight,
  ChevronRight,
  FileSpreadsheet,
} from 'lucide-react';
import { apiDownload, apiRequest } from '../lib/api';
import {
  CMYK_PALETTE,
  exportContainerSvgToPng,
  fmtAngka,
  fmtPersen,
  fmtRp,
  getMetricColor,
  getPrinterColor,
  namaBulan,
  type MetricKey,
} from '../lib/format';
import { EmptyState, KpiCard, MetricFilterButtons, Segmented, Skeleton } from './Ui';
import { MagneticButton, NumberTicker } from './MotionControls';
import { Overview } from './Overview';
import type {
  DashboardResponse,
  DepartmentSummaryResponse,
  MetaResponse,
} from '../types';

interface DashboardPageProps {
  meta: MetaResponse;
  tahun: number | null;
  bulan: number | null;
  darkMode: boolean;
  isAdmin: boolean;
  refreshKey: number;
  onSelectPeriod: (tahun: number, bulan: number) => void;
  onSelectUser: (userId: string) => void;
  onGoImport: () => void;
  onGoBilling: () => void;
  onSeedDemo: () => void;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}

type ChartMode = 'trend' | 'printer' | 'jenis' | 'dept';

const ALL_METRICS: MetricKey[] = ['bw_copy', 'color_copy', 'bw_print', 'color_print'];

export function DashboardPage({
  meta,
  tahun,
  bulan,
  darkMode,
  isAdmin,
  refreshKey,
  onSelectPeriod,
  onSelectUser,
  onGoImport,
  onGoBilling,
  onSeedDemo,
  toast,
}: DashboardPageProps) {
  const [deptFilter, setDeptFilter] = useState('ALL');
  const [printerFilter, setPrinterFilter] = useState('ALL');
  const [activeMetrics, setActiveMetrics] = useState<MetricKey[]>(ALL_METRICS);
  const [chartMode, setChartMode] = useState<ChartMode>('trend');
  const [limit, setLimit] = useState<10 | 20>(10);

  const [data, setData] = useState<DashboardResponse | null>(null);
  const [deptSummary, setDeptSummary] = useState<DepartmentSummaryResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);

  const chartRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!tahun || !bulan) {
      setData(null);
      setDeptSummary(null);
      return;
    }
    let cancelled = false;
    setLoading(true);

    const qs = new URLSearchParams({
      tahun: String(tahun),
      bulan: String(bulan),
      dept: deptFilter,
      printer: printerFilter,
      limit: String(limit),
      metrics: activeMetrics.join(','),
    });

    Promise.all([
      apiRequest<DashboardResponse>(`/api/dashboard?${qs.toString()}`),
      apiRequest<DepartmentSummaryResponse>(
        `/api/departments/summary?tahun=${tahun}&bulan=${bulan}`
      ),
    ])
      .then(([dash, dep]) => {
        if (!cancelled) {
          setData(dash);
          setDeptSummary(dep);
        }
      })
      .catch((err) => {
        if (!cancelled) {
          toast(err instanceof Error ? err.message : 'Gagal memuat ringkasan.', 'error');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [tahun, bulan, deptFilter, printerFilter, limit, activeMetrics, refreshKey, toast]);

  function toggleMetric(key: MetricKey) {
    setActiveMetrics((prev) => {
      if (prev.includes(key)) {
        if (prev.length === 1) return prev;
        return prev.filter((k) => k !== key);
      }
      return [...prev, key];
    });
  }

  async function handleExportExecutive() {
    if (!tahun || !bulan) return;
    setExporting(true);
    try {
      await apiDownload(
        `/api/export/summary?tahun=${tahun}&bulan=${bulan}`,
        `Laporan_Eksekutif_Somic PrintHub_${namaBulan(bulan)}_${tahun}.xlsx`
      );
      toast('Laporan eksekutif Excel berhasil diunduh.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengunduh laporan.', 'error');
    } finally {
      setExporting(false);
    }
  }

  function handleSaveChartPng() {
    const title = `Somic PrintHub — ${namaBulan(bulan)} ${tahun}`;
    const ok = exportContainerSvgToPng(
      chartRef.current,
      `Somic PrintHub_${chartMode}_${tahun}_${bulan}`,
      darkMode,
      title
    );
    if (ok) toast('Grafik berhasil disimpan sebagai PNG.', 'success');
    else toast('Grafik belum siap untuk disimpan.', 'info');
  }

  const gridStroke = darkMode ? '#1e293b' : '#e2e8f0';
  const axisTick = darkMode ? '#94a3b8' : '#64748b';
  const tooltipStyle = useMemo(
    () => ({
      backgroundColor: darkMode ? '#12141a' : '#ffffff',
      border: `1px solid ${darkMode ? '#1e293b' : '#e2e8f0'}`,
      borderRadius: 8,
      fontSize: 12,
      color: darkMode ? '#f1f5f9' : '#0f172a',
      boxShadow: '0 8px 24px -4px rgba(15, 23, 42, 0.12)',
    }),
    [darkMode]
  );

  if (!tahun || !bulan) {
    return (
      <EmptyState
        title="Belum ada data pemakaian"
        description="Impor berkas log printer dan daftar departemen melalui menu Impor Data untuk menampilkan ringkasan eksekutif."
        actions={
          isAdmin ? (
            <>
              <MagneticButton
                type="button"
                onClick={onGoImport}
                strength={0.14}
                maxOffset={4}
                className="px-4 py-2 rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] text-white text-xs font-medium cursor-pointer"
              >
                Impor Data Excel
              </MagneticButton>
              <button
                type="button"
                onClick={onSeedDemo}
                className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Muat Data Simulasi
              </button>
            </>
          ) : undefined
        }
      />
    );
  }

  if (loading && !data) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-12 w-72" />
        <div className="grid grid-cols-1 md:grid-cols-4 border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#12141a] divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="p-5 space-y-3">
              <Skeleton className="h-3 w-24" />
              <Skeleton className="h-7 w-36" />
              <Skeleton className="h-3 w-40" />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <Skeleton className="lg:col-span-7 h-96 rounded-lg" />
          <Skeleton className="lg:col-span-5 h-96 rounded-lg" />
        </div>
      </div>
    );
  }

  if (!data || data.empty) {
    return (
      <EmptyState
        title={`Tidak ada log pada ${namaBulan(bulan)} ${tahun}`}
        description="Pilih periode lain pada pemilih bulan di bagian atas, atau impor log untuk periode ini."
      />
    );
  }

  const { biaya, insights, prevDelta } = data;
  const periodLabel = `${namaBulan(bulan)} ${tahun}`;
  const deltaText =
    prevDelta && prevDelta.persenKlik !== null
      ? `${prevDelta.persenKlik >= 0 ? 'Naik' : 'Turun'} ${fmtPersen(Math.abs(prevDelta.persenKlik))} dibanding ${prevDelta.label}`
      : 'Periode awal yang tercatat';

  const departmentOptions = ['ALL', ...meta.departments.map((d) => d.nama)];
  if (meta.hasUnknownDept) departmentOptions.push('Tidak Diketahui');

  return (
    <div className="space-y-6">
      <Overview
        data={data}
        period={periodLabel}
        delta={deltaText}
        exporting={exporting}
        onExport={handleExportExecutive}
        onSelectUser={onSelectUser}
      />

      {/* Anomaly Alert Strip */}
      {meta.anomalyCount > 0 && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-4 py-3 rounded-lg bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-900/60 print:hidden">
          <div className="flex items-center gap-2.5 text-xs text-rose-800 dark:text-rose-200">
            <AlertTriangle className="w-4 h-4 shrink-0 text-rose-600 dark:text-rose-400" />
            <span>
              Ditemukan <strong className="font-semibold">{meta.anomalyCount} periode tagihan</strong>{' '}
              dengan perbedaan angka meter lalu atau total dokumen.
            </span>
          </div>
          <button
            type="button"
            onClick={onGoBilling}
            className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 dark:text-rose-300 hover:underline cursor-pointer shrink-0"
          >
            Tinjau tagihan
            <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Filter Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 print:hidden">
        <MetricFilterButtons
          selected={activeMetrics}
          onToggle={toggleMetric}
          darkMode={darkMode}
        />

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={deptFilter}
            onChange={(e) => setDeptFilter(e.target.value)}
            aria-label="Filter departemen"
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            {departmentOptions.map((d) => (
              <option key={d} value={d}>
                {d === 'ALL' ? 'Semua Departemen' : d}
              </option>
            ))}
          </select>

          <select
            value={printerFilter}
            onChange={(e) => setPrinterFilter(e.target.value)}
            aria-label="Filter unit printer"
            className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <option value="ALL">Semua Unit Printer</option>
            {meta.printers.map((p) => (
              <option key={p.kode} value={p.kode}>
                Printer {p.kode} — {p.model}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Analytics Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Visual Chart Panel */}
        <div className="lg:col-span-7 bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <Segmented<ChartMode>
              value={chartMode}
              onChange={setChartMode}
              options={[
                { value: 'trend', label: 'Tren' },
                { value: 'printer', label: 'Per Unit' },
                { value: 'jenis', label: 'Jenis Cetak' },
                { value: 'dept', label: 'Departemen' },
              ]}
            />
            <button
              type="button"
              onClick={handleSaveChartPng}
              title="Simpan grafik PNG"
              className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer print:hidden"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">PNG</span>
            </button>
          </div>

          <div ref={chartRef} className="p-5">
            {chartMode === 'trend' && (
              <div className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart
                    data={data.monthlyTrend || []}
                    margin={{ top: 10, right: 12, left: 0, bottom: 0 }}
                    onClick={(state) => {
                      const idx =
                        typeof state?.activeTooltipIndex === 'number'
                          ? state.activeTooltipIndex
                          : Number(state?.activeTooltipIndex);
                      const row = Number.isFinite(idx) ? data.monthlyTrend?.[idx] : undefined;
                      if (row && row.tahun && row.bulan) {
                        onSelectPeriod(row.tahun, row.bulan);
                      }
                    }}
                  >
                    <defs>
                      <linearGradient id="fpBwArea" x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="5%"
                          stopColor={darkMode ? CMYK_PALETTE.cyanDark : CMYK_PALETTE.cyan}
                          stopOpacity={0.25}
                        />
                        <stop
                          offset="95%"
                          stopColor={darkMode ? CMYK_PALETTE.cyanDark : CMYK_PALETTE.cyan}
                          stopOpacity={0.02}
                        />
                      </linearGradient>
                      <linearGradient id="fpColorArea" x1="0" y1="0" x2="0" y2="1">
                        <stop
                          offset="5%"
                          stopColor={darkMode ? CMYK_PALETTE.magentaDark : CMYK_PALETTE.magenta}
                          stopOpacity={0.24}
                        />
                        <stop
                          offset="95%"
                          stopColor={darkMode ? CMYK_PALETTE.magentaDark : CMYK_PALETTE.magenta}
                          stopOpacity={0.02}
                        />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: axisTick }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: axisTick }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v))}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(val: unknown, name: unknown) => [
                        `${fmtAngka(Number(val))} klik`,
                        name === 'bw' ? 'Hitam Putih' : 'Warna',
                      ]}
                    />
                    <Area
                      type="monotone"
                      dataKey="bw"
                      name="bw"
                      stackId="1"
                      stroke={darkMode ? CMYK_PALETTE.cyanDark : CMYK_PALETTE.cyan}
                      strokeWidth={2}
                      fill="url(#fpBwArea)"
                    />
                    <Area
                      type="monotone"
                      dataKey="color"
                      name="color"
                      stackId="1"
                      stroke={darkMode ? CMYK_PALETTE.magentaDark : CMYK_PALETTE.magenta}
                      strokeWidth={2}
                      fill="url(#fpColorArea)"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            )}

            {chartMode === 'printer' && (
              <div className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={data.perPrinter} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} />
                    <XAxis
                      dataKey="label"
                      tick={{ fontSize: 11, fill: axisTick }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 11, fill: axisTick }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v) => (v >= 1000 ? `${(v / 1000).toFixed(0)}k` : String(v))}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(val: unknown) => [`${fmtAngka(Number(val))} klik`, 'Total']}
                    />
                    <Bar dataKey="total" radius={[6, 6, 0, 0]} maxBarSize={56}>
                      {data.perPrinter.map((p, idx) => (
                        <Cell
                          key={p.kode}
                          fill={getPrinterColor(p.kode, idx, darkMode)}
                        />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            {chartMode === 'jenis' && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-6 items-center h-auto sm:h-[300px]">
                <div className="h-[240px]">
                  <ResponsiveContainer width="100%" height="100%">
                    <PieChart>
                      <Pie
                        data={data.perJenis}
                        dataKey="jumlah"
                        nameKey="label"
                        innerRadius={62}
                        outerRadius={92}
                        paddingAngle={2}
                      >
                        {data.perJenis.map((j) => (
                          <Cell key={j.key} fill={getMetricColor(j.key, darkMode)} />
                        ))}
                      </Pie>
                      <Tooltip
                        contentStyle={tooltipStyle}
                        formatter={(val: unknown) => [`${fmtAngka(Number(val))} klik`, 'Jumlah']}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                </div>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {data.perJenis.map((j) => (
                    <div key={j.key} className="py-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                          style={{ backgroundColor: getMetricColor(j.key, darkMode) }}
                        />
                        <span className="font-medium text-slate-700 dark:text-slate-200 truncate">
                          {j.label}
                        </span>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-semibold text-slate-900 dark:text-slate-50 font-data">
                          {fmtAngka(j.jumlah)}
                        </div>
                        <div className="text-[11px] text-slate-500 font-data">{fmtRp(j.rp)}</div>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {chartMode === 'dept' && (
              <div className="h-[300px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={(data.perDepartment || []).slice(0, 8)}
                    layout="vertical"
                    margin={{ top: 4, right: 16, left: 10, bottom: 0 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} horizontal={false} />
                    <XAxis
                      type="number"
                      tick={{ fontSize: 11, fill: axisTick }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      type="category"
                      dataKey="department"
                      width={110}
                      tick={{ fontSize: 11, fill: axisTick }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      formatter={(val: unknown, name: unknown) => [
                        `${fmtAngka(Number(val))} klik`,
                        name === 'bw' ? 'B&W' : 'Color',
                      ]}
                    />
                    <Bar
                      dataKey="bw"
                      stackId="d"
                      fill={darkMode ? CMYK_PALETTE.blackDark : CMYK_PALETTE.black}
                      barSize={18}
                    />
                    <Bar
                      dataKey="color"
                      stackId="d"
                      fill={darkMode ? CMYK_PALETTE.magentaDark : CMYK_PALETTE.magenta}
                      radius={[0, 4, 4, 0]}
                      barSize={18}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>

        {/* Top Users Hairline Table */}
        <div className="lg:col-span-5 bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                Pengguna Tertinggi
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Total terfilter {fmtAngka(data.grandTotalFiltered)} klik
              </p>
            </div>
            <Segmented<'10' | '20'>
              value={String(limit) as '10' | '20'}
              onChange={(v) => setLimit(Number(v) as 10 | 20)}
              options={[
                { value: '10', label: '10' },
                { value: '20', label: '20' },
              ]}
            />
          </div>

          {data.topUsers.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-500">
              Tidak ada data pengguna untuk filter saat ini.
            </div>
          ) : (
            <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80 max-h-[348px] overflow-y-auto">
              {data.topUsers.map((u) => (
                <button
                  key={u.user_id}
                  type="button"
                  onClick={() => onSelectUser(u.user_id)}
                  className="w-full px-5 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer group"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-5 text-[11px] font-semibold text-slate-400 font-data shrink-0">
                      {String(u.rank).padStart(2, '0')}
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {u.nama}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {u.department} · ID {u.user_id}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <div className="text-right">
                      <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 font-data">
                        {fmtAngka(u.total)}
                      </div>
                      <div className="text-[11px] text-slate-500 font-data">
                        {fmtPersen(u.porsi)}
                      </div>
                    </div>
                    <ChevronRight className="w-3.5 h-3.5 text-slate-300 dark:text-slate-600 group-hover:text-slate-600 dark:group-hover:text-slate-300 transition-colors" />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Department Cost Allocation Ledger */}
      {deptSummary && deptSummary.rows.length > 0 && (
        <section className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                Alokasi Pemakaian per Departemen
              </h3>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Estimasi bruto berdasarkan tarif dasar sebelum potongan kuota kontrak
              </p>
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-data">
              Total bruto: <strong className="text-slate-900 dark:text-slate-100">{fmtRp(deptSummary.totalNilai)}</strong>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-[0.04em] text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-900/40">
                  <th className="py-2.5 px-5 text-left font-medium">Departemen</th>
                  <th className="py-2.5 px-3 text-right font-medium">Aktif</th>
                  <th className="py-2.5 px-3 text-right font-medium">B&W</th>
                  <th className="py-2.5 px-3 text-right font-medium">Color</th>
                  <th className="py-2.5 px-3 text-right font-medium">Total Klik</th>
                  <th className="py-2.5 px-3 text-right font-medium">Porsi</th>
                  <th className="py-2.5 px-3 text-center font-medium">Unit Utama</th>
                  <th className="py-2.5 px-5 text-right font-medium">Nilai Bruto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                {deptSummary.rows.map((r) => (
                  <tr
                    key={r.department}
                    className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <td className="py-3 px-5 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {r.department}
                    </td>
                    <td className="py-3 px-3 text-right text-slate-600 dark:text-slate-400 font-data">
                      {fmtAngka(r.activeUsers)}
                    </td>
                    <td className="py-3 px-3 text-right text-slate-600 dark:text-slate-400 font-data">
                      {fmtAngka(r.bwCopy + r.bwPrint)}
                    </td>
                    <td className="py-3 px-3 text-right text-slate-600 dark:text-slate-400 font-data">
                      {fmtAngka(r.colorCopy + r.colorPrint)}
                    </td>
                    <td className="py-3 px-3 text-right font-semibold text-slate-900 dark:text-slate-100 font-data">
                      {fmtAngka(r.total)}
                    </td>
                    <td className="py-3 px-3 text-right text-slate-500 dark:text-slate-400 font-data">
                      {fmtPersen(r.porsi)}
                    </td>
                    <td className="py-3 px-3 text-center text-slate-600 dark:text-slate-400 font-data">
                      {r.topPrinter}
                    </td>
                    <td className="py-3 px-5 text-right font-medium text-slate-900 dark:text-slate-100 font-data whitespace-nowrap">
                      {fmtRp(r.estNilai)}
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
