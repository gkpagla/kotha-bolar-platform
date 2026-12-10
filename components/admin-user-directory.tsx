'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { BadgeCheck, ChevronLeft, ChevronRight, Search, UserRound } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { parseTaka, taka } from '@/lib/money';

type UserRow = {
  id: string;
  nickname: string;
  role: 'a' | 'b' | 'admin';
  is_verified: boolean;
  balance: number | null;
  total_earned: number | null;
  total_spent: number | null;
  matching_count: number;
};

type Activity = {
  calls: { id: string; started_at: string; ended_at: string | null; duration_minutes: number | null; outgoing: boolean }[];
  transactions: { id: string; type: string; amount: number; created_at: string }[];
};

type UserProfile = UserRow & {
  avatar_url: string | null;
  phone: string | null;
  email: string | null;
  language: string | null;
  registered_at: string;
  status: 'active' | 'closed' | 'suspended' | 'restricted';
  suspension: { suspended: boolean; at: string; actor_id: string; reason: string | null } | null;
};

const number = new Intl.NumberFormat('bn-BD');
const date = new Intl.DateTimeFormat('bn-BD', { dateStyle: 'short', timeZone: 'Asia/Dhaka' });
const dateTime = new Intl.DateTimeFormat('bn-BD', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Asia/Dhaka' });
const accountStatus = { active: 'সক্রিয়', closed: 'বন্ধ', suspended: 'সাময়িক বন্ধ', restricted: 'সীমাবদ্ধ' };
const groups = { a: 'গ্রাহক', b: 'শ্রোতা', admin: 'অ্যাডমিন' };
const pageSize = 25;

function ManualCredit({ user, onCredit }: { user: UserRow; onCredit: () => void }) {
  const [saving, setSaving] = useState(false);
  const [reference, setReference] = useState<string>();
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  async function credit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const amount = parseTaka(String(fields.get('amount')));
    if (amount === null || amount <= 0 || amount > 100000000) {
      setResult({ ok: false, text: 'টাকার পরিমাণ সঠিকভাবে লিখুন।' });
      return;
    }
    const requestId = reference ?? crypto.randomUUID();
    setReference(requestId);
    setSaving(true);
    setResult(null);
    const { error } = await supabase.rpc('admin_adjust_cash', {
      p_id: requestId, p_user: user.id, p_paisa: amount, p_reason: String(fields.get('reason') ?? '').trim() || null,
    });
    setSaving(false);
    if (error) {
      if (error.code === '42501') {
        setReference(undefined);
        setResult({ ok: false, text: 'টাকা যোগ করার জন্য অ্যাডমিন অ্যাকাউন্টে আবার লগইন করুন।' });
      } else {
        setResult({ ok: false, text: 'টাকা জমা নিশ্চিত হয়নি। একই তথ্য দিয়ে আবার চেষ্টা করুন।' });
      }
    } else {
      onCredit();
      form.reset();
      setReference(undefined);
      setResult({ ok: true, text: taka(amount) + ' যোগ হয়েছে।' });
    }
  }

  return (
    <details className="mt-4 rounded-xl border border-slate-200 p-3">
      <summary className="cursor-pointer text-sm font-bold text-indigo-800">সরাসরি টাকা যোগ করুন</summary>
      <form onSubmit={credit} className="mt-3 grid gap-3">
        <label className="grid gap-1 text-sm">পরিমাণ (টাকা)
          <input name="amount" inputMode="decimal" required readOnly={Boolean(reference)}
            className="min-w-0 rounded-lg border px-3 py-2" />
        </label>
        <label className="grid gap-1 text-sm">নোট (ঐচ্ছিক)
          <input name="reason" maxLength={200} readOnly={Boolean(reference)} className="min-w-0 rounded-lg border px-3 py-2" />
        </label>
        <button disabled={saving} className="rounded-lg bg-indigo-700 px-3 py-2 text-sm font-bold text-white disabled:opacity-50">
          {saving ? 'যোগ হচ্ছে…' : 'টাকা যোগ করুন'}
        </button>
        {result && <p role={result.ok ? 'status' : 'alert'} className={result.ok ? 'text-sm text-teal-800' : 'text-sm text-rose-800'}>{result.text}</p>}
      </form>
    </details>
  );
}

