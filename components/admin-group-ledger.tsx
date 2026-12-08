'use client';

import { useEffect, useState } from 'react';
import { taka } from '@/lib/money';
import { supabase } from '@/lib/supabase';

const pageSize = 25;
const labels: Record<string, string> = {
  deposit: 'জমা', charge: 'কল চার্জ', earning: 'কল আয়', adjustment: 'সমন্বয়',
  withdrawal: 'উত্তোলন', refund: 'ফেরত', bonus: 'বোনাস',
};
const time = new Intl.DateTimeFormat('bn-BD', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka',
});
type Entry = { id: number; user_id: string; kind: string; paisa: number; created_at: string };
const dhakaDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Dhaka', year: 'numeric', month: '2-digit', day: '2-digit' });
const periods = [['all', 'সব'], ['today', 'আজ'], ['month', 'চলতি মাস'], ['custom', 'তারিখ বাছুন']] as const;
type Period = typeof periods[number][0];

export default function AdminGroupLedger({ group, refresh }: { group: 'a' | 'b'; refresh: number }) {
  const [page, setPage] = useState(0);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [period, setPeriod] = useState<Period>('all');
  const today = dhakaDate.format(new Date());
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const start = period === 'all' ? null : period === 'today' ? today : period === 'month' ? `${today.slice(0, 7)}-01` : from;
  const end = period === 'all' ? null : period === 'custom' ? to : today;
  const invalid = period === 'custom' && (!from || !to || from > to || to > today);

  useEffect(() => {
    let active = true;
    setEntries(null);
    setError(false);
    if (invalid) return;
    void supabase.rpc('admin_group_ledger', { p_group: group, p_from: start, p_to: end, p_page: page })
      .then(({ data, error }) => {
        if (!active) return;
        setError(Boolean(error));
        setEntries(data);
      });
    return () => { active = false; };
  }, [group, page, period, refresh, retry, start, end, invalid]);

  return <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
    <p className="text-sm text-slate-600">ওয়ালেটে রেকর্ড হওয়া লেনদেন · বাংলাদেশ সময়</p>
    <div role="group" aria-label="লেনদেনের সময়" className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
      {periods.map(([value, label]) => <button key={value} type="button" aria-pressed={period === value}
        onClick={() => { if (period !== value) { setEntries(null); setError(false); setPeriod(value); setPage(0); } }}
        className="rounded-lg border px-3 py-2 text-sm font-semibold aria-pressed:bg-indigo-950 aria-pressed:text-white">{label}</button>)}
    </div>
    {period === 'custom' && <div className="mt-3 grid gap-2 sm:grid-cols-2">
      <label className="text-sm">শুরুর তারিখ<input type="date" value={from} max={today} onChange={(e) => { setFrom(e.target.value); setEntries(null); setPage(0); }} className="block w-full rounded-lg border px-2 py-2" /></label>
      <label className="text-sm">শেষের তারিখ<input type="date" value={to} min={from || undefined} max={today} onChange={(e) => { setTo(e.target.value); setEntries(null); setPage(0); }} className="block w-full rounded-lg border px-2 py-2" /></label>
    </div>}
    {invalid ? <p role="alert" className="my-4 text-rose-800">সঠিক শুরুর ও শেষের তারিখ দিন।</p>
      : error ? <p role="alert" className="my-4 text-rose-800">লেনদেন লোড করা যায়নি। <button type="button" className="underline" onClick={() => setRetry((value) => value + 1)}>আবার চেষ্টা করুন</button></p>
      : entries === null ? <p role="status" className="my-4">লোড হচ্ছে…</p>
      : entries.length === 0 ? <p className="my-4">এই পাতায় কোনো লেনদেন নেই।</p>
      : <ul className="mt-3 divide-y divide-slate-200">
        {entries.slice(0, pageSize).map((entry) => <li key={entry.id} className="flex items-start justify-between gap-3 py-3">
          <div className="min-w-0"><p className="font-semibold">{labels[entry.kind] ?? entry.kind}</p>
            <p className="text-sm text-slate-600">{time.format(new Date(entry.created_at))}</p>
            <p className="break-all text-xs text-slate-500">ইউজার আইডি {entry.user_id}</p>
          </div>
          <strong className={`shrink-0 ${entry.paisa < 0 ? 'text-rose-800' : 'text-emerald-800'}`}>{entry.paisa > 0 ? '+' : ''}{taka(entry.paisa)}</strong>
        </li>)}
      </ul>}
    <div className="mt-4 flex items-center justify-between gap-2 text-sm">
      <button type="button" disabled={page === 0} onClick={() => setPage(page - 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">আগের</button>
      <span>পৃষ্ঠা {new Intl.NumberFormat('bn-BD').format(page + 1)}</span>
      <button type="button" disabled={!entries || entries.length <= pageSize} onClick={() => setPage(page + 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">পরের</button>
    </div>
  </section>;
}
