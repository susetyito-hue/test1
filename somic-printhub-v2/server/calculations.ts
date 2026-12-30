// ============================================================================
// FleetPrint — Engine Perhitungan & Normalisasi Kuota, Biaya, dan Rekonsiliasi Meter
// ============================================================================

export const DEFAULT_BIAYA = {
  tarif_bw: 100,
  tarif_color: 1400,
  kuota_bw: 20000,
  kuota_color: 1700,
  rental: 11_000_000,
  ppn: 11.0,
};

export interface BiayaConfig {
  tarif_bw: number;
  tarif_color: number;
  kuota_bw: number;
  kuota_color: number;
  rental: number;
  ppn: number;
}

export const METRICS_LIST = [
  { label: 'Black & White Copy', key: 'bw_copy', jenis: 'BW' as const },
  { label: 'Color Copy', key: 'color_copy', jenis: 'COLOR' as const },
  { label: 'Black & White Print', key: 'bw_print', jenis: 'BW' as const },
  { label: 'Color Print', key: 'color_print', jenis: 'COLOR' as const },
] as const;

export type MetricKey = (typeof METRICS_LIST)[number]['key'];

export const MAPPING_KOLOM_EXCEL: Record<MetricKey, string> = {
  bw_copy: 'black & white copy usage',
  color_copy: 'color copy usage',
  bw_print: 'black & white print usage',
  color_print: 'color print usage',
};

export const DEPT_UNKNOWN = 'Unknown / Tanpa Dept';
export const ID_DIABAIKAN = new Set(['', '-', 'TOTAL', 'GRAND TOTAL', 'JUMLAH']);

export const BULAN_STANDAR = [
  'JANUARI',
  'FEBRUARI',
  'MARET',
  'APRIL',
  'MEI',
  'JUNI',
  'JULI',
  'AGUSTUS',
  'SEPTEMBER',
  'OKTOBER',
  'NOVEMBER',
  'DESEMBER',
] as const;

const BULAN_ALIAS: Record<string, string> = {
  JAN: 'JANUARI', JANUARY: 'JANUARI', JANUARI: 'JANUARI', '1': 'JANUARI',
  FEB: 'FEBRUARI', FEBRUARY: 'FEBRUARI', FEBRUARI: 'FEBRUARI', '2': 'FEBRUARI',
  MAR: 'MARET', MARCH: 'MARET', MARET: 'MARET', '3': 'MARET',
  APR: 'APRIL', APRIL: 'APRIL', '4': 'APRIL',
  MEI: 'MEI', MAY: 'MEI', '5': 'MEI',
  JUN: 'JUNI', JUNE: 'JUNI', JUNI: 'JUNI', '6': 'JUNI',
  JUL: 'JULI', JULY: 'JULI', JULI: 'JULI', '7': 'JULI',
  AGU: 'AGUSTUS', AGT: 'AGUSTUS', AUG: 'AGUSTUS', AUGUST: 'AGUSTUS', AGUSTUS: 'AGUSTUS', '8': 'AGUSTUS',
  SEP: 'SEPTEMBER', SEPT: 'SEPTEMBER', SEPTEMBER: 'SEPTEMBER', '9': 'SEPTEMBER',
  OKT: 'OKTOBER', OCT: 'OKTOBER', OCTOBER: 'OKTOBER', OKTOBER: 'OKTOBER', '10': 'OKTOBER',
  NOV: 'NOVEMBER', NOVEMBER: 'NOVEMBER', '11': 'NOVEMBER',
  DES: 'DESEMBER', DEC: 'DESEMBER', DECEMBER: 'DESEMBER', DESEMBER: 'DESEMBER', '12': 'DESEMBER',
};

const ALIAS_TERPANJANG = Object.entries(BULAN_ALIAS).sort((a, b) => b[0].length - a[0].length);

