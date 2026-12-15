'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';

export default function HomePage() {
  const router = useRouter();
  const { session, profile, loading, refreshProfile, signOut } = useAuth();
  const [profileTimedOut, setProfileTimedOut] = useState(false);

  useEffect(() => {
    if (loading || !session || profile) {
      setProfileTimedOut(false);
      return;
    }
    const timer = setTimeout(() => setProfileTimedOut(true), 6000);
    return () => clearTimeout(timer);
  }, [loading, session, profile]);

  useEffect(() => {
    if (loading) return;
    if (!session) {
      router.replace('/login');
      return;
    }
    if (profile) {
      router.replace(profile.role === 'b' ? '/home/b' : '/home/a');
    }
  }, [loading, session, profile, router]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 px-6 text-center">
      {profileTimedOut ? (
        <>
          <p className="text-sm text-gray-600">প্রোফাইল লোড হয়নি। আবার চেষ্টা করুন অথবা পুনরায় লগইন করুন।</p>
          <button onClick={() => void refreshProfile()} className="rounded-lg bg-primary px-5 py-3 text-white">আবার চেষ্টা করুন</button>
          <button onClick={async () => { await signOut(); router.replace('/login'); }} className="text-sm text-gray-500 underline">পুনরায় লগইন</button>
        </>
      ) : (
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      )}
    </div>
  );
}
