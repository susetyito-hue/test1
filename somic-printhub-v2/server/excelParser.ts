import * as XLSX from 'xlsx';
import {
  ID_DIABAIKAN,
  MAPPING_KOLOM_EXCEL,
  angkaKeNamaBulan,
  bersihkanId,
  bulanKeAngka,
  deteksiKodePrinter,
  deteksiTahun,
  parseNumericCell,
  toInt,
  type BillingMonthComputed,
  type MeterSet,
} from './calculations.ts';

function sheetToGrid(ws: XLSX.WorkSheet): unknown[][] {
  return XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, defval: null, raw: true });
}

function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  return String(v).replace(/\s+/g, ' ').trim();
}

function cariHeader(
  grid: unknown[][],
  kolomDicari: string[],
  semua = true,
  fallbackBarisPertama = false
): { headers: string[]; rows: unknown[][] } | null {
  const target = kolomDicari.map((k) => k.toLowerCase());
  let idxKetemu: number | null = null;

  for (let i = 0; i < grid.length; i++) {
    const row = grid[i] || [];
    const nilai = new Set(
      row
        .map((c) => cellText(c).toLowerCase())
        .filter((s) => s.length > 0)
    );
    const cocok = semua
      ? target.every((t) => nilai.has(t))
      : target.some((t) => nilai.has(t));
    if (cocok) {
      idxKetemu = i;
      break;
    }
  }

  if (idxKetemu === null) {
    if (!fallbackBarisPertama || grid.length === 0) return null;
    idxKetemu = 0;
  }

  const rawHeaders = grid[idxKetemu] || [];
  const seen = new Set<string>();
  const headers = rawHeaders.map((h, i) => {
    const t = cellText(h);
    const base = t || `_kolom_${i}`;
    if (seen.has(base.toLowerCase())) {
      return `${base}__dup_${i}`;
    }
    seen.add(base.toLowerCase());
    return base;
  });

  return { headers, rows: grid.slice(idxKetemu + 1) };
}

export interface ColumnMapping {
  user_id?: number | string | null;
  nama?: number | string | null;
  department?: number | string | null;
  bw_copy?: number | string | null;
  bw_print?: number | string | null;
  color_copy?: number | string | null;
  color_print?: number | string | null;
}

export interface ParseOptions {
  selectedSheets?: string[] | null;
  headerRow?: number | null;
  bulanOverride?: number | null;
  tahunOverride?: number | null;
  columnMapping?: ColumnMapping | null;
}

function extractHeadersAt(grid: unknown[][], headerIdx: number): { headers: string[]; rows: unknown[][] } {
  const maxIdx = Math.max(0, grid.length - 1);
  const idx = Math.max(0, Math.min(headerIdx, maxIdx));
  const rawHeaders = [...(grid[idx] || [])];
  while (rawHeaders.length > 0 && cellText(rawHeaders[rawHeaders.length - 1]) === '') {
    rawHeaders.pop();
  }
  const seen = new Set<string>();
  const headers = rawHeaders.map((h, i) => {
    const t = cellText(h);
    const base = t || `Kolom ${i + 1}`;
    const k = base.toLowerCase();
    if (seen.has(k)) {
      return `${base} (${i + 1})`;
    }
    seen.add(k);
    return base;
  });
  return { headers, rows: grid.slice(idx + 1) };
}

function pilihKolom(daftarKolom: string[], prioritas: string[]): number {
  const lower = daftarKolom.map((c) => c.toLowerCase());
  for (const p of prioritas) {
    const idx = lower.findIndex((c) => c === p);
    if (idx >= 0) return idx;
  }
  for (const p of prioritas) {
    const idx = lower.findIndex((c) => c.includes(p));
    if (idx >= 0) return idx;
  }
  return -1;
}

function resolveColIndex(
  headers: string[],
  mapping: ColumnMapping | null | undefined,
  field: keyof ColumnMapping,
  fallbackAliases: string[]
): number {
  if (mapping && Object.prototype.hasOwnProperty.call(mapping, field)) {
    const v = mapping[field];
    if (v === null || v === undefined || v === '' || v === -1 || v === '-1') return -1;
    if (typeof v === 'number' && Number.isFinite(v)) {
      return v >= 0 && v < headers.length ? Math.floor(v) : -1;
    }
    if (typeof v === 'string') {
      if (/^\d+$/.test(v.trim())) {
        const idx = Number(v.trim());
        return idx >= 0 && idx < headers.length ? idx : -1;
      }
      const pos = headers.findIndex((h) => h.toLowerCase() === v.trim().toLowerCase());
      if (pos >= 0) return pos;
    }
  }
  return pilihKolom(headers, fallbackAliases);
}

function guessHeaderRow(grid: unknown[][], jenis: 'department' | 'log' | 'billing'): number {
  const limit = Math.min(25, grid.length);
  for (let i = 0; i < limit; i++) {
    const row = grid[i] || [];
    const set = new Set(row.map((c) => cellText(c).toLowerCase()).filter(Boolean));
    if (jenis === 'department') {
      if (set.has('user id') || set.has('department') || set.has('departemen')) return i;
    } else if ((set.has('id') && set.has('name')) || (set.has('id') && set.has('nama'))) {
      return i;
    }
  }
  let bestIdx = 0;
  let bestScore = -1;
  for (let i = 0; i < limit; i++) {
    const row = grid[i] || [];
    let nonEmpty = 0;
    let strCount = 0;
    for (const c of row) {
      const t = cellText(c);
      if (t) {
        nonEmpty++;
        if (Number.isNaN(Number(t.replace(/[,. ]/g, '')))) strCount++;
      }
    }
    if (nonEmpty >= 2) {
      const score = strCount * 2 + nonEmpty;
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }
  }
  return bestIdx;
}

