import React, { useEffect, useRef, useState } from 'react';
import {
  Upload,
  CheckCircle2,
  AlertTriangle,
  FileSpreadsheet,
  RotateCcw,
  ArrowRight,
  Users,
  Printer,
  ReceiptText,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { apiRequest } from '../lib/api';
import { fmtAngka, fmtRp, fmtWaktu, namaBulan } from '../lib/format';
import { MagneticButton, NumberTicker } from './MotionControls';
import type { ImportHistoryRow, MetaResponse } from '../types';

type ImportJenis = 'log' | 'department' | 'billing';

interface PreviewResponse {
  jenis: ImportJenis;
  fileName: string;
  sheetName?: string;
  printerKode?: string;
  sheets?: string[];
  catatan: string[];
  summary: { total: number; baru: number; ubah: number; sama: number };
  items: Array<Record<string, unknown>>;
}

interface InspectSheet {
  name: string;
  totalRows: number;
  headerRow: number;
  headers: string[];
  sampleRows: string[][];
  detectedBulan: number | null;
  detectedTahun: number | null;
  isBillingFormat: boolean;
  autoMapDept: Record<string, number>;
  autoMapLog: Record<string, number>;
}

interface InspectResponse {
  fileName: string;
  suggestedJenis: ImportJenis;
  detectedPrinterKode: string | null;
  detectedBulan: number | null;
  detectedTahun: number;
  sheets: InspectSheet[];
}

const BULAN_OPTIONS = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
];

const DEPT_MAP_FIELDS = [
  { key: 'user_id', label: 'Kolom ID', required: true },
  { key: 'department', label: 'Kolom Departemen', required: true },
  { key: 'nama', label: 'Kolom Nama', required: false },
];

const LOG_MAP_FIELDS = [
  { key: 'user_id', label: 'Kolom ID', required: true },
  { key: 'nama', label: 'Kolom Nama', required: false },
  { key: 'bw_copy', label: 'Salin B&W', required: false },
  { key: 'bw_print', label: 'Cetak B&W', required: false },
  { key: 'color_copy', label: 'Salin Warna', required: false },
  { key: 'color_print', label: 'Cetak Warna', required: false },
];

const JENIS_CARDS: Array<{
  key: ImportJenis;
  title: string;
  fileHint: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    key: 'department',
    title: '1. Master Departemen',
    fileHint: 'Nama berkas bebas (.xlsx / .csv)',
    desc: 'Pemetaan ID karyawan ke masing-masing departemen.',
    icon: Users,
  },
  {
    key: 'log',
    title: '2. Log Pemakaian Unit',
    fileHint: 'Nama berkas bebas (.xlsx / .csv)',
    desc: 'Data Copy & Print per pengguna berdasarkan periode bulanan.',
    icon: Printer,
  },
  {
    key: 'billing',
    title: '3. Tagihan & Meter',
    fileHint: 'Nama berkas bebas (.xlsx / .csv)',
    desc: 'Pembacaan meter unit, biaya sewa, kuota, dan PPN bulanan.',
    icon: ReceiptText,
  },
];

