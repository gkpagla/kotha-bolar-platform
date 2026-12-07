'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';

type Summary = { paid_calls: number; collected: number; listener: number; platform: number };
type Payout = {
  id: string; nickname: string; coins: number; method: string; account_number: string;
  due_date: string; reserved: boolean; mature: boolean; reference: string | null; matching_count: number;
};
type Status = 'pending' | 'paid' | 'rejected';

const number = new Intl.NumberFormat('bn-BD');
const date = new Intl.DateTimeFormat('bn-BD', { dateStyle: 'medium', timeZone: 'Asia/Dhaka' });
const methods: Record<string,string> = { bkash: 'বিকাশ', nagad: 'নগদ', rocket: 'রকেট' };

function Review({ payout, onDone }: { payout: Payout; onDone: () => void }) {
  const [mode, setMode] = useState<'paid' | 'rejected' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !mode) return;
    setBusy(true);
    setError('');
    const fields = new FormData(event.currentTarget);
    const { error } = await supabase.rpc('admin_review_payout', {
      p_id: payout.id, p_status: mode, p_reference: fields.get('reference'),
    });
    setBusy(false);
    if (error) setError('উত্তোলনের অবস্থা পরিবর্তন হয়নি। ট্রানজেকশন আইডি ও তারিখ যাচাই করুন।');
    else onDone();
  }

  if (!payout.reserved) return <p className="mt-2 text-sm text-amber-900">এই পুরোনো রিকোয়েস্টের ওয়ালেট ডেবিট মিলিয়ে দেখা প্রয়োজন।</p>;
  return mode ? (
    <form onSubmit={save} className="mt-3 grid gap-2">
      {mode === 'paid' ? <>
        <label className="grid gap-1 text-sm">পাঠানো টাকার ট্রানজেকশন আইডি
          <input name="reference" pattern="[A-Za-z0-9]{4,40}" required className="rounded-lg border px-3 py-2" />
        </label>
        <label className="flex gap-2 text-sm"><input type="checkbox" required /> এই অ্যাকাউন্টে টাকা পাঠিয়েছি।</label>
      </> : <p className="text-sm">রিকোয়েস্ট বাতিল করে কয়েন ওয়ালেটে ফেরত দেবেন?</p>}
      <div className="flex gap-2">
        <button disabled={busy} className="rounded-lg bg-teal-800 px-3 py-2 text-sm font-bold text-white disabled:opacity-40">{mode === 'paid' ? 'পরিশোধ রেকর্ড করুন' : 'বাতিল ও কয়েন ফেরত'}</button>
        <button type="button" disabled={busy} onClick={() => { setMode(null); setError(''); }} className="rounded-lg border px-3 py-2 text-sm">ফিরুন</button>
      </div>
      {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    </form>
  ) : (
    <div className="mt-3 flex flex-wrap gap-2">
      {payout.mature && <button type="button" onClick={() => setMode('paid')} className="rounded-lg bg-teal-800 px-3 py-2 text-sm font-semibold text-white">পরিশোধ রেকর্ড করুন</button>}
      <button type="button" onClick={() => setMode('rejected')} className="rounded-lg border px-3 py-2 text-sm">রিকোয়েস্ট বাতিল</button>
    </div>
  );
}

export default function AdminWithdrawals({ refresh }: { refresh: number }) {
  const [status, setStatus] = useState<Status>('pending');
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [rows, setRows] = useState<Payout[] | null>(null);
  const [summaryError, setSummaryError] = useState(false);
  const [queueError, setQueueError] = useState(false);

  useEffect(() => {
    let active = true;
    setRows(null);
    setQueueError(false);
    void supabase.rpc('admin_payout_queue', { p_status: status, p_offset: offset }).then(({ data, error }) => {
      if (active) { setRows(Array.isArray(data) ? data as Payout[] : []); setQueueError(Boolean(error)); }
    });
    return () => { active = false; };
  }, [status, offset, refresh, revision]);

  useEffect(() => {
    let active = true;
    void supabase.rpc('admin_earnings_summary').then(({ data, error }) => {
      if (active) { setSummary(data as Summary | null); setSummaryError(Boolean(error)); }
    });
    return () => { active = false; };
  }, [refresh]);

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <h2 className="text-lg font-bold">চলতি মাসের কল আয়</h2>
        {summaryError && <p role="alert" className="mt-2 text-sm text-rose-800">কলের হিসাব লোড হয়নি।</p>}
        <dl className="mt-3 grid grid-cols-2 gap-2 md:grid-cols-4">
          {(['paid_calls','collected','listener','platform'] as const).map((key) => (
            <div key={key} className="rounded-xl bg-indigo-50 p-3">
              <dt className="text-xs text-slate-700">{{paid_calls:'পেইড কল',collected:'মোট কাটা কয়েন',listener:'শ্রোতার আয়',platform:'প্ল্যাটফর্মের আয়'}[key]}</dt>
              <dd className="mt-1 text-lg font-bold">{summary ? number.format(summary[key]) : '—'}</dd>
            </div>
          ))}
        </dl>
      </section>
      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
        <h2 className="text-lg font-bold">ম্যানুয়াল পরিশোধ</h2>
        <p className="mt-1 text-sm text-slate-600">পরিশোধের দিন মাসের ১০, ২০ ও ৩০ তারিখ। ফেব্রুয়ারিতে শেষ দিন।</p>
        <div className="my-4 flex flex-wrap gap-2">
          {(['pending','paid','rejected'] as const).map((item) => (
            <button type="button" key={item} aria-pressed={item === status} onClick={() => { setStatus(item); setOffset(0); }}
              className={`rounded-lg border px-3 py-2 text-sm ${item === status ? 'border-indigo-700 bg-indigo-50 font-bold' : ''}`}>
              {{pending:'অপেক্ষমাণ',paid:'পরিশোধিত',rejected:'বাতিল'}[item]}
            </button>
          ))}
        </div>
        {queueError ? <p role="alert" className="text-sm text-rose-800">উত্তোলনের তালিকা লোড হয়নি।</p>
          : !rows ? <p role="status" className="text-sm text-slate-600">তালিকা লোড হচ্ছে…</p>
          : rows.length === 0 ? <p className="text-sm text-slate-600">কোনো রিকোয়েস্ট নেই।</p>
          : <ul className="grid gap-2">
            {rows.map((row) => (
              <li key={row.id} className="rounded-xl border border-slate-200 p-3.5">
                <p className="font-bold">{row.nickname} · {number.format(row.coins)} কয়েন</p>
                <p className="mt-1 break-all text-sm text-slate-700">{methods[row.method] ?? row.method} · {row.account_number}</p>
                <p className="mt-1 text-sm text-slate-600">পরিশোধের দিন {date.format(new Date(row.due_date + 'T00:00:00Z'))}{row.reference && ' · TrxID ' + row.reference}</p>
                {status === 'pending' && <Review payout={row} onDone={() => { setOffset(0); setRevision(revision + 1); }} />}
              </li>
            ))}
          </ul>}
        {(offset > 0 || (rows?.[0]?.matching_count ?? 0) > 25) && (
          <div className="mt-3 flex justify-between gap-2">
            <button className="rounded-lg border px-3 py-2 text-sm disabled:opacity-30" disabled={!rows || offset === 0} onClick={() => setOffset(offset - 25)}>আগের</button>
            <button className="rounded-lg border px-3 py-2 text-sm disabled:opacity-30" disabled={!rows || offset + 25 >= (rows[0]?.matching_count ?? 0)} onClick={() => setOffset(offset + 25)}>পরের</button>
          </div>
        )}
      </section>
    </div>
  );
}
