'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { BadgeCheck, ChevronLeft, ChevronRight, Search, UserRound, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';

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

const number = new Intl.NumberFormat('bn-BD');
const date = new Intl.DateTimeFormat('bn-BD', { dateStyle: 'short', timeZone: 'Asia/Dhaka' });
const groups = { a: 'গ্রাহক', b: 'শ্রোতা', admin: 'অ্যাডমিন' };
const pageSize = 25;

export default function AdminUserDirectory({ refresh }: { refresh: number }) {
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [group, setGroup] = useState('');
  const [offset, setOffset] = useState(0);
  const [users, setUsers] = useState<UserRow[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activity, setActivity] = useState<Activity | null>(null);
  const [activityError, setActivityError] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [actionError, setActionError] = useState(false);
  const selected = users.find((user) => user.id === selectedId);
  const total = users[0]?.matching_count ?? 0;

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(false);
    void supabase.rpc('admin_list_users', { p_search: search, p_group: group, p_offset: offset })
      .then(({ data, error }) => {
        if (!active) return;
        setUsers(Array.isArray(data) ? data as UserRow[] : []);
        setLoadError(Boolean(error));
        setLoading(false);
      });
    return () => { active = false; };
  }, [search, group, offset, refresh]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    setActivity(null);
    setActivityError(false);
    setActionError(false);
    void supabase.rpc('admin_user_activity', { p_user_id: selectedId })
      .then(({ data, error }) => {
        if (!active) return;
        setActivity(error ? null : data as Activity | null);
        setActivityError(Boolean(error));
      });
    return () => { active = false; };
  }, [selectedId, refresh]);

  function filter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setOffset(0);
    setSelectedId(null);
    setSearch(draft.trim());
  }

  async function toggleVerification(user: UserRow) {
    setSaving(true);
    setActionError(false);
    const verified = !user.is_verified;
    const { error } = await supabase.rpc('admin_set_user_verified', { p_user_id: user.id, p_verified: verified });
    setSaving(false);
    if (error) setActionError(true);
    else setUsers((current) => current.map((item) => item.id === user.id ? { ...item, is_verified: verified } : item));
  }

  return (
    <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <section className={`min-w-0 rounded-2xl border border-slate-200 bg-white ${selected ? 'hidden lg:block' : ''}`}>
        <div className="border-b border-slate-100 p-4 sm:p-5">
          <h2 className="text-lg font-bold text-slate-900">সব ইউজার</h2>
          <form onSubmit={filter} className="mt-3 flex gap-2">
            <input aria-label="নাম বা আইডি" placeholder="নাম বা আইডি দিয়ে খুঁজুন" value={draft} onChange={(event) => setDraft(event.target.value)}
              maxLength={100} className="min-w-0 flex-1 rounded-lg border border-slate-200 px-3 py-2 text-sm" />
            <button aria-label="খুঁজুন" className="rounded-lg bg-slate-900 px-3.5 text-white"><Search size={17} /></button>
          </form>
          <label className="mt-3 flex items-center gap-2 text-sm text-slate-600">
            গ্রুপ
            <select value={group} onChange={(event) => { setGroup(event.target.value); setOffset(0); setSelectedId(null); }}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5">
              <option value="">সব গ্রুপ</option><option value="a">গ্রাহক</option><option value="b">শ্রোতা</option><option value="admin">অ্যাডমিন</option>
            </select>
          </label>
        </div>
        {loading ? <p role="status" className="p-5 text-sm text-slate-600">তালিকা লোড হচ্ছে…</p>
          : loadError ? <p role="alert" className="p-5 text-sm text-red-700">ইউজার তালিকা লোড করা যায়নি।</p>
          : users.length === 0 ? <p className="p-5 text-sm text-slate-600">কোনো ইউজার পাওয়া যায়নি।</p>
          : <ul className="divide-y divide-slate-100">
            {users.map((user) => (
              <li key={user.id}>
                <button type="button" aria-expanded={user.id === selectedId} onClick={() => setSelectedId(user.id === selectedId ? null : user.id)}
                  className={`flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-slate-50 ${user.id === selectedId ? 'bg-indigo-50' : ''}`}>
                  <span className="rounded-xl bg-slate-100 p-2 text-slate-600"><UserRound size={16} /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold">{user.nickname}</span>
                    <span className="text-xs text-slate-600">{groups[user.role]} · {user.id.slice(0, 8)}</span>
                  </span>
                  {user.is_verified && <BadgeCheck size={18} className="text-teal-700" aria-label="যাচাইকৃত" />}
                  <span className="text-xs font-bold tabular-nums">{user.balance === null ? '—' : number.format(user.balance)}</span>
                </button>
              </li>
            ))}
          </ul>}
        {(offset > 0 || total > pageSize) && (
          <div className="flex items-center justify-between border-t border-slate-100 p-3 text-sm">
            <button aria-label="আগের পৃষ্ঠা" disabled={offset === 0 || loading} className="rounded-lg border p-2 disabled:opacity-30" onClick={() => { setOffset(offset - pageSize); setSelectedId(null); }}><ChevronLeft size={17} /></button>
            <span>পৃষ্ঠা {number.format(offset / pageSize + 1)}</span>
            <button aria-label="পরের পৃষ্ঠা" disabled={offset + pageSize >= total || loading} className="rounded-lg border p-2 disabled:opacity-30" onClick={() => { setOffset(offset + pageSize); setSelectedId(null); }}><ChevronRight size={17} /></button>
          </div>
        )}
      </section>
      {selected && (
        <section className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0"><h2 className="break-words text-lg font-bold">{selected.nickname}</h2><p className="break-all text-xs text-slate-600">{selected.id}</p></div>
            <button onClick={() => setSelectedId(null)} aria-label="বিবরণ বন্ধ করুন" className="rounded-lg border p-2"><X size={18} /></button>
          </div>
          <dl className="mt-4 grid grid-cols-3 gap-2 text-center text-xs">
            {[[ 'ব্যালেন্স', selected.balance ], [ 'আয়', selected.total_earned ], [ 'খরচ', selected.total_spent ]].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-slate-100 p-2.5"><dt>{label}</dt><dd className="mt-1 text-base font-bold">{typeof value === 'number' ? number.format(value) : '—'}</dd></div>
            ))}
          </dl>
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
                {activity.transactions.map((transaction) => <li className="flex justify-between gap-2 py-2" key={transaction.id}><span>{date.format(new Date(transaction.created_at))} · {transaction.type}</span><strong>{number.format(transaction.amount)} কয়েন</strong></li>)}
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
