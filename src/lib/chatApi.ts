import {
  MASTER_CREATOR_ADMIN_DISPLAY_NAME,
  MASTER_CREATOR_ADMIN_EMAIL,
  MASTER_CREATOR_ADMIN_HANDLE,
  deleteMastiBaseNotifications,
  getCachedMastiBaseAliases,
  getMastiBaseChatConversation,
  getMastiBaseChatNotifications,
  isMasterCreatorAdminIdentity,
  isPlaceholderActorValue,
  lookupMastiBaseUser,
  normalizeMastiAvatarUrl,
  resolveMasterAdminAvatar,
  saveMastiBaseUidMapping,
  sendMastiBaseChatMessage,
} from './mastiBase';

export interface PeerActivity {
  id?: string;
  peerId: string;
  unreadMessage: boolean;
  unreadCall: boolean;
  lastMessageAt?: string;
}

export interface RemoteChatMessage {
  id: string;
  clientId?: string;
  conversationId: string;
  senderId: string;
  senderAliases?: string[];
  senderName?: string;
  senderAvatar?: string;
  recipientId: string;
  recipientAliases?: string[];
  recipientName?: string;
  recipientAvatar?: string;
  text: string;
  createdAt: string;
  read?: boolean;
  sent?: boolean;
  isMine?: boolean;
}

export interface ChatConversationSummary {
  id: string;
  conversationId: string;
  conversationIds?: string[];
  notificationIds?: string[];
  peerId: string;
  peerName: string;
  peerAvatar: string;
  peerUserId?: string;
  peerEmail?: string;
  peerAuthId?: string;
  peerAliases?: string[];
  isOnline?: boolean;
  lastMessage: string;
  lastMessageAt: string;
  lastSenderIsMine?: boolean;
  hasUnreadIncoming?: boolean;
  participants?: string[];
  unreadCount?: number;
}

export interface DirectoryUser {
  primaryId: string;
  userId: string;
  name: string;
  avatar: string;
  email?: string;
  authUid?: string;
  mastiBaseUserId?: string;
  aliases: string[];
  isVerified?: boolean;
  isOnline?: boolean;
  lastSeenAt?: string;
  bio?: string;
  socialLinks?: Record<string, string>;
}

