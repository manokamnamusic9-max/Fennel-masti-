import React, { useCallback, useEffect, useRef, useState } from 'react';

export type PermissionKey = 'media' | 'camera' | 'microphone' | 'notifications';

export type PermissionStatesMap = Record<PermissionKey, boolean>;

const PERMISSION_KEYS: PermissionKey[] = ['media', 'camera', 'microphone', 'notifications'];

const DEFAULT_STATES: PermissionStatesMap = {
  media: false,
  camera: false,
  microphone: false,
  notifications: false,
};

export async function readCurrentPermissionStates(): Promise<PermissionStatesMap> {
  const result: PermissionStatesMap = { ...DEFAULT_STATES };
  if (typeof window === 'undefined') return result;

  const bridge = (window as any).AndroidBridge;
  if (bridge && typeof bridge.getPermissionStatesJson === 'function') {
    try {
      const parsed = JSON.parse(bridge.getPermissionStatesJson() || '{}');
      return {
        media: Boolean(parsed.media),
        camera: Boolean(parsed.camera),
        microphone: Boolean(parsed.microphone),
        notifications: Boolean(parsed.notifications),
      };
    } catch {
      return result;
    }
  }

  try {
    if (typeof Notification !== 'undefined') {
      result.notifications = Notification.permission === 'granted';
    } else {
      result.notifications = true;
    }
  } catch {
    result.notifications = false;
  }

  try {
    const perms: any = (navigator as any)?.permissions;
    if (perms && typeof perms.query === 'function') {
      try {
        const camStatus = await perms.query({ name: 'camera' });
        result.camera = camStatus?.state === 'granted';
      } catch {}
      try {
        const micStatus = await perms.query({ name: 'microphone' });
        result.microphone = micStatus?.state === 'granted';
      } catch {}
    }
  } catch {}

  result.media = true;
  return result;
}

const PERMISSION_STORAGE_PREFIX = '@masti_post_login_permissions_v2_';

type PermissionHostListener = (visible: boolean, accountId?: string, manual?: boolean) => void;
const hostListeners = new Set<PermissionHostListener>();

export function openPermissionsGuide(accountId?: string) {
  hostListeners.forEach((fn) => fn(true, accountId, true));
}

export async function triggerPostLoginPermissions(
  accountId?: string,
  options?: { forceOnFreshLogin?: boolean },
) {
  if (typeof window === 'undefined') return;
  const key = accountId ? `${PERMISSION_STORAGE_PREFIX}${accountId}` : `${PERMISSION_STORAGE_PREFIX}guest`;
  if (!options?.forceOnFreshLogin) {
    try {
      if (localStorage.getItem(key) === 'done') return;
    } catch {}
  }

  const isNativeAndroid = Boolean((window as any).AndroidBridge?.requestSinglePermission);
  const current = await readCurrentPermissionStates();
  const hasPending = PERMISSION_KEYS.some((permKey) => {
    if (!isNativeAndroid && permKey === 'media') return false;
    return !current[permKey];
  });

  if (!hasPending) {
    try {
      localStorage.setItem(key, 'done');
    } catch {}
    return;
  }

  hostListeners.forEach((fn) => fn(true, accountId, false));
}

interface SequentialPermissionsModalProps {
  visible: boolean;
  manualMode?: boolean;
  onComplete: () => void;
}

export default function SequentialPermissionsModal({
  visible,
  manualMode = false,
  onComplete,
}: SequentialPermissionsModalProps) {
  const runningRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!visible || runningRef.current) return;
    runningRef.current = true;
    let cancelled = false;

    const runNativeSequence = async () => {
      const bridge = typeof window !== 'undefined' ? (window as any).AndroidBridge : null;
      const isNativeAndroid = Boolean(bridge && typeof bridge.requestSinglePermission === 'function');
      const current = await readCurrentPermissionStates();

      if (isNativeAndroid) {
        let anyDeniedInManual = false;
        for (const permKey of PERMISSION_KEYS) {
          if (cancelled || !mountedRef.current) break;
          if (current[permKey]) continue;

          const granted = await new Promise<boolean>((resolve) => {
            let settled = false;
            const finish = (ok: boolean) => {
              if (settled) return;
              settled = true;
              clearTimeout(timeoutId);
              resolve(ok);
            };
            const timeoutId = setTimeout(() => finish(false), 30000);
            (window as any).__onNativePermissionResult = (key: string, isGranted: boolean) => {
              if (key === permKey) {
                finish(Boolean(isGranted));
              }
            };
            try {
              bridge.requestSinglePermission(permKey);
            } catch {
              finish(false);
            }
          });

          if (!granted) {
            anyDeniedInManual = true;
          }
        }

        if (manualMode && anyDeniedInManual && typeof bridge.openAppPermissionSettings === 'function') {
          const latest = await readCurrentPermissionStates();
          const stillMissing = PERMISSION_KEYS.some((k) => !latest[k]);
          if (stillMissing) {
            try {
              bridge.openAppPermissionSettings();
            } catch {}
          }
        }
      } else if (manualMode && typeof navigator !== 'undefined') {
        try {
          if (!current.camera && navigator?.mediaDevices?.getUserMedia) {
            const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
            stream.getTracks().forEach((t) => t.stop());
          }
        } catch {}
        try {
          if (!current.microphone && navigator?.mediaDevices?.getUserMedia) {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            stream.getTracks().forEach((t) => t.stop());
          }
        } catch {}
        try {
          if (!current.notifications && typeof Notification !== 'undefined' && typeof Notification.requestPermission === 'function') {
            await Notification.requestPermission();
          }
        } catch {}
      }

      runningRef.current = false;
      if (!cancelled && mountedRef.current) {
        onComplete();
      }
    };

    void runNativeSequence();

    return () => {
      cancelled = true;
      runningRef.current = false;
    };
  }, [visible, manualMode, onComplete]);

  return null;
}

export const SequentialPermissionsHost: React.FC = () => {
  const [visible, setVisible] = useState(false);
  const [accountId, setAccountId] = useState<string | undefined>(undefined);
  const [manualMode, setManualMode] = useState(false);

  useEffect(() => {
    const listener: PermissionHostListener = (nextVisible, nextAccountId, isManual) => {
      setAccountId(nextAccountId);
      setManualMode(Boolean(isManual));
      setVisible(nextVisible);
    };
    hostListeners.add(listener);
    return () => {
      hostListeners.delete(listener);
    };
  }, []);

  const handleComplete = useCallback(() => {
    const key = accountId
      ? `${PERMISSION_STORAGE_PREFIX}${accountId}`
      : `${PERMISSION_STORAGE_PREFIX}guest`;
    try {
      localStorage.setItem(key, 'done');
    } catch {}
    setVisible(false);
  }, [accountId]);

  return (
    <SequentialPermissionsModal
      visible={visible}
      manualMode={manualMode}
      onComplete={handleComplete}
    />
  );
};

