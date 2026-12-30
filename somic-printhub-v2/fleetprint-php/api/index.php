<?php
declare(strict_types=1);

require_once __DIR__ . '/lib/bootstrap.php';
require_once __DIR__ . '/lib/db.php';
require_once __DIR__ . '/lib/auth.php';
require_once __DIR__ . '/lib/calculations.php';
require_once __DIR__ . '/lib/excel.php';

// Resolve route path safely regardless of subfolder depth (/fleetprint/api/..., /api/...)
function fp_resolve_route(): string
{
    if (isset($_GET['__route']) && is_string($_GET['__route'])) {
        return '/' . trim($_GET['__route'], '/');
    }
    $reqPath = (string) (parse_url($_SERVER['REQUEST_URI'] ?? '/', PHP_URL_PATH) ?: '/');
    $scriptDir = rtrim(str_replace('\\', '/', dirname($_SERVER['SCRIPT_NAME'] ?? '')), '/');
    if ($scriptDir !== '' && $scriptDir !== '/' && str_starts_with($reqPath, $scriptDir)) {
        $reqPath = substr($reqPath, strlen($scriptDir));
    }
    if (str_starts_with($reqPath, '/index.php')) {
        $reqPath = substr($reqPath, strlen('/index.php'));
    }
    return '/' . trim($reqPath, '/');
}

function fp_load_biaya_config(): array
{
    $rows = fp_db_query('SELECT kunci, nilai FROM settings');
    $cfg = FP_DEFAULT_BIAYA;
    foreach ($rows as $r) {
        $k = (string) $r['kunci'];
        if (array_key_exists($k, $cfg) && is_numeric($r['nilai'])) {
            $v = (float) $r['nilai'];
            if (is_finite($v) && $v >= 0) {
                $cfg[$k] = $v;
            }
        }
    }
    return $cfg;
}

function fp_get_or_create_department(string $nama): int
{
    $clean = trim($nama);
    $existing = fp_db_one('SELECT id FROM departments WHERE LOWER(nama) = LOWER(?)', [$clean]);
    if ($existing !== null) {
        return (int) $existing['id'];
    }
    return fp_db_insert('INSERT INTO departments (nama, keterangan) VALUES (?, ?)', [$clean, '']);
}

function fp_ensure_printer_exists(string $kode, ?array $meta = null): void
{
    $cleanKode = strtoupper(trim($kode));
    $existing = fp_db_one('SELECT kode FROM printers WHERE kode = ?', [$cleanKode]);
    if ($existing === null) {
        $ord = max(1, ord($cleanKode[0] ?? 'Z') - 64);
        fp_db_exec(
            'INSERT INTO printers (kode, model, equipment, serial, lokasi, urutan, aktif) VALUES (?, ?, ?, ?, ?, ?, 1)',
            [
                $cleanKode,
                (string) ($meta['model'] ?? "Printer {$cleanKode}"),
                (string) ($meta['equipment'] ?? ''),
                (string) ($meta['serial'] ?? ''),
                (string) ($meta['lokasi'] ?? ''),
                $ord,
            ]
        );
    } elseif ($meta !== null && (!empty($meta['model']) || !empty($meta['serial']) || !empty($meta['lokasi']) || !empty($meta['equipment']))) {
        $m = (string) ($meta['model'] ?? '');
        $e = (string) ($meta['equipment'] ?? '');
        $s = (string) ($meta['serial'] ?? '');
        $l = (string) ($meta['lokasi'] ?? '');
        fp_db_exec(
            "UPDATE printers
             SET model = CASE WHEN ? <> '' THEN ? ELSE model END,
                 equipment = CASE WHEN ? <> '' THEN ? ELSE equipment END,
                 serial = CASE WHEN ? <> '' THEN ? ELSE serial END,
                 lokasi = CASE WHEN ? <> '' THEN ? ELSE lokasi END
             WHERE kode = ?",
            [$m, $m, $e, $e, $s, $s, $l, $l, $cleanKode]
        );
    }
}

function fp_parse_active_metrics(mixed $raw): array
{
    $all = ['bw_copy', 'color_copy', 'bw_print', 'color_print'];
    if (!is_string($raw) || trim($raw) === '') {
        return $all;
    }
    $out = [];
    foreach (explode(',', $raw) as $part) {
        $k = trim($part);
        if (in_array($k, $all, true) && !in_array($k, $out, true)) {
            $out[] = $k;
        }
    }
    return $out;
}

function fp_load_all_billing_computed(?int $filterTahun = null): array
{
    $cfg = fp_load_biaya_config();
    $monthRows = fp_db_query('SELECT * FROM billing_months ORDER BY tahun ASC, bulan ASC');
    $readingRows = fp_db_query(
        'SELECT r.*, p.model, p.equipment, p.serial, p.lokasi
         FROM billing_readings r
         LEFT JOIN printers p ON p.kode = r.printer_kode
         ORDER BY p.urutan ASC, r.printer_kode ASC'
    );

    $byMonth = [];
    foreach ($readingRows as $r) {
        $mid = (int) $r['billing_month_id'];
        $byMonth[$mid][] = $r;
    }

    $rawMonths = [];
    foreach ($monthRows as $m) {
        $mid = (int) $m['id'];
        $readings = [];
        foreach ($byMonth[$mid] ?? [] as $r) {
            $readings[] = [
                'printer_kode' => (string) $r['printer_kode'],
                'model' => (string) ($r['model'] ?? ('Printer ' . $r['printer_kode'])),
                'equipment' => (string) ($r['equipment'] ?? ''),
                'serial' => (string) ($r['serial'] ?? ''),
                'lokasi' => (string) ($r['lokasi'] ?? ''),
                'lalu' => [
                    'bw_copy' => $r['bw_copy_lalu'] !== null ? (float) $r['bw_copy_lalu'] : null,
                    'print' => $r['print_lalu'] !== null ? (float) $r['print_lalu'] : null,
                    'a4' => $r['a4_lalu'] !== null ? (float) $r['a4_lalu'] : null,
                    'a3' => $r['a3_lalu'] !== null ? (float) $r['a3_lalu'] : null,
                ],
                'kini' => [
                    'bw_copy' => $r['bw_copy_kini'] !== null ? (float) $r['bw_copy_kini'] : null,
                    'print' => $r['print_kini'] !== null ? (float) $r['print_kini'] : null,
                    'a4' => $r['a4_kini'] !== null ? (float) $r['a4_kini'] : null,
                    'a3' => $r['a3_kini'] !== null ? (float) $r['a3_kini'] : null,
                ],
            ];
        }

        $rawMonths[] = [
            'id' => $mid,
            'tahun' => (int) $m['tahun'],
            'bulan' => (int) $m['bulan'],
            'nama_sheet' => (string) ($m['nama_sheet'] ?? ''),
            'catatan' => (string) ($m['catatan'] ?? ''),
            'excel_gran_total' => $m['excel_gran_total'] !== null ? (float) $m['excel_gran_total'] : null,
            'params' => [
                'rental' => $m['rental'] !== null ? (float) $m['rental'] : $cfg['rental'],
                'include_bw' => $m['include_bw'] !== null ? (float) $m['include_bw'] : $cfg['kuota_bw'],
                'tarif_bw' => $m['tarif_bw'] !== null ? (float) $m['tarif_bw'] : $cfg['tarif_bw'],
                'include_color' => $m['include_color'] !== null ? (float) $m['include_color'] : $cfg['kuota_color'],
                'tarif_color' => $m['tarif_color'] !== null ? (float) $m['tarif_color'] : $cfg['tarif_color'],
                'ppn_persen' => $m['ppn_persen'] !== null ? (float) $m['ppn_persen'] : $cfg['ppn'],
            ],
            'readings' => $readings,
        ];
    }

    $computed = fp_susun_billing_multi_tahun($rawMonths);
    if ($filterTahun !== null && $filterTahun > 0) {
        return array_values(array_filter($computed, static fn(array $c): bool => $c['tahun'] === $filterTahun));
    }
    return $computed;
}

function fp_num_nullable(mixed $val): ?float
{
    if ($val === null || $val === '') {
        return null;
    }
    if (is_numeric($val)) {
        $f = (float) $val;
        return is_finite($f) ? $f : null;
    }
    return null;
}

function fp_valid_username(string $u): bool
{
    return (bool) preg_match('/^[a-zA-Z0-9._\-]{3,60}$/', $u);
}

$method = strtoupper($_SERVER['REQUEST_METHOD'] ?? 'GET');
$route = fp_resolve_route();

if ($method === 'OPTIONS') {
    http_response_code(204);
    exit;
}

