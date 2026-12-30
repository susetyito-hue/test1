# Panduan Deploy FleetPrint (PHP + MySQL) di XAMPP `htdocs`

Sekarang **FleetPrint** sudah memiliki paket **100% PHP + MySQL murni** di dalam folder **`fleetprint-php/`**.  
Artinya di PC server / kantor Anda **TIDAK PERLU Node.js sama sekali** — cukup **XAMPP (Apache + MySQL)**.

---

## 1. Persiapan di PC Server
Cukup pasang **XAMPP** (PHP 8.0 ke atas + MySQL).
1. Pastikan ekstensi `zip` aktif di PHP (umumnya sudah aktif di XAMPP; jika belum, buka **XAMPP → Apache → Config → PHP (`php.ini`)**, hapus tanda `;` di depan `;extension=zip`, lalu simpan).
2. Pastikan **`mod_rewrite`** aktif (bawaan XAMPP sudah aktif).
3. Klik **Start** pada **Apache** dan **MySQL** di XAMPP Control Panel hingga hijau.

---

## 2. Salin ke `htdocs`
1. Buka folder **`fleetprint-php/`** dari hasil proyek ini.
2. Salin **seluruh isinya** ke:
   ```
   C:\xampp\htdocs\fleetprint\
   ```
   *(Pastikan di dalamnya ada file `index.html`, `install.php`, `.htaccess`, `database.sql`, folder `assets/`, dan folder `api/`.)*

> **Tips jika ingin membangun ulang paket PHP setelah ada update tampilan:**  
> Di komputer pengembang jalankan `npm run build:php`, lalu salin ulang isi folder `fleetprint-php/` (kecuali `config.php` yang sudah aktif).

---

## 3. Jalankan Wizard Instalasi (`install.php`)
1. Buka browser lalu kunjungi:
   ```
   http://localhost/fleetprint/install.php
   ```
2. Periksa panel kiri — pastikan semua status prasyarat berwarna hijau.
3. Isi detail koneksi MySQL (bawaan XAMPP: Host `127.0.0.1`, Port `3306` — ubah ke `3307` jika MySQL Anda memakai port `3307`, User `root`, Password kosong, Nama Database `printmon_db`).
4. (Opsional) Isi akun **Administrator Awal** sekalian, atau kosongkan untuk dibuat dari halaman login.
5. Klik **`Uji Koneksi & Pasang Database`**.
   - Database & seluruh 9 tabel dibuat otomatis (data lama **tidak** akan terhapus jika database sudah ada).
   - File **`config.php`** dibuat otomatis beserta kunci keamanan acak, dan wizard langsung **terkunci**.
6. Klik **`Buka Aplikasi FleetPrint`** (atau kunjungi `http://localhost/fleetprint/`).

*(Untuk keamanan tambahan, Anda boleh menghapus file `install.php` setelah selesai.)*

---

## 4. Akses dari PC Lain / HP di Jaringan Kantor (LAN / Wi-Fi)
1. Di PC server, buka **CMD** lalu ketik `ipconfig` untuk melihat **IPv4 Address** (misalnya `192.168.1.50`).
2. Pastikan **Windows Defender Firewall** mengizinkan port Apache (biasanya **TCP `80`**, atau port custom Anda misalnya `8080`).
3. Dari komputer lain atau HP yang satu jaringan Wi-Fi/LAN, langsung buka:
   ```
   http://192.168.1.50/fleetprint
   ```
   *(Ganti `192.168.1.50` dengan IPv4 Anda; jika Apache pakai port lain misal `8080`, buka `http://192.168.1.50:8080/fleetprint`.)*

---

## 5. Supaya Berjalan Otomatis Saat PC Menyala
Karena sudah berjalan murni di Apache + MySQL XAMPP (tanpa Node.js):
1. Buka **XAMPP Control Panel**.
2. Klik **Config** → centang **Apache** dan **MySQL** pada bagian **Autostart of modules** → klik **Save** (atau centang kolom **Svc** di sebelah kiri untuk menjadikannya Windows Service).
3. Atur **IP Statis** pada PC server agar alamat `http://192.168.1.50/fleetprint` tidak berubah setelah restart.

---

## 6. Fitur & Keamanan Paket PHP Ini
- **Tanpa Composer & Tanpa Node.js**: Import file Excel (`.xlsx`, `.xlsm`, `.csv`) maupun ekspor multi-sheet `.xlsx` langsung diproses oleh PHP murni (`ZipArchive` + `SimpleXML`).
- **Keamanan Berlapis**: Kueri database memakai `PDO` *prepared statements*, kata sandi di-hash dengan `bcrypt`, token sesi memakai `HMAC-SHA256`, file `config.php` & folder `api/lib/` terlindungi `.htaccess`, dan ekspor Excel menetralkan injeksi rumus.
- **Backup & Restore**: Unduh backup `.sql` / `.json` langsung dari menu **Pengaturan → Sistem & Cadangan** atau jadwalkan `backup_fleetprint.bat` lewat Windows Task Scheduler.

---

## 7. Mengatasi Kendala Umum
| Kendala | Penyebab & Solusi |
| :--- | :--- |
| **Error 404 saat buka `/api/...`** | Pastikan file `.htaccess` ikut tersalin ke `htdocs\fleetprint\` dan `htdocs\fleetprint\api\` (di Windows aktifkan *Hidden items* di File Explorer). |
| **Ekstensi `ZipArchive` belum aktif** | Buka `php.ini` di XAMPP, hapus tanda `;` di depan `extension=zip`, lalu restart Apache. |
| **Tidak bisa login / token tidak terbaca** | Pastikan `mod_rewrite` aktif dan `api/.htaccess` berisi aturan `HTTP_AUTHORIZATION`. |
| **Koneksi MySQL ditolak** | Pastikan MySQL di XAMPP menyala hijau dan port (`3306` / `3307`) pada `config.php` sesuai dengan XAMPP Control Panel. |
| **Pindah dari Node.js ke PHP** | Data transaksi Anda di MySQL `printmon_db` tetap 100% kompatibel; akun login lama yang memakai hash Node.js (`scrypt`) cukup dibuat ulang sekali atau reset lewat phpMyAdmin. |