function isBillingGrid(grid: unknown[][]): boolean {
  for (let i = 0; i < Math.min(40, grid.length); i++) {
    const row = grid[i] || [];
    let count = 0;
    for (const cell of row) {
      if (LABEL_METER.includes(cellText(cell).toLowerCase())) count++;
    }
    if (count >= 8) return true;
  }
  return false;
}

function autoMapDepartment(headers: string[]) {
  return {
    user_id: pilihKolom(headers, ['user id', 'userid', 'id', 'nip', 'nik', 'kode']),
    nama: pilihKolom(headers, ['name', 'nama', 'nama karyawan', 'employee name', 'karyawan', 'user']),
    department: pilihKolom(headers, ['department', 'departemen', 'dept', 'divisi', 'bagian', 'unit kerja']),
  };
}

function autoMapLog(headers: string[]) {
  return {
    user_id: pilihKolom(headers, ['id', 'user id', 'userid', 'nip', 'nik', 'kode']),
    nama: pilihKolom(headers, ['name', 'nama', 'user name', 'karyawan', 'pengguna']),
    bw_copy: pilihKolom(headers, [MAPPING_KOLOM_EXCEL.bw_copy, 'b&w copy', 'bw copy', 'salin b&w', 'salin bw', 'hitam putih copy', 'copy bw']),
    bw_print: pilihKolom(headers, [MAPPING_KOLOM_EXCEL.bw_print, 'b&w print', 'bw print', 'cetak b&w', 'cetak bw', 'hitam putih print', 'print bw']),
    color_copy: pilihKolom(headers, [MAPPING_KOLOM_EXCEL.color_copy, 'color copy', 'colour copy', 'salin warna', 'copy color', 'warna copy']),
    color_print: pilihKolom(headers, [MAPPING_KOLOM_EXCEL.color_print, 'color print', 'colour print', 'cetak warna', 'print color', 'warna print']),
  };
}

export function inspectSpreadsheet(
  buffer: Buffer,
  fileName: string,
  tahunDefault: number,
  serialToKode?: Record<string, string>,
  headerRowOverride?: number | null
) {
  const isCsv = fileName.toLowerCase().endsWith('.csv');
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const serialMap: Record<string, string> = { ...DEFAULT_SERIAL_MAP, ...(serialToKode || {}) };

  let detectedPrinterKode = deteksiKodePrinter(fileName);
  let hasBilling = false;
  let hasDept = false;
  let hasLog = false;
  let firstBulan: number | null = null;
  let firstTahun: number | null = deteksiTahun(fileName);

  const sheets = wb.SheetNames.map((sheetName) => {
    const grid = sheetToGrid(wb.Sheets[sheetName]);
    const meta = ekstrakMetaLog(grid, isCsv, buffer);
    if (!detectedPrinterKode && meta.serial && serialMap[meta.serial]) {
      detectedPrinterKode = serialMap[meta.serial];
    }
    const isBill = isBillingGrid(grid);
    if (isBill) hasBilling = true;
    let bSheet = bulanKeAngka(sheetName);
    const tSheet = deteksiTahun(sheetName) || meta.reportTahun || deteksiTahun(fileName) || tahunDefault;
    if (!bSheet && meta.reportBulan) bSheet = meta.reportBulan;
    if (!firstBulan && bSheet) {
      firstBulan = bSheet;
      firstTahun = tSheet;
    }

    const hdrIdx =
      headerRowOverride !== null && headerRowOverride !== undefined
        ? headerRowOverride
        : guessHeaderRow(grid, isBill ? 'billing' : 'log');
    const extracted = extractHeadersAt(grid, hdrIdx);
    const deptMap = autoMapDepartment(extracted.headers);
    const logMap = autoMapLog(extracted.headers);
    if (deptMap.department >= 0 && deptMap.user_id >= 0) hasDept = true;
    if (
      logMap.bw_copy >= 0 ||
      logMap.bw_print >= 0 ||
      logMap.color_copy >= 0 ||
      logMap.color_print >= 0
    ) {
      hasLog = true;
    }

    const sampleRows: string[][] = [];
    for (const r of extracted.rows) {
      const rowStr: string[] = [];
      let hasVal = false;
      for (let c = 0; c < extracted.headers.length; c++) {
        const t = cellText(r?.[c]);
        if (t) hasVal = true;
        rowStr.push(t);
      }
      if (!hasVal) continue;
      sampleRows.push(rowStr);
      if (sampleRows.length >= 4) break;
    }

    return {
      name: sheetName,
      totalRows: Math.max(0, grid.length - hdrIdx - 1),
      headerRow: hdrIdx,
      headers: extracted.headers,
      sampleRows,
      detectedBulan: bSheet,
      detectedTahun: tSheet,
      isBillingFormat: isBill,
      autoMapDept: deptMap,
      autoMapLog: logMap,
    };
  });

  let suggestedJenis: 'department' | 'log' | 'billing' = 'log';
  const lowName = fileName.toLowerCase();
  if (hasBilling) suggestedJenis = 'billing';
  else if (hasDept && !hasLog) suggestedJenis = 'department';
  else if (hasLog) suggestedJenis = 'log';
  else if (lowName.includes('dept') || lowName.includes('depart')) suggestedJenis = 'department';
  else if (lowName.includes('bill') || lowName.includes('tagih')) suggestedJenis = 'billing';

  return {
    fileName,
    suggestedJenis,
    detectedPrinterKode,
    detectedBulan: firstBulan,
    detectedTahun: firstTahun || tahunDefault,
    sheets,
  };
}

