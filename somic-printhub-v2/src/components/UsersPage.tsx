import React, { useEffect, useState } from 'react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  Cell,
} from 'recharts';
import {
  Search,
  Plus,
  Pencil,
  Trash2,
  Download,
  ArrowUpDown,
  ClipboardPlus,
  ArrowUpRight,
} from 'lucide-react';
import { apiDownload, apiRequest } from '../lib/api';
import {
  BULAN_LIST,
  fmtAngka,
  fmtRp,
  getPrinterColor,
  initialsFromName,
  namaBulan,
} from '../lib/format';
import { ConfirmModal, Drawer, Modal, Skeleton } from './Ui';
import { MagneticButton, NumberTicker } from './MotionControls';
import type { MetaResponse, UserAnalysisResponse, UserListRow } from '../types';

const FIELD_CLASS =
  'w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0b0d11] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#0096c7] focus:outline-none transition-colors disabled:opacity-50';

export function UsersPage({
  meta,
  tahun,
  bulan,
  darkMode,
  isAdmin,
  refreshKey,
  onOpenIndividual,
  onDataChanged,
  toast,
}: {
  meta: MetaResponse;
  tahun: number | null;
  bulan: number | null;
  darkMode: boolean;
  isAdmin: boolean;
  refreshKey: number;
  onOpenIndividual: (userId: string) => void;
  onDataChanged: () => void;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) {
  const [search, setSearch] = useState('');
  const [dept, setDept] = useState('ALL');
  const [sort, setSort] = useState<'user_id' | 'nama' | 'department' | 'total'>('total');
  const [dir, setDir] = useState<'asc' | 'desc'>('desc');
  const [rows, setRows] = useState<UserListRow[]>([]);
  const [totalAll, setTotalAll] = useState(0);
  const [loading, setLoading] = useState(false);

  const [drawerUser, setDrawerUser] = useState<UserListRow | null>(null);
  const [drawerData, setDrawerData] = useState<UserAnalysisResponse | null>(null);
  const [drawerLoading, setDrawerLoading] = useState(false);

  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [editingEmp, setEditingEmp] = useState<UserListRow | null>(null);
  const [empForm, setEmpForm] = useState({ user_id: '', nama: '', department_id: '' });
  const [savingEmp, setSavingEmp] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<UserListRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const [logModalOpen, setLogModalOpen] = useState(false);
  const [logForm, setLogForm] = useState({
    tahun: tahun || new Date().getFullYear(),
    bulan: bulan || new Date().getMonth() + 1,
    printer_kode: meta.printers[0]?.kode || 'A',
    user_id: '',
    nama: '',
    bw_copy: 0,
    bw_print: 0,
    color_copy: 0,
    color_print: 0,
  });
  const [savingLog, setSavingLog] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const qs = new URLSearchParams({
      tahun: String(tahun || 0),
      bulan: String(bulan || 0),
      dept,
      search,
      sort,
      dir,
    });
    apiRequest<{ totalAll: number; rows: UserListRow[] }>(`/api/users?${qs.toString()}`)
      .then((res) => {
        if (!cancelled) {
          setRows(res.rows);
          setTotalAll(res.totalAll);
        }
      })
      .catch((err) => {
        if (!cancelled)
          toast(err instanceof Error ? err.message : 'Gagal memuat daftar karyawan.', 'error');
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tahun, bulan, dept, search, sort, dir, refreshKey, toast]);

  useEffect(() => {
    if (!drawerUser) {
      setDrawerData(null);
      return;
    }
    let cancelled = false;
    setDrawerLoading(true);
    const qs = new URLSearchParams({
      tahun: String(tahun || 0),
      bulan: String(bulan || 0),
      printer: 'ALL',
      metrics: 'bw_copy,color_copy,bw_print,color_print',
    });
    apiRequest<UserAnalysisResponse>(
      `/api/users/${encodeURIComponent(drawerUser.user_id)}/analysis?${qs.toString()}`
    )
      .then((res) => {
        if (!cancelled) setDrawerData(res);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setDrawerLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [drawerUser, tahun, bulan, refreshKey]);

  const maxRowTotal = Math.max(...rows.map((r) => r.total), 1);

  function toggleSort(col: typeof sort) {
    if (sort === col) setDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSort(col);
      setDir(col === 'total' ? 'desc' : 'asc');
    }
  }

  function openAddEmp() {
    setEditingEmp(null);
    setEmpForm({ user_id: '', nama: '', department_id: '' });
    setEmpModalOpen(true);
  }

  function openEditEmp(row: UserListRow) {
    setEditingEmp(row);
    setEmpForm({
      user_id: row.user_id,
      nama: row.nama,
      department_id: row.department_id ? String(row.department_id) : '',
    });
    setEmpModalOpen(true);
  }

  function openAddLog(row?: UserListRow) {
    setLogForm({
      tahun: tahun || new Date().getFullYear(),
      bulan: bulan || new Date().getMonth() + 1,
      printer_kode: meta.printers[0]?.kode || 'A',
      user_id: row?.user_id || '',
      nama: row?.nama || '',
      bw_copy: 0,
      bw_print: 0,
      color_copy: 0,
      color_print: 0,
    });
    setLogModalOpen(true);
  }

  async function saveEmployee(e: React.FormEvent) {
    e.preventDefault();
    setSavingEmp(true);
    try {
      const payload = {
        user_id: empForm.user_id,
        nama: empForm.nama,
        department_id: empForm.department_id ? Number(empForm.department_id) : null,
      };
      if (editingEmp) {
        await apiRequest(`/api/employees/${encodeURIComponent(editingEmp.user_id)}`, {
          method: 'PUT',
          body: JSON.stringify({
            nama: payload.nama,
            department_id: payload.department_id,
            aktif: true,
          }),
        });
        toast('Data karyawan diperbarui.', 'success');
      } else {
        await apiRequest('/api/employees', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        toast('Karyawan baru ditambahkan.', 'success');
      }
      setEmpModalOpen(false);
      onDataChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan karyawan.', 'error');
    } finally {
      setSavingEmp(false);
    }
  }

  async function confirmDeleteEmp() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await apiRequest(`/api/employees/${encodeURIComponent(deleteTarget.user_id)}`, {
        method: 'DELETE',
      });
      toast(`Karyawan '${deleteTarget.nama}' dihapus.`, 'success');
      if (drawerUser?.user_id === deleteTarget.user_id) setDrawerUser(null);
      setDeleteTarget(null);
      onDataChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menghapus karyawan.', 'error');
    } finally {
      setDeleting(false);
    }
  }

  async function saveManualLog(e: React.FormEvent) {
    e.preventDefault();
    setSavingLog(true);
    try {
      await apiRequest('/api/usage-logs', {
        method: 'POST',
        body: JSON.stringify({
          tahun: Number(logForm.tahun),
          bulan: Number(logForm.bulan),
          printer_kode: logForm.printer_kode,
          user_id: logForm.user_id,
          nama: logForm.nama,
          bw_copy: Number(logForm.bw_copy) || 0,
          bw_print: Number(logForm.bw_print) || 0,
          color_copy: Number(logForm.color_copy) || 0,
          color_print: Number(logForm.color_print) || 0,
        }),
      });
      toast('Catatan pemakaian berhasil disimpan.', 'success');
      setLogModalOpen(false);
      onDataChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan catatan.', 'error');
    } finally {
      setSavingLog(false);
    }
  }

  async function handleExportXlsx() {
    try {
      const qs = new URLSearchParams({
        tahun: String(tahun || 0),
        bulan: String(bulan || 0),
        dept,
      });
      await apiDownload(`/api/export/users?${qs.toString()}`, 'Daftar_Karyawan_Printer.xlsx');
      toast('Berkas Excel berhasil diunduh.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengekspor Excel.', 'error');
    }
  }

  const deptList = [
    'ALL',
    ...meta.departments.map((d) => d.nama),
    ...(meta.hasUnknownDept ? ['Tidak Diketahui'] : []),
  ];

  const activeTotal = rows.reduce((s, r) => s + r.total, 0);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
            Karyawan
          </h2>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            {fmtAngka(rows.length)} dari {fmtAngka(totalAll)} terdaftar · Total{' '}
            {fmtAngka(activeTotal)} klik pada {tahun && bulan ? `${namaBulan(bulan)} ${tahun}` : 'periode terpilih'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleExportXlsx}
            className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Ekspor Excel
          </button>
          {isAdmin && (
            <>
              <button
                type="button"
                onClick={() => openAddLog()}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                <ClipboardPlus className="w-3.5 h-3.5" />
                Catat Log
              </button>
              <MagneticButton
                type="button"
                onClick={openAddEmp}
                strength={0.14}
                maxOffset={4}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#0077b6] text-white cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah Karyawan
              </MagneticButton>
            </>
          )}
        </div>
      </div>

      {/* Filter Bar */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cari nama atau ID pengguna..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#0096c7] focus:outline-none"
          />
        </div>
        <select
          value={dept}
          onChange={(e) => setDept(e.target.value)}
          aria-label="Filter departemen"
          className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-700 dark:text-slate-200 cursor-pointer"
        >
          {deptList.map((d) => (
            <option key={d} value={d}>
              {d === 'ALL' ? 'Semua Departemen' : d}
            </option>
          ))}
        </select>
      </div>

      {/* High-Density Hairline Table */}
      <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 text-[11px] uppercase tracking-[0.04em] text-slate-500 dark:text-slate-400">
              <tr>
                <th className="py-2.5 px-5 text-left font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('nama')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    Nama Karyawan <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-left font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('user_id')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    ID <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-left font-medium">
                  <button
                    type="button"
                    onClick={() => toggleSort('department')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    Departemen <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                <th className="py-2.5 px-3 text-right font-medium">B&amp;W</th>
                <th className="py-2.5 px-3 text-right font-medium">Color</th>
                <th className="py-2.5 px-3 text-right font-medium w-48">
                  <button
                    type="button"
                    onClick={() => toggleSort('total')}
                    className="inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                  >
                    Total Klik <ArrowUpDown className="w-3 h-3" />
                  </button>
                </th>
                {isAdmin && <th className="py-2.5 px-5 text-right font-medium w-28">Aksi</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
              {loading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i}>
                    <td colSpan={isAdmin ? 7 : 6} className="px-5 py-3">
                      <Skeleton className="h-5 w-full" />
                    </td>
                  </tr>
                ))
              ) : rows.length === 0 ? (
                <tr>
                  <td colSpan={isAdmin ? 7 : 6} className="py-12 text-center text-slate-500">
                    Tidak ada karyawan yang sesuai dengan filter.
                  </td>
                </tr>
              ) : (
                rows.map((r) => (
                  <tr
                    key={r.user_id}
                    onClick={() => setDrawerUser(r)}
                    className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                  >
                    <td className="py-3 px-5">
                      <div className="flex items-center gap-3">
                        <div className="w-7 h-7 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-[11px] font-semibold flex items-center justify-center shrink-0">
                          {initialsFromName(r.nama)}
                        </div>
                        <span className="font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                          {r.nama}
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-3 font-data text-slate-500 dark:text-slate-400">
                      {r.user_id}
                    </td>
                    <td className="py-3 px-3 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      {r.department}
                    </td>
                    <td className="py-3 px-3 text-right font-data text-slate-600 dark:text-slate-400">
                      {fmtAngka(r.bw_copy + r.bw_print)}
                    </td>
                    <td className="py-3 px-3 text-right font-data text-slate-600 dark:text-slate-400">
                      {fmtAngka(r.color_copy + r.color_print)}
                    </td>
                    <td className="py-3 px-3">
                      <div className="flex items-center justify-end gap-3">
                        <div className="hidden sm:block w-20 h-1 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                          <div
                            className="h-full rounded-full bg-[#0096c7] dark:bg-[#48cae4]"
                            style={{ width: `${(r.total / maxRowTotal) * 100}%` }}
                          />
                        </div>
                        <span className="font-semibold font-data text-slate-900 dark:text-slate-100 w-14 text-right">
                          {fmtAngka(r.total)}
                        </span>
                      </div>
                    </td>
                    {isAdmin && (
                      <td
                        className="py-3 px-5 text-right"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={() => openAddLog(r)}
                            title="Catat log"
                            className="p-1.5 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <ClipboardPlus className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditEmp(r)}
                            title="Ubah"
                            className="p-1.5 rounded-md text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(r)}
                            title="Hapus"
                            className="p-1.5 rounded-md text-slate-400 hover:text-rose-600 dark:hover:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
        <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 flex items-center justify-between gap-2">
          <span>
            Menampilkan {fmtAngka(rows.length)} dari {fmtAngka(totalAll)} karyawan
          </span>
          <span className="hidden sm:inline">Pilih baris untuk melihat rincian cepat</span>
        </div>
      </div>

      {/* Quick Detail Drawer */}
      <Drawer
        open={Boolean(drawerUser)}
        title={drawerUser?.nama || ''}
        subtitle={drawerUser ? `ID ${drawerUser.user_id} · ${drawerUser.department}` : ''}
        onClose={() => setDrawerUser(null)}
      >
        {drawerLoading || !drawerData ? (
          <div className="space-y-4">
            <Skeleton className="h-24 w-full rounded-lg" />
            <Skeleton className="h-48 w-full rounded-lg" />
          </div>
        ) : (
          <div className="space-y-6">
            <div className="grid grid-cols-2 border border-slate-200 dark:border-slate-800 rounded-lg divide-x divide-slate-200 dark:divide-slate-800">
              <div className="p-4">
                <div className="text-[11px] uppercase tracking-[0.05em] text-slate-500">
                  Total Klik
                </div>
                <div className="mt-1.5 text-xl font-bold font-data text-slate-900 dark:text-white">
                  <NumberTicker value={drawerData.totalKlik} format="number" />
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">
                  {namaBulan(bulan)} {tahun}
                </div>
              </div>
              <div className="p-4">
                <div className="text-[11px] uppercase tracking-[0.05em] text-slate-500">
                  Nilai Bruto
                </div>
                <div className="mt-1.5 text-xl font-bold font-data text-slate-900 dark:text-white">
                  <NumberTicker value={drawerData.estimasiBiaya} format="currency" />
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500">Sebelum potongan kuota</div>
              </div>
            </div>

            <div>
              <h4 className="text-xs font-semibold text-slate-900 dark:text-white mb-3">
                Distribusi per Unit
              </h4>
              <div className="h-[190px]">
                <ResponsiveContainer width="100%" height={190}>
                  <BarChart data={drawerData.perPrinter}>
                    <XAxis
                      dataKey="label"
                      tick={{ fill: darkMode ? '#94a3b8' : '#64748b', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: darkMode ? '#94a3b8' : '#64748b', fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                      tickFormatter={(v) => fmtAngka(v)}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: darkMode ? '#12141a' : '#fff',
                        borderColor: darkMode ? '#1e293b' : '#e2e8f0',
                        borderRadius: 8,
                        fontSize: 12,
                      }}
                      formatter={(val) => [`${fmtAngka(Number(val))} klik`, 'Pemakaian']}
                    />
                    <Bar dataKey="total" radius={[4, 4, 0, 0]} maxBarSize={44}>
                      {drawerData.perPrinter.map((p, idx) => (
                        <Cell key={p.kode} fill={getPrinterColor(p.kode, idx, darkMode)} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="border-t border-slate-200 dark:border-slate-800 pt-4 divide-y divide-slate-200/70 dark:divide-slate-800/70">
              {drawerData.perJenis.map((j) => (
                <div key={j.key} className="flex items-center justify-between text-xs py-2.5">
                  <span className="text-slate-600 dark:text-slate-400">{j.label}</span>
                  <span className="font-data font-medium text-slate-900 dark:text-slate-100">
                    {fmtAngka(j.jumlah)} klik · {fmtRp(j.rp)}
                  </span>
                </div>
              ))}
            </div>

            <MagneticButton
              type="button"
              onClick={() => {
                const uid = drawerData.user.user_id;
                setDrawerUser(null);
                onOpenIndividual(uid);
              }}
              strength={0.14}
              maxOffset={4}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#0077b6] text-white cursor-pointer"
            >
              <span>Buka Analisis Lengkap</span>
              <ArrowUpRight className="w-3.5 h-3.5" />
            </MagneticButton>
          </div>
        )}
      </Drawer>

      {/* Modals */}
      <Modal
        open={empModalOpen}
        title={editingEmp ? 'Ubah Data Karyawan' : 'Tambah Karyawan'}
        onClose={() => setEmpModalOpen(false)}
      >
        <form onSubmit={saveEmployee} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              ID Pengguna
            </label>
            <input
              type="text"
              required
              disabled={Boolean(editingEmp)}
              value={empForm.user_id}
              onChange={(e) => setEmpForm({ ...empForm, user_id: e.target.value })}
              className={`${FIELD_CLASS} font-data`}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Nama Lengkap
            </label>
            <input
              type="text"
              required
              value={empForm.nama}
              onChange={(e) => setEmpForm({ ...empForm, nama: e.target.value })}
              className={FIELD_CLASS}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Departemen
            </label>
            <select
              value={empForm.department_id}
              onChange={(e) => setEmpForm({ ...empForm, department_id: e.target.value })}
              className={FIELD_CLASS}
            >
              <option value="">Tanpa Departemen</option>
              {meta.departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.nama}
                </option>
              ))}
            </select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setEmpModalOpen(false)}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={savingEmp}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] text-white cursor-pointer disabled:opacity-50"
            >
              {savingEmp ? 'Menyimpan...' : 'Simpan'}
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={logModalOpen}
        title="Catat Pemakaian Manual"
        description="Data dengan kombinasi tahun, bulan, unit, dan ID yang sama akan diperbarui."
        onClose={() => setLogModalOpen(false)}
      >
        <form onSubmit={saveManualLog} className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">Tahun</label>
              <input
                type="number"
                required
                value={logForm.tahun}
                onChange={(e) => setLogForm({ ...logForm, tahun: Number(e.target.value) })}
                className={`${FIELD_CLASS} font-data`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Bulan</label>
              <select
                value={logForm.bulan}
                onChange={(e) => setLogForm({ ...logForm, bulan: Number(e.target.value) })}
                className={FIELD_CLASS}
              >
                {BULAN_LIST.map((b, i) => (
                  <option key={b} value={i + 1}>
                    {b}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Unit</label>
              <select
                value={logForm.printer_kode}
                onChange={(e) => setLogForm({ ...logForm, printer_kode: e.target.value })}
                className={FIELD_CLASS}
              >
                {meta.printers.map((p) => (
                  <option key={p.kode} value={p.kode}>
                    Printer {p.kode}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium mb-1">ID Pengguna</label>
              <input
                type="text"
                required
                value={logForm.user_id}
                onChange={(e) => setLogForm({ ...logForm, user_id: e.target.value })}
                className={`${FIELD_CLASS} font-data`}
              />
            </div>
            <div>
              <label className="block text-xs font-medium mb-1">Nama (opsional)</label>
              <input
                type="text"
                value={logForm.nama}
                onChange={(e) => setLogForm({ ...logForm, nama: e.target.value })}
                className={FIELD_CLASS}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {(
              [
                ['bw_copy', 'B&W Copy'],
                ['bw_print', 'B&W Print'],
                ['color_copy', 'Color Copy'],
                ['color_print', 'Color Print'],
              ] as const
            ).map(([key, label]) => (
              <div key={key}>
                <label className="block text-xs font-medium mb-1">{label}</label>
                <input
                  type="number"
                  min={0}
                  value={logForm[key]}
                  onChange={(e) => setLogForm({ ...logForm, [key]: Number(e.target.value) })}
                  className={`${FIELD_CLASS} font-data text-right`}
                />
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setLogModalOpen(false)}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={savingLog}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] text-white cursor-pointer disabled:opacity-50"
            >
              {savingLog ? 'Menyimpan...' : 'Simpan'}
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(deleteTarget)}
        title="Hapus Karyawan?"
        message={`Data '${deleteTarget?.nama}' (ID ${deleteTarget?.user_id}) beserta seluruh riwayat pemakaian akan dihapus permanen.`}
        loading={deleting}
        onConfirm={confirmDeleteEmp}
        onClose={() => setDeleteTarget(null)}
      />
    </div>
  );
}