const normalizeHandle = (id: unknown): string =>
  String(id ?? '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();

export const chatConversationId = (id1: string, id2: string): string =>
  [normalizeHandle(id1), normalizeHandle(id2)].sort().join('__');

const isCapacitorNativeRuntime = (): boolean => {
  if (typeof window === 'undefined') return false;
  const w = window as any;
  return Boolean(w.Capacitor?.isNativePlatform?.() || w.AndroidBridge);
};

const PLACEHOLDER_CHAT_PEERS = new Set([
  '',
  'guest',
  'usr_anonymous',
  'anonymous',
  'local_user',
  'creator',
  'newuser',
  'user',
  'masti user',
  'masti creator',
  'someone',
  'user@masti.in',
]);

const isValidPeerId = (rawPeer: unknown, myOwnerSet?: Set<string>): boolean => {
  const peer = normalizeHandle(rawPeer);
  if (!peer || PLACEHOLDER_CHAT_PEERS.has(peer) || isPlaceholderActorValue(peer)) {
    return false;
  }
  if (myOwnerSet && myOwnerSet.has(peer)) return false;
  return true;
};

const expandOwnerAliases = (ownerIds: string[], primaryId?: string): string[] => {
  const seeds = [primaryId, ...(Array.isArray(ownerIds) ? ownerIds : [])]
    .map((v) => String(v ?? '').trim())
    .filter(Boolean);
  const cached = getCachedMastiBaseAliases(seeds);
  const out = new Set<string>();
  [...seeds, ...cached].forEach((val) => {
    const k = normalizeHandle(val);
    if (!k || PLACEHOLDER_CHAT_PEERS.has(k) || isPlaceholderActorValue(k)) return;
    out.add(k);
    if (k.includes('@')) {
      const local = k.split('@')[0]?.trim();
      if (local && !PLACEHOLDER_CHAT_PEERS.has(local) && !isPlaceholderActorValue(local)) {
        out.add(local);
      }
    }
  });
  return Array.from(out);
};

const readLocalConversations = (normMyId: string): ChatConversationSummary[] => {
  if (!normMyId) return [];
  try {
    const raw = localStorage.getItem(`@masti_conversations_${normMyId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const writeLocalConversations = (normMyId: string, list: ChatConversationSummary[]) => {
  if (!normMyId) return;
  try {
    localStorage.setItem(`@masti_conversations_${normMyId}`, JSON.stringify(list.slice(0, 120)));
  } catch {}
};

const upsertLocalConversation = (
  normMyId: string,
  entry: Partial<ChatConversationSummary> & { peerId: string },
) => {
  const normPeer = normalizeHandle(entry.peerId);
  if (!normMyId || !normPeer || normPeer === normMyId || PLACEHOLDER_CHAT_PEERS.has(normPeer)) return;
  const existing = readLocalConversations(normMyId);
  const convId = entry.conversationId || chatConversationId(normMyId, normPeer);
  const idx = existing.findIndex(
    (c) => normalizeHandle(c.peerId || c.id) === normPeer || c.conversationId === convId,
  );
  const prev = idx >= 0 ? existing[idx] : undefined;
  const next: ChatConversationSummary = {
    id: normPeer,
    conversationId: convId,
    peerId: normPeer,
    peerName:
      entry.peerName && !isPlaceholderActorValue(entry.peerName)
        ? entry.peerName
        : prev?.peerName || normPeer,
    peerAvatar: normalizeMastiAvatarUrl(entry.peerAvatar || prev?.peerAvatar || ''),
    peerUserId: entry.peerUserId || prev?.peerUserId || normPeer,
    peerEmail: entry.peerEmail || prev?.peerEmail,
    peerAuthId: entry.peerAuthId || prev?.peerAuthId,
    lastMessage: entry.lastMessage ?? prev?.lastMessage ?? '',
    lastMessageAt: entry.lastMessageAt || prev?.lastMessageAt || new Date().toISOString(),
    lastSenderIsMine: entry.lastSenderIsMine ?? prev?.lastSenderIsMine,
    unreadCount: entry.unreadCount ?? prev?.unreadCount,
  };
  const updated =
    idx >= 0
      ? [next, ...existing.filter((_, i) => i !== idx)]
      : [next, ...existing];
  updated.sort((a, b) => (Date.parse(b.lastMessageAt) || 0) - (Date.parse(a.lastMessageAt) || 0));
  writeLocalConversations(normMyId, updated);
};

// Lightweight in-memory peer lookup cache so Inbox/Friends stays fast & rich
const peerLookupCache = new Map<
  string,
  { name?: string; avatar?: string; userId?: string; email?: string; mastiBaseUserId?: string; ts: number }
>();

const enrichPeerDetails = async (peerId: string) => {
  const key = normalizeHandle(peerId);
  if (!key) return null;
  const cached = peerLookupCache.get(key);
  if (cached && Date.now() - cached.ts < 5 * 60_000) {
    return cached;
  }
  try {
    const profile = await lookupMastiBaseUser(peerId);
    if (profile) {
      const value = {
        name: profile.name || profile.username || profile.userId,
        avatar: normalizeMastiAvatarUrl(profile.avatarUrl || ''),
        userId: profile.username || profile.userId,
        email: profile.email,
        mastiBaseUserId: profile.mastiBaseUserId,
        ts: Date.now(),
      };
      peerLookupCache.set(key, value);
      return value;
    }
  } catch {}
  peerLookupCache.set(key, { ts: Date.now() });
  return null;
};

const readMapKey = '@masti_chat_peer_read_at';
export const getPeerReadTimestamps = (): Record<string, number> => {
  try {
    const raw = localStorage.getItem(readMapKey);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
};

export const getFriendActivity = async (params?: { peerIds?: string[] }): Promise<{ activities: PeerActivity[] }> => {
  const peerIds = Array.isArray(params?.peerIds) ? params!.peerIds : [];
  if (peerIds.length === 0) return { activities: [] };
  const readMap = getPeerReadTimestamps();
  const cachedAliases = getCachedMastiBaseAliases([]);
  const cloudThreads = await getMastiBaseChatNotifications(cachedAliases).catch(() => []);
  const byPeer = new Map<string, PeerActivity>();

  peerIds.forEach((p) => {
    const norm = normalizeHandle(p);
    if (!norm) return;
    const thread = cloudThreads.find(
      (t) =>
        normalizeHandle(t.peerId) === norm ||
        (Array.isArray(t.peerAliases) && t.peerAliases.some((a) => normalizeHandle(a) === norm)),
    );
    const msgTs = thread ? Date.parse(thread.lastMessageAt) || 0 : 0;
    const allThreadKeys = thread
      ? [norm, normalizeHandle(thread.peerId), ...(thread.peerAliases || []).map(normalizeHandle)]
      : [norm];
    const readTs = allThreadKeys.reduce((max, k) => Math.max(max, Number(readMap[k] || 0)), 0);
    const unreadMessage = Boolean(thread && !thread.isRead && msgTs > readTs);
    byPeer.set(norm, {
      id: norm,
      peerId: norm,
      unreadMessage,
      unreadCall: false,
      lastMessageAt: thread?.lastMessageAt,
    });
  });

  return { activities: Array.from(byPeer.values()) };
};

export const markFriendActivityRead = async (
  params: string | { peerId: string; peerAliases?: string[]; scope?: string },
) => {
  const peerId = normalizeHandle(typeof params === 'string' ? params : params?.peerId);
  const aliases =
    typeof params === 'object' && Array.isArray(params?.peerAliases) ? params.peerAliases : [];
  const allKeys = Array.from(
    new Set([peerId, ...aliases, ...getCachedMastiBaseAliases([peerId, ...aliases])].map(normalizeHandle).filter(Boolean)),
  );
  if (allKeys.length > 0) {
    try {
      const existing = getPeerReadTimestamps();
      const now = Date.now();
      allKeys.forEach((k) => {
        existing[k] = now;
      });
      localStorage.setItem(readMapKey, JSON.stringify(existing));
    } catch {}
  }
  return { success: true };
};

const DELETED_CHAT_PEERS_KEY = '@masti_deleted_chat_peers_v1';
const DELETED_CHAT_MSGS_KEY = '@masti_deleted_chat_msgs_v1';

interface LocalDeletedConversationTombstone {
  ownerAliases: string[];
  peerAliases: string[];
  conversationIds: string[];
  deletedAt: number;
}

interface LocalDeletedMessageTombstone {
  id?: string;
  clientId?: string;
  text?: string;
  createdAtMs?: number;
  senderAliases?: string[];
  conversationIds?: string[];
  deletedAt: number;
}

const readDeletedConversationsLocal = (): LocalDeletedConversationTombstone[] => {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(DELETED_CHAT_PEERS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const writeDeletedConversationsLocal = (list: LocalDeletedConversationTombstone[]) => {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DELETED_CHAT_PEERS_KEY, JSON.stringify(list.slice(-300)));
    }
  } catch {}
};

const readDeletedMessagesLocal = (): LocalDeletedMessageTombstone[] => {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(DELETED_CHAT_MSGS_KEY);
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const writeDeletedMessagesLocal = (list: LocalDeletedMessageTombstone[]) => {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(DELETED_CHAT_MSGS_KEY, JSON.stringify(list.slice(-1000)));
    }
  } catch {}
};

const getDeletedConversationCutoffLocal = (
  ownerAliases: string[],
  peerAliases: string[],
  conversationIds: string[] = [],
): number => {
  const list = readDeletedConversationsLocal();
  if (list.length === 0) return 0;
  const ownerSet = new Set(ownerAliases.map(normalizeHandle).filter(Boolean));
  const peerSet = new Set(peerAliases.map(normalizeHandle).filter(Boolean));
  const convSet = new Set(conversationIds.map((c) => String(c || '').trim()).filter(Boolean));
  let maxCutoff = 0;
  for (const t of list) {
    if (!t || !t.deletedAt) continue;
    const ownerHit =
      t.ownerAliases.length === 0 ||
      t.ownerAliases.some((a) => ownerSet.has(normalizeHandle(a)));
    if (!ownerHit) continue;
    const peerHit =
      t.peerAliases.some((a) => peerSet.has(normalizeHandle(a))) ||
      t.conversationIds.some((c) => convSet.has(String(c || '').trim()));
    if (peerHit && t.deletedAt > maxCutoff) {
      maxCutoff = t.deletedAt;
    }
  }
  return maxCutoff;
};

const isMessageDeletedLocal = (
  msg: { id?: string; clientId?: string; text?: string; createdAt?: string; senderId?: string; senderAliases?: string[] },
  ownerAliases: string[],
  peerAliases: string[],
  conversationIds: string[],
): boolean => {
  const msgTs = Date.parse(msg.createdAt || '') || 0;
  const cutoff = getDeletedConversationCutoffLocal(ownerAliases, peerAliases, conversationIds);
  if (cutoff > 0 && msgTs > 0 && msgTs <= cutoff) {
    return true;
  }
  const tombstones = readDeletedMessagesLocal();
  if (tombstones.length === 0) return false;
  const msgId = String(msg.id || '').trim();
  const msgClientId = String(msg.clientId || '').trim();
  const msgText = String(msg.text || '').trim();
  const msgSenderKeys = [msg.senderId, ...(msg.senderAliases || [])]
    .map(normalizeHandle)
    .filter(Boolean);
  return tombstones.some((t) => {
    if (t.id && msgId && t.id === msgId) return true;
    if (t.clientId && msgClientId && t.clientId === msgClientId) return true;
    if (t.text && msgText && t.text === msgText && t.createdAtMs && msgTs) {
      const closeTime = Math.abs(msgTs - t.createdAtMs) <= 10_000;
      const sameSender =
        !t.senderAliases ||
        t.senderAliases.length === 0 ||
        t.senderAliases.some((a) => msgSenderKeys.includes(normalizeHandle(a)));
      if (closeTime && sameSender) return true;
    }
    return false;
  });
};

const collectConversationPeerTokens = (c: {
  id?: string;
  peerId?: string;
  peerUserId?: string;
  peerEmail?: string;
  peerAuthId?: string;
  peerAliases?: string[];
}): string[] => {
  const rawSeeds = [
    c.peerId,
    c.id,
    c.peerUserId,
    c.peerEmail,
    c.peerAuthId,
    ...(Array.isArray(c.peerAliases) ? c.peerAliases : []),
  ]
    .map(normalizeHandle)
    .filter((k) => Boolean(k) && !PLACEHOLDER_CHAT_PEERS.has(k) && !isPlaceholderActorValue(k));
  const cached = getCachedMastiBaseAliases(rawSeeds);
  return Array.from(
    new Set(
      [...rawSeeds, ...cached]
        .map(normalizeHandle)
        .filter((k) => Boolean(k) && !PLACEHOLDER_CHAT_PEERS.has(k) && !isPlaceholderActorValue(k)),
    ),
  );
};

const dedupeConversationSummaries = (
  items: ChatConversationSummary[],
  myOwnerSet: Set<string>,
): ChatConversationSummary[] => {
  const merged: ChatConversationSummary[] = [];

  for (const item of items) {
    const normPeer = normalizeHandle(item.peerId || item.id);
    if (!isValidPeerId(normPeer, myOwnerSet)) continue;
    const itemTokens = collectConversationPeerTokens(item);
    if (itemTokens.some((t) => myOwnerSet.has(t))) continue;

    const itemTokenSet = new Set(itemTokens);
    const existingIdx = merged.findIndex((prev) => {
      const prevTokens = collectConversationPeerTokens(prev);
      if (prevTokens.some((t) => itemTokenSet.has(t))) return true;
      // Fallback: match when one carries full email and other carries exact local handle + same non-generic name
      const prevEmailLocal = prev.peerEmail?.includes('@')
        ? normalizeHandle(prev.peerEmail.split('@')[0])
        : '';
      const itemEmailLocal = item.peerEmail?.includes('@')
        ? normalizeHandle(item.peerEmail.split('@')[0])
        : '';
      const prevNameNorm = normalizeHandle(prev.peerName);
      const itemNameNorm = normalizeHandle(item.peerName);
      const sameRealName =
        Boolean(prevNameNorm) &&
        prevNameNorm === itemNameNorm &&
        !PLACEHOLDER_CHAT_PEERS.has(prevNameNorm);
      if (
        sameRealName &&
        ((prevEmailLocal && itemTokens.includes(prevEmailLocal)) ||
          (itemEmailLocal && prevTokens.includes(itemEmailLocal)))
      ) {
        return true;
      }
      return false;
    });

    if (existingIdx === -1) {
      merged.push({
        ...item,
        id: normPeer,
        peerId: normPeer,
        peerAliases: itemTokens,
        conversationIds: Array.from(
          new Set([item.conversationId, ...(item.conversationIds || [])].filter(Boolean)),
        ),
        notificationIds: Array.from(new Set((item.notificationIds || []).filter(Boolean))),
      });
    } else {
      const prev = merged[existingIdx];
      const nextTs = Date.parse(item.lastMessageAt || '') || 0;
      const prevTs = Date.parse(prev.lastMessageAt || '') || 0;
      const keepIncoming = nextTs >= prevTs;
      const cleanInName =
        item.peerName && !isPlaceholderActorValue(item.peerName) ? String(item.peerName).trim() : '';
      const cleanPrevName =
        prev.peerName && !isPlaceholderActorValue(prev.peerName) ? String(prev.peerName).trim() : '';
      const bestName =
        (cleanInName && cleanInName.toLowerCase() !== normPeer ? cleanInName : '') ||
        (cleanPrevName && cleanPrevName.toLowerCase() !== prev.peerId.toLowerCase() ? cleanPrevName : '') ||
        cleanInName ||
        cleanPrevName ||
        prev.peerId;
      const unionAliases = Array.from(
        new Set([...collectConversationPeerTokens(prev), ...itemTokens]),
      );
      const unionConvIds = Array.from(
        new Set(
          [prev.conversationId, ...(prev.conversationIds || []), item.conversationId, ...(item.conversationIds || [])].filter(Boolean),
        ),
      );
      const unionNotifIds = Array.from(
        new Set([...(prev.notificationIds || []), ...(item.notificationIds || [])].filter(Boolean)),
      );
      const useIncomingMsg = nextTs >= prevTs && Boolean(item.lastMessage);
      const nextLastSenderIsMine =
        nextTs > prevTs
          ? item.lastSenderIsMine
          : nextTs === prevTs
            ? (item.lastSenderIsMine ?? prev.lastSenderIsMine)
            : prev.lastSenderIsMine;
      const mergedUnread = nextLastSenderIsMine
        ? 0
        : Math.max(Number(prev.unreadCount || 0), Number(item.unreadCount || 0));
      const mergedLastMessage = useIncomingMsg
        ? String(item.lastMessage || '')
        : prev.lastMessage || String(item.lastMessage || '');
      merged[existingIdx] = {
        ...prev,
        id: prev.id || normPeer,
        conversationId: keepIncoming ? (item.conversationId || prev.conversationId) : prev.conversationId,
        conversationIds: unionConvIds,
        notificationIds: unionNotifIds,
        peerId: prev.peerId || normPeer,
        peerName: bestName,
        peerAvatar: normalizeMastiAvatarUrl(prev.peerAvatar || '') || normalizeMastiAvatarUrl(item.peerAvatar || ''),
        peerUserId:
          (prev.peerUserId && !prev.peerUserId.includes('@') ? prev.peerUserId : '') ||
          (item.peerUserId && !item.peerUserId.includes('@') ? item.peerUserId : '') ||
          prev.peerUserId ||
          item.peerUserId ||
          prev.peerId,
        peerEmail: prev.peerEmail || item.peerEmail,
        peerAuthId: prev.peerAuthId || item.peerAuthId,
        peerAliases: unionAliases,
        isOnline: Boolean(prev.isOnline || item.isOnline),
        lastSenderIsMine: nextLastSenderIsMine,
        unreadCount: mergedUnread,
        hasUnreadIncoming: Boolean(!nextLastSenderIsMine && mergedUnread > 0 && mergedLastMessage),
        lastMessage: mergedLastMessage,
        lastMessageAt: keepIncoming
          ? item.lastMessageAt || prev.lastMessageAt
          : prev.lastMessageAt || item.lastMessageAt,
        participants: prev.participants || item.participants,
      };
    }
  }

  return merged
    .map((conv) => {
      const isAdminPeer = isMasterCreatorAdminIdentity(
        conv.peerId,
        conv.peerName,
        conv.peerUserId,
        conv.peerEmail,
        conv.peerAuthId,
        ...(conv.peerAliases || []),
      );
      if (!isAdminPeer) return conv;
      return {
        ...conv,
        peerName: MASTER_CREATOR_ADMIN_DISPLAY_NAME,
        peerUserId: MASTER_CREATOR_ADMIN_HANDLE,
        peerEmail: MASTER_CREATOR_ADMIN_EMAIL,
        peerAvatar: resolveMasterAdminAvatar(conv.peerAvatar),
      };
    })
    .sort(
      (a, b) => (Date.parse(b.lastMessageAt || '') || 0) - (Date.parse(a.lastMessageAt || '') || 0),
    );
};

export const getDirectChatConversations = async (
  ownerIds: string[],
  myId: string,
): Promise<ChatConversationSummary[]> => {
  const normMyId = normalizeHandle(myId);
  const ownerAliases = expandOwnerAliases(ownerIds, myId);
  const myOwnerSet = new Set(ownerAliases);
  if ((!normMyId || normMyId === 'guest') && ownerAliases.length === 0) return [];

  const cloudPromise = getMastiBaseChatNotifications(
    Array.from(new Set([...(ownerIds || []), myId, ...ownerAliases].filter(Boolean))),
  ).catch(() => []);

  const localServerPromise = (async () => {
    if (isCapacitorNativeRuntime()) return [];
    try {
      const qs = new URLSearchParams();
      if (normMyId) qs.set('userId', normMyId);
      if (ownerAliases.length > 0) qs.set('aliases', ownerAliases.join(','));
      const res = await fetch(`/api/chat/conversations?${qs.toString()}`, {
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!res.ok) return [];
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return [];
      const data = await res.json().catch(() => null);
      return Array.isArray(data?.conversations) ? data.conversations : [];
    } catch {
      return [];
    }
  })();

  const [cloudNotifs, serverConversations] = await Promise.all([
    cloudPromise,
    localServerPromise,
  ]);
  const cachedConversations = readLocalConversations(normMyId || ownerAliases[0] || '');
  const readMap = getPeerReadTimestamps();

  const rawItems: ChatConversationSummary[] = [];

  cloudNotifs.forEach((t) => {
    const normPeer = normalizeHandle(t.peerId);
    if (!isValidPeerId(normPeer, myOwnerSet)) return;
    const msgTs = Date.parse(t.lastMessageAt || '') || 0;
    const threadKeys = [normPeer, ...(t.peerAliases || []).map(normalizeHandle), ...getCachedMastiBaseAliases([normPeer])];
    const readTs = threadKeys.reduce((max, k) => Math.max(max, Number(readMap[k] || 0)), 0);
    const cloudUnread = !t.isRead && msgTs > readTs && Boolean(t.lastMessage);
    rawItems.push({
      id: normPeer,
      conversationId: chatConversationId(normMyId || ownerAliases[0], normPeer),
      notificationIds: t.notificationIds || (t.notificationId ? [t.notificationId] : []),
      peerId: normPeer,
      peerName: t.peerName && !isPlaceholderActorValue(t.peerName) ? t.peerName : normPeer,
      peerAvatar: normalizeMastiAvatarUrl(t.peerAvatar || ''),
      peerUserId: t.peerUserId || (t.peerId.includes('@') ? undefined : t.peerId),
      peerEmail: t.peerEmail || (t.peerId.includes('@') ? t.peerId : undefined),
      peerAliases: t.peerAliases,
      lastMessage: t.lastMessage,
      lastMessageAt: t.lastMessageAt,
      lastSenderIsMine: false,
      unreadCount: cloudUnread ? 1 : 0,
      hasUnreadIncoming: cloudUnread,
    });
  });

  serverConversations.forEach((c: any) => {
    const normPeer = normalizeHandle(c.peerId || c.id);
    if (!isValidPeerId(normPeer, myOwnerSet)) return;
    const msgTs = Date.parse(c.lastMessageAt || '') || 0;
    const peerKeys = [normPeer, ...(Array.isArray(c.peerAliases) ? c.peerAliases.map(normalizeHandle) : []), ...getCachedMastiBaseAliases([normPeer])];
    const readTs = peerKeys.reduce((max, k) => Math.max(max, Number(readMap[k] || 0)), 0);
    const isMine = Boolean(c.lastMessageIsMine);
    const rawUnread = typeof c.unreadCount === 'number' ? c.unreadCount : 0;
    const effectiveUnread = !isMine && msgTs > readTs ? rawUnread : 0;
    rawItems.push({
      id: normPeer,
      conversationId: c.conversationId || chatConversationId(normMyId || ownerAliases[0], normPeer),
      conversationIds: Array.isArray(c.conversationIds) ? c.conversationIds : undefined,
      peerId: normPeer,
      peerName: c.peerName && !isPlaceholderActorValue(c.peerName) ? c.peerName : normPeer,
      peerAvatar: normalizeMastiAvatarUrl(c.peerAvatar || ''),
      peerUserId: c.peerUserId,
      peerEmail: c.peerEmail,
      peerAuthId: c.peerAuthId,
      peerAliases: Array.isArray(c.peerAliases) ? c.peerAliases : undefined,
      isOnline: Boolean(c.isOnline),
      unreadCount: effectiveUnread,
      lastSenderIsMine: isMine,
      hasUnreadIncoming: effectiveUnread > 0 && Boolean(c.lastMessage),
      lastMessage: c.lastMessage || '',
      lastMessageAt: c.lastMessageAt || '',
      participants: c.participants,
    });
  });

  cachedConversations.forEach((c) => {
    const normPeer = normalizeHandle(c.peerId || c.id);
    if (!isValidPeerId(normPeer, myOwnerSet)) return;
    const msgTs = Date.parse(c.lastMessageAt || '') || 0;
    const readTs = collectConversationPeerTokens(c).reduce(
      (max, k) => Math.max(max, Number(readMap[k] || 0)),
      0,
    );
    const isMine = Boolean(c.lastSenderIsMine);
    const effectiveUnread = !isMine && msgTs > readTs ? Number(c.unreadCount || 0) : 0;
    rawItems.push({
      ...c,
      id: normPeer,
      peerId: normPeer,
      peerAvatar: normalizeMastiAvatarUrl(c.peerAvatar || ''),
      lastSenderIsMine: isMine,
      unreadCount: effectiveUnread,
      hasUnreadIncoming: effectiveUnread > 0 && Boolean(c.lastMessage),
    });
  });

  let list = dedupeConversationSummaries(rawItems, myOwnerSet);

  // Filter out conversations deleted by user (unless a brand-new message arrived after deletion)
  list = list.filter((c) => {
    const peerTokens = collectConversationPeerTokens(c);
    const convIds = Array.from(new Set([c.conversationId, ...(c.conversationIds || [])].filter(Boolean)));
    const cutoff = getDeletedConversationCutoffLocal(ownerAliases, peerTokens, convIds);
    if (cutoff > 0) {
      const msgTs = Date.parse(c.lastMessageAt || '') || 0;
      if (msgTs <= cutoff) return false;
    }
    return true;
  });

  // Enrich up to 6 recent peers if avatar, real name, email, or handle is missing — then re-dedupe!
  const toEnrich = list
    .filter(
      (c) =>
        !c.peerAvatar ||
        !c.peerEmail ||
        c.peerName.toLowerCase() === c.peerId.toLowerCase(),
    )
    .slice(0, 6);
  if (toEnrich.length > 0) {
    const profiles = await Promise.all(toEnrich.map((c) => enrichPeerDetails(c.peerUserId || c.peerId)));
    toEnrich.forEach((item, idx) => {
      const p = profiles[idx];
      if (!p) return;
      if (p.name && item.peerName.toLowerCase() === item.peerId.toLowerCase()) {
        item.peerName = p.name;
      }
      if (p.avatar && !item.peerAvatar) {
        item.peerAvatar = p.avatar;
      }
      if (p.userId) item.peerUserId = p.userId;
      if (p.email) item.peerEmail = p.email;
      const newAliases = Array.from(
        new Set(
          [
            ...(item.peerAliases || []),
            item.peerId,
            p.userId,
            p.email,
            p.mastiBaseUserId,
          ]
            .map(normalizeHandle)
            .filter(Boolean),
        ),
      );
      item.peerAliases = newAliases;
      if (p.mastiBaseUserId || p.email || p.userId) {
        saveMastiBaseUidMapping(
          [item.peerId, p.userId, p.email, p.mastiBaseUserId].filter(Boolean) as string[],
          {
            id: p.mastiBaseUserId,
            mastiBaseUserId: p.mastiBaseUserId,
            email: p.email,
            username: p.userId,
            userId: p.userId,
          },
        );
      }
    });
    // Re-dedupe now that enriched aliases (e.g. mastiBaseUserId + email + @username) are populated
    list = dedupeConversationSummaries(list, myOwnerSet).filter((c) => {
      const peerTokens = collectConversationPeerTokens(c);
      const convIds = Array.from(new Set([c.conversationId, ...(c.conversationIds || [])].filter(Boolean)));
      const cutoff = getDeletedConversationCutoffLocal(ownerAliases, peerTokens, convIds);
      if (cutoff > 0) {
        const msgTs = Date.parse(c.lastMessageAt || '') || 0;
        if (msgTs <= cutoff) return false;
      }
      return true;
    });
  }

  writeLocalConversations(normMyId || ownerAliases[0] || '', list);
  return list;
};

const pickUniqueCandidates = (values: unknown[], limit = 4): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const val of values) {
    const raw = String(val ?? '').trim().replace(/^@+/, '');
    const lower = raw.toLowerCase();
    if (!raw || PLACEHOLDER_CHAT_PEERS.has(lower) || isPlaceholderActorValue(raw)) continue;
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(raw);
    if (out.length >= limit) break;
  }
  return out;
};

export const getDirectChatMessages = async (
  ownerIds: string[],
  conversationId: string,
  myId: string,
  user1?: string,
  user2?: string,
  peerAliases?: string[],
): Promise<RemoteChatMessage[]> => {
  if (!conversationId) return [];
  const normMyId = normalizeHandle(myId);
  const expandedOwnerAliases = expandOwnerAliases(ownerIds, myId);
  const myOwnerSet = new Set(expandedOwnerAliases);

  const myCandidates = pickUniqueCandidates(
    [user1, myId, ...(Array.isArray(ownerIds) ? ownerIds : [])],
    3,
  );
  const peerCandidates = pickUniqueCandidates(
    [user2, ...(Array.isArray(peerAliases) ? peerAliases : [])],
    3,
  );

  // Build bounded distinct (myId, peerId) pairs so email vs usr_... vs handle all resolve
  const queryPairs: Array<[string, string]> = [];
  const pairSeen = new Set<string>();
  for (const m of myCandidates) {
    for (const p of peerCandidates) {
      if (normalizeHandle(m) === normalizeHandle(p)) continue;
      const key = `${normalizeHandle(m)}::${normalizeHandle(p)}`;
      if (pairSeen.has(key)) continue;
      pairSeen.add(key);
      queryPairs.push([m, p]);
      if (queryPairs.length >= 6) break;
    }
    if (queryPairs.length >= 6) break;
  }

  const alternateConvIds = Array.from(
    new Set([
      conversationId,
      ...queryPairs.map(([a, b]) => chatConversationId(a, b)),
    ]),
  );

  const cloudMessagesPromise =
    queryPairs.length > 0
      ? Promise.all(queryPairs.map(([a, b]) => getMastiBaseChatConversation(a, b))).then((groups) =>
          groups.flat(),
        )
      : Promise.resolve([]);

  const localServerMessagesPromise = (async () => {
    if (isCapacitorNativeRuntime()) return [];
    try {
      const qs = new URLSearchParams({
        conversationId,
        conversationIds: alternateConvIds.join(','),
        myId: normMyId,
        aliases: expandedOwnerAliases.join(','),
        peerId: normalizeHandle(user2 || peerCandidates[0] || ''),
        peerAliases: expandOwnerAliases(peerAliases || [], user2).join(','),
      });
      const res = await fetch(`/api/chat/messages?${qs.toString()}`, {
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (!res.ok) return [];
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return [];
      const data = await res.json().catch(() => null);
      return Array.isArray(data?.messages) ? data.messages : [];
    } catch {
      return [];
    }
  })();

  const [cloudMessages, serverMessages] = await Promise.all([
    cloudMessagesPromise,
    localServerMessagesPromise,
  ]);

  const expandedPeerAliases = expandOwnerAliases(peerAliases || [], user2);

  let cachedMessages: any[] = [];
  for (const cid of alternateConvIds) {
    try {
      const raw = localStorage.getItem(`@masti_chat_msgs_${cid}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) cachedMessages.push(...parsed);
      }
    } catch {}
  }

  const allRaw = [...cloudMessages, ...serverMessages, ...cachedMessages];
  const deduped: RemoteChatMessage[] = [];
  const seenIds = new Set<string>();
  const seenClientIds = new Set<string>();
  const seenSemantic = new Set<string>();

  for (const m of allRaw) {
    if (!m || typeof m !== 'object') continue;
    const text = String(m.text ?? m.message ?? '').trim();
    if (!text) continue;
    const senderRaw = String(m.senderId || m.userId || '').trim();
    const normSender = normalizeHandle(senderRaw);
    const normRecipient = normalizeHandle(m.recipientId || m.receiverId || '');
    const createdAt = String(m.createdAt || m.timestamp || new Date().toISOString());
    const tsBucket = Math.round((Date.parse(createdAt) || Date.now()) / 5000);
    const id = String(m.id || m.messageId || `msg_${normSender}_${tsBucket}_${text.slice(0, 12)}`);
    const clientId = m.clientId ? String(m.clientId) : undefined;
    const isMine = myOwnerSet.has(normSender) || (Boolean(normMyId) && normSender === normMyId);

    if (
      isMessageDeletedLocal(
        {
          id,
          clientId,
          text,
          createdAt,
          senderId: normSender,
          senderAliases: Array.isArray(m.senderAliases) ? m.senderAliases : undefined,
        },
        expandedOwnerAliases,
        expandedPeerAliases,
        alternateConvIds,
      )
    ) {
      continue;
    }

    // Semantic key collapses cloud + Express + localStorage copies of the exact same message
    const semanticKey = `${isMine ? 'me' : normSender}::${text}::${tsBucket}`;
    const semanticPrevBucket = `${isMine ? 'me' : normSender}::${text}::${tsBucket - 1}`;
    const semanticNextBucket = `${isMine ? 'me' : normSender}::${text}::${tsBucket + 1}`;

    if (id && !id.startsWith('local_') && seenIds.has(id)) continue;
    if (clientId && seenClientIds.has(clientId)) continue;
    if (seenSemantic.has(semanticKey) || seenSemantic.has(semanticPrevBucket) || seenSemantic.has(semanticNextBucket)) {
      continue;
    }

    if (id) seenIds.add(id);
    if (clientId) seenClientIds.add(clientId);
    seenSemantic.add(semanticKey);

    const isAdminSender = isMasterCreatorAdminIdentity(
      normSender,
      senderRaw,
      m.senderName,
      ...(Array.isArray(m.senderAliases) ? m.senderAliases : []),
    );
    const isAdminRecipient = isMasterCreatorAdminIdentity(
      normRecipient,
      m.recipientName,
      ...(Array.isArray(m.recipientAliases) ? m.recipientAliases : []),
    );
    deduped.push({
      id,
      clientId,
      conversationId,
      senderId: normSender || senderRaw,
      senderAliases: Array.isArray(m.senderAliases) ? m.senderAliases : undefined,
      senderName: isAdminSender
        ? MASTER_CREATOR_ADMIN_DISPLAY_NAME
        : (m.senderName && !isPlaceholderActorValue(m.senderName)
            ? String(m.senderName)
            : normSender || senderRaw),
      senderAvatar: isAdminSender
        ? resolveMasterAdminAvatar(m.senderAvatar)
        : normalizeMastiAvatarUrl(m.senderAvatar || ''),
      recipientId: normRecipient,
      recipientAliases: Array.isArray(m.recipientAliases) ? m.recipientAliases : undefined,
      recipientName: isAdminRecipient
        ? MASTER_CREATOR_ADMIN_DISPLAY_NAME
        : (m.recipientName ? String(m.recipientName) : undefined),
      recipientAvatar: isAdminRecipient
        ? resolveMasterAdminAvatar(m.recipientAvatar)
        : normalizeMastiAvatarUrl(m.recipientAvatar || ''),
      text,
      createdAt,
      read: Boolean(m.read),
      sent: true,
      isMine,
    });
  }

  deduped.sort((a, b) => (Date.parse(a.createdAt) || 0) - (Date.parse(b.createdAt) || 0));

  try {
    if (deduped.length > 0) {
      localStorage.setItem(`@masti_chat_msgs_${conversationId}`, JSON.stringify(deduped.slice(-200)));
    } else {
      alternateConvIds.forEach((cid) => {
        try {
          localStorage.removeItem(`@masti_chat_msgs_${cid}`);
        } catch {}
      });
    }
  } catch {}

  const latest = deduped[deduped.length - 1];
  const primaryPeer = user2 || peerCandidates[0];
  if (latest && (normMyId || expandedOwnerAliases[0]) && primaryPeer) {
    upsertLocalConversation(normMyId || expandedOwnerAliases[0], {
      peerId: primaryPeer,
      conversationId,
      lastMessage: latest.text,
      lastMessageAt: latest.createdAt,
      lastSenderIsMine: Boolean(latest.isMine),
      unreadCount: 0,
    });
  }

  return deduped;
};