// ============================================================================
// 1. PARSER MASTER DEPARTMENT (database_department.xlsx / .csv)
// ============================================================================
export interface ParsedDepartmentRow {
  user_id: string;
  nama: string;
  department: string;
}

export function parseMasterDepartment(
  buffer: Buffer,
  opts?: ParseOptions
): {
  sheetName: string;
  rows: ParsedDepartmentRow[];
  catatan: string[];
} {
  const catatan: string[] = [];
  const wb = XLSX.read(buffer, { type: 'buffer' });
  if (wb.SheetNames.length === 0) {
    return { sheetName: '', rows: [], catatan: ['File Excel tidak memiliki sheet.'] };
  }
  const selected = opts?.selectedSheets?.length ? opts.selectedSheets : null;
  const sheetName =
    (selected && wb.SheetNames.includes(selected[0]) ? selected[0] : null) ||
    wb.SheetNames.find((s) => s.toUpperCase().includes('LIST')) ||
    wb.SheetNames[0];
  const grid = sheetToGrid(wb.Sheets[sheetName]);
  const parsed =
    opts?.headerRow !== null && opts?.headerRow !== undefined
      ? extractHeadersAt(grid, opts.headerRow)
      : cariHeader(grid, ['user id', 'department'], false, true);
  if (!parsed) {
    return { sheetName, rows: [], catatan: ['Sheet master department kosong.'] };
  }

  const idxId = resolveColIndex(parsed.headers, opts?.columnMapping, 'user_id', ['user id', 'userid', 'id', 'nip', 'nik', 'kode']);
  const idxDept = resolveColIndex(parsed.headers, opts?.columnMapping, 'department', ['department', 'departemen', 'dept', 'divisi', 'bagian']);
  const idxName = resolveColIndex(parsed.headers, opts?.columnMapping, 'nama', ['name', 'nama', 'nama karyawan', 'employee name', 'karyawan']);
  if (idxId < 0 || idxDept < 0) {
    return {
      sheetName,
      rows: [],
      catatan: ['Kolom ID / Departemen belum dipilih atau tidak ditemukan. Sesuaikan pemetaan kolom di atas.'],
    };
  }

  const map = new Map<string, { nama: string; department: string }>();
  for (const row of parsed.rows) {
    const uid = bersihkanId(row[idxId]);
    const dept = cellText(row[idxDept]);
    if (!uid || !dept || dept.toLowerCase() === 'nan') continue;
    const rawName = idxName >= 0 ? cellText(row[idxName]) : '';
    const nama = rawName && rawName.toLowerCase() !== 'nan' ? rawName : '';
    map.set(uid, { nama, department: dept });
  }

  const rows = Array.from(map.entries()).map(([user_id, info]) => ({
    user_id,
    nama: info.nama,
    department: info.department,
  }));
  return { sheetName, rows, catatan };
}

// ============================================================================
// 2. PARSER LOG PRINTER (A.xlsx - D.xlsx / .csv)
// ============================================================================
export interface ParsedLogRow {
  tahun: number;
  bulan: number;
  sheet_name: string;
  printer_kode: string;
  user_id: string;
  nama: string;
  bw_copy: number;
  color_copy: number;
  bw_print: number;
  color_print: number;
}

const DEFAULT_SERIAL_MAP: Record<string, string> = {
  '596168': 'A',
  '596169': 'B',
  '596170': 'C',
  '596171': 'D',
};

