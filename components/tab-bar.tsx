'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth-context';
import { Loader2, Home as HomeIcon, Wallet as WalletIcon, User as UserIcon, MessageSquare } from 'lucide-react';

/** Guard wrapper: renders children only when signed in, else redirects to /login. */
export function RequireAuth({ children }: { children: React.ReactNode }) {
  const { session, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (!loading && !session) {
      router.replace('/login');
    }
  }, [loading, session, router]);

  if (loading || !session) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-white">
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
    <nav className="fixed inset-x-0 bottom-0 z-40 border-t bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-md items-stretch justify-around px-2 py-1.5">
        {tabs.map((tab) => {
          const isActive = tab.key === active;
          return (
            <button
              key={tab.key}
              onClick={() => router.push(target(tab.href))}
              className="flex flex-1 flex-col items-center gap-0.5 rounded-lg py-1.5 transition-colors"
            >
              {iconFor(tab.icon, isActive)}
              <span
                className={`text-[11px] font-medium ${
                  isActive ? 'text-primary' : 'text-muted-foreground'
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
