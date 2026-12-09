'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import Image from 'next/image';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/lib/supabase';

export default function AdminLoginPage() {
  const router = useRouter();
  const { session, profile, loading } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [factorId, setFactorId] = useState<string | null>(null);
  const [pendingFactorId, setPendingFactorId] = useState('');
  const [setup, setSetup] = useState<{ id: string; secret: string } | null>(null);
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!session || !profile || profile.id !== session.user.id) return;
    if (profile.role !== 'admin') {
      setError('শুধু অ্যাডমিন প্রবেশ করতে পারবেন।');
      void supabase.auth.signOut({ scope: 'local' });
      return;
    }

    let active = true;
    const check = async () => {
      const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
      if (!active) return;
      if (error) {
        setError('দ্বিতীয় ধাপের অবস্থা যাচাই করা যায়নি।');
        return;
      }
      if (data.currentLevel === 'aal2') {
        router.replace('/admin');
        return;
      }
      const factors = await supabase.auth.mfa.listFactors();
      if (!active) return;
      if (factors.error) setError('অথেন্টিকেটর লোড করা যায়নি।');
      else {
        setFactorId(factors.data.totp[0]?.id ?? '');
        setPendingFactorId(factors.data.all.find(
          (factor) => factor.factor_type === 'totp' && factor.status === 'unverified',
        )?.id ?? '');
      }
    };
    void check();
    return () => { active = false; };
  }, [profile, session, router]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setWorking(true);
    setError('');
    setNotice('');
    const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
    setPassword('');
    setWorking(false);
    if (error) setError('ইমেইল বা পাসওয়ার্ড যাচাই করা যায়নি।');
  }

  async function requestPasswordLink() {
    setWorking(true);
    setError('');
    setNotice('');
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), {
      redirectTo: window.location.origin + '/login',
    });
    setWorking(false);
    if (error) setError('পাসওয়ার্ড সেট করার লিংক পাঠানো যায়নি।');
    else setNotice('অ্যাকাউন্ট থাকলে পাসওয়ার্ড সেট করার লিংক ইমেইলে যাবে।');
  }

  async function enroll() {
    setWorking(true);
    setError('');
    const factors = await supabase.auth.mfa.listFactors();
    if (factors.error) {
      setWorking(false);
      setError('অথেন্টিকেটর লোড করা যায়নি। আবার চেষ্টা করুন।');
      return;
    }
    const verified = factors.data.totp[0];
    if (verified) {
      setFactorId(verified.id);
      setWorking(false);
      return;
    }
    const unfinished = factors.data.all.find(
      (factor) => factor.id === pendingFactorId && factor.factor_type === 'totp' && factor.status === 'unverified',
    );
    if (unfinished) {
      const { error } = await supabase.auth.mfa.unenroll({ factorId: unfinished.id });
      if (error) {
        setWorking(false);
        setError('অসম্পূর্ণ সেটআপ রিসেট করা যায়নি। আবার চেষ্টা করুন।');
        return;
      }
      setPendingFactorId('');
      setCode('');
    }

    const result = await supabase.auth.mfa.enroll({ factorType: 'totp', issuer: 'Opurnota Admin' });
    setWorking(false);
    if (result.error) {
      if (result.error.code === 'mfa_factor_name_conflict') {
        const updated = await supabase.auth.mfa.listFactors();
        setPendingFactorId(updated.data?.all.find(
          (factor) => factor.factor_type === 'totp' && factor.status === 'unverified',
        )?.id ?? '');
        setError('একটি সেটআপ আগে শুরু হয়েছিল। আগের কোড দিন অথবা নতুন সেটআপ শুরু করুন।');
      } else setError('অথেন্টিকেটর সেটআপ শুরু করা যায়নি।');
    }
    else setSetup({ id: result.data.id, secret: result.data.totp.secret });
  }

  async function verify(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const id = setup?.id || factorId || pendingFactorId;
    if (!id) return;
    setWorking(true);
    setError('');
    const { error } = await supabase.auth.mfa.challengeAndVerify({ factorId: id, code });
    setWorking(false);
    if (error) setError('কোডটি যাচাই হয়নি। নতুন কোড দিয়ে আবার চেষ্টা করুন।');
    else router.replace('/admin');
  }

  async function switchAccount() {
    await supabase.auth.signOut({ scope: 'local' });
    setSetup(null);
    setFactorId(null);
    setPendingFactorId('');
    setCode('');
  }

  return (
    <main className="mx-auto grid min-h-screen max-w-md content-center gap-5 px-5 py-10">
      <header className="flex items-center gap-2">
        <Image src="/opurnota-logo.webp" alt="" width={24} height={24} className="shrink-0 rounded" />
        <h1 className="text-xl font-bold">অপূর্নতা অ্যাডমিন প্রবেশ</h1>
      </header>
      {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
      {notice && <p role="status" className="text-sm">{notice}</p>}
      {loading || (session && profile?.id !== session.user.id) ? (
        <p role="status">অ্যাকাউন্ট যাচাই হচ্ছে…</p>
      ) : !session ? (
        <form onSubmit={signIn} className="grid gap-3">
          <label className="grid gap-1">ইমেইল
            <Input type="email" autoComplete="username" value={email} onChange={event => setEmail(event.target.value)} required />
          </label>
          <label className="grid gap-1">পাসওয়ার্ড
            <Input type="password" autoComplete="current-password" value={password} onChange={event => setPassword(event.target.value)} required />
          </label>
          <Button type="submit" disabled={working}>প্রবেশ করুন</Button>
          <Button type="button" variant="outline" disabled={working || !email.includes('@')} onClick={() => void requestPasswordLink()}>
            পাসওয়ার্ড সেট করার লিংক পাঠান
          </Button>
        </form>
      ) : profile?.role === 'admin' && (
        <>
          {factorId === null && !error && <p role="status">দ্বিতীয় ধাপ যাচাই হচ্ছে…</p>}
          {factorId === '' && !setup && (
            <Button disabled={working} onClick={() => void enroll()}>
              {pendingFactorId ? 'নতুন সেটআপ শুরু করুন' : 'অথেন্টিকেটর সেটআপ করুন'}
            </Button>
          )}
          {pendingFactorId && !factorId && !setup && (
            <p className="text-sm">আগের সেটআপ কী অ্যাপে যোগ করে থাকলে সেই কোড দিন। কীটি না থাকলে নতুন সেটআপ শুরু করুন।</p>
          )}
          {(factorId || pendingFactorId || setup) && (
            <form onSubmit={verify} className="grid gap-3">
              {setup && <p className="break-all text-sm">
                অথেন্টিকেটর অ্যাপে সময়ভিত্তিক অ্যাকাউন্ট যোগ করে এই সেটআপ কী দিন। <code className="select-all font-semibold">{setup.secret}</code>
              </p>}
              <label className="grid gap-1">অথেন্টিকেটরের ছয় ডিজিটের কোড
                <Input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code}
                  onChange={event => setCode(event.target.value.replace(/\D/g, ''))} required />
              </label>
              <Button disabled={working || code.length !== 6}>কোড যাচাই করুন</Button>
            </form>
          )}
          <Button type="button" variant="outline" onClick={() => void switchAccount()}>অন্য অ্যাকাউন্ট ব্যবহার করুন</Button>
        </>
      )}
    </main>
  );
}