function ekstrakMetaLog(
  grid: unknown[][],
  isCsv: boolean,
  rawBuffer: Buffer
): { serial: string | null; reportBulan: number | null; reportTahun: number | null } {
  let serial: string | null = null;
  let reportBulan: number | null = null;
  let reportTahun: number | null = null;

  for (let i = 0; i < Math.min(8, grid.length); i++) {
    const row = grid[i] || [];
    const label = cellText(row[0]).toLowerCase();
    if (label === 'serial number' && row[1] !== null && row[1] !== undefined) {
      const s = cellText(row[1]).replace(/\.0+$/, '');
      if (s) serial = s;
    }
    if (label === 'report date' && row[1] !== null && row[1] !== undefined) {
      const v = row[1];
      if (typeof v === 'string') {
        const m = v.trim().match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})$/);
        if (m) {
          // Format laporan mesin Indonesia/kantor: DD/MM/YYYY
          const b = Number(m[2]);
          if (b >= 1 && b <= 12) {
            reportBulan = b;
            reportTahun = Number(m[3]);
          }
        }
      } else if (typeof v === 'number' && v > 30000 && v < 80000) {
        const ms = Date.UTC(1899, 11, 30) + Math.floor(v) * 86400000;
        const dt = new Date(ms);
        if (!Number.isNaN(dt.getTime())) {
          reportBulan = dt.getUTCMonth() + 1;
          reportTahun = dt.getUTCFullYear();
        }
      }
    }
  }

  // Untuk CSV, SheetJS membaca DD/MM/YYYY sebagai MM/DD/YYYY US — baca ulang dari teks mentah agar akurat!
  if (isCsv) {
    const topLines = rawBuffer.toString('utf8').split(/\r?\n/).slice(0, 8);
    for (const line of topLines) {
      const m = line.match(/report\s*date[,;]\s*"?(\d{1,2})[\/\-](\d{1,2})[\/\-](20\d{2})"?/i);
      if (m) {
        const b = Number(m[2]);
        if (b >= 1 && b <= 12) {
          reportBulan = b;
          reportTahun = Number(m[3]);
        }
      }
      if (!serial) {
        const sm = line.match(/serial\s*number[,;]\s*"?([A-Za-z0-9\-]+)"?/i);
        if (sm && sm[1]) serial = sm[1].trim();
      }
    }
  }

  return { serial, reportBulan, reportTahun };
}

export function parseLogPrinter(
  buffer: Buffer,
  fileName: string,
  tahunDefault: number,
  printerOverride?: string | null,
  serialToKode?: Record<string, string>,
  opts?: ParseOptions
): {
  printerKode: string | null;
  sheets: string[];
  rows: ParsedLogRow[];
  catatan: string[];
} {
  const catatan: string[] = [];
  const isCsv = fileName.toLowerCase().endsWith('.csv');
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const serialMap: Record<string, string> = { ...DEFAULT_SERIAL_MAP, ...(serialToKode || {}) };
  const selected = opts?.selectedSheets?.length ? opts.selectedSheets : null;
  const bulanOverride =
    opts?.bulanOverride && opts.bulanOverride >= 1 && opts.bulanOverride <= 12
      ? opts.bulanOverride
      : null;
  const tahunOverride =
    opts?.tahunOverride && opts.tahunOverride >= 2000 && opts.tahunOverride <= 2100
      ? opts.tahunOverride
      : null;
  const hasCustomHeaderRow = opts?.headerRow !== null && opts?.headerRow !== undefined;

  let printerKode =
    (printerOverride && printerOverride.trim().toUpperCase()) || deteksiKodePrinter(fileName);

  // Jika nama file tidak mengandung kode A-D, coba deteksi otomatis dari Serial Number di isi file
  if (!printerKode && wb.SheetNames.length > 0) {
    const firstGrid = sheetToGrid(wb.Sheets[wb.SheetNames[0]]);
    const meta = ekstrakMetaLog(firstGrid, isCsv, buffer);
    if (meta.serial && serialMap[meta.serial]) {
      printerKode = serialMap[meta.serial];
      catatan.push(`Kode printer terdeteksi otomatis sebagai Printer ${printerKode} dari Serial Number ${meta.serial}.`);
    }
  }

  if (!printerKode) {
    return {
      printerKode: null,
      sheets: [],
      rows: [],
      catatan: [
        `Kode printer (A-D) tidak terdeteksi dari nama file '${fileName}' maupun Serial Number. Pilih unit printer secara manual di atas.`,
      ],
    };
  }

  const rows: ParsedLogRow[] = [];
  const sheetsUsed: string[] = [];

  for (const sheetName of wb.SheetNames) {
    if (selected && !selected.includes(sheetName)) continue;
    const grid = sheetToGrid(wb.Sheets[sheetName]);
    const parsed = hasCustomHeaderRow
      ? extractHeadersAt(grid, opts!.headerRow!)
      : cariHeader(grid, ['id', 'name'], true, Boolean(opts?.columnMapping)) ||
        cariHeader(grid, ['id', 'nama'], true, false);
    if (!parsed) {
      catatan.push(`Sheet '${sheetName}' dilewati (header 'ID' dan 'Name' tidak ditemukan). Sesuaikan baris header & pemetaan kolom di atas.`);
      continue;
    }

    const meta = ekstrakMetaLog(grid, isCsv, buffer);
    let bulan = bulanOverride || bulanKeAngka(sheetName);
    let tahun = tahunOverride || deteksiTahun(sheetName) || deteksiTahun(fileName) || tahunDefault;
    if (!bulan && meta.reportBulan) {
      bulan = meta.reportBulan;
      if (!tahunOverride && meta.reportTahun) tahun = meta.reportTahun;
      catatan.push(
        `Sheet '${sheetName}' menggunakan tanggal laporan ${angkaKeNamaBulan(bulan)} ${tahun} dari kolom Report Date.`
      );
    }
    if (!bulan) {
      catatan.push(`Sheet '${sheetName}' dilewati (bulan belum dikenali). Pilih bulan secara manual di bagian Penyesuaian Isi Berkas.`);
      continue;
    }

    const idxId = resolveColIndex(parsed.headers, opts?.columnMapping, 'user_id', ['id', 'user id', 'userid', 'nip', 'nik', 'kode']);
    const idxName = resolveColIndex(parsed.headers, opts?.columnMapping, 'nama', ['name', 'nama', 'user name', 'karyawan', 'pengguna']);
    const idxBwCopy = resolveColIndex(parsed.headers, opts?.columnMapping, 'bw_copy', [MAPPING_KOLOM_EXCEL.bw_copy, 'b&w copy', 'bw copy', 'salin b&w', 'salin bw', 'hitam putih copy', 'copy bw']);
    const idxColorCopy = resolveColIndex(parsed.headers, opts?.columnMapping, 'color_copy', [MAPPING_KOLOM_EXCEL.color_copy, 'color copy', 'colour copy', 'salin warna', 'copy color', 'warna copy']);
    const idxBwPrint = resolveColIndex(parsed.headers, opts?.columnMapping, 'bw_print', [MAPPING_KOLOM_EXCEL.bw_print, 'b&w print', 'bw print', 'cetak b&w', 'cetak bw', 'hitam putih print', 'print bw']);
    const idxColorPrint = resolveColIndex(parsed.headers, opts?.columnMapping, 'color_print', [MAPPING_KOLOM_EXCEL.color_print, 'color print', 'colour print', 'cetak warna', 'print color', 'warna print']);
    if (idxId < 0) {
      catatan.push(`Sheet '${sheetName}' dilewati (kolom ID belum ditemukan). Pilih kolom ID secara manual.`);
      continue;
    }

    let countSheet = 0;
    const dilewatiBerisi: string[] = [];
    const dedupSheet = new Map<string, ParsedLogRow>();
    for (const row of parsed.rows) {
      const rawName = cellText(row[idxName]);
      const uid = bersihkanId(row[idxId]);
      const bw_copy = idxBwCopy >= 0 ? toInt(row[idxBwCopy]) : 0;
      const color_copy = idxColorCopy >= 0 ? toInt(row[idxColorCopy]) : 0;
      const bw_print = idxBwPrint >= 0 ? toInt(row[idxBwPrint]) : 0;
      const color_print = idxColorPrint >= 0 ? toInt(row[idxColorPrint]) : 0;
      const totalKlik = bw_copy + color_copy + bw_print + color_print;

      if (ID_DIABAIKAN.has(uid.toUpperCase())) {
        if (rawName && totalKlik > 0) {
          dilewatiBerisi.push(`${rawName} (${totalKlik} klik)`);
        }
        continue;
      }
      const nama = !rawName || rawName.toLowerCase() === 'nan' ? uid : rawName;

      // Jika satu sheet punya baris duplikat untuk user ID yang sama, gabungkan nilainya
      const prev = dedupSheet.get(uid);
      if (prev) {
        prev.bw_copy += bw_copy;
        prev.color_copy += color_copy;
        prev.bw_print += bw_print;
        prev.color_print += color_print;
        if (nama && nama !== uid) prev.nama = nama;
      } else {
        dedupSheet.set(uid, {
          tahun,
          bulan,
          sheet_name: sheetName,
          printer_kode: printerKode,
          user_id: uid,
          nama,
          bw_copy,
          color_copy,
          bw_print,
          color_print,
        });
      }
      countSheet++;
    }

    if (dilewatiBerisi.length > 0) {
      catatan.push(
        `Baris tanpa ID dilewati pada ${angkaKeNamaBulan(bulan)} ${tahun}: ${dilewatiBerisi.join(', ')}. Ini bisa menimbulkan selisih kecil dibanding angka meter mesin.`
      );
    }

    if (countSheet > 0) {
      sheetsUsed.push(`${sheetName} (${angkaKeNamaBulan(bulan)} ${tahun})`);
      rows.push(...dedupSheet.values());
    }
  }

  return { printerKode, sheets: sheetsUsed, rows, catatan };
}

