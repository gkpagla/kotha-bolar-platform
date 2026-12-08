'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Loader2, Wallet, RefreshCw, History, ArrowUpRight, ReceiptText, ClipboardList, Phone } from 'lucide-react';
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
const count = new Intl.NumberFormat('bn-BD');
const statuses: Record<string, string> = { pending: 'অপেক্ষমাণ', approved: 'অনুমোদিত', paid: 'পরিশোধিত', rejected: 'বাতিল' };
const kinds: Record<string, string> = { deposit: 'টাকা জমা', charge: 'কল চার্জ', earning: 'কল আয়', adjustment: 'অ্যাডমিন জমা', withdrawal: 'উত্তোলন', refund: 'টাকা ফেরত', bonus: 'মাসিক উপহার' };

function CashWallet() {
  const { profile } = useAuth();
  const id = profile?.id;
  const listener = profile?.role === 'b';
  const [balance, setBalance] = useState<number | null>(null);
  const [requests, setRequests] = useState<Request[]>([]);
  const [ledger, setLedger] = useState<Entry[]>([]);
  const [earnings, setEarnings] = useState<CallEarning[] | null>(null);
  const [settledCalls, setSettledCalls] = useState<Record<string, SettledCall>>({});
  const [historyError, setHistoryError] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [chat, setChat] = useState(false);
  const [busy, setBusy] = useState(false);
  const attempt = useRef<{ key: string; id: string }>();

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
    if (transactions.data) setRequests(transactions.data);
    if (entries.data) setLedger(entries.data);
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
      setNotice('রিকোয়েস্ট অ্যাডমিনের চ্যাটে পাঠানো হয়েছে।');
      attempt.current = undefined;
      form.reset();
      void load();
    }
  }

  return (
    <main className="serene-app min-h-screen px-4 pb-28 pt-5">
      <div className="mx-auto grid max-w-lg gap-4">
        <header className="rounded-[28px] border border-teal-300/20 bg-gradient-to-br from-[#062C30] via-[#093A3E] to-[#0D4A4E] p-5 text-white shadow-[0_18px_40px_rgba(6,44,48,0.22)]">
          <div className="flex items-center justify-between gap-2">
            <h1 className="flex items-center gap-2 text-sm font-semibold"><Wallet size={18} /> আমার ওয়ালেট</h1>
            <button type="button" onClick={() => { void load(); if (listener) void loadEarnings(); }} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-white/10 px-3 text-xs font-semibold"><RefreshCw size={14} /> রিফ্রেশ</button>
          </div>
          <p className="mt-4 text-xs text-teal-100">বর্তমান ব্যালেন্স</p>
          <p className="mt-2 text-3xl font-bold">{balance === null ? '—' : taka(balance)}</p>
        </header>
        {listener && <section id="earnings" className="scroll-mt-4 rounded-[26px] border border-teal-100 bg-white/95 p-4 shadow-sm">
          <h2 className="flex items-center gap-2 font-bold"><History size={18} className="text-teal-700" /> কলের আয়ের ইতিহাস</h2>
          {historyError && <p role="alert" className="mt-2 text-sm text-rose-800">
            আয়ের সব তথ্য লোড করা যায়নি। <button type="button" className="underline" onClick={() => void loadEarnings()}>আবার চেষ্টা করুন</button>
          </p>}
          {!historyError && earnings === null && <p className="mt-2 text-sm text-slate-600">আয়ের ইতিহাস লোড হচ্ছে…</p>}
          {!historyError && earnings?.length === 0 && <p className="mt-2 text-sm text-slate-600">এখনও কোনো কলের আয় নেই।</p>}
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
        <form id="money-request" onSubmit={submit} className="grid gap-3 rounded-[26px] border border-teal-100 bg-white/95 p-4 shadow-sm">
          <h2 className="flex items-center gap-2 text-lg font-bold"><ArrowUpRight size={20} className="text-teal-700" /> {listener ? 'টাকা উত্তোলন' : 'টাকা যোগ করুন'}</h2>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="wallet-amount" className="text-sm font-semibold">পরিমাণ (টাকা)</label>
            <div className="flex flex-wrap gap-1.5">
              {(listener ? [100, 200, 500] : [50, 100, 200]).map(amount => (
                <button key={amount} type="button" className="min-h-9 rounded-lg bg-teal-50 px-2.5 text-xs font-bold text-teal-900"
                  onClick={event => {
                    const input = event.currentTarget.form?.elements.namedItem('amount');
                    if (input instanceof HTMLInputElement) { input.value = String(amount); input.focus(); }
                  }}>{count.format(amount)}৳</button>
              ))}
            </div>
          </div>
          <input id="wallet-amount" name="amount" inputMode="decimal" required placeholder={listener ? '১০০' : '৫০'} className="min-h-11 rounded-xl border border-teal-100 bg-teal-50/50 p-2.5" />
          {listener && <>
            <fieldset className="grid grid-cols-3 gap-2">
              <legend className="mb-2 text-sm font-semibold">পেমেন্ট মাধ্যম</legend>
              {[['bkash', 'বিকাশ'], ['nagad', 'নগদ'], ['rocket', 'রকেট']].map(([value, label]) => (
                <label key={value} className="cursor-pointer">
                  <input className="peer sr-only" type="radio" name="method" value={value} defaultChecked={value === 'bkash'} />
                  <span className="grid min-h-11 place-items-center rounded-xl border border-teal-100 bg-teal-50/40 text-sm font-bold peer-checked:border-teal-700 peer-checked:bg-teal-100 peer-focus-visible:ring-2 peer-focus-visible:ring-teal-700">{label}</span>
                </label>
              ))}
            </fieldset>
            <label className="grid gap-1 text-sm">অ্যাকাউন্ট নম্বর
              <input name="account" inputMode="numeric" required maxLength={20} className="rounded-lg border p-2.5" />
            </label>
          </>}
          <button type="submit" disabled={!id || busy} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-teal-800 to-teal-600 px-3 text-sm font-bold text-white shadow-sm shadow-teal-900/15 disabled:opacity-50">
            {busy && <Loader2 size={16} className="animate-spin" />} {listener ? 'উত্তোলনের রিকোয়েস্ট পাঠান' : 'অ্যাডমিনের সাথে পেমেন্ট চ্যাট খুলুন'}
          </button>
          {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
        </form>
        <section className="rounded-[26px] border border-teal-100 bg-white/95 p-4 shadow-sm">
          <h2 className="flex items-center gap-2 font-bold"><ClipboardList size={18} className="text-teal-700" /> রিকোয়েস্টের অবস্থা</h2>
          {requests.length === 0 ? <p className="mt-2 text-sm text-slate-600">কোনো রিকোয়েস্ট নেই।</p> :
            <ul className="divide-y">{requests.map((request) => <li key={request.id} className="py-3 text-sm">
              <div className="flex justify-between gap-2"><strong>{taka(request.paisa)}</strong><span>{statuses[request.status]}</span></div>
              {request.due_on && <p className="text-slate-600">পরিশোধের দিন {date.format(new Date(request.due_on + 'T00:00:00Z'))}</p>}
              {request.ref && <p className="text-slate-600">TrxID {request.ref}</p>}
            </li>)}</ul>}
        </section>
        <section id="transactions" className="rounded-[26px] border border-teal-100 bg-white/95 p-4 shadow-sm">
          <h2 className="flex items-center gap-2 font-bold"><ReceiptText size={18} className="text-teal-700" /> সাম্প্রতিক লেনদেন</h2>
          {ledger.length === 0 ? <p className="mt-2 text-sm text-slate-600">কোনো লেনদেন নেই।</p> :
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
