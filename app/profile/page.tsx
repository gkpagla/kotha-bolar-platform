'use client';

import { type FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  User, LogOut, Loader2, Save, ShieldCheck, Phone, Globe, FileText, BadgeCheck, KeyRound,
} from 'lucide-react';

import { ProfilePasskeys } from '@/components/profile-passkeys';
import { RequireAuth, TabBar } from '@/components/tab-bar';
import { useAuth } from '@/lib/auth-context';
import { changeAccountPin, supabase } from '@/lib/supabase';

function ProfileContent() {
  const { profile, user, refreshProfile, signOut } = useAuth();
  const router = useRouter();

  const [nickname, setNickname] = useState(profile?.nickname ?? '');
  const [language, setLanguage] = useState(profile?.language ?? 'bn');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [loggingOut, setLoggingOut] = useState(false);

  const [changingPin, setChangingPin] = useState(false);
  const [pinFeedback, setPinFeedback] = useState('');

  async function handlePinChange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user?.email || changingPin) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const next = String(values.get('next') ?? '');
    if (next !== values.get('confirm')) {
      setPinFeedback('নতুন পিন দুটি মিলছে না।');
      return;
    }

    setChangingPin(true);
    setPinFeedback('');
    try {
      const error = await changeAccountPin(user.email, String(values.get('current') ?? ''), next);
      if (!error) form.reset();
      setPinFeedback(error ?? 'পিন পরিবর্তন হয়েছে। পরের লগইনে নতুন পিন ব্যবহার করুন।');
    } catch {
      setPinFeedback('পিন পরিবর্তন করা যায়নি। আবার চেষ্টা করুন।');
    } finally {
      setChangingPin(false);
    }
  }

  const handleSave = async () => {
    if (!profile?.id) return;
    setMsg(null);

    if (nickname.trim().length < 2) {
      setMsg({ ok: false, text: 'ডাকনাম কমপক্ষে ২ অক্ষরের হতে হবে' });
      return;
    }

    setSaving(true);
    const { error } = await supabase
      .from('profiles')
      .update({ nickname: nickname.trim(), language })
      .eq('id', profile.id);
    setSaving(false);

    if (error) {
      setMsg({ ok: false, text: 'সংরক্ষণ করা যায়নি' });
      return;
    }
    await refreshProfile();
    setMsg({ ok: true, text: 'সংরক্ষিত হয়েছে' });
  };

  const handleLogout = async () => {
    setLoggingOut(true);
    if (profile?.id) {
      await supabase
        .from('presence')
        .update({ is_online: false, is_busy: false, last_seen: new Date().toISOString() })
        .eq('user_id', profile.id);
    }
    await signOut();
    router.replace('/login');
  };

  return (
    <main className="mx-auto min-h-screen max-w-md bg-gradient-to-b from-[#F2FAFA] via-[#F7FCFC] to-[#EDF7F6] pb-28 text-slate-800">
      <header className="sticky top-0 z-30 border-b border-teal-100 bg-white/85 backdrop-blur-xl px-5 py-4">
        <div className="max-w-lg mx-auto">
          <h1 className="text-xl font-extrabold text-teal-800">প্রোফাইল</h1>
          <p className="text-xs text-gray-500">আপনার তথ্য ও সেটিংস</p>
        </div>
      </header>

      <div className="max-w-lg mx-auto px-5 pt-6 space-y-5">
        {/* Avatar + name */}
        <section className="flex items-center gap-4 rounded-[30px] bg-gradient-to-br from-[#062C30] to-[#0D4A4E] p-5 text-white shadow-lg">
          <div className="w-16 h-16 rounded-2xl bg-gradient-to-br from-teal-500 to-emerald-400 flex items-center justify-center text-white text-2xl font-extrabold shadow-sm">
            {profile?.nickname?.charAt(0)?.toUpperCase() || <User size={28} />}
          </div>
          <div>
            <p className="text-lg font-bold">{profile?.nickname}</p>
            <p className="text-xs text-teal-100 mt-0.5">
              {profile?.role === 'b' ? 'দল বি — Listener' : 'দল এ — Caller'}
              {profile?.is_verified && (
                <span className="ml-2 inline-flex items-center gap-1 text-green-600 font-bold">
                  <BadgeCheck size={12} /> ভেরিফায়েড
                </span>
              )}
            </p>
          </div>
        </section>

        {/* Edit form */}
        <section className="bg-white/95 rounded-[26px] p-5 border border-teal-100 space-y-4 shadow-sm backdrop-blur-md">
          <div>
            <label htmlFor="nickname" className="text-sm font-medium flex items-center gap-2">
              <FileText size={15} /> ডাকনাম
            </label>
            <input
              id="nickname"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              maxLength={30}
              className="mt-2 w-full rounded-xl border border-teal-100 bg-teal-50/50 px-3 py-2.5 text-sm"
            />
          </div>

          <div>
            <label htmlFor="language" className="text-sm font-medium flex items-center gap-2">
              <Globe size={15} /> ভাষা
            </label>
            <select
              id="language"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="mt-2 w-full rounded-xl border border-teal-100 bg-teal-50/50 px-3 py-2.5 text-sm"
            >
              <option value="bn">বাংলা</option>
              <option value="en">English</option>
            </select>
          </div>

          {msg && (
            <p className={`text-xs ${msg.ok ? 'text-green-600' : 'text-red-500'}`}>{msg.text}</p>
          )}

          <button
            onClick={() => void handleSave()}
            disabled={saving}
            className="w-full rounded-xl bg-teal-700 text-white py-3 text-sm font-bold shadow-sm shadow-teal-900/15 disabled:opacity-50 flex items-center justify-center gap-2"
          >
            {saving ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
            সংরক্ষণ করুন
          </button>
        </section>

        <section id="security-module" className="rounded-[26px] border border-teal-100 bg-white/95 p-5 shadow-sm">
          <h2 className="flex items-center gap-2 font-bold text-teal-950"><KeyRound size={18} /> নিরাপত্তা</h2>
          <details className="mt-3 rounded-2xl border border-teal-100 bg-teal-50/50 p-3">
            <summary className="cursor-pointer text-sm font-semibold">লগইন পিন পরিবর্তন</summary>
            <form onSubmit={handlePinChange} className="mt-3 grid gap-3">
              {[
                { name: 'current', label: 'বর্তমান পিন', autoComplete: 'current-password' },
                { name: 'next', label: 'নতুন পিন', autoComplete: 'new-password' },
                { name: 'confirm', label: 'নতুন পিন আবার লিখুন', autoComplete: 'new-password' },
              ].map(({ name, label, autoComplete }) => (
                <label key={name} className="grid gap-1 text-sm">
                  {label}
                  <input name={name} type="password" inputMode="numeric" autoComplete={autoComplete}
                    required pattern="[0-9]{6}" maxLength={6} className="min-h-11 rounded-xl border border-teal-100 bg-white px-3" />
                </label>
              ))}
              <button type="submit" disabled={changingPin || !user?.email} className="min-h-11 rounded-xl bg-teal-700 px-3 text-sm font-bold text-white disabled:opacity-50">
                {changingPin ? 'পরিবর্তন হচ্ছে…' : 'পিন পরিবর্তন করুন'}
              </button>
              <p role="status" className="text-xs text-teal-950">{pinFeedback}</p>
            </form>
          </details>
          <ProfilePasskeys />
        </section>

        {/* Info */}
        <section className="bg-white/95 rounded-[26px] p-5 border border-teal-100 space-y-3 shadow-sm">
          <div className="flex items-center gap-3">
            <Phone size={18} className="text-teal-700" />
            <div>
              <p className="text-sm font-medium">ফোন নম্বর</p>
              <p className="text-xs text-gray-500">গোপন রাখা হয়েছে — অন্য কেউ দেখতে পাবে না</p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <ShieldCheck size={18} className="text-teal-700" />
            <div>
              <p className="text-sm font-medium">নিরাপদ যোগাযোগ</p>
              <p className="text-xs text-gray-500">আপনার কল এনক্রিপ্টেড চ্যানেলে হয়</p>
            </div>
          </div>
        </section>

        <button
          onClick={() => void handleLogout()}
          disabled={loggingOut}
          className="w-full rounded-xl bg-red-50 text-red-600 border border-red-100 py-3 text-sm font-bold disabled:opacity-50 flex items-center justify-center gap-2"
        >
          {loggingOut ? <Loader2 size={16} className="animate-spin" /> : <LogOut size={16} />}
          বের হয়ে যান
        </button>

        <footer className="text-center pt-2">
          <p className="text-xs text-gray-400">Opurnota © 2026</p>
        </footer>
      </div>

      <nav aria-label="সহায়তা ও তথ্য" className="mx-auto flex max-w-md justify-center gap-5 px-4 pb-24 text-sm text-teal-800"><a href="/about">আমাদের সম্পর্কে</a><a href="/safety">নিরাপত্তা নির্দেশনা</a></nav>
      <TabBar active="profile" />
    </main>
  );
}

export default function ProfilePage() {
  return (
    <RequireAuth>
      <ProfileContent />
    </RequireAuth>
  );
}
