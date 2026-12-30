import React, { useState } from 'react';
import { Printer, Moon, Sun, ArrowRight, Eye, EyeOff } from 'lucide-react';
import { apiRequest, setAuthToken } from '../lib/api';
import { MagneticButton } from './MotionControls';
import type { AuthUser } from '../types';

interface LoginViewProps {
  needsSetup: boolean;
  dbLabel: string;
  darkMode: boolean;
  onToggleTheme: () => void;
  onAuthenticated: (user: AuthUser) => void;
}

export function LoginView({
  needsSetup,
  dbLabel,
  darkMode,
  onToggleTheme,
  onAuthenticated,
}: LoginViewProps) {
  const [nama, setNama] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');

    if (needsSetup) {
      if (nama.trim().length < 2) {
        setError('Masukkan nama lengkap minimal 2 karakter.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Konfirmasi kata sandi tidak sesuai.');
        return;
      }
    }

    setLoading(true);
    try {
      const endpoint = needsSetup ? '/api/auth/setup' : '/api/auth/login';
      const payload = needsSetup
        ? { nama: nama.trim(), username: username.trim(), password }
        : { username: username.trim(), password };
      const res = await apiRequest<{ token: string; user: AuthUser }>(endpoint, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setAuthToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal memproses permintaan.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-[#f8fafc] dark:bg-[#0b0d11]">
      {/* Architectural Brand Column */}
      <div className="hidden lg:flex lg:col-span-5 xl:col-span-6 relative overflow-hidden bg-[#0f1f2e] text-white flex-col justify-between p-12 xl:p-16">
        <div
          className="absolute inset-0 opacity-[0.07] pointer-events-none"
          style={{
            backgroundImage:
              'linear-gradient(to right, #ffffff 1px, transparent 1px), linear-gradient(to bottom, #ffffff 1px, transparent 1px)',
            backgroundSize: '48px 48px',
          }}
        />

        <div className="relative flex items-center gap-3">
          <div className="w-8 h-8 rounded-md bg-brand-mark flex items-center justify-center">
            <Printer className="w-4 h-4 text-white" />
          </div>
          <span className="text-base font-bold tracking-tight">Somic PrintHub</span>
        </div>

        <div className="relative max-w-md space-y-6">
          <h2 className="text-3xl xl:text-4xl font-semibold tracking-tight leading-[1.15]">
            Monitoring dan rekapitulasi pemakaian printer Somic.
          </h2>
          <p className="text-sm text-slate-300 leading-relaxed">
            Data pemakaian setiap departemen, pembacaan meter, dan laporan biaya cetak tersaji dalam satu aplikasi.
          </p>

          <div className="pt-6 border-t border-white/10 grid grid-cols-3 gap-6 text-xs">
            <div>
              <div className="font-semibold text-white">Pemantauan Kuota</div>
              <div className="mt-1 text-slate-400 leading-relaxed">
                Kuota cetak hitam-putih dan warna.
              </div>
            </div>
            <div>
              <div className="font-semibold text-white">Rekonsiliasi</div>
              <div className="mt-1 text-slate-400 leading-relaxed">
                Pemeriksaan selisih pembacaan meter.
              </div>
            </div>
            <div>
              <div className="font-semibold text-white">Pelaporan</div>
              <div className="mt-1 text-slate-400 leading-relaxed">
                Ekspor laporan ke format Excel.
              </div>
            </div>
          </div>
        </div>

        <div className="relative text-xs text-slate-400">
          {dbLabel ? `Basis data: ${dbLabel}` : 'Sistem internal operasional'}
        </div>
      </div>

      {/* Form Column */}
      <div className="lg:col-span-7 xl:col-span-6 flex flex-col justify-between p-6 sm:p-10">
        <div className="flex items-center justify-between">
          <div className="flex lg:hidden items-center gap-2.5">
            <div className="w-7 h-7 rounded-md bg-brand-mark text-white flex items-center justify-center">
              <Printer className="w-3.5 h-3.5" />
            </div>
            <span className="text-[15px] font-bold tracking-tight text-slate-900 dark:text-white">
              Somic PrintHub
            </span>
          </div>
          <div className="hidden lg:block" />
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label="Ubah tema"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white transition-colors cursor-pointer"
          >
            {darkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
        </div>

        <div className="w-full max-w-[380px] mx-auto my-10">
          <div className="space-y-2 mb-8">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
              {needsSetup ? 'Buat akun administrator' : 'Masuk ke Somic PrintHub'}
            </h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 leading-relaxed">
              {needsSetup
                ? 'Konfigurasi awal terdeteksi. Daftarkan akun administrator pertama untuk mulai mengelola sistem.'
                : 'Masukkan nama pengguna dan kata sandi untuk mengakses laporan dan pengelolaan armada.'}
            </p>
          </div>

          <form onSubmit={handleSubmit} className="space-y-4">
            {needsSetup && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Nama lengkap
                </label>
                <input
                  type="text"
                  required
                  value={nama}
                  onChange={(e) => setNama(e.target.value)}
                  placeholder="Contoh: Budi Santoso"
                  autoComplete="name"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#0096c7] focus:outline-none transition-colors"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Nama pengguna
              </label>
              <input
                type="text"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="admin"
                autoComplete="username"
                className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#0096c7] focus:outline-none transition-colors"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                Kata sandi
              </label>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={needsSetup ? 'Minimal 6 karakter' : 'Masukkan kata sandi'}
                  autoComplete={needsSetup ? 'new-password' : 'current-password'}
                  className="w-full pl-3.5 pr-10 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#0096c7] focus:outline-none transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPass((s) => !s)}
                  aria-label={showPass ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {needsSetup && (
              <div>
                <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1.5">
                  Konfirmasi kata sandi
                </label>
                <input
                  type={showPass ? 'text' : 'password'}
                  required
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  placeholder="Ulangi kata sandi"
                  autoComplete="new-password"
                  className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:border-[#0096c7] focus:outline-none transition-colors"
                />
              </div>
            )}

            {error && (
              <div className="px-3.5 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900/60 text-xs font-medium text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            <MagneticButton
              type="submit"
              disabled={loading}
              strength={0.14}
              maxOffset={4}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#0077b6] text-white text-sm font-medium transition-colors cursor-pointer disabled:opacity-60"
            >
              <span>
                {loading
                  ? 'Memproses...'
                  : needsSetup
                  ? 'Simpan & Masuk'
                  : 'Masuk'}
              </span>
              {!loading && <ArrowRight className="w-4 h-4" />}
            </MagneticButton>
          </form>
        </div>

        <div className="text-center lg:text-left text-xs text-slate-400 dark:text-slate-500">
          Somic PrintHub · Monitoring Pemakaian Printer
        </div>
      </div>
    </div>
  );
}
