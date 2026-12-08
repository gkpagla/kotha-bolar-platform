'use client';

import { useEffect, useState } from 'react';
import { Fingerprint } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { usePasskeys } from '@/lib/use-passkeys';

type DevicePasskey = { id: string; friendly_name?: string; created_at: string };

export function ProfilePasskeys() {
  const available = usePasskeys();
  const [keys, setKeys] = useState<DevicePasskey[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');

  async function load() {
    const result = await supabase.auth.passkey.list();
    if (result.error) throw result.error;
    setKeys(result.data);
  }

  useEffect(() => {
    if (!available) return;
    void load().catch(() => setFeedback('পাসকির তালিকা লোড হয়নি।'));
  }, [available]);

  async function change(passkeyId?: string) {
    setBusy(true);
    setFeedback('');
    try {
      const result = passkeyId
        ? await supabase.auth.passkey.delete({ passkeyId })
        : await supabase.auth.registerPasskey();
      if (result.error) throw result.error;

      try {
        await load();
        setFeedback(passkeyId ? 'পাসকি সরানো হয়েছে।' : 'পাসকি যোগ হয়েছে।');
      } catch {
        setFeedback('পরিবর্তন হয়েছে। তালিকা দেখতে পেজ রিফ্রেশ করুন।');
      }
    } catch {
      setFeedback('পাসকি পরিবর্তন করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setBusy(false);
    }
  }

  if (!available) return null;

  return (
    <div className="mt-3 rounded-2xl border border-teal-100 bg-teal-50/50 p-3">
      <h3 className="flex items-center gap-2 text-sm font-bold"><Fingerprint size={18} /> পাসকি</h3>
      <p className="mt-1 text-xs text-slate-600">পরেরবার আঙুলের ছাপ, মুখ বা ডিভাইসের স্ক্রিন লক দিয়ে লগইন করতে পাসকি যোগ করুন।</p>
      {keys && keys.length > 0 && (
        <ul className="mt-2 divide-y divide-teal-100">
          {keys.map(key => (
            <li key={key.id} className="flex items-center justify-between gap-2 py-2 text-sm">
              <span>{key.friendly_name || 'পাসকি'} · {new Date(key.created_at).toLocaleDateString('bn-BD')}</span>
              <button type="button" disabled={busy} className="min-h-10 shrink-0 rounded-lg px-2 text-rose-700 disabled:opacity-50"
                onClick={() => { if (window.confirm('এই পাসকি সরাবেন?')) void change(key.id); }}>সরান</button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" disabled={busy} className="mt-3 min-h-11 w-full rounded-xl bg-teal-700 px-3 text-sm font-bold text-white disabled:opacity-50"
        onClick={() => void change()}>{busy ? 'অপেক্ষা করুন…' : 'পাসকি যোগ করুন'}</button>
      <p role="status" className="mt-2 text-xs text-teal-950">{feedback}</p>
    </div>
  );
}