export default function AdminUserDirectory({ refresh, onChat, fixedGroup, profileId }: { refresh: number; fixedGroup?: 'a' | 'b'; profileId?: string; onChat: (userId: string, nickname: string) => void }) {
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState('');
  const [offset, setOffset] = useState(0);
  const [users, setUsers] = useState<UserRow[]>([]);
  const selectedId = profileId;
  const [details, setDetails] = useState<UserProfile | null>(null);
  const [activity, setActivity] = useState<Activity | null>(null);
  const [activityRevision, setActivityRevision] = useState(0);
  const [activityError, setActivityError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [actionError, setActionError] = useState(false);
  const selected = details;
  const total = users[0]?.matching_count ?? 0;

  useEffect(() => {
    if (profileId) return;
    let active = true;
    setLoading(true);
    setLoadError(false);
    void supabase.rpc('admin_cash_users', { p_search: search, p_group: fixedGroup ?? group, p_offset: offset })
      .then(({ data, error }) => {
        if (!active) return;
        setUsers(Array.isArray(data) ? data as UserRow[] : []);
        setLoadError(Boolean(error));
        setLoading(false);
      });
    return () => { active = false; };
  }, [search, group, fixedGroup, offset, refresh, activityRevision, profileId]);

  useEffect(() => {
    if (!profileId) return;
    let active = true;
    setLoading(true);
    setLoadError(false);
    void supabase.rpc('admin_user_profile', { p_user: profileId }).then(({ data, error }) => {
      if (!active) return;
      setDetails(error ? null : data as UserProfile | null);
      setLoadError(Boolean(error));
      setLoading(false);
    });
    return () => { active = false; };
  }, [profileId, refresh, activityRevision]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    setActivity(null);
    setActivityError(false);
    setActionError(false);
    void Promise.all([
      supabase.rpc('admin_user_activity', { p_user_id: selectedId }),
      supabase.from('cash_ledger').select('id,kind,paisa,created_at').eq('user_id',selectedId).order('id',{ascending:false}).limit(10),
    ]).then(([legacy, ledger]) => {
      if (!active) return;
      setActivityError(Boolean(legacy.error || ledger.error));
      if (!legacy.error && !ledger.error) setActivity({
        calls: (legacy.data as Activity | null)?.calls ?? [],
        transactions: (ledger.data ?? []).map((row) => ({ id:String(row.id),type:row.kind,amount:row.paisa,created_at:row.created_at })),
      });
    });
    return () => { active = false; };
  }, [selectedId, refresh, activityRevision]);

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setOffset(0);
    setSearch(draft.trim());
  }

  async function toggleVerification(user: UserRow) {
    setSaving(true);
    setActionError(false);
    const verified = !user.is_verified;
    const { error } = await supabase.rpc('admin_set_user_verified', { p_user_id: user.id, p_verified: verified });
    setSaving(false);
    if (error) setActionError(true);
    else setDetails((current) => current?.id === user.id ? { ...current, is_verified: verified } : current);
  }

  return (
    <div className={profileId ? 'max-w-3xl' : 'grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'}>
      {!profileId && <section className="min-w-0 rounded-2xl border border-slate-200 bg-white">
        <div className="border-b border-slate-100 p-4 sm:p-5">
          <h2 className="text-lg font-bold text-slate-900">{fixedGroup ? 'ইউজার তালিকা' : 'সব ইউজার'}</h2>
          <form onSubmit={filter} className="mt-3 flex gap-2">
            <input aria-label="নাম বা আইডি" placeholder="নাম বা আইডি দিয়ে খুঁজুন" value={draft} onChange={(event) => setDraft(event.target.value)}
              maxLength={100} className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            <button aria-label="খুঁজুন" className="rounded-lg bg-slate-900 px-3.5 text-white"><Search size={17} /></button>
          </form>
          {!fixedGroup && <label className="mt-3 flex items-center gap-2 text-sm text-slate-600">
            গ্রুপ
            <select value={group} onChange={(event) => { setGroup(event.target.value); setOffset(0); }}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5">
              <option value="">সব গ্রুপ</option><option value="a">গ্রাহক</option><option value="b">শ্রোতা</option><option value="admin">অ্যাডমিন</option>
            </select>
          </label>}
        </div>
        {loading ? <p role="status" className="p-5 text-sm text-slate-600">তালিকা লোড হচ্ছে…</p>
          : loadError ? <p role="alert" className="p-5 text-sm text-red-700">ইউজার তালিকা লোড করা যায়নি।</p>
          : users.length === 0 ? <p className="p-5 text-sm text-slate-600">কোনো ইউজার পাওয়া যায়নি।</p>
          : <ul className="divide-y divide-slate-100">
            {users.map((user) => (
              <li key={user.id}>
                <Link href={`/admin/users/${user.id}${fixedGroup ? `?from=${fixedGroup}` : ''}`}
                  className="flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50">
                  <span className="rounded-xl bg-slate-100 p-2 text-slate-600"><UserRound size={16} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold">{user.nickname}</span>
                    <span className="text-xs text-slate-600">{groups[user.role]} · {user.id.slice(0, 8)}</span>
                  </span>
                  {user.is_verified && <BadgeCheck size={18} className="text-teal-700" aria-label="যাচাইকৃত" />}
                  <span className="text-xs font-bold tabular-nums">{user.balance === null ? '—' : taka(user.balance)}</span>
                </Link>
              </li>
            ))}
          </ul>}
        {(offset > 0 || total > pageSize) && (
          <div className="flex items-center justify-between border-t border-slate-100 p-3 text-sm">
            <button aria-label="আগের পৃষ্ঠা" disabled={offset === 0 || loading} className="rounded-lg border p-2 disabled:opacity-30" onClick={() => setOffset(offset - pageSize)}><ChevronLeft size={17} /></button>
            <span>পৃষ্ঠা {number.format(offset / pageSize + 1)}</span>
            <button aria-label="পরের পৃষ্ঠা" disabled={offset + pageSize >= total || loading} className="rounded-lg border p-2 disabled:opacity-30" onClick={() => setOffset(offset + pageSize)}><ChevronRight size={17} /></button>
          </div>
        )}
      </section>}
      {profileId && <Link className="mb-4 inline-flex items-center text-sm font-bold text-indigo-800"
        href={fixedGroup ? `/admin/groups/${fixedGroup}/users` : '/admin?view=users'}><ChevronLeft size={16} /> ইউজার তালিকায় ফিরুন</Link>}
      {profileId && loading && !selected && <p role="status">প্রোফাইল লোড হচ্ছে…</p>}
      {profileId && loadError && <p role="alert">প্রোফাইল লোড করা যায়নি। <button className="underline" onClick={() => setActivityRevision((value) => value + 1)}>আবার চেষ্টা করুন</button></p>}
      {profileId && !loading && !loadError && !selected && <p>ইউজার পাওয়া যায়নি।</p>}
      {selected && (
        <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-3">
              {selected.avatar_url && /^https:\/\//i.test(selected.avatar_url) && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={selected.avatar_url} alt="" referrerPolicy="no-referrer" className="size-12 shrink-0 rounded-xl object-cover" />
              )}
              <div className="min-w-0"><h2 className="break-words text-lg font-bold">{selected.nickname}</h2><p className="break-all text-xs text-slate-600">{selected.id}</p></div>
            </div>
            <span className="shrink-0 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-bold">{accountStatus[selected.status]}</span>
          </div>
          <h3 className="mt-5 text-sm font-bold">অ্যাকাউন্ট ও রেজিস্ট্রেশন</h3>
          <dl className="mt-2 grid gap-3 rounded-xl bg-slate-50 p-3 text-sm sm:grid-cols-2">
            {[
              ['গ্রুপ', groups[selected.role]], ['যাচাই', selected.is_verified ? 'যাচাইকৃত' : 'যাচাই হয়নি'],
              ['রেজিস্ট্রেশনের তারিখ ও সময় (ঢাকা)', dateTime.format(new Date(selected.registered_at))],
              ['ফোন নম্বর', selected.phone], ['ইমেইল', selected.email], ['ভাষা', selected.language === 'bn' ? 'বাংলা' : selected.language],
            ].map(([label, value]) => <div key={label}><dt className="text-xs text-slate-600">{label}</dt><dd className="break-words font-semibold">{value || 'দেওয়া হয়নি'}</dd></div>)}
          </dl>
          <dl className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
            {[[ 'ব্যালেন্স', selected.balance ], [ 'আয়', selected.total_earned ], [ 'খরচ', selected.total_spent ]].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-slate-100 p-2.5"><dt>{label}</dt><dd className="mt-1 text-base font-bold">{typeof value === 'number' ? taka(value) : '—'}</dd></div>
            ))}
          </dl>
          {selected.role !== 'admin' && (
            <button type="button" onClick={() => onChat(selected.id, selected.nickname)}
              className="mr-2 mt-4 rounded-lg bg-indigo-700 px-3 py-2 text-sm font-semibold text-white">লাইভ চ্যাট খুলুন</button>
          )}
          {selected.role === 'b' && <ListenerLocation key={`location:${selected.id}`} userId={selected.id} />}
          {selected.role !== 'admin' && <AccountAccess key={`access:${selected.id}`} user={selected} onChange={() => setActivityRevision((value) => value + 1)} />}
          {selected.role === 'a' && <ManualCredit key={`credit:${selected.id}`} user={selected} onCredit={() => setActivityRevision((revision) => revision + 1)} />}
          {selected.role !== 'admin' && <button disabled={saving} onClick={() => void toggleVerification(selected)}
            className="mt-4 rounded-lg border border-teal-700 px-3 py-2 text-sm font-semibold text-teal-800 disabled:opacity-40">
            {selected.is_verified ? 'যাচাইকরণ প্রত্যাহার' : 'যাচাইকৃত হিসেবে চিহ্নিত করুন'}
          </button>}
          {actionError && <p role="alert" className="mt-2 text-sm text-red-700">যাচাইকরণ পরিবর্তন করা যায়নি।</p>}
          {activityError ? <p role="alert" className="mt-4 text-sm text-red-700">কার্যকলাপ লোড করা যায়নি।</p>
            : !activity ? <p role="status" className="mt-4 text-sm text-slate-600">কার্যকলাপ লোড হচ্ছে…</p>
            : <>
              <h3 className="mt-5 text-sm font-bold">সাম্প্রতিক লেনদেন</h3>
              {activity.transactions.length === 0 ? <p className="mt-1 text-sm text-slate-600">কোনো লেনদেন নেই।</p> : <ul className="mt-1 divide-y divide-slate-100 text-sm">
                {activity.transactions.map((transaction) => <li className="flex justify-between gap-2 py-2" key={transaction.id}><span>{date.format(new Date(transaction.created_at))} · {transaction.type}</span><strong>{taka(transaction.amount)}</strong></li>)}
              </ul>}
              <h3 className="mt-5 text-sm font-bold">সাম্প্রতিক কল</h3>
              {activity.calls.length === 0 ? <p className="mt-1 text-sm text-slate-600">কোনো কল নেই।</p> : <ul className="mt-1 divide-y divide-slate-100 text-sm">
                {activity.calls.map((call) => <li className="flex justify-between gap-2 py-2" key={call.id}><span>{date.format(new Date(call.started_at))} · {call.outgoing ? 'আউটগোয়িং' : 'ইনকামিং'}</span><span>{call.duration_minutes === null ? (call.ended_at ? 'শেষ হয়েছে' : 'চলমান') : number.format(call.duration_minutes) + ' মিনিট'}</span></li>)}
              </ul>}
            </>}
        </section>
      )}
    </div>
  );
}

