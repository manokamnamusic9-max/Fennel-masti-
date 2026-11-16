export interface VideoLinkEntry {
  url: string;
  title?: string;
  ctaText?: string;
  type?: string;
}

export interface ResolvedVideoLinkCta {
  url: string;
  title: string;
  ctaLabel: string;
  kind: 'app' | 'shop' | 'web';
  domainLabel: string;
  allLinks: VideoLinkEntry[];
}

export const normalizeVideoLinkHref = (rawUrl: unknown): string => {
  const trimmed = String(rawUrl ?? '')
    .trim()
    .replace(/[),.;!?]+$/, '');
  if (!trimmed) return '';
  if (/^(javascript|data|vbscript|file):/i.test(trimmed)) return '';
  if (/^(https?:|market:|intent:)/i.test(trimmed)) return trimmed;
  if (/^[a-z0-9-]+(\.[a-z0-9-]+)+([/:?#].*)?$/i.test(trimmed)) {
    return `https://${trimmed.replace(/^\/+/, '')}`;
  }
  return '';
};

const isInternalMediaAssetUrl = (url: string): boolean => {
  const lower = url.toLowerCase();
  const pathWithoutQuery = lower.split('?')[0].split('#')[0];
  if (
    /masti-basen\.lovable\.app\/(uploads|api\/v1\/media)/i.test(lower) ||
    /api\.dicebear\.com/i.test(lower) ||
    /saavncdn\.com/i.test(lower)
  ) {
    return true;
  }
  if (
    /\.(mp4|mov|m4v|webm|m3u8|mp3|wav|aac|m4a|jpe?g|png|webp|gif|bmp|svg|heic|heif)$/.test(
      pathWithoutQuery,
    )
  ) {
    return true;
  }
  return false;
};

const KNOWN_BARE_DOMAIN_RE =
  /(?:https?:\/\/|market:\/\/|(?:www\.|play\.google\.com\/|apps\.apple\.com\/|itunes\.apple\.com\/|appgallery\.huawei\.com\/|amzn\.(?:to|in)\/|amazon\.(?:in|com|co\.uk)\/|flipkart\.com\/|fkrt\.it\/|meesho\.com\/|myntra\.com\/|ajio\.com\/|shopsy\.in\/|nykaa\.com\/|tatacliq\.com\/|jiomart\.com\/|snapdeal\.com\/|bigbasket\.com\/|blinkit\.com\/|zeptonow\.com\/|myshopify\.com\/|shopify\.com\/))[^\s<>"']+/gi;

const extractUrlsFromText = (text: unknown): string[] => {
  const raw = String(text ?? '').trim();
  if (!raw) return [];
  const matches = raw.match(KNOWN_BARE_DOMAIN_RE) || [];
  const out: string[] = [];
  for (const m of matches) {
    const normalized = normalizeVideoLinkHref(m);
    if (normalized && !isInternalMediaAssetUrl(normalized)) {
      out.push(normalized);
    }
  }
  return out;
};

const coerceLinkEntry = (raw: any): VideoLinkEntry | null => {
  if (!raw) return null;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return coerceLinkEntry(parsed[0]);
        return coerceLinkEntry(parsed);
      } catch {
        // Fall through to URL extraction
      }
    }
    const href = normalizeVideoLinkHref(trimmed) || extractUrlsFromText(trimmed)[0] || '';
    if (!href || isInternalMediaAssetUrl(href)) return null;
    return { url: href };
  }
  if (typeof raw === 'object') {
    const candidateUrl =
      raw.url ??
      raw.href ??
      raw.link ??
      raw.linkUrl ??
      raw.ctaUrl ??
      raw.actionUrl ??
      raw.targetUrl ??
      raw.redirectUrl ??
      '';
    const href = normalizeVideoLinkHref(candidateUrl);
    if (!href || isInternalMediaAssetUrl(href)) return null;
    const title = String(raw.title ?? raw.label ?? raw.name ?? '').trim();
    const ctaText = String(
      raw.ctaText ?? raw.ctaLabel ?? raw.buttonText ?? raw.callToAction ?? raw.cta ?? '',
    ).trim();
    const type = String(raw.type ?? raw.category ?? raw.ctaType ?? raw.linkType ?? '').trim();
    return {
      url: href,
      ...(title ? { title } : {}),
      ...(ctaText ? { ctaText } : {}),
      ...(type ? { type } : {}),
    };
  }
  return null;
};

