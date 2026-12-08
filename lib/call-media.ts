async function waitForCameraFrame(stream: MediaStream): Promise<void> {
  const preview = document.createElement('video');
  preview.muted = true;
  preview.playsInline = true;
  const camera = stream.getVideoTracks()[0];
  try {
    await new Promise<void>((resolve, reject) => {
      const done = () => {
        if (!camera?.muted && camera?.readyState === 'live' && preview.videoWidth > 0 && preview.readyState >= 2) {
          clearTimeout(timeout);
          resolve();
        }
      };
      const timeout = setTimeout(() => reject(new Error(
        'ক্যামেরা থেকে ভিডিও আসছে না। অন্য কল বা ক্যামেরা অ্যাপ বন্ধ করে আবার চেষ্টা করুন।',
      )), 4500);
      preview.onloadeddata = done;
      if (camera) camera.onunmute = done;
      preview.srcObject = stream;
      void preview.play().then(done).catch(() => undefined);
    });
  } finally {
    if (camera) camera.onunmute = null;
    preview.onloadeddata = null;
    preview.pause();
    preview.srcObject = null;
  }
}

function mediaErrorMessage(error: unknown, video: boolean): string {
  const name = error instanceof DOMException ? error.name : '';
  const device = video ? 'ক্যামেরা বা মাইক' : 'মাইক';
  if (name === 'NotAllowedError' || name === 'SecurityError' || name === 'PermissionDeniedError') {
    return `${video ? 'ক্যামেরা ও মাইকের' : 'মাইকের'} অনুমতি বন্ধ আছে। ব্রাউজারের সেটিংসে অনুমতি দিয়ে আবার চেষ্টা করুন।`;
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return `${device} পাওয়া যাচ্ছে না। ডিভাইস লাগানো আছে কিনা দেখে আবার চেষ্টা করুন।`;
  }
  return `${device} চালু করা যাচ্ছে না। অন্য অ্যাপ বা কল বন্ধ করে আবার চেষ্টা করুন।`;
}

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
    void capture.then(async (stream) => {
      clearTimeout(timeout);
      if (expired) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      try {
        if (video) await waitForCameraFrame(stream);
        resolve(stream);
      } catch (error) {
        stream.getTracks().forEach((track) => track.stop());
        reject(error);
      }
    }, (error: unknown) => {
      clearTimeout(timeout);
      if (expired) return;
      reject(new Error(mediaErrorMessage(error, video)));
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