export function normalisasiNamaBulan(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const txt = String(raw).trim().toUpperCase();
  if (!txt) return '';
  if (BULAN_ALIAS[txt]) return BULAN_ALIAS[txt];

  const onlyAlpha = txt.replace(/[^A-Z]/g, '');
  if (BULAN_ALIAS[onlyAlpha]) return BULAN_ALIAS[onlyAlpha];
  for (const [alias, standar] of ALIAS_TERPANJANG) {
    if (/^[A-Z]+$/.test(alias) && alias.length >= 3 && onlyAlpha.startsWith(alias)) {
      return standar;
    }
  }

  // Hanya cocokkan angka bulan jika tidak mengandung huruf kata acak seperti 'Sheet1'
  if (/^[\d\s.\-_/]+$/.test(txt)) {
    const onlyDigit = txt.replace(/[^0-9]/g, '');
    if (onlyDigit && onlyDigit.length <= 2) {
      const angka = onlyDigit.replace(/^0+/, '') || '0';
      if (BULAN_ALIAS[angka]) return BULAN_ALIAS[angka];
    }
  }
  return txt;
}

export function bulanKeAngka(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= 12) return raw;
  const norm = normalisasiNamaBulan(raw);
  const idx = BULAN_STANDAR.indexOf(norm as (typeof BULAN_STANDAR)[number]);
  return idx >= 0 ? idx + 1 : null;
}

export function angkaKeNamaBulan(bulan: number): string {
  const name = BULAN_STANDAR[bulan - 1];
  if (!name) return '-';
  return name.charAt(0) + name.slice(1).toLowerCase();
}

export function angkaKeBulanSingkat(bulan: number): string {
  return angkaKeNamaBulan(bulan).slice(0, 3);
}

/**
 * Ambil kode printer (A-D) dari nama file, mis. 'Printer A.xlsx' / 'log_B_2026.xlsx'.
 * Hanya huruf yang berdiri sendiri yang dihitung agar 'DATA' tidak dianggap printer A.
 */
export function deteksiKodePrinter(fileName: string): string | null {
  const stem = fileName.replace(/\.[^.]+$/, '').toUpperCase();
  let m = stem.match(/PRINTER[\s_\-]*([A-D])(?![A-Z])/);
  if (m) return m[1];
  m = stem.match(/(?<![A-Z])([A-D])(?![A-Z])/);
  return m ? m[1] : null;
}

/** Deteksi tahun (4 digit 20xx) dari nama sheet atau nama file */
export function deteksiTahun(text: string): number | null {
  const m = String(text || '').match(/\b(20\d{2})\b/);
  return m ? Number(m[1]) : null;
}

/** Normalisasi ID user: '123.0' -> '123', '0045' -> '45', trim */
export function bersihkanId(val: unknown): string {
  if (val === null || val === undefined) return '';
  let s = String(val).trim();
  if (!s || ['nan', 'none', 'null'].includes(s.toLowerCase())) return '';
  if (/^\d+\.0+$/.test(s)) {
    s = s.split('.')[0];
  }
  if (/^\d+$/.test(s)) {
    return String(Number(s));
  }
  return s;
}

export function parseNumericCell(v: unknown): number | null {
  if (v === null || v === undefined || typeof v === 'boolean') return null;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    return Number.isInteger(v) ? v : v;
  }
  if (typeof v === 'string') {
    let s = v.trim();
    if (!s || s.startsWith('=')) return null;
    // Handle Indonesian currency text like "Rp11,000,000", "Rp 1.400", "Rp-"
    const hasRp = /^rp\.?\s*/i.test(s);
    if (hasRp) {
      s = s.replace(/^rp\.?\s*/i, '').trim();
      if (!s || s === '-') return 0;
    }
    s = s.replace(/,/g, '').replace(/\s+/g, '');
    if (!s) return null;
    const f = Number(s);
    if (!Number.isFinite(f)) return null;
    return Number.isInteger(f) ? f : f;
  }
  return null;
}

export function toInt(v: unknown): number {
  const n = parseNumericCell(v);
  return n === null ? 0 : Math.round(n);
}

/** Hitung nilai biaya (semua klik) & biaya non-free (klik di atas kuota gratis) */
export function hitungBiaya(klikBw: number, klikColor: number, cfg: BiayaConfig) {
  const kategori = (klik: number, kuota: number, tarif: number) => {
    const nonFree = Math.max(0, klik - kuota);
    return {
      klik,
      kuota,
      tarif,
      nilai: klik * tarif,
      klik_non_free: nonFree,
      biaya_non_free: nonFree * tarif,
      persen_kuota: kuota ? (klik / kuota) * 100 : 0,
    };
  };

  const bw = kategori(klikBw, cfg.kuota_bw, cfg.tarif_bw);
  const color = kategori(klikColor, cfg.kuota_color, cfg.tarif_color);
  const nilai = bw.nilai + color.nilai;
  const nonFree = bw.biaya_non_free + color.biaya_non_free;
  const total = {
    klik: klikBw + klikColor,
    nilai,
    klik_non_free: bw.klik_non_free + color.klik_non_free,
    biaya_non_free: nonFree,
    nilai_gratis: nilai - nonFree,
    persen_non_free: nilai ? (nonFree / nilai) * 100 : 0,
  };

  return { BW: bw, COLOR: color, TOTAL: total };
}

