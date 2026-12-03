// Keeps the phone screen awake using the browser Screen Wake Lock API.

export interface WakeLockController {
  acquire: () => Promise<boolean>;
  release: () => Promise<void>;
}

/**
 * Creates a Wake Lock manager that requests a screen lock and re-acquires it
 * automatically when the browser tab becomes visible again.
 */
export function createWakeLockManager(): WakeLockController {
  let sentinel: WakeLockSentinel | null = null;
  let active = false;

  const handleVisibilityChange = async () => {
    if (active && document.visibilityState === 'visible') {
      await requestLock();
    }
  };

  async function requestLock(): Promise<boolean> {
    if (!('wakeLock' in navigator) || !navigator.wakeLock) {
      return false;
    }
    try {
      sentinel = await navigator.wakeLock.request('screen');
      sentinel.addEventListener('release', () => {
        sentinel = null;
      });
      return true;
    } catch {
      // Wake lock can fail in low-power mode or unsupported browsers; fail quietly.
      return false;
    }
  }

  return {
    async acquire() {
      active = true;
      document.addEventListener('visibilitychange', handleVisibilityChange);
      return requestLock();
    },
    async release() {
      active = false;
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (sentinel) {
        try {
          await sentinel.release();
        } catch {
          // Ignore release errors
        }
        sentinel = null;
      }
    },
  };
}
