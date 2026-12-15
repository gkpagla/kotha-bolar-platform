'use client';

import { Send, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/lib/supabase';

export type SupportTopic = 'message' | 'report' | 'withdrawal';

type Message = {
  id: string;
  sender_id: string | null;
  kind: SupportTopic | 'payment';
  body: string;
  created_at: string;
};

const titles = { payment: 'পেমেন্ট', withdrawal: 'উত্তোলন', report: 'রিপোর্ট' };
const time = new Intl.DateTimeFormat('bn-BD', { timeStyle: 'short', timeZone: 'Asia/Dhaka' });

export default function SupportChat({ userId, topic = 'message', admin = false }: {
  userId: string;
  topic?: SupportTopic;
  admin?: boolean;
}) {
  const { user } = useAuth();
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [blocked, setBlocked] = useState(false);
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const history = useRef<HTMLDivElement>(null);
  const lastRead = useRef<string | undefined>(undefined);
  const latestIncoming = [...messages].reverse().find((message) => admin
    ? message.sender_id === userId || message.sender_id === null
    : message.sender_id !== userId)?.id;

  useEffect(() => {
    if (loading || !latestIncoming) return;
    let active = true;
    const mark = async () => {
      if (document.hidden || lastRead.current === latestIncoming) return;
      const { error } = await supabase.rpc('mark_support_read', { p_user: userId, p_message: latestIncoming });
      if (!active || error) return;
      lastRead.current = latestIncoming;
      window.dispatchEvent(new Event('support-read'));
    };
    void mark();
    document.addEventListener('visibilitychange', mark);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', mark);
    };
  }, [latestIncoming, loading, userId]);

  const load = useCallback(async () => {
    const [messagesResult, thread] = await Promise.all([
      supabase.from('support_messages').select('id,sender_id,kind,body,created_at').eq('user_id', userId)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(100),
      supabase.from('support_threads').select('blocked').eq('user_id', userId).maybeSingle(),
    ]);
    setLoading(false);
    if (messagesResult.error || thread.error) {
      setError('চ্যাট লোড হয়নি। আবার খুলে দেখুন।');
      return;
    }
    setMessages((current) => {
      const incoming = (messagesResult.data ?? []) as Message[];
      const known = new Set(incoming.map((message) => message.id));
      return [...incoming, ...current.filter((message) => !known.has(message.id))]
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id)).slice(-100);
    });
    setBlocked(thread.data?.blocked ?? false);
  }, [userId]);

  useEffect(() => {
    void load();
    const channel = supabase.channel('support-chat-' + userId)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'support_messages', filter: 'user_id=eq.' + userId }, (payload) => {
        const next = payload.new as Message;
        setMessages((previous) => previous.some((message) => message.id === next.id) ? previous : [...previous, next].slice(-100));
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'support_threads', filter: 'user_id=eq.' + userId }, (payload) => {
        if ('blocked' in payload.new) setBlocked(Boolean(payload.new.blocked));
      })
      .subscribe((state) => { if (state === 'SUBSCRIBED') void load(); });
    return () => { void supabase.removeChannel(channel); };
  }, [load, userId]);

  useEffect(() => {
    if (history.current) history.current.scrollTop = history.current.scrollHeight;
  }, [messages.length, messages[messages.length - 1]?.id]);

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending || !draft.trim() || (!admin && blocked)) return;
    setSending(true);
    setError('');
    const { error } = await supabase.rpc('send_support_message', {
      p_user_id: userId, p_body: draft.trim(), p_kind: admin ? 'message' : topic,
    });
    setSending(false);
    if (error) setError(error.message.includes('Account blocked') ? 'এই অ্যাকাউন্ট থেকে মেসেজ পাঠানো বন্ধ আছে।' : 'মেসেজ পাঠানো হয়নি। আবার চেষ্টা করুন।');
    else {
      setDraft('');
      void load();
    }
  }

  return (
    <div className="overflow-hidden rounded-[24px] border border-teal-100 bg-gradient-to-b from-[#F2FAFA] to-[#EDF7F6] shadow-sm">
      <div ref={history} role="log" aria-label="চ্যাট মেসেজ" className="h-[min(48dvh,25rem)] space-y-2 overflow-y-auto px-3 py-4 sm:px-4">
        {loading && <p className="text-sm text-slate-600">চ্যাট লোড হচ্ছে…</p>}
        {!loading && messages.length === 0 && <p className="text-sm text-slate-600">এখান থেকে মেসেজ পাঠান।</p>}
        {messages.map((message) => {
          const mine = user?.id === message.sender_id;
          return (
            <div key={message.id} className={`flex ${mine ? 'justify-end' : ''}`}>
              <div className={`max-w-[90%] rounded-2xl px-3 py-2 text-sm ${mine ? 'bg-gradient-to-br from-teal-700 to-emerald-700 text-white shadow-sm' : 'border border-teal-100 bg-white text-slate-900 shadow-sm'}`}>
                {message.kind !== 'message' && <p className="mb-1 text-xs font-bold">{titles[message.kind]}</p>}
                <p className="whitespace-pre-wrap break-words">{message.body}</p>
                <p className={`mt-1 text-xs ${mine ? 'text-teal-100' : 'text-slate-500'}`}>{time.format(new Date(message.created_at))}</p>
              </div>
            </div>
          );
        })}
      </div>
      {error && <p role="alert" className="px-3 py-2 text-sm text-rose-800">{error}</p>}
      {blocked && !admin ? <p className="border-t bg-white p-3 text-sm text-slate-700">এই অ্যাকাউন্ট থেকে মেসেজ পাঠানো বন্ধ আছে।</p>
        : <form className="flex gap-2 border-t border-teal-100 bg-white/95 p-3" onSubmit={send}>
          <input aria-label="মেসেজ" placeholder={topic === 'report' ? 'রিপোর্টের বিবরণ লিখুন' : 'মেসেজ লিখুন'}
            value={draft} onChange={(event) => setDraft(event.target.value)} maxLength={1000}
            className="min-w-0 flex-1 rounded-xl border border-teal-100 px-3 py-2 text-sm" />
          <button type="submit" disabled={!user || sending || !draft.trim()} aria-label="মেসেজ পাঠান"
            className="rounded-xl bg-teal-700 px-3 text-white shadow-sm disabled:opacity-40"><Send size={18} /></button>
        </form>}
    </div>
  );
}

export function SupportPopup({ userId, topic, onClose, notice }: {
  userId: string; topic: SupportTopic; onClose: () => void; notice?: string;
}) {
  const node = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = node.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog ref={node} aria-labelledby="support-popup-title" onCancel={(event) => { event.preventDefault(); onClose(); }}
      className="m-auto max-h-[95dvh] w-[calc(100%-1.5rem)] max-w-lg overflow-auto rounded-[26px] border border-teal-100 bg-white/95 p-3 shadow-2xl backdrop:bg-[#062C30]/50 backdrop:backdrop-blur-sm">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="support-popup-title" className="text-lg font-bold">লাইভ চ্যাট</h2>
        <button type="button" onClick={onClose} aria-label="চ্যাট বন্ধ করুন" className="rounded-lg border p-2"><X size={18} /></button>
      </div>
      {notice && <p role="status" className="mb-2 text-sm text-slate-700">{notice}</p>}
      <SupportChat userId={userId} topic={topic} />
    </dialog>
  );
}
