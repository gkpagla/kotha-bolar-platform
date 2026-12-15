'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { Loader2, Wallet, RefreshCw, History, ArrowUpRight, ReceiptText, Clock, Phone, Smartphone, Send, Info, CheckCircle2, FileText } from 'lucide-react';
import { RequireAuth, TabBar } from '@/components/tab-bar';
import { SupportPopup } from '@/components/support-chat';
import { useAuth } from '@/lib/auth-context';
import { parseTaka, taka } from '@/lib/money';
import { supabase } from '@/lib/supabase';

type Request = { id: string; paisa: number; status: string; created_at: string; ref: string | null; due_on: string | null };
type Entry = { id: number; kind: string; paisa: number; created_at: string; note: string };
type CallEarning = { id: number; paisa: number; created_at: string; source: string };
type SettledCall = {
  id: string; media: string; media_at: string | null; stop_at: string | null; closed_at: string | null;
};

function timestampMicros(value: string) {
  const fraction = value.match(/\.(\d+)/)?.[1] ?? '';
  return Date.parse(value) * 1000 + Number(fraction.padEnd(6, '0').slice(3, 6));
}

function connectedSeconds(call: SettledCall | undefined) {
  if (!call?.media_at || !call.closed_at) return null;
  const closedAt = timestampMicros(call.closed_at);
  const end = call.stop_at ? Math.min(timestampMicros(call.stop_at), closedAt) : closedAt;
  const seconds = Math.floor((end - timestampMicros(call.media_at)) / 1_000_000);
  return Number.isFinite(seconds) ? Math.max(0, seconds) : null;
}

