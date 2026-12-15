"use client";
import Announcements from '@/components/announcements';
export default function HomeNotice({audience}:{audience:'a'|'b'}) {return <section aria-label="নোটিশ বোর্ড" className="rounded-3xl border border-teal-200 bg-white p-4 shadow-sm"><h2 className="mb-3 text-lg font-bold text-teal-900">📢 অপূর্ণতার নোটিশ বোর্ড</h2><Announcements audience={audience} compact /><a href="/announcements" className="mt-3 inline-block text-sm font-semibold text-teal-800 underline">সব ঘোষণা দেখুন</a></section>}