export function ImportPage({
  meta,
  refreshKey,
  onDataChanged,
  toast,
}: {
  meta: MetaResponse;
  refreshKey: number;
  onDataChanged: () => void;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) {
  const [jenis, setJenis] = useState<ImportJenis>('log');
  const [tahun, setTahun] = useState(new Date().getFullYear());
  const [bulanOverride, setBulanOverride] = useState<string>('');
  const [printerOverride, setPrinterOverride] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [inspectData, setInspectData] = useState<InspectResponse | null>(null);
  const [loadingInspect, setLoadingInspect] = useState(false);
  const [selectedSheets, setSelectedSheets] = useState<string[]>([]);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [headerRowOverride, setHeaderRowOverride] = useState<string>('');
  const [columnMapping, setColumnMapping] = useState<Record<string, string>>({});
  const [showMapping, setShowMapping] = useState(true);
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [savedSummary, setSavedSummary] = useState<{
    fileName: string;
    baru: number;
    update: number;
    lewat: number;
  } | null>(null);
  const [dupMode, setDupMode] = useState<'skip' | 'overwrite'>('skip');
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [history, setHistory] = useState<ImportHistoryRow[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let cancelled = false;
    apiRequest<{ rows: ImportHistoryRow[] }>('/api/imports')
      .then((res) => {
        if (!cancelled) setHistory(res.rows);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [refreshKey]);

  const currentStep = savedSummary ? 3 : preview ? 2 : 1;

  const activeSheet: InspectSheet | null =
    inspectData && inspectData.sheets.length > 0
      ? inspectData.sheets[Math.min(activeSheetIdx, inspectData.sheets.length - 1)]
      : null;

  function applyAutoMapping(info: InspectResponse, nextJenis: ImportJenis, sheetIdx = 0) {
    const sh = info.sheets[Math.min(sheetIdx, Math.max(0, info.sheets.length - 1))];
    if (!sh) return;
    const raw = nextJenis === 'department' ? sh.autoMapDept : sh.autoMapLog;
    const mapped: Record<string, string> = {};
    for (const [k, v] of Object.entries(raw || {})) {
      mapped[k] = typeof v === 'number' && v >= 0 ? String(v) : '';
    }
    setColumnMapping(mapped);
  }

  function resetPreview() {
    setPreview(null);
    setFile(null);
    setInspectData(null);
    setSelectedSheets([]);
    setActiveSheetIdx(0);
    setHeaderRowOverride('');
    setColumnMapping({});
    setBulanOverride('');
    setPrinterOverride('');
    setSavedSummary(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  }

  async function inspectFile(targetFile: File, customHeaderRow?: string, isInitial = false) {
    setLoadingInspect(true);
    try {
      const fd = new FormData();
      fd.append('file', targetFile);
      fd.append('tahun', String(tahun));
      if (customHeaderRow !== undefined && customHeaderRow !== '') {
        fd.append('headerRow', customHeaderRow);
      }
      const info = await apiRequest<InspectResponse>('/api/import/inspect', {
        method: 'POST',
        body: fd,
      });
      setInspectData(info);
      if (isInitial) {
        const nextJenis = info.suggestedJenis || jenis;
        setJenis(nextJenis);
        setPrinterOverride(info.detectedPrinterKode || '');
        if (info.detectedTahun) {
          setTahun(info.detectedTahun);
        }
        setBulanOverride(info.detectedBulan ? String(info.detectedBulan) : '');
        setSelectedSheets(info.sheets.map((s) => s.name));
        setActiveSheetIdx(0);
        setHeaderRowOverride('');
        applyAutoMapping(info, nextJenis, 0);
        setShowMapping(true);
      } else {
        applyAutoMapping(info, jenis, activeSheetIdx);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal membaca struktur berkas.', 'error');
    } finally {
      setLoadingInspect(false);
    }
  }

  function acceptFile(next: File | null) {
    if (!next) return;
    const lower = next.name.toLowerCase();
    if (!lower.endsWith('.xlsx') && !lower.endsWith('.xlsm') && !lower.endsWith('.csv')) {
      toast(
        'Format berkas wajib .xlsx, .xlsm, atau .csv. (Untuk .xls lama, simpan ulang sebagai .xlsx atau .csv.)',
        'error'
      );
      return;
    }
    setFile(next);
    setPreview(null);
    setSavedSummary(null);
    setInspectData(null);
    void inspectFile(next, '', true);
  }

  function toggleSheetSelection(name: string) {
    setSelectedSheets((prev) =>
      prev.includes(name) ? prev.filter((s) => s !== name) : [...prev, name]
    );
  }

  async function handlePreview(e?: React.FormEvent) {
    if (e) e.preventDefault();
    if (!file) {
      toast('Silakan pilih berkas terlebih dahulu.', 'error');
      return;
    }
    if (inspectData && inspectData.sheets.length > 1 && selectedSheets.length === 0) {
      toast('Pilih minimal satu lembar (sheet) untuk diimpor.', 'error');
      return;
    }
    setLoadingPreview(true);
    setPreview(null);
    setSavedSummary(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('jenis', jenis);
      fd.append('tahun', String(tahun));
      fd.append('tahunOverride', String(tahun));
      if (jenis === 'log' && printerOverride) {
        fd.append('printerKode', printerOverride);
      }
      if (jenis !== 'department' && bulanOverride) {
        fd.append('bulanOverride', bulanOverride);
      }
      if (inspectData && selectedSheets.length > 0 && selectedSheets.length < inspectData.sheets.length) {
        fd.append('selectedSheets', JSON.stringify(selectedSheets));
      }
      if (jenis !== 'billing') {
        if (headerRowOverride !== '') {
          fd.append('headerRow', headerRowOverride);
        }
        if (Object.keys(columnMapping).length > 0) {
          fd.append('columnMapping', JSON.stringify(columnMapping));
        }
      }
      const res = await apiRequest<PreviewResponse>('/api/import/preview', {
        method: 'POST',
        body: fd,
      });
      setPreview(res);
      toast(`Pratinjau siap: ${res.summary.total} baris berhasil dibaca.`, 'info');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal membaca berkas yang diunggah.', 'error');
    } finally {
      setLoadingPreview(false);
    }
  }

  async function handleCommit() {
    if (!preview || preview.items.length === 0) return;
    setCommitting(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        summary: { baru: number; update: number; lewat: number };
      }>('/api/import/commit', {
        method: 'POST',
        body: JSON.stringify({
          jenis: preview.jenis,
          fileName: preview.fileName,
          mode: dupMode,
          items: preview.items,
          tahun: preview.jenis === 'department' ? null : tahun,
        }),
      });
      setSavedSummary({
        fileName: preview.fileName,
        baru: res.summary.baru,
        update: res.summary.update,
        lewat: res.summary.lewat,
      });
      setPreview(null);
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      toast(
        `Impor selesai: ${res.summary.baru} data baru, ${res.summary.update} diperbarui, ${res.summary.lewat} dilewati.`,
        'success'
      );
      onDataChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan hasil impor data.', 'error');
    } finally {
      setCommitting(false);
    }
  }

  const statusText = (s: string) =>
    s === 'baru'
      ? 'Baru'
      : s === 'ubah'
      ? 'Berbeda / Duplikat'
      : s === 'kosong'
      ? 'Kosong (Lewati)'
      : 'Sama (Lewati)';
  const statusClass = (s: string) =>
    s === 'baru'
      ? 'text-emerald-700 dark:text-emerald-400 font-semibold'
      : s === 'ubah'
      ? 'text-amber-700 dark:text-amber-400 font-semibold'
      : 'text-slate-500 dark:text-slate-400';

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Impor Data
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Unggah berkas Excel atau CSV untuk memperbarui master departemen, log pemakaian, dan tagihan.
          </p>
        </div>
      </div>

      {/* 3-Step Visual Stepper */}
      <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg p-4 sm:px-5 sm:py-4">
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-0 justify-between">
          {[
            { num: 1, label: 'Pilih Berkas', desc: 'Tentukan kategori & unggah data' },
            { num: 2, label: 'Pratinjau & Validasi', desc: 'Pemeriksaan duplikasi otomatis' },
            { num: 3, label: 'Simpan ke Sistem', desc: 'Laporan diperbarui otomatis' },
          ].map((st, idx) => {
            const done = currentStep > st.num;
            const active = currentStep === st.num;
            return (
              <React.Fragment key={st.num}>
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-7 h-7 rounded-full flex items-center justify-center text-xs font-semibold shrink-0 transition-colors ${
                      done
                        ? 'bg-[#0096c7] text-white'
                        : active
                        ? 'bg-[#0077b6] dark:bg-[#0096c7] text-white'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {done ? <CheckCircle2 className="w-3.5 h-3.5" /> : st.num}
                  </div>
                  <div className="min-w-0">
                    <div
                      className={`text-xs font-semibold ${
                        active || done
                          ? 'text-slate-900 dark:text-slate-50'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      {st.label}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                      {st.desc}
                    </div>
                  </div>
                </div>
                {idx < 2 && (
                  <div className="hidden sm:block flex-1 h-px bg-slate-200 dark:bg-slate-800 mx-4" />
                )}
              </React.Fragment>
            );
          })}
        </div>
      </div>

      {/* Step 3 Success Banner */}
      {savedSummary && (
        <div className="bg-white dark:bg-[#12141a] border border-emerald-300 dark:border-emerald-800/70 rounded-lg p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-9 h-9 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                Data berhasil disimpan
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 mt-0.5">
                Berkas <strong>{savedSummary.fileName}</strong>: {savedSummary.baru} baru,{' '}
                {savedSummary.update} diperbarui, dan {savedSummary.lewat} dilewati.
              </p>
            </div>
          </div>
          <MagneticButton
            type="button"
            onClick={resetPreview}
            strength={0.18}
            maxOffset={5}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#48cae4] text-white cursor-pointer shrink-0 transition-colors"
          >
            Impor Berkas Lain
            <ArrowRight className="w-3.5 h-3.5" />
          </MagneticButton>
        </div>
      )}

      {/* Step 1: Select Type + Drag & Drop Zone */}
      <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg p-5 sm:p-6 space-y-5">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Jenis Berkas
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Urutan yang disarankan: Master Departemen, Log Pemakaian Unit, lalu Tagihan &amp; Meter.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {JENIS_CARDS.map((card) => {
            const active = jenis === card.key;
            const Icon = card.icon;
            return (
              <button
                key={card.key}
                type="button"
                onClick={() => {
                  setJenis(card.key);
                  setPreview(null);
                  setSavedSummary(null);
                  if (inspectData) {
                    applyAutoMapping(inspectData, card.key, activeSheetIdx);
                  }
                }}
                className={`text-left p-4 rounded-lg border transition-colors cursor-pointer ${
                  active
                    ? 'border-[#0077b6] dark:border-[#0096c7] bg-slate-50/90 dark:bg-[#0096c7]/10'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50/70 dark:hover:bg-slate-900/40'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <div
                    className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                      active
                        ? 'bg-[#0077b6] dark:bg-[#0096c7] text-white'
                        : 'bg-slate-100 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-50 truncate">
                      {card.title}
                    </div>
                    <div className="text-[11px] font-data text-slate-500 dark:text-slate-400 truncate">
                      {card.fileHint}
                    </div>
                  </div>
                </div>
                <p className="mt-2.5 text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {card.desc}
                </p>
              </button>
            );
          })}
        </div>

        {/* Drag & Drop Upload Zone */}
        <form onSubmit={handlePreview} className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0] || null;
              acceptFile(f);
            }}
            onClick={() => fileInputRef.current?.click()}
            className={`rounded-lg border border-dashed p-8 text-center transition-colors cursor-pointer ${
              dragOver
                ? 'border-[#0096c7] bg-[#0096c7]/8 dark:bg-[#0096c7]/15'
                : file
                ? 'border-emerald-400 dark:border-emerald-700 bg-emerald-50/40 dark:bg-emerald-950/20'
                : 'border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-[#0b0d11]/70 hover:border-[#0096c7]'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xlsm,.csv"
              onChange={(e) => acceptFile(e.target.files?.[0] || null)}
              className="hidden"
            />
            {file ? (
              <div className="space-y-2">
                <div className="w-10 h-10 rounded-lg bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 flex items-center justify-center mx-auto">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <div className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                  {file.name}
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  {(file.size / 1024).toFixed(1)} KB
                  {loadingInspect ? ' · Membaca struktur berkas...' : ' · Klik untuk mengganti berkas'}
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="w-10 h-10 rounded-lg bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 text-[#0077b6] dark:text-[#48cae4] flex items-center justify-center mx-auto">
                  <Upload className="w-4.5 h-4.5" />
                </div>
                <div className="text-sm font-medium text-slate-900 dark:text-slate-50">
                  Seret berkas Excel atau CSV ke sini, atau klik untuk memilih
                </div>
                <div className="text-xs text-slate-500 dark:text-slate-400">
                  Nama berkas bebas — mendukung <span className="font-data">.xlsx</span>,{' '}
                  <span className="font-data">.xlsm</span>, dan{' '}
                  <span className="font-data">.csv</span> dengan penyesuaian isi langsung di web.
                </div>
              </div>
            )}
          </div>

          {/* Panel Penyesuaian Isi Berkas */}
          {inspectData && activeSheet && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-[#0b0d11]/70 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowMapping((v) => !v)}
                className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-slate-100/70 dark:hover:bg-slate-800/40 cursor-pointer transition-colors"
              >
                <div className="flex items-center gap-2 min-w-0">
                  <SlidersHorizontal className="w-4 h-4 text-[#0077b6] dark:text-[#48cae4] shrink-0" />
                  <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Sesuaikan Isi Berkas
                  </span>
                  <span className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    · {inspectData.sheets.length} lembar · {activeSheet.headers.length} kolom terdeteksi
                  </span>
                </div>
                {showMapping ? (
                  <ChevronUp className="w-4 h-4 text-slate-400 shrink-0" />
                ) : (
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                )}
              </button>

              {showMapping && (
                <div className="px-4 pb-4 pt-3 border-t border-slate-200 dark:border-slate-800 space-y-4">
                  {inspectData.sheets.length > 1 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-slate-600 dark:text-slate-300">
                        Lembar (Sheet) yang Diimpor
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {inspectData.sheets.map((sh, idx) => {
                          const checked = selectedSheets.includes(sh.name);
                          return (
                            <label
                              key={sh.name}
                              onClick={() => {
                                setActiveSheetIdx(idx);
                                applyAutoMapping(inspectData, jenis, idx);
                              }}
                              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-xs cursor-pointer transition-colors ${
                                checked
                                  ? 'border-[#0077b6] dark:border-[#0096c7] bg-white dark:bg-[#12141a] text-slate-900 dark:text-slate-100'
                                  : 'border-slate-200 dark:border-slate-700 text-slate-400 dark:text-slate-500'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleSheetSelection(sh.name)}
                                className="accent-[#0077b6] dark:accent-[#0096c7]"
                              />
                              <span>{sh.name}</span>
                              {sh.detectedBulan && (
                                <span className="text-[10px] text-slate-400">
                                  ({BULAN_OPTIONS[sh.detectedBulan - 1]?.slice(0, 3)})
                                </span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {jenis !== 'billing' && (
                    <>
                      <div className="flex flex-wrap items-end gap-3">
                        <div>
                          <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                            Baris Judul Kolom
                          </label>
                          <select
                            value={headerRowOverride}
                            onChange={(e) => {
                              const next = e.target.value;
                              setHeaderRowOverride(next);
                              if (file) void inspectFile(file, next, false);
                            }}
                            className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#12141a] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0096c7]"
                          >
                            <option value="">
                              Otomatis (Baris {activeSheet.headerRow + 1})
                            </option>
                            {Array.from({ length: 15 }).map((_, i) => (
                              <option key={i} value={String(i)}>
                                Baris {i + 1}
                              </option>
                            ))}
                          </select>
                        </div>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 pb-1.5">
                          Cocokkan kolom berkas Anda dengan kolom sistem sebelum menampilkan pratinjau.
                        </p>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {(jenis === 'department' ? DEPT_MAP_FIELDS : LOG_MAP_FIELDS).map((field) => (
                          <div key={field.key}>
                            <label className="block text-[11px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                              {field.label}
                              {field.required && <span className="text-red-500 ml-0.5">*</span>}
                            </label>
                            <select
                              value={columnMapping[field.key] ?? ''}
                              onChange={(e) =>
                                setColumnMapping((prev) => ({ ...prev, [field.key]: e.target.value }))
                              }
                              className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#12141a] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0096c7]"
                            >
                              <option value="">— Tidak dipakai —</option>
                              {activeSheet.headers.map((h, idx) => (
                                <option key={`${idx}-${h}`} value={String(idx)}>
                                  {h} (Kolom {idx + 1})
                                </option>
                              ))}
                            </select>
                          </div>
                        ))}
                      </div>

                      {activeSheet.sampleRows.length > 0 && (
                        <div className="border border-slate-200 dark:border-slate-800 rounded-lg bg-white dark:bg-[#12141a] overflow-x-auto">
                          <table className="w-full text-[11px]">
                            <thead className="bg-slate-50 dark:bg-slate-900/70 text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                              <tr>
                                {activeSheet.headers.map((h, idx) => (
                                  <th key={idx} className="py-1.5 px-2.5 text-left font-medium whitespace-nowrap">
                                    {h}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                              {activeSheet.sampleRows.map((row, ri) => (
                                <tr key={ri}>
                                  {activeSheet.headers.map((_, ci) => (
                                    <td
                                      key={ci}
                                      className="py-1.5 px-2.5 text-slate-600 dark:text-slate-300 whitespace-nowrap max-w-[180px] truncate"
                                    >
                                      {row[ci] || '—'}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </>
                  )}

                  {jenis === 'billing' && (
                    <p className="text-xs text-slate-600 dark:text-slate-300">
                      Jika nama lembar tagihan belum mencantumkan bulan, pilih bulan secara manual pada kolom <strong>Bulan</strong> di bawah.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              {jenis !== 'department' && (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      Bulan
                    </label>
                    <select
                      value={bulanOverride}
                      onChange={(e) => setBulanOverride(e.target.value)}
                      className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b0d11] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0096c7]"
                    >
                      <option value="">Deteksi Otomatis</option>
                      {BULAN_OPTIONS.map((b, idx) => (
                        <option key={b} value={String(idx + 1)}>
                          {b}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                      Tahun Referensi
                    </label>
                    <input
                      type="number"
                      min={2000}
                      max={2100}
                      value={tahun}
                      onChange={(e) => setTahun(Number(e.target.value))}
                      className="w-28 px-3 py-2 text-xs font-data rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b0d11] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0096c7]"
                    />
                  </div>
                </>
              )}

              {jenis === 'log' && (
                <div>
                  <label className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    Unit Printer
                  </label>
                  <select
                    value={printerOverride}
                    onChange={(e) => setPrinterOverride(e.target.value)}
                    className="px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b0d11] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0096c7]"
                  >
                    <option value="">Deteksi Otomatis</option>
                    {meta.printers.map((p) => (
                      <option key={p.kode} value={p.kode}>
                        Printer {p.kode}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <div className="flex items-center gap-2">
              {(file || preview) && (
                <button
                  type="button"
                  onClick={resetPreview}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Reset
                </button>
              )}
              <MagneticButton
                type="submit"
                disabled={!file || loadingPreview}
                strength={0.2}
                maxOffset={6}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#48cae4] text-white cursor-pointer disabled:opacity-50 transition-colors"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                {loadingPreview ? 'Memproses...' : 'Tampilkan Pratinjau'}
              </MagneticButton>
            </div>
          </div>
        </form>
      </div>

      {/* Step 2: Preview Result */}
      {preview && (
        <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="p-5 sm:p-6 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div className="space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-[#0077b6] dark:text-[#48cae4]" />
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                  Pratinjau: {preview.fileName}
                </h3>
                {preview.printerKode && (
                  <span className="text-xs text-slate-500 dark:text-slate-400">
                    · Printer {preview.printerKode}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Periksa ringkasan baris berikut sebelum menyimpan ke sistem.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={dupMode}
                onChange={(e) => setDupMode(e.target.value as 'skip' | 'overwrite')}
                aria-label="Aturan data duplikat"
                className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b0d11] text-slate-800 dark:text-slate-100 focus:outline-none focus:border-[#0096c7]"
              >
                <option value="skip">Jika duplikat: Lewati</option>
                <option value="overwrite">Jika duplikat: Perbarui data</option>
              </select>
              <MagneticButton
                type="button"
                disabled={committing || preview.items.length === 0}
                onClick={handleCommit}
                strength={0.2}
                maxOffset={6}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#48cae4] text-white cursor-pointer disabled:opacity-50 transition-colors"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {committing ? 'Menyimpan...' : 'Simpan ke Sistem'}
              </MagneticButton>
            </div>
          </div>

          {/* Summary Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 dark:divide-slate-800 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-[#0b0d11]/60">
            <div className="px-5 py-3.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Total Dibaca
              </div>
              <div className="text-lg font-semibold font-data text-slate-900 dark:text-slate-50 mt-0.5 tabular-nums">
                <NumberTicker value={preview.summary.total} format="number" duration={450} />
              </div>
            </div>
            <div className="px-5 py-3.5">
              <div className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                Data Baru
              </div>
              <div className="text-lg font-semibold font-data text-emerald-700 dark:text-emerald-400 mt-0.5 tabular-nums">
                <NumberTicker value={preview.summary.baru} format="number" duration={450} />
              </div>
            </div>
            <div className="px-5 py-3.5">
              <div className="text-[11px] font-medium text-amber-700 dark:text-amber-400">
                Duplikat / Berbeda
              </div>
              <div className="text-lg font-semibold font-data text-amber-700 dark:text-amber-400 mt-0.5 tabular-nums">
                <NumberTicker value={preview.summary.ubah} format="number" duration={450} />
              </div>
            </div>
            <div className="px-5 py-3.5">
              <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                Identik (Dilewati)
              </div>
              <div className="text-lg font-semibold font-data text-slate-600 dark:text-slate-300 mt-0.5 tabular-nums">
                <NumberTicker value={preview.summary.sama} format="number" duration={450} />
              </div>
            </div>
          </div>

          {preview.catatan.length > 0 && (
            <div className="px-5 py-3 bg-amber-50/70 dark:bg-amber-950/30 border-b border-amber-200/70 dark:border-amber-900/50 text-xs text-amber-800 dark:text-amber-200 flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                {preview.catatan.map((c, i) => (
                  <div key={i}>{c}</div>
                ))}
              </div>
            </div>
          )}

          <div className="overflow-x-auto max-h-[400px] overflow-y-auto">
            <table className="w-full text-xs">
              {preview.jenis === 'department' && (
                <>
                  <thead className="bg-slate-50 dark:bg-[#0b0d11] text-slate-500 dark:text-slate-400 sticky top-0 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-5 text-left font-medium">ID Pengguna</th>
                      <th className="py-2.5 px-3 text-left font-medium">Nama</th>
                      <th className="py-2.5 px-3 text-left font-medium">Departemen Baru</th>
                      <th className="py-2.5 px-3 text-left font-medium">Departemen Lama</th>
                      <th className="py-2.5 px-5 text-left font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {preview.items.slice(0, 200).map((it, i) => (
                      <tr key={i} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                        <td className="py-2.5 px-5 font-data">{String(it.user_id)}</td>
                        <td className="py-2.5 px-3 text-slate-700 dark:text-slate-200">
                          {it.nama ? String(it.nama) : '-'}
                        </td>
                        <td className="py-2.5 px-3 font-medium">{String(it.department)}</td>
                        <td className="py-2.5 px-3 text-slate-500">
                          {it.dept_sebelumnya ? String(it.dept_sebelumnya) : '-'}
                        </td>
                        <td className={`py-2.5 px-5 ${statusClass(String(it.status))}`}>
                          {statusText(String(it.status))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </>
              )}

              {preview.jenis === 'log' && (
                <>
                  <thead className="bg-slate-50 dark:bg-[#0b0d11] text-slate-500 dark:text-slate-400 sticky top-0 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-4 text-left font-medium">Periode</th>
                      <th className="py-2.5 px-3 text-center font-medium">Printer</th>
                      <th className="py-2.5 px-3 text-left font-medium">ID</th>
                      <th className="py-2.5 px-3 text-left font-medium">Nama</th>
                      <th className="py-2.5 px-2.5 text-right font-medium">B&amp;W Copy</th>
                      <th className="py-2.5 px-2.5 text-right font-medium">B&amp;W Print</th>
                      <th className="py-2.5 px-2.5 text-right font-medium">Col Copy</th>
                      <th className="py-2.5 px-2.5 text-right font-medium">Col Print</th>
                      <th className="py-2.5 px-4 text-left font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {preview.items.slice(0, 200).map((it, i) => (
                      <tr key={i} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                        <td className="py-2.5 px-4 whitespace-nowrap">
                          {namaBulan(Number(it.bulan)).slice(0, 3)} {String(it.tahun)}
                        </td>
                        <td className="py-2.5 px-3 text-center font-data font-semibold">
                          {String(it.printer_kode)}
                        </td>
                        <td className="py-2.5 px-3 font-data">{String(it.user_id)}</td>
                        <td className="py-2.5 px-3">{String(it.nama)}</td>
                        <td className="py-2.5 px-2.5 text-right font-data tabular-nums">
                          {fmtAngka(Number(it.bw_copy))}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-data tabular-nums">
                          {fmtAngka(Number(it.bw_print))}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-data tabular-nums">
                          {fmtAngka(Number(it.color_copy))}
                        </td>
                        <td className="py-2.5 px-2.5 text-right font-data tabular-nums">
                          {fmtAngka(Number(it.color_print))}
                        </td>
                        <td className={`py-2.5 px-4 whitespace-nowrap ${statusClass(String(it.status))}`}>
                          {statusText(String(it.status))}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </>
              )}

              {preview.jenis === 'billing' && (
                <>
                  <thead className="bg-slate-50 dark:bg-[#0b0d11] text-slate-500 dark:text-slate-400 sticky top-0 border-b border-slate-200 dark:border-slate-800">
                    <tr>
                      <th className="py-2.5 px-5 text-left font-medium">Periode</th>
                      <th className="py-2.5 px-3 text-left font-medium">Nama Sheet</th>
                      <th className="py-2.5 px-3 text-right font-medium">Unit</th>
                      <th className="py-2.5 px-3 text-right font-medium">MOP B&amp;W</th>
                      <th className="py-2.5 px-3 text-right font-medium">MOP Color</th>
                      <th className="py-2.5 px-3 text-right font-medium">Est. Total</th>
                      <th className="py-2.5 px-3 text-right font-medium">Excel Total</th>
                      <th className="py-2.5 px-5 text-left font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                    {preview.items.map((it, i) => (
                      <tr key={i} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                        <td className="py-3 px-5 font-medium whitespace-nowrap">
                          {namaBulan(Number(it.bulan))} {String(it.tahun)}
                        </td>
                        <td className="py-3 px-3 text-slate-500">{String(it.nama_sheet)}</td>
                        <td className="py-3 px-3 text-right font-data tabular-nums">
                          {Array.isArray(it.mesin) ? it.mesin.length : 0}
                        </td>
                        <td className="py-3 px-3 text-right font-data tabular-nums">
                          {fmtAngka(Number(it.mop_bw_preview))}
                        </td>
                        <td className="py-3 px-3 text-right font-data tabular-nums">
                          {fmtAngka(Number(it.mop_color_preview))}
                        </td>
                        <td className="py-3 px-3 text-right font-data font-semibold tabular-nums">
                          {it.terisi ? fmtRp(Number(it.total_preview)) : '-'}
                        </td>
                        <td className="py-3 px-3 text-right font-data text-slate-500 tabular-nums">
                          {it.excel_gran_total !== null && it.excel_gran_total !== undefined
                            ? fmtRp(Number(it.excel_gran_total))
                            : '-'}
                        </td>
                        <td className={`py-3 px-5 ${statusClass(String(it.status))}`}>
                          {it.status === 'kosong'
                            ? 'Kosong (dilewati)'
                            : it.status === 'baru'
                            ? 'Baru'
                            : 'Sudah Ada'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </>
              )}
            </table>
          </div>
          {preview.items.length > 200 && (
            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
              Menampilkan 200 baris pertama dari total {preview.items.length} baris. Seluruh baris
              tetap akan diproses saat penyimpanan.
            </div>
          )}
        </div>
      )}

      {/* Import History */}
      <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
            Riwayat Impor
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Daftar berkas yang pernah diproses ke dalam sistem.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50/80 dark:bg-[#0b0d11] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-5 text-left font-medium">Waktu</th>
                <th className="py-2.5 px-3 text-left font-medium">Jenis</th>
                <th className="py-2.5 px-3 text-left font-medium">Nama Berkas</th>
                <th className="py-2.5 px-2.5 text-right font-medium">Baru</th>
                <th className="py-2.5 px-2.5 text-right font-medium">Diperbarui</th>
                <th className="py-2.5 px-2.5 text-right font-medium">Dilewati</th>
                <th className="py-2.5 px-5 text-left font-medium">Oleh</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {history.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 text-center text-slate-400">
                    Belum ada riwayat impor data.
                  </td>
                </tr>
              ) : (
                history.map((h) => (
                  <tr key={h.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                    <td className="py-2.5 px-5 font-data text-slate-500 dark:text-slate-400 whitespace-nowrap tabular-nums">
                      {fmtWaktu(h.created_at)}
                    </td>
                    <td className="py-2.5 px-3 font-medium capitalize text-slate-700 dark:text-slate-300">
                      {h.jenis}
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">
                      {h.nama_file}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-data text-emerald-700 dark:text-emerald-400 font-medium tabular-nums">
                      {h.jumlah_baru}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-data text-amber-700 dark:text-amber-400 font-medium tabular-nums">
                      {h.jumlah_update}
                    </td>
                    <td className="py-2.5 px-2.5 text-right font-data text-slate-500 tabular-nums">
                      {h.jumlah_lewat}
                    </td>
                    <td className="py-2.5 px-5 text-slate-500 dark:text-slate-400">{h.oleh_user}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
