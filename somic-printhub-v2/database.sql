-- ============================================================================
-- FleetPrint — Skema Database MySQL (Siap Import ke phpMyAdmin / XAMPP)
-- Engine: InnoDB | Charset: utf8mb4_unicode_ci
-- ============================================================================

CREATE DATABASE IF NOT EXISTS `printmon_db`
  CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE `printmon_db`;

-- 1. Akun Login Aplikasi (Admin & Viewer)
CREATE TABLE IF NOT EXISTS `app_users` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `username` VARCHAR(60) NOT NULL,
  `nama` VARCHAR(120) NOT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `role` ENUM('admin', 'viewer') NOT NULL DEFAULT 'viewer',
  `aktif` TINYINT(1) NOT NULL DEFAULT 1,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_app_users_username` (`username`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 2. Master Departemen
CREATE TABLE IF NOT EXISTS `departments` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `nama` VARCHAR(120) NOT NULL,
  `keterangan` VARCHAR(255) NULL DEFAULT '',
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_departments_nama` (`nama`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 3. Master Karyawan Pengguna Printer
CREATE TABLE IF NOT EXISTS `employees` (
  `user_id` VARCHAR(64) NOT NULL,
  `nama` VARCHAR(160) NOT NULL,
  `department_id` INT UNSIGNED NULL,
  `aktif` TINYINT(1) NOT NULL DEFAULT 1,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`user_id`),
  KEY `idx_employees_dept` (`department_id`),
  CONSTRAINT `fk_employees_department`
    FOREIGN KEY (`department_id`) REFERENCES `departments` (`id`)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 4. Master Mesin Printer (bawaan A-D, dapat ditambah/ubah di web)
CREATE TABLE IF NOT EXISTS `printers` (
  `kode` VARCHAR(16) NOT NULL,
  `model` VARCHAR(160) NOT NULL,
  `equipment` VARCHAR(100) NULL DEFAULT '',
  `serial` VARCHAR(100) NULL DEFAULT '',
  `lokasi` VARCHAR(160) NULL DEFAULT '',
  `urutan` INT NOT NULL DEFAULT 0,
  `aktif` TINYINT(1) NOT NULL DEFAULT 1,
  PRIMARY KEY (`kode`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 5. Riwayat Import Excel
CREATE TABLE IF NOT EXISTS `import_history` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `jenis` ENUM('log', 'department', 'billing') NOT NULL,
  `nama_file` VARCHAR(255) NOT NULL,
  `tahun` SMALLINT UNSIGNED NULL,
  `bulan` TINYINT UNSIGNED NULL,
  `jumlah_baru` INT NOT NULL DEFAULT 0,
  `jumlah_update` INT NOT NULL DEFAULT 0,
  `jumlah_lewat` INT NOT NULL DEFAULT 0,
  `catatan` TEXT NULL,
  `oleh_user` VARCHAR(60) NOT NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_import_created` (`created_at`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 6. Log Pemakaian Printer per User & Bulan (Anti-dobel: UNIQUE tahun, bulan, printer_kode, user_id)
CREATE TABLE IF NOT EXISTS `usage_logs` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tahun` SMALLINT UNSIGNED NOT NULL,
  `bulan` TINYINT UNSIGNED NOT NULL,
  `printer_kode` VARCHAR(16) NOT NULL,
  `user_id` VARCHAR(64) NOT NULL,
  `bw_copy` INT NOT NULL DEFAULT 0,
  `color_copy` INT NOT NULL DEFAULT 0,
  `bw_print` INT NOT NULL DEFAULT 0,
  `color_print` INT NOT NULL DEFAULT 0,
  `sumber_import_id` INT UNSIGNED NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_usage_period_printer_user` (`tahun`, `bulan`, `printer_kode`, `user_id`),
  KEY `idx_usage_period` (`tahun`, `bulan`),
  KEY `idx_usage_user` (`user_id`),
  CONSTRAINT `fk_usage_printer`
    FOREIGN KEY (`printer_kode`) REFERENCES `printers` (`kode`)
    ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `fk_usage_employee`
    FOREIGN KEY (`user_id`) REFERENCES `employees` (`user_id`)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_usage_import`
    FOREIGN KEY (`sumber_import_id`) REFERENCES `import_history` (`id`)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 7. Header Billing Meter Bulanan (Multi-tahun)
CREATE TABLE IF NOT EXISTS `billing_months` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tahun` SMALLINT UNSIGNED NOT NULL,
  `bulan` TINYINT UNSIGNED NOT NULL,
  `nama_sheet` VARCHAR(100) NULL DEFAULT '',
  `rental` DOUBLE NOT NULL DEFAULT 11000000,
  `include_bw` DOUBLE NOT NULL DEFAULT 20000,
  `tarif_bw` DOUBLE NOT NULL DEFAULT 100,
  `include_color` DOUBLE NOT NULL DEFAULT 1700,
  `tarif_color` DOUBLE NOT NULL DEFAULT 1400,
  `ppn_persen` DOUBLE NOT NULL DEFAULT 11,
  `excel_gran_total` DOUBLE NULL,
  `catatan` VARCHAR(255) NULL DEFAULT '',
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_billing_period` (`tahun`, `bulan`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 8. Pembacaan Meter per Mesin per Bulan (Anti-dobel: UNIQUE billing_month_id, printer_kode)
CREATE TABLE IF NOT EXISTS `billing_readings` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `billing_month_id` INT UNSIGNED NOT NULL,
  `printer_kode` VARCHAR(16) NOT NULL,
  `bw_copy_lalu` DOUBLE NULL,
  `bw_copy_kini` DOUBLE NULL,
  `print_lalu` DOUBLE NULL,
  `print_kini` DOUBLE NULL,
  `a4_lalu` DOUBLE NULL,
  `a4_kini` DOUBLE NULL,
  `a3_lalu` DOUBLE NULL,
  `a3_kini` DOUBLE NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uk_billing_reading_month_printer` (`billing_month_id`, `printer_kode`),
  CONSTRAINT `fk_reading_month`
    FOREIGN KEY (`billing_month_id`) REFERENCES `billing_months` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `fk_reading_printer`
    FOREIGN KEY (`printer_kode`) REFERENCES `printers` (`kode`)
    ON DELETE RESTRICT ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 9. Pengaturan Bawaan Biaya
CREATE TABLE IF NOT EXISTS `settings` (
  `kunci` VARCHAR(64) NOT NULL,
  `nilai` VARCHAR(255) NOT NULL,
  `updated_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`kunci`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Data awal Printer A-D & Pengaturan Bawaan (sesuai Billing_Meter & konfigurasi Python)
INSERT IGNORE INTO `printers` (`kode`, `model`, `equipment`, `serial`, `lokasi`, `urutan`, `aktif`) VALUES
  ('A', 'SOMIC - Printer A', '868529', '596168', 'Office Lt.2', 1, 1),
  ('B', 'SOMIC - Printer B', '868530', '596169', 'Office Lt.2', 2, 1),
  ('C', 'SOMIC - Printer C', '868531', '596170', 'QC Room Lt.1', 3, 1),
  ('D', 'SOMIC - Printer D', '868532', '596171', 'Kaizen Lt.1', 4, 1);

INSERT IGNORE INTO `settings` (`kunci`, `nilai`) VALUES
  ('tarif_bw', '100'),
  ('tarif_color', '1400'),
  ('kuota_bw', '20000'),
  ('kuota_color', '1700'),
  ('rental', '11000000'),
  ('ppn', '11');
