'use client';

import { useState } from 'react';
import { Flag, Star, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';

const reportReasons = [
  'অশালীন বা খারাপ আচরণ',
  'হয়রানি বা হুমকি',
  'টাকা বা ব্যক্তিগত তথ্য চেয়েছে',
  'কল ঠিকমতো হয়নি',
  'অন্য কারণ',
];

type Props = {
  dispatchId: string;
  userId: string;
  onClose: () => void;
};

export default function CallFeedback({ dispatchId, userId, onClose }: Props) {
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [rated, setRated] = useState(false);
  const [ratingUnavailable, setRatingUnavailable] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [reason, setReason] = useState('');
  const [details, setDetails] = useState('');
  const [reported, setReported] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submitRating = async () => {
    if (stars < 1 || busy) return;
    setBusy(true);
    setError('');
    const { error } = await supabase.rpc('rate_call', {
      p_dispatch: dispatchId,
      p_stars: stars,
      p_comment: comment.trim() || null,
    });
    setBusy(false);
    // The ratings migration may not be applied yet: hide rating, keep reporting.
    if (error && (error.code === 'PGRST202' || error.code === '42883')) {
      setRatingUnavailable(true);
      return;
    }
    if (error && !/already rated/i.test(error.message)) {
      setError('রেটিং পাঠানো যায়নি। আবার চেষ্টা করুন।');
      return;
    }
    setRated(true);
  };

  const submitReport = async () => {
    if (!reason || busy) return;
    setBusy(true);
    setError('');
    const body = `কল রিপোর্ট\nকারণ: ${reason}${details.trim() ? `\nবিস্তারিত: ${details.trim()}` : ''}\nকল রেফারেন্স: ${dispatchId}`;
    const { error } = await supabase.rpc('send_support_message', {
      p_user_id: userId,
      p_body: body.slice(0, 1000),
      p_kind: 'report',
    });
    setBusy(false);
    if (error) {
      setError('রিপোর্ট পাঠানো যায়নি। আবার চেষ্টা করুন।');
      return;
    }
    setReported(true);
    setReporting(false);
  };

  return (
    <div className="col-span-2 rounded-2xl border border-teal-100 bg-white p-4 text-left text-teal-950 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <p className="text-sm font-bold">কলটি কেমন ছিল?</p>
        <button type="button" onClick={onClose} aria-label="বন্ধ করুন" className="text-slate-400">
          <X size={18} />
        </button>
      </div>

      {ratingUnavailable ? (
        <p className="mt-2 text-sm text-slate-500">রেটিং শিগগিরই চালু হবে। কোনো সমস্যা হলে নিচে রিপোর্ট করুন।</p>
      ) : rated ? (
        <p className="mt-2 text-sm text-emerald-700" role="status">ধন্যবাদ! আপনার রেটিং জমা হয়েছে।</p>
      ) : (
        <>
          <div className="mt-2 flex gap-1" role="radiogroup" aria-label="রেটিং">
            {[1, 2, 3, 4, 5].map((value) => (
              <button key={value} type="button" role="radio" aria-checked={stars === value}
                aria-label={`${value} তারা`} onClick={() => setStars(value)} className="p-1">
                <Star size={26} className={value <= stars ? 'fill-amber-400 text-amber-400' : 'text-slate-300'} />
              </button>
            ))}
          </div>
          {stars > 0 && (
            <>
              <textarea value={comment} onChange={(e) => setComment(e.target.value)} maxLength={300} rows={2}
                placeholder="মন্তব্য (ঐচ্ছিক)"
                className="mt-2 w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
              <button type="button" onClick={() => void submitRating()} disabled={busy}
                className="mt-2 w-full rounded-xl bg-teal-700 py-2 text-sm font-bold text-white disabled:opacity-50">
                রেটিং দিন
              </button>
            </>
          )}
        </>
      )}

      {reported ? (
        <p className="mt-3 text-sm text-emerald-700" role="status">রিপোর্ট অ্যাডমিনের কাছে পাঠানো হয়েছে। সাপোর্ট চ্যাটে উত্তর পাবেন।</p>
      ) : reporting ? (
        <div className="mt-3 space-y-2 border-t border-slate-100 pt-3">
          <p className="text-sm font-semibold">রিপোর্টের কারণ</p>
          <div className="flex flex-wrap gap-2">
            {reportReasons.map((item) => (
              <button key={item} type="button" onClick={() => setReason(item)} aria-pressed={reason === item}
                className={`rounded-full border px-3 py-1 text-xs ${reason === item ? 'border-red-600 bg-red-50 text-red-700' : 'border-slate-200'}`}>
                {item}
              </button>
            ))}
          </div>
          <textarea value={details} onChange={(e) => setDetails(e.target.value)} maxLength={500} rows={2}
            placeholder="কী হয়েছিল লিখুন (ঐচ্ছিক)"
            className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setReporting(false)} className="rounded-xl bg-slate-100 py-2 text-sm">বাতিল</button>
            <button type="button" onClick={() => void submitReport()} disabled={!reason || busy}
              className="rounded-xl bg-red-700 py-2 text-sm font-bold text-white disabled:opacity-50">রিপোর্ট পাঠান</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setReporting(true)}
          className="mt-3 inline-flex items-center gap-1 text-xs font-semibold text-red-700">
          <Flag size={14} /> শ্রোতার বিরুদ্ধে রিপোর্ট করুন
        </button>
      )}

      {error && <p className="mt-2 text-sm text-red-600" role="alert">{error}</p>}
    </div>
  );
}
