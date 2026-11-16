export const MediaTypeOptions = {
  All: 'All',
  Videos: 'Videos',
  Images: 'Images',
} as const;

export const VideoExportPreset = {
  HighestQuality: 0,
  MediumQuality: 1,
  LowQuality: 2,
  Passthrough: 3,
} as const;

export type ImagePickerAsset = any;

export const requestMediaLibraryPermissionsAsync = async () => ({
  granted: true,
  status: 'granted',
  canAskAgain: true,
});

export const requestCameraPermissionsAsync = async () => ({
  granted: true,
  status: 'granted',
  canAskAgain: true,
});

export const launchImageLibraryAsync = (options?: any) => {
  return new Promise<{ canceled: boolean; assets: any[] }>((resolve) => {
    if (typeof document === 'undefined') {
      resolve({ canceled: true, assets: [] });
      return;
    }

    const input = document.createElement('input');
    input.type = 'file';

    const mediaTypes = options?.mediaTypes;
    let isVideo = false;
    let isImage = false;

    if (Array.isArray(mediaTypes)) {
      const joined = mediaTypes.map((t: any) => String(t).toLowerCase()).join(',');
      isVideo = joined.includes('video');
      isImage = joined.includes('image');
    } else if (typeof mediaTypes === 'string') {
      const lower = mediaTypes.toLowerCase();
      isVideo = lower.includes('video') || lower === 'videos';
      isImage = lower.includes('image') || lower === 'images';
    } else {
      isVideo = true;
      isImage = true;
    }

    if (isVideo && !isImage) {
      input.accept = 'video/*,video/mp4,video/quicktime,video/webm,video/3gpp,video/x-m4v';
    } else if (isImage && !isVideo) {
      input.accept = 'image/*';
    } else {
      input.accept = 'video/*,video/mp4,video/quicktime,video/webm,image/*';
    }

    input.style.position = 'fixed';
    input.style.top = '0';
    input.style.left = '0';
    input.style.width = '1px';
    input.style.height = '1px';
    input.style.opacity = '0.001';
    input.style.overflow = 'hidden';
    input.style.zIndex = '-1';

    let resolved = false;
    let focusTimer: any = null;
    const cleanup = () => {
      if (focusTimer) {
        clearTimeout(focusTimer);
        focusTimer = null;
      }
      window.removeEventListener('focus', onWindowFocus);
      try {
        if (input.parentNode) {
          input.parentNode.removeChild(input);
        }
      } catch {}
    };

    const finishCanceled = () => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolve({ canceled: true, assets: [] });
    };

    const onWindowFocus = () => {
      if (focusTimer) clearTimeout(focusTimer);
      focusTimer = setTimeout(() => {
        if (!resolved && (!input.files || input.files.length === 0)) {
          finishCanceled();
        }
      }, 900);
    };

    input.onchange = (e: any) => {
      if (resolved) return;
      resolved = true;
      const file = e.target?.files?.[0];
      cleanup();
      if (file) {
        resolve({
          canceled: false,
          assets: [
            {
              uri: URL.createObjectURL(file),
              width: 720,
              height: 1280,
              type: file.type.startsWith('video') ? 'video' : 'image',
              fileName: file.name,
              fileSize: file.size,
              duration: 15,
            },
          ],
        });
      } else {
        resolve({ canceled: true, assets: [] });
      }
    };

    input.addEventListener('cancel', finishCanceled);
    window.addEventListener('focus', onWindowFocus, { once: true });

    document.body.appendChild(input);
    input.value = '';
    input.click();
  });
};

export const launchCameraAsync = (_options?: any) => {
  return new Promise<{ canceled: boolean; assets: any[] }>((resolve) => {
    if (typeof document === 'undefined') {
      resolve({ canceled: true, assets: [] });
      return;
    }

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.setAttribute('capture', 'user');
    input.style.position = 'fixed';
    input.style.top = '0';
    input.style.left = '0';
    input.style.width = '1px';
    input.style.height = '1px';
    input.style.opacity = '0.001';
    input.style.overflow = 'hidden';
    input.style.zIndex = '-1';

    let resolved = false;
    let focusTimer: any = null;
    const cleanup = () => {
      if (focusTimer) {
        clearTimeout(focusTimer);
        focusTimer = null;
      }
      window.removeEventListener('focus', onWindowFocus);
      try {
        if (input.parentNode) {
          input.parentNode.removeChild(input);
        }
      } catch {}
    };

    const finishCanceled = () => {
      if (resolved) return;
      resolved = true;
      cleanup();
      resolve({ canceled: true, assets: [] });
    };

    const onWindowFocus = () => {
      if (focusTimer) clearTimeout(focusTimer);
      focusTimer = setTimeout(() => {
        if (!resolved && (!input.files || input.files.length === 0)) {
          finishCanceled();
        }
      }, 900);
    };

    input.onchange = (e: any) => {
      if (resolved) return;
      resolved = true;
      const file = e.target?.files?.[0];
      cleanup();
      if (file) {
        resolve({
          canceled: false,
          assets: [
            {
              uri: URL.createObjectURL(file),
              width: 720,
              height: 1280,
              type: 'image',
              fileName: file.name,
              fileSize: file.size,
            },
          ],
        });
      } else {
        resolve({ canceled: true, assets: [] });
      }
    };

    input.addEventListener('cancel', finishCanceled);
    window.addEventListener('focus', onWindowFocus, { once: true });

    document.body.appendChild(input);
    input.value = '';
    input.click();
  });
};

export default {
  MediaTypeOptions,
  VideoExportPreset,
  requestMediaLibraryPermissionsAsync,
  requestCameraPermissionsAsync,
  launchImageLibraryAsync,
  launchCameraAsync,
};
