'use client';

import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';

type InstallPrompt = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
};

export default function InstallApp() {
  const [prompt, setPrompt] = useState<InstallPrompt | null>(null);
  const [installed, setInstalled] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [help, setHelp] = useState(false);
  const [ios, setIos] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const display = window.matchMedia('(display-mode: standalone)');
    const nav = navigator as Navigator & { standalone?: boolean };
    const refresh = () => setInstalled(display.matches || nav.standalone === true);
    const offer = (event: Event) => {
      event.preventDefault();
      setPrompt(event as InstallPrompt);
    };
    const finish = () => { setInstalled(true); setPrompt(null); setHelp(false); };
    refresh();
    setIos(/iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1));
    setMounted(true);
    display.addEventListener('change', refresh);
    window.addEventListener('beforeinstallprompt', offer);
    window.addEventListener('appinstalled', finish);
    return () => {
      display.removeEventListener('change', refresh);
      window.removeEventListener('beforeinstallprompt', offer);
      window.removeEventListener('appinstalled', finish);
    };
  }, []);

  async function install() {
    if (!prompt) { setHelp((value) => !value); return; }
    setBusy(true);
    try {
      await prompt.prompt();
      const { outcome } = await prompt.userChoice;
      if (outcome === 'accepted') setInstalled(true);
    } catch {
      setHelp(true);
    } finally {
      setBusy(false);
      setPrompt(null);
    }
  }

  if (!mounted || installed) return null;
  return <span className="relative inline-block shrink-0">
    <button type="button" disabled={busy} onClick={() => void install()} aria-expanded={help}
      className="inline-flex min-h-9 items-center gap-1 whitespace-nowrap rounded-lg border border-teal-200 bg-white px-2 text-xs font-semibold text-teal-900 disabled:opacity-60">
      <Download size={13} aria-hidden="true" /> অ্যাপ ইনস্টল করুন
    </button>
    {help && <span role="status" className="absolute left-0 top-full z-50 mt-1 w-48 rounded-lg border border-teal-100 bg-white p-2.5 text-xs text-teal-950 shadow-lg">
      {ios ? 'Safari-তে Share → Add to Home Screen চাপুন।' : 'ব্রাউজারের মেনুতে Install app বা Add to Home screen বেছে নিন।'}
    </span>}
  </span>;
}
