'use client';

import { useState } from 'react';
import { Flag, MessageSquare } from 'lucide-react';
import { useAuth } from '@/lib/auth-context';
import { supabase } from '@/lib/supabase';
import SupportChat, { SupportPopup } from '@/components/support-chat';
import { RequireAuth, TabBar } from '@/components/tab-bar';

function SupportContent() {
  const { user } = useAuth();
  const [report, setReport] = useState(false);
  const [notice, setNotice] = useState('');
  if (!user) return null;
  const userId = user.id;

  async function startReport() {
    setReport(true);
    setNotice('রিপোর্টের চ্যাট খোলা হচ্ছে…');
    const { error } = await supabase.rpc('send_support_message', {
      p_user_id: userId, p_kind: 'report', p_body: 'আমি একটি রিপোর্ট দিতে চাই।',
    });
    setNotice(error ? 'রিপোর্ট শুরু করা যায়নি। আবার চেষ্টা করুন।' : '');
  }

  return (
    <main className="min-h-screen bg-slate-50 pb-24">
      <div className="mx-auto max-w-lg p-4 sm:p-6">
        <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <h1 className="flex items-center gap-2 text-xl font-bold"><MessageSquare size={20} className="text-indigo-700" /> লাইভ চ্যাট</h1>
          <button type="button" onClick={() => void startReport()} className="flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm font-semibold"><Flag size={16} /> রিপোর্ট করুন</button>
        </header>
        {!report && <SupportChat userId={userId} />}
        {report && <SupportPopup userId={userId} topic="report" onClose={() => setReport(false)} notice={notice} />}
      </div>
      <TabBar active="support" />
    </main>
  );
}

export default function SupportPage() {
  return <RequireAuth><SupportContent /></RequireAuth>;
}
