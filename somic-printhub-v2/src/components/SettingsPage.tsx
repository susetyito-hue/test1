import React, { useEffect, useState } from 'react';
import {
  Plus,
  Pencil,
  Trash2,
  Download,
  RotateCcw,
  Database,
  KeyRound,
  Receipt,
  Building2,
  Printer,
  ShieldCheck,
  HardDriveDownload,
  CheckCircle2,
} from 'lucide-react';
import { apiDownload, apiRequest } from '../lib/api';
import { initialsFromName } from '../lib/format';
import { ConfirmModal, Modal } from './Ui';
import { MagneticButton } from './MotionControls';
import type {
  AppUserRow,
  AuthUser,
  BiayaConfig,
  DepartmentRow,
  MetaResponse,
  PrinterRow,
  UserRole,
} from '../types';

type TabKey = 'biaya' | 'dept' | 'printer' | 'akun' | 'backup';

const NAV_TABS: Array<{
  key: TabKey;
  label: string;
  desc: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { key: 'biaya', label: 'Tarif & Kuota', desc: 'Harga klik, rental & PPN', icon: Receipt },
  { key: 'dept', label: 'Departemen', desc: 'Unit kerja & divisi', icon: Building2 },
  { key: 'printer', label: 'Unit Printer', desc: 'Daftar perangkat & lokasi', icon: Printer },
  { key: 'akun', label: 'Pengguna & Akses', desc: 'Peran akun & kata sandi', icon: ShieldCheck },
  {
    key: 'backup',
    label: 'Sistem & Cadangan',
    desc: 'Backup data & instalasi jaringan',
    icon: HardDriveDownload,
  },
];

const INPUT_CLASS =
  'w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b0d11] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#0096c7] transition-colors disabled:opacity-50';

