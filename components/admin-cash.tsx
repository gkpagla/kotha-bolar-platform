'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { parseTaka, taka } from '@/lib/money';
import { supabase } from '@/lib/supabase';

export type CashRequest = {
  id: string; paisa: number; status: string; method: string | null; ref: string | null;
  account?: string | null; due_on: string | null; nickname?: string; total?: number;
};

const methods: Record<string, string> = { bkash: 'বিকাশ', nagad: 'নগদ', rocket: 'রকেট' };
const states: Record<string, string> = { pending: 'অপেক্ষমাণ', approved: 'অনুমোদিত', paid: 'পরিশোধিত', rejected: 'বাতিল' };
const labels: Record<string, string> = { deposit: 'টাকা জমা', charge: 'কল চার্জ', earning: 'শ্রোতার আয়', platform: 'প্ল্যাটফর্মের অংশ', adjustment: 'অ্যাডমিন জমা', withdrawal: 'সংরক্ষিত উত্তোলন', refund: 'ফেরত', bonus: 'মাসিক বোনাস', paid: 'পরিশোধিত' };
const number = new Intl.NumberFormat('bn-BD');
const date = new Intl.DateTimeFormat('bn-BD', { dateStyle: 'medium', timeZone: 'Asia/Dhaka' });

export function CashReview({ request, withdrawal = false, onUpdated }: { request: CashRequest; withdrawal?: boolean; onUpdated: () => void }) {
  const [mode, setMode] = useState<'approve' | 'reject'>();
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState('');
  const due = !withdrawal || Boolean(request.due_on && request.due_on <= new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Dhaka' }).format(new Date()));

  const status = withdrawal && request.status === 'approved' ? 'অনুমোদিত · টাকা পাঠানো হয়নি'
    : withdrawal && request.status === 'paid' ? 'সম্পন্ন · টাকা পাঠানো হয়েছে'
    : !withdrawal && (request.status === 'approved' || request.status === 'paid') ? 'সম্পন্ন'
    : states[request.status] ?? request.status;
  const tone = request.status === 'rejected' ? 'bg-rose-50 text-rose-800'
    : request.status === 'pending' || (withdrawal && request.status === 'approved') ? 'bg-amber-50 text-amber-900' : 'bg-teal-50 text-teal-900';

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mode || saving) return;
    const fields = new FormData(event.currentTarget);
    setSaving(true);
    setMessage('');
    const { error } = await supabase.rpc('admin_review_cash', {
      p_id: request.id, p_action: mode === 'reject' ? 'rejected' : withdrawal ? 'paid' : 'approved',
      p_method: fields.get('method'), p_ref: fields.get('reference'),
    });
    setSaving(false);
    if (error) setMessage('লেনদেন নিশ্চিত হয়নি। পরিমাণ, তারিখ ও রেফারেন্স যাচাই করুন।');
    else { setMode(undefined); onUpdated(); }
  }

  return <div className="rounded-xl border border-slate-200 p-3.5">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xl font-bold">{taka(request.paisa)}</p>
      <p className={`rounded-full px-3 py-1 text-xs font-semibold ${tone}`}>{status}</p>
    </div>
    {request.nickname && <p className="mt-1 break-words font-semibold">{request.nickname}</p>}
    {(request.method || request.account) && <p className="mt-1 break-all text-sm text-slate-700">{[methods[request.method ?? ''] ?? request.method, request.account].filter(Boolean).join(' · ')}</p>}
    {request.due_on && <p className="mt-1 text-sm text-slate-600">পরিশোধের দিন {date.format(new Date(request.due_on + 'T00:00:00Z'))}</p>}
    {request.ref && <p className="break-all text-sm text-slate-700">TrxID {request.ref}</p>}
    {request.status === 'pending' && <p className="mt-2 text-sm font-semibold">{!withdrawal ? 'করণীয়: পেমেন্ট যাচাই করে অনুমোদন বা বাতিল করুন।' : due ? 'করণীয়: টাকা পাঠিয়ে পরিশোধ রেকর্ড করুন, অথবা বাতিল করুন।' : 'পরিশোধ রেকর্ড করার দিন এখনও নির্ধারিত বা উপস্থিত নয়।'}</p>}
    {request.status === 'pending' && (mode ? <form onSubmit={save} className="mt-3 grid gap-2">
      {mode === 'approve' ? <>
        {!withdrawal && <label className="grid gap-1 text-sm">পেমেন্ট মাধ্যম
          <select name="method" className="min-h-11 rounded border p-2">{Object.entries(methods).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select>
        </label>}
        <label className="grid gap-1 text-sm">পেমেন্ট TrxID<input name="reference" pattern="[A-Za-z0-9]{4,40}" required className="min-h-11 rounded border p-2" /></label>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" required className="size-5 shrink-0" />{withdrawal ? 'নির্ধারিত অ্যাকাউন্টে টাকা পাঠিয়েছি।' : 'পেমেন্ট অ্যাপে সঠিক পরিমাণ জমা হয়েছে।'}</label>
      </> : <p className="text-sm">{withdrawal ? 'রিকোয়েস্ট বাতিল করে টাকা ওয়ালেটে ফেরত দেবেন?' : 'জমার রিকোয়েস্ট বাতিল করবেন?'}</p>}
      <div className="flex flex-wrap gap-2">
        <button disabled={saving} className="min-h-11 flex-1 rounded bg-teal-800 px-3 py-2 text-sm font-semibold text-white">নিশ্চিত করুন</button>
        <button type="button" disabled={saving} className="min-h-11 flex-1 rounded border px-3 py-2 text-sm" onClick={() => setMode(undefined)}>ফিরুন</button>
      </div>
    </form> : <div className="mt-3 flex flex-wrap gap-2">
      {due && <button type="button" className="min-h-11 flex-1 rounded bg-teal-800 px-3 py-2 text-sm text-white" onClick={() => setMode('approve')}>{withdrawal ? 'পরিশোধ রেকর্ড করুন' : 'টাকা জমা অনুমোদন'}</button>}
      <button type="button" className="min-h-11 flex-1 rounded border px-3 py-2 text-sm" onClick={() => setMode('reject')}>বাতিল</button>
    </div>)}
    {message && <p role="alert" className="mt-2 text-sm text-rose-800">{message}</p>}
  </div>;
}

