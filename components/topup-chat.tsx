'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Send, MessageSquare, Loader2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';

interface ChatMessage {
  id: string;
  sender_id: string;
  body: string;
  created_at: string;
}

interface TopupChatProps {
  topupId: string;
  readOnly?: boolean;
  isAdmin?: boolean;
}

/** Live chat attached to a coin-purchase request. Realtime via Supabase. */
export default function TopupChat({ topupId, isAdmin = false, readOnly = false }: TopupChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [userId, setUserId] = useState<string | null>(null);
  const historyRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null));
  }, []);

  const load = useCallback(async () => {
    const { data, error } = await supabase
      .from('topup_messages')
      .select('id, sender_id, body, created_at')
      .eq('topup_id', topupId)
      .order('created_at', { ascending: false })
      .limit(200);
    if (error) {
      setError('চ্যাট লোড হয়নি। আবার চেষ্টা করুন।');
    } else {
      setMessages((previous) => {
        const fetched = (data ?? []).reverse();
        const ids = new Set(fetched.map((message) => message.id));
        const latest = [...fetched, ...previous.filter((message) => !ids.has(message.id))];
        latest.sort((first, second) => first.created_at.localeCompare(second.created_at));
        return latest.slice(-200);
      });
    }
    setLoading(false);
  }, [topupId]);

  useEffect(() => {
    void load();

    const channel = supabase
      .channel('topup-chat-' + topupId)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'topup_messages',
          filter: 'topup_id=eq.' + topupId,
        },
        (payload) => {
          const row = payload.new as ChatMessage;
          setMessages((prev) => (prev.some((m) => m.id === row.id) ? prev : [...prev, row]));
        },
      )
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') void load();
      });

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [topupId, load]);

  useEffect(() => {
    if (historyRef.current) historyRef.current.scrollTop = historyRef.current.scrollHeight;
  }, [messages.length]);

  const send = async () => {
    const body = draft.trim();
    if (!body || !userId || sending || readOnly) return;
    setError('');
    setSending(true);
    const { error } = await supabase.from('topup_messages').insert({
      topup_id: topupId,
      sender_id: userId,
      body: body.slice(0, 1000),
    });
    setSending(false);
    if (error) setError('মেসেজ পাঠানো যায়নি। আবার চেষ্টা করুন।');
    else {
      setDraft('');
      void load();
    }
  };

  return (
    <div className="mt-3 rounded-xl bg-gray-50 border border-gray-100 overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 bg-white border-b border-gray-100">
        <MessageSquare size={14} className="text-orange-600" />
        <p className="text-xs font-bold text-gray-600">
          {isAdmin ? 'ইউজারের সাথে চ্যাট' : 'অ্যাডমিনের সাথে চ্যাট'}
        </p>
      </div>

      <div ref={historyRef} className={`overflow-y-auto px-3 py-3 space-y-2 ${isAdmin ? 'h-64 sm:h-80' : 'max-h-48'}`}>
        {loading ? (
          <p className="text-xs text-gray-400 py-2 text-center">চ্যাট লোড হচ্ছে...</p>
        ) : messages.length === 0 ? (
          <p className="text-xs text-gray-400 py-2 text-center">
            {isAdmin
              ? 'ইউজারের সাথে পেমেন্টের বিবরণ নিয়ে কথা বলুন'
              : 'পেমেন্টের বিবরণ নিয়ে অ্যাডমিনের সাথে কথা বলুন'}
          </p>
        ) : (
          messages.map((m) => {
            const mine = m.sender_id === userId;
            return (
              <div key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                <div
                  className={`max-w-[80%] rounded-2xl px-3 py-1.5 text-xs ${
                    mine
                      ? 'bg-orange-500 text-white rounded-br-sm'
                      : 'bg-white border border-gray-100 text-gray-800 rounded-bl-sm'
                  }`}
                >
                  <p className="whitespace-pre-wrap break-words">{m.body}</p>
                  <p className={`text-[9px] mt-0.5 ${mine ? 'text-white/70' : 'text-gray-400'}`}>
                    {new Date(m.created_at).toLocaleTimeString('bn-BD', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </p>
                </div>
              </div>
            );
          })
        )}

      </div>

      {error && <p role="alert" className="px-3 py-2 text-xs text-red-600">{error}</p>}
      {!readOnly && isAdmin && (
        <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 bg-white px-3 pt-3">
          {[
            ['ট্রানজেকশন আইডি চাই', 'পেমেন্ট করে থাকলে পেমেন্ট মাধ্যম ও ট্রানজেকশন আইডি লিখুন।'],
            ['পেমেন্ট যাচাই করছি', 'ধন্যবাদ। আপনার পেমেন্ট যাচাই করছি।'],
          ].map(([label, message]) => (
            <button type="button" key={label} onClick={() => { setDraft(message); composerRef.current?.focus(); }}
              className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700">
              {label}
            </button>
          ))}
        </div>
      )}
      {!readOnly && <div className="flex gap-2 bg-white p-3">
        <input
          ref={composerRef}
          aria-label="মেসেজ লিখুন"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder="মেসেজ লিখুন..."
          maxLength={1000}
          className="min-w-0 flex-1 rounded-lg border border-gray-200 px-3 py-2 text-sm"
        />
        <button
          onClick={() => void send()}
          disabled={sending || !userId || !draft.trim()}
          className="px-3 rounded-lg bg-indigo-700 text-white disabled:opacity-40"
          aria-label="পাঠান"
        >
          {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
        </button>
      </div>}
    </div>
  );
}
