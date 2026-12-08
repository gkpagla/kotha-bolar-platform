'use client';

import { useRef, useState, type FormEvent } from 'react';
import { supabase } from '@/lib/supabase';

const number = new Intl.NumberFormat('bn-BD');
const groups = { a: 'গ্রুপ A · গ্রাহক', b: 'গ্রুপ B · শ্রোতা' };
type Group = keyof typeof groups;
type Preview = { group: Group; body: string; count: number; id: string };

export default function AdminGroupMessage() {
  const [group, setGroup] = useState<Group | ''>('');
  const [body, setBody] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const lock = useRef(false);

  async function prepare(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || !group || !body.trim()) return;
    lock.current = true;
    setBusy(true);
    setStatus('');
    try {
      const { data, error } = await supabase.rpc('admin_group_message', { p_group: group });
      if (error || typeof data !== 'number') setStatus('প্রাপকের সংখ্যা যাচাই করা যায়নি। আবার চেষ্টা করুন।');
      else if (data === 0) setStatus('এই গ্রুপে বার্তা পাঠানোর মতো কোনো সদস্য নেই।');
      else setPreview({ group, body: body.trim(), count: data, id: crypto.randomUUID() });
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  async function send() {
    if (!preview || lock.current) return;
    lock.current = true;
    setBusy(true);
    setStatus('');
    try {
      const { data, error } = await supabase.rpc('admin_group_message', {
        p_group: preview.group, p_id: preview.id, p_body: preview.body, p_expected: preview.count,
      });
      if (error?.message === 'Recipient count changed') {
        setPreview(null);
        setStatus('প্রাপকের সংখ্যা বদলেছে। আবার যাচাই করুন।');
      } else if (error || typeof data !== 'number') {
        setStatus('পাঠানোর ফল নিশ্চিত করা যায়নি। এই একই বার্তা থেকে আবার চেষ্টা করুন।');
      } else {
        setStatus(`${number.format(data)} জনের লাইভ চ্যাটে বার্তা পাঠানো হয়েছে।`);
        setPreview(null);
        setBody('');
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  return <section className="max-w-2xl space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-6">
    <p className="text-sm text-slate-600">বার্তাটি নির্বাচিত গ্রুপের প্রত্যেক যোগ্য সদস্যের ব্যক্তিগত লাইভ চ্যাটে যাবে। ব্লক বা বন্ধ অ্যাকাউন্ট বাদ থাকবে।</p>
    {preview ? <div className="space-y-3 rounded-xl border border-indigo-200 bg-indigo-50 p-4">
      <h2 className="font-bold">{groups[preview.group]} · {number.format(preview.count)} জন</h2>
      <p className="whitespace-pre-wrap break-words rounded-lg bg-white p-3 text-sm">{preview.body}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy} onClick={() => void send()} className="min-h-11 rounded-lg bg-indigo-800 px-4 text-sm font-bold text-white disabled:opacity-50">{busy ? 'পাঠানো হচ্ছে…' : 'নিশ্চিত করে পাঠান'}</button>
        <button type="button" disabled={busy} onClick={() => { setPreview(null); setStatus(''); }} className="min-h-11 rounded-lg border px-4 text-sm">সম্পাদনা করুন</button>
      </div>
    </div> : <form onSubmit={(event) => void prepare(event)} className="space-y-4">
      <label className="grid gap-1 text-sm font-semibold">প্রাপকের গ্রুপ
        <select required value={group} disabled={busy} onChange={(event) => setGroup(event.target.value as Group | '')} className="min-h-11 rounded-lg border bg-white px-3">
          <option value="">গ্রুপ বেছে নিন</option><option value="a">{groups.a}</option><option value="b">{groups.b}</option>
        </select>
      </label>
      <label className="grid gap-1 text-sm font-semibold">বার্তা
        <textarea required rows={5} maxLength={1000} value={body} disabled={busy} onChange={(event) => setBody(event.target.value)} className="rounded-lg border p-3" />
        <span className="text-xs font-normal text-slate-600">{number.format(body.length)} / ১,০০০</span>
      </label>
      <button type="submit" disabled={busy || !group || !body.trim()} className="min-h-11 rounded-lg bg-indigo-800 px-4 text-sm font-bold text-white disabled:opacity-50">{busy ? 'যাচাই হচ্ছে…' : 'প্রাপক ও বার্তা যাচাই করুন'}</button>
    </form>}
    {status && <p role="status" className="rounded-lg bg-slate-100 p-3 text-sm">{status}</p>}
  </section>;
}