export function CashQueue({ kind, refresh, userId }: { kind: 'deposit' | 'withdrawal'; refresh: number; userId?: string }) {
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [rows, setRows] = useState<CashRequest[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [filter, setFilter] = useState('all');
  const filters = [['all', 'সব'], ['pending', 'অপেক্ষমাণ'], ...(kind === 'withdrawal' ? [['unpaid', 'অনুমোদিত, টাকা বাকি']] : []), ['done', 'সম্পন্ন'], ['rejected', 'বাতিল']];
  const matches = (status: string) => filter === 'all' || filter === (status === 'approved'
    ? (kind === 'withdrawal' ? 'unpaid' : 'done') : status === 'paid' ? 'done' : status);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const result = userId
        ? await supabase.from('cash_requests').select('id,paisa,status,method,ref,due_on').eq('user_id', userId).eq('kind',kind).order('created_at',{ascending:false}).range(offset,offset+24)
        : await supabase.rpc('admin_cash_requests',{ p_kind: kind, p_offset: offset });
      if (active) {
        setFailed(Boolean(result.error));
        setRows(Array.isArray(result.data) ? result.data as CashRequest[] : []);
      }
    };
    const refreshList = () => void load();
    const channel = supabase.channel(`admin-cash-${kind}-${userId ?? 'all'}`).on('postgres_changes', {
      event: '*', schema: 'public', table: 'cash_requests', ...(userId ? {filter:'user_id=eq.'+userId} : {}),
    }, refreshList).subscribe((state) => { if (state === 'SUBSCRIBED') refreshList(); });
    refreshList();
    return () => { active=false; void supabase.removeChannel(channel); };
  }, [kind, offset, refresh, revision, userId]);

  return <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4">
    <h3 className="font-bold">{kind === 'deposit' ? 'Group A · টাকা জমার রিকোয়েস্ট' : 'Group B · ম্যানুয়াল উত্তোলন'}</h3>
    {kind === 'withdrawal' && !userId && <p className="text-sm text-slate-600">পরিশোধের দিন মাসের ১০, ২০ ও ৩০। ফেব্রুয়ারিতে মাসের শেষ দিন।</p>}
    <div role="group" aria-label="স্ট্যাটাস ফিল্টার" className="flex flex-wrap gap-2">
      {filters.map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}
        className={`min-h-11 rounded-full border px-3 text-sm ${filter === value ? 'border-teal-800 bg-teal-800 text-white' : 'border-slate-200'}`}>{label}</button>)}
    </div>
    <p className="text-xs text-slate-600">ফিল্টার শুধু এই পাতায় লোড হওয়া রিকোয়েস্টে কাজ করে।</p>
    {failed ? <p role="alert" className="text-sm text-rose-800">রিকোয়েস্ট লোড হয়নি। <button type="button" className="min-h-11 px-2 underline" onClick={() => setRevision((n) => n+1)}>আবার চেষ্টা করুন</button></p> : !rows ? <p className="text-sm">লোড হচ্ছে…</p>
      : !rows.length ? <p className="text-sm text-slate-600">কোনো রিকোয়েস্ট নেই।</p> : <>
        {!rows.some((row) => matches(row.status)) && <p className="text-sm text-slate-600">এই পাতায় এই স্ট্যাটাসের কোনো রিকোয়েস্ট নেই।</p>}
        {/* Hidden, not removed, so an open review form survives a filter change. */}
        {rows.map((row) => <div key={row.id} hidden={!matches(row.status)}>
          <CashReview request={row} withdrawal={kind==='withdrawal'} onUpdated={() => setRevision((n) => n+1)} />
        </div>)}
      </>}
    {(offset > 0 || (userId ? rows?.length === 25 : (rows?.[0]?.total ?? 0) > offset+25)) && <div className="flex justify-between gap-2">
      <button type="button" disabled={offset===0} onClick={() => setOffset(offset-25)} className="min-h-11 flex-1 rounded border px-3 py-1.5 text-sm disabled:opacity-40">আগের</button>
      <button type="button" disabled={userId ? rows?.length !== 25 : (rows?.[0]?.total ?? 0) <= offset+25} onClick={() => setOffset(offset+25)} className="min-h-11 flex-1 rounded border px-3 py-1.5 text-sm disabled:opacity-40">পরের</button>
    </div>}
  </section>;
}

