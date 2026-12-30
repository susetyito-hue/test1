<?php
declare(strict_types=1);

error_reporting(E_ALL);
ini_set('display_errors', '0');

$rootDir = __DIR__;
$configPath = $rootDir . DIRECTORY_SEPARATOR . 'config.php';
$sqlPath = $rootDir . DIRECTORY_SEPARATOR . 'database.sql';

function h(string $s): string
{
    return htmlspecialchars($s, ENT_QUOTES, 'UTF-8');
}

function is_already_installed(string $configPath): bool
{
    if (!is_file($configPath)) {
        return false;
    }
    $cfg = @require $configPath;
    if (!is_array($cfg) || empty($cfg['installed'])) {
        return false;
    }
    return true;
}

$locked = is_already_installed($configPath);
$checks = [
    ['label' => 'Versi PHP (>= 8.0)', 'ok' => version_compare(PHP_VERSION, '8.0.0', '>='), 'detail' => PHP_VERSION],
    ['label' => 'Ekstensi PDO MySQL', 'ok' => extension_loaded('pdo_mysql'), 'detail' => extension_loaded('pdo_mysql') ? 'Aktif' : 'Belum aktif (php.ini)'],
    ['label' => 'Ekstensi ZipArchive (Excel .xlsx)', 'ok' => class_exists('ZipArchive'), 'detail' => class_exists('ZipArchive') ? 'Aktif' : 'Aktifkan extension=zip'],
    ['label' => 'Ekstensi SimpleXML', 'ok' => extension_loaded('simplexml'), 'detail' => extension_loaded('simplexml') ? 'Aktif' : 'Belum aktif'],
    ['label' => 'Ekstensi Mbstring', 'ok' => extension_loaded('mbstring'), 'detail' => extension_loaded('mbstring') ? 'Aktif' : 'Belum aktif'],
    ['label' => 'Berkas database.sql', 'ok' => is_file($sqlPath), 'detail' => is_file($sqlPath) ? 'Tersedia' : 'Tidak ditemukan'],
    ['label' => 'Izin tulis folder proyek', 'ok' => is_writable($rootDir), 'detail' => is_writable($rootDir) ? 'Dapat ditulis' : 'Periksa izin folder'],
];

$allChecksOk = true;
foreach ($checks as $c) {
    if (!$c['ok']) {
        $allChecksOk = false;
        break;
    }
}

$error = '';
$success = false;
$form = [
    'db_host' => '127.0.0.1',
    'db_port' => '3306',
    'db_name' => 'printmon_db',
    'db_user' => 'root',
    'db_pass' => '',
    'admin_nama' => 'Administrator',
    'admin_user' => 'admin',
    'admin_pass' => '',
];