export interface MeterSet {
  bw_copy: number | null;
  print: number | null;
  a4: number | null;
  a3: number | null;
}

export interface BillingReadingInput {
  printer_kode: string;
  model?: string;
  equipment?: string;
  serial?: string;
  lokasi?: string;
  kini: MeterSet;
  lalu: MeterSet;
}

export interface BillingParams {
  rental: number;
  include_bw: number;
  tarif_bw: number;
  include_color: number;
  tarif_color: number;
  ppn_persen: number;
}

const numOrZero = (v: number | null | undefined) => (v ?? 0);

/**
 * Rumus identik dengan Python/Excel:
 *   BW = Print_kini - Print_lalu
 *   Color A3 = A3_kini - A3_lalu
 *   Color A4 = (A4_kini - A4_lalu) - Color A3
 *   Color = A4 + A3
 */
export function hitungMesin(m: BillingReadingInput, overrideLalu?: MeterSet | null) {
  const { kini } = m;
  if (kini.print === null && kini.a4 === null && kini.a3 === null) {
    return null;
  }
  const lalu = overrideLalu ?? m.lalu;
  const bw = numOrZero(kini.print) - numOrZero(lalu.print);
  const a3 = numOrZero(kini.a3) - numOrZero(lalu.a3);
  const a4 = numOrZero(kini.a4) - numOrZero(lalu.a4) - a3;
  const color = a4 + a3;
  return {
    bw,
    a4,
    a3,
    color,
    negatif: Math.min(bw, a3, color) < 0,
    lalu_dipakai: lalu,
  };
}

export function hitungTagihan(
  daftarHasil: Array<{ bw: number; color: number }>,
  params: BillingParams
) {
  const mop_bw = daftarHasil.reduce((s, h) => s + h.bw, 0);
  const mop_color = daftarHasil.reduce((s, h) => s + h.color, 0);
  const lebih_bw = Math.max(0, mop_bw - params.include_bw);
  const lebih_color = Math.max(0, mop_color - params.include_color);
  const biaya_bw = lebih_bw * params.tarif_bw;
  const biaya_color = lebih_color * params.tarif_color;
  const subtotal = params.rental + biaya_bw + biaya_color;
  const ppn = (subtotal * params.ppn_persen) / 100.0;
  return {
    mop_bw,
    mop_color,
    include_bw: params.include_bw,
    include_color: params.include_color,
    lebih_bw,
    lebih_color,
    tarif_bw: params.tarif_bw,
    tarif_color: params.tarif_color,
    biaya_bw,
    biaya_color,
    rental: params.rental,
    subtotal,
    ppn_persen: params.ppn_persen,
    ppn,
    total: subtotal + ppn,
  };
}

function bedaMeter(a: MeterSet, b: MeterSet): boolean {
  return (
    numOrZero(a.bw_copy) !== numOrZero(b.bw_copy) ||
    numOrZero(a.print) !== numOrZero(b.print) ||
    numOrZero(a.a4) !== numOrZero(b.a4) ||
    numOrZero(a.a3) !== numOrZero(b.a3)
  );
}

export interface BillingMonthRaw {
  id: number;
  tahun: number;
  bulan: number;
  nama_sheet: string;
  params: BillingParams;
  excel_gran_total: number | null;
  catatan: string;
  readings: BillingReadingInput[];
}

export interface EvaluatedReading extends BillingReadingInput {
  bw: number;
  a4: number;
  a3: number;
  color: number;
  negatif: boolean;
  lalu_dipakai: MeterSet;
}

export interface EvaluatedMonth {
  mesin: EvaluatedReading[];
  tagihan: ReturnType<typeof hitungTagihan>;
}

