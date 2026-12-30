@echo off
title FleetPrint - Server Operasional
chcp 65001 >nul
cd /d "%~dp0"

echo ========================================================
echo   FleetPrint - Sistem Manajemen ^& Tagihan Printer
echo ========================================================
echo.

if not exist ".env" (
  echo [PERINGATAN] File .env belum ditemukan.
  echo Menyalin .env.example menjadi .env ...
  copy ".env.example" ".env" >nul
  echo Silakan periksa pengaturan DB_DRIVER, DB_USER, DB_PASSWORD, dan DB_NAME di file .env.
  echo.
)

if not exist "node_modules" (
  echo [1/3] Menginstal dependensi aplikasi...
  call npm install
  if errorlevel 1 (
    echo Mencoba ulang dengan --legacy-peer-deps ...
    call npm install --legacy-peer-deps
    if errorlevel 1 (
      echo [GAGAL] npm install gagal. Pastikan Node.js LTS sudah terpasang dan internet aktif.
      pause
      exit /b 1
    )
  )
)

if not exist "dist\index.html" (
  echo [2/3] Membangun tampilan produksi...
  call npm run build
  if errorlevel 1 (
    echo [GAGAL] Proses build gagal.
    pause
    exit /b 1
  )
)

echo [3/3] Menjalankan server FleetPrint...
echo Pastikan Apache dan MySQL di XAMPP Control Panel sudah aktif (hijau).
echo Tutup jendela ini untuk menghentikan server.
echo.
set NODE_ENV=production
call npx tsx server.ts
pause