function ListenerLocation({ userId }: { userId: string }) {
  const [location, setLocation] = useState<{ latitude: number; longitude: number; shared_at: string } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void supabase.from('listener_work_location').select('latitude,longitude,shared_at').eq('user_id', userId).maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        setFailed(Boolean(error));
        setLocation(data);
      });
    return () => { active = false; };
  }, [userId]);
  return <div className="mt-4 rounded-lg bg-slate-100 p-3 text-sm">
    <h3 className="font-semibold">শেয়ার করা কাজের লোকেশন</h3>
    {failed ? <p>লোকেশন লোড হয়নি।</p> : location ? <>
      <p>{location.latitude}, {location.longitude} · {date.format(new Date(location.shared_at))}</p>
      <a className="text-indigo-700 underline" target="_blank" rel="noreferrer"
        href={`https://www.openstreetmap.org/?mlat=${location.latitude}&mlon=${location.longitude}#map=13/${location.latitude}/${location.longitude}`}>ম্যাপে দেখুন</a>
    </> : <p>লোকেশন শেয়ার করা হয়নি।</p>}
  </div>;
}

function AccountAccess({ user, onChange }: { user: UserProfile; onChange: () => void }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState(false);
  const suspended = user.status === 'suspended';
  async function change() {
    if (busy || (!suspended && !reason.trim())) return;
    if (!window.confirm(suspended ? 'অ্যাকাউন্ট আবার চালু করবেন?' : 'অ্যাকাউন্ট সাময়িকভাবে বন্ধ করবেন?')) return;
    setBusy(true);
    setError('');
    try {
      const result = await supabase.rpc('admin_set_account_suspended', {
        p_user: user.id, p_suspended: !suspended, p_reason: suspended ? null : reason.trim(),
      });
      if (result.error) throw result.error;
      setReason('');
      setEditing(false);
      onChange();
    } catch {
      setError('অ্যাকাউন্টের অবস্থা বদলানো যায়নি।');
    } finally {
      setBusy(false);
    }
  }
  return <section className="mt-4 space-y-2">
    {user.suspension && <div className="break-words rounded-lg bg-slate-50 p-3 text-xs">
      <p className="font-bold">{user.suspension.suspended ? 'সর্বশেষ সাময়িক বন্ধ' : 'সর্বশেষ আবার চালু'}</p>
      <p>{dateTime.format(new Date(user.suspension.at))}</p>
      <p className="break-all">অ্যাডমিন আইডি · {user.suspension.actor_id}</p>
      {user.suspension.reason && <p className="whitespace-pre-wrap">কারণ · {user.suspension.reason}</p>}
    </div>}
    {suspended && <button type="button" disabled={busy} className="rounded-lg border border-teal-700 px-3 py-2 text-sm font-bold" onClick={() => void change()}>আবার চালু করুন</button>}
    {user.status === 'active' && !editing && <button type="button" disabled={busy} className="rounded-lg border border-amber-700 px-3 py-2 text-sm font-bold" onClick={() => setEditing(true)}>সাময়িকভাবে বন্ধ করুন</button>}
    {user.status === 'active' && editing && <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void change(); }}>
      <label className="grid gap-1 text-sm font-semibold">সাময়িকভাবে বন্ধ করার কারণ
        <textarea required maxLength={500} value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} className="rounded-lg border p-2" />
      </label>
      <button disabled={busy || !reason.trim()} className="rounded-lg bg-amber-800 px-3 py-2 text-sm text-white disabled:opacity-40">নিশ্চিত করুন</button>
      <button type="button" disabled={busy} onClick={() => setEditing(false)} className="ml-2 px-3 py-2 text-sm">বাতিল</button>
    </form>}
    {error && <p role="alert" className="text-sm text-rose-800">{error}</p>}
    {!suspended && !editing && <AccountClosure key={user.status} userId={user.id} onChange={onChange} />}
  </section>;
}