export const deleteDirectChatConversation = async (params: {
  ownerIds: string[];
  myId: string;
  peerId: string;
  peerAliases?: string[];
  conversationIds?: string[];
  notificationIds?: string[];
}): Promise<{ success: boolean }> => {
  const normMyId = normalizeHandle(params.myId);
  const ownerAliases = expandOwnerAliases(params.ownerIds, params.myId);
  const peerAliases = expandOwnerAliases(params.peerAliases || [], params.peerId);
  const convIds = Array.from(
    new Set(
      [
        ...(params.conversationIds || []),
        ...(normMyId && peerAliases[0] ? [chatConversationId(normMyId, peerAliases[0])] : []),
      ].filter(Boolean),
    ),
  );
  const deletedAt = Date.now();

  // 1. Record local deleted-conversation cutoff tombstone
  const tombstones = readDeletedConversationsLocal();
  tombstones.push({
    ownerAliases,
    peerAliases,
    conversationIds: convIds,
    deletedAt,
  });
  writeDeletedConversationsLocal(tombstones);

  // 2. Purge matching conversations & messages from localStorage caches across owner keys
  const ownerSet = new Set(ownerAliases.map(normalizeHandle));
  const peerSet = new Set(peerAliases.map(normalizeHandle));
  const convIdSet = new Set(convIds);

  try {
    if (typeof localStorage !== 'undefined') {
      const keysToCheck: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k) keysToCheck.push(k);
      }
      keysToCheck.forEach((key) => {
        if (key.startsWith('@masti_conversations_')) {
          try {
            const raw = localStorage.getItem(key);
            const arr = raw ? JSON.parse(raw) : [];
            if (Array.isArray(arr)) {
              const filtered = arr.filter((c) => {
                const cTokens = collectConversationPeerTokens(c || {});
                const cConvs = [c?.conversationId, ...(c?.conversationIds || [])].filter(Boolean);
                return (
                  !cTokens.some((t) => peerSet.has(t)) &&
                  !cConvs.some((cid) => convIdSet.has(cid))
                );
              });
              localStorage.setItem(key, JSON.stringify(filtered));
            }
          } catch {}
        } else if (key.startsWith('@masti_chat_msgs_')) {
          const cid = key.slice('@masti_chat_msgs_'.length);
          if (convIdSet.has(cid)) {
            localStorage.removeItem(key);
          } else if (peerSet.size > 0) {
            const parts = cid.split('__').map(normalizeHandle);
            if (
              parts.some((p) => peerSet.has(p)) &&
              (ownerSet.size === 0 || parts.some((p) => ownerSet.has(p)))
            ) {
              localStorage.removeItem(key);
            }
          }
        }
      });
    }
  } catch {}

  // 3. Dismiss any MastiBase cloud chat notifications for this conversation
  const notifIds = Array.from(new Set((params.notificationIds || []).filter(Boolean)));
  if (notifIds.length > 0) {
    void deleteMastiBaseNotifications(ownerAliases, notifIds).catch(() => {});
  }

  // 4. Delete from Express backend store
  if (!isCapacitorNativeRuntime()) {
    try {
      await fetch('/api/chat/conversation/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ownerAliases,
          peerAliases,
          conversationIds: convIds,
          deletedAt,
        }),
      });
    } catch {}
  }

  return { success: true };
};

