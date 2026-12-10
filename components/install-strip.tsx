'use client';

import { usePathname } from 'next/navigation';
import InstallApp from '@/components/install-app';

export default function InstallStrip() {
  const path = usePathname();
  if (path === '/home/a' || path === '/home/b' || path.startsWith('/admin')) return null;
  return <div className="mx-auto flex max-w-lg px-4 empty:hidden [&:has(button)]:pt-2"><InstallApp /></div>;
}
