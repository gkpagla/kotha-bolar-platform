'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Loader2, Eye, EyeOff, Check, Phone, Headphones } from 'lucide-react';
import { supabase, isSupabaseConfigured, phoneToE164, pinToPassword, PHONE_REGEX, PIN_REGEX } from '@/lib/supabase';

type Role = 'a' | 'b';

const roleOptions: { value: Role; title: string; desc: string; icon: React.ReactNode }[] = [
  {
    value: 'a',
    title: 'দল এ — কথা বলতে চাই',
    desc: 'কয়েন কিনে কথা বলবেন',
    icon: <Phone className="h-5 w-5" />,
  },
  {
    value: 'b',
    title: 'দল বি — শুনতে চাই',
    desc: 'কথা বলে কয়েন আয় করবেন',
    icon: <Headphones className="h-5 w-5" />,
  },
];

export default function RegisterPage() {
  const router = useRouter();
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [nickname, setNickname] = useState('');
  const [role, setRole] = useState<Role>('a');
  const [showPin, setShowPin] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const phoneValid = PHONE_REGEX.test(phone);
  const pinValid = PIN_REGEX.test(pin);
  const nicknameValid = nickname.trim().length >= 2;
  const pinsMatch = pin === confirmPin;

  const validate = (): string | null => {
    if (!phoneValid) return 'সঠিক ১১ ডিজিটের ফোন নম্বর দিন (01 দিয়ে শুরু)';
    if (!pinValid) return 'পিন অবশ্যই ৬ ডিজিটের হতে হবে';
    if (!pinsMatch) return 'দুটি পিন একই নয়';
    if (!nicknameValid) return 'ডাকনাম কমপক্ষে ২ অক্ষরের হতে হবে';
    return null;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationError = validate();
    if (validationError) {
      setError(validationError);
      return;
    }

    setError(null);
    if (!isSupabaseConfigured) {
      setError('Supabase সংযোগ এখনো সেট করা হয়নি। Hosting Environment Variables-এ NEXT_PUBLIC_SUPABASE_URL এবং NEXT_PUBLIC_SUPABASE_ANON_KEY যোগ করুন।');
      return;
    }
    setSubmitting(true);
    try {
    const password = await pinToPassword(phone, pin);
    const { data, error: authError } = await supabase.auth.signUp({
      phone: phoneToE164(phone),
      password,
      options: {
        data: {
          phone,
          role,
          nickname: nickname.trim(),
        },
      },
    });

    if (authError) {
      if (authError.code === 'phone_provider_disabled' || authError.message.toLowerCase().includes('phone signups are disabled')) {
        setError('Supabase-এ Phone provider বন্ধ আছে। Supabase Dashboard → Authentication → Sign In / Providers → Phone চালু করুন।');
      } else if (authError.message.toLowerCase().includes('already')) {
        setError('এই ফোন নম্বরে একটি একাউন্ট আছে, লগইন করুন');
      } else {
        setError(authError.message || 'রেজিস্ট্রেশন ব্যর্থ হয়েছে।');
      }
      setSubmitting(false);
      return;
    }

    if (!data.session) {
      setError('অ্যাকাউন্ট তৈরি হয়নি: Supabase Phone Confirmation বন্ধ থাকতে হবে। Phone provider চালু করে Phone Confirmation বন্ধ করুন।');
      setSubmitting(false);
      return;
    }

    router.replace(role === 'b' ? '/home/b' : '/home/a');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'রেজিস্ট্রেশন ব্যর্থ হয়েছে। আবার চেষ্টা করুন।');
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-white px-4 py-8">
      <div className="w-full max-w-sm">
        <div className="mb-6 text-center">
          <h1 className="text-2xl font-bold text-foreground">নতুন একাউন্ট</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            কথা বলার প্ল্যাটফর্মে স্বাগতম
          </p>
        </div>

        <Card className="border-none shadow-md shadow-black/5">
          <CardHeader className="pb-2">
            <p className="text-base font-semibold">রেজিস্ট্রেশন</p>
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
                <label htmlFor="nickname" className="text-sm font-medium">
                  ডাকনাম
                </label>
                <Input
                  id="nickname"
                  type="text"
                  placeholder="যেমন: রাহাত"
                  maxLength={30}
                  value={nickname}
                  onChange={(e) => setNickname(e.target.value)}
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
                    autoComplete="new-password"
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

              <div className="space-y-2">
                <label htmlFor="confirmPin" className="text-sm font-medium">
                  পিন আবার লিখুন
                </label>
                <Input
                  id="confirmPin"
                  type={showPin ? 'text' : 'password'}
                  inputMode="numeric"
                  autoComplete="new-password"
                  placeholder="••••••"
                  maxLength={6}
                  value={confirmPin}
                  onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, ''))}
                  className={`h-12 text-base tracking-widest ${
                    confirmPin.length > 0 && !pinsMatch ? 'border-destructive' : ''
                  }`}
                />
                {confirmPin.length > 0 && !pinsMatch && (
                  <p className="text-xs text-destructive">পিন মেলে না</p>
                )}
              </div>

              <div className="space-y-2">
                <span className="text-sm font-medium">আপনি কোন দলে?</span>
                <div className="grid grid-cols-1 gap-2">
                  {roleOptions.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setRole(opt.value)}
                      className={`flex items-center gap-3 rounded-xl border p-3 text-left transition-colors ${
                        role === opt.value
                          ? 'border-primary bg-primary/5'
                          : 'border-border bg-white'
                      }`}
                    >
                      <span
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${
                          role === opt.value
                            ? 'bg-primary text-primary-foreground'
                            : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {opt.icon}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold">{opt.title}</span>
                        <span className="block text-xs text-muted-foreground">{opt.desc}</span>
                      </span>
                      {role === opt.value && <Check className="h-5 w-5 shrink-0 text-primary" />}
                    </button>
                  ))}
                </div>
              </div>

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
                {submitting ? (
                  <Loader2 className="h-5 w-5 animate-spin" />
                ) : (
                  'রেজিস্টার করুন'
                )}
              </Button>
            </form>

            <p className="mt-6 text-center text-sm text-muted-foreground">
              একাউন্ট আছে?{' '}
              <Link href="/login" className="font-semibold text-primary">
                লগইন করুন
              </Link>
            </p>
          </CardContent>
        </Card>
      </div>
    </main>
  );
}
