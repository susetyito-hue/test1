import React, { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from 'recharts';
import {
  Download,
  Plus,
  Pencil,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  Upload,
  ChevronLeft,
  ChevronRight,
  ReceiptText,
} from 'lucide-react';
import { apiDownload, apiRequest } from '../lib/api';
import {
  BULAN_LIST,
  fmtAngka,
  fmtJuta,
  fmtPersen,
  fmtRp,
  getPrinterColor,
  getStackColors,
  namaBulan,
} from '../lib/format';
import { ConfirmModal, EmptyState, Modal, QuotaBar, Segmented } from './Ui';
import { MagneticButton, NumberTicker } from './MotionControls';
import type { BillingMonthItem, MetaResponse } from '../types';

interface ReadingDraft {
  printer_kode: string;
  bw_copy_lalu: string;
  bw_copy_kini: string;
  print_lalu: string;
  print_kini: string;
  a4_lalu: string;
  a4_kini: string;
  a3_lalu: string;
  a3_kini: string;
}

const toStr = (n: number | null | undefined) => (n === null || n === undefined ? '' : String(n));
const toNumOrNull = (s: string) => {
  const t = s.trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
};

const INPUT_CLASS =
  'w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0b0d11] text-slate-900 dark:text-slate-100 focus:border-[#0096c7] focus:outline-none transition-colors disabled:opacity-50';

export function BillingPage({
  meta,
  darkMode,
  isAdmin,
  refreshKey,
  onGoImport,
  onDataChanged,
  toast,
}: {
  meta: MetaResponse;
  darkMode: boolean;
  isAdmin: boolean;
  refreshKey: number;
  onGoImport: () => void;
  onDataChanged: () => void;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) {
  const [items, setItems] = useState<BillingMonthItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [filterTahun, setFilterTahun] = useState<string>('ALL');
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [mode, setMode] = useState<'sesuai' | 'koreksi'>('sesuai');
  const [chartMode, setChartMode] = useState<'tagihan' | 'bw' | 'color'>('tagihan');
  const [machineView, setMachineView] = useState<'ringkas' | 'detail'>('ringkas');

  // CRUD Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingMonth, setEditingMonth] = useState<BillingMonthItem | null>(null);
  const [formTahun, setFormTahun] = useState(new Date().getFullYear());
  const [formBulan, setFormBulan] = useState(new Date().getMonth() + 1);
  const [formParams, setFormParams] = useState({
    rental: meta.settings.rental,
    include_bw: meta.settings.kuota_bw,
    tarif_bw: meta.settings.tarif_bw,
    include_color: meta.settings.kuota_color,
    tarif_color: meta.settings.tarif_color,
    ppn_persen: meta.settings.ppn,
    excel_gran_total: '',
    catatan: '',
  });
  const [readingsDraft, setReadingsDraft] = useState<ReadingDraft[]>([]);
  const [saving, setSaving] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<BillingMonthItem | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        const res = await apiRequest<{ items: BillingMonthItem[] }>('/api/billing');
        if (!cancelled) {
          setItems(res.items);
          const terisi = res.items.filter((i) => i.terisi);
          if (terisi.length > 0 && (!selectedKey || !terisi.some((i) => i.periode_key === selectedKey))) {
            setSelectedKey(terisi[terisi.length - 1].periode_key);
          }
        }
      } catch (err) {
        if (!cancelled) toast(err instanceof Error ? err.message : 'Gagal memuat data tagihan meter.', 'error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const years = Array.from(new Set(items.map((i) => i.tahun))).sort((a, b) => a - b);
  const visibleItems =
    filterTahun === 'ALL' ? items : items.filter((i) => String(i.tahun) === filterTahun);
  const terisiItems = visibleItems.filter((i) => i.terisi);
  const selectedIdx = terisiItems.findIndex((i) => i.periode_key === selectedKey);
  const selected =
    selectedIdx >= 0 ? terisiItems[selectedIdx] : terisiItems[terisiItems.length - 1] || null;
  const activeIdx = selected ? terisiItems.findIndex((i) => i.periode_key === selected.periode_key) : -1;

  const hasAnyAnomaly = items.some((i) => i.koreksi !== null);

  function openCreateModal() {
    setEditingMonth(null);
    setFormTahun(new Date().getFullYear());
    setFormBulan(new Date().getMonth() + 1);
    setFormParams({
      rental: meta.settings.rental,
      include_bw: meta.settings.kuota_bw,
      tarif_bw: meta.settings.tarif_bw,
      include_color: meta.settings.kuota_color,
      tarif_color: meta.settings.tarif_color,
      ppn_persen: meta.settings.ppn,
      excel_gran_total: '',
      catatan: '',
    });
    const latest = items.filter((i) => i.terisi).slice(-1)[0];
    setReadingsDraft(
      meta.printers.map((p) => {
        const prevM = latest?.sesuai?.mesin.find((m) => m.printer_kode === p.kode);
        return {
          printer_kode: p.kode,
          bw_copy_lalu: toStr(prevM?.kini.bw_copy ?? 0),
          bw_copy_kini: '',
          print_lalu: toStr(prevM?.kini.print ?? 0),
          print_kini: '',
          a4_lalu: toStr(prevM?.kini.a4 ?? 0),
          a4_kini: '',
          a3_lalu: toStr(prevM?.kini.a3 ?? 0),
          a3_kini: '',
        };
      })
    );
    setModalOpen(true);
  }

  function openEditModal(item: BillingMonthItem) {
    setEditingMonth(item);
    setFormTahun(item.tahun);
    setFormBulan(item.bulan);
    setFormParams({
      rental: item.params.rental,
      include_bw: item.params.include_bw,
      tarif_bw: item.params.tarif_bw,
      include_color: item.params.include_color,
      tarif_color: item.params.tarif_color,
      ppn_persen: item.params.ppn_persen,
      excel_gran_total: item.excel_total !== null ? String(Math.round(item.excel_total)) : '',
      catatan: item.catatan || '',
    });
    setReadingsDraft(
      meta.printers.map((p) => {
        const ex = item.sesuai?.mesin.find((m) => m.printer_kode === p.kode);
        return {
          printer_kode: p.kode,
          bw_copy_lalu: toStr(ex?.lalu.bw_copy),
          bw_copy_kini: toStr(ex?.kini.bw_copy),
          print_lalu: toStr(ex?.lalu.print),
          print_kini: toStr(ex?.kini.print),
          a4_lalu: toStr(ex?.lalu.a4),
          a4_kini: toStr(ex?.kini.a4),
          a3_lalu: toStr(ex?.lalu.a3),
          a3_kini: toStr(ex?.kini.a3),
        };
      })
    );
    setModalOpen(true);
  }

  async function saveBillingMonth(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/billing/month', {
        method: 'POST',
        body: JSON.stringify({
          tahun: Number(formTahun),
          bulan: Number(formBulan),
          rental: Number(formParams.rental),
          include_bw: Number(formParams.include_bw),
          tarif_bw: Number(formParams.tarif_bw),
          include_color: Number(formParams.include_color),
          tarif_color: Number(formParams.tarif_color),
          ppn_persen: Number(formParams.ppn_persen),
          excel_gran_total: toNumOrNull(formParams.excel_gran_total),
          catatan: formParams.catatan,
          readings: readingsDraft.map((r) => ({
            printer_kode: r.printer_kode,
            bw_copy_lalu: toNumOrNull(r.bw_copy_lalu),
            bw_copy_kini: toNumOrNull(r.bw_copy_kini),
            print_lalu: toNumOrNull(r.print_lalu),
            print_kini: toNumOrNull(r.print_kini),
            a4_lalu: toNumOrNull(r.a4_lalu),
            a4_kini: toNumOrNull(r.a4_kini),
            a3_lalu: toNumOrNull(r.a3_lalu),
            a3_kini: toNumOrNull(r.a3_kini),
          })),
        }),
      });
      toast('Data tagihan meter berhasil disimpan.', 'success');
      setSelectedKey(`${formTahun}-${String(formBulan).padStart(2, '0')}`);
      setModalOpen(false);
      onDataChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan billing', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function confirmDeleteMonth() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/billing/month/${deleteTarget.id}`, { method: 'DELETE' });
      toast(`Data billing ${namaBulan(deleteTarget.bulan)} ${deleteTarget.tahun} dihapus`, 'success');
      setDeleteTarget(null);
      onDataChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menghapus billing', 'error');
    } finally {
      setDeleting(false);
    }
  }

  async function handleExportExcel() {
    try {
      const qs = new URLSearchParams({ mode });
      if (filterTahun !== 'ALL') qs.set('tahun', filterTahun);
      await apiDownload(`/api/export/billing?${qs.toString()}`, 'Ringkasan_Billing_Meter.xlsx');
      toast('Ringkasan Tagihan Meter (.xlsx) berhasil diunduh.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengekspor berkas Excel.', 'error');
    }
  }

  function renderBillingModal() {
    return (
      <Modal
        open={modalOpen}
        title={
          editingMonth
            ? `Ubah Tagihan ${namaBulan(editingMonth.bulan)} ${editingMonth.tahun}`
            : 'Tambah Periode Tagihan Manual'
        }
        description="Perhitungan otomatis: B&W = Print Kini − Lalu · Color A3 = A3 Kini − Lalu · Color A4 = (A4 Kini − Lalu) − Color A3"
        maxWidth="max-w-3xl"
        onClose={() => setModalOpen(false)}
      >
        <form onSubmit={saveBillingMonth} className="space-y-5">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Tahun
              </label>
              <input
                type="number"
                required
                disabled={Boolean(editingMonth)}
                value={formTahun}
                onChange={(e) => setFormTahun(Number(e.target.value))}
                className={`${INPUT_CLASS} font-data`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Bulan
              </label>
              <select
                disabled={Boolean(editingMonth)}
                value={formBulan}
                onChange={(e) => setFormBulan(Number(e.target.value))}
                className={INPUT_CLASS}
              >
                {BULAN_LIST.map((b, i) => (
                  <option key={b} value={i + 1}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Rental (Rp)
              </label>
              <input
                type="number"
                required
                min={0}
                value={formParams.rental}
                onChange={(e) => setFormParams({ ...formParams, rental: Number(e.target.value) })}
                className={`${INPUT_CLASS} font-data text-right`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                PPN (%)
              </label>
              <input
                type="number"
                required
                step="0.1"
                min={0}
                max={100}
                value={formParams.ppn_persen}
                onChange={(e) => setFormParams({ ...formParams, ppn_persen: Number(e.target.value) })}
                className={`${INPUT_CLASS} font-data text-right`}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Include MOP B&amp;W
              </label>
              <input
                type="number"
                min={0}
                value={formParams.include_bw}
                onChange={(e) => setFormParams({ ...formParams, include_bw: Number(e.target.value) })}
                className={`${INPUT_CLASS} font-data text-right`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Tarif B&amp;W (Rp)
              </label>
              <input
                type="number"
                min={0}
                value={formParams.tarif_bw}
                onChange={(e) => setFormParams({ ...formParams, tarif_bw: Number(e.target.value) })}
                className={`${INPUT_CLASS} font-data text-right`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Include MOP Color
              </label>
              <input
                type="number"
                min={0}
                value={formParams.include_color}
                onChange={(e) => setFormParams({ ...formParams, include_color: Number(e.target.value) })}
                className={`${INPUT_CLASS} font-data text-right`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Tarif Color (Rp)
              </label>
              <input
                type="number"
                min={0}
                value={formParams.tarif_color}
                onChange={(e) => setFormParams({ ...formParams, tarif_color: Number(e.target.value) })}
                className={`${INPUT_CLASS} font-data text-right`}
              />
            </div>
          </div>

          <div className="overflow-x-auto border border-[#e1e7ee] dark:border-[#1c2d3d] rounded-lg">
            <table className="w-full text-xs">
              <thead className="bg-[#f7f8fa] dark:bg-[#0b0d11] text-slate-500 dark:text-slate-400">
                <tr>
                  <th className="py-2.5 px-3 text-left font-medium">Unit</th>
                  <th className="py-2.5 px-2 text-right font-medium">Print Lalu</th>
                  <th className="py-2.5 px-2 text-right font-medium">Print Kini</th>
                  <th className="py-2.5 px-2 text-right font-medium">A4 Lalu</th>
                  <th className="py-2.5 px-2 text-right font-medium">A4 Kini</th>
                  <th className="py-2.5 px-2 text-right font-medium">A3 Lalu</th>
                  <th className="py-2.5 px-2 text-right font-medium">A3 Kini</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e1e7ee] dark:divide-[#1c2d3d]">
                {readingsDraft.map((rd, idx) => (
                  <tr key={rd.printer_kode}>
                    <td className="py-2 px-3 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      Printer {rd.printer_kode}
                    </td>
                    {(['print_lalu', 'print_kini', 'a4_lalu', 'a4_kini', 'a3_lalu', 'a3_kini'] as const).map(
                      (field) => (
                        <td key={field} className="p-1.5">
                          <input
                            type="number"
                            value={rd[field]}
                            onChange={(e) => {
                              const next = [...readingsDraft];
                              next[idx] = { ...next[idx], [field]: e.target.value };
                              setReadingsDraft(next);
                            }}
                            className="w-24 px-2 py-1.5 text-right font-data text-xs rounded-lg border border-[#e1e7ee] dark:border-[#1c2d3d] bg-[#f7f8fa] dark:bg-[#0b0d11] text-slate-900 dark:text-slate-100"
                          />
                        </td>
                      )
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Total Dokumen Excel (opsional, verifikasi silang)
              </label>
              <input
                type="number"
                value={formParams.excel_gran_total}
                onChange={(e) => setFormParams({ ...formParams, excel_gran_total: e.target.value })}
                placeholder="Contoh: 14250000"
                className={`${INPUT_CLASS} font-data`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                Catatan (opsional)
              </label>
              <input
                type="text"
                value={formParams.catatan}
                onChange={(e) => setFormParams({ ...formParams, catatan: e.target.value })}
                placeholder="Catatan penyesuaian atau pemeriksaan meter"
                className={INPUT_CLASS}
              />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-[#e1e7ee] dark:border-[#1c2d3d]">
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-slate-100 dark:bg-[#152534] text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#1c2d3d] cursor-pointer"
            >
              Batal
            </button>
            <MagneticButton
              type="submit"
              disabled={saving}
              strength={0.18}
              maxOffset={5}
              className="px-4 py-2 text-xs font-semibold rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#0096c7] text-white cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Menyimpan...' : 'Simpan Tagihan'}
            </MagneticButton>
          </div>
        </form>
      </Modal>
    );
  }

  if (!loading && terisiItems.length === 0) {
    return (
      <div className="space-y-5">
        <EmptyState
          title="Belum ada data Tagihan & Meter"
          description={
            isAdmin
              ? 'Impor berkas tagihan meter melalui menu Impor Data, atau tambahkan pembacaan meter periode pertama secara manual.'
              : 'Data Tagihan & Meter untuk periode ini belum tersedia.'
          }
          actions={
            isAdmin ? (
              <>
                <MagneticButton
                  type="button"
                  onClick={onGoImport}
                  strength={0.2}
                  maxOffset={6}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#0096c7] text-white cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Impor Data Tagihan
                </MagneticButton>
                <button
                  type="button"
                  onClick={openCreateModal}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg border border-[#e1e7ee] dark:border-[#1c2d3d] bg-white dark:bg-[#0f1b26] text-slate-700 dark:text-slate-200 hover:bg-[#f7f8fa] dark:hover:bg-[#152534] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Periode Manual
                </button>
              </>
            ) : undefined
          }
        />
        {renderBillingModal()}
      </div>
    );
  }

  const chooseEval = (inf: BillingMonthItem) =>
    mode === 'koreksi' && inf.koreksi ? inf.koreksi : inf.sesuai!;

  const activeEval = selected ? chooseEval(selected) : null;
  const tag = activeEval?.tagihan;
  const isKoreksiActive = Boolean(selected?.koreksi && activeEval === selected.koreksi);
  const labelMode = isKoreksiActive ? ' (koreksi)' : '';

  const axisColor = darkMode ? '#94a3b8' : '#64748b';
  const gridColor = darkMode ? '#1e293b' : '#e2e8f0';
  const tooltipBg = darkMode ? '#12141a' : '#ffffff';
  const tooltipBorder = darkMode ? '#1e293b' : '#e2e8f0';
  const stackColors = getStackColors(darkMode);

  const allCodes = Array.from(
    new Set(terisiItems.flatMap((i) => chooseEval(i).mesin.map((m) => m.printer_kode)))
  ).sort();

  const chartData = terisiItems.map((i) => {
    const ev = chooseEval(i);
    const shortLbl = `${namaBulan(i.bulan).slice(0, 3)} ${String(i.tahun).slice(-2)}${
      i.anomali.length > 0 && ev === i.sesuai ? ' !' : ''
    }`;
    if (chartMode === 'tagihan') {
      return {
        name: shortLbl,
        Rental: Math.round(ev.tagihan.rental),
        'B&W': Math.round(ev.tagihan.biaya_bw),
        Color: Math.round(ev.tagihan.biaya_color),
        PPN: Math.round(ev.tagihan.ppn),
      };
    }
    const row: Record<string, string | number> = { name: shortLbl };
    for (const kode of allCodes) {
      const m = ev.mesin.find((x) => x.printer_kode === kode);
      row[`Printer ${kode}`] = m ? (chartMode === 'bw' ? m.bw : m.color) : 0;
    }
    return row;
  });

  const sumTotals = terisiItems.reduce(
    (acc, inf) => {
      const tt = chooseEval(inf).tagihan;
      acc.bw += tt.mop_bw;
      acc.color += tt.mop_color;
      acc.biayaBw += tt.biaya_bw;
      acc.biayaColor += tt.biaya_color;
      acc.rental += tt.rental;
      acc.ppn += tt.ppn;
      acc.total += tt.total;
      return acc;
    },
    { bw: 0, color: 0, biayaBw: 0, biayaColor: 0, rental: 0, ppn: 0, total: 0 }
  );

  const machineTotals = (activeEval?.mesin || []).reduce(
    (acc, m) => {
      acc.bw += m.bw;
      acc.a4 += m.a4;
      acc.a3 += m.a3;
      acc.color += m.color;
      if (m.log_bw !== null) {
        acc.hasLog = true;
        acc.logBw += m.log_bw;
      }
      if (m.log_color !== null) {
        acc.hasLog = true;
        acc.logColor += m.log_color;
      }
      return acc;
    },
    { bw: 0, a4: 0, a3: 0, color: 0, logBw: 0, logColor: 0, hasLog: false }
  );

  const bwPct = tag?.include_bw ? (tag.mop_bw / tag.include_bw) * 100 : 0;
  const colPct = tag?.include_color ? (tag.mop_color / tag.include_color) * 100 : 0;

  return (
    <div className="space-y-5">
      {/* Top Toolbar */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Tagihan &amp; Meter
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Rekonsiliasi pembacaan meter mesin, pemakaian MOP, dan rincian tagihan bulanan
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <select
            value={filterTahun}
            onChange={(e) => setFilterTahun(e.target.value)}
            aria-label="Filter tahun billing"
            className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-700 dark:text-slate-200 cursor-pointer"
          >
            <option value="ALL">Semua Tahun</option>
            {years.map((y) => (
              <option key={y} value={String(y)}>
                Tahun {y}
              </option>
            ))}
          </select>

          {selected && (
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a]">
              <button
                type="button"
                disabled={activeIdx <= 0}
                onClick={() => activeIdx > 0 && setSelectedKey(terisiItems[activeIdx - 1].periode_key)}
                aria-label="Bulan billing sebelumnya"
                className="p-2 text-slate-500 hover:text-slate-900 dark:hover:text-white disabled:opacity-30 cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <select
                value={selected.periode_key}
                onChange={(e) => setSelectedKey(e.target.value)}
                aria-label="Pilih bulan billing"
                className="px-1.5 py-1 text-xs font-medium bg-transparent text-slate-900 dark:text-slate-50 focus:outline-none cursor-pointer"
              >
                {terisiItems.map((inf) => (
                  <option
                    key={inf.periode_key}
                    value={inf.periode_key}
                    className="bg-white dark:bg-[#12141a]"
                  >
                    {namaBulan(inf.bulan)} {inf.tahun}
                    {inf.anomali.length > 0 || inf.cocok_excel === false ? ' (!)' : ''}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={activeIdx < 0 || activeIdx >= terisiItems.length - 1}
                onClick={() =>
                  activeIdx >= 0 &&
                  activeIdx < terisiItems.length - 1 &&
                  setSelectedKey(terisiItems[activeIdx + 1].periode_key)
                }
                aria-label="Bulan billing berikutnya"
                className="p-2 text-slate-500 hover:text-slate-900 dark:hover:text-white disabled:opacity-30 cursor-pointer"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {hasAnyAnomaly && (
            <Segmented
              value={mode}
              onChange={setMode}
              options={[
                { value: 'sesuai', label: 'Tercatat' },
                { value: 'koreksi', label: 'Rekonsiliasi' },
              ]}
            />
          )}

          <button
            type="button"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Excel
          </button>
          {isAdmin && (
            <MagneticButton
              type="button"
              onClick={openCreateModal}
              strength={0.14}
              maxOffset={4}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#0077b6] text-white cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Tambah Periode
            </MagneticButton>
          )}
        </div>
      </div>

      {/* Anomaly Alert Bar */}
      {selected && (selected.anomali.length > 0 || selected.cocok_excel === false) && (
        <div className="rounded-lg border border-rose-200 dark:border-rose-900/60 bg-rose-50/70 dark:bg-rose-950/30 px-5 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3 text-xs text-red-800 dark:text-red-200 leading-relaxed">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-red-600 dark:text-red-400" />
            <div className="space-y-1">
              {selected.anomali.length > 0 && selected.sesuai && selected.koreksi && (
                <p>
                  Meter &quot;bulan lalu&quot; di{' '}
                  <strong>
                    {namaBulan(selected.bulan)} {selected.tahun}
                  </strong>{' '}
                  berbeda dari meter akhir <strong>{selected.bulan_acuan?.label}</strong> (Printer{' '}
                  {selected.anomali.map((a) => a.kode).join(', ')}). Data asli:{' '}
                  <span className="font-data font-semibold">
                    {fmtRp(selected.sesuai.tagihan.total)}
                  </span>{' '}
                  · Jika disambung otomatis:{' '}
                  <span className="font-data font-semibold">
                    {fmtRp(selected.koreksi.tagihan.total)}
                  </span>{' '}
                  (selisih{' '}
                  <span className="font-data font-semibold">
                    {fmtRp(selected.sesuai.tagihan.total - selected.koreksi.tagihan.total)}
                  </span>
                  ).
                </p>
              )}
              {selected.cocok_excel === false && selected.sesuai && selected.excel_total !== null && (
                <p>
                  Total kalkulasi sistem ({fmtRp(selected.sesuai.tagihan.total)}) berbeda dari
                  Total Dokumen Excel ({fmtRp(selected.excel_total)}). Mohon verifikasi angka meter.
                </p>
              )}
            </div>
          </div>
          {selected.koreksi && (
            <button
              type="button"
              onClick={() => setMode(isKoreksiActive ? 'sesuai' : 'koreksi')}
              className="px-3.5 py-2 text-xs font-semibold rounded-lg bg-red-600 hover:bg-red-700 text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              {isKoreksiActive ? 'Data Tercatat' : 'Lihat Rekonsiliasi'}
            </button>
          )}
        </div>
      )}

      {/* Unified Hairline Stat Strip */}
      {selected && tag && (
        <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800">
          <div className="p-5 flex flex-col justify-between gap-2">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Total Kewajiban Tagihan
            </div>
            <div>
              <div className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50 font-data">
                <NumberTicker value={tag.total} format="currency" />
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Termasuk PPN {tag.ppn_persen}%{labelMode}
              </div>
            </div>
          </div>

          <div className="p-5 flex flex-col justify-between gap-2">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Biaya Sewa Tetap
            </div>
            <div>
              <div className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50 font-data">
                <NumberTicker value={tag.rental} format="currency" />
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                {fmtPersen(tag.total ? (tag.rental / tag.total) * 100 : 0)} dari grand total
              </div>
            </div>
          </div>

          <div className="p-5 flex flex-col justify-between gap-2">
            <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
              Biaya Kelebihan Kuota
            </div>
            <div>
              <div className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50 font-data">
                <NumberTicker value={tag.biaya_bw + tag.biaya_color} format="currency" />
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-1 font-data">
                B&amp;W {fmtRp(tag.biaya_bw)} · Color {fmtRp(tag.biaya_color)}
              </div>
            </div>
          </div>

          <div className="p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                MOP B&amp;W
              </span>
              <span className="text-xs font-data text-slate-500 dark:text-slate-400">
                <NumberTicker value={bwPct} format="percent" />
              </span>
            </div>
            <div>
              <div className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50 font-data">
                <NumberTicker value={tag.mop_bw} format="number" />{' '}
                <span className="text-xs font-medium text-slate-400">klik</span>
              </div>
              <div className="mt-2 space-y-1.5">
                <QuotaBar percent={bwPct} />
                <div
                  className={`text-xs ${
                    tag.lebih_bw > 0
                      ? 'text-red-600 dark:text-red-400 font-medium'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {tag.lebih_bw > 0
                    ? `Melampaui ${fmtAngka(tag.lebih_bw)} dari ${fmtAngka(tag.include_bw)}`
                    : `Sisa ${fmtAngka(tag.include_bw - tag.mop_bw)} dari ${fmtAngka(tag.include_bw)}`}
                </div>
              </div>
            </div>
          </div>

          <div className="p-5 flex flex-col justify-between gap-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
                MOP Color
              </span>
              <span className="text-xs font-data text-slate-500 dark:text-slate-400">
                <NumberTicker value={colPct} format="percent" />
              </span>
            </div>
            <div>
              <div className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50 font-data">
                <NumberTicker value={tag.mop_color} format="number" />{' '}
                <span className="text-xs font-medium text-slate-400">klik</span>
              </div>
              <div className="mt-2 space-y-1.5">
                <QuotaBar percent={colPct} />
                <div
                  className={`text-xs ${
                    tag.lebih_color > 0
                      ? 'text-red-600 dark:text-red-400 font-medium'
                      : 'text-slate-500 dark:text-slate-400'
                  }`}
                >
                  {tag.lebih_color > 0
                    ? `Melampaui ${fmtAngka(tag.lebih_color)} dari ${fmtAngka(tag.include_color)}`
                    : `Sisa ${fmtAngka(tag.include_color - tag.mop_color)} dari ${fmtAngka(tag.include_color)}`}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Chart + Modern Invoice Card */}
      {selected && tag && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
          <div className="xl:col-span-7 bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg p-5 sm:p-6 flex flex-col">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50">
                  {chartMode === 'tagihan'
                    ? 'Tren Tagihan per Bulan'
                    : chartMode === 'bw'
                    ? 'Klik B&W per Mesin (MOP)'
                    : 'Klik Color per Mesin (MOP)'}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Perbandingan antar bulan berdasarkan bacaan meter tagihan.
                </p>
              </div>
              <Segmented
                value={chartMode}
                onChange={setChartMode}
                options={[
                  { value: 'tagihan', label: 'Tagihan / Bulan' },
                  { value: 'bw', label: 'Klik B&W' },
                  { value: 'color', label: 'Klik Color' },
                ]}
              />
            </div>

            <div className="flex-1 min-h-[290px]">
              <ResponsiveContainer width="100%" height={290}>
                <BarChart data={chartData} margin={{ top: 10, right: 8, left: 0, bottom: 4 }}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke={gridColor} />
                  <XAxis
                    dataKey="name"
                    tick={{ fill: axisColor, fontSize: 12 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: axisColor, fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                    tickFormatter={(v) =>
                      chartMode === 'tagihan' ? fmtJuta(Number(v)) : fmtAngka(Number(v))
                    }
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: tooltipBg,
                      borderColor: tooltipBorder,
                      borderRadius: 12,
                      fontSize: 12,
                      boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.12)',
                    }}
                    formatter={(val, name) => [
                      chartMode === 'tagihan'
                        ? fmtRp(Number(val))
                        : `${fmtAngka(Number(val))} klik`,
                      name,
                    ]}
                  />
                  <Legend wrapperStyle={{ fontSize: 11, paddingTop: 8 }} />
                  {chartMode === 'tagihan' ? (
                    <>
                      <Bar dataKey="Rental" stackId="a" fill={stackColors.rental} />
                      <Bar dataKey="B&W" stackId="a" fill={stackColors.bw} />
                      <Bar dataKey="Color" stackId="a" fill={stackColors.color} />
                      <Bar
                        dataKey="PPN"
                        stackId="a"
                        fill={stackColors.ppn}
                        radius={[6, 6, 0, 0]}
                      />
                    </>
                  ) : (
                    allCodes.map((kode, idx) => (
                      <Bar
                        key={kode}
                        dataKey={`Printer ${kode}`}
                        fill={getPrinterColor(kode, idx, darkMode)}
                        radius={[6, 6, 0, 0]}
                      />
                    ))
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Clean Invoice Breakdown Card */}
          <div className="xl:col-span-5 bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg flex flex-col overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-[#0096c7]/10 dark:bg-[#0096c7]/20 text-[#0077b6] dark:text-[#76c893] flex items-center justify-center shrink-0">
                  <ReceiptText className="w-4.5 h-4.5" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50">
                    Rincian Tagihan
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    {namaBulan(selected.bulan)} {selected.tahun}
                    {labelMode}
                  </p>
                </div>
              </div>
              {isAdmin && (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => openEditModal(selected)}
                    title="Ubah periode ini"
                    className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-[#152534] cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(selected)}
                    title="Hapus periode ini"
                    className="p-2 rounded-lg text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            <div className="p-6 flex-1 flex flex-col justify-between gap-5">
              <div className="space-y-3.5 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      Sewa Rental Unit
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">Biaya tetap bulanan</div>
                  </div>
                  <span className="font-data font-medium text-slate-900 dark:text-slate-100">
                    {fmtRp(tag.rental)}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      Kelebihan Kuota B&amp;W
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 font-data">
                      {fmtAngka(tag.mop_bw)} − {fmtAngka(tag.include_bw)} →{' '}
                      {fmtAngka(tag.lebih_bw)} × {fmtRp(tag.tarif_bw)}
                    </div>
                  </div>
                  <span className="font-data font-medium text-slate-900 dark:text-slate-100">
                    {fmtRp(tag.biaya_bw)}
                  </span>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <div>
                    <div className="font-semibold text-slate-900 dark:text-slate-100">
                      Kelebihan Kuota Color
                    </div>
                    <div className="text-slate-500 dark:text-slate-400 font-data">
                      {fmtAngka(tag.mop_color)} − {fmtAngka(tag.include_color)} →{' '}
                      {fmtAngka(tag.lebih_color)} × {fmtRp(tag.tarif_color)}
                    </div>
                  </div>
                  <span className="font-data font-medium text-slate-900 dark:text-slate-100">
                    {fmtRp(tag.biaya_color)}
                  </span>
                </div>

                <div className="pt-3 border-t border-dashed border-[#e1e7ee] dark:border-[#1c2d3d] space-y-2">
                  <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                    <span>Subtotal Rental &amp; Pemakaian</span>
                    <span className="font-data font-medium">{fmtRp(tag.subtotal)}</span>
                  </div>
                  <div className="flex items-center justify-between text-slate-600 dark:text-slate-300">
                    <span>PPN {tag.ppn_persen}%</span>
                    <span className="font-data font-medium">{fmtRp(tag.ppn)}</span>
                  </div>
                </div>
              </div>

              <div className="rounded-lg bg-slate-50 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-800 p-4 flex items-center justify-between gap-3">
                <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-500 dark:text-slate-400">
                  Grand Total
                </span>
                <span className="text-lg font-bold font-data text-[#0077b6] dark:text-[#48cae4]">
                  <NumberTicker value={tag.total} format="currency" />
                </span>
              </div>
            </div>

            <div className="px-6 py-3.5 border-t border-slate-200 dark:border-slate-800 text-xs flex items-center gap-2">
              {selected.excel_total !== null ? (
                Math.abs(tag.total - selected.excel_total) < 1 ? (
                  <span className="inline-flex items-center gap-1.5 text-[#023e8a] dark:text-[#76c893] font-medium">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Sesuai dengan Total Dokumen Excel ({fmtRp(selected.excel_total)})
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400 font-medium">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Excel: {fmtRp(selected.excel_total)} · selisih{' '}
                    {fmtRp(tag.total - selected.excel_total)}
                  </span>
                )
              ) : (
                <span className="text-slate-500 dark:text-slate-400">
                  Belum ada nilai pembanding dokumen Excel.
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Machine Readings Table with Ringkas / Detail toggle */}
      {selected && activeEval && (
        <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50">
                Pembacaan Meter per Unit · {namaBulan(selected.bulan)} {selected.tahun}
                {labelMode}
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {machineView === 'ringkas'
                  ? 'Rekonsiliasi hasil meter tagihan terhadap log pemakaian karyawan.'
                  : 'Rincian lengkap meter awal, akhir, serta pembagian Color A4 & A3.'}
              </p>
            </div>
            <Segmented
              value={machineView}
              onChange={setMachineView}
              options={[
                { value: 'ringkas', label: 'Ringkas' },
                { value: 'detail', label: 'Detail Meter' },
              ]}
            />
          </div>
          <div className="overflow-x-auto">
            {machineView === 'ringkas' ? (
              <table className="w-full text-xs">
                <thead className="bg-slate-50/80 dark:bg-[#0b0d11] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-5 text-left font-medium">Mesin</th>
                    <th className="py-2.5 px-3 text-left font-medium">Lokasi</th>
                    <th className="py-2.5 px-3 text-right font-medium text-slate-700 dark:text-slate-200">
                      Meter B&amp;W
                    </th>
                    <th className="py-2.5 px-3 text-right font-medium">Log B&amp;W</th>
                    <th className="py-2.5 px-3 text-right font-medium text-slate-700 dark:text-slate-200">
                      Meter Color
                    </th>
                    <th className="py-2.5 px-3 text-right font-medium">Log Color</th>
                    <th className="py-2.5 px-5 text-right font-medium">Selisih (Meter − Log)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-data tabular-nums">
                  {activeEval.mesin.map((m) => {
                    const diffBw = m.log_bw !== null ? m.bw - m.log_bw : null;
                    const diffCol = m.log_color !== null ? m.color - m.log_color : null;
                    const hasDiff = (diffBw !== null && diffBw !== 0) || (diffCol !== null && diffCol !== 0);
                    return (
                      <tr
                        key={m.printer_kode}
                        className={
                          m.negatif
                            ? 'bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                            : 'hover:bg-slate-50/80 dark:hover:bg-slate-900/40'
                        }
                      >
                        <td className="py-2.5 px-5 font-sans font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {(m.model || `Printer ${m.printer_kode}`).replace('SOMIC - ', '')}
                        </td>
                        <td className="py-2.5 px-3 font-sans text-slate-500 dark:text-slate-400 whitespace-nowrap">
                          {m.lokasi || '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold text-slate-900 dark:text-slate-50">
                          {fmtAngka(m.bw)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-500 dark:text-slate-400">
                          {m.log_bw !== null ? fmtAngka(m.log_bw) : '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold text-slate-900 dark:text-slate-50">
                          {fmtAngka(m.color)}
                        </td>
                        <td className="py-2.5 px-3 text-right text-slate-500 dark:text-slate-400">
                          {m.log_color !== null ? fmtAngka(m.log_color) : '-'}
                        </td>
                        <td
                          className={`py-2.5 px-5 text-right whitespace-nowrap ${
                            hasDiff
                              ? 'text-amber-700 dark:text-amber-400'
                              : m.log_bw !== null
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-slate-400'
                          }`}
                        >
                          {m.log_bw !== null && m.log_color !== null
                            ? hasDiff
                              ? `${diffBw! > 0 ? '+' : ''}${fmtAngka(diffBw)} B&W · ${
                                  diffCol! > 0 ? '+' : ''
                                }${fmtAngka(diffCol)} Col`
                              : 'Sesuai'
                            : 'Log belum ada'}
                        </td>
                      </tr>
                    );
                  })}
                  <tr className="bg-slate-50 dark:bg-[#0b0d11] font-semibold text-[#0077b6] dark:text-[#48cae4]">
                    <td className="py-3 px-5 font-sans" colSpan={2}>
                      TOTAL MOP
                    </td>
                    <td className="py-3 px-3 text-right">{fmtAngka(machineTotals.bw)}</td>
                    <td className="py-3 px-3 text-right">
                      {machineTotals.hasLog ? fmtAngka(machineTotals.logBw) : '-'}
                    </td>
                    <td className="py-3 px-3 text-right">{fmtAngka(machineTotals.color)}</td>
                    <td className="py-3 px-3 text-right">
                      {machineTotals.hasLog ? fmtAngka(machineTotals.logColor) : '-'}
                    </td>
                    <td className="py-3 px-5 text-right whitespace-nowrap">
                      {machineTotals.hasLog
                        ? `${machineTotals.bw - machineTotals.logBw >= 0 ? '+' : ''}${fmtAngka(
                            machineTotals.bw - machineTotals.logBw
                          )} B&W · ${
                            machineTotals.color - machineTotals.logColor >= 0 ? '+' : ''
                          }${fmtAngka(machineTotals.color - machineTotals.logColor)} Col`
                        : '-'}
                    </td>
                  </tr>
                </tbody>
              </table>
            ) : (
              <table className="w-full text-xs">
                <thead className="bg-slate-50/80 dark:bg-[#0b0d11] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-4 text-left font-medium">Mesin</th>
                    <th className="py-2.5 px-2.5 text-left font-medium">Lokasi</th>
                    <th className="py-2.5 px-2 text-right font-medium">Print Lalu</th>
                    <th className="py-2.5 px-2 text-right font-medium">Print Kini</th>
                    <th className="py-2.5 px-2 text-right font-medium">A4 Lalu</th>
                    <th className="py-2.5 px-2 text-right font-medium">A4 Kini</th>
                    <th className="py-2.5 px-2 text-right font-medium">A3 Lalu</th>
                    <th className="py-2.5 px-2 text-right font-medium">A3 Kini</th>
                    <th className="py-2.5 px-2.5 text-right font-medium text-slate-700 dark:text-slate-200">
                      B&amp;W
                    </th>
                    <th className="py-2.5 px-2 text-right font-medium">Color A4</th>
                    <th className="py-2.5 px-2 text-right font-medium">Color A3</th>
                    <th className="py-2.5 px-2.5 text-right font-medium text-slate-700 dark:text-slate-200">
                      Σ Color
                    </th>
                    <th className="py-2.5 px-2 text-right font-medium">Log B&amp;W</th>
                    <th className="py-2.5 px-4 text-right font-medium">Log Color</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-data tabular-nums">
                  {activeEval.mesin.map((m) => (
                    <tr
                      key={m.printer_kode}
                      className={
                        m.negatif
                          ? 'bg-rose-50/70 dark:bg-rose-950/30 text-rose-700 dark:text-rose-300'
                          : 'hover:bg-slate-50/80 dark:hover:bg-slate-900/40'
                      }
                    >
                      <td className="py-2.5 px-4 font-sans font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                        {(m.model || `Printer ${m.printer_kode}`).replace('SOMIC - ', '')}
                      </td>
                      <td className="py-2.5 px-2.5 font-sans text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {m.lokasi || '-'}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-500 dark:text-slate-400">
                        {fmtAngka(m.lalu.print)}
                      </td>
                      <td className="py-2.5 px-2 text-right">{fmtAngka(m.kini.print)}</td>
                      <td className="py-2.5 px-2 text-right text-slate-500 dark:text-slate-400">
                        {fmtAngka(m.lalu.a4)}
                      </td>
                      <td className="py-2.5 px-2 text-right">{fmtAngka(m.kini.a4)}</td>
                      <td className="py-2.5 px-2 text-right text-slate-500 dark:text-slate-400">
                        {fmtAngka(m.lalu.a3)}
                      </td>
                      <td className="py-2.5 px-2 text-right">{fmtAngka(m.kini.a3)}</td>
                      <td className="py-2.5 px-2.5 text-right font-semibold text-slate-900 dark:text-slate-50">
                        {fmtAngka(m.bw)}
                      </td>
                      <td className="py-2.5 px-2 text-right">{fmtAngka(m.a4)}</td>
                      <td className="py-2.5 px-2 text-right">{fmtAngka(m.a3)}</td>
                      <td className="py-2.5 px-2.5 text-right font-semibold text-slate-900 dark:text-slate-50">
                        {fmtAngka(m.color)}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-500 dark:text-slate-400">
                        {m.log_bw !== null ? fmtAngka(m.log_bw) : '-'}
                      </td>
                      <td className="py-2.5 px-4 text-right text-slate-500 dark:text-slate-400">
                        {m.log_color !== null ? fmtAngka(m.log_color) : '-'}
                      </td>
                    </tr>
                  ))}
                  <tr className="bg-slate-50 dark:bg-[#0b0d11] font-semibold text-[#0077b6] dark:text-[#48cae4]">
                    <td className="py-3 px-4 font-sans" colSpan={8}>
                      TOTAL MOP
                    </td>
                    <td className="py-3 px-2.5 text-right">{fmtAngka(machineTotals.bw)}</td>
                    <td className="py-3 px-2 text-right">{fmtAngka(machineTotals.a4)}</td>
                    <td className="py-3 px-2 text-right">{fmtAngka(machineTotals.a3)}</td>
                    <td className="py-3 px-2.5 text-right">{fmtAngka(machineTotals.color)}</td>
                    <td className="py-3 px-2 text-right">
                      {machineTotals.hasLog ? fmtAngka(machineTotals.logBw) : '-'}
                    </td>
                    <td className="py-3 px-4 text-right">
                      {machineTotals.hasLog ? fmtAngka(machineTotals.logColor) : '-'}
                    </td>
                  </tr>
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Rekap Semua Bulan */}
      <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50">
            Rekapitulasi Tagihan Bulanan
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Pilih baris periode untuk menampilkan rincian di atas.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50/80 dark:bg-[#0b0d11] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-5 text-left font-medium">Periode</th>
                <th className="py-2.5 px-2.5 text-right font-medium">MOP B&amp;W</th>
                <th className="py-2.5 px-2.5 text-right font-medium">MOP Color</th>
                <th className="py-2.5 px-2.5 text-right font-medium">Biaya B&amp;W</th>
                <th className="py-2.5 px-2.5 text-right font-medium">Biaya Color</th>
                <th className="py-2.5 px-2.5 text-right font-medium">Rental</th>
                <th className="py-2.5 px-2.5 text-right font-medium">PPN</th>
                <th className="py-2.5 px-3 text-right font-medium">Grand Total</th>
                <th className="py-2.5 px-5 text-left font-medium">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {terisiItems.map((inf) => {
                const vv = chooseEval(inf);
                const tt = vv.tagihan;
                const active = selected?.periode_key === inf.periode_key;
                let status = 'Sesuai';
                let statusClass = 'text-emerald-700 dark:text-emerald-400';
                if (inf.anomali.length > 0 && vv === inf.koreksi) {
                  status = `Rekonsiliasi (Tercatat: ${fmtRp(inf.sesuai!.tagihan.total)})`;
                  statusClass = 'text-amber-700 dark:text-amber-400 font-medium';
                } else if (inf.anomali.length > 0) {
                  status = `Selisih dengan ${inf.bulan_acuan?.label} (Rekonsiliasi: ${fmtRp(
                    inf.koreksi!.tagihan.total
                  )})`;
                  statusClass = 'text-rose-600 dark:text-rose-400 font-medium';
                } else if (inf.cocok_excel === false) {
                  status = 'Selisih dengan Dokumen Excel';
                  statusClass = 'text-rose-600 dark:text-rose-400 font-medium';
                }
                return (
                  <tr
                    key={inf.periode_key}
                    onClick={() => setSelectedKey(inf.periode_key)}
                    className={`cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#0077b6]/8 dark:bg-[#0096c7]/15'
                        : 'hover:bg-slate-50/80 dark:hover:bg-slate-900/40'
                    }`}
                  >
                    <td className="py-2.5 px-5 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {namaBulan(inf.bulan)} {inf.tahun}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-data tabular-nums">{fmtAngka(tt.mop_bw)}</td>
                    <td className="py-2.5 px-2.5 text-right font-data tabular-nums">{fmtAngka(tt.mop_color)}</td>
                    <td className="py-2.5 px-2.5 text-right font-data tabular-nums">{fmtRp(tt.biaya_bw)}</td>
                    <td className="py-2.5 px-2.5 text-right font-data tabular-nums">{fmtRp(tt.biaya_color)}</td>
                    <td className="py-2.5 px-2.5 text-right font-data tabular-nums">{fmtRp(tt.rental)}</td>
                    <td className="py-2.5 px-2.5 text-right font-data tabular-nums">{fmtRp(tt.ppn)}</td>
                    <td className="py-2.5 px-3 text-right font-data font-semibold tabular-nums text-slate-900 dark:text-slate-50">
                      {fmtRp(tt.total)}
                    </td>
                    <td className={`py-2.5 px-5 ${statusClass}`}>{status}</td>
                  </tr>
                );
              })}
              <tr className="bg-slate-50 dark:bg-[#0b0d11] font-semibold text-[#0077b6] dark:text-[#48cae4] font-data tabular-nums">
                <td className="py-3 px-5 font-sans">TOTAL ({terisiItems.length} bulan)</td>
                <td className="py-3 px-2.5 text-right">{fmtAngka(sumTotals.bw)}</td>
                <td className="py-3 px-2.5 text-right">{fmtAngka(sumTotals.color)}</td>
                <td className="py-3 px-2.5 text-right">{fmtRp(sumTotals.biayaBw)}</td>
                <td className="py-3 px-2.5 text-right">{fmtRp(sumTotals.biayaColor)}</td>
                <td className="py-3 px-2.5 text-right">{fmtRp(sumTotals.rental)}</td>
                <td className="py-3 px-2.5 text-right">{fmtRp(sumTotals.ppn)}</td>
                <td className="py-3 px-3 text-right">{fmtRp(sumTotals.total)}</td>
                <td className="py-3 px-5 font-sans" />
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {renderBillingModal()}

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Hapus Data Tagihan Periode Ini?"
        message={`Data pembacaan meter dan rincian tagihan periode ${namaBulan(deleteTarget?.bulan)} ${deleteTarget?.tahun} akan dihapus secara permanen.`}
        loading={deleting}
        onConfirm={confirmDeleteMonth}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}
