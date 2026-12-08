'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useAuth } from '@/lib/auth-context';

const endpoint = 'https://opurnota-bd.vercel.app/api/agora';
type Settings = { app_id: string; activated_at: string };

async function request(token: string, body: object): Promise<Settings | null> {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error('Agora সেটিংস অনুরোধ সফল হয়নি।');
  const { settings } = await response.json();
  return settings?.app_id ? settings : null;
}

export default function AdminAgora() {
  const token = useAuth().session?.access_token;
  const [settings, setSettings] = useState<Settings | null>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!token) return;
    let active = true;
    void request(token, { action: 'settings' }).then((data) => {
      if (!active) return;
      setSettings(data);
      setReady(true);
    }).catch(() => { if (active) setMessage('Agora সেটিংস লোড হয়নি।'); });
    return () => { active = false; };
  }, [token]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || busy || !ready) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setMessage('');
    try {
      const result = await request(token, {
        action: 'save', appId: String(data.get('appId')).toLowerCase(), certificate: String(data.get('certificate')).toLowerCase(),
      });
      setSettings(result);
      form.reset();
      setMessage('সেটিংস সংরক্ষিত। নতুন ভয়েস ও ভিডিও কল Agora দিয়ে শুরু হবে।');
    } catch {
      setMessage('সেটিংস সংরক্ষণ হয়নি। App ID ও Certificate যাচাই করুন।');
    } finally {
      setBusy(false);
    }
  }

  async function disable() {
    if (!token || busy || !window.confirm('নতুন কল WebRTC-তে ফেরত নেবেন?')) return;
    setBusy(true);
    try {
      setSettings(await request(token, { action: 'disable' }));
      setMessage('নতুন কল WebRTC দিয়ে শুরু হবে।');
    } catch {
      setMessage('Agora বন্ধ করা যায়নি।');
    } finally {
      setBusy(false);
    }
  }

  return <section className="rounded-2xl border bg-white p-4">
    <h2 className="font-bold">Agora</h2>
    {ready && <p className="my-2 text-sm text-slate-600">{settings
      ? `সক্রিয় App ID ${settings.app_id} · ${new Date(settings.activated_at).toLocaleString('bn-BD', { timeZone: 'Asia/Dhaka' })}`
      : 'Agora কনফিগার করা হয়নি।'}</p>}
    <form onSubmit={save} className="mt-3 grid max-w-md gap-3">
      <label className="grid gap-1 text-sm">App ID
        <input name="appId" required pattern="[0-9a-fA-F]{32}" maxLength={32} className="rounded-lg border p-2" />
      </label>
      <label className="grid gap-1 text-sm">App Certificate
        <input name="certificate" type="password" required autoComplete="new-password" pattern="[0-9a-fA-F]{32}" maxLength={32} className="rounded-lg border p-2" />
      </label>
      <button disabled={!ready || busy} className="rounded-lg bg-indigo-700 px-3 py-2 font-semibold text-white disabled:opacity-50">Save &amp; Activate</button>
    </form>
    {settings && <button type="button" disabled={busy} onClick={() => void disable()}
      className="mt-3 rounded-lg border px-3 py-2 text-sm">WebRTC-তে ফেরত যান</button>}
    {message && <p role="status" className="mt-3 text-sm">{message}</p>}
  </section>;
}
