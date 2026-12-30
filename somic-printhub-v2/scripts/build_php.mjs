import fs from 'fs';
import path from 'path';
import { execSync } from 'child_process';

const root = process.cwd();
const distDir = path.join(root, 'dist');
const phpBackendDir = path.join(root, 'php_backend');
const outDir = path.join(root, 'fleetprint-php');

console.log('[1/3] Membangun tampilan produksi (Vite, base: ./)...');
execSync('npm run build', { stdio: 'inherit', cwd: root });

console.log('[2/3] Menyiapkan folder distribusi fleetprint-php/ ...');
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

// Copy built frontend assets from dist/
fs.cpSync(distDir, outDir, { recursive: true, force: true });

// Copy pure-PHP backend, .htaccess, config.example.php, install.php
fs.cpSync(phpBackendDir, outDir, { recursive: true, force: true });

// Copy SQL schema & guide
for (const file of ['database.sql', 'PANDUAN_XAMPP.md', 'backup_fleetprint.bat']) {
  const src = path.join(root, file);
  if (fs.existsSync(src)) {
    fs.copyFileSync(src, path.join(outDir, file));
  }
}

console.log('[3/3] Selesai! Salin seluruh isi folder "fleetprint-php" ke C:\\xampp\\htdocs\\fleetprint\\');
console.log('      Lalu buka http://localhost/fleetprint/install.php (tanpa perlu Node.js).');
