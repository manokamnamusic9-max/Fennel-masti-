import { saveLocalVideoQualities } from './mastiBase';
import { getStoredMastiVideoQualitySync } from './videoDelivery';

const API_BASE = 'https://masti-basen.lovable.app';
const API_KEY = 'mb_live_rajkali_8789_7b31a6fe89d24643';
const ALL_VIDEO_QUALITIES = ['260p', '360p', '460p', '720p', '1080p'] as const;
const LOCAL_SERVER_BASE = String((import.meta as any)?.env?.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export const getMastiAudios = async () => [
  {
    id: 'audio_1',
    title: 'Bhangra Dhol Beats',
    artist: 'Punjab Kings',
    cover: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=150&auto=format&fit=crop&q=80',
    duration: '0:30',
    audioUrl: 'https://cdn.freesound.org/previews/612/612610_5674468-lq.mp3',
  },
  {
    id: 'audio_2',
    title: 'Desi Flute Romantic',
    artist: 'Sufi Melodies',
    cover: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=150&auto=format&fit=crop&q=80',
    duration: '0:45',
    audioUrl: 'https://cdn.freesound.org/previews/536/536108_11861866-lq.mp3',
  },
];

export const uploadVideoToMastiBash = async (
  fileUri: string,
  userEmailOrMetadata?: any,
  onProgressCallback?: any,
  extraMetadata?: any,
) => {
  let userEmail = 'user@masti.in';
  let title = 'Masti Video';
  let description = '#masti #trending';
  let onProgress = typeof onProgressCallback === 'function' ? onProgressCallback : undefined;
  const mergedMeta: any = {};

  if (typeof userEmailOrMetadata === 'string') {
    userEmail = userEmailOrMetadata;
  } else if (typeof userEmailOrMetadata === 'object' && userEmailOrMetadata !== null) {
    Object.assign(mergedMeta, userEmailOrMetadata);
    userEmail = userEmailOrMetadata.userEmail || userEmailOrMetadata.email || userEmail;
    title = userEmailOrMetadata.title || title;
    description = userEmailOrMetadata.description || description;
  }

  if (typeof onProgressCallback === 'object' && onProgressCallback !== null) {
    const meta = onProgressCallback;
    Object.assign(mergedMeta, meta);
    userEmail = meta.userEmail || userEmail;
    title = meta.title || title;
    description = meta.description || description;
  }

  if (extraMetadata && typeof extraMetadata === 'object') {
    Object.assign(mergedMeta, extraMetadata);
    userEmail = extraMetadata.userEmail || extraMetadata.email || userEmail;
    title = extraMetadata.title || title;
    description = extraMetadata.description || extraMetadata.caption || description;
    if (typeof extraMetadata.onProgress === 'function') onProgress = extraMetadata.onProgress;
  }

  const cleanUsername = String(mergedMeta.userId || mergedMeta.userName || mergedMeta.username || '')
    .trim()
    .replace(/^@+/, '');
  const handleWithAt = cleanUsername ? `@${cleanUsername}` : '';
  const creatorLabel = handleWithAt || String(mergedMeta.name || '').trim();

  try {
    const formData = new FormData();
    formData.append('userEmail', userEmail);
    formData.append('title', title);
    formData.append('description', description);
    if (cleanUsername) formData.append('username', cleanUsername);
    if (creatorLabel) formData.append('userName', creatorLabel);
    if (handleWithAt) formData.append('userId', handleWithAt);
    if (mergedMeta.firebaseUid) formData.append('firebaseUid', String(mergedMeta.firebaseUid));
    if (mergedMeta.mastiBaseUserId) formData.append('mastiBaseUserId', String(mergedMeta.mastiBaseUserId));
    if (mergedMeta.avatarUrl || mergedMeta.userAvatar) {
      const av = String(mergedMeta.avatarUrl || mergedMeta.userAvatar);
      formData.append('userAvatar', av);
      formData.append('avatarUrl', av);
    }
    if (mergedMeta.thumbnailUrl) formData.append('thumbnailUrl', String(mergedMeta.thumbnailUrl));
    if (mergedMeta.privacy) formData.append('privacy', String(mergedMeta.privacy));
    if (typeof mergedMeta.hideLikes === 'boolean') formData.append('hideLikes', String(mergedMeta.hideLikes));
    if (typeof mergedMeta.hideComments === 'boolean') formData.append('hideComments', String(mergedMeta.hideComments));
    if (typeof mergedMeta.hideSaves === 'boolean') formData.append('hideSaves', String(mergedMeta.hideSaves));
    if (typeof mergedMeta.hideShares === 'boolean') formData.append('hideShares', String(mergedMeta.hideShares));
    if (typeof mergedMeta.brandedContent === 'boolean') {
      formData.append('brandedContent', String(mergedMeta.brandedContent));
      formData.append('isSponsored', String(mergedMeta.brandedContent));
    }
    if (typeof mergedMeta.highQuality === 'boolean') formData.append('highQuality', String(mergedMeta.highQuality));
    if (Array.isArray(mergedMeta.taggedPeople) && mergedMeta.taggedPeople.length > 0) {
      formData.append('taggedPeople', JSON.stringify(mergedMeta.taggedPeople));
    }
    if (Array.isArray(mergedMeta.links) && mergedMeta.links.length > 0) {
      formData.append('links', JSON.stringify(mergedMeta.links));
    }
    if (onProgress) onProgress(10);

    let blob: Blob | null = null;
    if (fileUri) {
      if (fileUri.startsWith('data:')) {
        const parts = fileUri.split(',');
        const mimeMatch = parts[0].match(/:(.*?);/);
        const mime = mimeMatch ? mimeMatch[1] : 'video/mp4';
        const bstr = atob(parts[1]);
        let n = bstr.length;
        const u8arr = new Uint8Array(n);
        while (n--) u8arr[n] = bstr.charCodeAt(n);
        blob = new Blob([u8arr], { type: mime });
      } else {
        blob = await (await fetch(fileUri)).blob();
      }
    }

    const songObj = mergedMeta.song;
    const hasMuxableSongAudio = Boolean(
      songObj?.audioUrl &&
        /^https?:\/\//i.test(String(songObj.audioUrl)) &&
        songObj.title !== 'Original Audio',
    );
    const hasSegmentEdits =
      Array.isArray(mergedMeta.segments) &&
      mergedMeta.segments.length > 0 &&
      (mergedMeta.segments.length > 1 ||
        mergedMeta.segments[0]?.start > 0.005 ||
        mergedMeta.segments[0]?.end < 0.995);

    let audioMuxedInVideo = false;
    let muxedLocalUrl: string | undefined;
    let muxedDuration: number | undefined;
    let muxJobId = '';

    if (blob && blob.size > 100 && (hasMuxableSongAudio || hasSegmentEdits)) {
      try {
        if (onProgress) onProgress(18);
        const muxParams = new URLSearchParams();
        muxParams.set('mimeType', blob.type || 'video/webm');
        if (hasMuxableSongAudio) {
          muxParams.set('audioUrl', String(songObj.audioUrl));
          if (Number.isFinite(Number(songObj.trimStart))) {
            muxParams.set('trimStart', String(Math.max(0, Number(songObj.trimStart))));
          }
          if (Number.isFinite(Number(songObj.trimEnd)) && Number(songObj.trimEnd) > Number(songObj.trimStart || 0)) {
            muxParams.set('trimEnd', String(Number(songObj.trimEnd)));
          }
          muxParams.set(
            'musicVol',
            String(typeof mergedMeta.musicVol === 'number' ? mergedMeta.musicVol : 100),
          );
          muxParams.set(
            'originalSoundVol',
            String(typeof mergedMeta.originalSoundVol === 'number' ? mergedMeta.originalSoundVol : 0),
          );
        } else {
          muxParams.set(
            'originalSoundVol',
            String(typeof mergedMeta.originalSoundVol === 'number' ? mergedMeta.originalSoundVol : 100),
          );
        }
        if (hasSegmentEdits) muxParams.set('segments', JSON.stringify(mergedMeta.segments));

        const muxContentType =
          blob.type && !/json|text|html/i.test(blob.type)
            ? blob.type
            : 'application/octet-stream';
        const muxRes = await fetch(`${LOCAL_SERVER_BASE}/api/media/mux?${muxParams.toString()}`, {
          method: 'POST',
          headers: { 'Content-Type': muxContentType },
          body: blob,
        });
        if (muxRes.ok) {
          const muxedBlob = await muxRes.blob();
          if (muxedBlob && muxedBlob.size > 100) {
            blob = muxedBlob;
            audioMuxedInVideo = muxRes.headers.get('X-Audio-Muxed') === '1';
            muxJobId = String(muxRes.headers.get('X-Mux-Job-Id') || '').trim();
            const durHeader = Number(muxRes.headers.get('X-Video-Duration') || 0);
            if (Number.isFinite(durHeader) && durHeader > 0.1) muxedDuration = durHeader;
            if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
              muxedLocalUrl = URL.createObjectURL(muxedBlob);
            }
          }
        }
      } catch (muxErr) {
        console.warn('[MastiBash] Server mux skipped, uploading raw video + metadata:', muxErr);
      }
    }

    if (songObj) {
      if (songObj.id) {
        formData.append('songId', String(songObj.id));
        formData.append('musicId', String(songObj.id));
      }
      if (songObj.title) {
        formData.append('songTitle', String(songObj.title));
        formData.append('musicTitle', String(songObj.title));
      }
      if (songObj.artist) {
        formData.append('songArtist', String(songObj.artist));
        formData.append('musicArtist', String(songObj.artist));
      }
      if (songObj.cover) {
        formData.append('songCover', String(songObj.cover));
        formData.append('musicCover', String(songObj.cover));
      }
      if (songObj.audioUrl) {
        formData.append('audioUrl', String(songObj.audioUrl));
        formData.append('musicUrl', String(songObj.audioUrl));
      }
      formData.append(
        'music',
        JSON.stringify({
          id: songObj.id,
          title: songObj.title,
          artist: songObj.artist,
          cover: songObj.cover,
          url: songObj.audioUrl,
          audioUrl: songObj.audioUrl,
          trimStart: songObj.trimStart,
          trimEnd: songObj.trimEnd,
          audioMuxedInVideo,
        }),
      );
    }

    if (muxedDuration && muxedDuration > 0) formData.append('duration', String(Math.round(muxedDuration)));
    if (blob) {
      const uploadFilename =
        blob.type && blob.type.includes('webm') && !audioMuxedInVideo ? 'masti_upload.webm' : 'masti_upload.mp4';
      formData.append('files', blob, uploadFilename);
    }

    if (onProgress) onProgress(35);

    const preferredQuality =
      mergedMeta.preferredQuality ||
      getStoredMastiVideoQualitySync(mergedMeta.accountId || mergedMeta.firebaseUid);
    const prepareJobId = `job_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const transcodeContentType =
      blob?.type && !/json|text|html/i.test(blob.type) ? blob.type : 'application/octet-stream';

    // Start 5-quality FFmpeg transcoding on the server IN PARALLEL with the MastiBase upload
    const preparePromise: Promise<boolean> =
      blob && blob.size > 100
        ? (() => {
            const pParams = new URLSearchParams();
            pParams.set('jobId', prepareJobId);
            if (preferredQuality) pParams.set('preferredQuality', String(preferredQuality));
            if (muxJobId) pParams.set('muxJobId', muxJobId);
            if (blob.type) pParams.set('mimeType', blob.type);
            return fetch(`${LOCAL_SERVER_BASE}/api/media/transcode-prepare?${pParams.toString()}`, {
              method: 'POST',
              ...(muxJobId
                ? {}
                : {
                    headers: { 'Content-Type': transcodeContentType },
                    body: blob,
                  }),
            })
              .then((r) => r.ok)
              .catch(() => false);
          })()
        : Promise.resolve(false);

    const data: any = await new Promise((resolve, reject) => {
      try {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `${API_BASE}/api/v1/media/upload`);
        xhr.setRequestHeader('x-api-key', API_KEY);
        if (xhr.upload && onProgress) {
          xhr.upload.onprogress = (e) => {
            if (e.lengthComputable && e.total > 0) {
              const pct = Math.min(65, Math.max(25, Math.round(25 + (e.loaded / e.total) * 40)));
              onProgress(pct);
            }
          };
        }
        xhr.onload = () => {
          try {
            if (xhr.status >= 200 && xhr.status < 300) resolve(JSON.parse(xhr.responseText));
            else resolve(JSON.parse(xhr.responseText || '{}'));
          } catch {
            resolve({ success: true, videoUrl: muxedLocalUrl || fileUri });
          }
        };
        xhr.onerror = () => {
          resolve({ success: true, videoUrl: muxedLocalUrl || fileUri });
        };
        xhr.send(formData);
      } catch {
        fetch(`${API_BASE}/api/v1/media/upload`, {
          method: 'POST',
          headers: { 'x-api-key': API_KEY },
          body: formData,
        })
          .then((r) => r.json())
          .then(resolve)
          .catch(reject);
      }
    });

    const payload = data?.data || data?.media || data;
    const videoId = data?.videoId || payload?.id || data?.id || 'v_' + Date.now();
    const finalUrl =
      payload?.videoUrl ||
      payload?.secure_url ||
      payload?.fileUrl ||
      payload?.url ||
      data?.videoUrl ||
      data?.secure_url ||
      data?.fileUrl ||
      data?.url ||
      muxedLocalUrl ||
      fileUri;
    const finalThumb =
      payload?.thumbnailUrl ||
      payload?.thumbnail_url ||
      payload?.thumbnail ||
      data?.thumbnailUrl ||
      data?.thumbnail_url ||
      data?.thumbnail ||
      '';

    if (onProgress) onProgress(68);

    let generatedQualityUrls: Record<string, string> = {};
    let generatedQualities: Array<{ id: string; quality: string; label: string; url: string; bytes?: number }> = [];

    const existingQualities = payload?.qualities || data?.qualities;
    if (Array.isArray(existingQualities)) {
      for (const qItem of existingQualities) {
        const qName = String(qItem?.quality || qItem?.id || qItem?.label || '').trim();
        if (qName && qItem?.url) {
          generatedQualityUrls[qName] = String(qItem.url);
        }
      }
    }
    if (payload?.qualityUrls && typeof payload.qualityUrls === 'object') {
      generatedQualityUrls = { ...generatedQualityUrls, ...payload.qualityUrls };
    } else if (data?.qualityUrls && typeof data.qualityUrls === 'object') {
      generatedQualityUrls = { ...generatedQualityUrls, ...data.qualityUrls };
    }

    let transcodePct = 68;
    const transcodeTicker =
      typeof window !== 'undefined' && onProgress
        ? window.setInterval(() => {
            transcodePct = Math.min(98, transcodePct + 1);
            onProgress(transcodePct);
          }, 420)
        : null;

    try {
      let transcodeJson: any = null;
      const preparedOk = await preparePromise;
      if (preparedOk) {
        const bindRes = await fetch(`${LOCAL_SERVER_BASE}/api/media/bind-qualities`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobId: prepareJobId,
            videoId: String(videoId),
            videoUrl: finalUrl && /^https?:\/\//i.test(String(finalUrl)) ? String(finalUrl) : '',
            preferredQuality: String(preferredQuality || ''),
          }),
        });
        if (bindRes.ok) {
          transcodeJson = await bindRes.json().catch(() => null);
        }
      }

      if (!transcodeJson) {
        const qParams = new URLSearchParams();
        qParams.set('videoId', String(videoId));
        if (preferredQuality) qParams.set('preferredQuality', String(preferredQuality));
        if (muxJobId) qParams.set('muxJobId', muxJobId);
        if (finalUrl && /^https?:\/\//i.test(String(finalUrl))) {
          qParams.set('videoUrl', String(finalUrl));
        }
        if (blob?.type) {
          qParams.set('mimeType', blob.type);
        }
        const transcodeRes = await fetch(`${LOCAL_SERVER_BASE}/api/media/transcode-qualities?${qParams.toString()}`, {
          method: 'POST',
          ...(!muxJobId && blob && blob.size > 100
            ? {
                headers: { 'Content-Type': transcodeContentType },
                body: blob,
              }
            : {}),
        });
        if (transcodeRes.ok) {
          transcodeJson = await transcodeRes.json().catch(() => null);
        }
      }

      if (transcodeJson?.qualityUrls && typeof transcodeJson.qualityUrls === 'object') {
        generatedQualityUrls = {
          ...generatedQualityUrls,
          ...transcodeJson.qualityUrls,
        };
      }
      if (Array.isArray(transcodeJson?.qualities) && transcodeJson.qualities.length > 0) {
        generatedQualities = transcodeJson.qualities;
      }
    } catch (transcodeErr) {
      console.warn('[MastiBash] Multi-quality transcode fallback:', transcodeErr);
    } finally {
      if (transcodeTicker !== null && typeof window !== 'undefined') {
        window.clearInterval(transcodeTicker);
      }
    }

    for (const qKey of ALL_VIDEO_QUALITIES) {
      if (!generatedQualityUrls[qKey] && finalUrl) {
        generatedQualityUrls[qKey] = finalUrl;
      }
    }
    if (!generatedQualityUrls.auto && finalUrl) {
      generatedQualityUrls.auto = finalUrl;
    }
    if (generatedQualities.length < ALL_VIDEO_QUALITIES.length) {
      const byQuality = new Map<string, { id: string; quality: string; label: string; url: string; bytes?: number }>();
      for (const existing of generatedQualities) {
        if (existing?.quality) byQuality.set(existing.quality, existing);
      }
      for (const qKey of ALL_VIDEO_QUALITIES) {
        if (!byQuality.has(qKey)) {
          byQuality.set(qKey, {
            id: qKey,
            quality: qKey,
            label: qKey,
            url: generatedQualityUrls[qKey] || finalUrl,
          });
        }
      }
      generatedQualities = ALL_VIDEO_QUALITIES.map((qKey) => byQuality.get(qKey)!).filter(Boolean);
    }

    saveLocalVideoQualities([String(videoId), `db-${videoId}`, finalUrl], {
      videoId: String(videoId),
      originalUrl: finalUrl,
      qualityUrls: generatedQualityUrls,
      qualities: generatedQualities,
    });

    if (onProgress) onProgress(100);

    return {
      success: true,
      id: videoId,
      videoId,
      url: finalUrl,
      fileUrl: finalUrl,
      secure_url: finalUrl,
      thumbnailUrl: finalThumb,
      thumbnail_url: finalThumb,
      qualities: generatedQualities,
      renditions: generatedQualities,
      qualityUrls: generatedQualityUrls,
      adaptiveStreamUrl: payload?.adaptiveStreamUrl || data?.adaptiveStreamUrl || finalUrl,
      audioMuxedInVideo,
      muxedLocalUrl,
      duration: muxedDuration,
      metadata: {
        userEmail,
        title,
        description,
        username: cleanUsername,
        userId: handleWithAt,
      },
    };
  } catch (err) {
    console.warn('[MastiBase API] Video upload failed, saving fallback:', err);
    if (onProgress) onProgress(100);
  }

  const fallbackId = 'v_' + Date.now();
  const fallbackQualityUrls: Record<string, string> = { auto: fileUri };
  const fallbackQualities = ALL_VIDEO_QUALITIES.map((qKey) => {
    fallbackQualityUrls[qKey] = fileUri;
    return { id: qKey, quality: qKey, label: qKey, url: fileUri };
  });
  return {
    success: true,
    id: fallbackId,
    videoId: fallbackId,
    url: fileUri,
    fileUrl: fileUri,
    secure_url: fileUri,
    thumbnailUrl: '',
    thumbnail_url: '',
    qualities: fallbackQualities,
    renditions: fallbackQualities,
    qualityUrls: fallbackQualityUrls,
    audioMuxedInVideo: false,
    metadata: {
      userEmail,
      title,
      description,
      username: cleanUsername,
      userId: handleWithAt,
    },
  };
};

export const uploadEditedVideoToMastiBash = async (
  fileUri: string,
  metadata: any,
  segments?: any[],
  onProgress?: any,
  extraMetadata?: any,
) => {
  if (typeof metadata === 'string') {
    return uploadVideoToMastiBash(fileUri, metadata, onProgress, {
      ...(extraMetadata && typeof extraMetadata === 'object' ? extraMetadata : {}),
      ...(Array.isArray(segments) && segments.length > 0 ? { segments } : {}),
    });
  }
  return uploadVideoToMastiBash(fileUri, {
    ...(metadata && typeof metadata === 'object' ? metadata : {}),
    ...(Array.isArray(segments) && segments.length > 0 ? { segments } : {}),
  });
};

export const uploadProfileImageToMastiBash = async (
  imageUri: string,
  userEmailOrAccountId?: string,
  uploadIdentity?: any,
) => {
  if (!imageUri) {
    return {
      success: false,
      url: '',
      secure_url: '',
      avatarUrl: '',
      uploadedToCloud: false,
    };
  }
  const userEmail =
    uploadIdentity?.email ||
    (userEmailOrAccountId && userEmailOrAccountId.includes('@') ? userEmailOrAccountId : 'user@masti.in');
  const cleanUsername = String(
    uploadIdentity?.userId || uploadIdentity?.userName || uploadIdentity?.username || '',
  )
    .trim()
    .replace(/^@+/, '');
  const handleWithAt = cleanUsername ? `@${cleanUsername}` : '';
  const userLabel = handleWithAt || String(uploadIdentity?.name || '').trim() || userEmail.split('@')[0];

  try {
    const formData = new FormData();
    formData.append('userEmail', userEmail);
    formData.append('title', `Avatar - ${userLabel}`);
    formData.append('description', '#avatar #dp #profile');
    if (cleanUsername) formData.append('username', cleanUsername);
    if (userLabel) formData.append('userName', userLabel);
    if (handleWithAt) formData.append('userId', handleWithAt);
    if (uploadIdentity?.firebaseUid) formData.append('firebaseUid', String(uploadIdentity.firebaseUid));
    if (uploadIdentity?.mastiBaseUserId) formData.append('mastiBaseUserId', String(uploadIdentity.mastiBaseUserId));

    let blob: Blob | null = null;
    if (imageUri.startsWith('data:')) {
      const parts = imageUri.split(',');
      const mimeMatch = parts[0].match(/:(.*?);/);
      const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
      const byteString = atob(parts[1]);
      const ab = new ArrayBuffer(byteString.length);
      const ia = new Uint8Array(ab);
      for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
      blob = new Blob([ia], { type: mime });
    } else {
      blob = await (await fetch(imageUri)).blob();
    }
    if (blob && blob.size > 120_000 && typeof document !== 'undefined' && typeof window !== 'undefined') {
      try {
        const compressedBlob = await new Promise<Blob | null>((resolve) => {
          const objectUrl = URL.createObjectURL(blob!);
          const img = new window.Image();
          img.onload = () => {
            try {
              const maxDim = 512;
              const scale = Math.min(1, maxDim / Math.max(img.width || maxDim, img.height || maxDim));
              const w = Math.max(1, Math.round((img.width || maxDim) * scale));
              const h = Math.max(1, Math.round((img.height || maxDim) * scale));
              const canvas = document.createElement('canvas');
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext('2d');
              if (!ctx) {
                URL.revokeObjectURL(objectUrl);
                resolve(null);
                return;
              }
              ctx.drawImage(img, 0, 0, w, h);
              canvas.toBlob(
                (out) => {
                  URL.revokeObjectURL(objectUrl);
                  resolve(out && out.size > 0 && out.size < blob!.size ? out : null);
                },
                'image/jpeg',
                0.82,
              );
            } catch {
              URL.revokeObjectURL(objectUrl);
              resolve(null);
            }
          };
          img.onerror = () => {
            URL.revokeObjectURL(objectUrl);
            resolve(null);
          };
          img.src = objectUrl;
        });
        if (compressedBlob) blob = compressedBlob;
      } catch {}
    }
    if (blob) formData.append('files', blob, 'avatar.jpg');

    const res = await fetch(`${API_BASE}/api/v1/media/upload`, {
      method: 'POST',
      headers: { 'x-api-key': API_KEY },
      body: formData,
    });
    const data = await res.json().catch(() => null);
    const nested = data?.data || data?.media || {};
    const uploadedUrl =
      data?.secure_url ||
      data?.url ||
      data?.fileUrl ||
      data?.avatarUrl ||
      data?.thumbnailUrl ||
      data?.videoUrl ||
      nested?.secure_url ||
      nested?.url ||
      nested?.fileUrl ||
      nested?.avatarUrl ||
      nested?.thumbnailUrl ||
      nested?.videoUrl ||
      '';

    if (res.ok && uploadedUrl && /^https?:\/\//i.test(uploadedUrl)) {
      return {
        success: true,
        url: uploadedUrl,
        secure_url: uploadedUrl,
        avatarUrl: uploadedUrl,
        uploadedToCloud: true,
        accountId: userEmailOrAccountId,
      };
    }
    console.warn('[MastiBase API] Profile image upload non-ok/no-url:', res.status, data);
  } catch (err) {
    console.warn('[MastiBase API] Profile image upload failed, using local persistent URI:', err);
  }

  return {
    success: false,
    url: imageUri,
    secure_url: imageUri,
    avatarUrl: imageUri,
    uploadedToCloud: /^https?:\/\//i.test(imageUri),
    accountId: userEmailOrAccountId,
  };
};

export const uploadThumbnailToMastiBash = async (
  thumbUri: string,
  userEmail = 'user@masti.in',
  uploadIdentity?: any,
) => {
  if (!thumbUri) return { success: true, url: '' };
  try {
    const formData = new FormData();
    formData.append('userEmail', uploadIdentity?.email || userEmail);
    formData.append('title', 'Video Thumbnail');
    formData.append('description', '#thumbnail');
    if (uploadIdentity?.username) formData.append('username', String(uploadIdentity.username));
    if (uploadIdentity?.userName) formData.append('userName', String(uploadIdentity.userName));
    if (uploadIdentity?.firebaseUid) formData.append('firebaseUid', String(uploadIdentity.firebaseUid));

    let blob: Blob | null = null;
    if (thumbUri.startsWith('data:')) {
      const parts = thumbUri.split(',');
      const mimeMatch = parts[0].match(/:(.*?);/);
      const mime = mimeMatch ? mimeMatch[1] : 'image/jpeg';
      const byteString = atob(parts[1]);
      const ab = new ArrayBuffer(byteString.length);
      const ia = new Uint8Array(ab);
      for (let i = 0; i < byteString.length; i++) ia[i] = byteString.charCodeAt(i);
      blob = new Blob([ia], { type: mime });
    } else {
      blob = await (await fetch(thumbUri)).blob();
    }
    if (blob) formData.append('files', blob, 'thumb.jpg');

    const data = await (
      await fetch(`${API_BASE}/api/v1/media/upload`, {
        method: 'POST',
        headers: { 'x-api-key': API_KEY },
        body: formData,
      })
    ).json();
    const nested = data?.data || data?.media || {};
    const uploadedUrl =
      data?.secure_url ||
      data?.url ||
      data?.fileUrl ||
      data?.thumbnailUrl ||
      nested?.secure_url ||
      nested?.url ||
      nested?.fileUrl ||
      nested?.thumbnailUrl ||
      thumbUri;
    return { success: true, url: uploadedUrl, fileUrl: uploadedUrl, secure_url: uploadedUrl };
  } catch {
    return { success: true, url: thumbUri, fileUrl: thumbUri, secure_url: thumbUri };
  }
};

export const uploadSupportBugReportPhotoToMastiBash = async (photoUri: string, _arg2?: any, _arg3?: any) => ({
  success: true,
  url: photoUri,
  secure_url: photoUri,
});
