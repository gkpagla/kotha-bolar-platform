export function captureCallMedia(video: boolean): Promise<MediaStream> {
  if (!navigator.mediaDevices?.getUserMedia) {
    return Promise.reject(new Error('এই ব্রাউজারে ক্যামেরা বা মাইক্রোফোন চালু করা যাচ্ছে না।'));
  }
  const capture = navigator.mediaDevices.getUserMedia({
    audio: { echoCancellation: true, noiseSuppression: true },
    video: video ? { facingMode: 'user' } : false,
  });
  return new Promise((resolve, reject) => {
    let expired = false;
    const timeout = setTimeout(() => {
      expired = true;
      reject(new Error('ক্যামেরা ও মাইকের অনুমতি দিয়ে আবার চেষ্টা করুন।'));
    }, 15_000);
    void capture.then((stream) => {
      clearTimeout(timeout);
      if (expired) stream.getTracks().forEach((track) => track.stop());
      else resolve(stream);
    }, (error: unknown) => {
      clearTimeout(timeout);
      if (expired) return;
      if (error instanceof DOMException && error.name === 'NotAllowedError') {
        reject(new Error(video ? 'ক্যামেরা ও মাইকের অনুমতি দিন।' : 'মাইকের অনুমতি দিন।'));
      } else reject(new Error(video ? 'ক্যামেরা বা মাইক চালু হয়নি।' : 'মাইক চালু হয়নি।'));
    });
  });
}

export async function loadCallIceServers(accessToken: string | undefined, signal: AbortSignal): Promise<RTCIceServer[]> {
  const fallback = [{ urls: 'stun:stun.cloudflare.com:3478' }];
  if (!accessToken) return fallback;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal.aborted) return fallback;
  signal.addEventListener('abort', cancel, { once: true });
  const timeout = setTimeout(cancel, 4500);
  try {
    const response = await fetch('/api/turn-credentials', {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) return fallback;
    const data = await response.json();
    if (!Array.isArray(data.iceServers)) return fallback;
    const servers: RTCIceServer[] = [];
    for (const entry of data.iceServers) {
      const urls: unknown[] = Array.isArray(entry?.urls) ? entry.urls : [entry?.urls];
      const valid = urls.filter((url): url is string => typeof url === 'string'
        && (/^stun:/i.test(url) || (/^turns?:/i.test(url) && typeof entry.username === 'string' && typeof entry.credential === 'string')));
      if (valid.length > 0) servers.push({ urls: valid, username: entry.username, credential: entry.credential });
    }
    return servers.length ? servers : fallback;
  } catch {
    return fallback;
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', cancel);
  }
}
