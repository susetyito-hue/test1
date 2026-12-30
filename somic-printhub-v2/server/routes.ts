import express, { type Request, type Response } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { getDb, type DbClient } from './db.ts';
import {
  hashPassword,
  verifyPassword,
  signToken,
  requireAuth,
  requireAdmin,
  checkLoginRateLimit,
  recordLoginFailure,
  clearLoginFailures,
  type AuthenticatedRequest,
} from './auth.ts';
import {
  DEFAULT_BIAYA,
  DEPT_UNKNOWN,
  METRICS_LIST,
  angkaKeNamaBulan,
  bersihkanId,
  hitungBiaya,
  susunBillingMultiTahun,
  type BiayaConfig,
  type BillingMonthRaw,
  type MetricKey,
} from './calculations.ts';
import {
  inspectSpreadsheet,
  parseBillingMeter,
  parseLogPrinter,
  parseMasterDepartment,
  buildBillingWorkbookBuffer,
  buildUsersWorkbookBuffer,
  buildSummaryWorkbookBuffer,
  type ParseOptions,
} from './excelParser.ts';

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }, // 15 MB max
});

async function loadBiayaConfig(db: DbClient): Promise<BiayaConfig> {
  const rows = await db.query<{ kunci: string; nilai: string }>('SELECT kunci, nilai FROM settings');
  const cfg: BiayaConfig = { ...DEFAULT_BIAYA };
  for (const r of rows) {
    if (r.kunci in cfg) {
      const val = Number(r.nilai);
      if (Number.isFinite(val) && val >= 0) {
        cfg[r.kunci as keyof BiayaConfig] = val;
      }
    }
  }
  return cfg;
}

async function getOrCreateDepartment(db: DbClient, nama: string): Promise<number> {
  const clean = nama.trim();
  const existing = await db.queryOne<{ id: number }>(
    'SELECT id FROM departments WHERE LOWER(nama) = LOWER(?)',
    [clean]
  );
  if (existing) return existing.id;
  const res = await db.execute('INSERT INTO departments (nama, keterangan) VALUES (?, ?)', [
    clean,
    '',
  ]);
  return res.insertId;
}

async function ensurePrinterExists(
  db: DbClient,
  kode: string,
  meta?: { model?: string; equipment?: string; serial?: string; lokasi?: string }
): Promise<void> {
  const cleanKode = kode.trim().toUpperCase();
  const existing = await db.queryOne<{ kode: string }>('SELECT kode FROM printers WHERE kode = ?', [
    cleanKode,
  ]);
  if (!existing) {
    await db.execute(
      'INSERT INTO printers (kode, model, equipment, serial, lokasi, urutan, aktif) VALUES (?, ?, ?, ?, ?, ?, 1)',
      [
        cleanKode,
        meta?.model || `Printer ${cleanKode}`,
        meta?.equipment || '',
        meta?.serial || '',
        meta?.lokasi || '',
        cleanKode.charCodeAt(0) - 64,
      ]
    );
  } else if (meta && (meta.model || meta.serial || meta.lokasi || meta.equipment)) {
    await db.execute(
      `UPDATE printers
       SET model = CASE WHEN ? <> '' THEN ? ELSE model END,
           equipment = CASE WHEN ? <> '' THEN ? ELSE equipment END,
           serial = CASE WHEN ? <> '' THEN ? ELSE serial END,
           lokasi = CASE WHEN ? <> '' THEN ? ELSE lokasi END
       WHERE kode = ?`,
      [
        meta.model || '', meta.model || '',
        meta.equipment || '', meta.equipment || '',
        meta.serial || '', meta.serial || '',
        meta.lokasi || '', meta.lokasi || '',
        cleanKode,
      ]
    );
  }
}

async function loadAllBillingComputed(db: DbClient, filterTahun?: number) {
  const cfg = await loadBiayaConfig(db);
  const monthRows = await db.query<{
    id: number;
    tahun: number;
    bulan: number;
    nama_sheet: string;
    rental: number;
    include_bw: number;
    tarif_bw: number;
    include_color: number;
    tarif_color: number;
    ppn_persen: number;
    excel_gran_total: number | null;
    catatan: string;
  }>('SELECT * FROM billing_months ORDER BY tahun ASC, bulan ASC');

  const readingRows = await db.query<{
    id: number;
    billing_month_id: number;
    printer_kode: string;
    bw_copy_lalu: number | null;
    bw_copy_kini: number | null;
    print_lalu: number | null;
    print_kini: number | null;
    a4_lalu: number | null;
    a4_kini: number | null;
    a3_lalu: number | null;
    a3_kini: number | null;
    model: string | null;
    equipment: string | null;
    serial: string | null;
    lokasi: string | null;
  }>(
    `SELECT r.*, p.model, p.equipment, p.serial, p.lokasi
     FROM billing_readings r
     LEFT JOIN printers p ON p.kode = r.printer_kode
     ORDER BY p.urutan ASC, r.printer_kode ASC`
  );

  const byMonth = new Map<number, typeof readingRows>();
  for (const r of readingRows) {
    const arr = byMonth.get(r.billing_month_id) || [];
    arr.push(r);
    byMonth.set(r.billing_month_id, arr);
  }

  const rawMonths: BillingMonthRaw[] = monthRows.map((m) => ({
    id: Number(m.id),
    tahun: Number(m.tahun),
    bulan: Number(m.bulan),
    nama_sheet: m.nama_sheet || '',
    catatan: m.catatan || '',
    excel_gran_total: m.excel_gran_total !== null && m.excel_gran_total !== undefined ? Number(m.excel_gran_total) : null,
    params: {
      rental: m.rental !== null && m.rental !== undefined ? Number(m.rental) : cfg.rental,
      include_bw: m.include_bw !== null && m.include_bw !== undefined ? Number(m.include_bw) : cfg.kuota_bw,
      tarif_bw: m.tarif_bw !== null && m.tarif_bw !== undefined ? Number(m.tarif_bw) : cfg.tarif_bw,
      include_color: m.include_color !== null && m.include_color !== undefined ? Number(m.include_color) : cfg.kuota_color,
      tarif_color: m.tarif_color !== null && m.tarif_color !== undefined ? Number(m.tarif_color) : cfg.tarif_color,
      ppn_persen: m.ppn_persen !== null && m.ppn_persen !== undefined ? Number(m.ppn_persen) : cfg.ppn,
    },
    readings: (byMonth.get(m.id) || []).map((r) => ({
      printer_kode: r.printer_kode,
      model: r.model || `Printer ${r.printer_kode}`,
      equipment: r.equipment || '',
      serial: r.serial || '',
      lokasi: r.lokasi || '',
      lalu: {
        bw_copy: r.bw_copy_lalu !== null ? Number(r.bw_copy_lalu) : null,
        print: r.print_lalu !== null ? Number(r.print_lalu) : null,
        a4: r.a4_lalu !== null ? Number(r.a4_lalu) : null,
        a3: r.a3_lalu !== null ? Number(r.a3_lalu) : null,
      },
      kini: {
        bw_copy: r.bw_copy_kini !== null ? Number(r.bw_copy_kini) : null,
        print: r.print_kini !== null ? Number(r.print_kini) : null,
        a4: r.a4_kini !== null ? Number(r.a4_kini) : null,
        a3: r.a3_kini !== null ? Number(r.a3_kini) : null,
      },
    })),
  }));

  // Compute across ALL years first so Jan 2027 checks Dec 2026!
  const computedAll = susunBillingMultiTahun(rawMonths);
  return filterTahun ? computedAll.filter((c) => c.tahun === filterTahun) : computedAll;
}

function sqlEscapeValue(val: unknown): string {
  if (val === null || val === undefined) return 'NULL';
  if (typeof val === 'number') return Number.isFinite(val) ? String(val) : 'NULL';
  if (typeof val === 'boolean') return val ? '1' : '0';
  const s = String(val)
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/\r/g, '\\r')
    .replace(/\n/g, '\\n');
  return `'${s}'`;
}

function errMsg(err: unknown): string {
  return err instanceof Error ? err.message : 'Terjadi kesalahan server.';
}

function parseActiveMetrics(raw: unknown): MetricKey[] {
  const all: MetricKey[] = ['bw_copy', 'color_copy', 'bw_print', 'color_print'];
  if (!raw || typeof raw !== 'string') return all;
  const list = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s): s is MetricKey => (all as string[]).includes(s));
  return list.length > 0 ? list : [];
}