try {
    // ========================================================================
    // PUBLIC: HEALTH & AUTH STATUS
    // ========================================================================
    if ($method === 'GET' && $route === '/health') {
        $cfg = fp_load_config();
        $okDb = false;
        $dbErr = null;
        try {
            fp_pdo()->query('SELECT 1');
            $okDb = true;
        } catch (Throwable $e) {
            $dbErr = $e->getMessage();
        }
        fp_json([
            'ok' => $okDb,
            'runtime' => 'PHP ' . PHP_VERSION,
            'dbLabel' => fp_db_label(),
            'installed' => (bool) ($cfg['installed'] ?? false),
            'extensions' => [
                'pdo_mysql' => extension_loaded('pdo_mysql'),
                'zip' => class_exists('ZipArchive'),
                'simplexml' => extension_loaded('simplexml'),
                'mbstring' => extension_loaded('mbstring'),
            ],
            'error' => $dbErr,
        ]);
    }

    if ($method === 'GET' && $route === '/auth/status') {
        $cfg = fp_load_config();
        $row = fp_db_one("SELECT COUNT(*) AS cnt FROM app_users WHERE role = 'admin' AND aktif = 1");
        $hasAdmin = ((int) ($row['cnt'] ?? 0)) > 0;
        $envAdmin = trim((string) ($cfg['admin_password'] ?? '')) !== '';
        fp_json([
            'hasAdmin' => $hasAdmin || $envAdmin,
            'needsSetup' => !$hasAdmin && !$envAdmin,
            'dbDriver' => 'mysql',
            'dbLabel' => fp_db_label(),
        ]);
    }

    if ($method === 'POST' && $route === '/auth/setup') {
        $cfg = fp_load_config();
        if (trim((string) ($cfg['admin_password'] ?? '')) !== '') {
            fp_error('Setup awal dinonaktifkan karena kata sandi administrator telah diatur pada config.php.', 403);
        }
        $body = fp_read_json_body();
        $nama = trim((string) ($body['nama'] ?? ''));
        $username = strtolower(trim((string) ($body['username'] ?? '')));
        $password = (string) ($body['password'] ?? '');

        if (mb_strlen($nama) < 2 || mb_strlen($nama) > 120) {
            fp_error('Nama minimal 2 karakter.', 400);
        }
        if (!fp_valid_username($username)) {
            fp_error('Username minimal 3 karakter dan hanya boleh huruf, angka, titik, strip, atau underscore.', 400);
        }
        if (strlen($password) < 6 || strlen($password) > 128) {
            fp_error('Kata sandi minimal 6 karakter.', 400);
        }

        $created = fp_db_transaction(static function () use ($nama, $username, $password): array {
            $existing = fp_db_one("SELECT COUNT(*) AS cnt FROM app_users WHERE role = 'admin'");
            if (((int) ($existing['cnt'] ?? 0)) > 0) {
                throw new DomainException('ALREADY_CLAIMED');
            }
            $hash = fp_hash_password($password);
            $id = fp_db_insert(
                "INSERT INTO app_users (username, nama, password_hash, role, aktif) VALUES (?, ?, ?, 'admin', 1)",
                [$username, $nama, $hash]
            );
            return ['id' => $id, 'username' => $username, 'nama' => $nama, 'role' => 'admin'];
        });

        fp_json(['token' => fp_sign_token($created), 'user' => $created], 201);
    }

    if ($method === 'POST' && $route === '/auth/login') {
        fp_check_login_rate_limit();
        $body = fp_read_json_body();
        $username = strtolower(trim((string) ($body['username'] ?? '')));
        $password = (string) ($body['password'] ?? '');
        if ($username === '' || $password === '') {
            fp_error('Username dan kata sandi wajib diisi.', 400);
        }

        $user = fp_db_one('SELECT * FROM app_users WHERE LOWER(username) = ?', [$username]);
        if ($user === null || empty($user['aktif']) || !fp_verify_password($password, (string) $user['password_hash'])) {
            $cfg = fp_load_config();
            $envPass = (string) ($cfg['admin_password'] ?? '');
            if ($envPass !== '' && $username === 'admin' && hash_equals($envPass, $password)) {
                fp_clear_login_failures();
                $envUser = ['id' => 0, 'username' => 'admin', 'nama' => 'Administrator', 'role' => 'admin'];
                fp_json(['token' => fp_sign_token($envUser), 'user' => $envUser]);
            }
            fp_record_login_failure();
            fp_error('Username atau kata sandi salah.', 401);
        }

        fp_clear_login_failures();
        $sessionUser = [
            'id' => (int) $user['id'],
            'username' => (string) $user['username'],
            'nama' => (string) $user['nama'],
            'role' => $user['role'] === 'admin' ? 'admin' : 'viewer',
        ];
        fp_json(['token' => fp_sign_token($sessionUser), 'user' => $sessionUser]);
    }

    // ========================================================================
    // PROTECTED ROUTES (REQUIRE VALID BEARER TOKEN)
    // ========================================================================
    $currentUser = fp_require_auth();

    if ($method === 'GET' && $route === '/auth/me') {
        fp_json(['user' => $currentUser]);
    }

    if ($method === 'POST' && $route === '/auth/change-password') {
        $body = fp_read_json_body();
        $oldPass = (string) ($body['oldPassword'] ?? '');
        $newPass = (string) ($body['newPassword'] ?? '');
        if ($oldPass === '') {
            fp_error('Kata sandi lama wajib diisi.', 400);
        }
        if (strlen($newPass) < 6 || strlen($newPass) > 128) {
            fp_error('Kata sandi baru minimal 6 karakter.', 400);
        }
        $row = fp_db_one('SELECT id, password_hash FROM app_users WHERE id = ?', [$currentUser['id']]);
        if ($row === null || !fp_verify_password($oldPass, (string) $row['password_hash'])) {
            fp_error('Kata sandi lama tidak sesuai.', 400);
        }
        fp_db_exec('UPDATE app_users SET password_hash = ? WHERE id = ?', [fp_hash_password($newPass), $currentUser['id']]);
        fp_json(['ok' => true, 'message' => 'Kata sandi berhasil diperbarui.']);
    }

    // ========================================================================
    // META
    // ========================================================================
    if ($method === 'GET' && $route === '/meta') {
        $logPeriods = fp_db_query('SELECT DISTINCT tahun, bulan FROM usage_logs ORDER BY tahun ASC, bulan ASC');
        $billingPeriods = fp_db_query('SELECT DISTINCT tahun, bulan FROM billing_months ORDER BY tahun ASC, bulan ASC');
        $printers = fp_db_query('SELECT kode, model, equipment, serial, lokasi, urutan, aktif FROM printers ORDER BY urutan ASC, kode ASC');
        $departments = fp_db_query(
            'SELECT d.id, d.nama, d.keterangan, COUNT(e.user_id) AS jumlah_user
             FROM departments d
             LEFT JOIN employees e ON e.department_id = d.id
             GROUP BY d.id, d.nama, d.keterangan
             ORDER BY d.nama ASC'
        );
        foreach ($departments as &$d) {
            $d['id'] = (int) $d['id'];
            $d['jumlah_user'] = (int) $d['jumlah_user'];
        }
        unset($d);
        foreach ($printers as &$p) {
            $p['urutan'] = (int) $p['urutan'];
            $p['aktif'] = (int) $p['aktif'];
        }
        unset($p);

        $unknownRow = fp_db_one('SELECT COUNT(*) AS cnt FROM employees WHERE department_id IS NULL');
        $empRow = fp_db_one('SELECT COUNT(*) AS cnt FROM employees');
        $settings = fp_load_biaya_config();

        $yearSet = [];
        foreach ($logPeriods as $p) {
            $yearSet[(int) $p['tahun']] = true;
        }
        foreach ($billingPeriods as $p) {
            $yearSet[(int) $p['tahun']] = true;
        }
        $years = array_keys($yearSet);
        sort($years);

        $billingAll = fp_load_all_billing_computed();
        $anomalyCount = 0;
        foreach ($billingAll as $b) {
            if (!empty($b['anomali']) || $b['cocok_excel'] === false) {
                $anomalyCount++;
            }
        }

        fp_json([
            'dbDriver' => 'mysql',
            'dbLabel' => fp_db_label(),
            'years' => $years,
            'logPeriods' => array_map(static fn(array $p): array => ['tahun' => (int) $p['tahun'], 'bulan' => (int) $p['bulan']], $logPeriods),
            'billingPeriods' => array_map(static fn(array $p): array => ['tahun' => (int) $p['tahun'], 'bulan' => (int) $p['bulan']], $billingPeriods),
            'printers' => $printers,
            'departments' => $departments,
            'hasUnknownDept' => ((int) ($unknownRow['cnt'] ?? 0)) > 0,
            'totalEmployees' => (int) ($empRow['cnt'] ?? 0),
            'settings' => $settings,
            'anomalyCount' => $anomalyCount,
        ]);
    }

    // ========================================================================
    // DASHBOARD
    // ========================================================================
    if ($method === 'GET' && $route === '/dashboard') {
        $tahun = (int) ($_GET['tahun'] ?? 0);
        $bulan = (int) ($_GET['bulan'] ?? 0);
        $dept = isset($_GET['dept']) && is_string($_GET['dept']) ? $_GET['dept'] : 'ALL';
        $printerFilter = isset($_GET['printer']) && is_string($_GET['printer']) ? $_GET['printer'] : 'ALL';
        $limit = min(max((int) ($_GET['limit'] ?? 10), 1), 100);
        $activeMetrics = fp_parse_active_metrics($_GET['metrics'] ?? null);
        $cfg = fp_load_biaya_config();

        if ($tahun <= 0 || $bulan <= 0) {
            fp_json([
                'empty' => true,
                'cfg' => $cfg,
                'biaya' => fp_hitung_biaya(0, 0, $cfg),
                'perPrinter' => [],
                'perJenis' => [],
                'perDepartment' => [],
                'monthlyTrend' => [],
                'prevDelta' => null,
                'topUsers' => [],
                'grandTotalFiltered' => 0,
                'grandTotalDetail' => 0,
                'grandTotalRpDetail' => 0,
            ]);
        }

        $printers = fp_db_query('SELECT kode, model, aktif FROM printers ORDER BY urutan ASC, kode ASC');
        $allRows = fp_db_query(
            'SELECT u.user_id, COALESCE(e.nama, u.user_id) AS nama, d.nama AS department,
                    u.printer_kode, u.bw_copy, u.color_copy, u.bw_print, u.color_print
             FROM usage_logs u
             LEFT JOIN employees e ON e.user_id = u.user_id
             LEFT JOIN departments d ON d.id = e.department_id
             WHERE u.tahun = ? AND u.bulan = ?',
            [$tahun, $bulan]
        );

        $allBw = 0;
        $allColor = 0;
        foreach ($allRows as $r) {
            $allBw += (int) $r['bw_copy'] + (int) $r['bw_print'];
            $allColor += (int) $r['color_copy'] + (int) $r['color_print'];
        }
        $biaya = fp_hitung_biaya((float) $allBw, (float) $allColor, $cfg);

        $filtered = array_values(array_filter($allRows, static function (array $r) use ($dept): bool {
            $userDept = (string) ($r['department'] ?? FP_DEPT_UNKNOWN);
            if ($userDept === '') {
                $userDept = FP_DEPT_UNKNOWN;
            }
            return $dept === 'ALL' || $userDept === $dept;
        }));

        $sumMetrics = static function (array $row, array $keys): int {
            $sum = 0;
            foreach ($keys as $k) {
                $sum += (int) ($row[$k] ?? 0);
            }
            return $sum;
        };

        $perPrinterMap = [];
        foreach ($printers as $p) {
            $perPrinterMap[(string) $p['kode']] = 0;
        }
        foreach ($filtered as $r) {
            $pk = (string) $r['printer_kode'];
            $perPrinterMap[$pk] = ($perPrinterMap[$pk] ?? 0) + $sumMetrics($r, $activeMetrics);
        }
        $totalPrinterClicks = array_sum($perPrinterMap);
        $perPrinter = [];
        foreach ($printers as $p) {
            $pk = (string) $p['kode'];
            $tot = $perPrinterMap[$pk] ?? 0;
            $perPrinter[] = [
                'kode' => $pk,
                'label' => 'Printer ' . $pk,
                'total' => $tot,
                'persen' => $totalPrinterClicks > 0 ? ($tot / $totalPrinterClicks) * 100.0 : 0.0,
            ];
        }

        $filteredDetail = $printerFilter !== 'ALL'
            ? array_values(array_filter($filtered, static fn(array $r): bool => (string) $r['printer_kode'] === $printerFilter))
            : $filtered;

        $perJenis = [];
        $grandTotalDetail = 0;
        $grandTotalRpDetail = 0.0;
        foreach (FP_METRICS_LIST as $m) {
            if (!in_array($m['key'], $activeMetrics, true)) {
                continue;
            }
            $jumlah = 0;
            foreach ($filteredDetail as $r) {
                $jumlah += (int) ($r[$m['key']] ?? 0);
            }
            $tarif = $m['jenis'] === 'BW' ? $cfg['tarif_bw'] : $cfg['tarif_color'];
            $rp = $jumlah * $tarif;
            $perJenis[] = [
                'key' => $m['key'],
                'label' => $m['label'],
                'jenis' => $m['jenis'],
                'jumlah' => $jumlah,
                'rp' => $rp,
            ];
            $grandTotalDetail += $jumlah;
            $grandTotalRpDetail += $rp;
        }

        $userMap = [];
        foreach ($filtered as $r) {
            $uid = (string) $r['user_id'];
            $val = $sumMetrics($r, $activeMetrics);
            if (!isset($userMap[$uid])) {
                $userDept = (string) ($r['department'] ?? FP_DEPT_UNKNOWN);
                $userMap[$uid] = [
                    'user_id' => $uid,
                    'nama' => (string) ($r['nama'] ?: $uid),
                    'department' => $userDept !== '' ? $userDept : FP_DEPT_UNKNOWN,
                    'total' => 0,
                ];
            }
            $userMap[$uid]['total'] += $val;
        }

        $totalFiltered = 0;
        foreach ($userMap as $u) {
            $totalFiltered += $u['total'];
        }
        $topList = array_values(array_filter($userMap, static fn(array $u): bool => $u['total'] > 0));
        usort($topList, static fn(array $a, array $b): int => ($b['total'] <=> $a['total']) ?: strcasecmp($a['nama'], $b['nama']));
        $topList = array_slice($topList, 0, $limit);
        $topUsers = [];
        foreach ($topList as $idx => $u) {
            $topUsers[] = array_merge($u, [
                'rank' => $idx + 1,
                'porsi' => $totalFiltered > 0 ? ($u['total'] / $totalFiltered) * 100.0 : 0.0,
            ]);
        }

        $deptMap = [];
        $activeUserSet = [];
        $allCopy = 0;
        $allPrint = 0;
        foreach ($allRows as $r) {
            $dName = (string) ($r['department'] ?? FP_DEPT_UNKNOWN);
            if ($dName === '') {
                $dName = FP_DEPT_UNKNOWN;
            }
            $bc = (int) $r['bw_copy'];
            $bp = (int) $r['bw_print'];
            $cc = (int) $r['color_copy'];
            $cp = (int) $r['color_print'];
            if (($bc + $bp + $cc + $cp) > 0) {
                $activeUserSet[(string) $r['user_id']] = true;
            }
            $allCopy += $bc + $cc;
            $allPrint += $bp + $cp;

            $bwVal = (in_array('bw_copy', $activeMetrics, true) ? $bc : 0)
                + (in_array('bw_print', $activeMetrics, true) ? $bp : 0);
            $cVal = (in_array('color_copy', $activeMetrics, true) ? $cc : 0)
                + (in_array('color_print', $activeMetrics, true) ? $cp : 0);
            if (!isset($deptMap[$dName])) {
                $deptMap[$dName] = [
                    'department' => $dName,
                    'bw' => 0,
                    'color' => 0,
                    'total' => 0,
                    'estNilai' => 0.0,
                    'users' => [],
                ];
            }
            $deptMap[$dName]['bw'] += $bwVal;
            $deptMap[$dName]['color'] += $cVal;
            $deptMap[$dName]['total'] += $bwVal + $cVal;
            $deptMap[$dName]['estNilai'] += ($bwVal * $cfg['tarif_bw']) + ($cVal * $cfg['tarif_color']);
            if (($bwVal + $cVal) > 0) {
                $deptMap[$dName]['users'][(string) $r['user_id']] = true;
            }
        }
        $totalAllDept = 0;
        foreach ($deptMap as $d) {
            $totalAllDept += $d['total'];
        }
        $perDeptRaw = array_values(array_filter($deptMap, static fn(array $d): bool => $d['total'] > 0));
        usort($perDeptRaw, static fn(array $a, array $b): int => $b['total'] <=> $a['total']);
        $perDepartment = [];
        foreach ($perDeptRaw as $d) {
            $perDepartment[] = [
                'department' => $d['department'],
                'bw' => $d['bw'],
                'color' => $d['color'],
                'total' => $d['total'],
                'activeUsers' => count($d['users']),
                'estNilai' => (int) round($d['estNilai']),
                'porsi' => $totalAllDept > 0 ? ($d['total'] / $totalAllDept) * 100.0 : 0.0,
            ];
        }

        $trendRows = fp_db_query(
            'SELECT tahun, bulan, SUM(bw_copy + bw_print) AS bw, SUM(color_copy + color_print) AS color
             FROM usage_logs
             GROUP BY tahun, bulan
             ORDER BY tahun ASC, bulan ASC'
        );
        $monthlyTrend = [];
        foreach (array_slice($trendRows, -12) as $t) {
            $tw = (int) $t['tahun'];
            $bl = (int) $t['bulan'];
            $bw = (int) $t['bw'];
            $co = (int) $t['color'];
            $b = fp_hitung_biaya((float) $bw, (float) $co, $cfg);
            $monthlyTrend[] = [
                'tahun' => $tw,
                'bulan' => $bl,
                'label' => substr(fp_angka_ke_nama_bulan($bl), 0, 3) . ' ' . substr((string) $tw, -2),
                'bw' => $bw,
                'color' => $co,
                'total' => $bw + $co,
                'biayaNonFree' => $b['TOTAL']['biaya_non_free'],
                'isSelected' => ($tw === $tahun && $bl === $bulan),
            ];
        }

        $prevDelta = null;
        $curIdx = -1;
        foreach ($trendRows as $idx => $t) {
            if ((int) $t['tahun'] === $tahun && (int) $t['bulan'] === $bulan) {
                $curIdx = (int) $idx;
                if ($idx > 0) {
                    $pr = $trendRows[$idx - 1];
                    $pBw = (int) $pr['bw'];
                    $pCo = (int) $pr['color'];
                    $pKlik = $pBw + $pCo;
                    $pBiaya = fp_hitung_biaya((float) $pBw, (float) $pCo, $cfg);
                    $prevDelta = [
                        'label' => fp_angka_ke_nama_bulan((int) $pr['bulan']) . ' ' . (int) $pr['tahun'],
                        'prevKlik' => $pKlik,
                        'persenKlik' => $pKlik > 0 ? (($biaya['TOTAL']['klik'] - $pKlik) / $pKlik) * 100.0 : null,
                        'prevNonFree' => $pBiaya['TOTAL']['biaya_non_free'],
                    ];
                }
                break;
            }
        }

        $rollingSlice = $curIdx >= 0
            ? array_slice($trendRows, max(0, $curIdx - 2), min(3, $curIdx + 1))
            : array_slice($trendRows, -3);
        $rollingSum = 0;
        foreach ($rollingSlice as $rs) {
            $rollingSum += (int) $rs['bw'] + (int) $rs['color'];
        }
        $rollingAvgClicks = count($rollingSlice) > 0 ? (int) round($rollingSum / count($rollingSlice)) : 0;

        $printerSorted = $perPrinter;
        usort($printerSorted, static fn(array $a, array $b): int => $b['total'] <=> $a['total']);
        $topPrinter = (!empty($printerSorted) && $printerSorted[0]['total'] > 0) ? $printerSorted[0] : null;
        $activeUsersCount = count($activeUserSet);
        $cpTotal = $allCopy + $allPrint;

        $insights = [
            'activeUsers' => $activeUsersCount,
            'colorSharePct' => $biaya['TOTAL']['klik'] > 0 ? ($biaya['COLOR']['klik'] / $biaya['TOTAL']['klik']) * 100.0 : 0.0,
            'avgClicksPerUser' => $activeUsersCount > 0 ? $biaya['TOTAL']['klik'] / $activeUsersCount : 0.0,
            'rollingAvgClicks' => $rollingAvgClicks,
            'topDepartment' => !empty($perDepartment) ? [
                'department' => $perDepartment[0]['department'],
                'total' => $perDepartment[0]['total'],
                'porsi' => $perDepartment[0]['porsi'],
            ] : null,
            'topPrinter' => $topPrinter,
            'copyVsPrint' => [
                'copy' => $allCopy,
                'print' => $allPrint,
                'copyPct' => $cpTotal > 0 ? ($allCopy / $cpTotal) * 100.0 : 0.0,
                'printPct' => $cpTotal > 0 ? ($allPrint / $cpTotal) * 100.0 : 0.0,
            ],
        ];

        fp_json([
            'empty' => count($allRows) === 0,
            'tahun' => $tahun,
            'bulan' => $bulan,
            'cfg' => $cfg,
            'biaya' => $biaya,
            'perPrinter' => $perPrinter,
            'perJenis' => $perJenis,
            'perDepartment' => $perDepartment,
            'monthlyTrend' => $monthlyTrend,
            'prevDelta' => $prevDelta,
            'insights' => $insights,
            'topUsers' => $topUsers,
            'grandTotalFiltered' => $totalFiltered,
            'grandTotalDetail' => $grandTotalDetail,
            'grandTotalRpDetail' => $grandTotalRpDetail,
        ]);
    }

    // ========================================================================
    // USERS & INDIVIDUAL ANALYSIS
    // ========================================================================
    if ($method === 'GET' && $route === '/users') {
        $tahun = (int) ($_GET['tahun'] ?? 0);
        $bulan = (int) ($_GET['bulan'] ?? 0);
        $dept = isset($_GET['dept']) && is_string($_GET['dept']) ? $_GET['dept'] : 'ALL';
        $search = strtolower(trim((string) ($_GET['search'] ?? '')));
        $sort = isset($_GET['sort']) && is_string($_GET['sort']) ? $_GET['sort'] : 'nama';
        $dir = (($_GET['dir'] ?? 'asc') === 'desc') ? -1 : 1;

        $employees = fp_db_query(
            'SELECT e.user_id, e.nama, e.department_id, d.nama AS department, e.aktif
             FROM employees e
             LEFT JOIN departments d ON d.id = e.department_id'
        );

        $usageMap = [];
        if ($tahun > 0 && $bulan > 0) {
            $uRows = fp_db_query(
                'SELECT user_id, SUM(bw_copy) AS bw_copy, SUM(color_copy) AS color_copy,
                        SUM(bw_print) AS bw_print, SUM(color_print) AS color_print
                 FROM usage_logs WHERE tahun = ? AND bulan = ? GROUP BY user_id',
                [$tahun, $bulan]
            );
            foreach ($uRows as $u) {
                $usageMap[(string) $u['user_id']] = $u;
            }
        }

        $list = [];
        foreach ($employees as $e) {
            $uid = (string) $e['user_id'];
            $u = $usageMap[$uid] ?? null;
            $bwC = (int) ($u['bw_copy'] ?? 0);
            $bwP = (int) ($u['bw_print'] ?? 0);
            $coC = (int) ($u['color_copy'] ?? 0);
            $coP = (int) ($u['color_print'] ?? 0);
            $dName = (string) ($e['department'] ?? FP_DEPT_UNKNOWN);
            if ($dName === '') {
                $dName = FP_DEPT_UNKNOWN;
            }
            if ($search !== '' && !str_contains(strtolower($uid), $search) && !str_contains(strtolower((string) $e['nama']), $search)) {
                continue;
            }
            if ($dept !== 'ALL' && $dName !== $dept) {
                continue;
            }
            $list[] = [
                'user_id' => $uid,
                'nama' => (string) $e['nama'],
                'department_id' => $e['department_id'] !== null ? (int) $e['department_id'] : null,
                'department' => $dName,
                'aktif' => (bool) $e['aktif'],
                'bw_copy' => $bwC,
                'bw_print' => $bwP,
                'color_copy' => $coC,
                'color_print' => $coP,
                'total' => $bwC + $bwP + $coC + $coP,
            ];
        }

        usort($list, static function (array $a, array $b) use ($sort, $dir): int {
            if ($sort === 'user_id') {
                if (ctype_digit($a['user_id']) && ctype_digit($b['user_id'])) {
                    return (((int) $a['user_id']) <=> ((int) $b['user_id'])) * $dir;
                }
                return strcasecmp($a['user_id'], $b['user_id']) * $dir;
            }
            if ($sort === 'department') {
                return strcasecmp($a['department'], $b['department']) * $dir;
            }
            if ($sort === 'total') {
                return ($a['total'] <=> $b['total']) * $dir;
            }
            return strcasecmp($a['nama'], $b['nama']) * $dir;
        });

        fp_json(['totalAll' => count($employees), 'rows' => $list]);
    }

    if ($method === 'GET' && preg_match('#^/users/([^/]+)/analysis$#', $route, $m)) {
        $userId = rawurldecode($m[1]);
        $tahun = (int) ($_GET['tahun'] ?? 0);
        $bulan = (int) ($_GET['bulan'] ?? 0);
        $printerFilter = isset($_GET['printer']) && is_string($_GET['printer']) ? $_GET['printer'] : 'ALL';
        $activeMetrics = fp_parse_active_metrics($_GET['metrics'] ?? null);
        $cfg = fp_load_biaya_config();

        $employee = fp_db_one(
            'SELECT e.user_id, e.nama, d.nama AS department
             FROM employees e
             LEFT JOIN departments d ON d.id = e.department_id
             WHERE e.user_id = ?',
            [$userId]
        );
        if ($employee === null) {
            fp_error('Pengguna tidak ditemukan.', 404);
        }

        $printers = fp_db_query('SELECT kode FROM printers ORDER BY urutan ASC, kode ASC');
        $allUserLogs = fp_db_query(
            'SELECT * FROM usage_logs WHERE user_id = ? ORDER BY tahun ASC, bulan ASC, printer_kode ASC',
            [$userId]
        );

        $curLogs = array_values(array_filter(
            $allUserLogs,
            static fn(array $l): bool => (int) $l['tahun'] === $tahun && (int) $l['bulan'] === $bulan
        ));

        $sumKey = static function (array $rows, string $k): int {
            $s = 0;
            foreach ($rows as $r) {
                $s += (int) ($r[$k] ?? 0);
            }
            return $s;
        };

        $totalKlik = 0;
        $estimasiBiaya = 0.0;
        foreach (FP_METRICS_LIST as $mt) {
            $val = $sumKey($curLogs, $mt['key']);
            $totalKlik += $val;
            $estimasiBiaya += $val * ($mt['jenis'] === 'BW' ? $cfg['tarif_bw'] : $cfg['tarif_color']);
        }

        $perPrinter = [];
        foreach ($printers as $p) {
            $pk = (string) $p['kode'];
            $sub = array_filter($curLogs, static fn(array $l): bool => (string) $l['printer_kode'] === $pk);
            $tot = 0;
            foreach ($activeMetrics as $k) {
                $tot += $sumKey($sub, $k);
            }
            $perPrinter[] = ['kode' => $pk, 'label' => 'Printer ' . $pk, 'total' => $tot];
        }

        $subDetail = $printerFilter !== 'ALL'
            ? array_filter($curLogs, static fn(array $l): bool => (string) $l['printer_kode'] === $printerFilter)
            : $curLogs;
        $perJenis = [];
        foreach (FP_METRICS_LIST as $mt) {
            $jml = $sumKey($subDetail, $mt['key']);
            $tarif = $mt['jenis'] === 'BW' ? $cfg['tarif_bw'] : $cfg['tarif_color'];
            $perJenis[] = [
                'key' => $mt['key'],
                'label' => $mt['label'],
                'jenis' => $mt['jenis'],
                'jumlah' => $jml,
                'rp' => $jml * $tarif,
            ];
        }

        $periods = fp_db_query('SELECT DISTINCT tahun, bulan FROM usage_logs ORDER BY tahun ASC, bulan ASC');
        $tren = [];
        foreach ($periods as $p) {
            $pt = (int) $p['tahun'];
            $pb = (int) $p['bulan'];
            $sub = array_filter($allUserLogs, static fn(array $l): bool => (int) $l['tahun'] === $pt && (int) $l['bulan'] === $pb);
            $tot = 0;
            foreach ($activeMetrics as $k) {
                $tot += $sumKey($sub, $k);
            }
            $tren[] = [
                'tahun' => $pt,
                'bulan' => $pb,
                'label' => substr(fp_angka_ke_nama_bulan($pb), 0, 3) . ' ' . substr((string) $pt, -2),
                'total' => $tot,
                'isSelected' => ($pt === $tahun && $pb === $bulan),
            ];
        }

        $dName = (string) ($employee['department'] ?? FP_DEPT_UNKNOWN);
        fp_json([
            'user' => [
                'user_id' => (string) $employee['user_id'],
                'nama' => (string) $employee['nama'],
                'department' => $dName !== '' ? $dName : FP_DEPT_UNKNOWN,
            ],
            'totalKlik' => $totalKlik,
            'estimasiBiaya' => $estimasiBiaya,
            'perPrinter' => $perPrinter,
            'perJenis' => $perJenis,
            'tren' => $tren,
            'rawLogsCurrentMonth' => $curLogs,
        ]);
    }

    // ========================================================================
    // BILLING
    // ========================================================================
    if ($method === 'GET' && $route === '/billing') {
        $filterTahun = isset($_GET['tahun']) && (int) $_GET['tahun'] > 0 ? (int) $_GET['tahun'] : null;
        $computed = fp_load_all_billing_computed($filterTahun);
        $logRefs = fp_db_query(
            'SELECT tahun, bulan, printer_kode, SUM(bw_copy + bw_print) AS bw, SUM(color_copy + color_print) AS color
             FROM usage_logs
             GROUP BY tahun, bulan, printer_kode'
        );
        $refMap = [];
        foreach ($logRefs as $r) {
            $key = $r['tahun'] . '-' . $r['bulan'] . '-' . $r['printer_kode'];
            $refMap[$key] = ['bw' => (int) $r['bw'], 'color' => (int) $r['color']];
        }

        $attach = static function (?array $ev, int $th, int $bl) use ($refMap): ?array {
            if ($ev === null) {
                return null;
            }
            foreach ($ev['mesin'] as &$ms) {
                $key = $th . '-' . $bl . '-' . $ms['printer_kode'];
                $ms['log_bw'] = isset($refMap[$key]) ? $refMap[$key]['bw'] : null;
                $ms['log_color'] = isset($refMap[$key]) ? $refMap[$key]['color'] : null;
            }
            unset($ms);
            return $ev;
        };

        foreach ($computed as &$c) {
            $c['sesuai'] = $attach($c['sesuai'], $c['tahun'], $c['bulan']);
            $c['koreksi'] = $attach($c['koreksi'], $c['tahun'], $c['bulan']);
        }
        unset($c);

        fp_json(['items' => $computed, 'defaultParams' => fp_load_biaya_config()]);
    }

    // ========================================================================
    // READ MASTER DATA & IMPORT HISTORY
    // ========================================================================
    if ($method === 'GET' && $route === '/departments') {
        $rows = fp_db_query(
            'SELECT d.id, d.nama, d.keterangan, COUNT(e.user_id) AS jumlah_user
             FROM departments d LEFT JOIN employees e ON e.department_id = d.id
             GROUP BY d.id, d.nama, d.keterangan ORDER BY d.nama ASC'
        );
        foreach ($rows as &$r) {
            $r['id'] = (int) $r['id'];
            $r['jumlah_user'] = (int) $r['jumlah_user'];
        }
        fp_json(['rows' => $rows]);
    }

    if ($method === 'GET' && $route === '/printers') {
        $rows = fp_db_query('SELECT * FROM printers ORDER BY urutan ASC, kode ASC');
        fp_json(['rows' => $rows]);
    }

    if ($method === 'GET' && $route === '/settings') {
        fp_json(['settings' => fp_load_biaya_config()]);
    }

    if ($method === 'GET' && $route === '/imports') {
        $rows = fp_db_query('SELECT * FROM import_history ORDER BY id DESC LIMIT 100');
        fp_json(['rows' => $rows]);
    }

    // ========================================================================
    // EXPORTS (ADMIN & VIEWER)
    // ========================================================================
    if ($method === 'GET' && $route === '/export/billing') {
        $tahun = isset($_GET['tahun']) && (int) $_GET['tahun'] > 0 ? (int) $_GET['tahun'] : null;
        $mode = (($_GET['mode'] ?? 'sesuai') === 'koreksi') ? 'koreksi' : 'sesuai';
        $items = fp_load_all_billing_computed($tahun);
        $bin = fp_build_billing_xlsx($items, $mode);
        $suffix = $tahun ? '_' . $tahun : '_SemuaTahun';
        fp_send_download(
            $bin,
            "Ringkasan_Billing_Meter{$suffix}.xlsx",
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
    }

    if ($method === 'GET' && $route === '/export/users') {
        $tahun = (int) ($_GET['tahun'] ?? 0);
        $bulan = (int) ($_GET['bulan'] ?? 0);
        $dept = isset($_GET['dept']) && is_string($_GET['dept']) ? $_GET['dept'] : 'ALL';

        $employees = fp_db_query(
            'SELECT e.user_id, e.nama, d.nama AS department
             FROM employees e LEFT JOIN departments d ON d.id = e.department_id
             ORDER BY e.nama ASC'
        );
        $uMap = [];
        if ($tahun > 0 && $bulan > 0) {
            $uRows = fp_db_query(
                'SELECT user_id, SUM(bw_copy) AS bw_copy, SUM(bw_print) AS bw_print,
                        SUM(color_copy) AS color_copy, SUM(color_print) AS color_print
                 FROM usage_logs WHERE tahun = ? AND bulan = ? GROUP BY user_id',
                [$tahun, $bulan]
            );
            foreach ($uRows as $u) {
                $uMap[(string) $u['user_id']] = $u;
            }
        }

        $rows = [];
        foreach ($employees as $e) {
            $uid = (string) $e['user_id'];
            $dName = (string) ($e['department'] ?? FP_DEPT_UNKNOWN);
            if ($dName === '') {
                $dName = FP_DEPT_UNKNOWN;
            }
            if ($dept !== 'ALL' && $dName !== $dept) {
                continue;
            }
            $u = $uMap[$uid] ?? null;
            $bwC = (int) ($u['bw_copy'] ?? 0);
            $bwP = (int) ($u['bw_print'] ?? 0);
            $coC = (int) ($u['color_copy'] ?? 0);
            $coP = (int) ($u['color_print'] ?? 0);
            $rows[] = [
                'user_id' => $uid,
                'nama' => (string) $e['nama'],
                'department' => $dName,
                'bw_copy' => $bwC,
                'bw_print' => $bwP,
                'color_copy' => $coC,
                'color_print' => $coP,
                'total' => $bwC + $bwP + $coC + $coP,
            ];
        }

        $bin = fp_build_users_xlsx($rows);
        $periodLabel = ($tahun > 0 && $bulan > 0) ? '_' . fp_angka_ke_nama_bulan($bulan) . '_' . $tahun : '';
        fp_send_download(
            $bin,
            "Daftar_Pengguna_Printer{$periodLabel}.xlsx",
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
    }

    if ($method === 'GET' && $route === '/departments/summary') {
        $tahun = (int) ($_GET['tahun'] ?? 0);
        $bulan = (int) ($_GET['bulan'] ?? 0);
        $cfg = fp_load_biaya_config();
        if ($tahun <= 0 || $bulan <= 0) {
            fp_json(['rows' => [], 'totalClicks' => 0, 'totalNilai' => 0]);
        }
        $raw = fp_db_query(
            'SELECT u.user_id, d.nama AS department, u.printer_kode,
                    u.bw_copy, u.bw_print, u.color_copy, u.color_print
             FROM usage_logs u
             LEFT JOIN employees e ON e.user_id = u.user_id
             LEFT JOIN departments d ON d.id = e.department_id
             WHERE u.tahun = ? AND u.bulan = ?',
            [$tahun, $bulan]
        );
        $map = [];
        $totalClicks = 0;
        $totalNilai = 0.0;
        foreach ($raw as $r) {
            $dName = (string) ($r['department'] ?? FP_DEPT_UNKNOWN);
            if ($dName === '') {
                $dName = FP_DEPT_UNKNOWN;
            }
            $bc = (int) $r['bw_copy'];
            $bp = (int) $r['bw_print'];
            $cc = (int) $r['color_copy'];
            $cp = (int) $r['color_print'];
            $tot = $bc + $bp + $cc + $cp;
            $nilai = (($bc + $bp) * $cfg['tarif_bw']) + (($cc + $cp) * $cfg['tarif_color']);
            if (!isset($map[$dName])) {
                $map[$dName] = [
                    'department' => $dName,
                    'users' => [],
                    'printers' => [],
                    'bwCopy' => 0,
                    'bwPrint' => 0,
                    'colorCopy' => 0,
                    'colorPrint' => 0,
                    'total' => 0,
                    'estNilai' => 0.0,
                ];
            }
            $map[$dName]['bwCopy'] += $bc;
            $map[$dName]['bwPrint'] += $bp;
            $map[$dName]['colorCopy'] += $cc;
            $map[$dName]['colorPrint'] += $cp;
            $map[$dName]['total'] += $tot;
            $map[$dName]['estNilai'] += $nilai;
            if ($tot > 0) {
                $map[$dName]['users'][(string) $r['user_id']] = true;
                $pk = (string) $r['printer_kode'];
                $map[$dName]['printers'][$pk] = ($map[$dName]['printers'][$pk] ?? 0) + $tot;
            }
            $totalClicks += $tot;
            $totalNilai += $nilai;
        }
        $rows = [];
        foreach ($map as $d) {
            if ($d['total'] <= 0) {
                continue;
            }
            $topP = '-';
            if (!empty($d['printers'])) {
                arsort($d['printers']);
                $topP = (string) array_key_first($d['printers']);
            }
            $rows[] = [
                'department' => $d['department'],
                'activeUsers' => count($d['users']),
                'bwCopy' => $d['bwCopy'],
                'bwPrint' => $d['bwPrint'],
                'colorCopy' => $d['colorCopy'],
                'colorPrint' => $d['colorPrint'],
                'total' => $d['total'],
                'porsi' => $totalClicks > 0 ? ($d['total'] / $totalClicks) * 100.0 : 0.0,
                'estNilai' => (int) round($d['estNilai']),
                'topPrinter' => $topP,
            ];
        }
        usort($rows, static fn(array $a, array $b): int => $b['total'] <=> $a['total']);
        fp_json(['rows' => $rows, 'totalClicks' => $totalClicks, 'totalNilai' => (int) round($totalNilai)]);
    }

    if ($method === 'GET' && $route === '/export/summary') {
        $tahun = (int) ($_GET['tahun'] ?? 0);
        $bulan = (int) ($_GET['bulan'] ?? 0);
        if ($tahun <= 0 || $bulan <= 0) {
            fp_error('Periode tahun dan bulan wajib dipilih.', 400);
        }
        $cfg = fp_load_biaya_config();
        $printers = fp_db_query('SELECT kode FROM printers ORDER BY urutan ASC, kode ASC');
        $allRows = fp_db_query(
            'SELECT u.user_id, COALESCE(e.nama, u.user_id) AS nama, d.nama AS department,
                    u.printer_kode, u.bw_copy, u.bw_print, u.color_copy, u.color_print
             FROM usage_logs u
             LEFT JOIN employees e ON e.user_id = u.user_id
             LEFT JOIN departments d ON d.id = e.department_id
             WHERE u.tahun = ? AND u.bulan = ?',
            [$tahun, $bulan]
        );
        $allBw = 0;
        $allColor = 0;
        $dMap = [];
        $pMap = [];
        foreach ($printers as $p) {
            $pMap[(string) $p['kode']] = 0;
        }
        $uMap = [];
        foreach ($allRows as $r) {
            $bc = (int) $r['bw_copy'];
            $bp = (int) $r['bw_print'];
            $cc = (int) $r['color_copy'];
            $cp = (int) $r['color_print'];
            $tot = $bc + $bp + $cc + $cp;
            $allBw += $bc + $bp;
            $allColor += $cc + $cp;
            $dName = (string) ($r['department'] ?? FP_DEPT_UNKNOWN);
            if ($dName === '') {
                $dName = FP_DEPT_UNKNOWN;
            }
            if (!isset($dMap[$dName])) {
                $dMap[$dName] = [
                    'department' => $dName,
                    'users' => [],
                    'bwCopy' => 0,
                    'bwPrint' => 0,
                    'colorCopy' => 0,
                    'colorPrint' => 0,
                    'total' => 0,
                    'estNilai' => 0.0,
                ];
            }
            $dMap[$dName]['bwCopy'] += $bc;
            $dMap[$dName]['bwPrint'] += $bp;
            $dMap[$dName]['colorCopy'] += $cc;
            $dMap[$dName]['colorPrint'] += $cp;
            $dMap[$dName]['total'] += $tot;
            $dMap[$dName]['estNilai'] += (($bc + $bp) * $cfg['tarif_bw']) + (($cc + $cp) * $cfg['tarif_color']);
            if ($tot > 0) {
                $dMap[$dName]['users'][(string) $r['user_id']] = true;
            }
            $pk = (string) $r['printer_kode'];
            $pMap[$pk] = ($pMap[$pk] ?? 0) + $tot;
            $uid = (string) $r['user_id'];
            if (!isset($uMap[$uid])) {
                $uMap[$uid] = ['user_id' => $uid, 'nama' => (string) $r['nama'], 'department' => $dName, 'total' => 0];
            }
            $uMap[$uid]['total'] += $tot;
        }
        $biaya = fp_hitung_biaya((float) $allBw, (float) $allColor, $cfg);
        $totAll = $biaya['TOTAL']['klik'];
        $perDept = [];
        foreach ($dMap as $d) {
            if ($d['total'] <= 0) {
                continue;
            }
            $perDept[] = [
                'department' => $d['department'],
                'activeUsers' => count($d['users']),
                'bwCopy' => $d['bwCopy'],
                'bwPrint' => $d['bwPrint'],
                'colorCopy' => $d['colorCopy'],
                'colorPrint' => $d['colorPrint'],
                'total' => $d['total'],
                'porsi' => $totAll > 0 ? ($d['total'] / $totAll) * 100.0 : 0.0,
                'estNilai' => $d['estNilai'],
            ];
        }
        usort($perDept, static fn(array $a, array $b): int => $b['total'] <=> $a['total']);
        $perPrinter = [];
        foreach ($printers as $p) {
            $pk = (string) $p['kode'];
            $t = $pMap[$pk] ?? 0;
            $perPrinter[] = ['kode' => $pk, 'label' => 'Printer ' . $pk, 'total' => $t, 'persen' => $totAll > 0 ? ($t / $totAll) * 100.0 : 0.0];
        }
        $uList = array_values(array_filter($uMap, static fn(array $u): bool => $u['total'] > 0));
        usort($uList, static fn(array $a, array $b): int => $b['total'] <=> $a['total']);
        $topUsers = [];
        foreach (array_slice($uList, 0, 25) as $idx => $u) {
            $topUsers[] = array_merge($u, ['rank' => $idx + 1, 'porsi' => $totAll > 0 ? ($u['total'] / $totAll) * 100.0 : 0.0]);
        }
        $bNama = fp_angka_ke_nama_bulan($bulan);
        $bin = fp_build_summary_xlsx($bNama . ' ' . $tahun, $biaya, $perDept, $perPrinter, $topUsers);
        fp_send_download(
            $bin,
            "Laporan_Eksekutif_FleetPrint_{$bNama}_{$tahun}.xlsx",
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
        );
    }

    // ========================================================================
    // USAGE LOGS READ
    // ========================================================================
    if ($method === 'GET' && $route === '/usage-logs') {
        $conds = [];
        $params = [];
        if (!empty($_GET['tahun'])) {
            $conds[] = 'u.tahun = ?';
            $params[] = (int) $_GET['tahun'];
        }
        if (!empty($_GET['bulan'])) {
            $conds[] = 'u.bulan = ?';
            $params[] = (int) $_GET['bulan'];
        }
        if (!empty($_GET['userId'])) {
            $conds[] = 'u.user_id = ?';
            $params[] = (string) $_GET['userId'];
        }
        $where = count($conds) > 0 ? 'WHERE ' . implode(' AND ', $conds) : '';
        $rows = fp_db_query(
            "SELECT u.*, COALESCE(e.nama, u.user_id) AS nama
             FROM usage_logs u
             LEFT JOIN employees e ON e.user_id = u.user_id
             {$where}
             ORDER BY u.tahun DESC, u.bulan DESC, u.printer_kode ASC, u.user_id ASC
             LIMIT 500",
            $params
        );
        fp_json(['rows' => $rows]);
    }

    // ========================================================================
    // ADMIN-ONLY ROUTES
    // ========================================================================
    fp_require_admin($currentUser);

    // --- Departments CRUD ---
    if ($method === 'POST' && $route === '/departments') {
        $b = fp_read_json_body();
        $nama = trim((string) ($b['nama'] ?? ''));
        $ket = trim((string) ($b['keterangan'] ?? ''));
        if ($nama === '' || mb_strlen($nama) > 120) {
            fp_error('Nama departemen wajib diisi.', 400);
        }
        if (fp_db_one('SELECT id FROM departments WHERE LOWER(nama) = LOWER(?)', [$nama]) !== null) {
            fp_error('Departemen dengan nama tersebut sudah ada.', 409);
        }
        $id = fp_db_insert('INSERT INTO departments (nama, keterangan) VALUES (?, ?)', [$nama, mb_substr($ket, 0, 255)]);
        fp_json(['id' => $id, 'nama' => $nama, 'keterangan' => $ket], 201);
    }

    if ($method === 'PUT' && preg_match('#^/departments/(\d+)$#', $route, $m)) {
        $id = (int) $m[1];
        $b = fp_read_json_body();
        $nama = trim((string) ($b['nama'] ?? ''));
        $ket = trim((string) ($b['keterangan'] ?? ''));
        if ($nama === '' || mb_strlen($nama) > 120) {
            fp_error('Nama departemen wajib diisi.', 400);
        }
        if (fp_db_one('SELECT id FROM departments WHERE LOWER(nama) = LOWER(?) AND id <> ?', [$nama, $id]) !== null) {
            fp_error('Nama departemen sudah digunakan.', 409);
        }
        fp_db_exec('UPDATE departments SET nama = ?, keterangan = ? WHERE id = ?', [$nama, mb_substr($ket, 0, 255), $id]);
        fp_json(['ok' => true]);
    }

    if ($method === 'DELETE' && preg_match('#^/departments/(\d+)$#', $route, $m)) {
        $id = (int) $m[1];
        fp_db_exec('UPDATE employees SET department_id = NULL WHERE department_id = ?', [$id]);
        fp_db_exec('DELETE FROM departments WHERE id = ?', [$id]);
        fp_json(['ok' => true]);
    }

    // --- Employees CRUD ---
    if ($method === 'POST' && $route === '/employees') {
        $b = fp_read_json_body();
        $uid = fp_bersihkan_id($b['user_id'] ?? '');
        $nama = trim((string) ($b['nama'] ?? ''));
        $deptId = isset($b['department_id']) && is_numeric($b['department_id']) && (int) $b['department_id'] > 0
            ? (int) $b['department_id']
            : null;
        if ($uid === '') {
            fp_error('User ID tidak valid.', 400);
        }
        if ($nama === '' || mb_strlen($nama) > 160) {
            fp_error('Nama wajib diisi.', 400);
        }
        if (fp_db_one('SELECT user_id FROM employees WHERE user_id = ?', [$uid]) !== null) {
            fp_error("User ID '{$uid}' sudah terdaftar.", 409);
        }
        fp_db_exec('INSERT INTO employees (user_id, nama, department_id, aktif) VALUES (?, ?, ?, 1)', [$uid, $nama, $deptId]);
        fp_json(['ok' => true, 'user_id' => $uid], 201);
    }

    if ($method === 'PUT' && preg_match('#^/employees/([^/]+)$#', $route, $m)) {
        $uid = rawurldecode($m[1]);
        $b = fp_read_json_body();
        $nama = trim((string) ($b['nama'] ?? ''));
        $deptId = isset($b['department_id']) && is_numeric($b['department_id']) && (int) $b['department_id'] > 0
            ? (int) $b['department_id']
            : null;
        $aktif = array_key_exists('aktif', $b) ? (!empty($b['aktif']) ? 1 : 0) : 1;
        if ($nama === '') {
            fp_error('Nama wajib diisi.', 400);
        }
        fp_db_exec('UPDATE employees SET nama = ?, department_id = ?, aktif = ? WHERE user_id = ?', [$nama, $deptId, $aktif, $uid]);
        fp_json(['ok' => true]);
    }

    if ($method === 'DELETE' && preg_match('#^/employees/([^/]+)$#', $route, $m)) {
        $uid = rawurldecode($m[1]);
        fp_db_exec('DELETE FROM usage_logs WHERE user_id = ?', [$uid]);
        fp_db_exec('DELETE FROM employees WHERE user_id = ?', [$uid]);
        fp_json(['ok' => true]);
    }

    // --- Printers CRUD ---
    if ($method === 'POST' && $route === '/printers') {
        $b = fp_read_json_body();
        $kode = strtoupper(trim((string) ($b['kode'] ?? '')));
        $model = trim((string) ($b['model'] ?? ''));
        if ($kode === '' || strlen($kode) > 16 || $model === '') {
            fp_error('Kode dan model printer wajib diisi.', 400);
        }
        if (fp_db_one('SELECT kode FROM printers WHERE kode = ?', [$kode]) !== null) {
            fp_error("Printer '{$kode}' sudah ada.", 409);
        }
        fp_db_exec(
            'INSERT INTO printers (kode, model, equipment, serial, lokasi, urutan, aktif) VALUES (?, ?, ?, ?, ?, ?, 1)',
            [
                $kode,
                mb_substr($model, 0, 160),
                mb_substr(trim((string) ($b['equipment'] ?? '')), 0, 100),
                mb_substr(trim((string) ($b['serial'] ?? '')), 0, 100),
                mb_substr(trim((string) ($b['lokasi'] ?? '')), 0, 160),
                (int) ($b['urutan'] ?? 10),
            ]
        );
        fp_json(['ok' => true, 'kode' => $kode], 201);
    }

    if ($method === 'PUT' && preg_match('#^/printers/([^/]+)$#', $route, $m)) {
        $kode = strtoupper(rawurldecode($m[1]));
        $b = fp_read_json_body();
        $model = trim((string) ($b['model'] ?? ''));
        if ($model === '') {
            fp_error('Model printer wajib diisi.', 400);
        }
        fp_db_exec(
            'UPDATE printers SET model = ?, equipment = ?, serial = ?, lokasi = ?, urutan = ?, aktif = ? WHERE kode = ?',
            [
                mb_substr($model, 0, 160),
                mb_substr(trim((string) ($b['equipment'] ?? '')), 0, 100),
                mb_substr(trim((string) ($b['serial'] ?? '')), 0, 100),
                mb_substr(trim((string) ($b['lokasi'] ?? '')), 0, 160),
                (int) ($b['urutan'] ?? 0),
                array_key_exists('aktif', $b) ? (!empty($b['aktif']) ? 1 : 0) : 1,
                $kode,
            ]
        );
        fp_json(['ok' => true]);
    }

    if ($method === 'DELETE' && preg_match('#^/printers/([^/]+)$#', $route, $m)) {
        $kode = strtoupper(rawurldecode($m[1]));
        $usedLog = fp_db_one('SELECT COUNT(*) AS cnt FROM usage_logs WHERE printer_kode = ?', [$kode]);
        $usedBill = fp_db_one('SELECT COUNT(*) AS cnt FROM billing_readings WHERE printer_kode = ?', [$kode]);
        if (((int) ($usedLog['cnt'] ?? 0)) > 0 || ((int) ($usedBill['cnt'] ?? 0)) > 0) {
            fp_error('Printer tidak dapat dihapus karena sudah memiliki data log atau tagihan.', 409);
        }
        fp_db_exec('DELETE FROM printers WHERE kode = ?', [$kode]);
        fp_json(['ok' => true]);
    }

    // --- Usage Logs Manual CRUD ---
    if ($method === 'POST' && $route === '/usage-logs') {
        $b = fp_read_json_body();
        $tahun = (int) ($b['tahun'] ?? 0);
        $bulan = (int) ($b['bulan'] ?? 0);
        $pkode = strtoupper(trim((string) ($b['printer_kode'] ?? '')));
        $uid = fp_bersihkan_id($b['user_id'] ?? '');
        if ($tahun < 2000 || $tahun > 2100 || $bulan < 1 || $bulan > 12 || $pkode === '' || $uid === '') {
            fp_error('Data log tidak lengkap atau tidak valid.', 400);
        }
        $bwC = max(0, (int) ($b['bw_copy'] ?? 0));
        $coC = max(0, (int) ($b['color_copy'] ?? 0));
        $bwP = max(0, (int) ($b['bw_print'] ?? 0));
        $coP = max(0, (int) ($b['color_print'] ?? 0));

        fp_ensure_printer_exists($pkode);
        if (fp_db_one('SELECT user_id FROM employees WHERE user_id = ?', [$uid]) === null) {
            fp_db_exec('INSERT INTO employees (user_id, nama, department_id, aktif) VALUES (?, ?, NULL, 1)', [$uid, trim((string) ($b['nama'] ?? $uid)) ?: $uid]);
        }

        $ex = fp_db_one('SELECT id FROM usage_logs WHERE tahun = ? AND bulan = ? AND printer_kode = ? AND user_id = ?', [$tahun, $bulan, $pkode, $uid]);
        if ($ex !== null) {
            fp_db_exec('UPDATE usage_logs SET bw_copy = ?, color_copy = ?, bw_print = ?, color_print = ? WHERE id = ?', [$bwC, $coC, $bwP, $coP, (int) $ex['id']]);
            fp_json(['ok' => true, 'id' => (int) $ex['id'], 'updated' => true]);
        }
        $id = fp_db_insert(
            'INSERT INTO usage_logs (tahun, bulan, printer_kode, user_id, bw_copy, color_copy, bw_print, color_print) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
            [$tahun, $bulan, $pkode, $uid, $bwC, $coC, $bwP, $coP]
        );
        fp_json(['ok' => true, 'id' => $id, 'updated' => false], 201);
    }

    if ($method === 'DELETE' && preg_match('#^/usage-logs/(\d+)$#', $route, $m)) {
        fp_db_exec('DELETE FROM usage_logs WHERE id = ?', [(int) $m[1]]);
        fp_json(['ok' => true]);
    }

    // --- Billing Meter Manual CRUD ---
    if ($method === 'POST' && $route === '/billing/month') {
        $b = fp_read_json_body();
        $tahun = (int) ($b['tahun'] ?? 0);
        $bulan = (int) ($b['bulan'] ?? 0);
        $readings = is_array($b['readings'] ?? null) ? $b['readings'] : [];
        if ($tahun < 2000 || $tahun > 2100 || $bulan < 1 || $bulan > 12) {
            fp_error('Periode tahun/bulan tidak valid.', 400);
        }

        $rental = max(0.0, (float) ($b['rental'] ?? 0));
        $incBw = max(0.0, (float) ($b['include_bw'] ?? 0));
        $tarBw = max(0.0, (float) ($b['tarif_bw'] ?? 0));
        $incCo = max(0.0, (float) ($b['include_color'] ?? 0));
        $tarCo = max(0.0, (float) ($b['tarif_color'] ?? 0));
        $ppn = min(100.0, max(0.0, (float) ($b['ppn_persen'] ?? 0)));
        $excelTotal = fp_num_nullable($b['excel_gran_total'] ?? null);
        $catatan = mb_substr(trim((string) ($b['catatan'] ?? '')), 0, 255);

        $monthId = fp_db_transaction(static function () use ($tahun, $bulan, $rental, $incBw, $tarBw, $incCo, $tarCo, $ppn, $excelTotal, $catatan, $readings): int {
            $ex = fp_db_one('SELECT id FROM billing_months WHERE tahun = ? AND bulan = ?', [$tahun, $bulan]);
            if ($ex !== null) {
                $id = (int) $ex['id'];
                fp_db_exec(
                    'UPDATE billing_months SET rental = ?, include_bw = ?, tarif_bw = ?, include_color = ?, tarif_color = ?, ppn_persen = ?, excel_gran_total = ?, catatan = ? WHERE id = ?',
                    [$rental, $incBw, $tarBw, $incCo, $tarCo, $ppn, $excelTotal, $catatan, $id]
                );
            } else {
                $id = fp_db_insert(
                    'INSERT INTO billing_months (tahun, bulan, nama_sheet, rental, include_bw, tarif_bw, include_color, tarif_color, ppn_persen, excel_gran_total, catatan) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                    [$tahun, $bulan, fp_angka_ke_nama_bulan($bulan) . ' ' . $tahun, $rental, $incBw, $tarBw, $incCo, $tarCo, $ppn, $excelTotal, $catatan]
                );
            }

            foreach ($readings as $r) {
                if (!is_array($r)) {
                    continue;
                }
                $pkode = strtoupper(trim((string) ($r['printer_kode'] ?? '')));
                if ($pkode === '') {
                    continue;
                }
                fp_ensure_printer_exists($pkode);
                $vals = [
                    fp_num_nullable($r['bw_copy_lalu'] ?? null),
                    fp_num_nullable($r['bw_copy_kini'] ?? null),
                    fp_num_nullable($r['print_lalu'] ?? null),
                    fp_num_nullable($r['print_kini'] ?? null),
                    fp_num_nullable($r['a4_lalu'] ?? null),
                    fp_num_nullable($r['a4_kini'] ?? null),
                    fp_num_nullable($r['a3_lalu'] ?? null),
                    fp_num_nullable($r['a3_kini'] ?? null),
                ];
                $exRead = fp_db_one('SELECT id FROM billing_readings WHERE billing_month_id = ? AND printer_kode = ?', [$id, $pkode]);
                if ($exRead !== null) {
                    fp_db_exec(
                        'UPDATE billing_readings SET bw_copy_lalu = ?, bw_copy_kini = ?, print_lalu = ?, print_kini = ?, a4_lalu = ?, a4_kini = ?, a3_lalu = ?, a3_kini = ? WHERE id = ?',
                        array_merge($vals, [(int) $exRead['id']])
                    );
                } else {
                    fp_db_exec(
                        'INSERT INTO billing_readings (billing_month_id, printer_kode, bw_copy_lalu, bw_copy_kini, print_lalu, print_kini, a4_lalu, a4_kini, a3_lalu, a3_kini) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                        array_merge([$id, $pkode], $vals)
                    );
                }
            }
            return $id;
        });
        fp_json(['ok' => true, 'id' => $monthId]);
    }

    if ($method === 'DELETE' && preg_match('#^/billing/month/(\d+)$#', $route, $m)) {
        $id = (int) $m[1];
        fp_db_exec('DELETE FROM billing_readings WHERE billing_month_id = ?', [$id]);
        fp_db_exec('DELETE FROM billing_months WHERE id = ?', [$id]);
        fp_json(['ok' => true]);
    }

    // --- Settings ---
    if ($method === 'PUT' && $route === '/settings') {
        $b = fp_read_json_body();
        $next = [];
        foreach (array_keys(FP_DEFAULT_BIAYA) as $k) {
            if (!isset($b[$k]) || !is_numeric($b[$k]) || (float) $b[$k] < 0) {
                fp_error("Nilai '{$k}' tidak valid.", 400);
            }
            $next[$k] = (float) $b[$k];
        }
        if ($next['ppn'] > 100) {
            fp_error('PPN tidak boleh lebih dari 100%.', 400);
        }
        fp_db_transaction(static function () use ($next): void {
            foreach ($next as $k => $v) {
                fp_db_exec('INSERT INTO settings (kunci, nilai) VALUES (?, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai)', [$k, (string) $v]);
            }
        });
        fp_json(['ok' => true, 'settings' => $next]);
    }

    if ($method === 'POST' && $route === '/settings/reset') {
        fp_db_transaction(static function (): void {
            foreach (FP_DEFAULT_BIAYA as $k => $v) {
                fp_db_exec('INSERT INTO settings (kunci, nilai) VALUES (?, ?) ON DUPLICATE KEY UPDATE nilai = VALUES(nilai)', [$k, (string) $v]);
            }
        });
        fp_json(['ok' => true, 'settings' => FP_DEFAULT_BIAYA]);
    }

    // --- App Users CRUD ---
    if ($method === 'GET' && $route === '/app-users') {
        $rows = fp_db_query('SELECT id, username, nama, role, aktif, created_at FROM app_users ORDER BY role ASC, username ASC');
        foreach ($rows as &$r) {
            $r['id'] = (int) $r['id'];
            $r['aktif'] = (int) $r['aktif'];
        }
        fp_json(['rows' => $rows]);
    }

    if ($method === 'POST' && $route === '/app-users') {
        $b = fp_read_json_body();
        $uname = strtolower(trim((string) ($b['username'] ?? '')));
        $nama = trim((string) ($b['nama'] ?? ''));
        $pass = (string) ($b['password'] ?? '');
        $role = ($b['role'] ?? 'viewer') === 'admin' ? 'admin' : 'viewer';
        if (!fp_valid_username($uname)) {
            fp_error('Username tidak valid (minimal 3 karakter huruf/angka/./-/_).', 400);
        }
        if (mb_strlen($nama) < 2 || strlen($pass) < 6) {
            fp_error('Nama minimal 2 karakter dan kata sandi minimal 6 karakter.', 400);
        }
        if (fp_db_one('SELECT id FROM app_users WHERE LOWER(username) = ?', [$uname]) !== null) {
            fp_error('Username sudah dipakai.', 409);
        }
        $id = fp_db_insert(
            'INSERT INTO app_users (username, nama, password_hash, role, aktif) VALUES (?, ?, ?, ?, 1)',
            [$uname, mb_substr($nama, 0, 120), fp_hash_password($pass), $role]
        );
        fp_json(['ok' => true, 'id' => $id], 201);
    }

    if ($method === 'PUT' && preg_match('#^/app-users/(\d+)$#', $route, $m)) {
        $id = (int) $m[1];
        $b = fp_read_json_body();
        $nama = trim((string) ($b['nama'] ?? ''));
        $role = ($b['role'] ?? 'viewer') === 'admin' ? 'admin' : 'viewer';
        $aktif = !empty($b['aktif']);
        $pass = (string) ($b['password'] ?? '');
        if (mb_strlen($nama) < 2) {
            fp_error('Nama minimal 2 karakter.', 400);
        }
        if ($id === $currentUser['id'] && (!$aktif || $role !== 'admin')) {
            fp_error('Anda tidak dapat menonaktifkan atau menurunkan peran akun Anda sendiri.', 400);
        }
        if ($pass !== '') {
            if (strlen($pass) < 6) {
                fp_error('Kata sandi minimal 6 karakter.', 400);
            }
            fp_db_exec(
                'UPDATE app_users SET nama = ?, role = ?, aktif = ?, password_hash = ? WHERE id = ?',
                [mb_substr($nama, 0, 120), $role, $aktif ? 1 : 0, fp_hash_password($pass), $id]
            );
        } else {
            fp_db_exec(
                'UPDATE app_users SET nama = ?, role = ?, aktif = ? WHERE id = ?',
                [mb_substr($nama, 0, 120), $role, $aktif ? 1 : 0, $id]
            );
        }
        fp_json(['ok' => true]);
    }

    if ($method === 'DELETE' && preg_match('#^/app-users/(\d+)$#', $route, $m)) {
        $id = (int) $m[1];
        if ($id === $currentUser['id']) {
            fp_error('Anda tidak dapat menghapus akun yang sedang dipakai.', 400);
        }
        fp_db_exec('DELETE FROM app_users WHERE id = ?', [$id]);
        fp_json(['ok' => true]);
    }

    // --- Import Preview ---
    // --- Import Inspect (baca struktur file bebas sebelum pratinjau) ---
    if ($method === 'POST' && $route === '/import/inspect') {
        if (!isset($_FILES['file']) || !is_array($_FILES['file']) || ($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            fp_error('Pilih file Excel (.xlsx / .xlsm) atau CSV terlebih dahulu.', 400);
        }
        $cfg = fp_load_config();
        $maxBytes = ((int) ($cfg['max_upload_mb'] ?? 15)) * 1024 * 1024;
        $fileSize = (int) ($_FILES['file']['size'] ?? 0);
        if ($fileSize <= 0 || $fileSize > $maxBytes) {
            fp_error('Ukuran berkas tidak valid atau melebihi batas maksimal 15 MB.', 400);
        }
        $fileName = basename((string) ($_FILES['file']['name'] ?? 'upload.xlsx'));
        $ext = strtolower(pathinfo($fileName, PATHINFO_EXTENSION));
        if (!in_array($ext, ['xlsx', 'xlsm', 'csv'], true)) {
            fp_error('Format berkas tidak didukung. Gunakan .xlsx, .xlsm, atau .csv. (Untuk .xls lama, simpan ulang sebagai .xlsx atau .csv.)', 400);
        }
        $tmpPath = (string) $_FILES['file']['tmp_name'];
        if (!is_uploaded_file($tmpPath)) {
            fp_error('Berkas unggahan tidak valid.', 400);
        }
        $tahun = (int) ($_POST['tahun'] ?? date('Y'));
        if ($tahun < 2000 || $tahun > 2100) {
            $tahun = (int) date('Y');
        }
        $headerRowOverride = (isset($_POST['headerRow']) && $_POST['headerRow'] !== '' && is_numeric($_POST['headerRow']))
            ? (int) $_POST['headerRow']
            : null;

        $pRows = fp_db_query('SELECT kode, serial FROM printers');
        $serialToKode = [];
        foreach ($pRows as $pr) {
            if (!empty($pr['serial'])) {
                $serialToKode[trim((string) $pr['serial'])] = (string) $pr['kode'];
            }
        }
        $info = fp_inspect_spreadsheet($tmpPath, $fileName, $tahun, $serialToKode, $headerRowOverride);
        fp_json($info);
    }

    if ($method === 'POST' && $route === '/import/preview') {
        if (!isset($_FILES['file']) || !is_array($_FILES['file']) || ($_FILES['file']['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
            fp_error('Pilih file Excel (.xlsx / .xlsm) atau CSV terlebih dahulu.', 400);
        }
        $cfg = fp_load_config();
        $maxBytes = ((int) ($cfg['max_upload_mb'] ?? 15)) * 1024 * 1024;
        $fileSize = (int) ($_FILES['file']['size'] ?? 0);
        if ($fileSize <= 0 || $fileSize > $maxBytes) {
            fp_error('Ukuran berkas tidak valid atau melebihi batas maksimal 15 MB.', 400);
        }
        $fileName = basename((string) ($_FILES['file']['name'] ?? 'upload.xlsx'));
        $ext = strtolower(pathinfo($fileName, PATHINFO_EXTENSION));
        if (!in_array($ext, ['xlsx', 'xlsm', 'csv'], true)) {
            fp_error('Format berkas tidak didukung. Gunakan .xlsx, .xlsm, atau .csv. (Untuk .xls lama, simpan ulang sebagai .xlsx atau .csv.)', 400);
        }
        $tmpPath = (string) $_FILES['file']['tmp_name'];
        if (!is_uploaded_file($tmpPath)) {
            fp_error('Berkas unggahan tidak valid.', 400);
        }

        $jenis = (string) ($_POST['jenis'] ?? 'log');
        $tahun = (int) ($_POST['tahun'] ?? date('Y'));
        if ($tahun < 2000 || $tahun > 2100) {
            $tahun = (int) date('Y');
        }
        $printerOverride = isset($_POST['printerKode']) && trim((string) $_POST['printerKode']) !== ''
            ? strtoupper(trim((string) $_POST['printerKode']))
            : null;
        $bulanOverride = isset($_POST['bulanOverride']) && $_POST['bulanOverride'] !== '' && is_numeric($_POST['bulanOverride'])
            ? (int) $_POST['bulanOverride']
            : null;
        $tahunOverride = isset($_POST['tahunOverride']) && $_POST['tahunOverride'] !== '' && is_numeric($_POST['tahunOverride'])
            ? (int) $_POST['tahunOverride']
            : null;
        $headerRow = isset($_POST['headerRow']) && $_POST['headerRow'] !== '' && is_numeric($_POST['headerRow'])
            ? (int) $_POST['headerRow']
            : null;
        $selectedSheets = null;
        if (!empty($_POST['selectedSheets'])) {
            $dec = json_decode((string) $_POST['selectedSheets'], true);
            if (is_array($dec)) {
                $selectedSheets = $dec;
            }
        }
        $columnMapping = [];
        if (!empty($_POST['columnMapping'])) {
            $dec = json_decode((string) $_POST['columnMapping'], true);
            if (is_array($dec)) {
                $columnMapping = $dec;
            }
        }
        $parseOpts = [
            'selectedSheets' => $selectedSheets,
            'headerRow' => $headerRow,
            'bulanOverride' => $bulanOverride,
            'tahunOverride' => $tahunOverride,
            'columnMapping' => $columnMapping,
        ];

        if ($jenis === 'department') {
            $parsed = fp_parse_master_department($tmpPath, $fileName, $parseOpts);
            $existing = fp_db_query(
                'SELECT e.user_id, e.nama, d.nama AS department FROM employees e LEFT JOIN departments d ON d.id = e.department_id'
            );
            $exMap = [];
            foreach ($existing as $e) {
                $exMap[(string) $e['user_id']] = $e;
            }
            $items = [];
            $baru = 0; $ubah = 0; $sama = 0;
            foreach ($parsed['rows'] as $r) {
                $prev = $exMap[$r['user_id']] ?? null;
                $prevDept = (string) ($prev['department'] ?? '');
                $status = 'baru';
                if ($prev !== null) {
                    $deptSame = strtolower($prevDept) === strtolower($r['department']);
                    $nameFillable = ($r['nama'] !== '' && ($prev['nama'] === '' || $prev['nama'] === $prev['user_id']));
                    $status = ($deptSame && !$nameFillable) ? 'sama' : 'ubah';
                }
                if ($status === 'baru') $baru++;
                elseif ($status === 'ubah') $ubah++;
                else $sama++;
                $items[] = array_merge($r, ['status' => $status, 'dept_sebelumnya' => $prev !== null ? ($prevDept ?: null) : null]);
            }
            fp_json([
                'jenis' => $jenis,
                'fileName' => $fileName,
                'sheetName' => $parsed['sheetName'],
                'catatan' => $parsed['catatan'],
                'summary' => ['total' => count($items), 'baru' => $baru, 'ubah' => $ubah, 'sama' => $sama],
                'items' => $items,
            ]);
        }

        if ($jenis === 'log') {
            $pRows = fp_db_query('SELECT kode, serial FROM printers');
            $serialToKode = [];
            foreach ($pRows as $pr) {
                if (!empty($pr['serial'])) {
                    $serialToKode[trim((string) $pr['serial'])] = (string) $pr['kode'];
                }
            }
            $parsed = fp_parse_log_printer($tmpPath, $fileName, $tahun, $printerOverride, $serialToKode, $parseOpts);
            if ($parsed['printerKode'] === null) {
                fp_error($parsed['catatan'][0] ?? 'Kode printer tidak terdeteksi.', 400);
            }
            $existing = fp_db_query(
                'SELECT tahun, bulan, printer_kode, user_id, bw_copy, color_copy, bw_print, color_print FROM usage_logs WHERE printer_kode = ?',
                [$parsed['printerKode']]
            );
            $exMap = [];
            foreach ($existing as $e) {
                $exMap[$e['tahun'] . '-' . $e['bulan'] . '-' . $e['printer_kode'] . '-' . $e['user_id']] = $e;
            }
            $items = [];
            $baru = 0; $ubah = 0; $sama = 0;
            foreach ($parsed['rows'] as $r) {
                $key = $r['tahun'] . '-' . $r['bulan'] . '-' . $r['printer_kode'] . '-' . $r['user_id'];
                $prev = $exMap[$key] ?? null;
                $status = 'baru';
                if ($prev !== null) {
                    $same = (int) $prev['bw_copy'] === $r['bw_copy']
                        && (int) $prev['color_copy'] === $r['color_copy']
                        && (int) $prev['bw_print'] === $r['bw_print']
                        && (int) $prev['color_print'] === $r['color_print'];
                    $status = $same ? 'sama' : 'ubah';
                }
                if ($status === 'baru') $baru++;
                elseif ($status === 'ubah') $ubah++;
                else $sama++;
                $items[] = array_merge($r, ['status' => $status]);
            }
            fp_json([
                'jenis' => $jenis,
                'fileName' => $fileName,
                'printerKode' => $parsed['printerKode'],
                'sheets' => $parsed['sheets'],
                'catatan' => $parsed['catatan'],
                'summary' => ['total' => count($items), 'baru' => $baru, 'ubah' => $ubah, 'sama' => $sama],
                'items' => $items,
            ]);
        }

        if ($jenis === 'billing') {
            $parsed = fp_parse_billing_meter($tmpPath, $fileName, $tahun, $parseOpts);
            $cfgBiaya = fp_load_biaya_config();
            $exMonths = fp_db_query('SELECT tahun, bulan FROM billing_months');
            $exKeys = [];
            foreach ($exMonths as $em) {
                $exKeys[$em['tahun'] . '-' . $em['bulan']] = true;
            }
            $items = [];
            $baru = 0; $ubah = 0; $kosong = 0;
            foreach ($parsed['sheets'] as $s) {
                $exists = isset($exKeys[$s['tahun'] . '-' . $s['bulan']]);
                $p = [
                    'rental' => $s['params']['rental'] ?? $cfgBiaya['rental'],
                    'include_bw' => $s['params']['include_bw'] ?? $cfgBiaya['kuota_bw'],
                    'tarif_bw' => $s['params']['tarif_bw'] ?? $cfgBiaya['tarif_bw'],
                    'include_color' => $s['params']['include_color'] ?? $cfgBiaya['kuota_color'],
                    'tarif_color' => $s['params']['tarif_color'] ?? $cfgBiaya['tarif_color'],
                    'ppn_persen' => $s['params']['ppn_persen'] ?? $cfgBiaya['ppn'],
                ];
                $mopBw = 0.0;
                $mopColor = 0.0;
                if ($s['terisi']) {
                    foreach ($s['mesin'] as $ms) {
                        if ($ms['kini']['print'] === null && $ms['kini']['a4'] === null && $ms['kini']['a3'] === null) {
                            continue;
                        }
                        $bw = fp_num_or_zero($ms['kini']['print']) - fp_num_or_zero($ms['lalu']['print']);
                        $a3 = fp_num_or_zero($ms['kini']['a3']) - fp_num_or_zero($ms['lalu']['a3']);
                        $a4 = fp_num_or_zero($ms['kini']['a4']) - fp_num_or_zero($ms['lalu']['a4']) - $a3;
                        $mopBw += $bw;
                        $mopColor += $a4 + $a3;
                    }
                }
                $lebihBw = max(0.0, $mopBw - $p['include_bw']);
                $lebihColor = max(0.0, $mopColor - $p['include_color']);
                $subtotal = $p['rental'] + $lebihBw * $p['tarif_bw'] + $lebihColor * $p['tarif_color'];
                $totalEst = $subtotal * (1.0 + $p['ppn_persen'] / 100.0);
                $status = !$s['terisi'] ? 'kosong' : ($exists ? 'ubah' : 'baru');
                if ($status === 'baru') $baru++;
                elseif ($status === 'ubah') $ubah++;
                else $kosong++;

                $items[] = array_merge($s, [
                    'params' => $p,
                    'status' => $status,
                    'mop_bw_preview' => $mopBw,
                    'mop_color_preview' => $mopColor,
                    'total_preview' => $s['terisi'] ? $totalEst : 0,
                ]);
            }
            fp_json([
                'jenis' => $jenis,
                'fileName' => $fileName,
                'catatan' => $parsed['catatan'],
                'summary' => ['total' => count($items), 'baru' => $baru, 'ubah' => $ubah, 'sama' => $kosong],
                'items' => $items,
            ]);
        }

        fp_error('Jenis impor tidak dikenali.', 400);
    }

    // --- Import Commit ---
    if ($method === 'POST' && $route === '/import/commit') {
        $b = fp_read_json_body();
        $jenis = (string) ($b['jenis'] ?? '');
        $fileName = mb_substr(trim((string) ($b['fileName'] ?? 'import.xlsx')), 0, 255);
        $overwrite = ($b['mode'] ?? 'skip') === 'overwrite';
        $items = is_array($b['items'] ?? null) ? $b['items'] : [];
        $tahun = isset($b['tahun']) && is_numeric($b['tahun']) ? (int) $b['tahun'] : null;
        $bulan = isset($b['bulan']) && is_numeric($b['bulan']) ? (int) $b['bulan'] : null;

        if (!in_array($jenis, ['log', 'department', 'billing'], true) || count($items) === 0) {
            fp_error('Tidak ada data untuk disimpan.', 400);
        }

        $summary = fp_db_transaction(static function () use ($jenis, $fileName, $overwrite, $items, $tahun, $bulan, $currentUser): array {
            $histId = fp_db_insert(
                'INSERT INTO import_history (jenis, nama_file, tahun, bulan, jumlah_baru, jumlah_update, jumlah_lewat, catatan, oleh_user)
                 VALUES (?, ?, ?, ?, 0, 0, 0, ?, ?)',
                [$jenis, $fileName, $tahun, $bulan, $overwrite ? 'Mode: timpa data dobel' : 'Mode: lewati data dobel', $currentUser['username']]
            );
            $baru = 0; $update = 0; $lewat = 0;

            if ($jenis === 'department') {
                foreach ($items as $raw) {
                    if (!is_array($raw)) continue;
                    $uid = fp_bersihkan_id($raw['user_id'] ?? '');
                    $deptName = trim((string) ($raw['department'] ?? ''));
                    $cleanNama = trim((string) preg_replace('/\s+/', ' ', (string) ($raw['nama'] ?? '')));
                    if ($uid === '' || $deptName === '') { $lewat++; continue; }
                    $deptId = fp_get_or_create_department($deptName);
                    $ex = fp_db_one('SELECT user_id, nama, department_id FROM employees WHERE user_id = ?', [$uid]);
                    if ($ex === null) {
                        fp_db_exec('INSERT INTO employees (user_id, nama, department_id, aktif) VALUES (?, ?, ?, 1)', [$uid, $cleanNama ?: $uid, $deptId]);
                        $baru++;
                    } else {
                        $needsName = ($cleanNama !== '' && ($ex['nama'] === '' || $ex['nama'] === $ex['user_id']));
                        $deptSame = ($ex['department_id'] !== null && (int) $ex['department_id'] === $deptId);
                        if ($deptSame && !$needsName) {
                            $lewat++;
                        } elseif ($overwrite || $ex['department_id'] === null || $needsName) {
                            $nextNama = ($overwrite && $cleanNama !== '') ? $cleanNama : ($needsName ? $cleanNama : (string) $ex['nama']);
                            $nextDept = ($overwrite || $ex['department_id'] === null) ? $deptId : (int) $ex['department_id'];
                            fp_db_exec('UPDATE employees SET nama = ?, department_id = ? WHERE user_id = ?', [$nextNama, $nextDept, $uid]);
                            $update++;
                        } else {
                            $lewat++;
                        }
                    }
                }
            } elseif ($jenis === 'log') {
                foreach ($items as $raw) {
                    if (!is_array($raw)) continue;
                    $uid = fp_bersihkan_id($raw['user_id'] ?? '');
                    $pkode = strtoupper(trim((string) ($raw['printer_kode'] ?? '')));
                    if ($uid === '' || $pkode === '') { $lewat++; continue; }
                    fp_ensure_printer_exists($pkode);
                    $emp = fp_db_one('SELECT user_id, nama FROM employees WHERE user_id = ?', [$uid]);
                    $cleanName = trim((string) ($raw['nama'] ?? $uid)) ?: $uid;
                    if ($emp === null) {
                        fp_db_exec('INSERT INTO employees (user_id, nama, department_id, aktif) VALUES (?, ?, NULL, 1)', [$uid, $cleanName]);
                    } elseif ($emp['nama'] === $emp['user_id'] && $cleanName !== $uid) {
                        fp_db_exec('UPDATE employees SET nama = ? WHERE user_id = ?', [$cleanName, $uid]);
                    }
                    $t = (int) ($raw['tahun'] ?? 0);
                    $bl = (int) ($raw['bulan'] ?? 0);
                    $bwC = max(0, (int) round((float) ($raw['bw_copy'] ?? 0)));
                    $coC = max(0, (int) round((float) ($raw['color_copy'] ?? 0)));
                    $bwP = max(0, (int) round((float) ($raw['bw_print'] ?? 0)));
                    $coP = max(0, (int) round((float) ($raw['color_print'] ?? 0)));

                    $ex = fp_db_one(
                        'SELECT id, bw_copy, color_copy, bw_print, color_print FROM usage_logs WHERE tahun = ? AND bulan = ? AND printer_kode = ? AND user_id = ?',
                        [$t, $bl, $pkode, $uid]
                    );
                    if ($ex === null) {
                        fp_db_exec(
                            'INSERT INTO usage_logs (tahun, bulan, printer_kode, user_id, bw_copy, color_copy, bw_print, color_print, sumber_import_id)
                             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
                            [$t, $bl, $pkode, $uid, $bwC, $coC, $bwP, $coP, $histId]
                        );
                        $baru++;
                    } else {
                        $same = (int) $ex['bw_copy'] === $bwC && (int) $ex['color_copy'] === $coC
                            && (int) $ex['bw_print'] === $bwP && (int) $ex['color_print'] === $coP;
                        if ($same || !$overwrite) {
                            $lewat++;
                        } else {
                            fp_db_exec(
                                'UPDATE usage_logs SET bw_copy = ?, color_copy = ?, bw_print = ?, color_print = ?, sumber_import_id = ? WHERE id = ?',
                                [$bwC, $coC, $bwP, $coP, $histId, (int) $ex['id']]
                            );
                            $update++;
                        }
                    }
                }
            } elseif ($jenis === 'billing') {
                foreach ($items as $raw) {
                    if (!is_array($raw) || ($raw['terisi'] ?? true) === false) { $lewat++; continue; }
                    $t = (int) ($raw['tahun'] ?? 0);
                    $bl = (int) ($raw['bulan'] ?? 0);
                    $p = is_array($raw['params'] ?? null) ? $raw['params'] : [];
                    $exM = fp_db_one('SELECT id FROM billing_months WHERE tahun = ? AND bulan = ?', [$t, $bl]);
                    if ($exM === null) {
                        $monthId = fp_db_insert(
                            "INSERT INTO billing_months (tahun, bulan, nama_sheet, rental, include_bw, tarif_bw, include_color, tarif_color, ppn_persen, excel_gran_total, catatan)
                             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '')",
                            [
                                $t, $bl, (string) ($raw['nama_sheet'] ?? ''),
                                (float) ($p['rental'] ?? 0), (float) ($p['include_bw'] ?? 0), (float) ($p['tarif_bw'] ?? 0),
                                (float) ($p['include_color'] ?? 0), (float) ($p['tarif_color'] ?? 0), (float) ($p['ppn_persen'] ?? 0),
                                fp_num_nullable($raw['excel_gran_total'] ?? null),
                            ]
                        );
                        $baru++;
                    } elseif (!$overwrite) {
                        $lewat++;
                        continue;
                    } else {
                        $monthId = (int) $exM['id'];
                        fp_db_exec(
                            'UPDATE billing_months SET nama_sheet = ?, rental = ?, include_bw = ?, tarif_bw = ?, include_color = ?, tarif_color = ?, ppn_persen = ?, excel_gran_total = ? WHERE id = ?',
                            [
                                (string) ($raw['nama_sheet'] ?? ''),
                                (float) ($p['rental'] ?? 0), (float) ($p['include_bw'] ?? 0), (float) ($p['tarif_bw'] ?? 0),
                                (float) ($p['include_color'] ?? 0), (float) ($p['tarif_color'] ?? 0), (float) ($p['ppn_persen'] ?? 0),
                                fp_num_nullable($raw['excel_gran_total'] ?? null), $monthId,
                            ]
                        );
                        $update++;
                    }
                    foreach (($raw['mesin'] ?? []) as $ms) {
                        if (!is_array($ms)) continue;
                        $pkode = strtoupper(trim((string) ($ms['kode'] ?? '')));
                        if ($pkode === '') continue;
                        fp_ensure_printer_exists($pkode, [
                            'model' => (string) ($ms['model'] ?? ''),
                            'equipment' => (string) ($ms['equipment'] ?? ''),
                            'serial' => (string) ($ms['serial'] ?? ''),
                            'lokasi' => (string) ($ms['lokasi'] ?? ''),
                        ]);
                        $vals = [
                            fp_num_nullable($ms['lalu']['bw_copy'] ?? null), fp_num_nullable($ms['kini']['bw_copy'] ?? null),
                            fp_num_nullable($ms['lalu']['print'] ?? null), fp_num_nullable($ms['kini']['print'] ?? null),
                            fp_num_nullable($ms['lalu']['a4'] ?? null), fp_num_nullable($ms['kini']['a4'] ?? null),
                            fp_num_nullable($ms['lalu']['a3'] ?? null), fp_num_nullable($ms['kini']['a3'] ?? null),
                        ];
                        $exR = fp_db_one('SELECT id FROM billing_readings WHERE billing_month_id = ? AND printer_kode = ?', [$monthId, $pkode]);
                        if ($exR !== null) {
                            fp_db_exec(
                                'UPDATE billing_readings SET bw_copy_lalu = ?, bw_copy_kini = ?, print_lalu = ?, print_kini = ?, a4_lalu = ?, a4_kini = ?, a3_lalu = ?, a3_kini = ? WHERE id = ?',
                                array_merge($vals, [(int) $exR['id']])
                            );
                        } else {
                            fp_db_exec(
                                'INSERT INTO billing_readings (billing_month_id, printer_kode, bw_copy_lalu, bw_copy_kini, print_lalu, print_kini, a4_lalu, a4_kini, a3_lalu, a3_kini) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                                array_merge([$monthId, $pkode], $vals)
                            );
                        }
                    }
                }
            }

            fp_db_exec('UPDATE import_history SET jumlah_baru = ?, jumlah_update = ?, jumlah_lewat = ? WHERE id = ?', [$baru, $update, $lewat, $histId]);
            return ['baru' => $baru, 'update' => $update, 'lewat' => $lewat];
        });

        fp_json(['ok' => true, 'summary' => $summary]);
    }

    // --- Backup (.json / .sql) ---
    if ($method === 'GET' && $route === '/backup/json') {
        $tables = ['departments', 'employees', 'printers', 'usage_logs', 'billing_months', 'billing_readings', 'settings', 'import_history'];
        $data = [];
        foreach ($tables as $t) {
            $data[$t] = fp_db_query("SELECT * FROM `{$t}`");
        }
        $payload = json_encode(['exportedAt' => gmdate('c'), 'dbDriver' => 'mysql', 'data' => $data], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE);
        fp_send_download((string) $payload, 'backup_fleetprint_' . date('Y-m-d') . '.json', 'application/json; charset=utf-8');
    }

    if ($method === 'GET' && $route === '/backup/sql') {
        $pdo = fp_pdo();
        $tables = ['departments', 'employees', 'printers', 'import_history', 'usage_logs', 'billing_months', 'billing_readings', 'settings'];
        $lines = [
            '-- Backup FleetPrint (' . gmdate('c') . ')',
            '-- Kompatibel dengan MySQL / phpMyAdmin XAMPP',
            'SET FOREIGN_KEY_CHECKS = 0;',
            '',
        ];
        foreach ($tables as $table) {
            $rows = fp_db_query("SELECT * FROM `{$table}`");
            $lines[] = "-- Data tabel: {$table} (" . count($rows) . ' baris)';
            if (count($rows) > 0) {
                $cols = array_keys($rows[0]);
                $colList = implode(', ', array_map(static fn(string $c): string => "`{$c}`", $cols));
                foreach ($rows as $row) {
                    $vals = [];
                    foreach ($cols as $c) {
                        $v = $row[$c];
                        if ($v === null) {
                            $vals[] = 'NULL';
                        } elseif (is_int($v) || is_float($v)) {
                            $vals[] = (string) $v;
                        } else {
                            $vals[] = $pdo->quote((string) $v);
                        }
                    }
                    $lines[] = "REPLACE INTO `{$table}` ({$colList}) VALUES (" . implode(', ', $vals) . ');';
                }
            }
            $lines[] = '';
        }
        $lines[] = 'SET FOREIGN_KEY_CHECKS = 1;';
        fp_send_download(implode("\n", $lines), 'backup_fleetprint_' . date('Y-m-d') . '.sql', 'application/sql; charset=utf-8');
    }

    // --- Simulasi & Reset Data ---
    if ($method === 'POST' && $route === '/dev/seed-demo') {
        $cfg = fp_load_biaya_config();
        fp_db_transaction(static function () use ($cfg, $currentUser): void {
            $deptNames = ['IT', 'Finance', 'HRGA', 'Operasional', 'Sales'];
            $deptIds = [];
            foreach ($deptNames as $d) {
                $deptIds[$d] = fp_get_or_create_department($d);
            }
            $sampleEmployees = [
                ['101', 'Budi Santoso', 'IT'],
                ['102', 'Siti Rahma', 'Finance'],
                ['103', 'Andi Wijaya', 'Operasional'],
                ['104', 'Dewi Lestari', 'HRGA'],
                ['105', 'Rudi Hartono', 'Sales'],
                ['106', 'Rina Kusuma', 'Finance'],
                ['107', 'Fajar Pratama', 'IT'],
                ['108', 'Maya Sari', 'Operasional'],
            ];
            foreach ($sampleEmployees as [$uid, $nama, $dname]) {
                if (fp_db_one('SELECT user_id FROM employees WHERE user_id = ?', [$uid]) === null) {
                    fp_db_exec('INSERT INTO employees (user_id, nama, department_id, aktif) VALUES (?, ?, ?, 1)', [$uid, $nama, $deptIds[$dname]]);
                }
            }
            $printersMeta = [
                ['kode' => 'A', 'model' => 'SOMIC - Printer A', 'serial' => '596168', 'lokasi' => 'Office Lt.2'],
                ['kode' => 'B', 'model' => 'SOMIC - Printer B', 'serial' => '596169', 'lokasi' => 'Office Lt.2'],
                ['kode' => 'C', 'model' => 'SOMIC - Printer C', 'serial' => '596170', 'lokasi' => 'QC Room Lt.1'],
                ['kode' => 'D', 'model' => 'SOMIC - Printer D', 'serial' => '596171', 'lokasi' => 'Kaizen Lt.1'],
            ];
            foreach ($printersMeta as $pm) {
                fp_ensure_printer_exists($pm['kode'], $pm);
            }

            $periods = [
                ['tahun' => 2026, 'bulan' => 11, 'mult' => 0.9],
                ['tahun' => 2026, 'bulan' => 12, 'mult' => 1.15],
                ['tahun' => 2027, 'bulan' => 1, 'mult' => 1.05],
            ];
            foreach ($periods as $p) {
                foreach ($sampleEmployees as $ei => $emp) {
                    $uid = $emp[0];
                    foreach ($printersMeta as $pi => $pm) {
                        $pk = $pm['kode'];
                        if (fp_db_one('SELECT id FROM usage_logs WHERE tahun = ? AND bulan = ? AND printer_kode = ? AND user_id = ?', [$p['tahun'], $p['bulan'], $pk, $uid]) !== null) {
                            continue;
                        }
                        $baseBw = (int) round((320 + (($ei * 73 + $pi * 119) % 850)) * $p['mult']);
                        $baseCo = (int) round((35 + (($ei * 29 + $pi * 43) % 90)) * $p['mult']);
                        fp_db_exec(
                            'INSERT INTO usage_logs (tahun, bulan, printer_kode, user_id, bw_copy, color_copy, bw_print, color_print) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
                            [$p['tahun'], $p['bulan'], $pk, $uid, (int) round($baseBw * 0.25), (int) round($baseCo * 0.2), (int) round($baseBw * 0.75), (int) round($baseCo * 0.8)]
                        );
                    }
                }
            }

            $prevSnap = [
                'A' => ['print' => 120000, 'a4' => 18500, 'a3' => 1200],
                'B' => ['print' => 95000, 'a4' => 14200, 'a3' => 800],
                'C' => ['print' => 82000, 'a4' => 11000, 'a3' => 500],
                'D' => ['print' => 64000, 'a4' => 8400, 'a3' => 350],
            ];
            $incs = [
                ['tahun' => 2026, 'bulan' => 11, 'pInc' => 4800, 'a4Inc' => 390, 'a3Inc' => 40, 'mismatchB' => 0],
                ['tahun' => 2026, 'bulan' => 12, 'pInc' => 5600, 'a4Inc' => 470, 'a3Inc' => 55, 'mismatchB' => 0],
                ['tahun' => 2027, 'bulan' => 1, 'pInc' => 5250, 'a4Inc' => 430, 'a3Inc' => 45, 'mismatchB' => -350],
            ];
            foreach ($incs as $inc) {
                if (fp_db_one('SELECT id FROM billing_months WHERE tahun = ? AND bulan = ?', [$inc['tahun'], $inc['bulan']]) !== null) {
                    continue;
                }
                $mId = fp_db_insert(
                    "INSERT INTO billing_months (tahun, bulan, nama_sheet, rental, include_bw, tarif_bw, include_color, tarif_color, ppn_persen, excel_gran_total, catatan)
                     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'Data contoh uji coba')",
                    [$inc['tahun'], $inc['bulan'], fp_angka_ke_nama_bulan($inc['bulan']) . ' ' . $inc['tahun'], $cfg['rental'], $cfg['kuota_bw'], $cfg['tarif_bw'], $cfg['kuota_color'], $cfg['tarif_color'], $cfg['ppn']]
                );
                $totBw = 0; $totCo = 0;
                foreach ($printersMeta as $pi => $pm) {
                    $pk = $pm['kode'];
                    $l = $prevSnap[$pk];
                    $k = [
                        'print' => $l['print'] + $inc['pInc'] + $pi * 320,
                        'a4' => $l['a4'] + $inc['a4Inc'] + $pi * 28,
                        'a3' => $l['a3'] + $inc['a3Inc'] + $pi * 6,
                    ];
                    $lp = $pk === 'B' ? $l['print'] + $inc['mismatchB'] : $l['print'];
                    $totBw += $k['print'] - $lp;
                    $dA3 = $k['a3'] - $l['a3'];
                    $dA4 = $k['a4'] - $l['a4'] - $dA3;
                    $totCo += $dA4 + $dA3;
                    fp_db_exec(
                        'INSERT INTO billing_readings (billing_month_id, printer_kode, bw_copy_lalu, bw_copy_kini, print_lalu, print_kini, a4_lalu, a4_kini, a3_lalu, a3_kini)
                         VALUES (?, ?, 0, 0, ?, ?, ?, ?, ?, ?)',
                        [$mId, $pk, $lp, $k['print'], $l['a4'], $k['a4'], $l['a3'], $k['a3']]
                    );
                    $prevSnap[$pk] = $k;
                }
                $lebihBw = max(0.0, $totBw - $cfg['kuota_bw']);
                $lebihC = max(0.0, $totCo - $cfg['kuota_color']);
                $grand = ($cfg['rental'] + $lebihBw * $cfg['tarif_bw'] + $lebihC * $cfg['tarif_color']) * (1.0 + $cfg['ppn'] / 100.0);
                fp_db_exec('UPDATE billing_months SET excel_gran_total = ? WHERE id = ?', [(int) round($grand), $mId]);
            }
            fp_db_exec(
                "INSERT INTO import_history (jenis, nama_file, tahun, bulan, jumlah_baru, jumlah_update, jumlah_lewat, catatan, oleh_user)
                 VALUES ('log', 'Data Simulasi Uji Coba (Nov 2026 - Jan 2027)', 2027, 1, 96, 0, 0, 'Dihasilkan dari tombol Muat Data Simulasi', ?)",
                [$currentUser['username']]
            );
        });
        fp_json(['ok' => true, 'message' => 'Data simulasi berhasil dimuat (Nov 2026 – Jan 2027).']);
    }

    if ($method === 'POST' && $route === '/dev/clear-data') {
        fp_db_transaction(static function (): void {
            fp_db_exec('DELETE FROM billing_readings');
            fp_db_exec('DELETE FROM billing_months');
            fp_db_exec('DELETE FROM usage_logs');
            fp_db_exec('DELETE FROM employees');
            fp_db_exec('DELETE FROM departments');
            fp_db_exec('DELETE FROM import_history');
        });
        fp_json(['ok' => true, 'message' => 'Seluruh data transaksi & master karyawan berhasil dikosongkan.']);
    }

    fp_error('Endpoint API tidak ditemukan: ' . $method . ' ' . $route, 404);
} catch (DomainException $e) {
    if ($e->getMessage() === 'ALREADY_CLAIMED') {
        fp_error('Akun Administrator sudah dibuat sebelumnya. Silakan masuk.', 409);
    }
    fp_error($e->getMessage(), 400);
} catch (PDOException $e) {
    $cfgCheck = fp_load_config();
    $hint = empty($cfgCheck['installed'])
        ? ' Silakan buka install.php terlebih dahulu untuk memasang database dan config.php.'
        : ' Pastikan layanan MySQL di XAMPP aktif dan pengaturan di config.php sudah benar.';
    fp_error('Kesalahan koneksi database MySQL.' . $hint, 500);
} catch (Throwable $e) {
    fp_error($e->getMessage() ?: 'Terjadi kesalahan pada server.', 500);
}
