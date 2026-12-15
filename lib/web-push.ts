import { supabase } from '@/lib/supabase';

export function supportsPush() {
  return typeof window !== 'undefined' && 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
}

export async function registerCallPush(requestPermission = false) {
  if (!supportsPush()) return false;
  const permission = requestPermission && Notification.permission === 'default'
    ? await Notification.requestPermission() : Notification.permission;
  if (permission !== 'granted') return false;
  const response = await fetch('/api/push', { cache: 'no-store' });
  if (!response.ok) return false;
  const { publicKey } = await response.json();
  if (typeof publicKey !== 'string') return false;
  const registration = await navigator.serviceWorker.register('/sw.js');
  const worker = registration.active ? registration : await navigator.serviceWorker.ready;
  let subscription = await worker.pushManager.getSubscription();
  if (subscription) {
    const bytes = subscription.options.applicationServerKey;
    const currentKey = bytes
      ? btoa(Array.from(new Uint8Array(bytes), value => String.fromCharCode(value)).join(''))
        .replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
      : '';
    if (currentKey !== publicKey) {
      if (!requestPermission) return false;
      if (!await subscription.unsubscribe()) return false;
      subscription = null;
    }
  }
  subscription ??= await worker.pushManager.subscribe({
    userVisibleOnly: true, applicationServerKey: publicKey,
  });
  const { endpoint, keys } = subscription.toJSON();
  if (!endpoint || !keys?.p256dh || !keys.auth) return false;
  const { error } = await supabase.rpc('save_push_subscription', {
    p_endpoint: endpoint, p_p256dh: keys.p256dh, p_auth: keys.auth,
  });
  return !error;
}

let ringtoneContext: AudioContext | undefined;

export function unlockRingtone() {
  if (typeof AudioContext === 'undefined') return;
  ringtoneContext ??= new AudioContext();
  void ringtoneContext.resume().catch(() => undefined);
}

export function ringIncomingCall() {
  const ring = () => {
    const context = ringtoneContext;
    if (context?.state === 'running') {
      const tone = context.createOscillator(), volume = context.createGain();
      tone.frequency.value = 660;
      volume.gain.value = 0.13;
      tone.connect(volume).connect(context.destination);
      tone.start();
      tone.stop(context.currentTime + 0.45);
    }
    navigator.vibrate?.(300);
  };
  ring();
  const interval = window.setInterval(ring, 1400);
  return () => { window.clearInterval(interval); navigator.vibrate?.(0); };
}
