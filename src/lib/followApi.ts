import { collection, deleteDoc, doc, getDocs, setDoc } from './localStore';

const normKey = (v: any): string =>
  String(v ?? '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase();

const recentLocalFollowWriteAt = new Map<string, number>();
const LOCAL_FOLLOW_GRACE_MS = 4500;

export const markRecentLocalFollow = (followerKey: string, followeeKey: string) => {
  const fk = normKey(followerKey);
  const tk = normKey(followeeKey);
  if (!fk || !tk) return;
  recentLocalFollowWriteAt.set(`${fk}__${tk}`, Date.now());
};

const isRecordInRecentLocalGrace = (fKeys: string[], tKeys: string[], id?: string): boolean => {
  const now = Date.now();
  if (id) {
    const ts = recentLocalFollowWriteAt.get(normKey(id));
    if (ts && now - ts < LOCAL_FOLLOW_GRACE_MS) return true;
  }
  for (const fk of fKeys) {
    for (const tk of tKeys) {
      const ts = recentLocalFollowWriteAt.get(`${fk}__${tk}`);
      if (ts && now - ts < LOCAL_FOLLOW_GRACE_MS) return true;
    }
  }
  return false;
};

export async function sanitizeLocalFollowsCollection(db: any, ownerIdentities: string[]) {
  try {
    const ownerSet = new Set((ownerIdentities ?? []).map(normKey).filter(Boolean));
    const snap = await getDocs(collection(db, 'follows'));
    const bestByPair = new Map<string, { id: string; score: number; data: any }>();
    const deleteIds: string[] = [];

    snap.docs.forEach((docSnap: any) => {
      const id = String(docSnap?.id || '');
      const data = typeof docSnap?.data === 'function' ? docSnap.data() : docSnap;
      if (!data || typeof data !== 'object') {
        if (id) deleteIds.push(id);
        return;
      }

      const fKeys = [
        data.followerUserId,
        data.followerId,
        data.followerEmail,
        data.followerUid,
        ...(Array.isArray(data.followerAliases) ? data.followerAliases : []),
      ]
        .map(normKey)
        .filter(Boolean);

      const tKeys = [
        data.followeeId,
        data.followeeBackendId,
        data.followeeEmail,
        ...(Array.isArray(data.followeeAliases) ? data.followeeAliases : []),
      ]
        .map(normKey)
        .filter(Boolean);

      if (
        fKeys.length === 0 ||
        tKeys.length === 0 ||
        fKeys.some((fk) => tKeys.includes(fk)) ||
        (ownerSet.size > 0 && fKeys.some((fk) => ownerSet.has(fk)) && tKeys.some((tk) => ownerSet.has(tk)))
      ) {
        if (id) deleteIds.push(id);
        return;
      }

      const canonicalPair = `${fKeys[0]}__${tKeys[0]}`;
      const score =
        (id === canonicalPair ? 8 : 0) +
        (id.includes('__') ? 4 : 0) +
        (data.followerPic ? 2 : 0) +
        (data.followeeName ? 1 : 0);

      const existing = bestByPair.get(canonicalPair);
      if (!existing) {
        bestByPair.set(canonicalPair, { id, score, data });
      } else if (score > existing.score) {
        if (existing.id) deleteIds.push(existing.id);
        bestByPair.set(canonicalPair, { id, score, data });
      } else if (id) {
        deleteIds.push(id);
      }
    });

    if (deleteIds.length > 0) {
      await Promise.all(deleteIds.map((dupId) => deleteDoc(doc(db, 'follows', dupId)).catch(() => {})));
    }
    return Array.from(bestByPair.values()).map((e) => e.data);
  } catch {
    return [];
  }
}

export interface FollowTombstonePair {
  followerAliases: string[];
  followeeAliases: string[];
  unfollowedAt?: number;
}

export async function fetchServerFollows(identities: string[]) {
  const clean = Array.from(new Set(identities.map(normKey).filter(Boolean)));
  if (clean.length === 0) return null;
  try {
    const res = await fetch(`/api/follows?identities=${encodeURIComponent(clean.join(','))}`, {
      headers: { 'Cache-Control': 'no-cache' },
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data && data.success) {
      return {
        followers: Array.isArray(data.followers) ? data.followers : [],
        following: Array.isArray(data.following) ? data.following : [],
        unfollows: Array.isArray(data.unfollows) ? (data.unfollows as FollowTombstonePair[]) : [],
      };
    }
  } catch (err) {
    console.warn('[FollowAPI] Could not fetch server follows:', err);
  }
  return null;
}

export async function syncServerFollow(payload: any): Promise<boolean> {
  try {
    const res = await fetch('/api/follows/sync', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch (err) {
    console.warn('[FollowAPI] Could not sync follow to server:', err);
    return false;
  }
}

export async function migrateLocalFollowsToServer(records: any[]) {
  if (!Array.isArray(records) || records.length === 0) return;
  try {
    await fetch('/api/follows/migrate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ records }),
    });
  } catch {}
}

const isGenericKey = (k: string) =>
  !k ||
  k === 'usr_anonymous' ||
  k === 'anonymous' ||
  k === 'guest' ||
  k === 'user' ||
  k === 'creator' ||
  k === 'someone' ||
  k === 'unknown' ||
  k === 'masti user' ||
  k === 'masti creator' ||
  k === 'new user' ||
  k === 'newuser' ||
  /^fol_[a-z0-9]+$/i.test(k);

const matchesTombstonePair = (
  fKeys: string[],
  tKeys: string[],
  unfollowedPairs?: FollowTombstonePair[],
): boolean => {
  if (!Array.isArray(unfollowedPairs) || unfollowedPairs.length === 0) return false;
  return unfollowedPairs.some(
    (pair) =>
      Array.isArray(pair?.followerAliases) &&
      Array.isArray(pair?.followeeAliases) &&
      pair.followerAliases.some((a) => fKeys.includes(normKey(a))) &&
      pair.followeeAliases.some((a) => tKeys.includes(normKey(a))),
  );
};

const extractFollowerKeys = (rec: any): string[] => {
  const keys = Array.from(
    new Set(
      [
        rec?.followerUserId,
        rec?.followerId,
        rec?.followerEmail,
        rec?.followerUid,
        ...(Array.isArray(rec?.followerAliases) ? rec.followerAliases : []),
      ]
        .map(normKey)
        .filter((k) => Boolean(k) && !isGenericKey(k)),
    ),
  );
  if (keys.length > 0) return keys;
  const fallback = normKey(rec?.followerName || rec?.id);
  return fallback && !isGenericKey(fallback) ? [fallback] : [];
};

const extractFolloweeKeys = (rec: any): string[] => {
  const keys = Array.from(
    new Set(
      [
        rec?.followeeId,
        rec?.followeeBackendId,
        rec?.followeeEmail,
        ...(Array.isArray(rec?.followeeAliases) ? rec.followeeAliases : []),
      ]
        .map(normKey)
        .filter((k) => Boolean(k) && !isGenericKey(k)),
    ),
  );
  if (keys.length > 0) return keys;
  const fallback = normKey(rec?.followeeName || rec?.id);
  return fallback && !isGenericKey(fallback) ? [fallback] : [];
};

export async function hydrateFollowsIntoLocalStore(db: any, records: any[], ownerIdentities?: string[]) {
  if (!Array.isArray(records) || records.length === 0) return;
  const ownerSet = new Set((ownerIdentities ?? []).map(normKey).filter(Boolean));
  for (const rec of records) {
    if (!rec || typeof rec !== 'object') continue;
    const fKey = normKey(rec.followerUserId || rec.followerId || rec.followerEmail);
    const tKey = normKey(rec.followeeId || rec.followeeBackendId || rec.followeeEmail);
    if (!fKey || !tKey || fKey === tKey) continue;
    if (ownerSet.size > 0 && ownerSet.has(fKey) && ownerSet.has(tKey)) continue;
    await setDoc(doc(db, 'follows', `${fKey}__${tKey}`), rec, { merge: true }).catch(() => {});
  }
}

export async function reconcileMastiBaseFollowsInLocalStore(
  db: any,
  ownerIdentities: string[],
  mastiProfile: { followers?: any[]; following?: any[]; hasFollowLists?: boolean } | null | undefined,
  excludedFolloweeKeys?: Set<string>,
  unfollowedPairs?: FollowTombstonePair[],
) {
  const ownerSet = new Set((ownerIdentities ?? []).map(normKey).filter((k) => Boolean(k) && !isGenericKey(k)));
  if (ownerSet.size === 0 || !mastiProfile) return;

  const remoteFollowers = Array.isArray(mastiProfile.followers) ? mastiProfile.followers : [];
  const remoteFollowing = Array.isArray(mastiProfile.following) ? mastiProfile.following : [];
  if (remoteFollowers.length === 0 && remoteFollowing.length === 0) return;

  const desiredByDocId = new Map<string, { data: any; fKeys: string[]; tKeys: string[] }>();
  for (const rec of [...remoteFollowers, ...remoteFollowing]) {
    if (!rec || typeof rec !== 'object') continue;
    const fKeys = extractFollowerKeys(rec);
    const tKeys = extractFolloweeKeys(rec);
    if (fKeys.length === 0 || tKeys.length === 0) continue;
    if (fKeys.some((fk) => tKeys.includes(fk))) continue;
    const isFollowerOwner = fKeys.some((fk) => ownerSet.has(fk));
    const isFolloweeOwner = tKeys.some((tk) => ownerSet.has(tk));
    if (isFollowerOwner && isFolloweeOwner) continue;
    if (isFollowerOwner && excludedFolloweeKeys && tKeys.some((tk) => excludedFolloweeKeys.has(tk))) {
      continue;
    }
    if (matchesTombstonePair(fKeys, tKeys, unfollowedPairs)) {
      continue;
    }

    const fKey = normKey(rec.followerUserId || rec.followerId || fKeys[0]);
    const tKey = normKey(rec.followeeId || rec.followeeBackendId || tKeys[0]);
    if (!fKey || !tKey || isGenericKey(fKey) || isGenericKey(tKey)) continue;
    const docId = `${fKey}__${tKey}`;

    const duplicateExisting = Array.from(desiredByDocId.entries()).find(([, entry]) => {
      const sameFollower = entry.fKeys.some((k) => fKeys.includes(k));
      const sameFollowee = entry.tKeys.some((k) => tKeys.includes(k));
      return sameFollower && sameFollowee;
    });
    if (!duplicateExisting) {
      desiredByDocId.set(docId, {
        data: { ...rec, id: docId, source: 'mastibase' },
        fKeys,
        tKeys,
      });
    }
  }

  const existingById = new Map<string, any>();
  const existingPairs: Array<{ id: string; fKeys: string[]; tKeys: string[] }> = [];
  try {
    const snap = await getDocs(collection(db, 'follows'));
    const deleteIds: string[] = [];

    snap.docs.forEach((docSnap: any) => {
      const id = String(docSnap?.id || '');
      const data = typeof docSnap?.data === 'function' ? docSnap.data() : docSnap;
      if (!data || typeof data !== 'object') {
        if (id) deleteIds.push(id);
        return;
      }
      if (id) existingById.set(id, data);
      const fKeys = extractFollowerKeys(data);
      const tKeys = extractFolloweeKeys(data);
      if (fKeys.length === 0 || tKeys.length === 0) {
        if (id) deleteIds.push(id);
        return;
      }
      const isFollowerOwner = fKeys.some((k) => ownerSet.has(k));
      const isFolloweeOwner = tKeys.some((k) => ownerSet.has(k));
      if (!isFollowerOwner && !isFolloweeOwner) return;

      if (isFollowerOwner && isFolloweeOwner) {
        if (id) deleteIds.push(id);
        return;
      }
      if (
        (isFollowerOwner && excludedFolloweeKeys && tKeys.some((tk) => excludedFolloweeKeys.has(tk))) ||
        matchesTombstonePair(fKeys, tKeys, unfollowedPairs)
      ) {
        if (id) deleteIds.push(id);
        return;
      }

      // Never delete valid local/server follow records just because MastiBase's
      // synced-profile returned a partial or empty following/followers list.
      if (id) existingPairs.push({ id, fKeys, tKeys });
    });

    if (deleteIds.length > 0) {
      await Promise.all(deleteIds.map((id) => deleteDoc(doc(db, 'follows', id)).catch(() => {})));
    }
  } catch {}

  const toMigrate: any[] = [];
  for (const [docId, entry] of desiredByDocId.entries()) {
    const existingMatch = existingPairs.find(
      (p) =>
        p.fKeys.some((k) => entry.fKeys.includes(k)) &&
        p.tKeys.some((k) => entry.tKeys.includes(k)),
    );
    const targetDocId = existingMatch?.id || docId;
    const prev = existingById.get(targetDocId) || existingById.get(docId);
    const mergedRecord = {
      ...(prev && typeof prev === 'object' ? prev : {}),
      ...entry.data,
      followerPic: entry.data.followerPic || prev?.followerPic || '',
      followeePic: entry.data.followeePic || prev?.followeePic || '',
      followerName: entry.data.followerName || prev?.followerName || entry.data.followerId,
      followeeName: entry.data.followeeName || prev?.followeeName || entry.data.followeeId,
      followerAliases: Array.from(new Set([...(prev?.followerAliases || []), ...(entry.data.followerAliases || [])])),
      followeeAliases: Array.from(new Set([...(prev?.followeeAliases || []), ...(entry.data.followeeAliases || [])])),
      id: targetDocId,
      source: prev?.source || 'mastibase',
    };
    toMigrate.push(mergedRecord);
    if (
      prev &&
      prev.followerPic === mergedRecord.followerPic &&
      prev.followeePic === mergedRecord.followeePic &&
      prev.followerName === mergedRecord.followerName &&
      prev.followeeName === mergedRecord.followeeName &&
      prev.followerVerified === mergedRecord.followerVerified &&
      prev.followeeVerified === mergedRecord.followeeVerified
    ) {
      continue;
    }
    await setDoc(doc(db, 'follows', targetDocId), mergedRecord, { merge: true }).catch(() => {});
  }

  if (toMigrate.length > 0) {
    void migrateLocalFollowsToServer(toMigrate);
  }
}

export async function reconcileServerFollowsInLocalStore(
  db: any,
  ownerIdentities: string[],
  serverData: { followers: any[]; following: any[]; unfollows?: FollowTombstonePair[] },
  excludedFolloweeKeys?: Set<string>,
) {
  const ownerSet = new Set((ownerIdentities ?? []).map(normKey).filter((k) => Boolean(k) && !isGenericKey(k)));
  if (ownerSet.size === 0 || !serverData) return;

  const serverUnfollows = Array.isArray(serverData.unfollows) ? serverData.unfollows : [];

  const rawServerRecords = [
    ...(Array.isArray(serverData.followers) ? serverData.followers : []),
    ...(Array.isArray(serverData.following) ? serverData.following : []),
  ];

  const desiredByDocId = new Map<string, { data: any; fKeys: string[]; tKeys: string[] }>();
  for (const rec of rawServerRecords) {
    if (!rec || typeof rec !== 'object') continue;
    const fKeys = extractFollowerKeys(rec);
    const tKeys = extractFolloweeKeys(rec);
    if (fKeys.length === 0 || tKeys.length === 0) continue;
    if (fKeys.some((fk) => tKeys.includes(fk))) continue;
    const isFollowerOwner = fKeys.some((fk) => ownerSet.has(fk));
    const isFolloweeOwner = tKeys.some((tk) => ownerSet.has(tk));
    if (isFollowerOwner && isFolloweeOwner) continue;
    if (!isFollowerOwner && !isFolloweeOwner) continue;
    if (isFollowerOwner && excludedFolloweeKeys && tKeys.some((tk) => excludedFolloweeKeys.has(tk))) {
      continue;
    }

    const fKey = normKey(rec.followerUserId || rec.followerId || fKeys[0]);
    const tKey = normKey(rec.followeeId || rec.followeeBackendId || tKeys[0]);
    if (!fKey || !tKey) continue;
    const docId = `${fKey}__${tKey}`;

    const duplicateExisting = Array.from(desiredByDocId.entries()).find(([, entry]) => {
      const sameFollower = entry.fKeys.some((k) => fKeys.includes(k));
      const sameFollowee = entry.tKeys.some((k) => tKeys.includes(k));
      return sameFollower && sameFollowee;
    });
    if (!duplicateExisting) {
      desiredByDocId.set(docId, { data: { ...rec, id: docId }, fKeys, tKeys });
    }
  }

  const existingById = new Map<string, any>();
  try {
    const snap = await getDocs(collection(db, 'follows'));
    const deleteIds: string[] = [];

    snap.docs.forEach((docSnap: any) => {
      const id = String(docSnap?.id || '');
      const data = typeof docSnap?.data === 'function' ? docSnap.data() : docSnap;
      if (!data || typeof data !== 'object') {
        if (id) deleteIds.push(id);
        return;
      }
      if (id) existingById.set(id, data);
      const fKeys = extractFollowerKeys(data);
      const tKeys = extractFolloweeKeys(data);
      const isFollowerOwner = fKeys.some((k) => ownerSet.has(k));
      const isFolloweeOwner = tKeys.some((k) => ownerSet.has(k));
      if (!isFollowerOwner && !isFolloweeOwner) return;

      const isSelf =
        fKeys.some((k) => tKeys.includes(k)) ||
        (isFollowerOwner && isFolloweeOwner);
      if (isSelf) {
        if (id) deleteIds.push(id);
        return;
      }

      if (
        (isFollowerOwner && excludedFolloweeKeys && tKeys.some((tk) => excludedFolloweeKeys.has(tk))) ||
        matchesTombstonePair(fKeys, tKeys, serverUnfollows)
      ) {
        if (id) deleteIds.push(id);
        return;
      }

      if (isRecordInRecentLocalGrace(fKeys, tKeys, id)) {
        return;
      }

      // Preserve records hydrated directly from MastiBase (so a local Express restart
      // or empty /api/follows store never wipes out live MastiBase followers/following).
      if (data.source === 'mastibase') {
        return;
      }

      const matchingDesired = Array.from(desiredByDocId.entries()).find(
        ([, entry]) =>
          entry.fKeys.some((k) => fKeys.includes(k)) &&
          entry.tKeys.some((k) => tKeys.includes(k)),
      );
      if (!matchingDesired || (id && matchingDesired[0] !== id)) {
        if (id) deleteIds.push(id);
      }
    });

    if (deleteIds.length > 0) {
      await Promise.all(deleteIds.map((id) => deleteDoc(doc(db, 'follows', id)).catch(() => {})));
    }
  } catch (err) {
    console.warn('[FollowAPI] Could not prune stale local follows:', err);
  }

  for (const [docId, entry] of desiredByDocId.entries()) {
    const prev = existingById.get(docId);
    if (
      prev &&
      prev.followerPic === entry.data.followerPic &&
      prev.followeePic === entry.data.followeePic &&
      prev.followerName === entry.data.followerName &&
      prev.followeeName === entry.data.followeeName &&
      prev.followerVerified === entry.data.followerVerified &&
      prev.followeeVerified === entry.data.followeeVerified &&
      prev.updatedAt === entry.data.updatedAt
    ) {
      continue;
    }
    await setDoc(doc(db, 'follows', docId), entry.data, { merge: true }).catch(() => {});
  }
}

export async function migrateFollowOwnerIdentity(db: any, params: any) {
  const cleanHandle = String(params?.newHandle || '').trim();
  if (!normKey(cleanHandle)) return;
  const handleWithAt = cleanHandle.startsWith('@') ? cleanHandle : `@${cleanHandle}`;
  const ownerAliasSet = new Set(
    [...(params?.oldIdentities || []), params?.uid, params?.email, params?.mastiBaseUserId, handleWithAt]
      .map(normKey)
      .filter(Boolean),
  );
  const mergedAliases = Array.from(ownerAliasSet);

  try {
    const snap = await getDocs(collection(db, 'follows'));
    for (const docSnap of snap.docs) {
      const id = String(docSnap?.id || '');
      const data = typeof docSnap?.data === 'function' ? docSnap.data() : docSnap;
      if (!data || typeof data !== 'object') continue;

      const fKeys = [
        data.followerUserId,
        data.followerId,
        data.followerEmail,
        data.followerUid,
        ...(Array.isArray(data.followerAliases) ? data.followerAliases : []),
      ]
        .map(normKey)
        .filter(Boolean);

      const tKeys = [
        data.followeeId,
        data.followeeBackendId,
        data.followeeEmail,
        ...(Array.isArray(data.followeeAliases) ? data.followeeAliases : []),
      ]
        .map(normKey)
        .filter(Boolean);

      const isFollowerOwner = fKeys.some((k) => ownerAliasSet.has(k));
      const isFolloweeOwner = tKeys.some((k) => ownerAliasSet.has(k));
      if (!isFollowerOwner && !isFolloweeOwner) continue;
      if (isFollowerOwner && isFolloweeOwner) {
        if (id) await deleteDoc(doc(db, 'follows', id)).catch(() => {});
        continue;
      }

      const nextData = { ...data };
      if (isFollowerOwner) {
        nextData.followerId = handleWithAt;
        nextData.followerUserId = handleWithAt;
        if (params.newName) nextData.followerName = params.newName;
        if (params.newAvatar) nextData.followerPic = params.newAvatar;
        if (params.uid) nextData.followerUid = params.uid;
        if (params.email) nextData.followerEmail = params.email;
        nextData.followerAliases = Array.from(new Set([...fKeys, ...mergedAliases]));
      }
      if (isFolloweeOwner) {
        nextData.followeeId = handleWithAt;
        if (params.newName) nextData.followeeName = params.newName;
        if (params.newAvatar) nextData.followeePic = params.newAvatar;
        if (params.mastiBaseUserId) nextData.followeeBackendId = params.mastiBaseUserId;
        if (params.email) nextData.followeeEmail = params.email;
        nextData.followeeAliases = Array.from(new Set([...tKeys, ...mergedAliases]));
      }

      const nextFKey = normKey(nextData.followerUserId || nextData.followerId);
      const nextTKey = normKey(nextData.followeeId || nextData.followeeBackendId);
      const nextDocId = nextFKey && nextTKey ? `${nextFKey}__${nextTKey}` : id;
      if (nextDocId && nextDocId !== id && id) await deleteDoc(doc(db, 'follows', id)).catch(() => {});
      if (nextDocId) await setDoc(doc(db, 'follows', nextDocId), nextData, { merge: true }).catch(() => {});
    }
  } catch (err) {
    console.warn('[FollowAPI] Local follow owner migration error:', err);
  }

  try {
    await fetch('/api/follows/rename-owner', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        oldIdentities: mergedAliases,
        uid: params?.uid,
        email: params?.email,
        mastiBaseUserId: params?.mastiBaseUserId,
        newHandle: handleWithAt,
        newName: params?.newName,
        newAvatar: params?.newAvatar,
      }),
    });
  } catch {}
}
