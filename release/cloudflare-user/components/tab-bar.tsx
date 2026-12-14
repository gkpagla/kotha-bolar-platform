'use client';

import { useEffect, useState } from 'react';
import { useRouter, usePathname } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/lib/supabase';
import { Loader2, Home as HomeIcon, Wallet as WalletIcon, User as UserIcon, MessageSquare } from 'lucide-react';

/** Guard wrapper: renders children only when signed in, else redirects to /login. */
export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { session, profile, loading } = useAuth();
  const pathname = usePathname();
  const expected = /^\/home\/(a|b)(?:\/|$)/.exec(pathname)?.[1];
  const wrongRole = !!expected && profile?.role !== expected;
  const router = useRouter();

  useEffect(() => {
    if (!loading && !session) {
      router.replace('/login');
    }
    if (!loading && session && profile && wrongRole) router.replace(profile.role === 'b' ? '/home/b' : profile.role === 'a' ? '/home/a' : '/login');
  }, [loading, session, profile, wrongRole, router]);

  if (loading || !session || !profile || wrongRole) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  return <>{children}</>;
}

export interface TabBarProps {
  active: 'home' | 'wallet' | 'profile' | 'support';
}

const tabs = [
  { key: 'home' as const, label: 'হোম', href: '/home', icon: 'home' },
  { key: 'wallet' as const, label: 'ওয়ালেট', href: '/wallet', icon: 'wallet' },
  { key: 'support' as const, label: 'লাইভ চ্যাট', href: '/support', icon: 'support' },
  { key: 'profile' as const, label: 'প্রোফাইল', href: '/profile', icon: 'user' },
];

/** Bottom navigation shown on the main app screens. */
export function TabBar({ active }: TabBarProps) {
  const router = useRouter();
  const { profile } = useAuth();
  const [unread, setUnread] = useState(false);
  const userId = profile?.id;
  useEffect(() => {
    if (!userId) return;
    let mounted = true;
    let request = 0;
    const refresh = async () => {
      const current = ++request;
      const { data, error } = await supabase.from('support_threads').select('user_unread').eq('user_id', userId).maybeSingle();
      if (mounted && current === request && !error) setUnread(data?.user_unread === true);
    };
    const channel = supabase.channel(`support-unread-${userId}`).on('postgres_changes', {
      event: '*', schema: 'public', table: 'support_threads', filter: `user_id=eq.${userId}`,
    }, () => void refresh()).subscribe((status) => { if (status === 'SUBSCRIBED') void refresh(); });
    void refresh();
    window.addEventListener('support-read', refresh);
    window.addEventListener('focus', refresh);
    return () => {
      mounted = false;
      window.removeEventListener('support-read', refresh);
      window.removeEventListener('focus', refresh);
      void supabase.removeChannel(channel);
    };
  }, [userId]);

  const iconFor = (icon: string, isActive: boolean) => {
    const cls = `h-5 w-5 ${isActive ? 'text-primary' : 'text-muted-foreground'}`;
    if (icon === 'home') return <HomeIcon className={cls} />;
    if (icon === 'support') return <MessageSquare className={cls} />;
    if (icon === 'wallet') return <WalletIcon className={cls} />;
    return <UserIcon className={cls} />;
  };

  const target = (href: string) =>
    href === '/home' ? (profile?.role === 'b' ? '/home/b' : '/home/a') : href;

  return (
    <nav className="serene-tab-dock fixed inset-x-0 bottom-0 z-40 mx-auto max-w-md backdrop-blur-2xl">
      <div className="flex items-stretch justify-around gap-1">
        {tabs.map((tab) => {
          const isActive = tab.key === active;
          return (
            <button
              key={tab.key}
              aria-label={tab.key === 'support' && unread ? 'লাইভ চ্যাট, নতুন মেসেজ আছে' : undefined}
              onClick={() => router.push(target(tab.href))}
            className={`flex flex-1 flex-col items-center gap-0.5 transition-all ${isActive ? 'bg-gradient-to-tr from-teal-500 to-emerald-400 text-teal-950 shadow-md shadow-teal-500/25' : 'text-teal-100/70 hover:text-white'}`}
            >
              <span className="relative">{iconFor(tab.icon, isActive)}
                {tab.key === 'support' && unread && <span aria-hidden="true" className="absolute -right-1 -top-1 size-2.5 rounded-full bg-emerald-400 ring-2 ring-teal-950" />}
              </span>
              <span
                className={`text-[10px] ${
                  isActive ? 'font-extrabold text-teal-950' : 'font-medium text-teal-100/70'
                }`}
              >
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
