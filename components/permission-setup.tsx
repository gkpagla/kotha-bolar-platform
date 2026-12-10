'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/lib/supabase';
import { registerCallPush, supportsPush, unlockRingtone } from '@/lib/web-push';

export default function PermissionSetup() {
  const { profile } = useAuth();
  const path = usePathname();
  const [permission, setPermission] = useState<NotificationPermission | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushFailed, setPushFailed] = useState(false);
  const [pushReady, setPushReady] = useState(false);
  const [locationBusy, setLocationBusy] = useState(false);
  const [shared, setShared] = useState(false);
  const [dismissedLocation, setDismissedLocation] = useState(false);
  const [message, setMessage] = useState('');
  const id = profile?.id;
  const role = profile?.role;

  useEffect(() => {
    setDismissed(false);
    setPushFailed(false);
    setPushReady(false);
    if (!id || !supportsPush()) {
      setPermission(null);
      return;
    }
    setPermission(Notification.permission);
    let active = true;
    if (Notification.permission === 'granted') {
      void registerCallPush().catch(() => false).then((ready) => {
        if (active) { setPushReady(ready); setPushFailed(!ready); }
      });
    }
    return () => { active = false; };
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
      setPushReady(ready);
    } catch {
      setPushFailed(true);
      setPushReady(false);
    } finally {
      setPermission(Notification.permission);
      setPushBusy(false);
    }
  }

  function shareLocation() {
    if (!id || locationBusy) return;
    if (!navigator.geolocation) {
      setMessage('এই ব্রাউজারে লোকেশন সুবিধা নেই। অন্য ফিচার ব্যবহার করতে পারবেন।');
      return;
    }
    setLocationBusy(true);
    setMessage('');
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      try {
        const { error } = await supabase.from('listener_work_location').upsert({
          user_id: id,
          latitude: Math.round(coords.latitude * 100) / 100,
          longitude: Math.round(coords.longitude * 100) / 100,
          shared_at: new Date().toISOString(),
        });
        if (error) throw error;
        setShared(true);
        setMessage('আনুমানিক লোকেশন সংরক্ষিত হয়েছে। শুধু অ্যাডমিন এটি দেখতে পারবেন।');
      } catch (error) {
        console.error('Listener location save failed:', error);
        setMessage('লোকেশন পাওয়া গেছে, কিন্তু সংরক্ষণ হয়নি। আবার চেষ্টা করুন।');
      } finally {
        setLocationBusy(false);
      }
    }, (error) => {
      setLocationBusy(false);
      setMessage(error.code === error.PERMISSION_DENIED
        ? 'লোকেশন অনুমতি পাওয়া যায়নি। অনুমতি ছাড়া অন্য ফিচার ব্যবহার করতে পারবেন।'
        : 'লোকেশন পাওয়া যায়নি। আবার চেষ্টা করুন, অথবা এড়িয়ে যান।');
    }, { timeout: 12000, maximumAge: 300000 });
  }

  const showPush = Boolean(id) && role !== 'b' && permission !== null && (permission !== 'granted' || pushFailed) && !dismissed;
  const showCallPush = role === 'b' && path === '/home/b' && permission !== null;
  const showLocation = role === 'b' && !shared && !dismissedLocation;
  if (!showPush && !showCallPush && !showLocation && !message) return null;
  return <aside className="mx-auto max-w-lg space-y-2 px-4 pt-3">
    {showCallPush && <section className="rounded-xl border border-teal-100 bg-white/95 px-3 py-2 text-xs text-teal-950">
      {pushReady ? <p role="status" className="font-semibold">✓ কলের নোটিফিকেশন চালু আছে</p> : <>
        <button type="button" disabled={pushBusy} onClick={() => void enablePush()}
          className="min-h-9 rounded-lg bg-teal-700 px-2.5 font-bold text-white disabled:opacity-50">
          {pushBusy ? 'সেটআপ হচ্ছে…' : permission === 'denied' ? 'অনুমতি আবার যাচাই করুন' : 'কলের নোটিফিকেশন চালু করুন'}
        </button>
        {permission === 'denied' && <p className="mt-1">সাইট সেটিংসে নোটিফিকেশনের অনুমতি দিয়ে এখানে আবার যাচাই করুন।</p>}
        {pushFailed && permission === 'granted' && <p role="status" className="mt-1 text-rose-800">সেটআপ সম্পূর্ণ হয়নি। আবার চেষ্টা করুন।</p>}
      </>}
    </section>}
    {showPush && <div className="fixed inset-0 z-[85] grid place-items-center bg-black/60 p-4">
      <section role="dialog" aria-modal="true" aria-labelledby="push-reminder-title" className="w-full max-w-sm rounded-[26px] border border-teal-100 bg-white/95 p-5 text-slate-900 shadow-[0_18px_48px_rgba(6,44,48,0.18)] backdrop-blur-xl">
        <h2 id="push-reminder-title" className="text-lg font-bold">নোটিফিকেশন চালু করুন</h2>
        <p className="mt-2 text-sm">{role === 'b'
          ? 'পেজ বন্ধ থাকলেও কলের খবর পান, দ্রুত কল ধরুন এবং আয়ের সুযোগ বাড়ান।'
          : 'নতুন কল ও লাইভ চ্যাটের খবর দ্রুত পেতে নোটিফিকেশন চালু করুন।'}</p>
        <p className="mt-2 text-sm text-slate-600">নোটিফিকেশন শুধু কল ও লাইভ চ্যাটের খবর পাঠাতে ব্যবহার হবে। আপনার ফোন নম্বর বা লোকেশন অন্য ব্যবহারকারীর সঙ্গে শেয়ার হবে না। অনুমতি দেওয়া ঐচ্ছিক।</p>
        {permission === 'denied' && <p className="mt-3 rounded-lg bg-slate-100 p-3 text-sm">
          ঠিকানার পাশে সাইট সেটিংস আইকনে চাপুন। তারপর <strong>Permissions → Notifications → Allow</strong> বেছে নিয়ে এখানে ফিরে আসুন।
        </p>}
        {pushFailed && permission !== 'denied' && <p role="status" className="mt-2 text-sm text-rose-800">সেটআপ সম্পূর্ণ হয়নি। আবার চেষ্টা করুন।</p>}
        <div className="mt-4 flex justify-end gap-3">
          <button type="button" disabled={pushBusy} className="min-h-11 px-3" onClick={() => setDismissed(true)}>পরে</button>
          <button type="button" disabled={pushBusy} className="min-h-11 rounded-xl bg-teal-700 px-3 font-bold text-white disabled:opacity-50"
            onClick={() => void enablePush()}>{pushBusy ? 'অপেক্ষা করুন…' : permission === 'denied' ? 'আবার যাচাই করুন' : 'চালু করুন'}</button>
        </div>
      </section>
    </div>}
    {showLocation && <section className="rounded-2xl border border-teal-100 bg-white/95 p-3 text-sm shadow-sm">
      <p>কাজের এলাকা অ্যাডমিনকে জানাতে আনুমানিক লোকেশন শেয়ার করতে পারেন। এটি প্রায় ১ কিমি পর্যন্ত গোল করা হবে এবং শুধু অ্যাডমিন দেখবেন। অনুমতি ঐচ্ছিক; না দিলেও সব ফিচার ব্যবহার করতে পারবেন।</p>
      <div className="mt-2 flex gap-3">
        <button disabled={locationBusy} className="font-bold text-teal-700 disabled:opacity-50" onClick={shareLocation}>{locationBusy ? 'অপেক্ষা করুন…' : 'লোকেশন শেয়ার করুন'}</button>
        <button onClick={() => setDismissedLocation(true)}>এড়িয়ে যান</button>
      </div>
    </section>}
    {message && <p role="status" className="text-sm">{message} <button onClick={() => setMessage('')} aria-label="বার্তা বন্ধ করুন">×</button></p>}
  </aside>;
}