export const deleteDirectChatMessage = async (params: {
  ownerIds: string[];
  myId: string;
  conversationId: string;
  conversationIds?: string[];
  peerId?: string;
  peerAliases?: string[];
  messageId: string;
  clientId?: string;
  text?: string;
  createdAt?: string;
  senderId?: string;
  senderAliases?: string[];
}): Promise<{ success: boolean }> => {
  const normMyId = normalizeHandle(params.myId);
  const ownerAliases = expandOwnerAliases(params.ownerIds, params.myId);
  const peerAliases = expandOwnerAliases(params.peerAliases || [], params.peerId);
  const convIds = Array.from(
    new Set([params.conversationId, ...(params.conversationIds || [])].filter(Boolean)),
  );
  const senderAliases = expandOwnerAliases(params.senderAliases || [], params.senderId);
  const createdAtMs = params.createdAt ? Date.parse(params.createdAt) || 0 : 0;

  // 1. Record local deleted-message tombstone so MastiBase cloud copies never resurrect it
  const tombstones = readDeletedMessagesLocal();
  tombstones.push({
    id: params.messageId || undefined,
    clientId: params.clientId || undefined,
    text: params.text ? String(params.text).trim() : undefined,
    createdAtMs: createdAtMs || undefined,
    senderAliases,
    conversationIds: convIds,
    deletedAt: Date.now(),
  });
  writeDeletedMessagesLocal(tombstones);

  // 2. Remove from all matching @masti_chat_msgs_* caches & update local conversation preview
  const targetId = String(params.messageId || '').trim();
  const targetClientId = String(params.clientId || '').trim();
  const targetText = String(params.text || '').trim();
  let nextLatestMsg: { text: string; createdAt: string } | null = null;

  try {
    if (typeof localStorage !== 'undefined') {
      const convIdSet = new Set(convIds);
      const keysToCheck: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k) keysToCheck.push(k);
      }
      keysToCheck.forEach((key) => {
        if (!key.startsWith('@masti_chat_msgs_')) return;
        const cid = key.slice('@masti_chat_msgs_'.length);
        if (!convIdSet.has(cid)) return;
        try {
          const raw = localStorage.getItem(key);
          const arr = raw ? JSON.parse(raw) : [];
          if (!Array.isArray(arr)) return;
          const remaining = arr.filter((m) => {
            if (!m) return false;
            const mId = String(m.id || '').trim();
            const mClientId = String(m.clientId || '').trim();
            if (targetId && mId === targetId) return false;
            if (targetClientId && (mClientId === targetClientId || mId === targetClientId)) return false;
            if (targetText && String(m.text || '').trim() === targetText && createdAtMs > 0) {
              const mTs = Date.parse(m.createdAt || '') || 0;
              if (mTs > 0 && Math.abs(mTs - createdAtMs) <= 10_000) return false;
            }
            return true;
          });
          localStorage.setItem(key, JSON.stringify(remaining));
          const latest = remaining[remaining.length - 1];
          if (latest) {
            nextLatestMsg = { text: String(latest.text || ''), createdAt: String(latest.createdAt || '') };
          }
        } catch {}
      });

      const localOwnerKeys = Array.from(new Set([normMyId, ...ownerAliases].filter(Boolean)));
      localOwnerKeys.forEach((ok) => {
        const existingConvs = readLocalConversations(ok);
        if (existingConvs.length === 0) return;
        let touched = false;
        const updatedConvs = existingConvs.map((c) => {
          const cConvs = [c.conversationId, ...(c.conversationIds || [])].filter(Boolean);
          const matchesConv = cConvs.some((cid) => convIds.includes(cid));
          const matchesPeer =
            peerAliases.length > 0 &&
            collectConversationPeerTokens(c).some((t) => peerAliases.includes(t));
          if (!matchesConv && !matchesPeer) return c;
          touched = true;
          return {
            ...c,
            lastMessage: nextLatestMsg ? nextLatestMsg.text : '',
            lastMessageAt: nextLatestMsg ? nextLatestMsg.createdAt : c.lastMessageAt,
          };
        });
        if (touched) {
          writeLocalConversations(ok, updatedConvs);
        }
      });
    }
  } catch {}

  // 3. Delete on Express server store
  if (!isCapacitorNativeRuntime()) {
    try {
      await fetch('/api/chat/message/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: params.messageId,
          clientId: params.clientId,
          conversationId: params.conversationId,
          conversationIds: convIds,
          text: params.text,
          createdAt: params.createdAt,
          senderId: params.senderId,
          senderAliases,
          ownerAliases,
          peerAliases,
        }),
      });
    } catch {}
  }

  return { success: true };
};

