'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Loader2, Eye, EyeOff } from 'lucide-react';
import Image from 'next/image';
import { supabase, isSupabaseConfigured, phoneToEmail, pinToPassword, PHONE_REGEX, PIN_REGEX } from '@/lib/supabase';
import { usePasskeys } from '@/lib/use-passkeys';
import { useAuth } from '@/lib/auth-context';

export default function LoginPage() {
  const router = useRouter();
  const { session, profile, loading: authLoading } = useAuth();
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const passkeysAvailable = usePasskeys();
  const [usingPasskey, setUsingPasskey] = useState(false);

  async function loginWithPasskey() {
    setUsingPasskey(true);
    setError(null);
    try {
      const result = await supabase.auth.signInWithPasskey();
      if (result.error || !result.data?.session) {
        setError('পাসকি দিয়ে লগইন হয়নি। আবার চেষ্টা করুন অথবা পিন ব্যবহার করুন।');
      }
    } catch {
      setError('পাসকি দিয়ে লগইন হয়নি। আবার চেষ্টা করুন অথবা পিন ব্যবহার করুন।');
    } finally {
      setUsingPasskey(false);
    }
  }

  const phoneValid = PHONE_REGEX.test(phone);
  const pinValid = PIN_REGEX.test(pin);

  useEffect(() => {
    if (!authLoading && session && profile) {
      router.replace(profile.role === 'b' ? '/home/b' : '/home/a');
    }
  }, [authLoading, session, profile, router]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!phoneValid) {
      setError('সঠিক ১১ ডিজিটের ফোন নম্বর দিন (01 দিয়ে শুরু)');
      return;
    }
    if (!pinValid) {
      setError('পিন অবশ্যই ৬ ডিজিটের হতে হবে');
      return;
    }

    if (!isSupabaseConfigured) {
      setError('Supabase সংযোগ এখনো সেট করা হয়নি। হোস্টিং Environment Variables-এ NEXT_PUBLIC_SUPABASE_URL এবং NEXT_PUBLIC_SUPABASE_ANON_KEY যোগ করুন।');
      return;
    }

    setSubmitting(true);
    try {
    const password = await pinToPassword(phone, pin);
    const { error: authError } = await supabase.auth.signInWithPassword({
      email: phoneToEmail(phone),
      password,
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

    router.replace(data?.role === 'b' ? '/home/b' : '/home/a');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'লগইন ব্যর্থ হয়েছে। আবার চেষ্টা করুন।');
      setSubmitting(false);
    }
  };

  if (authLoading) {
    return (
      <div className="serene-app flex min-h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <main className="serene-app flex min-h-screen flex-col items-center justify-center px-4">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary shadow-lg shadow-primary/30">
            <Image src="/opurnota-logo.webp" alt="" width={64} height={64} className="rounded-2xl" />
          </div>
          <h1 className="text-2xl font-bold text-foreground">অপূর্নতা</h1>
          <p className="mt-1 text-sm text-muted-foreground">আপনার একাউন্টে লগইন করুন</p>
        </div>

        <div className="mb-4 flex justify-center gap-4 text-sm text-teal-800"><Link href="/about">আমাদের সম্পর্কে</Link><Link href="/safety">নিরাপত্তা</Link></div>
        <Card className="rounded-[26px] border border-teal-100 bg-white/95 shadow-[0_18px_48px_rgba(13,148,136,0.10)] backdrop-blur-md">
          <CardHeader className="pb-2">
            <p className="text-base font-semibold">লগইন</p>
          </CardHeader>
          <CardContent>
            <form onSubmit={handleSubmit} className="space-y-4">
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

              {error && (
                <p className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">
                  {error}
                </p>
              )}

              <Button
                type="submit"
                disabled={submitting || usingPasskey}
                className="h-12 w-full text-base font-semibold"
              >
                {submitting ? <Loader2 className="h-5 w-5 animate-spin" /> : 'লগইন করুন'}
              </Button>
            </form>
            {passkeysAvailable && (
              <Button type="button" variant="outline" className="mt-3 w-full" disabled={submitting || usingPasskey} onClick={() => void loginWithPasskey()}>
                {usingPasskey ? 'পাসকি যাচাই হচ্ছে…' : 'পাসকি দিয়ে লগইন করুন'}
              </Button>
            )}

            <p className="mt-6 text-center text-sm text-muted-foreground">
              <Link href="/register/guest" className="font-semibold text-primary">
                অতিথি হিসেবে রেজিস্ট্রেশন করুন
              </Link>
            </p>
            <p className="mt-1 text-center text-xs text-muted-foreground">
              এই রেজিস্ট্রেশন ফর্মটি শ্রোতাদের জন্য নয়।
            </p>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