// ============================================================================
// 3. PARSER BILLING METER (Billing_Meter.xlsx)
// ============================================================================
const LABEL_METER = ['bw copy', 'print', 'color a4', 'color a3'];
const KUNCI_METER: Array<keyof MeterSet> = ['bw_copy', 'print', 'a4', 'a3'];

export interface ParsedBillingMachine {
  kode: string;
  model: string;
  equipment: string;
  serial: string;
  lokasi: string;
  kini: MeterSet;
  lalu: MeterSet;
}

export interface ParsedBillingSheet {
  tahun: number;
  bulan: number;
  nama_sheet: string;
  terisi: boolean;
  params: {
    rental: number | null;
    include_bw: number | null;
    tarif_bw: number | null;
    include_color: number | null;
    tarif_color: number | null;
    ppn_persen: number | null;
  };
  excel_gran_total: number | null;
  mesin: ParsedBillingMachine[];
}

export function parseBillingMeter(
  buffer: Buffer,
  fileName: string,
  tahunDefault: number,
  opts?: ParseOptions
): {
  sheets: ParsedBillingSheet[];
  catatan: string[];
} {
  const catatan: string[] = [];
  const wb = XLSX.read(buffer, { type: 'buffer' });
  const sheets: ParsedBillingSheet[] = [];
  const selected = opts?.selectedSheets?.length ? opts.selectedSheets : null;
  const bulanOverride =
    opts?.bulanOverride && opts.bulanOverride >= 1 && opts.bulanOverride <= 12
      ? opts.bulanOverride
      : null;
  const tahunOverride =
    opts?.tahunOverride && opts.tahunOverride >= 2000 && opts.tahunOverride <= 2100
      ? opts.tahunOverride
      : null;

  for (const sheetName of wb.SheetNames) {
    if (selected && !selected.includes(sheetName)) continue;
    const grid = sheetToGrid(wb.Sheets[sheetName]);
    let barisHdr: number | null = null;
    let kolKini: Record<keyof MeterSet, number> | null = null;
    let kolLalu: Record<keyof MeterSet, number> | null = null;

    for (let i = 0; i < grid.length; i++) {
      const row = grid[i] || [];
      const ketemu: Array<{ j: number; label: string }> = [];
      for (let j = 0; j < row.length; j++) {
        const lbl = cellText(row[j]).toLowerCase();
        if (LABEL_METER.includes(lbl)) ketemu.push({ j, label: lbl });
      }
      if (ketemu.length >= 8) {
        const kini = ketemu.slice(0, 4);
        const lalu = ketemu.slice(4, 8);
        const kiniOk = kini.every((x, idx) => x.label === LABEL_METER[idx]);
        const laluOk = lalu.every((x, idx) => x.label === LABEL_METER[idx]);
        if (kiniOk && laluOk) {
          barisHdr = i;
          kolKini = {
            bw_copy: kini[0].j,
            print: kini[1].j,
            a4: kini[2].j,
            a3: kini[3].j,
          };
          kolLalu = {
            bw_copy: lalu[0].j,
            print: lalu[1].j,
            a4: lalu[2].j,
            a3: lalu[3].j,
          };
          break;
        }
      }
    }

    if (barisHdr === null || !kolKini || !kolLalu) {
      catatan.push(`Sheet '${sheetName}' dilewati (bukan format Billing Meter).`);
      continue;
    }

    const mesin: ParsedBillingMachine[] = [];
    for (let i = barisHdr + 1; i < grid.length; i++) {
      const row = grid[i] || [];
      if (row.some((v) => cellText(v).toLowerCase().startsWith('total mop'))) break;
      const model = cellText(row[1]);
      if (!model) continue;

      const m = model.match(/printer[\s_\-]*([A-Za-z])\b/i);
      const fallbackKode =
        model.split(/\s+/).pop()?.slice(0, 1).toUpperCase() || `${mesin.length + 1}`;
      const kode = m ? m[1].toUpperCase() : fallbackKode;

      const ambil = (kolom: Record<keyof MeterSet, number>): MeterSet => {
        const out: MeterSet = { bw_copy: null, print: null, a4: null, a3: null };
        for (const k of KUNCI_METER) {
          out[k] = parseNumericCell(row[kolom[k]]);
        }
        return out;
      };

      mesin.push({
        kode,
        model,
        equipment: cellText(row[2]),
        serial: cellText(row[3]),
        lokasi: cellText(row[4]),
        kini: ambil(kolKini),
        lalu: ambil(kolLalu),
      });
    }

    if (mesin.length === 0) {
      catatan.push(`Sheet '${sheetName}' dilewati (tidak ada baris mesin).`);
      continue;
    }

    const params: ParsedBillingSheet['params'] = {
      rental: null,
      include_bw: null,
      tarif_bw: null,
      include_color: null,
      tarif_color: null,
      ppn_persen: null,
    };
    let excelTotal: number | null = null;
    let seksi: 'bw' | 'color' | null = null;

    for (let i = barisHdr + 1; i < grid.length; i++) {
      const row = grid[i] || [];
      const b = cellText(row[1]).toLowerCase();
      const c = cellText(row[2]).toLowerCase();
      const angka = row
        .slice(3)
        .map((v) => parseNumericCell(v))
        .filter((a): a is number => a !== null);

      if (b === 'rental' && angka.length > 0) params.rental = angka[0];
      if (b === 'bw' || b === 'color') seksi = b;
      if (c.startsWith('include') && seksi && parseNumericCell(row[4]) !== null) {
        if (seksi === 'bw') params.include_bw = parseNumericCell(row[4]);
        else params.include_color = parseNumericCell(row[4]);
      }
      if (c.startsWith('next charge') && seksi && parseNumericCell(row[5]) !== null) {
        if (seksi === 'bw') params.tarif_bw = parseNumericCell(row[5]);
        else params.tarif_color = parseNumericCell(row[5]);
      }
      for (const v of row) {
        const mm = cellText(v).toLowerCase().match(/^ppn\s*(\d+(?:[.,]\d+)?)\s*%$/);
        if (mm) params.ppn_persen = Number(mm[1].replace(',', '.'));
      }
      if (/gr[ae]?n?d?\s*total|gran\s*total/.test(b) && !b.includes('rental') && angka.length > 0) {
        excelTotal = angka[angka.length - 1];
      }
    }

    const bulan = bulanOverride || bulanKeAngka(sheetName);
    if (!bulan) {
      catatan.push(
        `Sheet '${sheetName}' berisi tabel Billing Meter (${mesin.length} mesin), tetapi bulan belum terdeteksi. Pilih bulan secara manual di bagian Penyesuaian Isi Berkas.`
      );
      continue;
    }
    const tahun = tahunOverride || deteksiTahun(sheetName) || deteksiTahun(fileName) || tahunDefault;
    const terisi = mesin.some(
      (m) => m.kini.print !== null || m.kini.a4 !== null || m.kini.a3 !== null
    );

    sheets.push({
      tahun,
      bulan,
      nama_sheet: sheetName,
      terisi,
      params,
      excel_gran_total: excelTotal,
      mesin,
    });
  }

  return { sheets, catatan };
}