export function createApiRouter() {
  const router = express.Router();

  // ==========================================================================
  // AUTH & SETUP AWAL
  // ==========================================================================
  router.get('/auth/status', async (_req: Request, res: Response) => {
    try {
      const db = getDb();
      const adminRow = await db.queryOne<{ cnt: number }>(
        "SELECT COUNT(*) AS cnt FROM app_users WHERE role = 'admin' AND aktif = 1"
      );
      const hasAdmin = Number(adminRow?.cnt || 0) > 0;
      const envAdminEnabled = Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0);
      res.json({
        hasAdmin: hasAdmin || envAdminEnabled,
        needsSetup: !hasAdmin && !envAdminEnabled,
        dbDriver: db.driver,
        dbLabel: db.label,
      });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.post('/auth/setup', async (req: Request, res: Response) => {
    const schema = z.object({
      nama: z.string().trim().min(2, 'Nama minimal 2 karakter').max(120),
      username: z.string().trim().min(3, 'Username minimal 3 karakter').max(60).regex(/^[a-zA-Z0-9._-]+$/, 'Username hanya boleh huruf, angka, titik, strip, atau underscore'),
      password: z.string().min(6, 'Password minimal 6 karakter').max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }

    try {
      const db = getDb();
      const envAdminEnabled = Boolean(process.env.ADMIN_PASSWORD && process.env.ADMIN_PASSWORD.trim().length > 0);
      if (envAdminEnabled) {
        res.status(403).json({ error: 'Setup awal dinonaktifkan karena ADMIN_PASSWORD telah diatur.' });
        return;
      }

      const result = await db.transaction(async (tx) => {
        const existing = await tx.queryOne<{ cnt: number }>(
          "SELECT COUNT(*) AS cnt FROM app_users WHERE role = 'admin'"
        );
        if (Number(existing?.cnt || 0) > 0) {
          throw new Error('ALREADY_CLAIMED');
        }
        const hash = hashPassword(parsed.data.password);
        const ins = await tx.execute(
          "INSERT INTO app_users (username, nama, password_hash, role, aktif) VALUES (?, ?, ?, 'admin', 1)",
          [parsed.data.username.toLowerCase(), parsed.data.nama, hash]
        );
        return {
          id: ins.insertId,
          username: parsed.data.username.toLowerCase(),
          nama: parsed.data.nama,
          role: 'admin' as const,
        };
      });

      const token = signToken(result);
      res.status(201).json({ token, user: result });
    } catch (err) {
      if (err instanceof Error && err.message === 'ALREADY_CLAIMED') {
        res.status(409).json({ error: 'Akun Admin sudah dibuat sebelumnya. Silakan login.' });
        return;
      }
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.post('/auth/login', async (req: Request, res: Response) => {
    const clientIp = req.ip || req.socket.remoteAddress || 'unknown';
    if (!checkLoginRateLimit(clientIp)) {
      res.status(429).json({
        error: 'Terlalu banyak percobaan masuk yang gagal. Silakan tunggu beberapa menit lalu coba kembali.',
      });
      return;
    }

    const schema = z.object({
      username: z.string().trim().min(1, 'Username wajib diisi'),
      password: z.string().min(1, 'Password wajib diisi'),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }

    try {
      const db = getDb();
      const uname = parsed.data.username.toLowerCase();
      const user = await db.queryOne<{
        id: number;
        username: string;
        nama: string;
        password_hash: string;
        role: 'admin' | 'viewer';
        aktif: number;
      }>('SELECT * FROM app_users WHERE LOWER(username) = ?', [uname]);

      if (!user || !user.aktif || !verifyPassword(parsed.data.password, user.password_hash)) {
        // Optional env admin override
        const envPass = process.env.ADMIN_PASSWORD;
        if (envPass && uname === 'admin' && parsed.data.password === envPass) {
          clearLoginFailures(clientIp);
          const envUser = { id: 0, username: 'admin', nama: 'Administrator', role: 'admin' as const };
          res.json({ token: signToken(envUser), user: envUser });
          return;
        }
        recordLoginFailure(clientIp);
        res.status(401).json({ error: 'Username atau password salah.' });
        return;
      }

      clearLoginFailures(clientIp);
      const sessionUser = {
        id: Number(user.id),
        username: user.username,
        nama: user.nama,
        role: user.role,
      };
      res.json({ token: signToken(sessionUser), user: sessionUser });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.get('/auth/me', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    res.json({ user: req.user });
  });

  router.post('/auth/change-password', requireAuth, async (req: AuthenticatedRequest, res: Response) => {
    const schema = z.object({
      oldPassword: z.string().min(1),
      newPassword: z.string().min(6, 'Password baru minimal 6 karakter').max(128),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }
    try {
      const db = getDb();
      const row = await db.queryOne<{ id: number; password_hash: string }>(
        'SELECT id, password_hash FROM app_users WHERE id = ?',
        [req.user!.id]
      );
      if (!row || !verifyPassword(parsed.data.oldPassword, row.password_hash)) {
        res.status(400).json({ error: 'Password lama tidak sesuai.' });
        return;
      }
      await db.execute('UPDATE app_users SET password_hash = ? WHERE id = ?', [
        hashPassword(parsed.data.newPassword),
        req.user!.id,
      ]);
      res.json({ ok: true, message: 'Password berhasil diperbarui.' });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // All routes below require valid login
  router.use(requireAuth);

  // ==========================================================================
  // META & OVERVIEW PERIODS
  // ==========================================================================
  router.get('/meta', async (_req: Request, res: Response) => {
    try {
      const db = getDb();
      const logPeriods = await db.query<{ tahun: number; bulan: number }>(
        'SELECT DISTINCT tahun, bulan FROM usage_logs ORDER BY tahun ASC, bulan ASC'
      );
      const billingPeriods = await db.query<{ tahun: number; bulan: number }>(
        'SELECT DISTINCT tahun, bulan FROM billing_months ORDER BY tahun ASC, bulan ASC'
      );
      const printers = await db.query(
        'SELECT kode, model, equipment, serial, lokasi, urutan, aktif FROM printers ORDER BY urutan ASC, kode ASC'
      );
      const departments = await db.query(
        `SELECT d.id, d.nama, d.keterangan, COUNT(e.user_id) AS jumlah_user
         FROM departments d
         LEFT JOIN employees e ON e.department_id = d.id
         GROUP BY d.id, d.nama, d.keterangan
         ORDER BY d.nama ASC`
      );
      const unknownCountRow = await db.queryOne<{ cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM employees WHERE department_id IS NULL'
      );
      const empCountRow = await db.queryOne<{ cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM employees'
      );
      const settings = await loadBiayaConfig(db);

      const yearSet = new Set<number>();
      for (const p of logPeriods) yearSet.add(Number(p.tahun));
      for (const p of billingPeriods) yearSet.add(Number(p.tahun));
      const years = Array.from(yearSet).sort((a, b) => a - b);

      // Count billing anomalies for sidebar badge
      const billingAll = await loadAllBillingComputed(db);
      const anomalyCount = billingAll.filter(
        (b) => b.anomali.length > 0 || b.cocok_excel === false
      ).length;

      res.json({
        dbDriver: db.driver,
        dbLabel: db.label,
        years,
        logPeriods: logPeriods.map((p) => ({ tahun: Number(p.tahun), bulan: Number(p.bulan) })),
        billingPeriods: billingPeriods.map((p) => ({ tahun: Number(p.tahun), bulan: Number(p.bulan) })),
        printers,
        departments,
        hasUnknownDept: Number(unknownCountRow?.cnt || 0) > 0,
        totalEmployees: Number(empCountRow?.cnt || 0),
        settings,
        anomalyCount,
      });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // ==========================================================================
  // DASHBOARD & BIAYA
  // ==========================================================================
  router.get('/dashboard', async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const tahun = Number(req.query.tahun);
      const bulan = Number(req.query.bulan);
      const dept = typeof req.query.dept === 'string' ? req.query.dept : 'ALL';
      const printerFilter = typeof req.query.printer === 'string' ? req.query.printer : 'ALL';
      const limit = Math.min(Math.max(Number(req.query.limit) || 10, 1), 100);
      const activeMetrics = parseActiveMetrics(req.query.metrics);
      const cfg = await loadBiayaConfig(db);

      if (!tahun || !bulan) {
        res.json({
          empty: true,
          cfg,
          biaya: hitungBiaya(0, 0, cfg),
          printers: [],
          perPrinter: [],
          perJenis: [],
          topUsers: [],
          grandTotalFiltered: 0,
          grandTotalRpFiltered: 0,
        });
        return;
      }

      const printers = await db.query<{ kode: string; model: string; aktif: number }>(
        'SELECT kode, model, aktif FROM printers ORDER BY urutan ASC, kode ASC'
      );

      // All rows for this month (used for KPI cards — matching Python: always ALL departments!)
      const allRows = await db.query<{
        user_id: string;
        nama: string;
        department: string | null;
        printer_kode: string;
        bw_copy: number;
        color_copy: number;
        bw_print: number;
        color_print: number;
      }>(
        `SELECT u.user_id, COALESCE(e.nama, u.user_id) AS nama, d.nama AS department,
                u.printer_kode, u.bw_copy, u.color_copy, u.bw_print, u.color_print
         FROM usage_logs u
         LEFT JOIN employees e ON e.user_id = u.user_id
         LEFT JOIN departments d ON d.id = e.department_id
         WHERE u.tahun = ? AND u.bulan = ?`,
        [tahun, bulan]
      );

      const allBw = allRows.reduce((s, r) => s + Number(r.bw_copy) + Number(r.bw_print), 0);
      const allColor = allRows.reduce((s, r) => s + Number(r.color_copy) + Number(r.color_print), 0);
      const biaya = hitungBiaya(allBw, allColor, cfg);

      // Filtered rows for charts & top users
      const filtered = allRows.filter((r) => {
        const userDept = r.department || DEPT_UNKNOWN;
        if (dept !== 'ALL' && userDept !== dept) return false;
        return true;
      });

      const sumMetrics = (r: (typeof allRows)[number], keys: MetricKey[]) =>
        keys.reduce((s, k) => s + Number(r[k] || 0), 0);

      const perPrinterMap = new Map<string, number>();
      for (const p of printers) perPrinterMap.set(p.kode, 0);
      for (const r of filtered) {
        const prev = perPrinterMap.get(r.printer_kode) ?? 0;
        perPrinterMap.set(r.printer_kode, prev + sumMetrics(r, activeMetrics));
      }
      const totalPrinterClicks = Array.from(perPrinterMap.values()).reduce((s, v) => s + v, 0);
      const perPrinter = printers.map((p) => {
        const total = perPrinterMap.get(p.kode) ?? 0;
        return {
          kode: p.kode,
          label: `Printer ${p.kode}`,
          total,
          persen: totalPrinterClicks > 0 ? (total / totalPrinterClicks) * 100 : 0,
        };
      });

      // Detail per jenis (respects printer filter)
      const filteredDetail =
        printerFilter !== 'ALL'
          ? filtered.filter((r) => r.printer_kode === printerFilter)
          : filtered;

      const perJenis = METRICS_LIST.filter((m) => activeMetrics.includes(m.key)).map((m) => {
        const jumlah = filteredDetail.reduce((s, r) => s + Number(r[m.key] || 0), 0);
        const tarif = m.jenis === 'BW' ? cfg.tarif_bw : cfg.tarif_color;
        return {
          key: m.key,
          label: m.label,
          jenis: m.jenis,
          jumlah,
          rp: jumlah * tarif,
        };
      });

      // Top users
      const userMap = new Map<
        string,
        { user_id: string; nama: string; department: string; total: number }
      >();
      for (const r of filtered) {
        const val = sumMetrics(r, activeMetrics);
        const existing = userMap.get(r.user_id);
        if (existing) {
          existing.total += val;
        } else {
          userMap.set(r.user_id, {
            user_id: r.user_id,
            nama: r.nama || r.user_id,
            department: r.department || DEPT_UNKNOWN,
            total: val,
          });
        }
      }
      const totalFiltered = Array.from(userMap.values()).reduce((s, u) => s + u.total, 0);
      const topUsers = Array.from(userMap.values())
        .filter((u) => u.total > 0)
        .sort((a, b) => b.total - a.total || a.nama.localeCompare(b.nama))
        .slice(0, limit)
        .map((u, idx) => ({
          rank: idx + 1,
          ...u,
          porsi: totalFiltered > 0 ? (u.total / totalFiltered) * 100 : 0,
        }));

      // Department breakdown (always respects activeMetrics across ALL departments for overview clarity)
      const deptMap = new Map<
        string,
        { department: string; bw: number; color: number; total: number; estNilai: number; users: Set<string> }
      >();
      const activeUserSet = new Set<string>();
      let allCopy = 0;
      let allPrint = 0;
      for (const r of allRows) {
        const dName = r.department || DEPT_UNKNOWN;
        const bc = Number(r.bw_copy || 0);
        const bp = Number(r.bw_print || 0);
        const cc = Number(r.color_copy || 0);
        const cp = Number(r.color_print || 0);
        const rowTotalAll = bc + bp + cc + cp;
        if (rowTotalAll > 0) {
          activeUserSet.add(r.user_id);
        }
        allCopy += bc + cc;
        allPrint += bp + cp;

        const bwVal =
          (activeMetrics.includes('bw_copy') ? bc : 0) +
          (activeMetrics.includes('bw_print') ? bp : 0);
        const cVal =
          (activeMetrics.includes('color_copy') ? cc : 0) +
          (activeMetrics.includes('color_print') ? cp : 0);
        const cur = deptMap.get(dName) || {
          department: dName,
          bw: 0,
          color: 0,
          total: 0,
          estNilai: 0,
          users: new Set<string>(),
        };
        cur.bw += bwVal;
        cur.color += cVal;
        cur.total += bwVal + cVal;
        cur.estNilai += bwVal * cfg.tarif_bw + cVal * cfg.tarif_color;
        if (bwVal + cVal > 0) cur.users.add(r.user_id);
        deptMap.set(dName, cur);
      }
      const totalAllDept = Array.from(deptMap.values()).reduce((s, d) => s + d.total, 0);
      const perDepartment = Array.from(deptMap.values())
        .filter((d) => d.total > 0)
        .sort((a, b) => b.total - a.total)
        .map((d) => ({
          department: d.department,
          bw: d.bw,
          color: d.color,
          total: d.total,
          activeUsers: d.users.size,
          estNilai: Math.round(d.estNilai),
          porsi: totalAllDept > 0 ? (d.total / totalAllDept) * 100 : 0,
        }));

      // Monthly trend (up to last 12 periods across all years)
      const trendRows = await db.query<{
        tahun: number;
        bulan: number;
        bw: number;
        color: number;
      }>(
        `SELECT tahun, bulan,
                SUM(bw_copy + bw_print) AS bw,
                SUM(color_copy + color_print) AS color
         FROM usage_logs
         GROUP BY tahun, bulan
         ORDER BY tahun ASC, bulan ASC`
      );
      const monthlyTrend = trendRows.slice(-12).map((t) => {
        const b = hitungBiaya(Number(t.bw || 0), Number(t.color || 0), cfg);
        return {
          tahun: Number(t.tahun),
          bulan: Number(t.bulan),
          label: `${angkaKeNamaBulan(Number(t.bulan)).slice(0, 3)} ${String(t.tahun).slice(-2)}`,
          bw: Number(t.bw || 0),
          color: Number(t.color || 0),
          total: Number(t.bw || 0) + Number(t.color || 0),
          biayaNonFree: b.TOTAL.biaya_non_free,
          isSelected: Number(t.tahun) === tahun && Number(t.bulan) === bulan,
        };
      });

      // Previous period comparison & 3-month rolling average
      const curIdx = trendRows.findIndex(
        (t) => Number(t.tahun) === tahun && Number(t.bulan) === bulan
      );
      let prevDelta: {
        label: string;
        prevKlik: number;
        persenKlik: number | null;
        prevNonFree: number;
      } | null = null;
      if (curIdx > 0) {
        const prevRow = trendRows[curIdx - 1];
        const prevBw = Number(prevRow.bw || 0);
        const prevColor = Number(prevRow.color || 0);
        const prevKlik = prevBw + prevColor;
        const prevBiaya = hitungBiaya(prevBw, prevColor, cfg);
        prevDelta = {
          label: `${angkaKeNamaBulan(Number(prevRow.bulan))} ${prevRow.tahun}`,
          prevKlik,
          persenKlik: prevKlik > 0 ? ((biaya.TOTAL.klik - prevKlik) / prevKlik) * 100 : null,
          prevNonFree: prevBiaya.TOTAL.biaya_non_free,
        };
      }

      const rollingSlice =
        curIdx >= 0 ? trendRows.slice(Math.max(0, curIdx - 2), curIdx + 1) : trendRows.slice(-3);
      const rollingAvgClicks =
        rollingSlice.length > 0
          ? rollingSlice.reduce((s, r) => s + Number(r.bw || 0) + Number(r.color || 0), 0) /
            rollingSlice.length
          : 0;
      const topPrinterSorted = [...perPrinter].sort((a, b) => b.total - a.total)[0] || null;
      const activeUsersCount = activeUserSet.size;
      const copyPrintTotal = allCopy + allPrint;
      const insights = {
        activeUsers: activeUsersCount,
        colorSharePct: biaya.TOTAL.klik > 0 ? (biaya.COLOR.klik / biaya.TOTAL.klik) * 100 : 0,
        avgClicksPerUser: activeUsersCount > 0 ? biaya.TOTAL.klik / activeUsersCount : 0,
        rollingAvgClicks: Math.round(rollingAvgClicks),
        topDepartment: perDepartment[0]
          ? {
              department: perDepartment[0].department,
              total: perDepartment[0].total,
              porsi: perDepartment[0].porsi,
            }
          : null,
        topPrinter:
          topPrinterSorted && topPrinterSorted.total > 0 ? topPrinterSorted : null,
        copyVsPrint: {
          copy: allCopy,
          print: allPrint,
          copyPct: copyPrintTotal > 0 ? (allCopy / copyPrintTotal) * 100 : 0,
          printPct: copyPrintTotal > 0 ? (allPrint / copyPrintTotal) * 100 : 0,
        },
      };

      res.json({
        empty: allRows.length === 0,
        tahun,
        bulan,
        cfg,
        biaya,
        perPrinter,
        perJenis,
        perDepartment,
        monthlyTrend,
        prevDelta,
        insights,
        topUsers,
        grandTotalFiltered: totalFiltered,
        grandTotalDetail: perJenis.reduce((s, j) => s + j.jumlah, 0),
        grandTotalRpDetail: perJenis.reduce((s, j) => s + j.rp, 0),
      });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // ==========================================================================
  // DAFTAR PENGGUNA & ANALISIS INDIVIDU
  // ==========================================================================
  router.get('/users', async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const tahun = Number(req.query.tahun) || 0;
      const bulan = Number(req.query.bulan) || 0;
      const dept = typeof req.query.dept === 'string' ? req.query.dept : 'ALL';
      const search = typeof req.query.search === 'string' ? req.query.search.trim().toLowerCase() : '';
      const sort = typeof req.query.sort === 'string' ? req.query.sort : 'nama';
      const dir = req.query.dir === 'desc' ? -1 : 1;

      const employees = await db.query<{
        user_id: string;
        nama: string;
        department_id: number | null;
        department: string | null;
        aktif: number;
      }>(
        `SELECT e.user_id, e.nama, e.department_id, d.nama AS department, e.aktif
         FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id`
      );

      let usageRows: Array<{
        user_id: string;
        bw_copy: number;
        color_copy: number;
        bw_print: number;
        color_print: number;
      }> = [];
      if (tahun && bulan) {
        usageRows = await db.query(
          `SELECT user_id,
                  SUM(bw_copy) AS bw_copy,
                  SUM(color_copy) AS color_copy,
                  SUM(bw_print) AS bw_print,
                  SUM(color_print) AS color_print
           FROM usage_logs
           WHERE tahun = ? AND bulan = ?
           GROUP BY user_id`,
          [tahun, bulan]
        );
      }

      const usageMap = new Map(usageRows.map((u) => [u.user_id, u]));
      let list = employees.map((e) => {
        const u = usageMap.get(e.user_id);
        const bw_copy = Number(u?.bw_copy || 0);
        const bw_print = Number(u?.bw_print || 0);
        const color_copy = Number(u?.color_copy || 0);
        const color_print = Number(u?.color_print || 0);
        return {
          user_id: e.user_id,
          nama: e.nama,
          department_id: e.department_id,
          department: e.department || DEPT_UNKNOWN,
          aktif: Boolean(e.aktif),
          bw_copy,
          bw_print,
          color_copy,
          color_print,
          total: bw_copy + bw_print + color_copy + color_print,
        };
      });

      if (search) {
        list = list.filter(
          (r) =>
            r.user_id.toLowerCase().includes(search) ||
            r.nama.toLowerCase().includes(search)
        );
      }
      if (dept !== 'ALL') {
        list = list.filter((r) => r.department === dept);
      }

      list.sort((a, b) => {
        if (sort === 'user_id') {
          const an = /^\d+$/.test(a.user_id);
          const bn = /^\d+$/.test(b.user_id);
          if (an && bn) return (Number(a.user_id) - Number(b.user_id)) * dir;
          return a.user_id.localeCompare(b.user_id) * dir;
        }
        if (sort === 'department') return a.department.localeCompare(b.department) * dir;
        if (sort === 'total') return (a.total - b.total) * dir;
        return a.nama.localeCompare(b.nama) * dir;
      });

      res.json({ totalAll: employees.length, rows: list });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.get('/users/:userId/analysis', async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const userId = String(req.params.userId);
      const tahun = Number(req.query.tahun) || 0;
      const bulan = Number(req.query.bulan) || 0;
      const printerFilter = typeof req.query.printer === 'string' ? req.query.printer : 'ALL';
      const activeMetrics = parseActiveMetrics(req.query.metrics);
      const cfg = await loadBiayaConfig(db);

      const employee = await db.queryOne<{
        user_id: string;
        nama: string;
        department: string | null;
      }>(
        `SELECT e.user_id, e.nama, d.nama AS department
         FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id
         WHERE e.user_id = ?`,
        [userId]
      );
      if (!employee) {
        res.status(404).json({ error: 'Pengguna tidak ditemukan.' });
        return;
      }

      const printers = await db.query<{ kode: string }>(
        'SELECT kode FROM printers ORDER BY urutan ASC, kode ASC'
      );

      const allUserLogs = await db.query<{
        id: number;
        tahun: number;
        bulan: number;
        printer_kode: string;
        bw_copy: number;
        color_copy: number;
        bw_print: number;
        color_print: number;
      }>(
        'SELECT * FROM usage_logs WHERE user_id = ? ORDER BY tahun ASC, bulan ASC, printer_kode ASC',
        [userId]
      );

      const currentMonthLogs = allUserLogs.filter(
        (l) => Number(l.tahun) === tahun && Number(l.bulan) === bulan
      );

      const sumKey = (rows: typeof allUserLogs, k: MetricKey) =>
        rows.reduce((s, r) => s + Number(r[k] || 0), 0);

      const totalKlik = METRICS_LIST.reduce((s, m) => s + sumKey(currentMonthLogs, m.key), 0);
      const estimasiBiaya = METRICS_LIST.reduce((s, m) => {
        const tarif = m.jenis === 'BW' ? cfg.tarif_bw : cfg.tarif_color;
        return s + sumKey(currentMonthLogs, m.key) * tarif;
      }, 0);

      const perPrinter = printers.map((p) => {
        const sub = currentMonthLogs.filter((l) => l.printer_kode === p.kode);
        const total = activeMetrics.reduce((s, k) => s + sumKey(sub, k), 0);
        return { kode: p.kode, label: `Printer ${p.kode}`, total };
      });

      const subDetail =
        printerFilter !== 'ALL'
          ? currentMonthLogs.filter((l) => l.printer_kode === printerFilter)
          : currentMonthLogs;
      const perJenis = METRICS_LIST.map((m) => {
        const jumlah = sumKey(subDetail, m.key);
        const tarif = m.jenis === 'BW' ? cfg.tarif_bw : cfg.tarif_color;
        return { key: m.key, label: m.label, jenis: m.jenis, jumlah, rp: jumlah * tarif };
      });

      // Trend across ALL available log periods (multi-year!)
      const periods = await db.query<{ tahun: number; bulan: number }>(
        'SELECT DISTINCT tahun, bulan FROM usage_logs ORDER BY tahun ASC, bulan ASC'
      );
      const tren = periods.map((p) => {
        const sub = allUserLogs.filter(
          (l) => Number(l.tahun) === Number(p.tahun) && Number(l.bulan) === Number(p.bulan)
        );
        const total = activeMetrics.reduce((s, k) => s + sumKey(sub, k), 0);
        const label = `${angkaKeNamaBulan(Number(p.bulan)).slice(0, 3)} ${String(p.tahun).slice(-2)}`;
        return {
          tahun: Number(p.tahun),
          bulan: Number(p.bulan),
          label,
          total,
          isSelected: Number(p.tahun) === tahun && Number(p.bulan) === bulan,
        };
      });

      res.json({
        user: {
          user_id: employee.user_id,
          nama: employee.nama,
          department: employee.department || DEPT_UNKNOWN,
        },
        totalKlik,
        estimasiBiaya,
        perPrinter,
        perJenis,
        tren,
        rawLogsCurrentMonth: currentMonthLogs,
      });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // ==========================================================================
  // BILLING METER (MULTI-TAHUN + CROSS-REFERENCE LOG)
  // ==========================================================================
  router.get('/billing', async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const filterTahun = req.query.tahun ? Number(req.query.tahun) : undefined;
      const computed = await loadAllBillingComputed(db, filterTahun || undefined);

      // Build cross-reference map from usage_logs: "tahun-bulan-printer" -> { bw, color }
      const logRefs = await db.query<{
        tahun: number;
        bulan: number;
        printer_kode: string;
        bw: number;
        color: number;
      }>(
        `SELECT tahun, bulan, printer_kode,
                SUM(bw_copy + bw_print) AS bw,
                SUM(color_copy + color_print) AS color
         FROM usage_logs
         GROUP BY tahun, bulan, printer_kode`
      );
      const refMap = new Map<string, { bw: number; color: number }>();
      for (const r of logRefs) {
        refMap.set(`${r.tahun}-${r.bulan}-${r.printer_kode}`, {
          bw: Number(r.bw || 0),
          color: Number(r.color || 0),
        });
      }

      const items = computed.map((c) => {
        const attachLogs = (ev: typeof c.sesuai) => {
          if (!ev) return null;
          return {
            ...ev,
            mesin: ev.mesin.map((m) => {
              const ref = refMap.get(`${c.tahun}-${c.bulan}-${m.printer_kode}`) || null;
              return { ...m, log_bw: ref ? ref.bw : null, log_color: ref ? ref.color : null };
            }),
          };
        };
        return {
          ...c,
          sesuai: attachLogs(c.sesuai),
          koreksi: attachLogs(c.koreksi),
        };
      });

      const cfg = await loadBiayaConfig(db);
      res.json({ items, defaultParams: cfg });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // ==========================================================================
  // READ MASTER DATA & IMPORT HISTORY
  // ==========================================================================
  router.get('/departments', async (_req: Request, res: Response) => {
    try {
      const db = getDb();
      const rows = await db.query(
        `SELECT d.id, d.nama, d.keterangan, COUNT(e.user_id) AS jumlah_user
         FROM departments d
         LEFT JOIN employees e ON e.department_id = d.id
         GROUP BY d.id, d.nama, d.keterangan
         ORDER BY d.nama ASC`
      );
      res.json({ rows });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.get('/printers', async (_req: Request, res: Response) => {
    try {
      const db = getDb();
      const rows = await db.query('SELECT * FROM printers ORDER BY urutan ASC, kode ASC');
      res.json({ rows });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.get('/settings', async (_req: Request, res: Response) => {
    try {
      const db = getDb();
      res.json({ settings: await loadBiayaConfig(db) });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.get('/imports', async (_req: Request, res: Response) => {
    try {
      const db = getDb();
      const rows = await db.query(
        'SELECT * FROM import_history ORDER BY id DESC LIMIT 100'
      );
      res.json({ rows });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // ==========================================================================
  // EXPORTS (BOTH ADMIN & VIEWER)
  // ==========================================================================
  router.get('/export/billing', async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const tahun = req.query.tahun ? Number(req.query.tahun) : undefined;
      const mode = req.query.mode === 'koreksi' ? 'koreksi' : 'sesuai';
      const items = await loadAllBillingComputed(db, tahun || undefined);
      const buf = buildBillingWorkbookBuffer(items, mode);
      const suffix = tahun ? `_${tahun}` : '_SemuaTahun';
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="Ringkasan_Billing_Meter${suffix}.xlsx"`
      );
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.get('/export/users', async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const tahun = Number(req.query.tahun) || 0;
      const bulan = Number(req.query.bulan) || 0;
      const dept = typeof req.query.dept === 'string' ? req.query.dept : 'ALL';

      const employees = await db.query<{ user_id: string; nama: string; department: string | null }>(
        `SELECT e.user_id, e.nama, d.nama AS department
         FROM employees e
         LEFT JOIN departments d ON d.id = e.department_id
         ORDER BY e.nama ASC`
      );
      const usageRows =
        tahun && bulan
          ? await db.query<{
              user_id: string;
              bw_copy: number;
              bw_print: number;
              color_copy: number;
              color_print: number;
            }>(
              `SELECT user_id, SUM(bw_copy) AS bw_copy, SUM(bw_print) AS bw_print,
                      SUM(color_copy) AS color_copy, SUM(color_print) AS color_print
               FROM usage_logs WHERE tahun = ? AND bulan = ? GROUP BY user_id`,
              [tahun, bulan]
            )
          : [];
      const uMap = new Map(usageRows.map((u) => [u.user_id, u]));
      const rows = employees
        .map((e) => {
          const u = uMap.get(e.user_id);
          const bw_copy = Number(u?.bw_copy || 0);
          const bw_print = Number(u?.bw_print || 0);
          const color_copy = Number(u?.color_copy || 0);
          const color_print = Number(u?.color_print || 0);
          return {
            user_id: e.user_id,
            nama: e.nama,
            department: e.department || DEPT_UNKNOWN,
            bw_copy,
            bw_print,
            color_copy,
            color_print,
            total: bw_copy + bw_print + color_copy + color_print,
          };
        })
        .filter((r) => dept === 'ALL' || r.department === dept);

      const buf = buildUsersWorkbookBuffer(rows);
      const periodLabel = tahun && bulan ? `_${angkaKeNamaBulan(bulan)}_${tahun}` : '';
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="Daftar_Pengguna_Printer${periodLabel}.xlsx"`
      );
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.get('/departments/summary', async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const tahun = Number(req.query.tahun) || 0;
      const bulan = Number(req.query.bulan) || 0;
      const cfg = await loadBiayaConfig(db);
      if (!tahun || !bulan) {
        res.json({ rows: [], totalClicks: 0, totalNilai: 0 });
        return;
      }
      const raw = await db.query<{
        user_id: string;
        department: string | null;
        printer_kode: string;
        bw_copy: number;
        bw_print: number;
        color_copy: number;
        color_print: number;
      }>(
        `SELECT u.user_id, d.nama AS department, u.printer_kode,
                u.bw_copy, u.bw_print, u.color_copy, u.color_print
         FROM usage_logs u
         LEFT JOIN employees e ON e.user_id = u.user_id
         LEFT JOIN departments d ON d.id = e.department_id
         WHERE u.tahun = ? AND u.bulan = ?`,
        [tahun, bulan]
      );
      const map = new Map<
        string,
        {
          department: string;
          users: Set<string>;
          printers: Map<string, number>;
          bwCopy: number;
          bwPrint: number;
          colorCopy: number;
          colorPrint: number;
          total: number;
          estNilai: number;
        }
      >();
      let totalClicks = 0;
      let totalNilai = 0;
      for (const r of raw) {
        const dName = r.department || DEPT_UNKNOWN;
        const bc = Number(r.bw_copy || 0);
        const bp = Number(r.bw_print || 0);
        const cc = Number(r.color_copy || 0);
        const cp = Number(r.color_print || 0);
        const tot = bc + bp + cc + cp;
        const nilai = (bc + bp) * cfg.tarif_bw + (cc + cp) * cfg.tarif_color;
        const cur = map.get(dName) || {
          department: dName,
          users: new Set<string>(),
          printers: new Map<string, number>(),
          bwCopy: 0,
          bwPrint: 0,
          colorCopy: 0,
          colorPrint: 0,
          total: 0,
          estNilai: 0,
        };
        cur.bwCopy += bc;
        cur.bwPrint += bp;
        cur.colorCopy += cc;
        cur.colorPrint += cp;
        cur.total += tot;
        cur.estNilai += nilai;
        if (tot > 0) {
          cur.users.add(r.user_id);
          cur.printers.set(r.printer_kode, (cur.printers.get(r.printer_kode) || 0) + tot);
        }
        map.set(dName, cur);
        totalClicks += tot;
        totalNilai += nilai;
      }
      const rows = Array.from(map.values())
        .filter((d) => d.total > 0)
        .sort((a, b) => b.total - a.total)
        .map((d) => {
          const topP = Array.from(d.printers.entries()).sort((a, b) => b[1] - a[1])[0]?.[0] || '-';
          return {
            department: d.department,
            activeUsers: d.users.size,
            bwCopy: d.bwCopy,
            bwPrint: d.bwPrint,
            colorCopy: d.colorCopy,
            colorPrint: d.colorPrint,
            total: d.total,
            porsi: totalClicks > 0 ? (d.total / totalClicks) * 100 : 0,
            estNilai: Math.round(d.estNilai),
            topPrinter: topP,
          };
        });
      res.json({ rows, totalClicks, totalNilai: Math.round(totalNilai) });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.get('/export/summary', async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const tahun = Number(req.query.tahun) || 0;
      const bulan = Number(req.query.bulan) || 0;
      if (!tahun || !bulan) {
        res.status(400).json({ error: 'Periode tahun dan bulan wajib dipilih.' });
        return;
      }
      const cfg = await loadBiayaConfig(db);
      const printers = await db.query<{ kode: string }>('SELECT kode FROM printers ORDER BY urutan ASC, kode ASC');
      const allRows = await db.query<{
        user_id: string;
        nama: string;
        department: string | null;
        printer_kode: string;
        bw_copy: number;
        bw_print: number;
        color_copy: number;
        color_print: number;
      }>(
        `SELECT u.user_id, COALESCE(e.nama, u.user_id) AS nama, d.nama AS department,
                u.printer_kode, u.bw_copy, u.bw_print, u.color_copy, u.color_print
         FROM usage_logs u
         LEFT JOIN employees e ON e.user_id = u.user_id
         LEFT JOIN departments d ON d.id = e.department_id
         WHERE u.tahun = ? AND u.bulan = ?`,
        [tahun, bulan]
      );
      const allBw = allRows.reduce((s, r) => s + Number(r.bw_copy) + Number(r.bw_print), 0);
      const allColor = allRows.reduce((s, r) => s + Number(r.color_copy) + Number(r.color_print), 0);
      const biaya = hitungBiaya(allBw, allColor, cfg);

      const dMap = new Map<
        string,
        { department: string; users: Set<string>; bwCopy: number; bwPrint: number; colorCopy: number; colorPrint: number; total: number; estNilai: number }
      >();
      const pMap = new Map<string, number>();
      for (const p of printers) pMap.set(p.kode, 0);
      const uMap = new Map<string, { user_id: string; nama: string; department: string; total: number }>();

      for (const r of allRows) {
        const dName = r.department || DEPT_UNKNOWN;
        const bc = Number(r.bw_copy || 0);
        const bp = Number(r.bw_print || 0);
        const cc = Number(r.color_copy || 0);
        const cp = Number(r.color_print || 0);
        const tot = bc + bp + cc + cp;
        const nilai = (bc + bp) * cfg.tarif_bw + (cc + cp) * cfg.tarif_color;
        const dc = dMap.get(dName) || { department: dName, users: new Set(), bwCopy: 0, bwPrint: 0, colorCopy: 0, colorPrint: 0, total: 0, estNilai: 0 };
        dc.bwCopy += bc; dc.bwPrint += bp; dc.colorCopy += cc; dc.colorPrint += cp; dc.total += tot; dc.estNilai += nilai;
        if (tot > 0) dc.users.add(r.user_id);
        dMap.set(dName, dc);

        pMap.set(r.printer_kode, (pMap.get(r.printer_kode) || 0) + tot);
        const uc = uMap.get(r.user_id) || { user_id: r.user_id, nama: r.nama, department: dName, total: 0 };
        uc.total += tot;
        uMap.set(r.user_id, uc);
      }

      const totAll = biaya.TOTAL.klik;
      const perDept = Array.from(dMap.values())
        .filter((d) => d.total > 0)
        .sort((a, b) => b.total - a.total)
        .map((d) => ({
          department: d.department,
          activeUsers: d.users.size,
          bwCopy: d.bwCopy,
          bwPrint: d.bwPrint,
          colorCopy: d.colorCopy,
          colorPrint: d.colorPrint,
          total: d.total,
          porsi: totAll > 0 ? (d.total / totAll) * 100 : 0,
          estNilai: d.estNilai,
        }));
      const perPrinter = printers.map((p) => {
        const t = pMap.get(p.kode) || 0;
        return { kode: p.kode, label: `Printer ${p.kode}`, total: t, persen: totAll > 0 ? (t / totAll) * 100 : 0 };
      });
      const topUsers = Array.from(uMap.values())
        .filter((u) => u.total > 0)
        .sort((a, b) => b.total - a.total)
        .slice(0, 25)
        .map((u, idx) => ({ rank: idx + 1, ...u, porsi: totAll > 0 ? (u.total / totAll) * 100 : 0 }));

      const periodLabel = `${angkaKeNamaBulan(bulan)} ${tahun}`;
      const buf = buildSummaryWorkbookBuffer(periodLabel, biaya, perDept, perPrinter, topUsers);
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="Laporan_Eksekutif_FleetPrint_${angkaKeNamaBulan(bulan)}_${tahun}.xlsx"`
      );
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // ==========================================================================
  // ADMIN-ONLY MUTATIONS
  // ==========================================================================

  // --- Departments CRUD ---
  router.post('/departments', requireAdmin, async (req: Request, res: Response) => {
    const schema = z.object({
      nama: z.string().trim().min(1, 'Nama departemen wajib diisi').max(120),
      keterangan: z.string().trim().max(255).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }
    try {
      const db = getDb();
      const dup = await db.queryOne('SELECT id FROM departments WHERE LOWER(nama) = LOWER(?)', [
        parsed.data.nama,
      ]);
      if (dup) {
        res.status(409).json({ error: 'Departemen dengan nama tersebut sudah ada.' });
        return;
      }
      const ins = await db.execute('INSERT INTO departments (nama, keterangan) VALUES (?, ?)', [
        parsed.data.nama,
        parsed.data.keterangan,
      ]);
      res.status(201).json({ id: ins.insertId, ...parsed.data });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.put('/departments/:id', requireAdmin, async (req: Request, res: Response) => {
    const id = Number(req.params.id);
    const schema = z.object({
      nama: z.string().trim().min(1, 'Nama departemen wajib diisi').max(120),
      keterangan: z.string().trim().max(255).optional().default(''),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }
    try {
      const db = getDb();
      const dup = await db.queryOne(
        'SELECT id FROM departments WHERE LOWER(nama) = LOWER(?) AND id <> ?',
        [parsed.data.nama, id]
      );
      if (dup) {
        res.status(409).json({ error: 'Nama departemen sudah digunakan.' });
        return;
      }
      await db.execute('UPDATE departments SET nama = ?, keterangan = ? WHERE id = ?', [
        parsed.data.nama,
        parsed.data.keterangan,
        id,
      ]);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.delete('/departments/:id', requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const id = Number(req.params.id);
      await db.execute('UPDATE employees SET department_id = NULL WHERE department_id = ?', [id]);
      await db.execute('DELETE FROM departments WHERE id = ?', [id]);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // --- Employees CRUD ---
  router.post('/employees', requireAdmin, async (req: Request, res: Response) => {
    const schema = z.object({
      user_id: z.string().trim().min(1, 'User ID wajib diisi').max(64),
      nama: z.string().trim().min(1, 'Nama wajib diisi').max(160),
      department_id: z.number().int().positive().nullable().optional().default(null),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }
    const uid = bersihkanId(parsed.data.user_id);
    if (!uid) {
      res.status(400).json({ error: 'User ID tidak valid.' });
      return;
    }
    try {
      const db = getDb();
      const dup = await db.queryOne('SELECT user_id FROM employees WHERE user_id = ?', [uid]);
      if (dup) {
        res.status(409).json({ error: `User ID '${uid}' sudah terdaftar.` });
        return;
      }
      await db.execute(
        'INSERT INTO employees (user_id, nama, department_id, aktif) VALUES (?, ?, ?, 1)',
        [uid, parsed.data.nama, parsed.data.department_id]
      );
      res.status(201).json({ ok: true, user_id: uid });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.put('/employees/:userId', requireAdmin, async (req: Request, res: Response) => {
    const userId = String(req.params.userId);
    const schema = z.object({
      nama: z.string().trim().min(1, 'Nama wajib diisi').max(160),
      department_id: z.number().int().positive().nullable().optional().default(null),
      aktif: z.boolean().optional().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }
    try {
      const db = getDb();
      await db.execute(
        'UPDATE employees SET nama = ?, department_id = ?, aktif = ? WHERE user_id = ?',
        [parsed.data.nama, parsed.data.department_id, parsed.data.aktif ? 1 : 0, userId]
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.delete('/employees/:userId', requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const userId = String(req.params.userId);
      await db.execute('DELETE FROM usage_logs WHERE user_id = ?', [userId]);
      await db.execute('DELETE FROM employees WHERE user_id = ?', [userId]);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // --- Printers CRUD ---
  router.post('/printers', requireAdmin, async (req: Request, res: Response) => {
    const schema = z.object({
      kode: z.string().trim().min(1).max(16),
      model: z.string().trim().min(1).max(160),
      equipment: z.string().trim().max(100).optional().default(''),
      serial: z.string().trim().max(100).optional().default(''),
      lokasi: z.string().trim().max(160).optional().default(''),
      urutan: z.number().int().optional().default(10),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }
    const kode = parsed.data.kode.toUpperCase();
    try {
      const db = getDb();
      const dup = await db.queryOne('SELECT kode FROM printers WHERE kode = ?', [kode]);
      if (dup) {
        res.status(409).json({ error: `Printer '${kode}' sudah ada.` });
        return;
      }
      await db.execute(
        'INSERT INTO printers (kode, model, equipment, serial, lokasi, urutan, aktif) VALUES (?, ?, ?, ?, ?, ?, 1)',
        [kode, parsed.data.model, parsed.data.equipment, parsed.data.serial, parsed.data.lokasi, parsed.data.urutan]
      );
      res.status(201).json({ ok: true, kode });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.put('/printers/:kode', requireAdmin, async (req: Request, res: Response) => {
    const kode = String(req.params.kode).toUpperCase();
    const schema = z.object({
      model: z.string().trim().min(1).max(160),
      equipment: z.string().trim().max(100).optional().default(''),
      serial: z.string().trim().max(100).optional().default(''),
      lokasi: z.string().trim().max(160).optional().default(''),
      urutan: z.number().int().optional().default(0),
      aktif: z.boolean().optional().default(true),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }
    try {
      const db = getDb();
      await db.execute(
        'UPDATE printers SET model = ?, equipment = ?, serial = ?, lokasi = ?, urutan = ?, aktif = ? WHERE kode = ?',
        [
          parsed.data.model,
          parsed.data.equipment,
          parsed.data.serial,
          parsed.data.lokasi,
          parsed.data.urutan,
          parsed.data.aktif ? 1 : 0,
          kode,
        ]
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.delete('/printers/:kode', requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const kode = String(req.params.kode).toUpperCase();
      const usedLog = await db.queryOne<{ cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM usage_logs WHERE printer_kode = ?',
        [kode]
      );
      const usedBill = await db.queryOne<{ cnt: number }>(
        'SELECT COUNT(*) AS cnt FROM billing_readings WHERE printer_kode = ?',
        [kode]
      );
      if (Number(usedLog?.cnt || 0) > 0 || Number(usedBill?.cnt || 0) > 0) {
        res.status(409).json({
          error: 'Printer tidak dapat dihapus karena sudah memiliki data log atau billing.',
        });
        return;
      }
      await db.execute('DELETE FROM printers WHERE kode = ?', [kode]);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // --- Usage Log Manual CRUD ---
  router.get('/usage-logs', async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const tahun = Number(req.query.tahun) || 0;
      const bulan = Number(req.query.bulan) || 0;
      const userId = typeof req.query.userId === 'string' ? req.query.userId : '';
      const conds: string[] = [];
      const params: unknown[] = [];
      if (tahun) { conds.push('u.tahun = ?'); params.push(tahun); }
      if (bulan) { conds.push('u.bulan = ?'); params.push(bulan); }
      if (userId) { conds.push('u.user_id = ?'); params.push(userId); }
      const where = conds.length ? `WHERE ${conds.join(' AND ')}` : '';
      const rows = await db.query(
        `SELECT u.*, COALESCE(e.nama, u.user_id) AS nama
         FROM usage_logs u
         LEFT JOIN employees e ON e.user_id = u.user_id
         ${where}
         ORDER BY u.tahun DESC, u.bulan DESC, u.printer_kode ASC, u.user_id ASC
         LIMIT 500`,
        params
      );
      res.json({ rows });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.post('/usage-logs', requireAdmin, async (req: Request, res: Response) => {
    const schema = z.object({
      tahun: z.number().int().min(2000).max(2100),
      bulan: z.number().int().min(1).max(12),
      printer_kode: z.string().trim().min(1).max(16),
      user_id: z.string().trim().min(1).max(64),
      nama: z.string().trim().max(160).optional(),
      bw_copy: z.number().int().min(0),
      color_copy: z.number().int().min(0),
      bw_print: z.number().int().min(0),
      color_print: z.number().int().min(0),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }
    try {
      const db = getDb();
      const d = parsed.data;
      const uid = bersihkanId(d.user_id);
      const pkode = d.printer_kode.toUpperCase();
      await ensurePrinterExists(db, pkode);
      const emp = await db.queryOne('SELECT user_id FROM employees WHERE user_id = ?', [uid]);
      if (!emp) {
        await db.execute(
          'INSERT INTO employees (user_id, nama, department_id, aktif) VALUES (?, ?, NULL, 1)',
          [uid, d.nama || uid]
        );
      }
      const existing = await db.queryOne<{ id: number }>(
        'SELECT id FROM usage_logs WHERE tahun = ? AND bulan = ? AND printer_kode = ? AND user_id = ?',
        [d.tahun, d.bulan, pkode, uid]
      );
      if (existing) {
        await db.execute(
          'UPDATE usage_logs SET bw_copy = ?, color_copy = ?, bw_print = ?, color_print = ? WHERE id = ?',
          [d.bw_copy, d.color_copy, d.bw_print, d.color_print, existing.id]
        );
        res.json({ ok: true, id: existing.id, updated: true });
      } else {
        const ins = await db.execute(
          `INSERT INTO usage_logs (tahun, bulan, printer_kode, user_id, bw_copy, color_copy, bw_print, color_print)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [d.tahun, d.bulan, pkode, uid, d.bw_copy, d.color_copy, d.bw_print, d.color_print]
        );
        res.status(201).json({ ok: true, id: ins.insertId, updated: false });
      }
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.delete('/usage-logs/:id', requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = getDb();
      await db.execute('DELETE FROM usage_logs WHERE id = ?', [Number(req.params.id)]);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // --- Billing Meter Manual CRUD ---
  router.post('/billing/month', requireAdmin, async (req: Request, res: Response) => {
    const numNullable = z.number().finite().nullable().optional().default(null);
    const schema = z.object({
      tahun: z.number().int().min(2000).max(2100),
      bulan: z.number().int().min(1).max(12),
      rental: z.number().min(0),
      include_bw: z.number().min(0),
      tarif_bw: z.number().min(0),
      include_color: z.number().min(0),
      tarif_color: z.number().min(0),
      ppn_persen: z.number().min(0).max(100),
      excel_gran_total: numNullable,
      catatan: z.string().trim().max(255).optional().default(''),
      readings: z.array(
        z.object({
          printer_kode: z.string().trim().min(1).max(16),
          bw_copy_lalu: numNullable,
          bw_copy_kini: numNullable,
          print_lalu: numNullable,
          print_kini: numNullable,
          a4_lalu: numNullable,
          a4_kini: numNullable,
          a3_lalu: numNullable,
          a3_kini: numNullable,
        })
      ),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }

    try {
      const db = getDb();
      const d = parsed.data;
      const monthId = await db.transaction(async (tx) => {
        const existing = await tx.queryOne<{ id: number }>(
          'SELECT id FROM billing_months WHERE tahun = ? AND bulan = ?',
          [d.tahun, d.bulan]
        );
        let id: number;
        if (existing) {
          id = existing.id;
          await tx.execute(
            `UPDATE billing_months
             SET rental = ?, include_bw = ?, tarif_bw = ?, include_color = ?, tarif_color = ?,
                 ppn_persen = ?, excel_gran_total = ?, catatan = ?
             WHERE id = ?`,
            [
              d.rental, d.include_bw, d.tarif_bw, d.include_color, d.tarif_color,
              d.ppn_persen, d.excel_gran_total, d.catatan, id,
            ]
          );
        } else {
          const ins = await tx.execute(
            `INSERT INTO billing_months
             (tahun, bulan, nama_sheet, rental, include_bw, tarif_bw, include_color, tarif_color, ppn_persen, excel_gran_total, catatan)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              d.tahun, d.bulan, `${angkaKeNamaBulan(d.bulan)} ${d.tahun}`,
              d.rental, d.include_bw, d.tarif_bw, d.include_color, d.tarif_color,
              d.ppn_persen, d.excel_gran_total, d.catatan,
            ]
          );
          id = ins.insertId;
        }

        for (const r of d.readings) {
          const pkode = r.printer_kode.toUpperCase();
          await ensurePrinterExists(tx, pkode);
          const exRead = await tx.queryOne<{ id: number }>(
            'SELECT id FROM billing_readings WHERE billing_month_id = ? AND printer_kode = ?',
            [id, pkode]
          );
          if (exRead) {
            await tx.execute(
              `UPDATE billing_readings
               SET bw_copy_lalu = ?, bw_copy_kini = ?, print_lalu = ?, print_kini = ?,
                   a4_lalu = ?, a4_kini = ?, a3_lalu = ?, a3_kini = ?
               WHERE id = ?`,
              [
                r.bw_copy_lalu, r.bw_copy_kini, r.print_lalu, r.print_kini,
                r.a4_lalu, r.a4_kini, r.a3_lalu, r.a3_kini, exRead.id,
              ]
            );
          } else {
            await tx.execute(
              `INSERT INTO billing_readings
               (billing_month_id, printer_kode, bw_copy_lalu, bw_copy_kini, print_lalu, print_kini, a4_lalu, a4_kini, a3_lalu, a3_kini)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
              [
                id, pkode, r.bw_copy_lalu, r.bw_copy_kini, r.print_lalu, r.print_kini,
                r.a4_lalu, r.a4_kini, r.a3_lalu, r.a3_kini,
              ]
            );
          }
        }
        return id;
      });
      res.json({ ok: true, id: monthId });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.delete('/billing/month/:id', requireAdmin, async (req: Request, res: Response) => {
    try {
      const db = getDb();
      const id = Number(req.params.id);
      await db.execute('DELETE FROM billing_readings WHERE billing_month_id = ?', [id]);
      await db.execute('DELETE FROM billing_months WHERE id = ?', [id]);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // --- Settings ---
  router.put('/settings', requireAdmin, async (req: Request, res: Response) => {
    const schema = z.object({
      tarif_bw: z.number().min(0),
      tarif_color: z.number().min(0),
      kuota_bw: z.number().min(0),
      kuota_color: z.number().min(0),
      rental: z.number().min(0),
      ppn: z.number().min(0).max(100),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }
    try {
      const db = getDb();
      await db.transaction(async (tx) => {
        for (const [kunci, nilai] of Object.entries(parsed.data)) {
          const ex = await tx.queryOne('SELECT kunci FROM settings WHERE kunci = ?', [kunci]);
          if (ex) {
            await tx.execute('UPDATE settings SET nilai = ? WHERE kunci = ?', [String(nilai), kunci]);
          } else {
            await tx.execute('INSERT INTO settings (kunci, nilai) VALUES (?, ?)', [kunci, String(nilai)]);
          }
        }
      });
      res.json({ ok: true, settings: parsed.data });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.post('/settings/reset', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const db = getDb();
      await db.transaction(async (tx) => {
        for (const [kunci, nilai] of Object.entries(DEFAULT_BIAYA)) {
          const ex = await tx.queryOne('SELECT kunci FROM settings WHERE kunci = ?', [kunci]);
          if (ex) {
            await tx.execute('UPDATE settings SET nilai = ? WHERE kunci = ?', [String(nilai), kunci]);
          } else {
            await tx.execute('INSERT INTO settings (kunci, nilai) VALUES (?, ?)', [kunci, String(nilai)]);
          }
        }
      });
      res.json({ ok: true, settings: DEFAULT_BIAYA });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // --- App Users (Admin / Viewer accounts) ---
  router.get('/app-users', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const db = getDb();
      const rows = await db.query(
        'SELECT id, username, nama, role, aktif, created_at FROM app_users ORDER BY role ASC, username ASC'
      );
      res.json({ rows });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.post('/app-users', requireAdmin, async (req: Request, res: Response) => {
    const schema = z.object({
      username: z.string().trim().min(3).max(60).regex(/^[a-zA-Z0-9._-]+$/, 'Username hanya boleh huruf, angka, titik, strip, underscore'),
      nama: z.string().trim().min(2).max(120),
      password: z.string().min(6).max(128),
      role: z.enum(['admin', 'viewer']),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }
    try {
      const db = getDb();
      const uname = parsed.data.username.toLowerCase();
      const dup = await db.queryOne('SELECT id FROM app_users WHERE LOWER(username) = ?', [uname]);
      if (dup) {
        res.status(409).json({ error: 'Username sudah dipakai.' });
        return;
      }
      const ins = await db.execute(
        'INSERT INTO app_users (username, nama, password_hash, role, aktif) VALUES (?, ?, ?, ?, 1)',
        [uname, parsed.data.nama, hashPassword(parsed.data.password), parsed.data.role]
      );
      res.status(201).json({ ok: true, id: ins.insertId });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.put('/app-users/:id', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    const schema = z.object({
      nama: z.string().trim().min(2).max(120),
      role: z.enum(['admin', 'viewer']),
      aktif: z.boolean(),
      password: z.string().min(6).max(128).optional().or(z.literal('')),
    });
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0].message });
      return;
    }
    try {
      const db = getDb();
      if (id === req.user?.id && (!parsed.data.aktif || parsed.data.role !== 'admin')) {
        res.status(400).json({ error: 'Anda tidak dapat menonaktifkan atau menurunkan peran akun Anda sendiri.' });
        return;
      }
      if (parsed.data.password) {
        await db.execute(
          'UPDATE app_users SET nama = ?, role = ?, aktif = ?, password_hash = ? WHERE id = ?',
          [parsed.data.nama, parsed.data.role, parsed.data.aktif ? 1 : 0, hashPassword(parsed.data.password), id]
        );
      } else {
        await db.execute('UPDATE app_users SET nama = ?, role = ?, aktif = ? WHERE id = ?', [
          parsed.data.nama, parsed.data.role, parsed.data.aktif ? 1 : 0, id,
        ]);
      }
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.delete('/app-users/:id', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    const id = Number(req.params.id);
    if (id === req.user?.id) {
      res.status(400).json({ error: 'Anda tidak dapat menghapus akun yang sedang dipakai.' });
      return;
    }
    try {
      const db = getDb();
      await db.execute('DELETE FROM app_users WHERE id = ?', [id]);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // ==========================================================================
  // IMPORT EXCEL (PREVIEW ANTI-DOBEL & COMMIT)
  // ==========================================================================
  router.post(
    '/import/inspect',
    requireAdmin,
    upload.single('file'),
    async (req: Request, res: Response) => {
      try {
        if (!req.file) {
          res.status(400).json({ error: 'Pilih file Excel (.xlsx / .xlsm) atau CSV terlebih dahulu.' });
          return;
        }
        const fileName = req.file.originalname || 'upload.xlsx';
        const tahun = Number(req.body.tahun) || new Date().getFullYear();
        const headerRow =
          req.body.headerRow !== undefined && req.body.headerRow !== ''
            ? Number(req.body.headerRow)
            : null;
        const db = getDb();
        const printerRows = await db.query<{ kode: string; serial: string | null }>(
          'SELECT kode, serial FROM printers'
        );
        const serialToKode: Record<string, string> = {};
        for (const pr of printerRows) {
          if (pr.serial && pr.serial.trim()) serialToKode[pr.serial.trim()] = pr.kode;
        }
        const info = inspectSpreadsheet(
          req.file.buffer,
          fileName,
          tahun,
          serialToKode,
          headerRow !== null && Number.isFinite(headerRow) ? headerRow : null
        );
        res.json(info);
      } catch (err) {
        console.error('[import/inspect]', err);
        res.status(400).json({
          error: err instanceof Error ? err.message : 'Gagal membaca struktur berkas.',
        });
      }
    }
  );

  router.post(
    '/import/preview',
    requireAdmin,
    upload.single('file'),
    async (req: Request, res: Response) => {
      try {
        if (!req.file) {
          res.status(400).json({ error: 'Pilih file Excel (.xlsx / .xlsm) atau CSV terlebih dahulu.' });
          return;
        }
        const jenis = String(req.body.jenis || 'log') as 'log' | 'department' | 'billing';
        const tahun = Number(req.body.tahun) || new Date().getFullYear();
        const printerOverride =
          typeof req.body.printerKode === 'string' && req.body.printerKode.trim()
            ? req.body.printerKode.trim().toUpperCase()
            : null;
        const parseOpts: ParseOptions = {};
        if (req.body.bulanOverride !== undefined && req.body.bulanOverride !== '') {
          const b = Number(req.body.bulanOverride);
          if (Number.isFinite(b) && b >= 1 && b <= 12) parseOpts.bulanOverride = b;
        }
        if (req.body.tahunOverride !== undefined && req.body.tahunOverride !== '') {
          const t = Number(req.body.tahunOverride);
          if (Number.isFinite(t) && t >= 2000 && t <= 2100) parseOpts.tahunOverride = t;
        }
        if (req.body.headerRow !== undefined && req.body.headerRow !== '') {
          const h = Number(req.body.headerRow);
          if (Number.isFinite(h) && h >= 0) parseOpts.headerRow = h;
        }
        if (typeof req.body.selectedSheets === 'string' && req.body.selectedSheets.trim()) {
          try {
            const dec = JSON.parse(req.body.selectedSheets);
            if (Array.isArray(dec)) parseOpts.selectedSheets = dec.map(String);
          } catch {
            // abaikan JSON tidak valid
          }
        }
        if (typeof req.body.columnMapping === 'string' && req.body.columnMapping.trim()) {
          try {
            const dec = JSON.parse(req.body.columnMapping);
            if (dec && typeof dec === 'object') parseOpts.columnMapping = dec;
          } catch {
            // abaikan JSON tidak valid
          }
        }
        const fileName = req.file.originalname || 'upload.xlsx';
        const db = getDb();

        if (jenis === 'department') {
          const parsed = parseMasterDepartment(req.file.buffer, parseOpts);
          const existing = await db.query<{ user_id: string; nama: string; department: string | null }>(
            `SELECT e.user_id, e.nama, d.nama AS department
             FROM employees e
             LEFT JOIN departments d ON d.id = e.department_id`
          );
          const exMap = new Map(existing.map((e) => [e.user_id, e]));
          const items = parsed.rows.map((r) => {
            const prev = exMap.get(r.user_id);
            const prevDept = prev?.department || '';
            let status: 'baru' | 'ubah' | 'sama' = 'baru';
            if (prev) {
              const deptSame = prevDept.toLowerCase() === r.department.toLowerCase();
              const nameFillable = Boolean(r.nama && (!prev.nama || prev.nama === prev.user_id));
              status = deptSame && !nameFillable ? 'sama' : 'ubah';
            }
            return { ...r, status, dept_sebelumnya: prev ? prevDept || null : null };
          });
          res.json({
            jenis,
            fileName,
            sheetName: parsed.sheetName,
            catatan: parsed.catatan,
            summary: {
              total: items.length,
              baru: items.filter((i) => i.status === 'baru').length,
              ubah: items.filter((i) => i.status === 'ubah').length,
              sama: items.filter((i) => i.status === 'sama').length,
            },
            items,
          });
          return;
        }

        if (jenis === 'log') {
          const printerRows = await db.query<{ kode: string; serial: string | null }>(
            'SELECT kode, serial FROM printers'
          );
          const serialToKode: Record<string, string> = {};
          for (const pr of printerRows) {
            if (pr.serial && pr.serial.trim()) serialToKode[pr.serial.trim()] = pr.kode;
          }
          const parsed = parseLogPrinter(req.file.buffer, fileName, tahun, printerOverride, serialToKode, parseOpts);
          if (!parsed.printerKode) {
            res.status(400).json({ error: parsed.catatan[0] || 'Kode printer tidak terdeteksi.' });
            return;
          }
          const existing = await db.query<{
            tahun: number;
            bulan: number;
            printer_kode: string;
            user_id: string;
            bw_copy: number;
            color_copy: number;
            bw_print: number;
            color_print: number;
          }>('SELECT tahun, bulan, printer_kode, user_id, bw_copy, color_copy, bw_print, color_print FROM usage_logs WHERE printer_kode = ?', [
            parsed.printerKode,
          ]);
          const exMap = new Map(
            existing.map((e) => [`${e.tahun}-${e.bulan}-${e.printer_kode}-${e.user_id}`, e])
          );
          const items = parsed.rows.map((r) => {
            const key = `${r.tahun}-${r.bulan}-${r.printer_kode}-${r.user_id}`;
            const prev = exMap.get(key);
            let status: 'baru' | 'ubah' | 'sama' = 'baru';
            if (prev) {
              const same =
                Number(prev.bw_copy) === r.bw_copy &&
                Number(prev.color_copy) === r.color_copy &&
                Number(prev.bw_print) === r.bw_print &&
                Number(prev.color_print) === r.color_print;
              status = same ? 'sama' : 'ubah';
            }
            return { ...r, status };
          });
          res.json({
            jenis,
            fileName,
            printerKode: parsed.printerKode,
            sheets: parsed.sheets,
            catatan: parsed.catatan,
            summary: {
              total: items.length,
              baru: items.filter((i) => i.status === 'baru').length,
              ubah: items.filter((i) => i.status === 'ubah').length,
              sama: items.filter((i) => i.status === 'sama').length,
            },
            items,
          });
          return;
        }

        if (jenis === 'billing') {
          const parsed = parseBillingMeter(req.file.buffer, fileName, tahun, parseOpts);
          const cfg = await loadBiayaConfig(db);
          const existingMonths = await db.query<{ id: number; tahun: number; bulan: number }>(
            'SELECT id, tahun, bulan FROM billing_months'
          );
          const exKeys = new Set(existingMonths.map((m) => `${m.tahun}-${m.bulan}`));
          const items = parsed.sheets.map((s) => {
            const exists = exKeys.has(`${s.tahun}-${s.bulan}`);
            const p = {
              rental: s.params.rental ?? cfg.rental,
              include_bw: s.params.include_bw ?? cfg.kuota_bw,
              tarif_bw: s.params.tarif_bw ?? cfg.tarif_bw,
              include_color: s.params.include_color ?? cfg.kuota_color,
              tarif_color: s.params.tarif_color ?? cfg.tarif_color,
              ppn_persen: s.params.ppn_persen ?? cfg.ppn,
            };
            // Quick estimate for preview
            let mopBw = 0;
            let mopColor = 0;
            if (s.terisi) {
              for (const m of s.mesin) {
                if (m.kini.print === null && m.kini.a4 === null && m.kini.a3 === null) continue;
                const bw = (m.kini.print ?? 0) - (m.lalu.print ?? 0);
                const a3 = (m.kini.a3 ?? 0) - (m.lalu.a3 ?? 0);
                const a4 = (m.kini.a4 ?? 0) - (m.lalu.a4 ?? 0) - a3;
                mopBw += bw;
                mopColor += a4 + a3;
              }
            }
            const lebihBw = Math.max(0, mopBw - p.include_bw);
            const lebihColor = Math.max(0, mopColor - p.include_color);
            const subtotal = p.rental + lebihBw * p.tarif_bw + lebihColor * p.tarif_color;
            const totalEstimasi = subtotal * (1 + p.ppn_persen / 100);
            return {
              ...s,
              params: p,
              status: !s.terisi ? 'kosong' : exists ? 'ubah' : 'baru',
              mop_bw_preview: mopBw,
              mop_color_preview: mopColor,
              total_preview: s.terisi ? totalEstimasi : 0,
            };
          });
          res.json({
            jenis,
            fileName,
            catatan: parsed.catatan,
            summary: {
              total: items.length,
              baru: items.filter((i) => i.status === 'baru').length,
              ubah: items.filter((i) => i.status === 'ubah').length,
              sama: items.filter((i) => i.status === 'kosong').length,
            },
            items,
          });
          return;
        }

        res.status(400).json({ error: 'Jenis import tidak dikenali.' });
      } catch (err) {
        res.status(500).json({ error: errMsg(err) });
      }
    }
  );

  router.post('/import/commit', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const { jenis, fileName, mode, items, tahun, bulan } = req.body as {
        jenis: 'log' | 'department' | 'billing';
        fileName: string;
        mode: 'skip' | 'overwrite';
        items: unknown[];
        tahun?: number | null;
        bulan?: number | null;
      };
      if (!Array.isArray(items) || items.length === 0) {
        res.status(400).json({ error: 'Tidak ada data untuk disimpan.' });
        return;
      }

      const overwrite = mode === 'overwrite';
      let baru = 0;
      let update = 0;
      let lewat = 0;

      await db.transaction(async (tx) => {
        const hist = await tx.execute(
          `INSERT INTO import_history (jenis, nama_file, tahun, bulan, jumlah_baru, jumlah_update, jumlah_lewat, catatan, oleh_user)
           VALUES (?, ?, ?, ?, 0, 0, 0, ?, ?)`,
          [
            jenis,
            String(fileName || 'import.xlsx').slice(0, 255),
            tahun || null,
            bulan || null,
            overwrite ? 'Mode: timpa data dobel' : 'Mode: lewati data dobel',
            req.user?.username || 'admin',
          ]
        );
        const histId = hist.insertId;

        if (jenis === 'department') {
          for (const raw of items as Array<{ user_id: string; nama?: string; department: string }>) {
            const uid = bersihkanId(raw.user_id);
            const deptName = String(raw.department || '').trim();
            const cleanNama = String(raw.nama || '').replace(/\s+/g, ' ').trim();
            if (!uid || !deptName) { lewat++; continue; }
            const deptId = await getOrCreateDepartment(tx, deptName);
            const existing = await tx.queryOne<{ user_id: string; nama: string; department_id: number | null }>(
              'SELECT user_id, nama, department_id FROM employees WHERE user_id = ?',
              [uid]
            );
            if (!existing) {
              await tx.execute(
                'INSERT INTO employees (user_id, nama, department_id, aktif) VALUES (?, ?, ?, 1)',
                [uid, cleanNama || uid, deptId]
              );
              baru++;
            } else {
              const needsName = Boolean(cleanNama && (!existing.nama || existing.nama === existing.user_id));
              const deptSame = Number(existing.department_id) === deptId;
              if (deptSame && !needsName) {
                lewat++;
              } else if (overwrite || existing.department_id === null || needsName) {
                const nextNama = overwrite && cleanNama ? cleanNama : needsName ? cleanNama : existing.nama;
                const nextDept = overwrite || existing.department_id === null ? deptId : existing.department_id;
                await tx.execute('UPDATE employees SET nama = ?, department_id = ? WHERE user_id = ?', [
                  nextNama,
                  nextDept,
                  uid,
                ]);
                update++;
              } else {
                lewat++;
              }
            }
          }
        } else if (jenis === 'log') {
          for (const raw of items as Array<{
            tahun: number;
            bulan: number;
            printer_kode: string;
            user_id: string;
            nama: string;
            bw_copy: number;
            color_copy: number;
            bw_print: number;
            color_print: number;
          }>) {
            const uid = bersihkanId(raw.user_id);
            const pkode = String(raw.printer_kode || '').trim().toUpperCase();
            if (!uid || !pkode) { lewat++; continue; }
            await ensurePrinterExists(tx, pkode);
            const emp = await tx.queryOne<{ user_id: string; nama: string }>(
              'SELECT user_id, nama FROM employees WHERE user_id = ?',
              [uid]
            );
            const cleanName = String(raw.nama || uid).trim() || uid;
            if (!emp) {
              await tx.execute(
                'INSERT INTO employees (user_id, nama, department_id, aktif) VALUES (?, ?, NULL, 1)',
                [uid, cleanName]
              );
            } else if (emp.nama === emp.user_id && cleanName !== uid) {
              await tx.execute('UPDATE employees SET nama = ? WHERE user_id = ?', [cleanName, uid]);
            }

            const existing = await tx.queryOne<{
              id: number;
              bw_copy: number;
              color_copy: number;
              bw_print: number;
              color_print: number;
            }>(
              'SELECT id, bw_copy, color_copy, bw_print, color_print FROM usage_logs WHERE tahun = ? AND bulan = ? AND printer_kode = ? AND user_id = ?',
              [Number(raw.tahun), Number(raw.bulan), pkode, uid]
            );
            const bwC = Math.max(0, Math.round(Number(raw.bw_copy) || 0));
            const coC = Math.max(0, Math.round(Number(raw.color_copy) || 0));
            const bwP = Math.max(0, Math.round(Number(raw.bw_print) || 0));
            const coP = Math.max(0, Math.round(Number(raw.color_print) || 0));

            if (!existing) {
              await tx.execute(
                `INSERT INTO usage_logs (tahun, bulan, printer_kode, user_id, bw_copy, color_copy, bw_print, color_print, sumber_import_id)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [Number(raw.tahun), Number(raw.bulan), pkode, uid, bwC, coC, bwP, coP, histId]
              );
              baru++;
            } else {
              const identical =
                Number(existing.bw_copy) === bwC &&
                Number(existing.color_copy) === coC &&
                Number(existing.bw_print) === bwP &&
                Number(existing.color_print) === coP;
              if (identical || !overwrite) {
                lewat++;
              } else {
                await tx.execute(
                  'UPDATE usage_logs SET bw_copy = ?, color_copy = ?, bw_print = ?, color_print = ?, sumber_import_id = ? WHERE id = ?',
                  [bwC, coC, bwP, coP, histId, existing.id]
                );
                update++;
              }
            }
          }
        } else if (jenis === 'billing') {
          for (const raw of items as Array<{
            tahun: number;
            bulan: number;
            nama_sheet: string;
            terisi?: boolean;
            params: {
              rental: number;
              include_bw: number;
              tarif_bw: number;
              include_color: number;
              tarif_color: number;
              ppn_persen: number;
            };
            excel_gran_total: number | null;
            mesin: Array<{
              kode: string;
              model: string;
              equipment: string;
              serial: string;
              lokasi: string;
              kini: { bw_copy: number | null; print: number | null; a4: number | null; a3: number | null };
              lalu: { bw_copy: number | null; print: number | null; a4: number | null; a3: number | null };
            }>;
          }>) {
            if (raw.terisi === false) {
              lewat++;
              continue;
            }
            const exMonth = await tx.queryOne<{ id: number }>(
              'SELECT id FROM billing_months WHERE tahun = ? AND bulan = ?',
              [Number(raw.tahun), Number(raw.bulan)]
            );
            let monthId: number;
            if (!exMonth) {
              const ins = await tx.execute(
                `INSERT INTO billing_months
                 (tahun, bulan, nama_sheet, rental, include_bw, tarif_bw, include_color, tarif_color, ppn_persen, excel_gran_total, catatan)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')`,
                [
                  Number(raw.tahun),
                  Number(raw.bulan),
                  raw.nama_sheet || '',
                  Number(raw.params.rental),
                  Number(raw.params.include_bw),
                  Number(raw.params.tarif_bw),
                  Number(raw.params.include_color),
                  Number(raw.params.tarif_color),
                  Number(raw.params.ppn_persen),
                  raw.excel_gran_total,
                ]
              );
              monthId = ins.insertId;
              baru++;
            } else if (!overwrite) {
              lewat++;
              continue;
            } else {
              monthId = exMonth.id;
              await tx.execute(
                `UPDATE billing_months
                 SET nama_sheet = ?, rental = ?, include_bw = ?, tarif_bw = ?, include_color = ?,
                     tarif_color = ?, ppn_persen = ?, excel_gran_total = ?
                 WHERE id = ?`,
                [
                  raw.nama_sheet || '',
                  Number(raw.params.rental),
                  Number(raw.params.include_bw),
                  Number(raw.params.tarif_bw),
                  Number(raw.params.include_color),
                  Number(raw.params.tarif_color),
                  Number(raw.params.ppn_persen),
                  raw.excel_gran_total,
                  monthId,
                ]
              );
              update++;
            }

            for (const m of raw.mesin || []) {
              const pkode = String(m.kode || '').trim().toUpperCase();
              if (!pkode) continue;
              await ensurePrinterExists(tx, pkode, {
                model: m.model,
                equipment: m.equipment,
                serial: m.serial,
                lokasi: m.lokasi,
              });
              const exRead = await tx.queryOne<{ id: number }>(
                'SELECT id FROM billing_readings WHERE billing_month_id = ? AND printer_kode = ?',
                [monthId, pkode]
              );
              if (exRead) {
                await tx.execute(
                  `UPDATE billing_readings
                   SET bw_copy_lalu = ?, bw_copy_kini = ?, print_lalu = ?, print_kini = ?,
                       a4_lalu = ?, a4_kini = ?, a3_lalu = ?, a3_kini = ?
                   WHERE id = ?`,
                  [
                    m.lalu.bw_copy, m.kini.bw_copy, m.lalu.print, m.kini.print,
                    m.lalu.a4, m.kini.a4, m.lalu.a3, m.kini.a3, exRead.id,
                  ]
                );
              } else {
                await tx.execute(
                  `INSERT INTO billing_readings
                   (billing_month_id, printer_kode, bw_copy_lalu, bw_copy_kini, print_lalu, print_kini, a4_lalu, a4_kini, a3_lalu, a3_kini)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                  [
                    monthId, pkode,
                    m.lalu.bw_copy, m.kini.bw_copy, m.lalu.print, m.kini.print,
                    m.lalu.a4, m.kini.a4, m.lalu.a3, m.kini.a3,
                  ]
                );
              }
            }
          }
        }

        await tx.execute(
          'UPDATE import_history SET jumlah_baru = ?, jumlah_update = ?, jumlah_lewat = ? WHERE id = ?',
          [baru, update, lewat, histId]
        );
      });

      res.json({ ok: true, summary: { baru, update, lewat } });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // ==========================================================================
  // BACKUP DATABASE (.SQL & .JSON)
  // ==========================================================================
  router.get('/backup/json', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const db = getDb();
      const tables = [
        'departments',
        'employees',
        'printers',
        'usage_logs',
        'billing_months',
        'billing_readings',
        'settings',
        'import_history',
      ];
      const data: Record<string, unknown[]> = {};
      for (const t of tables) {
        data[t] = await db.query(`SELECT * FROM ${t}`);
      }
      const dateStr = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="backup_fleetprint_${dateStr}.json"`);
      res.send(JSON.stringify({ exportedAt: new Date().toISOString(), dbDriver: db.driver, data }, null, 2));
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.get('/backup/sql', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const db = getDb();
      const tables = [
        'departments',
        'employees',
        'printers',
        'import_history',
        'usage_logs',
        'billing_months',
        'billing_readings',
        'settings',
      ];
      const lines: string[] = [
        `-- Backup FleetPrint (${new Date().toISOString()})`,
        `-- Kompatibel dengan MySQL / phpMyAdmin XAMPP`,
        `SET FOREIGN_KEY_CHECKS = 0;`,
        '',
      ];
      for (const table of tables) {
        const rows = await db.query<Record<string, unknown>>(`SELECT * FROM ${table}`);
        lines.push(`-- Data tabel: ${table} (${rows.length} baris)`);
        if (rows.length > 0) {
          const cols = Object.keys(rows[0]);
          const colList = cols.map((c) => `\`${c}\``).join(', ');
          for (const row of rows) {
            const vals = cols.map((c) => sqlEscapeValue(row[c])).join(', ');
            lines.push(`REPLACE INTO \`${table}\` (${colList}) VALUES (${vals});`);
          }
        }
        lines.push('');
      }
      lines.push(`SET FOREIGN_KEY_CHECKS = 1;`);
      const dateStr = new Date().toISOString().slice(0, 10);
      res.setHeader('Content-Type', 'application/sql; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="backup_fleetprint_${dateStr}.sql"`);
      res.send(lines.join('\n'));
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  // ==========================================================================
  // OPSIONAL: DATA UJI SIMULASI (HANYA ATAS PERMINTAAN ADMIN)
  // ==========================================================================
  router.post('/dev/seed-demo', requireAdmin, async (req: AuthenticatedRequest, res: Response) => {
    try {
      const db = getDb();
      const cfg = await loadBiayaConfig(db);
      await db.transaction(async (tx) => {
        const deptNames = ['IT', 'Finance', 'HRGA', 'Operasional', 'Sales'];
        const deptIds: Record<string, number> = {};
        for (const d of deptNames) deptIds[d] = await getOrCreateDepartment(tx, d);

        const sampleEmployees: Array<[string, string, string]> = [
          ['101', 'Budi Santoso', 'IT'],
          ['102', 'Siti Rahma', 'Finance'],
          ['103', 'Andi Wijaya', 'Operasional'],
          ['104', 'Dewi Lestari', 'HRGA'],
          ['105', 'Rudi Hartono', 'Sales'],
          ['106', 'Rina Kusuma', 'Finance'],
          ['107', 'Fajar Pratama', 'IT'],
          ['108', 'Maya Sari', 'Operasional'],
        ];
        for (const [uid, nama, dname] of sampleEmployees) {
          const ex = await tx.queryOne('SELECT user_id FROM employees WHERE user_id = ?', [uid]);
          if (!ex) {
            await tx.execute(
              'INSERT INTO employees (user_id, nama, department_id, aktif) VALUES (?, ?, ?, 1)',
              [uid, nama, deptIds[dname]]
            );
          }
        }

        // Seed 3 periods across year boundary (Des 2026 + Jan 2027) so multi-year & anomaly check are immediately visible!
        const periods: Array<{ tahun: number; bulan: number; mult: number }> = [
          { tahun: 2026, bulan: 11, mult: 0.9 },
          { tahun: 2026, bulan: 12, mult: 1.15 },
          { tahun: 2027, bulan: 1, mult: 1.05 },
        ];

        const printersMeta = [
          { kode: 'A', model: 'SOMIC - Printer A', serial: 'SN-A001', lokasi: 'Lantai 1' },
          { kode: 'B', model: 'SOMIC - Printer B', serial: 'SN-B002', lokasi: 'Lantai 2' },
          { kode: 'C', model: 'SOMIC - Printer C', serial: 'SN-C003', lokasi: 'Finance' },
          { kode: 'D', model: 'SOMIC - Printer D', serial: 'SN-D004', lokasi: 'Operasional' },
        ];
        for (const pm of printersMeta) await ensurePrinterExists(tx, pm.kode, pm);

        for (const p of periods) {
          for (let ei = 0; ei < sampleEmployees.length; ei++) {
            const uid = sampleEmployees[ei][0];
            for (let pi = 0; pi < 4; pi++) {
              const pkode = printersMeta[pi].kode;
              const exists = await tx.queryOne(
                'SELECT id FROM usage_logs WHERE tahun = ? AND bulan = ? AND printer_kode = ? AND user_id = ?',
                [p.tahun, p.bulan, pkode, uid]
              );
              if (exists) continue;
              const baseBw = Math.round((320 + ((ei * 73 + pi * 119) % 850)) * p.mult);
              const baseColor = Math.round((35 + ((ei * 29 + pi * 43) % 90)) * p.mult);
              await tx.execute(
                `INSERT INTO usage_logs (tahun, bulan, printer_kode, user_id, bw_copy, color_copy, bw_print, color_print)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
                [
                  p.tahun, p.bulan, pkode, uid,
                  Math.round(baseBw * 0.25), Math.round(baseColor * 0.2),
                  Math.round(baseBw * 0.75), Math.round(baseColor * 0.8),
                ]
              );
            }
          }
        }

        // Seed Billing Meter for Nov 2026, Dec 2026, Jan 2027 (with intentional meter-mismatch on Printer B in Jan 2027 to demonstrate anomaly detection!)
        const meterBase: Record<string, { print: number; a4: number; a3: number }> = {
          A: { print: 120000, a4: 18500, a3: 1200 },
          B: { print: 95000, a4: 14200, a3: 800 },
          C: { print: 82000, a4: 11000, a3: 500 },
          D: { print: 64000, a4: 8400, a3: 350 },
        };
        const increments = [
          { tahun: 2026, bulan: 11, pInc: 4800, a4Inc: 390, a3Inc: 40, mismatchB: 0 },
          { tahun: 2026, bulan: 12, pInc: 5600, a4Inc: 470, a3Inc: 55, mismatchB: 0 },
          { tahun: 2027, bulan: 1, pInc: 5250, a4Inc: 430, a3Inc: 45, mismatchB: -350 },
        ];
        const prevSnap: Record<string, { print: number; a4: number; a3: number }> = JSON.parse(
          JSON.stringify(meterBase)
        );
        for (const inc of increments) {
          const exB = await tx.queryOne<{ id: number }>(
            'SELECT id FROM billing_months WHERE tahun = ? AND bulan = ?',
            [inc.tahun, inc.bulan]
          );
          if (exB) continue;
          const mIns = await tx.execute(
            `INSERT INTO billing_months
             (tahun, bulan, nama_sheet, rental, include_bw, tarif_bw, include_color, tarif_color, ppn_persen, excel_gran_total, catatan)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'Data contoh uji coba')`,
            [
              inc.tahun, inc.bulan, `${angkaKeNamaBulan(inc.bulan)} ${inc.tahun}`,
              cfg.rental, cfg.kuota_bw, cfg.tarif_bw, cfg.kuota_color, cfg.tarif_color, cfg.ppn,
            ]
          );
          let totalBw = 0;
          let totalColor = 0;
          for (const pm of printersMeta) {
            const l = { ...prevSnap[pm.kode] };
            const k = {
              print: l.print + inc.pInc + (pm.kode.charCodeAt(0) - 65) * 320,
              a4: l.a4 + inc.a4Inc + (pm.kode.charCodeAt(0) - 65) * 28,
              a3: l.a3 + inc.a3Inc + (pm.kode.charCodeAt(0) - 65) * 6,
            };
            const lWritten = {
              print: pm.kode === 'B' ? l.print + inc.mismatchB : l.print,
              a4: l.a4,
              a3: l.a3,
            };
            totalBw += k.print - lWritten.print;
            const dA3 = k.a3 - lWritten.a3;
            const dA4 = k.a4 - lWritten.a4 - dA3;
            totalColor += dA4 + dA3;
            await tx.execute(
              `INSERT INTO billing_readings
               (billing_month_id, printer_kode, bw_copy_lalu, bw_copy_kini, print_lalu, print_kini, a4_lalu, a4_kini, a3_lalu, a3_kini)
               VALUES (?, ?, 0, 0, ?, ?, ?, ?, ?, ?)`,
              [mIns.insertId, pm.kode, lWritten.print, k.print, lWritten.a4, k.a4, lWritten.a3, k.a3]
            );
            prevSnap[pm.kode] = k;
          }
          const lebihBw = Math.max(0, totalBw - cfg.kuota_bw);
          const lebihC = Math.max(0, totalColor - cfg.kuota_color);
          const grand = (cfg.rental + lebihBw * cfg.tarif_bw + lebihC * cfg.tarif_color) * (1 + cfg.ppn / 100);
          await tx.execute('UPDATE billing_months SET excel_gran_total = ? WHERE id = ?', [
            Math.round(grand), mIns.insertId,
          ]);
        }

        await tx.execute(
          `INSERT INTO import_history (jenis, nama_file, tahun, bulan, jumlah_baru, jumlah_update, jumlah_lewat, catatan, oleh_user)
           VALUES ('log', 'Data Simulasi Uji Coba (Nov 2026 - Jan 2027)', 2027, 1, 96, 0, 0, 'Dihasilkan dari tombol Muat Data Contoh', ?)`,
          [req.user?.username || 'admin']
        );
      });
      res.json({ ok: true, message: 'Data contoh berhasil dimuat (Nov 2026 – Jan 2027).' });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  router.post('/dev/clear-data', requireAdmin, async (_req: Request, res: Response) => {
    try {
      const db = getDb();
      await db.transaction(async (tx) => {
        await tx.execute('DELETE FROM billing_readings');
        await tx.execute('DELETE FROM billing_months');
        await tx.execute('DELETE FROM usage_logs');
        await tx.execute('DELETE FROM employees');
        await tx.execute('DELETE FROM departments');
        await tx.execute('DELETE FROM import_history');
      });
      res.json({ ok: true, message: 'Seluruh data transaksi & master karyawan berhasil dikosongkan.' });
    } catch (err) {
      res.status(500).json({ error: errMsg(err) });
    }
  });

  return router;
}