export const extractLinksFromVideoRecord = (record: any): VideoLinkEntry[] => {
  if (!record || typeof record !== 'object') return [];
  const collected: VideoLinkEntry[] = [];
  const seenUrls = new Set<string>();

  const pushEntry = (entry: VideoLinkEntry | null) => {
    if (!entry || !entry.url) return;
    const key = entry.url.trim();
    if (!key || seenUrls.has(key)) return;
    seenUrls.add(key);
    collected.push(entry);
  };

  // 1. Array or JSON-encoded array link fields
  const arrayCandidates = [
    record.links,
    record.savedLinks,
    record.adLinks,
    record.ctaLinks,
  ];
  for (const candidate of arrayCandidates) {
    if (!candidate) continue;
    if (Array.isArray(candidate)) {
      candidate.forEach((item) => pushEntry(coerceLinkEntry(item)));
    } else if (typeof candidate === 'string' && candidate.trim()) {
      try {
        const parsed = JSON.parse(candidate);
        if (Array.isArray(parsed)) {
          parsed.forEach((item) => pushEntry(coerceLinkEntry(item)));
        } else {
          pushEntry(coerceLinkEntry(parsed));
        }
      } catch {
        pushEntry(coerceLinkEntry(candidate));
      }
    }
  }

  // 2. Single link / CTA fields from MastiBase backend
  const topLevelTitle = String(record.linkTitle ?? '').trim();
  const topLevelCtaText = String(
    record.ctaText ??
      record.ctaLabel ??
      record.buttonText ??
      record.callToAction ??
      record.cta ??
      '',
  ).trim();
  const topLevelType = String(
    record.ctaType ?? record.linkType ?? record.adCategory ?? '',
  ).trim();

  const singleFieldCandidates = [
    record.ctaUrl,
    record.cta_url,
    record.linkUrl,
    record.link_url,
    record.adUrl,
    record.ad_url,
    record.actionUrl,
    record.action_url,
    record.productUrl,
    record.product_url,
    record.shopUrl,
    record.shop_url,
    record.appUrl,
    record.app_url,
    record.installUrl,
    record.install_url,
    record.externalUrl,
    record.external_url,
    record.redirectUrl,
    record.redirect_url,
    record.targetUrl,
    record.target_url,
    record.websiteUrl,
    record.website_url,
    record.buttonUrl,
    record.button_url,
    record.link,
  ];
  for (const candidate of singleFieldCandidates) {
    const entry = coerceLinkEntry(candidate);
    if (entry) {
      pushEntry({
        ...entry,
        title: entry.title || topLevelTitle || undefined,
        ctaText: entry.ctaText || topLevelCtaText || undefined,
        type: entry.type || topLevelType || undefined,
      });
    }
  }

  // 3. URLs pasted inside caption / description / title (e.g. MastiBase upload caption)
  const textFields = [
    record.caption,
    record.description,
    record.desc,
    record.title,
  ];
  for (const field of textFields) {
    const urls = extractUrlsFromText(field);
    for (const url of urls) {
      pushEntry({
        url,
        title: topLevelTitle || undefined,
        ctaText: topLevelCtaText || undefined,
        type: topLevelType || undefined,
      });
    }
  }

  return collected;
};

const APP_HOST_OR_PATH_RE =
  /^(?:market:|intent:)|(?:^|\.)(?:play\.google\.com|apps\.apple\.com|itunes\.apple\.com|appgallery\.huawei\.com|galaxystore\.samsung\.com|apps\.amazon\.com|apkpure\.[a-z.]+|uptodown\.com|taptap\.io|aptoide\.com|f-droid\.org|getapps\.com|indusappstore\.com)$/i;