// ============================================================================
// 4. EXPORTER EXCEL (.xlsx)
// ============================================================================
export function buildBillingWorkbookBuffer(
  items: BillingMonthComputed[],
  mode: 'sesuai' | 'koreksi'
): Buffer {
  const ringRows = items
    .filter((i) => i.terisi && i.sesuai)
    .map((inf) => {
      const s = inf.sesuai!.tagihan;
      const k = inf.koreksi?.tagihan ?? null;
      return {
        Tahun: inf.tahun,
        Bulan: angkaKeNamaBulan(inf.bulan),
        'MOP B&W': s.mop_bw,
        'MOP Color': s.mop_color,
        'Biaya B&W': s.biaya_bw,
        'Biaya Color': s.biaya_color,
        Rental: s.rental,
        PPN: Math.round(s.ppn),
        'Grand Total (Sesuai)': Math.round(s.total),
        'Grand Total di Excel': inf.excel_total !== null ? Math.round(inf.excel_total) : '',
        'MOP B&W (Koreksi)': k ? k.mop_bw : '',
        'MOP Color (Koreksi)': k ? k.mop_color : '',
        'Grand Total (Koreksi)': k ? Math.round(k.total) : '',
        Catatan: inf.anomali.length
          ? `Meter lalu tidak sama dengan ${inf.bulan_acuan?.label || 'bulan sebelumnya'}`
          : '',
      };
    });

  const mesinRows: Record<string, unknown>[] = [];
  for (const inf of items) {
    if (!inf.terisi || !inf.sesuai) continue;
    const chosen = mode === 'koreksi' && inf.koreksi ? inf.koreksi : inf.sesuai;
    for (const m of chosen.mesin) {
      mesinRows.push({
        Tahun: inf.tahun,
        Bulan: angkaKeNamaBulan(inf.bulan),
        Printer: m.printer_kode,
        Model: m.model || '',
        Lokasi: m.lokasi || '',
        Serial: m.serial || '',
        'Print Lalu': m.lalu.print ?? 0,
        'Print Kini': m.kini.print ?? 0,
        'A4 Lalu': m.lalu.a4 ?? 0,
        'A4 Kini': m.kini.a4 ?? 0,
        'A3 Lalu': m.lalu.a3 ?? 0,
        'A3 Kini': m.kini.a3 ?? 0,
        'B&W': m.bw,
        'Color A4': m.a4,
        'Color A3': m.a3,
        'Color Total': m.color,
      });
    }
  }

  const wb = XLSX.utils.book_new();
  const wsRing = XLSX.utils.json_to_sheet(ringRows);
  const wsMesin = XLSX.utils.json_to_sheet(mesinRows);
  wsRing['!cols'] = [
    { wch: 8 }, { wch: 12 }, { wch: 11 }, { wch: 11 }, { wch: 14 }, { wch: 14 },
    { wch: 14 }, { wch: 13 }, { wch: 20 }, { wch: 20 }, { wch: 16 }, { wch: 18 },
    { wch: 20 }, { wch: 38 },
  ];
  wsMesin['!cols'] = [
    { wch: 8 }, { wch: 12 }, { wch: 9 }, { wch: 20 }, { wch: 16 }, { wch: 14 },
    { wch: 12 }, { wch: 12 }, { wch: 11 }, { wch: 11 }, { wch: 11 }, { wch: 11 },
    { wch: 10 }, { wch: 11 }, { wch: 11 }, { wch: 12 },
  ];
  XLSX.utils.book_append_sheet(wb, wsRing, 'Ringkasan');
  XLSX.utils.book_append_sheet(wb, wsMesin, 'Per Mesin');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

function neutralizeFormula(val: string): string {
  if (val && ['=', '+', '-', '@', '\t', '\r'].includes(val[0])) {
    return `'${val}`;
  }
  return val;
}

export function buildUsersWorkbookBuffer(
  rows: Array<{
    user_id: string;
    nama: string;
    department: string;
    bw_copy: number;
    bw_print: number;
    color_copy: number;
    color_print: number;
    total: number;
  }>
): Buffer {
  const mapped = rows.map((r, idx) => ({
    No: idx + 1,
    'User ID': neutralizeFormula(r.user_id),
    'Nama Karyawan': neutralizeFormula(r.nama),
    Department: neutralizeFormula(r.department),
    'B&W Copy': r.bw_copy,
    'B&W Print': r.bw_print,
    'Color Copy': r.color_copy,
    'Color Print': r.color_print,
    'Total Klik': r.total,
  }));
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.json_to_sheet(mapped);
  ws['!cols'] = [
    { wch: 6 }, { wch: 12 }, { wch: 28 }, { wch: 20 },
    { wch: 11 }, { wch: 11 }, { wch: 11 }, { wch: 11 }, { wch: 12 },
  ];
  XLSX.utils.book_append_sheet(wb, ws, 'Daftar Pengguna');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

export function buildSummaryWorkbookBuffer(
  periodLabel: string,
  biaya: {
    BW: { klik: number; kuota: number; klik_non_free: number; biaya_non_free: number };
    COLOR: { klik: number; kuota: number; klik_non_free: number; biaya_non_free: number };
    TOTAL: { klik: number; nilai: number; nilai_gratis: number; biaya_non_free: number };
  },
  perDept: Array<{
    department: string;
    activeUsers: number;
    bwCopy: number;
    bwPrint: number;
    colorCopy: number;
    colorPrint: number;
    total: number;
    porsi: number;
    estNilai: number;
  }>,
  perPrinter: Array<{ kode: string; label: string; total: number; persen: number }>,
  topUsers: Array<{ rank: number; user_id: string; nama: string; department: string; total: number; porsi: number }>
): Buffer {
  const wb = XLSX.utils.book_new();
  const ringSheet = XLSX.utils.json_to_sheet([
    { Indikator: 'Periode Laporan', Nilai: periodLabel, Satuan: '', Keterangan: '' },
    { Indikator: 'Total Klik (Semua Unit)', Nilai: biaya.TOTAL.klik, Satuan: 'Klik', Keterangan: '' },
    { Indikator: 'Total B&W', Nilai: biaya.BW.klik, Satuan: 'Klik', Keterangan: `Kuota: ${biaya.BW.kuota}` },
    { Indikator: 'Kelebihan Kuota B&W', Nilai: biaya.BW.klik_non_free, Satuan: 'Klik', Keterangan: `Biaya: Rp ${Math.round(biaya.BW.biaya_non_free).toLocaleString('id-ID')}` },
    { Indikator: 'Total Color', Nilai: biaya.COLOR.klik, Satuan: 'Klik', Keterangan: `Kuota: ${biaya.COLOR.kuota}` },
    { Indikator: 'Kelebihan Kuota Color', Nilai: biaya.COLOR.klik_non_free, Satuan: 'Klik', Keterangan: `Biaya: Rp ${Math.round(biaya.COLOR.biaya_non_free).toLocaleString('id-ID')}` },
    { Indikator: 'Nilai Pemakaian Bruto', Nilai: Math.round(biaya.TOTAL.nilai), Satuan: 'Rp', Keterangan: 'Sebelum potongan kuota' },
    { Indikator: 'Nilai Gratis Kuota', Nilai: Math.round(biaya.TOTAL.nilai_gratis), Satuan: 'Rp', Keterangan: 'Hemat dari kontrak' },
    { Indikator: 'Estimasi Biaya Berbayar', Nilai: Math.round(biaya.TOTAL.biaya_non_free), Satuan: 'Rp', Keterangan: 'Di luar rental & PPN' },
  ]);
  ringSheet['!cols'] = [{ wch: 28 }, { wch: 22 }, { wch: 10 }, { wch: 34 }];

  const deptSheet = XLSX.utils.json_to_sheet(
    perDept.map((d, i) => ({
      No: i + 1,
      Departemen: neutralizeFormula(d.department),
      'Pengguna Aktif': d.activeUsers,
      'B&W Copy': d.bwCopy,
      'B&W Print': d.bwPrint,
      'Color Copy': d.colorCopy,
      'Color Print': d.colorPrint,
      'Total Klik': d.total,
      'Porsi (%)': Number(d.porsi.toFixed(1)),
      'Nilai Bruto (Rp)': Math.round(d.estNilai),
    }))
  );
  deptSheet['!cols'] = [{ wch: 6 }, { wch: 24 }, { wch: 15 }, { wch: 11 }, { wch: 11 }, { wch: 11 }, { wch: 11 }, { wch: 12 }, { wch: 11 }, { wch: 18 }];

  const printerSheet = XLSX.utils.json_to_sheet(
    perPrinter.map((p) => ({
      Kode: neutralizeFormula(p.kode),
      'Unit Printer': neutralizeFormula(p.label),
      'Total Klik': p.total,
      'Porsi (%)': Number(p.persen.toFixed(1)),
    }))
  );
  printerSheet['!cols'] = [{ wch: 10 }, { wch: 20 }, { wch: 14 }, { wch: 12 }];

  const topSheet = XLSX.utils.json_to_sheet(
    topUsers.map((u) => ({
      Peringkat: u.rank,
      'User ID': neutralizeFormula(u.user_id),
      'Nama Karyawan': neutralizeFormula(u.nama),
      Departemen: neutralizeFormula(u.department),
      'Total Klik': u.total,
      'Porsi (%)': Number(u.porsi.toFixed(1)),
    }))
  );
  topSheet['!cols'] = [{ wch: 10 }, { wch: 12 }, { wch: 28 }, { wch: 22 }, { wch: 13 }, { wch: 12 }];

  XLSX.utils.book_append_sheet(wb, ringSheet, 'Ringkasan');
  XLSX.utils.book_append_sheet(wb, deptSheet, 'Departemen');
  XLSX.utils.book_append_sheet(wb, printerSheet, 'Per Printer');
  XLSX.utils.book_append_sheet(wb, topSheet, 'Top Karyawan');
  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer;
}

