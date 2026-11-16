export type MastiVideoQuality = '260p' | '360p' | '460p' | '720p' | '1080p';

export const MASTI_VIDEO_DEFAULT_QUALITY: MastiVideoQuality = '260p';

export const MASTI_VIDEO_QUALITY_OPTIONS = [
  {
    id: '260p' as MastiVideoQuality,
    quality: '260p' as MastiVideoQuality,
    title: 'Basic (260p)',
    label: '260p',
    description: 'Lowest data usage, starts instantly',
  },
  {
    id: '360p' as MastiVideoQuality,
    quality: '360p' as MastiVideoQuality,
    title: 'Data Saver (360p)',
    label: '360p',
    description: 'Fast loading on slow networks',
  },
  {
    id: '460p' as MastiVideoQuality,
    quality: '460p' as MastiVideoQuality,
    title: 'Standard (460p)',
    label: '460p',
    description: 'Balanced performance and quality',
  },
  {
    id: '720p' as MastiVideoQuality,
    quality: '720p' as MastiVideoQuality,
    title: 'High Definition (720p)',
    label: '720p',
    description: 'Clear and sharp visuals',
  },
  {
    id: '1080p' as MastiVideoQuality,
    quality: '1080p' as MastiVideoQuality,
    title: 'Full HD (1080p)',
    label: '1080p',
    description: 'Highest visual detail',
  },
];

export const getMastiVideoQualityStorageKey = (accountId?: string) =>
  `@masti_video_quality_${accountId || 'global'}`;

export const isMastiVideoQuality = (val: any): val is MastiVideoQuality =>
  ['260p', '360p', '460p', '720p', '1080p'].includes(String(val));

const qualityChangeListeners = new Set<(quality: MastiVideoQuality) => void>();

export const subscribeMastiVideoQualityChange = (
  listener: (quality: MastiVideoQuality) => void,
): (() => void) => {
  qualityChangeListeners.add(listener);
  return () => {
    qualityChangeListeners.delete(listener);
  };
};

export const notifyMastiVideoQualityChange = (quality: MastiVideoQuality) => {
  qualityChangeListeners.forEach((listener) => {
    try {
      listener(quality);
    } catch {}
  });
};

export const getStoredMastiVideoQualitySync = (accountId?: string | null): MastiVideoQuality => {
  try {
    if (typeof localStorage !== 'undefined') {
      const accountVal = accountId
        ? localStorage.getItem(getMastiVideoQualityStorageKey(accountId))
        : null;
      if (isMastiVideoQuality(accountVal)) return accountVal;
      const globalVal = localStorage.getItem(getMastiVideoQualityStorageKey('global'));
      if (isMastiVideoQuality(globalVal)) return globalVal;
    }
  } catch {}
  return MASTI_VIDEO_DEFAULT_QUALITY;
};

export const persistMastiVideoQuality = (
  quality: MastiVideoQuality,
  accountId?: string | null,
) => {
  if (!isMastiVideoQuality(quality)) return;
  try {
    if (typeof localStorage !== 'undefined') {
      if (accountId) {
        localStorage.setItem(getMastiVideoQualityStorageKey(accountId), quality);
      }
      localStorage.setItem(getMastiVideoQualityStorageKey('global'), quality);
    }
  } catch {}
  notifyMastiVideoQualityChange(quality);
};

export const resolveMastiVideoQuality = (
  itemOrQuality: any,
  preferredQuality: MastiVideoQuality | 'auto' = '260p',
) => {
  let targetQuality: MastiVideoQuality | 'auto' = '260p';
  let item: any = null;
  if (typeof itemOrQuality === 'string' && (isMastiVideoQuality(itemOrQuality) || itemOrQuality === 'auto')) {
    targetQuality = itemOrQuality;
  } else if (itemOrQuality && typeof itemOrQuality === 'object') {
    item = itemOrQuality;
    if (preferredQuality && (isMastiVideoQuality(preferredQuality) || preferredQuality === 'auto')) {
      targetQuality = preferredQuality;
    }
  }

  const originalUrl = item?.videoUrl || item?.url || item?.mediaUrl || '';
  if (!item) return { quality: targetQuality, url: originalUrl, source: 'original' };

  if (targetQuality === 'auto') {
    const autoUrl = item.qualityUrls?.auto || originalUrl || item.qualityUrls?.['460p'] || '';
    return { quality: 'auto', url: autoUrl, source: 'original' };
  }

  if (item.qualityUrls && typeof item.qualityUrls === 'object') {
    const directUrl = item.qualityUrls[targetQuality];
    if (directUrl && typeof directUrl === 'string') {
      return { quality: targetQuality, url: directUrl, source: 'transcode' };
    }
  }
  const renditionList = Array.isArray(item.qualities) && item.qualities.length > 0
    ? item.qualities
    : Array.isArray(item.renditions)
      ? item.renditions
      : [];
  if (renditionList.length > 0) {
    const match = renditionList.find(
      (q: any) => q?.quality === targetQuality || q?.id === targetQuality || q?.label === targetQuality,
    );
    if (match?.url) return { quality: targetQuality, url: match.url, source: 'transcode' };
  }
  return { quality: targetQuality, url: originalUrl, source: 'original' };
};

export const getMastiBashQualityStreamUrl = (
  itemOrUrl: any,
  quality: MastiVideoQuality | 'auto' = '260p',
): string => {
  if (!itemOrUrl) return '';
  if (typeof itemOrUrl === 'string') return itemOrUrl;
  return resolveMastiVideoQuality(itemOrUrl, quality).url;
};
