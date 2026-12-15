'use client';

import Link from 'next/link';
import Announcements from '@/components/announcements';
import { RequireAuth, TabBar } from '@/components/tab-bar';
import { useAuth } from '@/lib/auth-context';

export default function AnnouncementPage() {
  const { profile } = useAuth();
  const audience = profile?.role;
  return <RequireAuth>
    <main className="serene-app min-h-screen px-4 pb-32 pt-6">
      <div className="mx-auto max-w-lg space-y-4">
        <Link className="text-sm font-semibold underline" href="/home">হোমে ফিরুন</Link>
        <h1 className="text-2xl font-bold">অপূর্ণতার ঘোষণা</h1>
        <p className="text-sm text-slate-600">এখানে অ্যাডমিনের ঘোষণা পড়তে পারবেন।</p>
        {(audience === 'a' || audience === 'b') && <Announcements key={audience} audience={audience} />}
      </div>
      <TabBar active="home" />
    </main>
  </RequireAuth>;
}
