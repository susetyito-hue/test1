<?php
/**
 * Salin file ini menjadi config.php (atau gunakan install.php untuk membuat otomatis).
 * Jangan pernah membagikan file config.php ke publik.
 */
return [
    'installed' => false,
    'db_host' => '127.0.0.1',
    'db_port' => 3306, // Ubah ke 3307 jika MySQL XAMPP Anda memakai port 3307
    'db_name' => 'printmon_db',
    'db_user' => 'root',
    'db_pass' => '',
    'app_secret' => '', // Isi string acak minimal 32 karakter (otomatis dibuat oleh install.php)
    'admin_password' => '', // Opsional: kosongkan agar menggunakan akun dari database
    'max_upload_mb' => 15,
];