export function SettingsPage({
  meta,
  currentUser,
  refreshKey,
  onDataChanged,
  onSeedDemo,
  toast,
}: {
  meta: MetaResponse;
  currentUser: AuthUser;
  refreshKey: number;
  onDataChanged: () => void;
  onSeedDemo: () => Promise<void>;
  toast: (msg: string, type?: 'success' | 'error' | 'info') => void;
}) {
  const [tab, setTab] = useState<TabKey>('biaya');

  // --- Biaya ---
  const [biaya, setBiaya] = useState<BiayaConfig>(meta.settings);
  const [savingBiaya, setSavingBiaya] = useState(false);

  // --- Departments ---
  const [deptModal, setDeptModal] = useState(false);
  const [editDept, setEditDept] = useState<DepartmentRow | null>(null);
  const [deptForm, setDeptForm] = useState({ nama: '', keterangan: '' });
  const [delDept, setDelDept] = useState<DepartmentRow | null>(null);

  // --- Printers ---
  const [printerModal, setPrinterModal] = useState(false);
  const [editPrinter, setEditPrinter] = useState<PrinterRow | null>(null);
  const [printerForm, setPrinterForm] = useState({
    kode: '',
    model: '',
    equipment: '',
    serial: '',
    lokasi: '',
    urutan: 1,
  });
  const [delPrinter, setDelPrinter] = useState<PrinterRow | null>(null);

  // --- Accounts ---
  const [accounts, setAccounts] = useState<AppUserRow[]>([]);
  const [acctModal, setAcctModal] = useState(false);
  const [editAcct, setEditAcct] = useState<AppUserRow | null>(null);
  const [acctForm, setAcctForm] = useState({
    username: '',
    nama: '',
    role: 'viewer' as UserRole,
    password: '',
    aktif: true,
  });
  const [delAcct, setDelAcct] = useState<AppUserRow | null>(null);

  // --- Change own password ---
  const [pwForm, setPwForm] = useState({ oldPassword: '', newPassword: '' });

  // --- Clear data confirm ---
  const [clearModal, setClearModal] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setBiaya(meta.settings);
  }, [meta.settings]);

  useEffect(() => {
    if (tab === 'akun') {
      apiRequest<{ rows: AppUserRow[] }>('/api/app-users')
        .then((res) => setAccounts(res.rows))
        .catch(() => {});
    }
  }, [tab, refreshKey]);

  async function saveBiaya(e: React.FormEvent) {
    e.preventDefault();
    setSavingBiaya(true);
    try {
      await apiRequest('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          tarif_bw: Number(biaya.tarif_bw),
          tarif_color: Number(biaya.tarif_color),
          kuota_bw: Number(biaya.kuota_bw),
          kuota_color: Number(biaya.kuota_color),
          rental: Number(biaya.rental),
          ppn: Number(biaya.ppn),
        }),
      });
      toast('Pengaturan biaya berhasil disimpan', 'success');
      onDataChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan pengaturan', 'error');
    } finally {
      setSavingBiaya(false);
    }
  }

  async function resetBiaya() {
    try {
      const res = await apiRequest<{ settings: BiayaConfig }>('/api/settings/reset', {
        method: 'POST',
      });
      setBiaya(res.settings);
      toast('Tarif & kuota dikembalikan ke bawaan awal', 'success');
      onDataChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mereset pengaturan', 'error');
    }
  }

  async function saveDept(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editDept) {
        await apiRequest(`/api/departments/${editDept.id}`, {
          method: 'PUT',
          body: JSON.stringify(deptForm),
        });
        toast('Departemen diperbarui', 'success');
      } else {
        await apiRequest('/api/departments', {
          method: 'POST',
          body: JSON.stringify(deptForm),
        });
        toast('Departemen baru ditambahkan', 'success');
      }
      setDeptModal(false);
      onDataChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan departemen', 'error');
    }
  }

  async function confirmDeleteDept() {
    if (!delDept) return;
    setBusy(true);
    try {
      await apiRequest(`/api/departments/${delDept.id}`, { method: 'DELETE' });
      toast(`Departemen '${delDept.nama}' dihapus`, 'success');
      setDelDept(null);
      onDataChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menghapus departemen', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function savePrinter(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editPrinter) {
        await apiRequest(`/api/printers/${encodeURIComponent(editPrinter.kode)}`, {
          method: 'PUT',
          body: JSON.stringify({
            model: printerForm.model,
            equipment: printerForm.equipment,
            serial: printerForm.serial,
            lokasi: printerForm.lokasi,
            urutan: Number(printerForm.urutan),
            aktif: true,
          }),
        });
        toast('Data unit printer berhasil diperbarui.', 'success');
      } else {
        await apiRequest('/api/printers', {
          method: 'POST',
          body: JSON.stringify({
            ...printerForm,
            urutan: Number(printerForm.urutan),
          }),
        });
        toast('Unit printer baru berhasil ditambahkan.', 'success');
      }
      setPrinterModal(false);
      onDataChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan printer', 'error');
    }
  }

  async function confirmDeletePrinter() {
    if (!delPrinter) return;
    setBusy(true);
    try {
      await apiRequest(`/api/printers/${encodeURIComponent(delPrinter.kode)}`, {
        method: 'DELETE',
      });
      toast(`Printer '${delPrinter.kode}' dihapus`, 'success');
      setDelPrinter(null);
      onDataChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menghapus printer', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function saveAccount(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editAcct) {
        await apiRequest(`/api/app-users/${editAcct.id}`, {
          method: 'PUT',
          body: JSON.stringify({
            nama: acctForm.nama,
            role: acctForm.role,
            aktif: acctForm.aktif,
            password: acctForm.password,
          }),
        });
        toast('Akun diperbarui', 'success');
      } else {
        await apiRequest('/api/app-users', {
          method: 'POST',
          body: JSON.stringify({
            username: acctForm.username,
            nama: acctForm.nama,
            role: acctForm.role,
            password: acctForm.password,
          }),
        });
        toast('Akun baru berhasil dibuat', 'success');
      }
      setAcctModal(false);
      const res = await apiRequest<{ rows: AppUserRow[] }>('/api/app-users');
      setAccounts(res.rows);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menyimpan akun', 'error');
    }
  }

  async function confirmDeleteAccount() {
    if (!delAcct) return;
    setBusy(true);
    try {
      await apiRequest(`/api/app-users/${delAcct.id}`, { method: 'DELETE' });
      toast(`Akun '${delAcct.username}' dihapus`, 'success');
      setDelAcct(null);
      const res = await apiRequest<{ rows: AppUserRow[] }>('/api/app-users');
      setAccounts(res.rows);
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal menghapus akun', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleChangePw(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify(pwForm),
      });
      setPwForm({ oldPassword: '', newPassword: '' });
      toast('Kata sandi Anda berhasil diperbarui.', 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal memperbarui kata sandi.', 'error');
    }
  }

  async function handleBackup(type: 'sql' | 'json') {
    try {
      await apiDownload(`/api/backup/${type}`, `backup_fleetprint.${type}`);
      toast(`Cadangan .${type} berhasil diunduh`, 'success');
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengunduh backup', 'error');
    }
  }

  async function handleClearAllData() {
    setBusy(true);
    try {
      await apiRequest('/api/dev/clear-data', { method: 'POST' });
      setClearModal(false);
      toast('Semua data transaksi & karyawan berhasil dikosongkan', 'success');
      onDataChanged();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengosongkan data', 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
          Pengaturan
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Kelola tarif cetak, master departemen, unit printer, hak akses, dan cadangan data.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Vertical Sub-Navigation (Desktop) / Horizontal Tabs (Mobile) */}
        <nav
          aria-label="Menu pengaturan"
          className="lg:col-span-3 bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg p-1.5 flex lg:flex-col gap-1 overflow-x-auto"
        >
          {NAV_TABS.map((item) => {
            const active = tab === item.key;
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setTab(item.key)}
                className={`flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-left transition-colors cursor-pointer shrink-0 lg:w-full ${
                  active
                    ? 'bg-[#0077b6]/8 dark:bg-[#0096c7]/15 text-[#0077b6] dark:text-[#48cae4]'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-900/50 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <div className="min-w-0">
                  <div className="text-xs font-medium whitespace-nowrap">{item.label}</div>
                  <div className="hidden lg:block text-[11px] opacity-70 truncate">{item.desc}</div>
                </div>
              </button>
            );
          })}
        </nav>

      {/* Content Area */}
      <div className="lg:col-span-9 min-w-0">
        {/* TAB: TARIF & KUOTA */}
        {tab === 'biaya' && (
          <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                Tarif &amp; Kuota Standar
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Acuan perhitungan estimasi biaya pada Ringkasan serta default saat mencatat tagihan baru.
              </p>
            </div>
            <form onSubmit={saveBiaya} className="p-6 space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {(
                  [
                    ['tarif_bw', 'Tarif B&W (Rp / klik)'],
                    ['tarif_color', 'Tarif Color (Rp / klik)'],
                    ['kuota_bw', 'Kuota Gratis B&W (klik / bulan)'],
                    ['kuota_color', 'Kuota Gratis Color (klik / bulan)'],
                    ['rental', 'Sewa Rental Tetap (Rp / bulan)'],
                    ['ppn', 'PPN (%)'],
                  ] as const
                ).map(([key, label]) => (
                  <div key={key}>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                      {label}
                    </label>
                    <input
                      type="number"
                      min={0}
                      step={key === 'ppn' ? '0.1' : '1'}
                      value={biaya[key]}
                      onChange={(e) => setBiaya({ ...biaya, [key]: Number(e.target.value) })}
                      className={`${INPUT_CLASS} font-data text-right tabular-nums`}
                    />
                  </div>
                ))}
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2 pt-4 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="button"
                  onClick={resetBiaya}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer transition-colors"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  Kembalikan Standar
                </button>
                <MagneticButton
                  type="submit"
                  disabled={savingBiaya}
                  strength={0.2}
                  maxOffset={6}
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#48cae4] text-white cursor-pointer disabled:opacity-50 transition-colors"
                >
                  {savingBiaya ? 'Menyimpan...' : 'Simpan Pengaturan'}
                </MagneticButton>
              </div>
            </form>
          </div>
        )}

        {/* TAB: DEPARTEMEN */}
        {tab === 'dept' && (
          <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                  Master Departemen
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {meta.departments.length} departemen terdaftar.
                </p>
              </div>
              <MagneticButton
                type="button"
                onClick={() => {
                  setEditDept(null);
                  setDeptForm({ nama: '', keterangan: '' });
                  setDeptModal(true);
                }}
                strength={0.2}
                maxOffset={5}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#48cae4] text-white cursor-pointer whitespace-nowrap transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah Departemen
              </MagneticButton>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50/80 dark:bg-[#0b0d11] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-5 text-left font-medium">Nama Departemen</th>
                    <th className="py-2.5 px-3 text-left font-medium">Keterangan</th>
                    <th className="py-2.5 px-3 text-right font-medium">Karyawan</th>
                    <th className="py-2.5 px-5 text-right font-medium w-28">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {meta.departments.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="py-12 text-center text-slate-400">
                        Belum ada departemen. Tambahkan manual atau impor berkas Master Departemen.
                      </td>
                    </tr>
                  ) : (
                    meta.departments.map((d) => (
                      <tr key={d.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                        <td className="py-2.5 px-5 font-medium text-slate-900 dark:text-slate-100">
                          {d.nama}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">
                          {d.keterangan || '-'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-data tabular-nums">
                          {d.jumlah_user ?? 0}
                        </td>
                        <td className="py-2.5 px-5 text-right">
                          <div className="inline-flex gap-1">
                            <button
                              type="button"
                              aria-label={`Ubah ${d.nama}`}
                              onClick={() => {
                                setEditDept(d);
                                setDeptForm({ nama: d.nama, keterangan: d.keterangan || '' });
                                setDeptModal(true);
                              }}
                              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              aria-label={`Hapus ${d.nama}`}
                              onClick={() => setDelDept(d)}
                              className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB: PRINTER */}
        {tab === 'printer' && (
          <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                  Daftar Unit Printer
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  {meta.printers.length} unit printer terdaftar.
                </p>
              </div>
              <MagneticButton
                type="button"
                onClick={() => {
                  setEditPrinter(null);
                  setPrinterForm({
                    kode: '',
                    model: '',
                    equipment: '',
                    serial: '',
                    lokasi: '',
                    urutan: meta.printers.length + 1,
                  });
                  setPrinterModal(true);
                }}
                strength={0.2}
                maxOffset={5}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#48cae4] text-white cursor-pointer whitespace-nowrap transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
                Tambah Unit
              </MagneticButton>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-slate-50/80 dark:bg-[#0b0d11] text-slate-500 dark:text-slate-400 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className="py-2.5 px-5 text-center font-medium w-20">Kode</th>
                    <th className="py-2.5 px-3 text-left font-medium">Model</th>
                    <th className="py-2.5 px-3 text-left font-medium">Equipment</th>
                    <th className="py-2.5 px-3 text-left font-medium">Serial</th>
                    <th className="py-2.5 px-3 text-left font-medium">Lokasi</th>
                    <th className="py-2.5 px-5 text-right font-medium w-28">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {meta.printers.map((p) => (
                    <tr key={p.kode} className="hover:bg-slate-50/70 dark:hover:bg-slate-900/40">
                      <td className="py-2.5 px-5 text-center font-data font-semibold text-[#0077b6] dark:text-[#48cae4]">
                        {p.kode}
                      </td>
                      <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100">
                        {p.model}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 font-data">{p.equipment || '-'}</td>
                      <td className="py-2.5 px-3 text-slate-500 font-data">{p.serial || '-'}</td>
                      <td className="py-2.5 px-3 text-slate-500 dark:text-slate-400">
                        {p.lokasi || '-'}
                      </td>
                      <td className="py-2.5 px-5 text-right">
                        <div className="inline-flex gap-1">
                          <button
                            type="button"
                            aria-label={`Ubah Printer ${p.kode}`}
                            onClick={() => {
                              setEditPrinter(p);
                              setPrinterForm({
                                kode: p.kode,
                                model: p.model,
                                equipment: p.equipment || '',
                                serial: p.serial || '',
                                lokasi: p.lokasi || '',
                                urutan: p.urutan,
                              });
                              setPrinterModal(true);
                            }}
                            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Hapus Printer ${p.kode}`}
                            onClick={() => setDelPrinter(p)}
                            className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* TAB: AKUN */}
        {tab === 'akun' && (
          <div className="space-y-5">
            <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
              <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                    Pengguna &amp; Hak Akses
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                    Administrator mengelola seluruh data; Pengguna hanya dapat meninjau &amp; mengunduh laporan.
                  </p>
                </div>
                <MagneticButton
                  type="button"
                  onClick={() => {
                    setEditAcct(null);
                    setAcctForm({
                      username: '',
                      nama: '',
                      role: 'viewer',
                      password: '',
                      aktif: true,
                    });
                    setAcctModal(true);
                  }}
                  strength={0.2}
                  maxOffset={5}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#48cae4] text-white cursor-pointer whitespace-nowrap transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Tambah Pengguna
                </MagneticButton>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {accounts.map((a) => (
                  <div
                    key={a.id}
                    className="px-6 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-900/40"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 text-[#0077b6] dark:text-[#48cae4] flex items-center justify-center text-xs font-semibold shrink-0">
                        {initialsFromName(a.nama || a.username)}
                      </div>
                      <div className="min-w-0">
                        <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {a.nama}{' '}
                          {a.id === currentUser.id && (
                            <span className="text-xs font-normal text-slate-400">(Anda)</span>
                          )}
                        </div>
                        <div className="text-xs text-slate-500 dark:text-slate-400">
                          <span className="font-data">{a.username}</span> ·{' '}
                          <span
                            className={`font-medium ${
                              a.role === 'admin'
                                ? 'text-[#0077b6] dark:text-[#48cae4]'
                                : 'text-slate-600 dark:text-slate-300'
                            }`}
                          >
                            {a.role === 'admin' ? 'Administrator' : 'Pengguna Terbatas'}
                          </span>{' '}
                          · {a.aktif ? 'Aktif' : 'Nonaktif'}
                        </div>
                      </div>
                    </div>

                    <div className="inline-flex gap-1 shrink-0">
                      <button
                        type="button"
                        aria-label={`Ubah akun ${a.username}`}
                        onClick={() => {
                          setEditAcct(a);
                          setAcctForm({
                            username: a.username,
                            nama: a.nama,
                            role: a.role,
                            password: '',
                            aktif: Boolean(a.aktif),
                          });
                          setAcctModal(true);
                        }}
                        className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                      {a.id !== currentUser.id && (
                        <button
                          type="button"
                          aria-label={`Hapus akun ${a.username}`}
                          onClick={() => setDelAcct(a)}
                          className="p-1.5 rounded-lg text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg p-6 max-w-lg">
              <div className="flex items-center gap-2.5 mb-4">
                <div className="w-8 h-8 rounded-lg bg-slate-100 dark:bg-slate-800 text-[#0077b6] dark:text-[#48cae4] flex items-center justify-center">
                  <KeyRound className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                    Ubah Kata Sandi
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Gunakan minimal 6 karakter untuk menjaga keamanan akun.
                  </p>
                </div>
              </div>
              <form onSubmit={handleChangePw} className="space-y-3">
                <input
                  type="password"
                  required
                  placeholder="Kata sandi saat ini"
                  value={pwForm.oldPassword}
                  onChange={(e) => setPwForm({ ...pwForm, oldPassword: e.target.value })}
                  className={INPUT_CLASS}
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  placeholder="Kata sandi baru (min. 6 karakter)"
                  value={pwForm.newPassword}
                  onChange={(e) => setPwForm({ ...pwForm, newPassword: e.target.value })}
                  className={INPUT_CLASS}
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#48cae4] text-white cursor-pointer transition-colors"
                >
                  Perbarui Kata Sandi
                </button>
              </form>
            </div>
          </div>
        )}

        {/* TAB: SISTEM & CADANGAN */}
        {tab === 'backup' && (
          <div className="space-y-5">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
              <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                    Cadangan Basis Data
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Simpan salinan cadangan data operasional secara berkala dalam format SQL atau JSON.
                  </p>
                </div>
                <div className="flex flex-col gap-2">
                  <MagneticButton
                    type="button"
                    onClick={() => handleBackup('sql')}
                    strength={0.18}
                    maxOffset={5}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#48cae4] text-white cursor-pointer transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Unduh Cadangan SQL (.sql)
                  </MagneticButton>
                  <button
                    type="button"
                    onClick={() => handleBackup('json')}
                    className="inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0b0d11] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer transition-colors"
                  >
                    <Download className="w-3.5 h-3.5" />
                    Unduh Arsip JSON (.json)
                  </button>
                </div>
              </div>

              <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                    Simulasi &amp; Reset Data
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 leading-relaxed">
                    Kelola data simulasi untuk evaluasi tampilan atau kosongkan seluruh data transaksi.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    onClick={onSeedDemo}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/70 cursor-pointer transition-colors"
                  >
                    <Database className="w-3.5 h-3.5" />
                    Muat Data Simulasi
                  </button>
                  <button
                    type="button"
                    onClick={() => setClearModal(true)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg text-rose-600 dark:text-rose-400 border border-rose-200 dark:border-rose-900/60 hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    Kosongkan Data
                  </button>
                </div>
              </div>
            </div>

            {/* Deployment & Network Reference */}
            <div className="bg-white dark:bg-[#12141a] border border-slate-200 dark:border-slate-800 rounded-lg p-6 space-y-4">
              <div>
                <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-50">
                  Panduan Server &amp; Jaringan Internal
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Ringkasan pemasangan pada XAMPP dan pembaruan aplikasi tanpa menghapus data.
                </p>
              </div>

              <div className="space-y-3">
                {[
                  {
                    title: '1. Salin ke Folder htdocs (Tanpa Node.js)',
                    items: [
                      'Salin isi folder fleetprint-php ke C:\\xampp\\htdocs\\fleetprint\\.',
                      'Saat memperbarui aplikasi, jangan timpa file config.php agar koneksi MySQL dan data tetap utuh.',
                    ],
                  },
                  {
                    title: '2. Instalasi Awal (install.php)',
                    items: [
                      'Buka http://localhost:8080/fleetprint/install.php (sesuaikan port Apache Anda), isi host, port MySQL (3306 / 3307), dan database (printmon_db).',
                      'Tabel MySQL, unit printer A–D, dan akun administrator pertama dibuat langsung melalui halaman instalasi.',
                    ],
                  },
                  {
                    title: '3. Akses Jaringan Lokal (LAN / Wi-Fi) & Backup',
                    items: [
                      'Buka http://IP_SERVER:8080/fleetprint/ dari perangkat lain di jaringan yang sama.',
                      'Unduh cadangan SQL atau JSON secara rutin melalui tombol di atas untuk keamanan data.',
                    ],
                  },
                ].map((sec) => (
                  <div
                    key={sec.title}
                    className="rounded-lg bg-slate-50/70 dark:bg-[#0b0d11] border border-slate-200 dark:border-slate-800 p-4 space-y-2"
                  >
                    <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      {sec.title}
                    </h3>
                    <ul className="space-y-1.5">
                      {sec.items.map((txt) => (
                        <li
                          key={txt}
                          className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 leading-relaxed"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5 text-[#0096c7] shrink-0 mt-0.5" />
                          <span>{txt}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
      </div>

      {/* Modals */}
      <Modal
        open={deptModal}
        title={editDept ? 'Ubah Departemen' : 'Tambah Departemen'}
        onClose={() => setDeptModal(false)}
      >
        <form onSubmit={saveDept} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Nama Departemen
            </label>
            <input
              type="text"
              required
              value={deptForm.nama}
              onChange={(e) => setDeptForm({ ...deptForm, nama: e.target.value })}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Keterangan (opsional)
            </label>
            <input
              type="text"
              value={deptForm.keterangan}
              onChange={(e) => setDeptForm({ ...deptForm, keterangan: e.target.value })}
              className={INPUT_CLASS}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setDeptModal(false)}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#48cae4] text-white cursor-pointer"
            >
              Simpan
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={printerModal}
        title={editPrinter ? `Ubah Printer ${editPrinter.kode}` : 'Tambah Mesin Printer'}
        onClose={() => setPrinterModal(false)}
      >
        <form onSubmit={savePrinter} className="space-y-3.5">
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Kode
              </label>
              <input
                type="text"
                required
                disabled={Boolean(editPrinter)}
                value={printerForm.kode}
                onChange={(e) =>
                  setPrinterForm({ ...printerForm, kode: e.target.value.toUpperCase() })
                }
                placeholder="E"
                className={`${INPUT_CLASS} font-data`}
              />
            </div>
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Model
              </label>
              <input
                type="text"
                required
                value={printerForm.model}
                onChange={(e) => setPrinterForm({ ...printerForm, model: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Equipment
              </label>
              <input
                type="text"
                value={printerForm.equipment}
                onChange={(e) => setPrinterForm({ ...printerForm, equipment: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Serial Number
              </label>
              <input
                type="text"
                value={printerForm.serial}
                onChange={(e) => setPrinterForm({ ...printerForm, serial: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div className="col-span-2">
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Lokasi
              </label>
              <input
                type="text"
                value={printerForm.lokasi}
                onChange={(e) => setPrinterForm({ ...printerForm, lokasi: e.target.value })}
                className={INPUT_CLASS}
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Urutan
              </label>
              <input
                type="number"
                value={printerForm.urutan}
                onChange={(e) => setPrinterForm({ ...printerForm, urutan: Number(e.target.value) })}
                className={`${INPUT_CLASS} font-data`}
              />
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setPrinterModal(false)}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#48cae4] text-white cursor-pointer"
            >
              Simpan
            </button>
          </div>
        </form>
      </Modal>

      <Modal
        open={acctModal}
        title={editAcct ? 'Ubah Akun Pengguna' : 'Tambah Akun Baru'}
        onClose={() => setAcctModal(false)}
      >
        <form onSubmit={saveAccount} className="space-y-3.5">
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Username
            </label>
            <input
              type="text"
              required
              disabled={Boolean(editAcct)}
              value={acctForm.username}
              onChange={(e) => setAcctForm({ ...acctForm, username: e.target.value })}
              className={INPUT_CLASS}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              Nama Lengkap
            </label>
            <input
              type="text"
              required
              value={acctForm.nama}
              onChange={(e) => setAcctForm({ ...acctForm, nama: e.target.value })}
              className={INPUT_CLASS}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Peran
              </label>
              <select
                value={acctForm.role}
                onChange={(e) => setAcctForm({ ...acctForm, role: e.target.value as UserRole })}
                className={INPUT_CLASS}
              >
                <option value="viewer">Pengguna Terbatas (Lihat &amp; Unduh)</option>
                <option value="admin">Administrator (Akses Penuh)</option>
              </select>
            </div>
            {editAcct && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Status
                </label>
                <select
                  value={acctForm.aktif ? '1' : '0'}
                  onChange={(e) => setAcctForm({ ...acctForm, aktif: e.target.value === '1' })}
                  className={INPUT_CLASS}
                >
                  <option value="1">Aktif</option>
                  <option value="0">Nonaktif</option>
                </select>
              </div>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              {editAcct
                ? 'Kata Sandi Baru (kosongkan jika tidak diubah)'
                : 'Kata Sandi (minimal 6 karakter)'}
            </label>
            <input
              type="password"
              required={!editAcct}
              minLength={editAcct ? undefined : 6}
              value={acctForm.password}
              onChange={(e) => setAcctForm({ ...acctForm, password: e.target.value })}
              className={INPUT_CLASS}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => setAcctModal(false)}
              className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              Batal
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#48cae4] text-white cursor-pointer"
            >
              Simpan
            </button>
          </div>
        </form>
      </Modal>

      <ConfirmModal
        open={Boolean(delDept)}
        title="Hapus Departemen?"
        message={`Departemen '${delDept?.nama}' akan dihapus. Karyawan yang terhubung tetap tersimpan dengan status tanpa departemen.`}
        loading={busy}
        onConfirm={confirmDeleteDept}
        onClose={() => setDelDept(null)}
      />
      <ConfirmModal
        open={Boolean(delPrinter)}
        title="Hapus Unit Printer?"
        message={`Hapus unit printer '${delPrinter?.kode} - ${delPrinter?.model}'? Unit hanya dapat dihapus jika belum memiliki riwayat log atau tagihan.`}
        loading={busy}
        onConfirm={confirmDeletePrinter}
        onClose={() => setDelPrinter(null)}
      />
      <ConfirmModal
        open={Boolean(delAcct)}
        title="Hapus Akun Pengguna?"
        message={`Akun '${delAcct?.username}' (${delAcct?.role === 'admin' ? 'Administrator' : 'Pengguna Terbatas'}) akan dihapus dan akses masuk dicabut.`}
        loading={busy}
        onConfirm={confirmDeleteAccount}
        onClose={() => setDelAcct(null)}
      />
      <ConfirmModal
        open={clearModal}
        title="Kosongkan Seluruh Data Transaksi?"
        message="Seluruh log pemakaian, data tagihan, karyawan, departemen, dan riwayat impor akan dihapus. Akun pengguna, unit printer, serta pengaturan tarif tetap dipertahankan."
        confirmLabel="Ya, Kosongkan Data"
        loading={busy}
        onConfirm={handleClearAllData}
        onClose={() => setClearModal(false)}
      />
    </div>
  );
}
