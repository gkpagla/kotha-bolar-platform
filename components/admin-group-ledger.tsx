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

export default function AdminGroupLedger({ group, refresh }: { group: 'a' | 'b'; refresh: number }) {
  const [page, setPage] = useState(0);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setEntries(null);
    setError(false);
    void supabase.from('cash_ledger')
      .select('id,user_id,kind,paisa,created_at,profiles!inner(role)')
      .eq('profiles.role', group)
      .order('id', { ascending: false })
      .range(page * pageSize, (page + 1) * pageSize)
      .then(({ data, error }) => {
        if (!active) return;
        setError(Boolean(error));
        setEntries(data);
      });
    return () => { active = false; };
  }, [group, page, refresh, retry]);

  return <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
    <p className="text-sm text-slate-600">ওয়ালেটে রেকর্ড হওয়া লেনদেন · বাংলাদেশ সময়</p>
    {error ? <p role="alert" className="my-4 text-rose-800">লেনদেন লোড করা যায়নি। <button type="button" className="underline" onClick={() => setRetry((value) => value + 1)}>আবার চেষ্টা করুন</button></p>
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
