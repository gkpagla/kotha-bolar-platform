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
  ownerId: string;
  isAdmin?: boolean;
}

/** Live chat attached to a coin-purchase request. Realtime via Supabase. */
export default function TopupChat({ topupId, ownerId, isAdmin = false }: TopupChatProps) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState('');
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUserId(data.user?.id ?? null));
  }, []);

  const load = useCallback(async () => {
    const { data } = await supabase
      .from('topup_messages')
      .select('id, sender_id, body, created_at')
      .eq('topup_id', topupId)
      .order('created_at', { ascending: true })
      .limit(200);
    setMessages(data || []);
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
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [topupId, load]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length]);

  const send = async () => {
    const body = draft.trim();
    if (!body || !userId || sending) return;
    setSending(true);
    const { error } = await supabase.from('topup_messages').insert({
      topup_id: topupId,
      sender_id: userId,
      body: body.slice(0, 1000),
    });
    setSending(false);
    if (!error) setDraft('');
  };

  return (
    <div className="mt-3 rounded-xl bg-gray-50 border border-gray-100 overflow-hidden">
      <div className="flex items-center gap-2 px-3 py-2 bg-white border-b border-gray-100">
        <MessageSquare size={14} className="text-orange-600" />
        <p className="text-xs font-bold text-gray-600">
          {isAdmin ? 'ইউজারের সাথে চ্যাট' : 'অ্যাডমিনের সাথে চ্যাট'}
        </p>
      </div>

      <div className="max-h-48 overflow-y-auto px-3 py-2 space-y-2">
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
        <div ref={bottomRef} />
      </div>

      <div className="flex gap-2 p-2 bg-white border-t border-gray-100">
        <input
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
          className="flex-1 rounded-lg border border-gray-200 px-3 py-2 text-xs"
        />
        <button
          onClick={() => void send()}
          disabled={sending || !draft.trim()}
          className="px-3 rounded-lg bg-orange-500 text-white disabled:opacity-40"
          aria-label="পাঠান"
        >
          {sending ? <Loader2 size={15} className="animate-spin" /> : <Send size={15} />}
        </button>
      </div>
    </div>
  );
}