function AccountClosure({ userId, onChange }: { userId: string; onChange: () => void }) {
  const [closed, setClosed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void supabase.rpc('admin_account_closed', { p_user: userId }).then(({ data, error }) => {
      if (!active) return;
      if (error) setError('অ্যাকাউন্টের অবস্থা লোড করা যায়নি।');
      else setClosed(data === true);
    });
    return () => { active = false; };
  }, [userId]);
  async function changeStatus() {
    if (closed === null || busy) return;
    if (!window.confirm(closed ? 'অ্যাকাউন্টটি পুনরায় খুলবেন?' : 'অ্যাকাউন্টটির লগইন ও কল বন্ধ করবেন?')) return;
    setBusy(true);
    setError('');
    const { error } = await supabase.rpc('admin_set_account_closed', { p_user: userId, p_closed: !closed });
    setBusy(false);
    if (error) setError('অ্যাকাউন্টের অবস্থা বদলানো যায়নি।');
    else { setClosed(!closed); onChange(); }
  }
  return <div className="mt-4">
    {closed !== null && <button type="button" disabled={busy} onClick={() => void changeStatus()}
      className="rounded-lg border border-rose-700 px-3 py-2 text-sm font-semibold text-rose-800 disabled:opacity-40">
      {closed ? 'অ্যাকাউন্ট পুনরায় খুলুন' : 'অ্যাকাউন্ট বন্ধ করুন'}
    </button>}
    {error && <p role="alert" className="mt-2 text-sm text-rose-800">{error}</p>}
  </div>;
}