export const sendDirectChatMessage = async (params: {
  conversationId: string;
  senderId: string;
  senderMessagingId?: string;
  senderNotificationOwnerId?: string;
  senderAliases?: string[];
  senderName?: string;
  senderAvatar?: string;
  recipientId: string;
  recipientMessagingId?: string;
  recipientNotificationOwnerId?: string;
  recipientAliases?: string[];
  recipientName?: string;
  recipientAvatar?: string;
  text: string;
  clientId?: string;
}): Promise<RemoteChatMessage> => {
  const rawSender = String(params.senderId || params.senderMessagingId || '').trim();
  const rawRecipient = String(params.recipientId || params.recipientMessagingId || '').trim();
  const normSender = normalizeHandle(params.senderMessagingId || rawSender);
  const normRecipient = normalizeHandle(params.recipientMessagingId || rawRecipient);
  const clientId = params.clientId || `client_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const nowIso = new Date().toISOString();

  // Record outgoing thread locally right away so Inbox / Friends shows it cleanly
  if (normSender && normRecipient) {
    upsertLocalConversation(normSender, {
      peerId: normRecipient,
      peerName: params.recipientName || rawRecipient,
      peerAvatar: params.recipientAvatar || '',
      peerEmail: rawRecipient.includes('@') ? rawRecipient : undefined,
      conversationId: params.conversationId,
      lastMessage: params.text,
      lastMessageAt: nowIso,
      lastSenderIsMine: true,
      unreadCount: 0,
    });
  }

  // 1. Send to MastiBase Cloud API (cross-device Web <-> Android APK delivery)
  const cloudPromise = sendMastiBaseChatMessage({
    userId: rawSender,
    userName: params.senderName || rawSender,
    senderId: rawSender,
    senderName: params.senderName || rawSender,
    senderAvatar: params.senderAvatar || '',
    receiverId: rawRecipient,
    receiverName: params.recipientName || rawRecipient,
    receiverAvatar: params.recipientAvatar || '',
    message: params.text,
    clientId,
  });

  // 2. Send to Express + WebSocket real-time server (idempotent by clientId)
  const serverPayload = {
    conversationId: params.conversationId,
    senderId: normSender || rawSender,
    senderAliases: [
      rawSender,
      normSender,
      params.senderMessagingId,
      ...(params.senderAliases || []),
    ].filter(Boolean),
    senderName: params.senderName,
    senderAvatar: params.senderAvatar,
    recipientId: normRecipient || rawRecipient,
    recipientAliases: [
      rawRecipient,
      normRecipient,
      params.recipientMessagingId,
      ...(params.recipientAliases || []),
    ].filter(Boolean),
    recipientName: params.recipientName,
    recipientAvatar: params.recipientAvatar,
    text: params.text,
    clientId,
  };

  if (!isCapacitorNativeRuntime() && wsSocket && wsSocket.readyState === WebSocket.OPEN) {
    try {
      wsSocket.send(JSON.stringify({ type: 'chat:send', payload: serverPayload }));
    } catch {}
  }

  const serverPromise = (async () => {
    if (isCapacitorNativeRuntime()) return null;
    try {
      const res = await fetch('/api/chat/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(serverPayload),
      });
      if (!res.ok) return null;
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return null;
      return await res.json().catch(() => null);
    } catch {
      return null;
    }
  })();

  const [cloudRes, serverRes] = await Promise.all([cloudPromise, serverPromise]);

  const cloudMsg = (cloudRes as any)?.message || (cloudRes as any)?.data;
  const serverMsg = serverRes?.message;
  const finalMsg: RemoteChatMessage = {
    id: String(serverMsg?.id || cloudMsg?.id || `msg_${Date.now()}`),
    clientId,
    conversationId: params.conversationId,
    senderId: normSender || rawSender,
    senderName: params.senderName || normSender,
    senderAvatar: normalizeMastiAvatarUrl(params.senderAvatar || ''),
    recipientId: normRecipient || rawRecipient,
    recipientName: params.recipientName,
    recipientAvatar: normalizeMastiAvatarUrl(params.recipientAvatar || ''),
    text: params.text,
    createdAt: String(serverMsg?.createdAt || cloudMsg?.createdAt || nowIso),
    read: Boolean(serverMsg?.read),
    sent: true,
    isMine: true,
  };

  if (cloudRes?.success === false && !serverRes?.success) {
    throw new Error((cloudRes as any)?.error || 'Message send nahi ho saka.');
  }

  try {
    const raw = localStorage.getItem(`@masti_chat_msgs_${params.conversationId}`);
    const list: any[] = raw ? JSON.parse(raw) : [];
    const filtered = Array.isArray(list) ? list.filter((m) => m?.clientId !== clientId) : [];
    filtered.push(finalMsg);
    localStorage.setItem(`@masti_chat_msgs_${params.conversationId}`, JSON.stringify(filtered.slice(-200)));
  } catch {}

  return finalMsg;
};

// ── Live User Directory API ──────────────────────────────────────────────
export const registerChatDirectoryUser = async (profile: {
  primaryId?: string;
  userId?: string;
  name?: string;
  avatar?: string;
  email?: string;
  authUid?: string;
  mastiBaseUserId?: string;
  aliases?: string[];
  isVerified?: boolean;
  bio?: string;
  socialLinks?: Record<string, string>;
}) => {
  if (isCapacitorNativeRuntime()) return null;
  try {
    const res = await fetch('/api/users/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(profile),
    });
    if (!res.ok) return null;
    return await res.json().catch(() => null);
  } catch {
    return null;
  }
};

export const searchDirectoryUsers = async (
  query = '',
  excludeAliases: string[] = [],
): Promise<DirectoryUser[]> => {
  if (isCapacitorNativeRuntime()) return [];
  try {
    const qs = new URLSearchParams();
    if (query.trim()) qs.set('q', query.trim());
    if (excludeAliases.length > 0) qs.set('exclude', excludeAliases.join(','));
    const res = await fetch(`/api/users/directory?${qs.toString()}`, {
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return [];
    const ct = res.headers.get('content-type') || '';
    if (!ct.includes('application/json')) return [];
    const data = await res.json().catch(() => null);
    return Array.isArray(data?.users) ? data.users : [];
  } catch {
    return [];
  }
};

export const markDirectChatRead = async (params: {
  conversationId: string;
  readerAliases: string[];
  peerAliases: string[];
}) => {
  if (isCapacitorNativeRuntime()) return;
  if (wsSocket && wsSocket.readyState === WebSocket.OPEN) {
    try {
      wsSocket.send(JSON.stringify({ type: 'chat:read', ...params }));
    } catch {}
  }
  try {
    await fetch('/api/chat/read', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
    });
  } catch {}
};

// ── Real-Time WebSocket + SSE Chat Client ────────────────────────────────
export type RealtimeChatEvent =
  | { type: 'chat:message'; message: RemoteChatMessage }
  | { type: 'chat:message_deleted'; id?: string; clientId?: string; conversationId?: string; conversationIds?: string[] }
  | { type: 'chat:conversation_deleted'; peerAliases?: string[]; conversationIds?: string[] }
  | { type: 'chat:typing'; conversationId: string; senderId: string; senderAliases: string[]; isTyping: boolean }
  | { type: 'chat:read'; conversationId: string; readerAliases: string[] }
  | { type: 'presence:snapshot'; onlineAliases: string[] }
  | { type: 'presence:update'; aliases: string[]; isOnline: boolean }
  | { type: 'follow:updated'; isFollowing?: boolean; followerAliases?: string[]; followeeAliases?: string[] }
  | { type: 'reconnected' };

let wsSocket: WebSocket | null = null;
let wsReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let wsPingTimer: ReturnType<typeof setInterval> | null = null;
let wsBackoffMs = 800;
let wsHasConnectedOnce = false;
let wsCurrentIdentity: {
  primaryId: string;
  userId?: string;
  name?: string;
  avatar?: string;
  email?: string;
  authUid?: string;
  mastiBaseUserId?: string;
  aliases: string[];
  isVerified?: boolean;
} | null = null;
const wsEventSubscribers = new Set<(event: RealtimeChatEvent) => void>();

const emitRealtimeEvent = (event: RealtimeChatEvent) => {
  wsEventSubscribers.forEach((cb) => {
    try {
      cb(event);
    } catch {}
  });
};

const sendWsIdentify = () => {
  if (!wsSocket || wsSocket.readyState !== WebSocket.OPEN || !wsCurrentIdentity) return;
  try {
    wsSocket.send(JSON.stringify({
      type: 'auth:identify',
      ...wsCurrentIdentity,
    }));
  } catch {}
};

const ensureWebSocketConnected = () => {
  if (typeof window === 'undefined' || isCapacitorNativeRuntime()) return;
  if (!/^https?:$/i.test(window.location.protocol)) return;
  if (typeof WebSocket === 'undefined') return;
  if (wsSocket && (wsSocket.readyState === WebSocket.OPEN || wsSocket.readyState === WebSocket.CONNECTING)) {
    return;
  }

  const wsProto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const wsUrl = `${wsProto}//${window.location.host}/ws/chat`;

  try {
    const sock = new WebSocket(wsUrl);
    wsSocket = sock;

    sock.onopen = () => {
      const wasReconnect = wsHasConnectedOnce;
      wsHasConnectedOnce = true;
      wsBackoffMs = 800;
      sendWsIdentify();
      if (wsPingTimer) clearInterval(wsPingTimer);
      wsPingTimer = setInterval(() => {
        if (sock.readyState === WebSocket.OPEN) {
          try {
            sock.send(JSON.stringify({ type: 'ping' }));
          } catch {}
        }
      }, 25000);
      if (wasReconnect) {
        emitRealtimeEvent({ type: 'reconnected' });
      }
    };

    sock.onmessage = (evt) => {
      try {
        const data = JSON.parse(String(evt.data || ''));
        if (!data || typeof data !== 'object') return;
        if (data.type === 'chat:message' && data.message) {
          emitRealtimeEvent({ type: 'chat:message', message: data.message });
        } else if (data.type === 'chat:message_deleted') {
          emitRealtimeEvent({
            type: 'chat:message_deleted',
            id: data.id ? String(data.id) : undefined,
            clientId: data.clientId ? String(data.clientId) : undefined,
            conversationId: data.conversationId ? String(data.conversationId) : undefined,
            conversationIds: Array.isArray(data.conversationIds) ? data.conversationIds : undefined,
          });
        } else if (data.type === 'chat:conversation_deleted') {
          emitRealtimeEvent({
            type: 'chat:conversation_deleted',
            peerAliases: Array.isArray(data.peerAliases) ? data.peerAliases : undefined,
            conversationIds: Array.isArray(data.conversationIds) ? data.conversationIds : undefined,
          });
        } else if (data.type === 'chat:typing') {
          emitRealtimeEvent({
            type: 'chat:typing',
            conversationId: String(data.conversationId || ''),
            senderId: String(data.senderId || ''),
            senderAliases: Array.isArray(data.senderAliases) ? data.senderAliases : [],
            isTyping: Boolean(data.isTyping),
          });
        } else if (data.type === 'chat:read') {
          emitRealtimeEvent({
            type: 'chat:read',
            conversationId: String(data.conversationId || ''),
            readerAliases: Array.isArray(data.readerAliases) ? data.readerAliases : [],
          });
        } else if (data.type === 'presence:snapshot') {
          emitRealtimeEvent({
            type: 'presence:snapshot',
            onlineAliases: Array.isArray(data.onlineAliases) ? data.onlineAliases : [],
          });
        } else if (data.type === 'presence:update') {
          emitRealtimeEvent({
            type: 'presence:update',
            aliases: Array.isArray(data.aliases) ? data.aliases : [],
            isOnline: Boolean(data.isOnline),
          });
        } else if (data.type === 'follow:updated') {
          emitRealtimeEvent({
            type: 'follow:updated',
            isFollowing: typeof data.isFollowing === 'boolean' ? data.isFollowing : undefined,
            followerAliases: Array.isArray(data.followerAliases) ? data.followerAliases : [],
            followeeAliases: Array.isArray(data.followeeAliases) ? data.followeeAliases : [],
          });
        }
      } catch {}
    };

    sock.onclose = () => {
      if (wsPingTimer) {
        clearInterval(wsPingTimer);
        wsPingTimer = null;
      }
      if (wsSocket === sock) {
        wsSocket = null;
      }
      if (wsCurrentIdentity && !wsReconnectTimer) {
        const delay = wsBackoffMs;
        wsBackoffMs = Math.min(5000, Math.round(wsBackoffMs * 1.6));
        wsReconnectTimer = setTimeout(() => {
          wsReconnectTimer = null;
          ensureWebSocketConnected();
        }, delay);
      }
    };

    sock.onerror = () => {
      // onclose handles backoff reconnect cleanly
    };
  } catch {}
};

