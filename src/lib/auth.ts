import { getApps, initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  createUserWithEmailAndPassword,
  deleteUser,
  getAuth,
  getRedirectResult,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  onAuthStateChanged as firebaseOnAuthStateChanged,
  RecaptchaVerifier,
  sendPasswordResetEmail,
  signInWithCredential,
  signInWithEmailAndPassword,
  signInWithPhoneNumber,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import {
  isCustomMasterAdminAvatar,
  isMasterCreatorAdminIdentity,
  MASTER_CREATOR_ADMIN_BIO,
  MASTER_CREATOR_ADMIN_DEFAULT_DP,
  MASTER_CREATOR_ADMIN_DISPLAY_NAME,
  MASTER_CREATOR_ADMIN_EMAIL,
  MASTER_CREATOR_ADMIN_HANDLE,
  MASTER_CREATOR_ADMIN_MASTIBASE_ID,
  MASTER_CREATOR_ADMIN_USERNAME,
  readMasterAdminPermanentProfile,
  resolveMasterAdminAvatar,
  saveMasterAdminPermanentProfile,
} from './mastiBase';

const app =
  getApps().length === 0
    ? initializeApp({
        apiKey: 'AIzaSyCyvtUi-gixv0puDm3v2hWCI-P3xW-Li5s',
        authDomain: 'masti-video-ed711.firebaseapp.com',
        projectId: 'masti-video-ed711',
        storageBucket: 'masti-video-ed711.firebasestorage.app',
        messagingSenderId: '752630587269',
        appId: '1:752630587269:android:0512d08d3fc6b7db462eec',
      })
    : getApps()[0];

let _auth: ReturnType<typeof getAuth> | null = null;
try {
  _auth = initializeAuth(app, {
    persistence: [indexedDBLocalPersistence, browserLocalPersistence],
  });
} catch (initErr) {
  try {
    _auth = getAuth(app);
  } catch (err) {
    console.warn('[Firebase Auth] getAuth deferred or failed:', initErr, err);
  }
}
export const auth = _auth;

let _googleProvider: GoogleAuthProvider | null = null;
try {
  _googleProvider = new GoogleAuthProvider();
  _googleProvider.setCustomParameters({ prompt: 'select_account' });
} catch (err) {
  console.warn('[Firebase Auth] GoogleAuthProvider init warning:', err);
}
export const googleProvider = _googleProvider;

const GOOGLE_REDIRECT_PENDING_KEY = '@masti_google_redirect_pending';
let activeRecaptchaVerifier: RecaptchaVerifier | null = null;

const friendlyFirebaseAuthError = (err: any, fallback = 'Authentication failed.'): string => {
  const code = String(err?.code || '').trim();
  switch (code) {
    case 'auth/popup-closed-by-user':
    case 'auth/cancelled-popup-request':
      return 'auth/popup-closed-by-user';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
      return 'Galat email ya password. Dobara check karein.';
    case 'auth/user-not-found':
      return 'Is email se koi Firebase account nahi mila. Pehle "Create Account" karein.';
    case 'auth/email-already-in-use':
      return 'Yeh email pehle se registered hai. Kripya Login karein.';
    case 'auth/weak-password':
      return 'Password kam se kam 6 characters ka hona chahiye.';
    case 'auth/invalid-email':
      return 'Sahi email address daalein.';
    case 'auth/too-many-requests':
      return 'Bahut zyada attempts ho gaye hain. Thodi der baad try karein.';
    case 'auth/unauthorized-domain':
      return 'Yeh domain Firebase Authorized Domains mein add nahi hai.';
    case 'auth/operation-not-allowed':
      return 'Yeh login method Firebase Console mein enabled nahi hai.';
    case 'auth/invalid-phone-number':
    case 'auth/missing-phone-number':
      return 'Sahi phone number daalein (e.g. +91XXXXXXXXXX).';
    case 'auth/invalid-verification-code':
      return 'Galat 6-digit OTP hai. Sahi OTP daalein.';
    case 'auth/code-expired':
      return 'OTP expire ho gaya hai. Naya OTP bhejein.';
    case 'auth/captcha-check-failed':
      return 'reCAPTCHA verification fail hui. Dobara try karein.';
    case 'auth/quota-exceeded':
      return 'SMS limit temporarily poori ho gayi hai. Thodi der baad try karein.';
    case 'auth/user-disabled':
      return 'Yeh account disable kar diya gaya hai.';
    case 'auth/account-exists-with-different-credential':
      return 'Is email se pehle se doosra login method linked hai. Email/Password ya Google se try karein.';
    case 'auth/popup-blocked':
      return 'Popup block ho gaya hai. Dobara try karein.';
    case 'auth/network-request-failed':
      return 'Network error. Internet connection check karein.';
    default:
      return err?.message ? String(err.message) : fallback;
  }
};

const toAppUser = (fbUser: any) => ({
  uid: fbUser.uid,
  email: fbUser.email || (fbUser.phoneNumber ? `${fbUser.phoneNumber.replace(/\D/g, '')}@phone.firebase.masti.in` : ''),
  phoneNumber: fbUser.phoneNumber || '',
  displayName:
    fbUser.displayName ||
    (fbUser.email ? fbUser.email.split('@')[0] : fbUser.phoneNumber ? `User ${fbUser.phoneNumber.slice(-4)}` : 'Masti User'),
  photoURL: fbUser.photoURL || '',
  emailVerified: Boolean(fbUser.emailVerified),
  providerId: fbUser.providerData?.[0]?.providerId || 'firebase',
});

const syncInFlightByUid = new Map<string, Promise<any>>();
const lastSyncAtByUid = new Map<string, number>();

export async function syncUserWithMastiBase(firebaseUser: any) {
  const dedupeUid = String(firebaseUser?.uid || firebaseUser?.email || '').trim();
  if (dedupeUid) {
    const existing = syncInFlightByUid.get(dedupeUid);
    if (existing) return existing;
    const lastAt = lastSyncAtByUid.get(dedupeUid) || 0;
    if (Date.now() - lastAt < 3000) {
      return null;
    }
  }
  const runSync = (async () => {
  try {
    const uid = String(firebaseUser?.uid || '').trim();
    const email = String(firebaseUser?.email || (uid ? `${uid}@masti.in` : ''))
      .trim()
      .toLowerCase();
    let storedProfile: any = {};
    let storedCore: any = {};
    let savedDp = '';
    try {
      if (uid) {
        const raw = localStorage.getItem(`@masti_profile_${uid}`);
        if (raw) storedProfile = JSON.parse(raw) || {};
        const rawCore = localStorage.getItem(`@masti_profile_core_${uid}`);
        if (rawCore) storedCore = JSON.parse(rawCore) || {};
        savedDp = localStorage.getItem(`@masti_profile_dp_${uid}`) || '';
      }
      if (!savedDp) savedDp = localStorage.getItem('@masti_saved_profile_dp') || '';
    } catch {}

    const isMasterAdmin = isMasterCreatorAdminIdentity(
      uid,
      email,
      storedCore.mastiBaseUserId,
      storedProfile.mastiBaseUserId,
      storedCore.userId,
      storedProfile.userId,
    );
    const permanentAdmin = isMasterAdmin ? readMasterAdminPermanentProfile() : null;

    const rawHandle = isMasterAdmin
      ? MASTER_CREATOR_ADMIN_USERNAME
      : String(
          storedCore.userId ||
            storedCore.username ||
            storedProfile.userId ||
            storedProfile.username ||
            (email ? email.split('@')[0] : '') ||
            (uid ? `user_${uid.substring(0, 6)}` : 'creator'),
        )
          .trim()
          .replace(/^@+/, '');

    const handleWithAt = isMasterAdmin
      ? MASTER_CREATOR_ADMIN_HANDLE
      : !(!rawHandle || /^(user|newuser)$/i.test(rawHandle))
        ? `@${rawHandle}`
        : '';
    const displayName = isMasterAdmin
      ? MASTER_CREATOR_ADMIN_DISPLAY_NAME
      : String(storedCore.name || storedProfile.name || firebaseUser?.displayName || '').trim();
    const candidateAvatar = String(
      storedCore.profileImage ||
        storedProfile.profileImage ||
        savedDp ||
        (isMasterAdmin && permanentAdmin?.hasCustomDp ? permanentAdmin.profileImage : '') ||
        firebaseUser?.photoURL ||
        '',
    ).trim();

    const validAvatar =
      candidateAvatar &&
      /^https?:\/\//i.test(candidateAvatar) &&
      !/dicebear|bottts|robohash|images\.unsplash\.com\/photo-1534528741775|mb_avatar_1794937509074_6edfe27c/i.test(candidateAvatar) &&
      (!isMasterAdmin || isCustomMasterAdminAvatar(candidateAvatar))
        ? candidateAvatar
        : '';

    const loginBody: any = {
      firebaseUid: uid,
      email: isMasterAdmin ? MASTER_CREATOR_ADMIN_EMAIL : email,
      name: isMasterAdmin ? MASTER_CREATOR_ADMIN_DISPLAY_NAME : (handleWithAt || displayName || 'Masti Creator'),
      username: rawHandle || undefined,
    };
    if (validAvatar && /^https?:\/\//i.test(validAvatar)) loginBody.avatarUrl = validAvatar;

    const loginJson = await (
      await fetch('https://masti-basen.lovable.app/api/auth/firebase-login', {
        method: 'POST',
        headers: {
          'x-api-key': 'mb_live_rajkali_8789_7b31a6fe89d24643',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(loginBody),
      })
    )
      .json()
      .catch(() => null);

    const resolvedMbId = isMasterAdmin
      ? MASTER_CREATOR_ADMIN_MASTIBASE_ID
      : String(loginJson?.mastiBaseUserId || loginJson?.user?.id || '').trim();
    if (resolvedMbId) {
      try {
        if (email) localStorage.setItem(`@masti_uid_map_${email}`, resolvedMbId);
        if (uid) {
          const existingRaw = localStorage.getItem(`@masti_profile_${uid}`);
          if (existingRaw) {
            const parsed = JSON.parse(existingRaw);
            if (parsed && typeof parsed === 'object' && parsed.mastiBaseUserId !== resolvedMbId) {
              parsed.mastiBaseUserId = resolvedMbId;
              localStorage.setItem(`@masti_profile_${uid}`, JSON.stringify(parsed));
            }
          }
        }
      } catch {}
    }

    if (email && (handleWithAt || validAvatar)) {
      const syncBody: any = {
        email: isMasterAdmin ? MASTER_CREATOR_ADMIN_EMAIL : email,
        userId: resolvedMbId || storedCore.mastiBaseUserId || email,
        firebaseUid: uid,
        userName: isMasterAdmin ? MASTER_CREATOR_ADMIN_DISPLAY_NAME : (handleWithAt || displayName || rawHandle),
        name: isMasterAdmin ? MASTER_CREATOR_ADMIN_DISPLAY_NAME : (handleWithAt || displayName || rawHandle),
        username: rawHandle || undefined,
        bio: isMasterAdmin
          ? (storedCore.bio || storedProfile.bio || permanentAdmin?.bio || MASTER_CREATOR_ADMIN_BIO)
          : (storedCore.bio ?? storedProfile.bio ?? ''),
      };
      if (validAvatar) {
        syncBody.userAvatar = validAvatar;
        syncBody.avatarUrl = validAvatar;
      }
      fetch('https://masti-basen.lovable.app/api/v1/social/user/sync', {
        method: 'POST',
        headers: {
          'x-api-key': 'mb_live_rajkali_8789_7b31a6fe89d24643',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(syncBody),
      }).catch(() => {});
    }
    if (dedupeUid) lastSyncAtByUid.set(dedupeUid, Date.now());
    return loginJson;
  } catch (err) {
    console.warn('[Firebase Auth] MastiBase sync error:', err);
    return null;
  } finally {
    if (dedupeUid) syncInFlightByUid.delete(dedupeUid);
  }
  })();
  if (dedupeUid) syncInFlightByUid.set(dedupeUid, runSync);
  return runSync;
}

const PERSISTENT_SESSION_KEY = '@masti_persistent_user';
const EXPLICIT_LOGOUT_KEY = '@masti_explicit_logout';

const isValidPersistedAppUser = (parsed: any): boolean => {
  const uid = String(parsed?.uid || '').trim();
  if (!uid) return false;
  if (/^usr_(google|phone)_/.test(uid)) return false;
  if (parsed?.email === 'google_user@gmail.com') return false;
  return true;
};

const persistSessionSnapshot = (appUser: any) => {
  if (!isValidPersistedAppUser(appUser)) return;
  try {
    const json = JSON.stringify(appUser);
    localStorage.removeItem(EXPLICIT_LOGOUT_KEY);
    localStorage.removeItem('@masti_just_logged_out');
    localStorage.setItem('@masti_current_user', json);
    localStorage.setItem(PERSISTENT_SESSION_KEY, json);
    if (typeof window !== 'undefined' && (window as any).AndroidBridge?.saveAuthSession) {
      (window as any).AndroidBridge.saveAuthSession(json);
    }
  } catch {}
};

const readPersistentSessionSnapshot = (): any | null => {
  try {
    if (localStorage.getItem(EXPLICIT_LOGOUT_KEY) === '1') {
      return null;
    }
    const candidates = [
      localStorage.getItem(PERSISTENT_SESSION_KEY),
      localStorage.getItem('@masti_current_user'),
      typeof window !== 'undefined' && (window as any).AndroidBridge?.getAuthSession
        ? (window as any).AndroidBridge.getAuthSession()
        : null,
    ];
    for (const raw of candidates) {
      if (!raw || typeof raw !== 'string') continue;
      try {
        const parsed = JSON.parse(raw);
        if (isValidPersistedAppUser(parsed)) {
          // Ensure all mirrors stay populated
          const normalized = JSON.stringify(parsed);
          try {
            localStorage.setItem('@masti_current_user', normalized);
            localStorage.setItem(PERSISTENT_SESSION_KEY, normalized);
          } catch {}
          return parsed;
        }
      } catch {}
    }
  } catch {}
  return null;
};

const clearPersistentSessionSnapshot = () => {
  try {
    localStorage.setItem(EXPLICIT_LOGOUT_KEY, '1');
    localStorage.setItem('@masti_just_logged_out', '1');
    localStorage.removeItem('@masti_current_user');
    localStorage.removeItem(PERSISTENT_SESSION_KEY);
    localStorage.removeItem('@masti_saved_profile_dp');
  } catch {}
  try {
    if (typeof window !== 'undefined' && (window as any).AndroidBridge?.clearAuthSession) {
      (window as any).AndroidBridge.clearAuthSession();
    }
  } catch {}
};

// Clean out any legacy non-Firebase fallback sessions
try {
  const savedRaw = localStorage.getItem('@masti_current_user');
  if (savedRaw) {
    const parsed = JSON.parse(savedRaw);
    if (!isValidPersistedAppUser(parsed)) {
      localStorage.removeItem('@masti_current_user');
    }
  }
} catch {}

let currentUser: any = auth?.currentUser ? toAppUser(auth.currentUser) : readPersistentSessionSnapshot();
if (auth?.currentUser) {
  persistSessionSnapshot(currentUser);
}
let firebaseAuthResolved = Boolean(auth?.currentUser || currentUser);
let silentGoogleAttempted = false;

const attemptNativeSilentGoogleRestore = () => {
  if (silentGoogleAttempted || !auth || typeof window === 'undefined') return;
  const bridge = (window as any).AndroidBridge;
  if (!bridge || typeof bridge.silentGoogleSignIn !== 'function') return;
  silentGoogleAttempted = true;
  (window as any).__onNativeSilentGoogleSignInResult = async (payload: any) => {
    try {
      if (payload?.success && payload?.idToken && auth) {
        const credential = GoogleAuthProvider.credential(payload.idToken);
        await signInWithCredential(auth, credential);
      }
    } catch {}
  };
  try {
    bridge.silentGoogleSignIn();
  } catch {}
};

const authListeners: Array<(user: any) => void> = [];
let lastNotifiedUid: string | null | undefined = undefined;

const notifyAuthListeners = (user: any, force = false) => {
  const nextUid = user?.uid ? String(user.uid) : null;
  if (!force && lastNotifiedUid === nextUid) return;
  lastNotifiedUid = nextUid;
  authListeners.forEach((fn) => fn(user));
};

try {
  if (auth) {
    firebaseOnAuthStateChanged(auth, (fbUser) => {
      firebaseAuthResolved = true;
      if (fbUser) {
        const appUser = toAppUser(fbUser);
        currentUser = appUser;
        persistSessionSnapshot(appUser);
        notifyAuthListeners(appUser);
        void syncUserWithMastiBase(fbUser);
      } else {
        const restored = readPersistentSessionSnapshot();
        if (restored) {
          currentUser = restored;
          persistSessionSnapshot(restored);
          notifyAuthListeners(restored);
          if (restored.providerId === 'google.com') {
            attemptNativeSilentGoogleRestore();
          }
          void syncUserWithMastiBase(restored);
        } else {
          currentUser = null;
          try {
            localStorage.removeItem('@masti_current_user');
            localStorage.removeItem(PERSISTENT_SESSION_KEY);
          } catch {}
          notifyAuthListeners(null);
        }
      }
    });
  } else {
    firebaseAuthResolved = true;
  }
} catch (e) {
  firebaseAuthResolved = true;
  console.warn('[Firebase Auth Init] Listener error:', e);
}

export const appAuth = {
  get currentUser() {
    if (auth?.currentUser) {
      return toAppUser(auth.currentUser);
    }
    if (!currentUser) {
      currentUser = readPersistentSessionSnapshot();
    }
    return currentUser;
  },
};

export const onAuthStateChanged = (_auth: any, callback: (user: any) => void) => {
  authListeners.push(callback);
  if (firebaseAuthResolved) {
    setTimeout(() => {
      const user = appAuth.currentUser;
      lastNotifiedUid = user?.uid ? String(user.uid) : null;
      callback(user);
    }, 0);
  }
  return () => {
    const idx = authListeners.indexOf(callback);
    if (idx !== -1) authListeners.splice(idx, 1);
  };
};

export const signOutUser = async () => {
  const prevUser = appAuth.currentUser || currentUser;
  try {
    const uid = String(prevUser?.uid || auth?.currentUser?.uid || '').trim();
    const email = String(prevUser?.email || auth?.currentUser?.email || '').trim().toLowerCase();
    if (isMasterCreatorAdminIdentity(uid, email)) {
      const coreRaw = uid ? localStorage.getItem(`@masti_profile_core_${uid}`) : null;
      const profRaw = uid ? localStorage.getItem(`@masti_profile_${uid}`) : null;
      const core = coreRaw ? JSON.parse(coreRaw) : {};
      const prof = profRaw ? JSON.parse(profRaw) : {};
      const dp =
        localStorage.getItem(`@masti_profile_dp_${uid}`) ||
        core?.profileImage ||
        prof?.profileImage ||
        localStorage.getItem('@masti_saved_profile_dp') ||
        '';
      saveMasterAdminPermanentProfile({
        bio: core?.bio || prof?.bio || MASTER_CREATOR_ADMIN_BIO,
        profileImage: dp,
        youtube: core?.youtube || prof?.youtube || '',
        instagram: core?.instagram || prof?.instagram || '',
        facebook: core?.facebook || prof?.facebook || '',
      });
    }
  } catch {}
  currentUser = null;
  silentGoogleAttempted = false;
  lastSyncAtByUid.clear();
  clearPersistentSessionSnapshot();
  try {
    if (typeof window !== 'undefined' && (window as any).AndroidBridge?.signOutGoogle) {
      (window as any).AndroidBridge.signOutGoogle();
    }
  } catch {}
  try {
    if (auth) await Promise.race([signOut(auth), new Promise((resolve) => setTimeout(resolve, 1000))]);
  } catch {}
  notifyAuthListeners(null, true);
  return { success: true };
};

export const signInUser = async (user: any) => {
  if (!auth?.currentUser || !user?.uid || auth.currentUser.uid !== user.uid) {
    return null;
  }
  currentUser = user;
  persistSessionSnapshot(user);
  notifyAuthListeners(currentUser, true);
  return user;
};

export const loadOrCreateUserProfile = async (accountIdOrUser: any, savedData?: any) => {
  const uid =
    typeof accountIdOrUser === 'string'
      ? accountIdOrUser
      : accountIdOrUser?.uid || accountIdOrUser?.id || 'creator_account';
  const userObj = typeof accountIdOrUser === 'object' && accountIdOrUser !== null ? accountIdOrUser : currentUser || {};
  let storedUser: any = {};
  let storedCore: any = {};
  let storedAccountDp = '';
  let savedGlobalDp = '';
  try {
    const raw = localStorage.getItem(`@masti_profile_${uid}`);
    if (raw) storedUser = JSON.parse(raw);
    const rawCore = localStorage.getItem(`@masti_profile_core_${uid}`);
    if (rawCore) storedCore = JSON.parse(rawCore);
    storedAccountDp = localStorage.getItem(`@masti_profile_dp_${uid}`) || '';
    savedGlobalDp = localStorage.getItem('@masti_saved_profile_dp') || '';
  } catch {}

  const isMasterAdmin = isMasterCreatorAdminIdentity(
    uid,
    userObj?.email,
    savedData?.email,
    storedCore?.email,
    storedUser?.email,
    savedData?.mastiBaseUserId,
    storedCore?.mastiBaseUserId,
    storedUser?.mastiBaseUserId,
  );
  const permanentAdmin = isMasterAdmin ? readMasterAdminPermanentProfile() : null;

  const rawDp =
    savedData?.profileImage ||
    storedCore?.profileImage ||
    storedUser?.profileImage ||
    storedAccountDp ||
    (isMasterAdmin ? permanentAdmin?.profileImage || MASTER_CREATOR_ADMIN_DEFAULT_DP : '') ||
    savedGlobalDp ||
    userObj?.photoURL ||
    '';
  const persistentDp = isMasterAdmin
    ? resolveMasterAdminAvatar(
        savedData?.profileImage,
        storedCore?.profileImage,
        storedUser?.profileImage,
        storedAccountDp,
        savedGlobalDp,
        permanentAdmin?.profileImage,
      )
    : rawDp && !/dicebear|bottts|robohash|mb_avatar_1794937509074_6edfe27c/i.test(rawDp)
      ? rawDp
      : '';
  const merged = {
    accountId: uid,
    userId:
      savedData?.userId ||
      storedCore?.userId ||
      storedUser?.userId ||
      (userObj.email ? `@${userObj.email.split('@')[0]}` : `@user_${uid.slice(0, 6)}`),
    username:
      savedData?.username ||
      storedCore?.username ||
      storedUser?.username ||
      (userObj.email ? userObj.email.split('@')[0] : `user_${uid.slice(0, 6)}`),
    name: savedData?.name || storedCore?.name || storedUser?.name || userObj.displayName || 'Masti Creator',
    email: savedData?.email || storedCore?.email || storedUser?.email || userObj.email || '',
    profileImageUploadUri: savedData?.profileImageUploadUri || storedUser?.profileImageUploadUri || null,
    bio: savedData?.bio ?? storedCore?.bio ?? storedUser?.bio ?? 'Short video creator on Masti 🇮🇳',
    likes: savedData?.likes ?? storedUser?.likes ?? 0,
    isVerified: Boolean(savedData?.isVerified ?? storedCore?.isVerified ?? storedUser?.isVerified ?? false),
    youtube: savedData?.youtube || storedCore?.youtube || storedUser?.youtube || '',
    instagram: savedData?.instagram || storedCore?.instagram || storedUser?.instagram || '',
    facebook: savedData?.facebook || storedCore?.facebook || storedUser?.facebook || '',
    ...storedUser,
    ...savedData,
    ...storedCore,
    ...(isMasterAdmin
      ? {
          email: MASTER_CREATOR_ADMIN_EMAIL,
          mastiBaseUserId: MASTER_CREATOR_ADMIN_MASTIBASE_ID,
          name: MASTER_CREATOR_ADMIN_DISPLAY_NAME,
          userId: MASTER_CREATOR_ADMIN_HANDLE,
          username: MASTER_CREATOR_ADMIN_USERNAME,
          isVerified: true,
          bio:
            savedData?.bio ||
            storedCore?.bio ||
            storedUser?.bio ||
            permanentAdmin?.bio ||
            MASTER_CREATOR_ADMIN_BIO,
          youtube: savedData?.youtube || storedCore?.youtube || storedUser?.youtube || permanentAdmin?.youtube || '',
          instagram: savedData?.instagram || storedCore?.instagram || storedUser?.instagram || permanentAdmin?.instagram || '',
          facebook: savedData?.facebook || storedCore?.facebook || storedUser?.facebook || permanentAdmin?.facebook || '',
          previousHandles: Array.from(
            new Set([
              MASTER_CREATOR_ADMIN_HANDLE,
              '@rajkalikumar8789',
              ...(Array.isArray(savedData?.previousHandles) ? savedData.previousHandles : []),
              ...(Array.isArray(storedUser?.previousHandles) ? storedUser.previousHandles : []),
            ]),
          ),
        }
      : {}),
    followers:
      savedData?.followers === 1420 ||
      savedData?.followers === 1421 ||
      storedUser?.followers === 1420 ||
      storedUser?.followers === 1421
        ? 0
        : typeof savedData?.followers === 'number'
        ? savedData.followers
        : typeof storedUser?.followers === 'number'
        ? storedUser.followers
        : 0,
    following:
      savedData?.following === 156 || storedUser?.following === 156
        ? 0
        : typeof savedData?.following === 'number'
        ? savedData.following
        : typeof storedUser?.following === 'number'
        ? storedUser.following
        : 0,
    profileImage: persistentDp,
  };
  return {
    profile: merged,
    usernameReassigned: false,
    ...merged,
  };
};

export const isGoogleRedirectPending = (): boolean => {
  try {
    return sessionStorage.getItem(GOOGLE_REDIRECT_PENDING_KEY) === '1';
  } catch {
    return false;
  }
};

export const completeGoogleRedirectSignIn = async () => {
  if (!auth) return null;
  try {
    const result = await getRedirectResult(auth);
    try {
      sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
    } catch {}
    if (result?.user) {
      const appUser = toAppUser(result.user);
      currentUser = appUser;
      persistSessionSnapshot(appUser);
      notifyAuthListeners(appUser, true);
      void syncUserWithMastiBase(result.user);
      return { success: true, user: appUser };
    }
    return null;
  } catch (err: any) {
    try {
      sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
    } catch {}
    const msg = friendlyFirebaseAuthError(err, 'Google redirect sign-in failed.');
    if (msg === 'auth/popup-closed-by-user') return null;
    return { success: false, error: msg };
  }
};

export const signInWithEmail = async (emailOrUser: string, pass: string) => {
  try {
    if (!auth) throw new Error('Firebase Auth unavailable');
    const cleanInput = String(emailOrUser || '').trim();
    const email = cleanInput.includes('@') ? cleanInput : `${cleanInput.toLowerCase()}@masti.in`;
    const fbUser = (await signInWithEmailAndPassword(auth, email, pass)).user;
    const appUser = toAppUser(fbUser);
    currentUser = appUser;
    persistSessionSnapshot(appUser);
    notifyAuthListeners(appUser, true);
    void syncUserWithMastiBase(fbUser);
    return { success: true, user: appUser };
  } catch (err: any) {
    console.warn('[Firebase Auth] signInWithEmail error:', err);
    return {
      success: false,
      error: friendlyFirebaseAuthError(err, 'Email login failed.'),
      code: err?.code,
    };
  }
};

export const signUpWithEmail = async (emailInput: string, pass: string) => {
  try {
    if (!auth) throw new Error('Firebase Auth unavailable');
    const cleanInput = String(emailInput || '').trim();
    const email = cleanInput.includes('@') ? cleanInput : `${cleanInput.toLowerCase()}@masti.in`;
    const fbUser = (await createUserWithEmailAndPassword(auth, email, pass)).user;
    const appUser = toAppUser(fbUser);
    currentUser = appUser;
    persistSessionSnapshot(appUser);
    notifyAuthListeners(appUser, true);
    void syncUserWithMastiBase(fbUser);
    return { success: true, user: appUser };
  } catch (err: any) {
    console.warn('[Firebase Auth] signUpWithEmail error:', err);
    return {
      success: false,
      error: friendlyFirebaseAuthError(err, 'Account create nahi ho saka.'),
      code: err?.code,
    };
  }
};

type NativeGoogleSignInPayload = {
  success?: boolean;
  cancelled?: boolean;
  idToken?: string;
  email?: string;
  displayName?: string;
  photoUrl?: string;
  statusCode?: number;
  error?: string;
};

let nativeGooglePendingResolve: ((payload: NativeGoogleSignInPayload) => void) | null = null;

const invokeNativeAndroidGoogleSignIn = (): Promise<NativeGoogleSignInPayload> => {
  return new Promise((resolve) => {
    const bridge = typeof window !== 'undefined' ? (window as any).AndroidBridge : null;
    if (!bridge || typeof bridge.startGoogleSignIn !== 'function') {
      resolve({ success: false, error: 'Native Google Sign-In unavailable.' });
      return;
    }

    if (nativeGooglePendingResolve) {
      nativeGooglePendingResolve({
        success: false,
        cancelled: true,
        error: 'auth/popup-closed-by-user',
      });
      nativeGooglePendingResolve = null;
    }

    let settled = false;
    let timeoutId: ReturnType<typeof setTimeout> | null = null;

    const finish = (payload: NativeGoogleSignInPayload) => {
      if (settled) return;
      settled = true;
      if (timeoutId) clearTimeout(timeoutId);
      if (nativeGooglePendingResolve === finish) {
        nativeGooglePendingResolve = null;
      }
      resolve(payload);
    };

    nativeGooglePendingResolve = finish;
    (window as any).__onNativeGoogleSignInResult = (payload: NativeGoogleSignInPayload) => {
      finish(payload || { success: false, error: 'Google Sign-In failed.' });
    };

    timeoutId = setTimeout(() => {
      finish({
        success: false,
        error: 'Google Sign-In timed out. Dobara try karein.',
      });
    }, 120000);

    try {
      const started = bridge.startGoogleSignIn();
      if (started === false) {
        finish({ success: false, error: 'Could not launch Google Sign-In picker.' });
      }
    } catch (err: any) {
      finish({
        success: false,
        error: err?.message ? String(err.message) : 'Failed to start Google Sign-In.',
      });
    }
  });
};

export const signInWithGoogle = async () => {
  try {
    if (!auth || !googleProvider) throw new Error('Firebase Auth unavailable');

    const hasNativeBridge =
      typeof window !== 'undefined' &&
      typeof (window as any).AndroidBridge?.startGoogleSignIn === 'function';

    if (hasNativeBridge) {
      const nativeRes = await invokeNativeAndroidGoogleSignIn();
      if (nativeRes.cancelled) {
        return {
          success: false,
          cancelled: true,
          error: 'auth/popup-closed-by-user',
        };
      }
      if (!nativeRes.success || !nativeRes.idToken) {
        return {
          success: false,
          error: nativeRes.error || 'Google Sign-In failed.',
          code: nativeRes.statusCode ? `native/${nativeRes.statusCode}` : undefined,
        };
      }
      const credential = GoogleAuthProvider.credential(nativeRes.idToken);
      const fbUser = (await signInWithCredential(auth, credential)).user;
      const appUser = toAppUser(fbUser);
      currentUser = appUser;
      persistSessionSnapshot(appUser);
      notifyAuthListeners(appUser, true);
      void syncUserWithMastiBase(fbUser);
      return { success: true, user: appUser };
    }

    const fbUser = (await signInWithPopup(auth, googleProvider)).user;
    const appUser = toAppUser(fbUser);
    currentUser = appUser;
    persistSessionSnapshot(appUser);
    notifyAuthListeners(appUser, true);
    void syncUserWithMastiBase(fbUser);
    return { success: true, user: appUser };
  } catch (err: any) {
    const code = String(err?.code || '');
    const isAndroidWebView =
      typeof navigator !== 'undefined' && /\bwv\b/i.test(navigator.userAgent || '');
    if (
      !isAndroidWebView &&
      (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment')
    ) {
      try {
        if (auth && googleProvider) {
          sessionStorage.setItem(GOOGLE_REDIRECT_PENDING_KEY, '1');
          await signInWithRedirect(auth, googleProvider);
          return { success: true, redirecting: true };
        }
      } catch (redirectErr: any) {
        try {
          sessionStorage.removeItem(GOOGLE_REDIRECT_PENDING_KEY);
        } catch {}
        return {
          success: false,
          error: friendlyFirebaseAuthError(redirectErr, 'Google Sign-In failed.'),
          code: redirectErr?.code,
        };
      }
    }
    console.warn('[Firebase Auth] Google sign-in error:', err);
    return {
      success: false,
      error: friendlyFirebaseAuthError(err, 'Google Sign-In failed.'),
      code,
    };
  }
};

const ensureRecaptchaContainerElement = (): HTMLElement | null => {
  if (typeof document === 'undefined') return null;
  let el = document.getElementById('recaptcha-container');
  if (!el) {
    el = document.createElement('div');
    el.id = 'recaptcha-container';
    document.body.appendChild(el);
  }
  el.style.position = 'fixed';
  el.style.bottom = '0px';
  el.style.right = '0px';
  el.style.width = '0px';
  el.style.height = '0px';
  el.style.overflow = 'visible';
  el.style.zIndex = '2147483647';
  el.innerHTML = '';
  return el;
};

export const sendPhoneOtp = async (phone: string) => {
  try {
    if (!auth) throw new Error('Firebase Auth unavailable');
    const formattedPhone = String(phone || '').trim();
    if (!/^\+\d{10,15}$/.test(formattedPhone)) {
      return { success: false, error: 'Sahi phone number daalein (e.g. +91XXXXXXXXXX).' };
    }
    if (activeRecaptchaVerifier) {
      try {
        activeRecaptchaVerifier.clear();
      } catch {}
      activeRecaptchaVerifier = null;
    }
    const container = ensureRecaptchaContainerElement();
    if (!container) {
      return { success: false, error: 'Phone verification container load nahi hua.' };
    }
    activeRecaptchaVerifier = new RecaptchaVerifier(auth, container, { size: 'invisible' });
    const confirmation = await signInWithPhoneNumber(auth, formattedPhone, activeRecaptchaVerifier);
    return { success: true, confirmation };
  } catch (err: any) {
    if (activeRecaptchaVerifier) {
      try {
        activeRecaptchaVerifier.clear();
      } catch {}
      activeRecaptchaVerifier = null;
    }
    console.warn('[Firebase Auth] sendPhoneOtp error:', err);
    return {
      success: false,
      error: friendlyFirebaseAuthError(err, 'OTP nahi bheja ja saka.'),
      code: err?.code,
    };
  }
};

export const confirmPhoneOtp = async (confirmation: any, code: string) => {
  try {
    if (!confirmation || typeof confirmation.confirm !== 'function') {
      return { success: false, error: 'Kripya naya OTP request karein.' };
    }
    const result = await confirmation.confirm(String(code || '').trim());
    const fbUser = result?.user;
    if (!fbUser) {
      return { success: false, error: 'OTP verify nahi ho saka.' };
    }
    const appUser = toAppUser(fbUser);
    currentUser = appUser;
    persistSessionSnapshot(appUser);
    notifyAuthListeners(appUser, true);
    void syncUserWithMastiBase(fbUser);
    return { success: true, user: appUser };
  } catch (err: any) {
    console.warn('[Firebase Auth] confirmPhoneOtp error:', err);
    return {
      success: false,
      error: friendlyFirebaseAuthError(err, 'OTP verification failed.'),
      code: err?.code,
    };
  }
};

export const forgotPassword = async (emailInput: string) => {
  try {
    if (!auth) throw new Error('Firebase Auth unavailable');
    const cleanEmail = String(emailInput || '').trim();
    if (!cleanEmail || !cleanEmail.includes('@')) {
      return { success: false, error: 'Password reset ke liye apna sahi email daalein.' };
    }
    await sendPasswordResetEmail(auth, cleanEmail);
    return { success: true };
  } catch (err: any) {
    console.warn('[Firebase Auth] forgotPassword error:', err);
    return {
      success: false,
      error: friendlyFirebaseAuthError(err, 'Password reset email nahi bheja ja saka.'),
    };
  }
};

export const deleteCurrentUserAccount = async (): Promise<{
  success: boolean;
  requiresRecentLogin?: boolean;
  error?: string;
}> => {
  try {
    const fbUser = auth?.currentUser;
    if (!fbUser) {
      return { success: false, error: 'Account delete karne ke liye pehle login karein.' };
    }

    const uid = String(fbUser.uid || '').trim();
    const email = String(fbUser.email || '').trim().toLowerCase();

    await deleteUser(fbUser);

    try {
      if (uid) {
        localStorage.removeItem(`@masti_profile_${uid}`);
        localStorage.removeItem(`@masti_profile_core_${uid}`);
        localStorage.removeItem(`@masti_profile_dp_${uid}`);
      }
      if (email) {
        localStorage.removeItem(`@masti_uid_map_${email}`);
      }
    } catch {}

    currentUser = null;
    silentGoogleAttempted = false;
    lastSyncAtByUid.clear();
    clearPersistentSessionSnapshot();
    notifyAuthListeners(null, true);
    return { success: true };
  } catch (err: any) {
    const code = String(err?.code || '').trim();
    if (code === 'auth/requires-recent-login') {
      return {
        success: false,
        requiresRecentLogin: true,
        error: 'Security verification ke liye pehle Logout karke dubara Login karein, phir Delete Account dabayein.',
      };
    }
    return {
      success: false,
      error: friendlyFirebaseAuthError(err, 'Account delete nahi ho saka. Dobara try karein.'),
    };
  }
};

