import { AreaChart, Area, XAxis, Tooltip, ResponsiveContainer } from 'recharts';
import { MagneticButton, NumberTicker } from './MotionControls';
import type { DashboardResponse } from '../types';

const BLUES = ['#03045e', '#023e8a', '#0077b6', '#0096c7', '#00b4d8', '#48cae4', '#90e0ef', '#ade8f4'];
const num = (n: number) => n.toLocaleString('id-ID');
const card =
  'rounded-[20px] border border-[#e3f0f7] dark:border-slate-800 bg-white dark:bg-[#12141a] p-6';
const btn = 'h-11 px-5 rounded-full text-[13px] font-semibold cursor-pointer disabled:opacity-50';

export function Overview({
  data, period, delta, exporting, onExport, onSelectUser,
}: {
  data: DashboardResponse;
  period: string;
  delta: string;
  exporting: boolean;
  onExport: () => void;
  onSelectUser: (id: DashboardResponse['topUsers'][number]['user_id']) => void;
}) {
  const { biaya } = data;
  const bwPct = biaya.TOTAL.klik ? (biaya.BW.klik / biaya.TOTAL.klik) * 100 : 0;
  const depts = [...(data.perDepartment || [])].sort((a, b) => b.total - a.total).slice(0, 10);
  const max = depts[0]?.total || 1;

  return (
    <div className="space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold tracking-tight">Monitoring Pemakaian Cetak dan Fotokopi</h2>
          <p className="text-[13px] text-slate-500">Periode {period}</p>
        </div>
        <div className="flex gap-2.5 print:hidden">
          <MagneticButton type="button" onClick={() => window.print()} className={`${btn} border border-[#cfe6f2] bg-white dark:bg-transparent`}>
            Cetak Laporan
          </MagneticButton>
          <MagneticButton type="button" onClick={onExport} disabled={exporting} className={`${btn} bg-[#0077b6] text-white`}>
            {exporting ? 'Menyiapkan...' : 'Ekspor Laporan'}
          </MagneticButton>
        </div>
      </header>

      <div className="grid gap-5 lg:grid-cols-[1fr_300px]">
        <section className="rounded-[20px] bg-[#03045e] p-6 text-white flex flex-col justify-between gap-4 min-w-0">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="text-[13px] text-[#ade8f4]">Total pemakaian periode ini</div>
              <div className="text-6xl font-extrabold tracking-tight">
                <NumberTicker value={biaya.TOTAL.klik} />
              </div>
            </div>
            <span className="rounded-full bg-[#caf0f8] px-3.5 py-1.5 text-[13px] font-bold text-[#03045e]">{delta}</span>
          </div>
          <div className="h-36">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={data.monthlyTrend || []} margin={{ top: 6, left: 16, right: 16, bottom: 0 }}>
                <XAxis dataKey="label" tick={{ fill: '#ade8f4', fontSize: 12 }} axisLine={false} tickLine={false} />
                <Tooltip formatter={(v) => [num(Number(v)), 'Total']} contentStyle={{ color: '#03045e', borderRadius: 12 }} />
                <Area type="monotone" dataKey="total" stroke="#48cae4" strokeWidth={3} fill="#00b4d8" fillOpacity={0.22} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </section>

        <div className="flex flex-col gap-5">
          <section className={`${card} flex items-center gap-5`}>
            <div className="size-26 shrink-0 rounded-full grid place-items-center" style={{ background: `conic-gradient(#0077b6 0 ${bwPct}%, #90e0ef 0)` }}>
              <div className="size-18 rounded-full grid place-items-center bg-white dark:bg-[#12141a] text-lg font-extrabold">
                {Math.round(bwPct)}%
              </div>
            </div>
            <dl className="space-y-3 text-[13px]">
              <div><dt className="text-slate-500">Hitam-putih</dt><dd className="font-bold">{num(biaya.BW.klik)}</dd></div>
              <div><dt className="text-slate-500">Warna</dt><dd className="font-bold">{num(biaya.COLOR.klik)}</dd></div>
            </dl>
          </section>
          <section className="flex-1 rounded-[20px] bg-[#caf0f8] px-6 py-4 text-[#03045e]">
            <div className="text-[13px]">Estimasi biaya kelebihan kuota</div>
            <div className="text-3xl font-extrabold">
              <NumberTicker value={biaya.TOTAL.biaya_non_free} format="currency" />
            </div>
            <div className="text-xs">Belum termasuk sewa dan PPN</div>
          </section>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-[1fr_300px] items-start">
        <section className={card}>
          <h3 className="text-[15px] font-bold mb-4">Pemakaian per departemen</h3>
          <div className="space-y-3">
            {depts.map((d, i) => (
              <div key={d.department} className="flex items-center gap-3.5 text-[13px]">
                <span className="w-28 truncate">{d.department}</span>
                <div className="h-2.5 flex-1 rounded-full bg-[#eef8fc] dark:bg-slate-800">
                  <div className="h-full rounded-full" style={{ width: `${(d.total / max) * 100}%`, background: BLUES[Math.min(i, BLUES.length - 1)] }} />
                </div>
                <b className="w-14 text-right">{num(d.total)}</b>
              </div>
            ))}
          </div>
        </section>
        <section className={card}>
          <h3 className="text-[15px] font-bold mb-3">Pengguna teratas</h3>
          {data.topUsers.slice(0, 5).map((u, i) => (
            <button key={u.user_id} type="button" onClick={() => onSelectUser(u.user_id)} className="flex w-full items-center gap-3 py-1.5 text-left text-[13px] cursor-pointer">
              <span className="size-9.5 shrink-0 rounded-xl grid place-items-center font-extrabold" style={{ background: BLUES[[0, 1, 2, 6, 7][i]], color: i < 3 ? '#fff' : '#03045e' }}>
                {u.nama.charAt(0)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-bold">{u.nama}</span>
                <span className="block truncate text-xs text-slate-500">{u.department}</span>
              </span>
              <b>{num(u.total)}</b>
            </button>
          ))}
        </section>
      </div>
    </div>
  );
}