export const identifyChatWebSocket = (identity: {
  primaryId: string;
  userId?: string;
  name?: string;
  avatar?: string;
  email?: string;
  authUid?: string;
  mastiBaseUserId?: string;
  aliases: string[];
  isVerified?: boolean;
}) => {
  const cleanAliases = Array.from(
    new Set(
      [identity.primaryId, ...(identity.aliases || [])]
        .map(normalizeHandle)
        .filter((a) => Boolean(a) && !PLACEHOLDER_CHAT_PEERS.has(a)),
    ),
  );
  if (cleanAliases.length === 0) return;
  wsCurrentIdentity = {
    ...identity,
    primaryId: normalizeHandle(identity.primaryId) || cleanAliases[0],
    aliases: cleanAliases,
  };
  ensureWebSocketConnected();
  sendWsIdentify();
};

export const sendWsChatTyping = (params: {
  conversationId: string;
  senderId: string;
  senderAliases: string[];
  recipientId: string;
  recipientAliases: string[];
  isTyping: boolean;
}) => {
  if (!wsSocket || wsSocket.readyState !== WebSocket.OPEN) return;
  try {
    wsSocket.send(JSON.stringify({ type: 'chat:typing', ...params }));
  } catch {}
};

export const subscribeToChatEvents = (onEvent: (event: RealtimeChatEvent) => void) => {
  wsEventSubscribers.add(onEvent);
  ensureWebSocketConnected();
  return () => {
    wsEventSubscribers.delete(onEvent);
  };
};

export const subscribeToChatStream = (
  userIds: string | string[],
  onMessage: (msg: RemoteChatMessage) => void,
) => {
  if (isCapacitorNativeRuntime()) return () => {};
  const list = Array.isArray(userIds) ? userIds : [userIds];
  const aliases = Array.from(new Set(list.map(normalizeHandle).filter(Boolean)));
  if (aliases.length === 0 || typeof window === 'undefined' || !window.EventSource) return () => {};
  try {
    const es = new EventSource(
      `/api/chat/stream?userId=${encodeURIComponent(aliases[0])}&aliases=${encodeURIComponent(aliases.join(','))}`,
    );
    es.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data && data.type === 'new_message' && data.message) onMessage(data.message);
      } catch {}
    };
    es.onerror = () => {};
    return () => {
      es.close();
    };
  } catch {
    return () => {};
  }
};