const APP_URL_PATTERN_RE =
  /play\.google\.com\/store\/apps|apps\.apple\.com\/|itunes\.apple\.com\/|market:\/\/|\.apk(?:[?#]|$)/i;

const SHOP_HOST_RE =
  /(?:^|\.)(?:amazon\.[a-z.]+|amzn\.(?:to|in|com)|flipkart\.com|fkrt\.it|meesho\.com|myntra\.com|ajio\.com|nykaa\.com|snapdeal\.com|tatacliq\.com|jiomart\.com|bigbasket\.com|shopsy\.in|blinkit\.com|zepto(?:now)?\.com|instamart\.[a-z.]+|shopify\.com|myshopify\.com|ebay\.[a-z.]+|walmart\.com|etsy\.com|aliexpress\.com|alibaba\.com|shein\.[a-z.]+|purplle\.com|lenskart\.com|mamaearth\.in|boat-lifestyle\.com|bewakoof\.com|croma\.com|reliancedigital\.in|vijaysales\.com|shopclues\.com|limeroad\.com|firstcry\.com|1mg\.com|pharmeasy\.in|netmeds\.com|zivame\.com|urbanic\.com|decathlon\.in|ikea\.com)$/i;

const SHOP_URL_PATTERN_RE =
  /swiggy\.com\/instamart|\/(?:products?|dp|gp\/product|shop|store|cart|checkout)(?:\/|\?|$)/i;

const APP_KEYWORD_RE =
  /\b(install(\s+now)?|download\s+app|get\s+app|play\s*store|app\s*store|android\s+app|ios\s+app|apk)\b/i;

const SHOP_KEYWORD_RE =
  /\b(shop(\s+now)?|buy(\s+now)?|order(\s+now)?|shopping|e-?commerce|online\s+store|deal|discount)\b/i;

const extractDomainLabel = (url: string): string => {
  try {
    if (url.startsWith('market://')) return 'Google Play';
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, '');
    if (/play\.google\.com/i.test(host)) return 'Google Play';
    if (/apps\.apple\.com|itunes\.apple\.com/i.test(host)) return 'App Store';
    if (/amazon\.|amzn\./i.test(host)) return 'Amazon';
    if (/flipkart\.|fkrt\./i.test(host)) return 'Flipkart';
    if (/meesho\./i.test(host)) return 'Meesho';
    if (/myntra\./i.test(host)) return 'Myntra';
    if (/ajio\./i.test(host)) return 'AJIO';
    if (/shopsy\./i.test(host)) return 'Shopsy';
    return host;
  } catch {
    return 'Sponsored Link';
  }
};

export const stripUrlsFromVideoText = (rawText: unknown): string => {
  const raw = String(rawText ?? '').trim();
  if (!raw) return '';
  return raw
    .replace(KNOWN_BARE_DOMAIN_RE, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
};

export const resolveVideoLinkCta = (record: any): ResolvedVideoLinkCta | null => {
  const allLinks = extractLinksFromVideoRecord(record);
  if (allLinks.length === 0) return null;

  const primary = allLinks[0];
  const href = primary.url;
  let hostname = '';
  try {
    if (/^https?:/i.test(href)) {
      hostname = new URL(href).hostname.replace(/^www\./i, '').toLowerCase();
    }
  } catch {}

  const explicitType = String(
    primary.type ?? record?.ctaType ?? record?.linkType ?? record?.adCategory ?? '',
  )
    .trim()
    .toLowerCase();
  const explicitCta = String(
    primary.ctaText ??
      record?.ctaText ??
      record?.ctaLabel ??
      record?.buttonText ??
      record?.callToAction ??
      record?.cta ??
      '',
  ).trim();
  const titleHint = String(primary.title ?? '').trim();
  const combinedHints = [explicitType, explicitCta, titleHint].filter(Boolean).join(' ');

  let kind: 'app' | 'shop' | 'web' = 'web';
  if (
    explicitType === 'app' ||
    explicitType === 'install' ||
    APP_HOST_OR_PATH_RE.test(href) ||
    (hostname && APP_HOST_OR_PATH_RE.test(hostname)) ||
    APP_URL_PATTERN_RE.test(href) ||
    APP_KEYWORD_RE.test(combinedHints)
  ) {
    kind = 'app';
  } else if (
    explicitType === 'shop' ||
    explicitType === 'shopping' ||
    explicitType === 'ecommerce' ||
    explicitType === 'product' ||
    (hostname && SHOP_HOST_RE.test(hostname)) ||
    SHOP_URL_PATTERN_RE.test(href) ||
    SHOP_KEYWORD_RE.test(combinedHints)
  ) {
    kind = 'shop';
  }

  const isUrlLikeTitle = (value: string) =>
    /^(https?:|market:|www\.)/i.test(value) || /\.[a-z]{2,}(\/|$)/i.test(value);

  let ctaLabel = 'Learn More';
  if (kind === 'app') {
    ctaLabel = 'Install Now';
  } else if (kind === 'shop') {
    ctaLabel = 'Shop Now';
  } else if (explicitCta && !isUrlLikeTitle(explicitCta) && explicitCta.length <= 24) {
    ctaLabel = explicitCta;
  } else if (
    titleHint &&
    !isUrlLikeTitle(titleHint) &&
    titleHint.toLowerCase() !== 'link' &&
    titleHint.length <= 20
  ) {
    ctaLabel = titleHint;
  }

  return {
    url: href,
    title: titleHint && !isUrlLikeTitle(titleHint) ? titleHint : extractDomainLabel(href),
    ctaLabel,
    kind,
    domainLabel: extractDomainLabel(href),
    allLinks,
  };
};