if (!$locked && $_SERVER['REQUEST_METHOD'] === 'POST') {
    $form['db_host'] = trim((string) ($_POST['db_host'] ?? '127.0.0.1'));
    $form['db_port'] = trim((string) ($_POST['db_port'] ?? '3306'));
    $form['db_name'] = trim((string) ($_POST['db_name'] ?? 'printmon_db'));
    $form['db_user'] = trim((string) ($_POST['db_user'] ?? 'root'));
    $form['db_pass'] = (string) ($_POST['db_pass'] ?? '');
    $form['admin_nama'] = trim((string) ($_POST['admin_nama'] ?? 'Administrator'));
    $form['admin_user'] = strtolower(trim((string) ($_POST['admin_user'] ?? 'admin')));
    $form['admin_pass'] = (string) ($_POST['admin_pass'] ?? '');

    $portInt = (int) $form['db_port'];

    if (!$allChecksOk) {
        $error = 'Beberapa prasyarat server PHP belum terpenuhi. Periksa daftar status di sebelah kiri.';
    } elseif ($form['db_host'] === '' || $portInt < 1 || $portInt > 65535) {
        $error = 'Host atau port MySQL tidak valid.';
    } elseif (!preg_match('/^[A-Za-z0-9_]+$/', $form['db_name'])) {
        $error = 'Nama database hanya boleh berisi huruf, angka, dan underscore (_).';
    } elseif ($form['admin_pass'] !== '' && strlen($form['admin_pass']) < 6) {
        $error = 'Kata sandi administrator minimal 6 karakter (atau kosongkan untuk dibuat dari halaman login).';
    } elseif ($form['admin_pass'] !== '' && !preg_match('/^[a-zA-Z0-9._\-]{3,60}$/', $form['admin_user'])) {
        $error = 'Username administrator minimal 3 karakter (huruf, angka, titik, strip, underscore).';
    } else {
        try {
            // 1. Connect to MySQL server without selecting DB first
            $dsnServer = sprintf('mysql:host=%s;port=%d;charset=utf8mb4', $form['db_host'], $portInt);
            $pdo = new PDO($dsnServer, $form['db_user'], $form['db_pass'], [
                PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
                PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC,
            ]);

            // 2. Ensure target database exists
            $dbIdent = '`' . $form['db_name'] . '`';
            $pdo->exec("CREATE DATABASE IF NOT EXISTS {$dbIdent} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci");
            $pdo->exec("USE {$dbIdent}");

            // 3. Execute database.sql statements (skip hardcoded CREATE DATABASE / USE lines)
            $sqlContent = (string) file_get_contents($sqlPath);
            $lines = preg_split('/\r\n|\r|\n/', $sqlContent) ?: [];
            $cleanLines = [];
            foreach ($lines as $line) {
                $trimmed = trim($line);
                if ($trimmed === '' || str_starts_with($trimmed, '--')) {
                    continue;
                }
                $cleanLines[] = $line;
            }
            $statements = explode(';', implode("\n", $cleanLines));
            foreach ($statements as $stmt) {
                $s = trim($stmt);
                if ($s === '') {
                    continue;
                }
                if (preg_match('/^(CREATE\s+DATABASE|USE\s+)/i', $s)) {
                    continue;
                }
                $pdo->exec($s);
            }

            // 4. Optional initial Admin creation (only if no admin exists yet)
            if ($form['admin_pass'] !== '') {
                $cnt = (int) $pdo->query("SELECT COUNT(*) FROM app_users WHERE role = 'admin'")->fetchColumn();
                if ($cnt === 0) {
                    $hash = password_hash($form['admin_pass'], PASSWORD_BCRYPT, ['cost' => 10]);
                    $ins = $pdo->prepare(
                        "INSERT INTO app_users (username, nama, password_hash, role, aktif) VALUES (?, ?, ?, 'admin', 1)"
                    );
                    $ins->execute([
                        $form['admin_user'],
                        $form['admin_nama'] !== '' ? $form['admin_nama'] : 'Administrator',
                        $hash,
                    ]);
                }
            }

            // 5. Write secure config.php with generated secret
            $secret = bin2hex(random_bytes(32));
            $export = [
                'installed' => true,
                'db_host' => $form['db_host'],
                'db_port' => $portInt,
                'db_name' => $form['db_name'],
                'db_user' => $form['db_user'],
                'db_pass' => $form['db_pass'],
                'app_secret' => $secret,
                'admin_password' => '',
                'max_upload_mb' => 15,
            ];
            $phpCode = "<?php\n// Konfigurasi FleetPrint (otomatis dibuat oleh install.php)\nreturn " . var_export($export, true) . ";\n";
            if (@file_put_contents($configPath, $phpCode, LOCK_EX) === false) {
                throw new RuntimeException('Gagal menyimpan file config.php. Periksa izin tulis folder.');
            }

            $success = true;
            $locked = true;
        } catch (Throwable $e) {
            $error = 'Instalasi gagal: ' . $e->getMessage();
        }
    }
}
?>
<!doctype html>
<html lang="id">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <link rel="icon" type="image/svg+xml" href="./favicon.svg" />
  <title>Instalasi FleetPrint — PHP &amp; MySQL</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #f5f7f9;
      color: #0f1f2e;
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
    }
    .shell {
      width: 100%;
      max-width: 920px;
      background: #ffffff;
      border-radius: 20px;
      border: 1px solid #e1e7ee;
      overflow: hidden;
      display: grid;
      grid-template-columns: 320px 1fr;
      box-shadow: 0 20px 50px -20px rgba(24, 78, 119, 0.22);
    }
    @media (max-width: 760px) { .shell { grid-template-columns: 1fr; } }
    .aside {
      background: linear-gradient(155deg, #184e77 0%, #1a759f 55%, #52b69a 100%);
      color: #ffffff;
      padding: 32px 26px;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
    }
    .brand { font-size: 22px; font-weight: 800; letter-spacing: -0.02em; }
    .brand-sub { font-size: 12px; opacity: 0.85; margin-top: 4px; }
    .check-list { margin: 28px 0; padding: 0; list-style: none; }
    .check-list li {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      font-size: 12.5px;
      padding: 8px 0;
      border-bottom: 1px solid rgba(255,255,255,0.16);
    }
    .badge {
      padding: 2px 8px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 600;
      white-space: nowrap;
    }
    .badge-ok { background: rgba(217, 237, 146, 0.26); color: #eef8be; }
    .badge-err { background: rgba(220, 38, 38, 0.45); color: #fee2e2; }
    .main { padding: 34px 36px; }
    h1 { margin: 0 0 6px; font-size: 20px; color: #0f1f2e; }
    .lead { margin: 0 0 22px; font-size: 13px; color: #52677b; line-height: 1.5; }
    .grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
    @media (max-width: 560px) { .grid-2 { grid-template-columns: 1fr; } }
    label { display: block; font-size: 12px; font-weight: 600; color: #334e68; margin-bottom: 5px; }
    input {
      width: 100%;
      padding: 10px 12px;
      border: 1px solid #cbd5e1;
      border-radius: 10px;
      font-size: 13px;
      background: #f8fafc;
      color: #0f1f2e;
    }
    input:focus { outline: none; border-color: #168aad; background: #fff; }
    .field { margin-bottom: 13px; }
    .divider { border: 0; border-top: 1px solid #e1e7ee; margin: 18px 0; }
    .btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 100%;
      padding: 12px 18px;
      border-radius: 12px;
      border: 0;
      font-size: 13.5px;
      font-weight: 700;
      color: #fff;
      background: #184e77;
      cursor: pointer;
      text-decoration: none;
      transition: background 0.15s ease;
    }
    .btn:hover { background: #1e6091; }
    .alert {
      padding: 12px 14px;
      border-radius: 12px;
      font-size: 12.5px;
      line-height: 1.5;
      margin-bottom: 18px;
    }
    .alert-err { background: #fef2f2; color: #991b1b; border: 1px solid #fecaca; }
    .alert-ok { background: #f0fdf4; color: #166534; border: 1px solid #bbf7d0; }
    .note { font-size: 11.5px; color: #64748b; margin-top: 12px; line-height: 1.5; }
  </style>
</head>
<body>
  <div class="shell">
    <aside class="aside">
      <div>
        <div class="brand">FleetPrint</div>
        <div class="brand-sub">Wizard Instalasi PHP &amp; MySQL (XAMPP)</div>
        <ul class="check-list">
          <?php foreach ($checks as $c): ?>
            <li>
              <span><?= h($c['label']) ?></span>
              <span class="badge <?= $c['ok'] ? 'badge-ok' : 'badge-err' ?>">
                <?= h($c['detail']) ?>
              </span>
            </li>
          <?php endforeach; ?>
        </ul>
      </div>
      <div style="font-size: 11.5px; opacity: 0.8; line-height: 1.5;">
        Tidak memerlukan Node.js. Berjalan langsung di dalam folder <code>htdocs</code> menggunakan Apache, PHP, dan MySQL XAMPP.
      </div>
    </aside>

    <main class="main">
      <?php if ($success): ?>
        <h1>Instalasi Berhasil</h1>
        <p class="lead">Database MySQL dan konfigurasi <code>config.php</code> telah dibuat dan dikunci otomatis.</p>
        <div class="alert alert-ok">
          Seluruh tabel <strong><?= h($form['db_name']) ?></strong> siap digunakan beserta 4 unit printer standar (A–D) dan pengaturan tarif awal.
        </div>
        <a class="btn" href="./">Buka Aplikasi FleetPrint</a>
        <p class="note">
          Demi keamanan tambahan di jaringan kantor, Anda dapat menghapus file <code>install.php</code> setelah selesai.
        </p>
      <?php elseif ($locked): ?>
        <h1>FleetPrint Sudah Terpasang</h1>
        <p class="lead">Aplikasi ini sudah terkonfigurasi dan wizard instalasi dikunci demi keamanan database Anda.</p>
        <div class="alert alert-ok">
          Konfigurasi aktif tersimpan di <code>config.php</code>. Untuk memasang ulang, hapus file <code>config.php</code> secara manual dari folder server.
        </div>
        <a class="btn" href="./">Buka Aplikasi FleetPrint</a>
      <?php else: ?>
        <h1>Pengaturan Database &amp; Server</h1>
        <p class="lead">Pastikan layanan <strong>Apache</strong> dan <strong>MySQL</strong> di XAMPP Control Panel sudah aktif (hijau), lalu isi detail koneksi di bawah ini.</p>

        <?php if ($error !== ''): ?>
          <div class="alert alert-err"><?= h($error) ?></div>
        <?php endif; ?>

        <form method="post" autocomplete="off">
          <div class="grid-2">
            <div class="field">
              <label for="db_host">Host MySQL</label>
              <input id="db_host" name="db_host" value="<?= h($form['db_host']) ?>" required />
            </div>
            <div class="field">
              <label for="db_port">Port MySQL</label>
              <input id="db_port" name="db_port" value="<?= h($form['db_port']) ?>" required />
            </div>
          </div>

          <div class="grid-2">
            <div class="field">
              <label for="db_user">Username MySQL</label>
              <input id="db_user" name="db_user" value="<?= h($form['db_user']) ?>" required />
            </div>
            <div class="field">
              <label for="db_pass">Password MySQL</label>
              <input id="db_pass" name="db_pass" type="password" value="<?= h($form['db_pass']) ?>" placeholder="Kosongkan untuk bawaan XAMPP" />
            </div>
          </div>

          <div class="field">
            <label for="db_name">Nama Database</label>
            <input id="db_name" name="db_name" value="<?= h($form['db_name']) ?>" required />
          </div>

          <hr class="divider" />

          <div class="field">
            <label for="admin_nama">Nama Administrator Awal (Opsional)</label>
            <input id="admin_nama" name="admin_nama" value="<?= h($form['admin_nama']) ?>" />
          </div>
          <div class="grid-2">
            <div class="field">
              <label for="admin_user">Username Admin</label>
              <input id="admin_user" name="admin_user" value="<?= h($form['admin_user']) ?>" />
            </div>
            <div class="field">
              <label for="admin_pass">Kata Sandi Admin (min. 6 karakter)</label>
              <input id="admin_pass" name="admin_pass" type="password" placeholder="Kosongkan jika buat nanti" />
            </div>
          </div>

          <button class="btn" type="submit">Uji Koneksi &amp; Pasang Database</button>
          <p class="note">
            Jika sebelumnya database <code>printmon_db</code> sudah berisi data, tabel dan data lama Anda <strong>tidak akan dihapus</strong>.
          </p>
        </form>
      <?php endif; ?>
    </main>
  </div>
</body>
</html>
