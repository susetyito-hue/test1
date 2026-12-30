@echo off
title FleetPrint - Cadangan Database MySQL
chcp 65001 >nul

REM Sesuaikan lokasi folder backup dan kredensial MySQL bila berbeda
set "BACKUP_DIR=%~dp0backups"
set "MYSQLDUMP=C:\xampp\mysql\bin\mysqldump.exe"
set "DB_NAME=printmon_db"
set "DB_USER=root"
set "DB_PASS="

if not exist "%BACKUP_DIR%" mkdir "%BACKUP_DIR%"

for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyy-MM-dd_HHmm"') do set "STAMP=%%i"
set "OUT_FILE=%BACKUP_DIR%\backup_fleetprint_%STAMP%.sql"

if not exist "%MYSQLDUMP%" (
  echo [GAGAL] mysqldump.exe tidak ditemukan di %MYSQLDUMP%.
  echo Ubah variabel MYSQLDUMP jika lokasi instalasi XAMPP berbeda.
  pause
  exit /b 1
)

echo Membuat cadangan database %DB_NAME% ...
if "%DB_PASS%"=="" (
  "%MYSQLDUMP%" -u %DB_USER% --routines --triggers --single-transaction %DB_NAME% > "%OUT_FILE%"
) else (
  "%MYSQLDUMP%" -u %DB_USER% -p%DB_PASS% --routines --triggers --single-transaction %DB_NAME% > "%OUT_FILE%"
)

if errorlevel 1 (
  echo [GAGAL] Cadangan gagal dibuat. Pastikan layanan MySQL XAMPP sedang berjalan.
  pause
  exit /b 1
)

echo [BERHASIL] Cadangan tersimpan di:
echo %OUT_FILE%
timeout /t 4 >nul
