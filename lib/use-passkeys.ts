'use client';

import { useEffect, useState } from 'react';
import { arePasskeysEnabled } from '@/lib/supabase';

export function usePasskeys() {
  const [available, setAvailable] = useState(false);

  useEffect(() => {
    if (!window.isSecureContext || !window.PublicKeyCredential) return;
    const controller = new AbortController();
    arePasskeysEnabled(controller.signal)
      .then(enabled => {
        if (!controller.signal.aborted) setAvailable(enabled);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  return available;
}