export interface BillingMonthComputed {
  id: number;
  tahun: number;
  bulan: number;
  periode_key: string; // e.g. "2026-01"
  nama_sheet: string;
  catatan: string;
  terisi: boolean;
  params: BillingParams;
  excel_total: number | null;
  sesuai: EvaluatedMonth | null;
  koreksi: EvaluatedMonth | null;
  anomali: Array<{ kode: string; tertulis: MeterSet; seharusnya: MeterSet }>;
  bulan_acuan: { tahun: number; bulan: number; label: string } | null;
  cocok_excel: boolean | null;
}

function prevMonthPeriod(tahun: number, bulan: number): { tahun: number; bulan: number } {
  if (bulan === 1) return { tahun: tahun - 1, bulan: 12 };
  return { tahun, bulan: bulan - 1 };
}

function periodKey(tahun: number, bulan: number): string {
  return `${tahun}-${String(bulan).padStart(2, '0')}`;
}

function evaluasiSheet(
  readings: BillingReadingInput[],
  params: BillingParams,
  laluPerKode?: Record<string, MeterSet>
): EvaluatedMonth {
  const mesin: EvaluatedReading[] = [];
  for (const r of readings) {
    const override = laluPerKode?.[r.printer_kode] ?? null;
    const h = hitungMesin(r, override);
    if (!h) continue;
    mesin.push({
      ...r,
      bw: h.bw,
      a4: h.a4,
      a3: h.a3,
      color: h.color,
      negatif: h.negatif,
      lalu_dipakai: h.lalu_dipakai,
      lalu: h.lalu_dipakai,
    });
  }
  return { mesin, tagihan: hitungTagihan(mesin, params) };
}

/**
 * Susun billing lintas tahun dengan deteksi anomali meter berantai
 * (contoh: Januari 2027 otomatis memeriksa meter akhir Desember 2026).
 */
export function susunBillingMultiTahun(months: BillingMonthRaw[]): BillingMonthComputed[] {
  const sorted = [...months].sort((a, b) => a.tahun - b.tahun || a.bulan - b.bulan);
  const byKey = new Map<string, BillingMonthRaw>();
  for (const m of sorted) {
    byKey.set(periodKey(m.tahun, m.bulan), m);
  }

  return sorted.map((m) => {
    const terisi = m.readings.some(
      (r) => r.kini.print !== null || r.kini.a4 !== null || r.kini.a3 !== null
    );
    const info: BillingMonthComputed = {
      id: m.id,
      tahun: m.tahun,
      bulan: m.bulan,
      periode_key: periodKey(m.tahun, m.bulan),
      nama_sheet: m.nama_sheet,
      catatan: m.catatan,
      terisi,
      params: m.params,
      excel_total: m.excel_gran_total,
      sesuai: null,
      koreksi: null,
      anomali: [],
      bulan_acuan: null,
      cocok_excel: null,
    };

    if (terisi) {
      info.sesuai = evaluasiSheet(m.readings, m.params);
      if (m.excel_gran_total !== null) {
        info.cocok_excel = Math.abs(info.sesuai.tagihan.total - m.excel_gran_total) < 1.0;
      }

      const prev = prevMonthPeriod(m.tahun, m.bulan);
      const acuan = byKey.get(periodKey(prev.tahun, prev.bulan));
      const acuanTerisi = acuan?.readings.some(
        (r) => r.kini.print !== null || r.kini.a4 !== null || r.kini.a3 !== null
      );
      if (acuan && acuanTerisi) {
        info.bulan_acuan = {
          tahun: prev.tahun,
          bulan: prev.bulan,
          label: `${angkaKeNamaBulan(prev.bulan)} ${prev.tahun}`,
        };
        const harapan: Record<string, MeterSet> = {};
        for (const r of acuan.readings) {
          harapan[r.printer_kode] = r.kini;
        }
        for (const r of m.readings) {
          if (harapan[r.printer_kode] && bedaMeter(r.lalu, harapan[r.printer_kode])) {
            info.anomali.push({
              kode: r.printer_kode,
              tertulis: r.lalu,
              seharusnya: harapan[r.printer_kode],
            });
          }
        }
        if (info.anomali.length > 0) {
          info.koreksi = evaluasiSheet(m.readings, m.params, harapan);
        }
      }
    }

    return info;
  });
}
