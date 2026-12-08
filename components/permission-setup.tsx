'use client';

import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/lib/supabase';
import { registerCallPush, supportsPush, unlockRingtone } from '@/lib/web-push';

export default function PermissionSetup() {
  const { profile } = useAuth();
  const pathname = usePathname();
  const [permission, setPermission] = useState<NotificationPermission | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [shared, setShared] = useState(false);
  const [dismissedLocation, setDismissedLocation] = useState(false);
  const [message, setMessage] = useState('');
  const id = profile?.id;
  const role = profile?.role;

  useEffect(() => {
    if (!supportsPush()) return;
    setPermission(Notification.permission);
    if (id && Notification.permission === 'granted') void registerCallPush().catch(() => false);
  }, [id]);

  useEffect(() => {
    if (!id || role !== 'b') return;
    let active = true;
    void supabase.from('listener_work_location').select('user_id').eq('user_id', id).maybeSingle()
      .then(({ data }) => { if (active) setShared(Boolean(data)); });
    return () => { active = false; };
  }, [id, role]);

  async function enablePush() {
    unlockRingtone();
    try {
      if (!id) {
        await Notification.requestPermission();
        return;
      }
      const ready = await registerCallPush(true);
      if (!ready) setMessage('নোটিফিকেশন চালু হয়নি। ব্রাউজারের অনুমতি দেখে আবার চেষ্টা করুন।');
    } catch {
      setMessage('নোটিফিকেশন চালু হয়নি। আবার চেষ্টা করুন।');
    } finally {
      setPermission(Notification.permission);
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

  const showPush = pathname !== '/home/b' && permission !== null && permission !== 'granted' && !dismissed;
  const showLocation = role === 'b' && !shared && !dismissedLocation;
  if (!showPush && !showLocation && !message) return null;
  return <aside className="mx-auto max-w-lg space-y-2 px-4 pt-3">
    {showPush && <section className="rounded-xl border bg-white p-3 text-sm">
      <p>{permission === 'denied'
        ? 'ব্রাউজারের সাইট সেটিংস থেকে Notifications অনুমতি দিন। শ্রোতা অনলাইন হতে কলের অনুমতি প্রয়োজন।'
        : 'কল এবং লাইভ চ্যাটের বার্তা পেতে নোটিফিকেশন চালু করুন।'}</p>
      <div className="mt-2 flex gap-3">
        {permission !== 'denied' && <button className="font-bold text-indigo-700" onClick={() => void enablePush()}>অনুমতি দিন</button>}
        <button onClick={() => setDismissed(true)}>পরে</button>
      </div>
    </section>}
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