type Rate = { media: string; customer_paisa: number; listener_paisa: number };
type Tier = { min_minutes: number; paisa: number };
type Bonus = { user_id: string; nickname: string; paid_seconds: number; bonus_paisa: number; awarded: boolean };

export default function AdminCash({ refresh }: { refresh: number }) {
  return <div className="space-y-4">
    <CashQueue kind="deposit" refresh={refresh} />
    <CashQueue kind="withdrawal" refresh={refresh} />
  </div>;
}

export function AdminCashSettings({ refresh }: { refresh: number }) {
  const [rates, setRates] = useState<Rate[]>([]);
  const [totals, setTotals] = useState<{kind:string;paisa:number}[]>([]);
  const [tiers, setTiers] = useState<Tier[]>([]);
  const [amounts, setAmounts] = useState<Record<string,string>>({});
  const [month, setMonth] = useState('');
  const [bonus, setBonus] = useState<Bonus[] | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [change, setChange] = useState(0);

  useEffect(() => {
    let active = true;
    void Promise.all([
      supabase.from('cash_rates').select('media,customer_paisa,listener_paisa').order('media'),
      supabase.rpc('admin_cash_summary'), supabase.rpc('admin_cash_bonus_tiers'),
    ]).then(([rates, totals, tiers]) => {
      if (!active) return;
      if (rates.data) {
        setRates(rates.data);
        setAmounts(Object.fromEntries(rates.data.map((r) => [r.media,String(r.customer_paisa/100)])));
      }
      if (Array.isArray(totals.data)) setTotals(totals.data);
      if (Array.isArray(tiers.data)) setTiers(tiers.data);
      if ([rates,totals,tiers].some((r) => r.error)) setMessage('কিছু হিসাব লোড হয়নি।');
    });
    return () => { active=false; };
  }, [refresh, change]);

  async function setRate(event: FormEvent, rate: Rate) {
    event.preventDefault();
    if (busy) return;
    const price = parseTaka(amounts[rate.media] ?? '');
    if (price === null || price < rate.listener_paisa || price > 100000000) {
      setMessage('গ্রাহকের দর শ্রোতার ফিক্সড পাওনার সমান বা বেশি হতে হবে।');
      return;
    }
    setBusy(true);
    const { error } = await supabase.rpc('admin_set_cash_rate', { p_media: rate.media, p_paisa: price });
    setBusy(false);
    setMessage(error ? 'নতুন দর সেভ হয়নি।' : 'নতুন দর পরবর্তী কল থেকে প্রযোজ্য।');
    if (!error) setChange(change+1);
  }

  async function tier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=event.currentTarget;
    const fields=new FormData(form);
    const paisa=parseTaka(String(fields.get('amount')));
    if (paisa === null || busy) return;
    setBusy(true);
    const { error } = await supabase.rpc('admin_cash_set_bonus_tier',{p_minutes:Number(fields.get('minutes')),p_paisa:paisa});
    setBusy(false);
    setMessage(error ? 'বোনাস ধাপ সেভ হয়নি।' : 'বোনাস ধাপ সেভ হয়েছে।');
    if (!error) { form.reset(); setBonus(null); setChange(change+1); }
  }

  async function calculate(award: boolean) {
    if (!month || busy) return;
    if (award && !window.confirm(month + ' মাসের বোনাস ওয়ালেটে যোগ করবেন?')) return;
    setBusy(true);
    const { data, error } = await supabase.rpc('admin_cash_bonus_round',{p_month:month+'-01',p_award:award});
    setBusy(false);
    setMessage(error ? 'শুধু শেষ হওয়া মাসের বোনাস গণনা করা যাবে।' : award ? 'যোগ্য বোনাস জমা হয়েছে।' : '');
    if (Array.isArray(data)) setBonus(data);
    if (award && !error) setChange(change+1);
  }

  return <div className="space-y-4">
    {message && <p role="status" className="rounded-lg bg-indigo-50 p-3 text-sm">{message}</p>}
    <section className="rounded-2xl border bg-white p-4">
      <h2 className="font-bold">চলতি মাসের হিসাব</h2>
      <dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">{Object.entries(labels).map(([kind,label]) => (
        <div key={kind} className="rounded-lg bg-slate-100 p-3"><dt className="text-xs">{label}</dt><dd className="font-bold">{taka(Math.abs(totals.find((t) => t.kind===kind)?.paisa ?? 0))}</dd></div>
      ))}</dl>
    </section>
    <section className="space-y-3 rounded-2xl border bg-white p-4">
      <h2 className="font-bold">কলের দর</h2>
      {rates.map((rate) => {
        const entered=parseTaka(amounts[rate.media] ?? '') ?? rate.customer_paisa;
        return <form key={rate.media} onSubmit={(e) => void setRate(e,rate)} className="rounded-lg border p-3">
          <label className="grid gap-1 text-sm">{rate.media==='audio'?'অডিও':'ভিডিও'} · গ্রাহকের টাকা/মিনিট
            <input value={amounts[rate.media] ?? ''} inputMode="decimal" onChange={(e) => setAmounts({...amounts,[rate.media]:e.target.value})} required className="rounded border p-2" />
          </label>
          <p className="mt-1 text-sm">শ্রোতার ফিক্সড হার {taka(rate.listener_paisa)} · পূর্ণ পেইড মিনিটে প্ল্যাটফর্ম {taka(entered-rate.listener_paisa)}</p>
          <button disabled={busy} className="mt-2 rounded bg-indigo-700 px-3 py-2 text-sm text-white">দর সেভ করুন</button>
        </form>;
      })}
    </section>
    <section className="space-y-3 rounded-2xl border bg-white p-4">
      <h2 className="font-bold">শ্রোতার মাসিক উপহার</h2>
      <p className="text-sm text-slate-600">গণনায় যাচাইকৃত পেইড কলের সময় ধরা হয়। প্রযোজ্য সর্বোচ্চ ধাপের বোনাস একবার যোগ হবে।</p>
      {tiers.length>0 && <ul className="text-sm">{tiers.map((t) => <li key={t.min_minutes}>{number.format(t.min_minutes)} মিনিট · {taka(t.paisa)}</li>)}</ul>}
      <form onSubmit={tier} className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">ন্যূনতম মিনিট<input name="minutes" type="number" min="1" max="46080" required className="w-28 rounded border p-2" /></label>
        <label className="grid gap-1 text-sm">টাকা (০ হলে ধাপ মুছবে)<input name="amount" inputMode="decimal" required className="w-28 rounded border p-2" /></label>
        <button disabled={busy} className="rounded border px-3 py-2 text-sm">ধাপ সেভ করুন</button>
      </form>
      <div className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1 text-sm">শেষ হওয়া মাস<input type="month" value={month} onChange={(e) => {setMonth(e.target.value);setBonus(null);}} className="rounded border p-2" /></label>
        <button disabled={busy || !month} onClick={() => void calculate(false)} className="rounded border px-3 py-2 text-sm">হিসাব দেখুন</button>
        {bonus?.some((row) => !row.awarded && row.bonus_paisa>0) && <button disabled={busy} onClick={() => void calculate(true)} className="rounded bg-teal-800 px-3 py-2 text-sm text-white">বোনাস অনুমোদন করুন</button>}
      </div>
      {bonus && <ul className="divide-y text-sm">{bonus.map((row) => <li key={row.user_id} className="py-2">{row.nickname} · {number.format(Math.floor(row.paid_seconds/60))} মিনিট · {taka(row.bonus_paisa)}{row.awarded && ' · জমা হয়েছে'}</li>)}</ul>}
    </section>
  </div>;
}
