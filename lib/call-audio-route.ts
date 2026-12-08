// Voice-call output routing for the single <audio> element that plays remote
// audio for both Agora and WebRTC (the app never calls Agora's play(), so
// Agora's setPlaybackDevice has no effect here).
//
// Web limits: Android Chrome has no HTMLMediaElement.setSinkId, and iOS Safari's
// setSinkId can resolve without switching (WebKit bug 320087, single-track
// WebRTC audio). A speaker toggle is therefore offered only where both an
// earpiece and a speaker output are listed and setSinkId is trusted.

export type VoiceRoute = { canToggle: boolean; speakerOn: boolean; switching: boolean };
export type VoiceRouteControl = { setSpeaker: (on: boolean) => Promise<void>; dispose: () => void };

type SinkAudio = HTMLAudioElement & { setSinkId?: (id: string) => Promise<void>; sinkId?: string };
type AudioSessionLike = { type: string };

const SPEAKER = /speaker/i;
const EARPIECE = /earpiece|receiver|handset/i;
const HEADSET = /head(set|phone)|bluetooth|airpods|buds/i;

const isIosWebKit = () => /iPad|iPhone|iPod/.test(navigator.userAgent)
  || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

export function startVoiceRoute(audio: HTMLAudioElement, onChange: (state: VoiceRoute) => void): VoiceRouteControl {
  const el = audio as SinkAudio;
  const session = (navigator as Navigator & { audioSession?: AudioSessionLike }).audioSession;
  const previousType = session?.type;
  // iOS Safari: declare a call session so the system may use the receiver, not the loudspeaker.
  if (session) try { session.type = 'play-and-record'; } catch { /* value unsupported */ }

  let disposed = false;
  let switching = false;
  let canToggle = false;
  let speakerId: string | null = null;
  let earpieceId: string | null = null;
  const devices = navigator.mediaDevices;

  const publish = () => {
    if (disposed) return;
    onChange({ canToggle, switching, speakerOn: canToggle && !!speakerId && el.sinkId === speakerId });
  };

  const probe = async () => {
    canToggle = false;
    if (typeof el.setSinkId !== 'function' || isIosWebKit() || !devices?.enumerateDevices) return publish();
    try {
      const outputs = (await devices.enumerateDevices()).filter((device) => device.kind === 'audiooutput');
      if (disposed) return;
      if (outputs.some((device) => HEADSET.test(device.label))) {
        // Headset connected: let the system route to it.
        if (el.sinkId) await el.setSinkId('');
        return publish();
      }
      speakerId = outputs.find((device) => SPEAKER.test(device.label))?.deviceId ?? null;
      earpieceId = outputs.find((device) => EARPIECE.test(device.label))?.deviceId ?? null;
      if (speakerId && earpieceId) {
        if (el.sinkId !== speakerId && el.sinkId !== earpieceId) await el.setSinkId(earpieceId);
        canToggle = el.sinkId === speakerId || el.sinkId === earpieceId;
      }
    } catch {
      canToggle = false;
    }
    publish();
  };

  devices?.addEventListener?.('devicechange', probe);
  void probe();

  return {
    async setSpeaker(on) {
      const target = on ? speakerId : earpieceId;
      if (!canToggle || switching || !target || !el.setSinkId) return;
      switching = true;
      publish();
      try { await el.setSinkId(target); } catch { /* state below is read back from sinkId */ }
      switching = false;
      publish();
    },
    dispose() {
      disposed = true;
      devices?.removeEventListener?.('devicechange', probe);
      if (el.sinkId) void el.setSinkId?.('').catch(() => undefined);
      if (session && previousType !== undefined) try { session.type = previousType; } catch { /* ignore */ }
    },
  };
}
