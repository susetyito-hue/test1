import React, { useCallback, useEffect, useState } from 'react';
import {
  Printer,
  LayoutDashboard,
  Users,
  FileSpreadsheet,
  Upload,
  Settings,
  Sun,
  Moon,
  LogOut,
  Menu,
  X,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
} from 'lucide-react';
import { apiRequest, setAuthToken, setOnUnauthorized } from './lib/api';
import { initialsFromName, namaBulan } from './lib/format';
import { LoginView } from './components/LoginView';
import { DashboardPage } from './components/DashboardPage';
import { UsersPage } from './components/UsersPage';
import { IndividualPage } from './components/IndividualPage';
import { BillingPage } from './components/BillingPage';
import { ImportPage } from './components/ImportPage';
import { SettingsPage } from './components/SettingsPage';
import { Skeleton, ToastContainer } from './components/Ui';
import { MagneticButton } from './components/MotionControls';
import type { AuthUser, MetaResponse, PageId, ToastItem } from './types';

interface NavGroup {
  group: string;
  items: Array<{
    id: PageId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    adminOnly?: boolean;
  }>;
}

const NAV_GROUPS: NavGroup[] = [
  {
    group: 'Pemantauan',
    items: [
      { id: 'dashboard', label: 'Dasbor', icon: LayoutDashboard },
      { id: 'users', label: 'Data Pengguna', icon: Users },
    ],
  },
  {
    group: 'Pelaporan',
    items: [{ id: 'billing', label: 'Rekap Tagihan dan Meter', icon: FileSpreadsheet }],
  },
  {
    group: 'Administrasi',
    items: [
      { id: 'import', label: 'Impor Data', icon: Upload, adminOnly: true },
      { id: 'settings', label: 'Pengaturan', icon: Settings, adminOnly: true },
    ],
  },
];

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('printmon_theme') === 'dark';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('printmon_theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  const [booting, setBooting] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [dbLabel, setDbLabel] = useState('');
  const [user, setUser] = useState<AuthUser | null>(null);

  const [page, setPage] = useState<PageId>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [meta, setMeta] = useState<MetaResponse | null>(null);
  const [selectedTahun, setSelectedTahun] = useState<number | null>(null);
  const [selectedBulan, setSelectedBulan] = useState<number | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const toast = useCallback((message: string, type: ToastItem['type'] = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, message, type }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3600);
  }, []);

  const loadAuthStatus = useCallback(async () => {
    try {
      const status = await apiRequest<{ needsSetup: boolean; dbLabel: string }>('/api/auth/status');
      setNeedsSetup(status.needsSetup);
      setDbLabel(status.dbLabel);
    } catch {
      setDbLabel('Koneksi server terputus');
    } finally {
      setBooting(false);
    }
  }, []);

  useEffect(() => {
    setOnUnauthorized(() => {
      setUser(null);
      setMeta(null);
      toast('Sesi Anda telah berakhir. Silakan masuk kembali.', 'info');
    });
    loadAuthStatus();
  }, [loadAuthStatus, toast]);

  const loadMeta = useCallback(async () => {
    if (!user) return;
    try {
      const res = await apiRequest<MetaResponse>('/api/meta');
      setMeta(res);
      setDbLabel(res.dbLabel);

      const lp = res.logPeriods;
      if (lp.length > 0) {
        const stillExists = lp.some((p) => p.tahun === selectedTahun && p.bulan === selectedBulan);
        if (!stillExists) {
          const latest = lp[lp.length - 1];
          setSelectedTahun(latest.tahun);
          setSelectedBulan(latest.bulan);
        }
      } else {
        setSelectedTahun(null);
        setSelectedBulan(null);
      }
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal memuat informasi sistem.', 'error');
    }
  }, [user, selectedTahun, selectedBulan, toast]);

  useEffect(() => {
    if (user) loadMeta();
  }, [user, refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps

  function triggerRefresh() {
    setRefreshKey((k) => k + 1);
  }

  async function handleSeedDemo() {
    try {
      const res = await apiRequest<{ message: string }>('/api/dev/seed-demo', { method: 'POST' });
      toast(res.message, 'success');
      triggerRefresh();
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal memuat data simulasi.', 'error');
    }
  }

  function handleLogout() {
    setAuthToken(null);
    setUser(null);
    setMeta(null);
    setPage('dashboard');
    loadAuthStatus();
  }

  function handleOpenIndividual(userId: string) {
    setSelectedUserId(userId);
    setPage('individual');
    setSidebarOpen(false);
  }

  function selectPeriod(tahun: number, bulan: number) {
    setSelectedTahun(tahun);
    setSelectedBulan(bulan);
  }

  if (booting) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#f8fafc] dark:bg-[#0b0d11]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-9 h-9 rounded-lg bg-brand-mark text-white flex items-center justify-center">
            <Printer className="w-4 h-4" />
          </div>
          <span className="text-xs font-medium text-slate-500 dark:text-slate-400">
            Menyiapkan ruang kerja...
          </span>
        </div>
      </div>
    );
  }

  if (!user) {
    return (
      <>
        <LoginView
          needsSetup={needsSetup}
          dbLabel={dbLabel}
          darkMode={darkMode}
          onToggleTheme={() => setDarkMode((d) => !d)}
          onAuthenticated={(loggedUser) => {
            setNeedsSetup(false);
            setUser(loggedUser);
            setRefreshKey((k) => k + 1);
          }}
        />
        <ToastContainer
          toasts={toasts}
          onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))}
        />
      </>
    );
  }

  const isAdmin = user.role === 'admin';
  const allNavItems = NAV_GROUPS.flatMap((g) => g.items);
  const currentLabel =
    page === 'individual'
      ? 'Detail Pemakaian Pengguna'
      : allNavItems.find((n) => n.id === page)?.label || 'Dasbor';
  const currentGroup =
    page === 'individual'
      ? 'Pemantauan'
      : NAV_GROUPS.find((g) => g.items.some((i) => i.id === page))?.group || 'Pemantauan';

  const logPeriods = meta?.logPeriods || [];
  const currentPeriodIdx = logPeriods.findIndex(
    (p) => p.tahun === selectedTahun && p.bulan === selectedBulan
  );
  const canPrev = currentPeriodIdx > 0;
  const canNext = currentPeriodIdx >= 0 && currentPeriodIdx < logPeriods.length - 1;
  const showPeriodStepper =
    (page === 'dashboard' || page === 'users' || page === 'individual') && logPeriods.length > 0;

  return (
    <div className="min-h-screen flex bg-[#f8fafc] dark:bg-[#0b0d11] print:bg-white text-slate-900 dark:text-slate-100">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-30 bg-slate-950/45 backdrop-blur-[1px] lg:hidden"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      {/* Minimalist Architectural Sidebar */}
      <aside
        className={`sidebar-light fixed lg:sticky top-0 left-0 z-40 h-screen w-[236px] shrink-0 bg-white dark:bg-[#12141a] border-r border-slate-200 dark:border-slate-800 flex flex-col transition-transform duration-200 print:hidden ${
          sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        }`}
      >
        <div className="h-14 px-5 flex items-center justify-between border-b border-slate-200/80 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setPage('dashboard')}
            className="flex items-center gap-2.5 cursor-pointer"
          >
            <div className="w-7 h-7 rounded-md bg-brand-mark text-white flex items-center justify-center shrink-0">
              <Printer className="w-3.5 h-3.5" />
            </div>
            <span className="text-[15px] font-bold tracking-tight text-slate-900 dark:text-white">
              Somic PrintHub
            </span>
          </button>
          <button
            type="button"
            onClick={() => setSidebarOpen(false)}
            aria-label="Tutup navigasi"
            className="lg:hidden p-1.5 rounded-md text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <nav className="flex-1 px-3 py-5 space-y-6 overflow-y-auto">
          {NAV_GROUPS.map((grp) => {
            const visible = grp.items.filter((i) => !i.adminOnly || isAdmin);
            if (visible.length === 0) return null;
            return (
              <div key={grp.group}>
                <div className="px-3 mb-2 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400 dark:text-slate-500">
                  {grp.group}
                </div>
                <div className="space-y-0.5">
                  {visible.map((item) => {
                    const Icon = item.icon;
                    const active =
                      page === item.id || (page === 'individual' && item.id === 'users');
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setPage(item.id);
                          setSidebarOpen(false);
                        }}
                        className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-[13px] transition-colors cursor-pointer whitespace-nowrap ${
                          active
                            ? 'bg-slate-100 dark:bg-slate-800/90 text-slate-900 dark:text-white font-semibold'
                            : 'text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-100 font-medium'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={`w-4 h-4 shrink-0 ${
                              active ? 'text-[#0077b6] dark:text-[#48cae4]' : 'opacity-75'
                            }`}
                          />
                          <span className="truncate" aria-current={page === item.id ? 'page' : undefined}>{item.label}</span>
                        </span>
                        {item.id === 'billing' && meta && meta.anomalyCount > 0 && (
                          <span className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 font-data">
                            {meta.anomalyCount}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </nav>

        {/* Quiet Account Footer */}
        <div className="p-3.5 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
          <div className="flex items-center gap-2.5 px-1.5">
            <div className="w-7 h-7 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-[11px] font-bold flex items-center justify-center shrink-0">
              {initialsFromName(user.nama)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                {user.nama}
              </div>
              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                {user.role === 'admin' ? 'Administrator' : 'Akses Baca'}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-1">
            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="inline-flex items-center justify-center gap-1.5 px-2 py-1.5 text-[11px] font-medium rounded-md text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100 transition-colors cursor-pointer"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
              <span>{darkMode ? 'Terang' : 'Gelap'}</span>
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center justify-center gap-1.5 px-2 py-1.5 text-[11px] font-medium rounded-md text-slate-600 dark:text-slate-400 hover:bg-rose-50 hover:text-rose-600 dark:hover:bg-rose-950/40 dark:hover:text-rose-400 transition-colors cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Keluar</span>
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        <div className="spectrum print:hidden" />
        <header className="sticky top-0 z-20 h-14 bg-white/90 dark:bg-[#12141a]/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 sm:px-8 flex items-center justify-between gap-4 print:hidden">
          <div className="flex items-center gap-2.5 min-w-0 text-[13px]">
            <button
              type="button"
              onClick={() => setSidebarOpen(true)}
              aria-label="Buka navigasi"
              className="lg:hidden p-1.5 -ml-1.5 rounded-md text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="hidden sm:inline text-slate-400 dark:text-slate-500 whitespace-nowrap">
              {currentGroup}
            </span>
            <span className="hidden sm:inline text-slate-300 dark:text-slate-700">/</span>
            <h1 className="font-semibold text-slate-900 dark:text-slate-50 truncate whitespace-nowrap">
              {currentLabel}
            </h1>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {showPeriodStepper && selectedTahun && selectedBulan && (
              <div className="hidden sm:inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-0.5">
                <button
                  type="button"
                  disabled={!canPrev}
                  aria-label="Periode sebelumnya"
                  onClick={() => {
                    const p = logPeriods[currentPeriodIdx - 1];
                    if (p) selectPeriod(p.tahun, p.bulan);
                  }}
                  className="p-1 rounded text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white disabled:opacity-30 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <select
                  value={`${selectedTahun}-${selectedBulan}`}
                  onChange={(e) => {
                    const [y, m] = e.target.value.split('-').map(Number);
                    selectPeriod(y, m);
                  }}
                  className="px-2 py-0.5 text-xs font-medium bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none cursor-pointer"
                >
                  {logPeriods.map((p) => (
                    <option
                      key={`${p.tahun}-${p.bulan}`}
                      value={`${p.tahun}-${p.bulan}`}
                      className="bg-white dark:bg-[#12141a]"
                    >
                      {namaBulan(p.bulan)} {p.tahun}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!canNext}
                  aria-label="Periode berikutnya"
                  onClick={() => {
                    const p = logPeriods[currentPeriodIdx + 1];
                    if (p) selectPeriod(p.tahun, p.bulan);
                  }}
                  className="p-1 rounded text-slate-500 dark:text-slate-400 hover:bg-white dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white disabled:opacity-30 cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={triggerRefresh}
              title="Muat ulang"
              aria-label="Muat ulang"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#12141a] text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
            </button>

            {isAdmin && page !== 'import' && (
              <MagneticButton
                type="button"
                onClick={() => setPage('import')}
                strength={0.16}
                maxOffset={4}
                className="hidden sm:inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#0077b6] hover:bg-[#023e8a] dark:bg-[#0096c7] dark:hover:bg-[#0077b6] text-white cursor-pointer whitespace-nowrap"
              >
                <Upload className="w-3.5 h-3.5" />
                Impor
              </MagneticButton>
            )}
          </div>
        </header>

        {/* Mobile Period Bar */}
        {showPeriodStepper && selectedTahun && selectedBulan && (
          <div className="sm:hidden px-4 py-2 bg-white dark:bg-[#12141a] border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 print:hidden">
            <button
              type="button"
              disabled={!canPrev}
              aria-label="Periode sebelumnya"
              onClick={() => {
                const p = logPeriods[currentPeriodIdx - 1];
                if (p) selectPeriod(p.tahun, p.bulan);
              }}
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-800 disabled:opacity-30 cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <select
              value={`${selectedTahun}-${selectedBulan}`}
              onChange={(e) => {
                const [y, m] = e.target.value.split('-').map(Number);
                selectPeriod(y, m);
              }}
              className="text-xs font-medium bg-transparent text-slate-900 dark:text-slate-100"
            >
              {logPeriods.map((p) => (
                <option key={`${p.tahun}-${p.bulan}`} value={`${p.tahun}-${p.bulan}`}>
                  {namaBulan(p.bulan)} {p.tahun}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!canNext}
              aria-label="Periode berikutnya"
              onClick={() => {
                const p = logPeriods[currentPeriodIdx + 1];
                if (p) selectPeriod(p.tahun, p.bulan);
              }}
              className="p-1.5 rounded-md border border-slate-200 dark:border-slate-800 disabled:opacity-30 cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        )}

        <main className="flex-1 px-4 py-6 sm:px-8 sm:py-8 max-w-[1440px] w-full mx-auto">
          {!meta ? (
            <div className="space-y-6">
              <Skeleton className="h-8 w-56" />
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <Skeleton className="h-28 w-full rounded-lg" />
                <Skeleton className="h-28 w-full rounded-lg" />
                <Skeleton className="h-28 w-full rounded-lg" />
                <Skeleton className="h-28 w-full rounded-lg" />
              </div>
              <Skeleton className="h-80 w-full rounded-lg" />
            </div>
          ) : (
            <div key={page} className="animate-page">
              {page === 'dashboard' && (
                <DashboardPage
                  meta={meta}
                  tahun={selectedTahun}
                  bulan={selectedBulan}
                  darkMode={darkMode}
                  isAdmin={isAdmin}
                  refreshKey={refreshKey}
                  onSelectPeriod={selectPeriod}
                  onSelectUser={handleOpenIndividual}
                  onGoImport={() => setPage('import')}
                  onGoBilling={() => setPage('billing')}
                  onSeedDemo={handleSeedDemo}
                  toast={toast}
                />
              )}
              {page === 'users' && (
                <UsersPage
                  meta={meta}
                  tahun={selectedTahun}
                  bulan={selectedBulan}
                  darkMode={darkMode}
                  isAdmin={isAdmin}
                  refreshKey={refreshKey}
                  onOpenIndividual={handleOpenIndividual}
                  onDataChanged={triggerRefresh}
                  toast={toast}
                />
              )}
              {page === 'individual' && (
                <IndividualPage
                  meta={meta}
                  tahun={selectedTahun}
                  bulan={selectedBulan}
                  selectedUserId={selectedUserId}
                  darkMode={darkMode}
                  refreshKey={refreshKey}
                  onSelectUser={setSelectedUserId}
                  onBack={() => setPage('users')}
                  toast={toast}
                />
              )}
              {page === 'billing' && (
                <BillingPage
                  meta={meta}
                  darkMode={darkMode}
                  isAdmin={isAdmin}
                  refreshKey={refreshKey}
                  onGoImport={() => setPage('import')}
                  onDataChanged={triggerRefresh}
                  toast={toast}
                />
              )}
              {page === 'import' && isAdmin && (
                <ImportPage
                  meta={meta}
                  refreshKey={refreshKey}
                  onDataChanged={triggerRefresh}
                  toast={toast}
                />
              )}
              {page === 'settings' && isAdmin && (
                <SettingsPage
                  meta={meta}
                  currentUser={user}
                  refreshKey={refreshKey}
                  onDataChanged={triggerRefresh}
                  onSeedDemo={handleSeedDemo}
                  toast={toast}
                />
              )}
            </div>
          )}
        </main>
      </div>

      <ToastContainer
        toasts={toasts}
        onDismiss={(id) => setToasts((p) => p.filter((t) => t.id !== id))}
      />
    </div>
  );
}
