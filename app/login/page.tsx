'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Loader2, MessageCircle, Eye, EyeOff } from 'lucide-react';
import { supabase, isSupabaseConfigured, phoneToEmail, pinToPassword, PHONE_REGEX, PIN_REGEX } from '@/lib/supabase';
import { useAuth } from '@/lib/auth-context';

export default function LoginPage() {
  const router = useRouter();
  const { session, profile, loading: authLoading } = useAuth();
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loginMode, setLoginMode] = useState<'email' | 'phone'>('email');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const phoneValid = PHONE_REGEX.test(phone);
  const pinValid = PIN_REGEX.test(pin);

  useEffect(() => {
    if (!authLoading && session && profile) {
      if (profile.role === 'admin') router.replace('/admin');
      else void supabase.auth.signOut();
    }
  }, [authLoading, session, profile, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (loginMode === 'phone' && !phoneValid) {
      setError('সঠিক ১১ ডিজিটের ফোন নম্বর দিন (01 দিয়ে শুরু)');
      return;
    }
    if (loginMode === 'phone' && !pinValid) {
      setError('পিন অবশ্যই ৬ ডিজিটের হতে হবে');
      return;
    }

    if (!isSupabaseConfigured) {
      setError('Supabase সংযোগ এখনো সেট করা হয়নি। হোস্টিং Environment Variables-এ NEXT_PUBLIC_SUPABASE_URL এবং NEXT_PUBLIC_SUPABASE_ANON_KEY যোগ করুন।');
      return;
    }

    setSubmitting(true);
    try {
    const passwordValue = loginMode === 'phone' ? await pinToPassword(phone, pin) : password;
    if (loginMode === 'email' && (!email.trim() || !passwordValue)) {
      setError('ইমেইল ও পাসওয়ার্ড দিন');
      setSubmitting(false);
      return;
    }
    const { error: authError } = await supabase.auth.signInWithPassword({
      email: loginMode === 'phone' ? phoneToEmail(phone) : email.trim(),
      password: passwordValue,
    });

    if (authError) {
      setError(
        /invalid login credentials/i.test(authError.message)
          ? 'ফোন নম্বর বা পিন সঠিক নয়'
          : authError.message || 'লগইন ব্যর্থ হয়েছে।',
      );
      setSubmitting(false);
      return;
    }

    const { data } = await supabase
      .from('profiles')
      .select('role')
      .eq('id', (await supabase.auth.getUser()).data.user?.id ?? '')
      .maybeSingle();

    if (data?.role !== 'admin') { await supabase.auth.signOut(); setError('শুধু অ্যাডমিন প্রবেশ করতে পারবেন'); setSubmitting(false); return; }
    router.replace('/admin');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'লগইন ব্যর্থ হয়েছে। আবার চেষ্টা করুন।');
      setSubmitting(false);
    }
  };

  if (authLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-white px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary shadow-lg shadow-primary/30">
            <MessageCircle className="h-8 w-8 text-primary-foreground" />
          </div>
          <h1 className="text-2xl font-bold text-foreground">অপূর্নতা অ্যাডমিন</h1>
          <p className="mt-1 text-sm text-muted-foreground">আপনার একাউন্টে লগইন করুন</p>
        </div>

        <Card className="border-none shadow-md shadow-black/5">
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <p className="text-base font-semibold">লগইন</p>
              <button type="button" className="text-xs font-semibold text-primary" onClick={() => { setLoginMode((mode) => mode === 'email' ? 'phone' : 'email'); setError(null); }}>
                {loginMode === 'email' ? 'ফোন/PIN ব্যবহার করুন' : 'ইমেইল ব্যবহার করুন'}
              </button>
            </div>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
              {loginMode === 'email' ? <>
                <div className="space-y-2">
                  <label htmlFor="email" className="text-sm font-medium">ইমেইল</label>
                  <Input id="email" type="email" autoComplete="email" placeholder="admin@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className="h-12 text-base" />
                </div>
                <div className="space-y-2">
                  <label htmlFor="password" className="text-sm font-medium">পাসওয়ার্ড</label>
                  <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} className="h-12 text-base" />
                </div>
              </> : <>
              <div className="space-y-2">
                <label htmlFor="phone" className="text-sm font-medium">
                  ফোন নম্বর
                </label>
                <Input
                  id="phone"
                  type="tel"
                  inputMode="numeric"
                  autoComplete="tel"
                  placeholder="01712345678"
                  maxLength={11}
                  value={phone}
                  onChange={(e) => setPhone(e.target.value.replace(/\D/g, ''))}
                  className="h-12 text-base"
                />
              </div>

              <div className="space-y-2">
                <label htmlFor="pin" className="text-sm font-medium">
                  পিন (৬ ডিজিট)
                </label>
                <div className="relative">
                  <Input
                    id="pin"
                    type={showPin ? 'text' : 'password'}
                    inputMode="numeric"
                    autoComplete="current-password"
                    placeholder="••••••"
                    maxLength={6}
                    value={pin}
                    onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
                    className="h-12 pr-11 text-base tracking-widest"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPin((v) => !v)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                    aria-label={showPin ? 'পিন লুকান' : 'পিন দেখান'}
                  >
                    {showPin ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>
              </>}

              {error && (
                <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {error}
                </p>
              )}

              <Button
                type="submit"
                disabled={submitting}
                className="h-12 w-full text-base font-semibold"
              >
                {submitting ? <Loader2 className="h-5 w-5 animate-spin" /> : 'লগইন করুন'}
              </Button>
            </form>

            
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
