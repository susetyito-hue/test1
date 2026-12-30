export type UserRole = 'admin' | 'viewer';

export interface AuthUser {
  id: number;
  username: string;
  nama: string;
  role: UserRole;
}

export interface BiayaConfig {
  tarif_bw: number;
  tarif_color: number;
  kuota_bw: number;
  kuota_color: number;
  rental: number;
  ppn: number;
}

export interface PrinterRow {
  kode: string;
  model: string;
  equipment: string;
  serial: string;
  lokasi: string;
  urutan: number;
  aktif: number | boolean;
}

export interface DepartmentRow {
  id: number;
  nama: string;
  keterangan: string;
  jumlah_user?: number;
}

export interface PeriodItem {
  tahun: number;
  bulan: number;
}

export interface MetaResponse {
  dbDriver: 'mysql' | 'sqlite';
  dbLabel: string;
  years: number[];
  logPeriods: PeriodItem[];
  billingPeriods: PeriodItem[];
  printers: PrinterRow[];
  departments: DepartmentRow[];
  hasUnknownDept: boolean;
  totalEmployees: number;
  settings: BiayaConfig;
  anomalyCount: number;
}

export interface BiayaSummary {
  BW: {
    klik: number;
    kuota: number;
    tarif: number;
    nilai: number;
    klik_non_free: number;
    biaya_non_free: number;
    persen_kuota: number;
  };
  COLOR: {
    klik: number;
    kuota: number;
    tarif: number;
    nilai: number;
    klik_non_free: number;
    biaya_non_free: number;
    persen_kuota: number;
  };
  TOTAL: {
    klik: number;
    nilai: number;
    klik_non_free: number;
    biaya_non_free: number;
    nilai_gratis: number;
    persen_non_free: number;
  };
}

export interface DashboardResponse {
  empty: boolean;
  tahun?: number;
  bulan?: number;
  cfg: BiayaConfig;
  biaya: BiayaSummary;
  perPrinter: Array<{ kode: string; label: string; total: number; persen: number }>;
  perJenis: Array<{ key: string; label: string; jenis: 'BW' | 'COLOR'; jumlah: number; rp: number }>;
  perDepartment?: Array<{
    department: string;
    bw: number;
    color: number;
    total: number;
    activeUsers?: number;
    estNilai?: number;
    porsi: number;
  }>;
  monthlyTrend?: Array<{
    tahun: number;
    bulan: number;
    label: string;
    bw: number;
    color: number;
    total: number;
    biayaNonFree: number;
    isSelected: boolean;
  }>;
  prevDelta?: {
    label: string;
    prevKlik: number;
    persenKlik: number | null;
    prevNonFree: number;
  } | null;
  insights?: {
    activeUsers: number;
    colorSharePct: number;
    avgClicksPerUser: number;
    rollingAvgClicks: number;
    topDepartment: { department: string; total: number; porsi: number } | null;
    topPrinter: { kode: string; label: string; total: number; persen: number } | null;
    copyVsPrint: { copy: number; print: number; copyPct: number; printPct: number };
  };
  topUsers: Array<{
    rank: number;
    user_id: string;
    nama: string;
    department: string;
    total: number;
    porsi: number;
  }>;
  grandTotalFiltered: number;
  grandTotalDetail?: number;
  grandTotalRpDetail?: number;
}

export interface DepartmentSummaryRow {
  department: string;
  activeUsers: number;
  bwCopy: number;
  bwPrint: number;
  colorCopy: number;
  colorPrint: number;
  total: number;
  porsi: number;
  estNilai: number;
  topPrinter: string;
}

export interface DepartmentSummaryResponse {
  rows: DepartmentSummaryRow[];
  totalClicks: number;
  totalNilai: number;
}

export interface UserListRow {
  user_id: string;
  nama: string;
  department_id: number | null;
  department: string;
  aktif: boolean;
  bw_copy: number;
  bw_print: number;
  color_copy: number;
  color_print: number;
  total: number;
}

export interface UserAnalysisResponse {
  user: { user_id: string; nama: string; department: string };
  totalKlik: number;
  estimasiBiaya: number;
  perPrinter: Array<{ kode: string; label: string; total: number }>;
  perJenis: Array<{ key: string; label: string; jenis: 'BW' | 'COLOR'; jumlah: number; rp: number }>;
  tren: Array<{ tahun: number; bulan: number; label: string; total: number; isSelected: boolean }>;
  rawLogsCurrentMonth: Array<{
    id: number;
    tahun: number;
    bulan: number;
    printer_kode: string;
    bw_copy: number;
    color_copy: number;
    bw_print: number;
    color_print: number;
  }>;
}

export interface MeterSet {
  bw_copy: number | null;
  print: number | null;
  a4: number | null;
  a3: number | null;
}

export interface BillingMachineEval {
  printer_kode: string;
  model?: string;
  equipment?: string;
  serial?: string;
  lokasi?: string;
  kini: MeterSet;
  lalu: MeterSet;
  bw: number;
  a4: number;
  a3: number;
  color: number;
  negatif: boolean;
  log_bw: number | null;
  log_color: number | null;
}

export interface BillingTagihan {
  mop_bw: number;
  mop_color: number;
  include_bw: number;
  include_color: number;
  lebih_bw: number;
  lebih_color: number;
  tarif_bw: number;
  tarif_color: number;
  biaya_bw: number;
  biaya_color: number;
  rental: number;
  subtotal: number;
  ppn_persen: number;
  ppn: number;
  total: number;
}

export interface BillingMonthItem {
  id: number;
  tahun: number;
  bulan: number;
  periode_key: string;
  nama_sheet: string;
  catatan: string;
  terisi: boolean;
  params: {
    rental: number;
    include_bw: number;
    tarif_bw: number;
    include_color: number;
    tarif_color: number;
    ppn_persen: number;
  };
  excel_total: number | null;
  sesuai: { mesin: BillingMachineEval[]; tagihan: BillingTagihan } | null;
  koreksi: { mesin: BillingMachineEval[]; tagihan: BillingTagihan } | null;
  anomali: Array<{ kode: string; tertulis: MeterSet; seharusnya: MeterSet }>;
  bulan_acuan: { tahun: number; bulan: number; label: string } | null;
  cocok_excel: boolean | null;
}

export interface ImportHistoryRow {
  id: number;
  jenis: 'log' | 'department' | 'billing';
  nama_file: string;
  tahun: number | null;
  bulan: number | null;
  jumlah_baru: number;
  jumlah_update: number;
  jumlah_lewat: number;
  catatan: string;
  oleh_user: string;
  created_at: string;
}

export interface AppUserRow {
  id: number;
  username: string;
  nama: string;
  role: UserRole;
  aktif: number;
  created_at: string;
}

export type ToastItem = { id: number; message: string; type: 'success' | 'error' | 'info' };

export type PageId = 'dashboard' | 'users' | 'individual' | 'billing' | 'import' | 'settings';
