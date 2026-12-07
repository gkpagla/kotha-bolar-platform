'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { Loader2, Wallet } from 'lucide-react';
import { RequireAuth, TabBar } from '@/components/tab-bar';
import { SupportPopup } from '@/components/support-chat';
import { useAuth } from '@/lib/auth-context';
import { parseTaka, taka } from '@/lib/money';
import { supabase } from '@/lib/supabase';

type Request = { id: string; paisa: number; status: string; created_at: string; ref: string | null; due_on: string | null };
type Entry = { id: number; kind: string; paisa: number; created_at: string; note: string };

const date = new Intl.DateTimeFormat('bn-BD', { dateStyle: 'medium', timeZone: 'Asia/Dhaka' });
const statuses: Record<string, string> = { pending: 'অপেক্ষমাণ', approved: 'অনুমোদিত', paid: 'পরিশোধিত', rejected: 'বাতিল' };
const kinds: Record<string, string> = { deposit: 'টাকা জমা', charge: 'কল চার্জ', earning: 'কল আয়', adjustment: 'অ্যাডমিন জমা', withdrawal: 'উত্তোলন', refund: 'টাকা ফেরত', bonus: 'মাসিক উপহার' };

function CashWallet() {
  const { profile } = useAuth();
  const id = profile?.id;
  const listener = profile?.role === 'b';
  const [balance, setBalance] = useState<number | null>(null);
  const [requests, setRequests] = useState<Request[]>([]);
  const [ledger, setLedger] = useState<Entry[]>([]);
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

  useEffect(() => {
    if (!id) return;
    const update = () => void load();
    const channel = supabase.channel('cash-wallet-' + id)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cash_wallets', filter: 'user_id=eq.' + id }, update)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'cash_requests', filter: 'user_id=eq.' + id }, update)
      .subscribe((state) => { if (state === 'SUBSCRIBED') update(); });
    update();
    return () => { void supabase.removeChannel(channel); };
  }, [id, load]);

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
    <main className="min-h-screen bg-slate-50 px-4 pb-24 pt-5">
      <div className="mx-auto grid max-w-lg gap-4">
        <header className="rounded-2xl bg-indigo-950 p-5 text-white">
          <h1 className="flex items-center gap-2 text-sm font-semibold"><Wallet size={18} /> টাকা ওয়ালেট</h1>
          <p className="mt-2 text-3xl font-bold">{balance === null ? '—' : taka(balance)}</p>
        </header>
        {loadError && <p role="alert" className="text-sm text-rose-800">ওয়ালেটের তথ্য লোড করা যায়নি। <button className="underline" onClick={() => void load()}>আবার চেষ্টা করুন</button></p>}
        <form onSubmit={submit} className="grid gap-3 rounded-2xl border bg-white p-4">
          <h2 className="text-lg font-bold">{listener ? 'টাকা উত্তোলন' : 'টাকা যোগ করুন'}</h2>
          <label className="grid gap-1 text-sm">পরিমাণ (টাকা)
            <input name="amount" inputMode="decimal" required placeholder={listener ? '১০০' : '৫০'} className="rounded-lg border p-2.5" />
          </label>
          {listener && <>
            <label className="grid gap-1 text-sm">পেমেন্ট মাধ্যম
              <select name="method" className="rounded-lg border p-2.5"><option value="bkash">বিকাশ</option><option value="nagad">নগদ</option><option value="rocket">রকেট</option></select>
            </label>
            <label className="grid gap-1 text-sm">অ্যাকাউন্ট নম্বর
              <input name="account" inputMode="numeric" required maxLength={20} className="rounded-lg border p-2.5" />
            </label>
          </>}
          <button type="submit" disabled={!id || busy} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-lg bg-indigo-700 px-3 text-sm font-bold text-white disabled:opacity-50">
            {busy && <Loader2 size={16} className="animate-spin" />} {listener ? 'উত্তোলনের রিকোয়েস্ট পাঠান' : 'অ্যাডমিনের সাথে পেমেন্ট চ্যাট খুলুন'}
          </button>
          {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
        </form>
        <section className="rounded-2xl border bg-white p-4">
          <h2 className="font-bold">রিকোয়েস্টের অবস্থা</h2>
          {requests.length === 0 ? <p className="mt-2 text-sm text-slate-600">কোনো রিকোয়েস্ট নেই।</p> :
            <ul className="divide-y">{requests.map((request) => <li key={request.id} className="py-3 text-sm">
              <div className="flex justify-between gap-2"><strong>{taka(request.paisa)}</strong><span>{statuses[request.status]}</span></div>
              {request.due_on && <p className="text-slate-600">পরিশোধের দিন {date.format(new Date(request.due_on + 'T00:00:00Z'))}</p>}
              {request.ref && <p className="text-slate-600">TrxID {request.ref}</p>}
            </li>)}</ul>}
        </section>
        <section className="rounded-2xl border bg-white p-4">
          <h2 className="font-bold">সাম্প্রতিক লেনদেন</h2>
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