const date = new Intl.DateTimeFormat('bn-BD', { dateStyle: 'medium', timeZone: 'Asia/Dhaka' });
const dateTime = new Intl.DateTimeFormat('bn-BD', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka' });
const count = new Intl.NumberFormat('bn-BD');
const filters = [['all', 'সব'], ['waiting', 'অপেক্ষমাণ'], ['done', 'সম্পন্ন'], ['rejected', 'বাতিল']] as const;
type Filter = (typeof filters)[number][0];
const statuses: Record<string, string> = { pending: 'অপেক্ষমাণ', approved: 'অনুমোদিত', paid: 'পরিশোধিত', rejected: 'বাতিল' };
const kinds: Record<string, string> = { deposit: 'টাকা জমা', charge: 'কল চার্জ', earning: 'কল আয়', adjustment: 'অ্যাডমিন জমা', withdrawal: 'উত্তোলন', refund: 'টাকা ফেরত', bonus: 'মাসিক উপহার' };

function CashWallet() {
  const { profile } = useAuth();
  const id = profile?.id;
  const listener = profile?.role === 'b';
  const [balance, setBalance] = useState<number | null>(null);
  const [amountInput, setAmountInput] = useState('');
  const withdrawalAmount = listener ? parseTaka(amountInput) : null;
  const validWithdrawal = withdrawalAmount !== null && withdrawalAmount >= 10000 && withdrawalAmount <= 100000000;
  const remaining = validWithdrawal && balance !== null ? balance - withdrawalAmount : null;
  const [requests, setRequests] = useState<Request[] | null>(null);
  const [requestsError, setRequestsError] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [ledger, setLedger] = useState<Entry[]>([]);
  const [earnings, setEarnings] = useState<CallEarning[] | null>(null);
  const [settledCalls, setSettledCalls] = useState<Record<string, SettledCall>>({});
  const [historyError, setHistoryError] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFeedback, setRefreshFeedback] = useState('');
  const [chat, setChat] = useState(false);
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ key: string; id: string } | undefined>(undefined);

  const load = useCallback(async () => {
    if (!id) return;
    const results = await Promise.all([
      supabase.from('cash_wallets').select('balance_paisa').eq('user_id', id).maybeSingle(),
      supabase.from('cash_requests').select('id,paisa,status,created_at,ref,due_on').eq('user_id', id).order('created_at', { ascending: false }).limit(30),
      supabase.from('cash_ledger').select('id,kind,paisa,created_at,note').eq('user_id', id).order('id', { ascending: false }).limit(30),
    ]);
    const [wallet, transactions, entries] = results;
    setLoadError(results.some((result) => Boolean(result.error)));
    if (!wallet.error) setBalance(wallet.data?.balance_paisa ?? 0);
    setRequestsError(Boolean(transactions.error));
    if (transactions.data) setRequests(transactions.data);
    if (entries.data) setLedger(entries.data);
    return !wallet.error;
  }, [id]);

  const loadEarnings = useCallback(async () => {
    if (!id || !listener) return;
    const { data, error } = await supabase.from('cash_ledger').select('id,paisa,created_at,source')
      .eq('user_id', id).eq('kind', 'earning').order('id', { ascending: false }).limit(30);
    if (error) {
      setHistoryError(true);
      return;
    }
    const entries: CallEarning[] = data ?? [];
    if (entries.length === 0) {
      setEarnings(entries);
      setSettledCalls({});
      setHistoryError(false);
      return;
    }
    const calls = await supabase.from('cash_dispatches').select('id,media,media_at,stop_at,closed_at')
      .eq('listener_id', id).eq('state', 'closed').in('id', entries.map((entry) => entry.source));
    setEarnings(entries);
    setHistoryError(Boolean(calls.error));
    if (calls.data) setSettledCalls(Object.fromEntries(calls.data.map((call) => [call.id, call])));
  }, [id, listener]);

  useEffect(() => {
    if (!id) return;
    const update = () => {
      void load();
      void loadEarnings();
    };
    const channel = supabase.channel('cash-wallet-' + id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cash_wallets', filter: 'user_id=eq.' + id }, update)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cash_requests', filter: 'user_id=eq.' + id }, update)
      .subscribe((state) => { if (state === 'SUBSCRIBED') update(); });
    update();
    return () => { void supabase.removeChannel(channel); };
  }, [id, load, loadEarnings]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !id) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const amount = parseTaka(String(fields.get('amount')));
    const method = listener ? String(fields.get('method')) : null;
    const account = listener ? String(fields.get('account')).trim().replace(/[০-৯]/g, (digit) => String(digit.charCodeAt(0) - 0x09e6)) : null;
    if (amount === null || amount < (listener ? 10000 : 1) || amount > 100000000) {
      setError(listener ? 'উত্তোলন কমপক্ষে ৳১০০ এবং সর্বোচ্চ ৳১০,০০,০০০।' : 'টাকার পরিমাণ সঠিকভাবে লিখুন।');
      return;
    }
    const key = JSON.stringify([id, amount, method, account]);
    if (attempt.current?.key !== key) attempt.current = { key, id: crypto.randomUUID() };
    setError('');
    setBusy(true);
    setNotice('রিকোয়েস্ট পাঠানো হচ্ছে…');
    setChat(true);
    const { error } = await supabase.rpc('cash_request', {
      p_id: attempt.current.id, p_kind: listener ? 'withdrawal' : 'deposit', p_paisa: amount, p_method: method, p_account: account,
    });
    setBusy(false);
    if (error) {
      const message = error.message.includes('Insufficient') ? 'ব্যালেন্স যথেষ্ট নয়।' : 'রিকোয়েস্ট পাঠানো যায়নি। আবার চেষ্টা করুন।';
      setError(message);
      setNotice(message);
    } else {
      setNotice(listener ? 'রিকোয়েস্ট পাঠানো হয়েছে। উত্তোলনের টাকা ব্যালেন্স থেকে সংরক্ষণ করা হয়েছে।' : 'রিকোয়েস্ট অ্যাডমিনের চ্যাটে পাঠানো হয়েছে।');
      attempt.current = undefined;
      form.reset();
      setAmountInput('');
      void load();
    }
  }

  async function refreshWallet() {
    if (!id || refreshing) return;
    setRefreshing(true);
    setRefreshFeedback('');
    try {
      const [updated] = await Promise.all([load(), loadEarnings()]);
      setRefreshFeedback(updated ? 'ব্যালেন্স আপডেট হয়েছে।' : 'ব্যালেন্স আপডেট হয়নি। আবার চেষ্টা করুন।');
    } catch {
      setRefreshFeedback('ব্যালেন্স আপডেট হয়নি। আবার চেষ্টা করুন।');
    } finally {
      setRefreshing(false);
    }
  }

  // An approved withdrawal is still waiting until the money is sent.
  const group = (status: string): Filter => status === 'rejected' ? 'rejected'
    : status === 'paid' || (status === 'approved' && !listener) ? 'done'
    : status === 'pending' || status === 'approved' ? 'waiting' : 'all';
  const statusLabel = (status: string) => listener && status === 'approved' ? 'অনুমোদিত · টাকা পাঠানো বাকি'
    : listener && status === 'paid' ? 'টাকা পাঠানো হয়েছে' : statuses[status] ?? status;
  const shown = requests?.filter((request) => filter === 'all' || group(request.status) === filter) ?? [];
  const shortcut = 'flex min-h-16 flex-col items-center justify-center gap-1.5 rounded-[20px] border border-teal-100/90 bg-white px-1.5 py-2.5 text-center text-xs font-bold text-teal-950 shadow-sm';

  return (
    <main className="mx-auto min-h-screen max-w-md bg-gradient-to-b from-[#F2FAFA] via-[#F7FCFC] to-[#EDF7F6] px-4 pb-28 pt-5 shadow-[0_0_60px_rgba(13,148,136,0.14)]">
      <div className="space-y-4">
        <header className="relative overflow-hidden rounded-[30px] border border-teal-400/20 bg-gradient-to-br from-[#062C30] via-[#093A3E] to-[#0D4A4E] p-6 text-white shadow-[0_20px_40px_-12px_rgba(6,44,48,0.35)]">
          <div aria-hidden="true" className="pointer-events-none absolute -right-10 -top-10 size-40 rounded-full bg-emerald-400/15 blur-2xl" />
          <div aria-hidden="true" className="pointer-events-none absolute -bottom-10 -left-10 size-36 rounded-full bg-cyan-400/10 blur-2xl" />
          <div className="relative flex items-center justify-between gap-2">
            <h1 className="flex items-center gap-2.5 text-base font-bold tracking-wide text-teal-100"><span className="grid size-9 place-items-center rounded-xl border border-teal-200/15 bg-white/10"><Wallet size={16} className="text-emerald-300" /></span> বর্তমান ব্যালেন্স</h1>
            <button type="button" disabled={!id || refreshing} onClick={() => void refreshWallet()} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white/10 px-3 text-xs font-semibold"><RefreshCw size={14} className={refreshing ? "motion-safe:animate-spin" : undefined} /> {refreshing ? "আপডেট হচ্ছে…" : "রিফ্রেশ"}</button>
          </div>
          <div className="relative mt-4 flex items-baseline gap-1.5">
            <span className="text-5xl font-extrabold tracking-tight">{balance === null ? '—' : taka(balance).replace('৳', '').trim()}</span>
            <span className="text-3xl font-bold text-emerald-300">৳</span>
          </div>
          <p className="relative mt-2 text-[11px] text-teal-200/75">{listener ? 'কথা বলে অর্জিত আপনার মোট উত্তোলনযোগ্য ব্যালেন্স' : 'কল করার জন্য আপনার বর্তমান ব্যালেন্স'}</p>
          <p role="status" className="relative text-xs text-teal-100">{refreshFeedback}</p>
        </header>
        {(profile?.role === 'a' || listener) && <nav aria-label="ওয়ালেট শর্টকাট" className="grid grid-cols-3 gap-2">
          <a href="#money-request" className={shortcut}><ArrowUpRight size={18} className="text-teal-700" /> {listener ? 'টাকা উত্তোলন' : 'টাকা যোগ করুন'}</a>
          <a href="#request-status" className={shortcut}><Clock size={18} className="text-teal-700" /> রিকোয়েস্টের অবস্থা</a>
          {listener
            ? <a href="#earnings" className={shortcut}><History size={18} className="text-teal-700" /> কলের আয়ের ইতিহাস</a>
            : <Link href="/history#wallet" className={shortcut}><History size={18} className="text-teal-700" /> ব্যবহারের ইতিহাস</Link>}
        </nav>}
        {listener && <section id="earnings" className="scroll-mt-4 rounded-[26px] border border-teal-100/90 bg-white p-4 shadow-[0_10px_28px_-10px_rgba(13,148,136,0.08)]">
          <h2 className="mb-2.5 flex items-center gap-2 text-sm font-bold text-teal-950"><span className="grid size-7 place-items-center rounded-lg bg-teal-50 text-teal-700"><History size={14} /></span> কলের আয়ের ইতিহাস</h2>
          {historyError && <p role="alert" className="mt-2 text-sm text-rose-800">
            আয়ের সব তথ্য লোড করা যায়নি। <button type="button" className="underline" onClick={() => void loadEarnings()}>আবার চেষ্টা করুন</button>
          </p>}
          {!historyError && earnings === null && <p className="mt-2 text-sm text-slate-600">আয়ের ইতিহাস লোড হচ্ছে…</p>}
          {!historyError && earnings?.length === 0 && <p className="flex items-center gap-2 rounded-2xl border border-teal-100/60 bg-[#F6FBFB] px-3.5 py-3 text-xs text-slate-500"><Info size={14} className="shrink-0 text-teal-500" /> এখনও কোনো কলের আয় নেই।</p>}
          {!!earnings?.length && <ul className="divide-y">{earnings.map((entry) => {
            const call = settledCalls[entry.source];
            const seconds = connectedSeconds(call);
            return <li key={entry.id} className="flex items-start justify-between gap-3 py-3 text-sm">
              <div className="flex min-w-0 items-center gap-3">
                <Phone size={18} className="shrink-0 text-teal-700" />
                <div>
                <p className="font-semibold">{call?.media === 'video' ? 'ভিডিও কল' : call?.media === 'audio' ? 'ভয়েস কল' : 'কল আয়'}</p>
                <p className="mt-1 text-slate-600">{date.format(new Date(entry.created_at))} · {seconds === null ? 'সময় পাওয়া যায়নি' : `${count.format(seconds)} সেকেন্ড`}</p>
              </div>
              </div>
              <strong className="whitespace-nowrap text-emerald-700">{taka(entry.paisa)}</strong>
            </li>;
          })}</ul>}
        </section>}
        {loadError && <p role="alert" className="text-sm text-rose-800">ওয়ালেটের তথ্য লোড করা যায়নি। <button className="underline" onClick={() => void load()}>আবার চেষ্টা করুন</button></p>}
        {profile && <form id="money-request" onSubmit={submit} className="grid scroll-mt-4 gap-3.5 rounded-[28px] border border-teal-100/90 bg-white p-5 shadow-[0_14px_34px_-10px_rgba(13,148,136,0.1)]">
          <div className="flex items-center gap-2.5">
            <span className="grid size-8 place-items-center rounded-xl bg-gradient-to-tr from-teal-500 to-emerald-400 text-teal-950"><ArrowUpRight size={16} /></span>
            <div><h2 className="text-base font-bold leading-none text-teal-950">{listener ? 'টাকা উত্তোলন' : 'টাকা যোগ করুন'}</h2><p className="mt-1 text-[10px] text-slate-500">রিকোয়েস্ট সরাসরি অ্যাডমিন লাইভ চ্যাটে যাবে</p></div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="wallet-amount" className="text-sm font-semibold">পরিমাণ (টাকা)</label>
            <div className="flex flex-wrap gap-1.5">
              {(listener ? [100, 200, 500] : [50, 100, 200]).map(amount => (
                <button key={amount} type="button" className="min-h-9 rounded-lg bg-teal-50 px-2.5 text-xs font-bold text-teal-900"
                  onClick={event => {
                    const input = event.currentTarget.form?.elements.namedItem('amount');
                    setAmountInput(String(amount));
                    if (input instanceof HTMLInputElement) input.focus();
                  }}>{count.format(amount)}৳</button>
              ))}
            </div>
          </div>
          <input id="wallet-amount" name="amount" inputMode="decimal" required value={amountInput} onChange={(event) => setAmountInput(event.target.value)}
            aria-describedby={listener ? 'withdrawal-preview' : undefined} placeholder={listener ? '১০০' : '৫০'} className="min-h-11 rounded-xl border border-teal-100 bg-teal-50/50 p-2.5" />
          {listener && <>
            <div id="withdrawal-preview" className="rounded-xl border border-teal-100 bg-teal-50/60 p-3 text-sm text-teal-950">
              <p>রিকোয়েস্ট পাঠালে টাকা ব্যবহারযোগ্য ব্যালেন্স থেকে কেটে রাখা হবে। অ্যাডমিন বাতিল করলে ফেরত পাবেন।</p>
              {remaining !== null && <p className={`mt-1 font-bold ${remaining < 0 ? 'text-rose-800' : ''}`}>
                {remaining < 0 ? 'বর্তমান ব্যালেন্স এই উত্তোলনের জন্য যথেষ্ট নয়।' : `রিকোয়েস্টের পর আনুমানিক ব্যবহারযোগ্য ব্যালেন্স ${taka(remaining)}`}
              </p>}
            </div>
            <fieldset className="grid grid-cols-3 gap-2">
              <legend className="mb-2 text-sm font-semibold">পেমেন্ট মাধ্যম</legend>
              {[['bkash', 'বিকাশ', 'bg-pink-500'], ['nagad', 'নগদ', 'bg-orange-500'], ['rocket', 'রকেট', 'bg-purple-600']].map(([value, label, dot]) => (
                <label key={value} className="cursor-pointer">
                  <input className="peer sr-only" type="radio" name="method" value={value} defaultChecked={value === 'bkash'} />
                  <span className="flex min-h-11 items-center justify-center gap-1.5 rounded-2xl border border-teal-100 bg-[#F4FAFA] text-xs font-bold peer-checked:border-teal-500 peer-checked:bg-teal-50 peer-focus-visible:ring-2 peer-focus-visible:ring-teal-700"><span className={`size-2 rounded-full ${dot}`} />{label}</span>
                </label>
              ))}
            </fieldset>
            <label className="grid gap-1.5 text-xs font-bold">অ্যাকাউন্ট নম্বর
              <span className="relative"><Smartphone size={16} className="absolute left-3.5 top-3.5 text-teal-500" /><input name="account" type="tel" inputMode="numeric" required maxLength={20} placeholder="01XXXXXXXXX" className="w-full rounded-2xl border border-teal-200/80 bg-[#F4FAFA] py-3 pl-10 pr-4 text-sm" /></span>
            </label>
          </>}
          <button type="submit" disabled={!id || busy} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#0B6E68] via-[#0E837B] to-[#12998E] px-3 py-3.5 text-sm font-bold text-white shadow-sm shadow-teal-900/15 disabled:opacity-50">
            {busy && <Loader2 size={16} className="animate-spin" />} {listener ? 'উত্তোলনের রিকোয়েস্ট পাঠান' : 'অ্যাডমিনের সাথে পেমেন্ট চ্যাট খুলুন'} <Send size={16} className="text-emerald-200" />
          </button>
          {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
        </form>}
        <section id="request-status" className="scroll-mt-4 rounded-[26px] border border-teal-100/90 bg-white p-4 shadow-[0_10px_28px_-10px_rgba(13,148,136,0.08)]">
          <h2 className="mb-2.5 flex items-center gap-2 text-sm font-bold text-teal-950"><span className="grid size-7 place-items-center rounded-lg bg-amber-50 text-amber-700"><Clock size={14} /></span> রিকোয়েস্টের অবস্থা</h2>
          <div role="group" aria-label="রিকোয়েস্ট ফিল্টার" className="grid grid-cols-4 gap-1.5">
            {filters.map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)}
              className={`min-h-11 rounded-xl border px-1 text-xs font-bold ${filter === value ? 'border-teal-600 bg-teal-700 text-white' : 'border-teal-100 bg-teal-50 text-teal-900'}`}>{label}</button>)}
          </div>
          <p className="mt-2 text-[11px] text-slate-500">শুধু সর্বশেষ ৩০টি পর্যন্ত রিকোয়েস্ট দেখানো হয়।</p>
          {requestsError && <p role="alert" className="mt-2 text-sm text-rose-800">রিকোয়েস্ট লোড করা যায়নি। <button type="button" className="min-h-11 px-2 underline" onClick={() => void load()}>আবার চেষ্টা করুন</button></p>}
          {requests === null ? !requestsError && <p className="mt-2 text-sm text-slate-600">রিকোয়েস্ট লোড হচ্ছে…</p>
            : requests.length === 0 ? !requestsError && <p className="mt-2 flex items-center gap-2 rounded-2xl border border-teal-100/60 bg-[#F6FBFB] px-3.5 py-3 text-xs text-slate-500"><CheckCircle2 size={14} className="shrink-0 text-teal-500" /> কোনো রিকোয়েস্ট নেই।</p>
            : shown.length === 0 ? <p className="mt-2 rounded-2xl border border-teal-100/60 bg-[#F6FBFB] px-3.5 py-3 text-xs text-slate-500">এই ফিল্টারে কোনো রিকোয়েস্ট নেই।</p>
            : <ul className="divide-y">{shown.map((request) => <li key={request.id} className="py-3 text-sm">
              <div className="flex justify-between gap-2"><strong className="whitespace-nowrap">{taka(request.paisa)}</strong><span className="text-right">{statusLabel(request.status)}</span></div>
              <p className="text-slate-600">{dateTime.format(new Date(request.created_at))}</p>
              {request.due_on && <p className="text-slate-600">পরিশোধের দিন {date.format(new Date(request.due_on + 'T00:00:00Z'))}</p>}
              {request.ref && <p className="break-all text-slate-600">TrxID {request.ref}</p>}
            </li>)}</ul>}
        </section>
        <section id="transactions" className="rounded-[26px] border border-teal-100/90 bg-white p-4 shadow-[0_10px_28px_-10px_rgba(13,148,136,0.08)]">
          <h2 className="mb-2.5 flex items-center gap-2 text-sm font-bold text-teal-950"><span className="grid size-7 place-items-center rounded-lg bg-emerald-50 text-emerald-700"><ReceiptText size={14} /></span> সাম্প্রতিক লেনদেন</h2>
          {ledger.length === 0 ? <p className="flex items-center gap-2 rounded-2xl border border-teal-100/60 bg-[#F6FBFB] px-3.5 py-3 text-xs text-slate-500"><FileText size={14} className="shrink-0 text-teal-500" /> কোনো লেনদেন নেই।</p> :
            <ul className="divide-y">{ledger.map((entry) => <li key={entry.id} className="flex justify-between gap-2 py-3 text-sm">
              <span>{kinds[entry.kind]} · {date.format(new Date(entry.created_at))}</span><strong>{taka(entry.paisa)}</strong>
            </li>)}</ul>}
        </section>
      </div>
      {chat && id && <SupportPopup userId={id} topic={listener ? 'withdrawal' : 'message'} notice={notice} onClose={() => setChat(false)} />}
      <TabBar active="wallet" />
    </main>
  );
}

export default function WalletPage() { return <RequireAuth><CashWallet /></RequireAuth>; }
