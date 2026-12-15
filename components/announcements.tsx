'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';

const format = new Intl.DateTimeFormat('bn-BD', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Dhaka' });
type Announcement = { id: string; body: string; created_at: string };

export default function Announcements({ audience, publish = false, compact = false }: { audience: 'a' | 'b'; publish?: boolean; compact?: boolean }) {
  const [rows, setRows] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [revision, setRevision] = useState(0);
  const [body, setBody] = useState('');
  const [pending, setPending] = useState<{ id: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const locked = useRef(false);

  useEffect(() => {
    let active = true;
    let request = 0;
    const load = async () => {
      const current = ++request;
      const { data, error } = await supabase.from('group_announcements')
        .select('id, body, created_at').eq('audience', audience)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(50);
      if (!active || current !== request) return;
      setLoading(false);
      setFailed(Boolean(error));
      if (!error) setRows(data ?? []);
    };
    void load();
    const timer = window.setInterval(load, 15000);
    window.addEventListener('focus', load);
    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', load);
    };
  }, [audience, revision]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!publish || !pending || locked.current) return;
    locked.current = true;
    setBusy(true);
    setNotice('');
    try {
      const { error } = await supabase.from('group_announcements').insert({ ...pending, audience });
      if (error && error.code !== '23505') {
        setNotice('প্রকাশ নিশ্চিত করা যায়নি। একই ঘোষণা আবার চেষ্টা করুন।');
        return;
      }
      setNotice('ঘোষণা প্রকাশ হয়েছে।');
      setPending(null);
      setBody('');
      setRevision((value) => value + 1);
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }

  return <section className="space-y-4">
    {publish && <form className="space-y-3 rounded-2xl border bg-white p-4" onSubmit={send}>
      <label className="grid gap-2 font-semibold">ঘোষণার লেখা
        <textarea className="w-full rounded-xl border p-3 font-normal" rows={5} maxLength={2000} value={body}
          readOnly={Boolean(pending)} onChange={(event) => setBody(event.target.value)} />
      </label>
      {pending ? <>
        <p className="text-sm">এই ঘোষণা {audience === 'a' ? 'সব অতিথি' : 'সব শ্রোতা'} দেখতে পাবেন।</p>
        <button type="submit" disabled={busy} className="min-h-11 rounded-lg bg-indigo-900 px-4 text-white">প্রকাশ নিশ্চিত করুন</button>
        <button type="button" disabled={busy} onClick={() => setPending(null)} className="ml-2 min-h-11 px-3">সম্পাদনা</button>
      </> : <button type="button" disabled={!body.trim()} onClick={() => {
        setNotice('');
        setPending({ id: crypto.randomUUID(), body: body.trim() });
      }} className="min-h-11 rounded-lg bg-indigo-900 px-4 text-white disabled:opacity-50">প্রকাশের আগে দেখুন</button>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
    </form>}
    {loading && <p role="status">ঘোষণা লোড হচ্ছে…</p>}
    {failed && <p role="alert">ঘোষণা লোড করা যায়নি। <button className="underline" onClick={() => setRevision((value) => value + 1)}>আবার চেষ্টা করুন</button></p>}
    {!loading && !failed && rows.length === 0 && <p className="rounded-xl border bg-white p-4">এখনো কোনো ঘোষণা নেই।</p>}
    {(compact ? rows.slice(0, 1) : rows).map((row) => <article key={row.id} className="rounded-2xl border bg-white p-4 shadow-sm">
      <time className="text-xs text-slate-600" dateTime={row.created_at}>{format.format(new Date(row.created_at))}</time>
      <p className="mt-2 whitespace-pre-wrap break-words text-slate-900">{row.body}</p>
    </article>)}
  </section>;
}
