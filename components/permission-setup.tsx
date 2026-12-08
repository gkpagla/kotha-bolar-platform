'use client';

import { useEffect, useState } from 'react';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/lib/supabase';
import { registerCallPush, supportsPush, unlockRingtone } from '@/lib/web-push';

export default function PermissionSetup() {
  const { profile } = useAuth();
  const [permission, setPermission] = useState<NotificationPermission | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushFailed, setPushFailed] = useState(false);
  const [shared, setShared] = useState(false);
  const [dismissedLocation, setDismissedLocation] = useState(false);
  const [message, setMessage] = useState('');
  const id = profile?.id;
  const role = profile?.role;

  useEffect(() => {
    setDismissed(false);
    setPushFailed(false);
    if (!id || !supportsPush()) {
      setPermission(null);
      return;
    }
    setPermission(Notification.permission);
    if (Notification.permission === 'granted') void registerCallPush().catch(() => false);
  }, [id]);

  useEffect(() => {
    if (!id || role !== 'b') return;
    let active = true;
    void supabase.from('listener_work_location').select('user_id').eq('user_id', id).maybeSingle()
      .then(({ data }) => { if (active) setShared(Boolean(data)); });
    return () => { active = false; };
  }, [id, role]);

  async function enablePush() {
    if (!id || pushBusy) return;
    setPushBusy(true);
    setPushFailed(false);
    unlockRingtone();
    try {
      const ready = await registerCallPush(true);
      setPushFailed(!ready);
    } catch {
      setPushFailed(true);
    } finally {
      setPermission(Notification.permission);
      setPushBusy(false);
    }
  }

  function shareLocation() {
    if (!id || !navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      const { error } = await supabase.from('listener_work_location').upsert({
        user_id: id,
        latitude: Math.round(coords.latitude * 100) / 100,
        longitude: Math.round(coords.longitude * 100) / 100,
        shared_at: new Date().toISOString(),
      });
      setShared(!error);
      setMessage(error ? 'লোকেশন সংরক্ষণ হয়নি।' : 'কাজের আনুমানিক লোকেশন শেয়ার হয়েছে।');
    }, () => setMessage('লোকেশন শেয়ার করা হয়নি। অন্য ফিচার ব্যবহার করতে পারবেন।'), { timeout: 8000 });
  }

  const showPush = Boolean(id) && permission !== null && (permission !== 'granted' || pushFailed) && !dismissed;
  const showLocation = role === 'b' && !shared && !dismissedLocation;
  if (!showPush && !showLocation && !message) return null;
  return <aside className="mx-auto max-w-lg space-y-2 px-4 pt-3">
    {showPush && <div className="fixed inset-0 z-[85] grid place-items-center bg-black/60 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="push-reminder-title" className="w-full max-w-sm rounded-2xl bg-white p-5 text-slate-900">
        <h2 id="push-reminder-title" className="text-lg font-bold">নোটিফিকেশন চালু করুন</h2>
        <p className="mt-2 text-sm">{role === 'b'
          ? 'পেজের বাইরেও কল ধরুন, আয়ের সুযোগ মিস করবেন না।'
          : 'নতুন লাইভ চ্যাট বার্তার খবর সঙ্গে সঙ্গে পান।'}</p>
        {permission === 'denied' && <p className="mt-3 rounded-lg bg-slate-100 p-3 text-sm">
          ঠিকানার পাশে সাইট সেটিংস আইকনে চাপুন। তারপর <strong>Permissions → Notifications → Allow</strong> বেছে নিয়ে এখানে ফিরে আসুন।
        </p>}
        {pushFailed && permission !== 'denied' && <p role="status" className="mt-2 text-sm text-rose-800">সেটআপ সম্পূর্ণ হয়নি। আবার চেষ্টা করুন।</p>}
        <div className="mt-4 flex justify-end gap-3">
          <button type="button" disabled={pushBusy} className="min-h-11 px-3" onClick={() => setDismissed(true)}>পরে</button>
          <button type="button" disabled={pushBusy} className="min-h-11 rounded-lg bg-indigo-700 px-3 font-bold text-white disabled:opacity-50"
            onClick={() => void enablePush()}>{pushBusy ? 'অপেক্ষা করুন…' : permission === 'denied' ? 'আবার যাচাই করুন' : 'চালু করুন'}</button>
        </div>
      </section>
    </div>}
    {showLocation && <section className="rounded-xl border bg-white p-3 text-sm">
      <p>কোন এলাকা থেকে কাজ করছেন তা অ্যাডমিনকে জানাতে চাইলে আনুমানিক লোকেশন শেয়ার করুন।</p>
      <div className="mt-2 flex gap-3">
        <button className="font-bold text-indigo-700" onClick={shareLocation}>লোকেশন শেয়ার করুন</button>
        <button onClick={() => setDismissedLocation(true)}>এড়িয়ে যান</button>
      </div>
    </section>}
    {message && <p role="status" className="text-sm">{message} <button onClick={() => setMessage('')} aria-label="বার্তা বন্ধ করুন">×</button></p>}
  </aside>;
}
