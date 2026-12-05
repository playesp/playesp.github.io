import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged,
  type User as FirebaseUser,
} from 'firebase/auth';
import {
  getFirestore,
  doc,
  setDoc,
  getDoc,
  getDocs,
  deleteDoc,
  getDocFromServer,
  getDocsFromServer,
  collection,
  onSnapshot,
  query,
  where,
  limit,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);

const ADMIN_OWNER_EMAIL_HASHES = new Set<string>([
  '22a6047d0bce534d077648286544f461259c0d7b06cc3d844993a4e6ecbdaa6a',
  '94f5f1a167e2fd52f5e5d177c0f43730ccad77b5f8902b96c5ab53e83f2efe85',
]);

function isAllowedOwnerEmail(email: string): boolean {
  const clean = String(email || '').trim().toLowerCase();
  if (!clean) return false;
  return ADMIN_OWNER_EMAIL_HASHES.has(sha256HexSync(`esp_owner_admin_v1|${clean}`));
}

export const GOOGLE_SHEETS_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.file',
];

// Strictly in-memory OAuth access token (never written to localStorage/sessionStorage)
let cachedGoogleAccessToken: string | null = null;

onAuthStateChanged(auth, (user) => {
  if (!user) {
    cachedGoogleAccessToken = null;
  }
});

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  const serialized = JSON.stringify(errInfo);
  console.error('Firestore Error:', serialized);
  throw new Error(serialized);
}

async function testConnection() {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
  }
}
void testConnection();

export function sanitizeFirestoreId(raw: string): string {
  const cleaned = String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 128);
  return cleaned || 'esp_record';
}

function clampString(val: unknown, maxLen: number, fallback = ''): string {
  const str = typeof val === 'string' ? val.trim() : fallback;
  return str.length > maxLen ? str.slice(0, maxLen) : str;
}

function nonNegativeNumber(val: unknown, min = 0): number {
  const n = Number(val);
  return Number.isFinite(n) && n >= min ? n : min;
}

function normalizePhone10(raw: unknown): string {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length > 10 && digits.startsWith('91')) return digits.slice(-10);
  if (digits.length > 10 && digits.startsWith('0')) return digits.slice(-10);
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function safeAvatarForFirestore(avatar: unknown): string {
  if (typeof avatar !== 'string') return '';
  const trimmed = avatar.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.length > 490) return '';
  return trimmed;
}

function safeUsernameForFirestore(raw: unknown): string {
  const clean = String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 24);
  return clean.length >= 3 ? clean : '';
}

export async function compressDataUrlForFirestore(
  rawUrl: unknown,
  maxChars = 220000
): Promise<string> {
  if (typeof rawUrl !== 'string') return '';
  const trimmed = rawUrl.trim();
  if (!trimmed) return '';
  if (trimmed.length <= maxChars) return trimmed;
  if (!trimmed.startsWith('data:image/') || typeof document === 'undefined') {
    return trimmed.startsWith('http') ? trimmed.slice(0, maxChars) : '';
  }
  try {
    return await new Promise<string>((resolve) => {
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 900;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const scale = Math.min(maxDim / width, maxDim / height);
            width = Math.max(1, Math.round(width * scale));
            height = Math.max(1, Math.round(height * scale));
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) return resolve('');
          ctx.drawImage(img, 0, 0, width, height);
          let out = canvas.toDataURL('image/jpeg', 0.65);
          if (out.length > maxChars) {
            out = canvas.toDataURL('image/jpeg', 0.42);
          }
          if (out.length > maxChars) {
            canvas.width = Math.round(width * 0.6);
            canvas.height = Math.round(height * 0.6);
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            out = canvas.toDataURL('image/jpeg', 0.4);
          }
          resolve(out.length <= maxChars ? out : '');
        } catch {
          resolve('');
        }
      };
      img.onerror = () => resolve('');
      img.src = trimmed;
    });
  } catch {
    return '';
  }
}

export function sha256HexSync(input: string): string {
  const K = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ];
  const utf8 = unescape(encodeURIComponent(input));
  const msgLen = utf8.length;
  const words: number[] = [];
  for (let i = 0; i < msgLen; i++) {
    words[i >> 2] |= (utf8.charCodeAt(i) & 0xff) << (24 - (i % 4) * 8);
  }
  words[msgLen >> 2] |= 0x80 << (24 - (msgLen % 4) * 8);
  words[((msgLen + 8 >> 6) << 4) + 15] = msgLen * 8;
  const H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let i = 0; i < words.length; i += 16) {
    const W = new Array(64).fill(0);
    for (let t = 0; t < 16; t++) W[t] = words[i + t] | 0;
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(W[t - 15], 7) ^ rotr(W[t - 15], 18) ^ (W[t - 15] >>> 3);
      const s1 = rotr(W[t - 2], 17) ^ rotr(W[t - 2], 19) ^ (W[t - 2] >>> 10);
      W[t] = (W[t - 16] + s0 + W[t - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let t = 0; t < 64; t++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + K[t] + W[t]) | 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) | 0;
      h = g; g = f; f = e; e = (d + temp1) | 0;
      d = c; c = b; b = a; a = (temp1 + temp2) | 0;
    }
    H[0] = (H[0] + a) | 0; H[1] = (H[1] + b) | 0; H[2] = (H[2] + c) | 0; H[3] = (H[3] + d) | 0;
    H[4] = (H[4] + e) | 0; H[5] = (H[5] + f) | 0; H[6] = (H[6] + g) | 0; H[7] = (H[7] + h) | 0;
  }
  return H.map((x) => (x >>> 0).toString(16).padStart(8, '0')).join('');
}

export async function sha256Hex(input: string): Promise<string> {
  try {
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      const enc = new TextEncoder().encode(input);
      const buf = await crypto.subtle.digest('SHA-256', enc);
      return Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // fallback below
  }
  return sha256HexSync(input);
}

function sanitizeWorkspaceState(ws: any) {
  if (!ws || typeof ws !== 'object') {
    return {
      lastTab: 'dashboard',
      lastGamingSubTab: 'games',
      lastDashboardTab: 'overview',
      lastRoomAddress: '',
      updatedAt: new Date().toISOString(),
    };
  }
  return {
    lastTab: clampString(ws.lastTab, 48),
    lastGamingSubTab: clampString(ws.lastGamingSubTab, 48),
    lastDashboardTab: clampString(ws.lastDashboardTab, 48),
    lastRoomAddress: clampString(ws.lastRoomAddress, 24),
    updatedAt: clampString(ws.updatedAt, 64) || new Date().toISOString(),
  };
}

function buildValidatedUserDoc(
  userData: any,
  authUid: string,
  screenshotForCloud = '',
  lockKeys?: { phoneLockKey?: string; emailLockKey?: string }
) {
  const safeUserId = sanitizeFirestoreId(userData.userId || userData.id);
  const nowIso = new Date().toISOString();
  const status =
    userData.status === 'active' || userData.status === 'rejected' ? userData.status : 'pending';
  const role = userData.role === 'admin' ? 'admin' : 'member';
  const accountType = userData.accountType === 'gamer' ? 'gamer' : 'business';
  const vipTier =
    userData.vipTier === 'silver' || userData.vipTier === 'gold' || userData.vipTier === 'diamond'
      ? userData.vipTier
      : 'none';
  const unlockedFrames =
    Array.isArray(userData.unlockedFrames) && userData.unlockedFrames.length > 0
      ? userData.unlockedFrames
          .filter((f: unknown): f is string => typeof f === 'string' && f.trim().length > 0)
          .slice(0, 20)
      : ['standard'];

  const phoneRaw = clampString(userData.phone, 24);
  const phone = phoneRaw.length >= 6 ? phoneRaw : '0000000000';
  const emailRaw = clampString(userData.email, 150);
  const email = emailRaw.includes('@') && emailRaw.length >= 3 ? emailRaw : `${safeUserId.toLowerCase()}@esp.local`;
  const createdAt = clampString(userData.createdAt, 64) || nowIso;
  const roomNum = clampString(userData.personalRoomId || userData.roomAddress, 24);
  const safeScreenshot = screenshotForCloud
    ? screenshotForCloud.slice(0, 249000)
    : typeof userData.paymentScreenshot === 'string' && userData.paymentScreenshot.length <= 249000
    ? userData.paymentScreenshot
    : '';

  return {
    userId: safeUserId,
    authUid: clampString(authUid, 128),
    fullName: clampString(userData.fullName, 120) || 'ESP Member',
    phone,
    email,
    fullAddress: clampString(userData.fullAddress, 300),
    paymentAddress: clampString(userData.paymentAddress, 120),
    payoutUpiId: clampString(userData.payoutUpiId || userData.paymentAddress, 120),
    sponsorId: clampString(userData.sponsorId, 64),
    sponsorName: clampString(userData.sponsorName, 120),
    chosenServiceCode: clampString(userData.chosenServiceCode, 24),
    chosenServiceName: clampString(userData.chosenServiceName, 120),
    joiningFee: nonNegativeNumber(userData.joiningFee, 0),
    joiningDate: clampString(userData.joiningDate, 32),
    paymentUtr: clampString(userData.paymentUtr, 64),
    ...(safeScreenshot ? { paymentScreenshot: safeScreenshot } : {}),
    status,
    accountType,
    balance: nonNegativeNumber(userData.balance, 0),
    totalEarnings: nonNegativeNumber(userData.totalEarnings, 0),
    referralEarnings: nonNegativeNumber(userData.referralEarnings, 0),
    totalWithdrawn: nonNegativeNumber(userData.totalWithdrawn, 0),
    coins: nonNegativeNumber(userData.coins, 0),
    charms: nonNegativeNumber(userData.charms, 0),
    gameLevel: nonNegativeNumber(userData.gameLevel, 1),
    gameXp: nonNegativeNumber(userData.gameXp, 0),
    vipTier,
    unlockedFrames,
    frameType: clampString(userData.frameType, 64) || 'standard',
    tasksCompletedCount: nonNegativeNumber(userData.tasksCompletedCount, 0),
    totalGamesPlayed: nonNegativeNumber(userData.totalGamesPlayed, 0),
    totalGamesWon: nonNegativeNumber(userData.totalGamesWon, 0),
    unlockedRooms: Array.isArray(userData.unlockedRooms)
      ? userData.unlockedRooms.filter((r: unknown): r is string => typeof r === 'string' && r.trim().length > 0).slice(0, 30)
      : ['default_dark'],
    roomTheme: clampString(userData.roomTheme, 64) || 'default_dark',
    clanName: clampString(userData.clanName, 100),
    username: safeUsernameForFirestore(userData.username),
    avatar: safeAvatarForFirestore(userData.avatar),
    coverPhoto: safeAvatarForFirestore(userData.coverPhoto),
    bio: clampString(userData.bio, 240),
    gender: clampString(userData.gender, 24),
    location: clampString(userData.location, 100),
    friendsList: Array.isArray(userData.friendsList)
      ? userData.friendsList.filter((f: unknown): f is string => typeof f === 'string' && f.trim().length > 0).slice(0, 500)
      : [],
    gamingId: clampString(userData.gamingId || `GM-${safeUserId}`, 64),
    personalRoomId: roomNum,
    roomAddress: roomNum,
    todayActiveness: nonNegativeNumber(userData.todayActiveness, 0),
    loginStreak: nonNegativeNumber(userData.loginStreak, 0),
    claimedDays: Array.isArray(userData.claimedDays)
      ? userData.claimedDays.map((d: unknown) => Number(d)).filter((n: number) => Number.isFinite(n)).slice(0, 7)
      : [],
    lastDailyCheckInDate: clampString(userData.lastDailyCheckInDate, 32),
    lastDailySpin: clampString(userData.lastDailySpin, 64),
    ...(userData.lastWeeklyPopupDate ? { lastWeeklyPopupDate: clampString(userData.lastWeeklyPopupDate, 32) } : {}),
    ...(typeof userData.profileSetupCompleted === 'boolean' ? { profileSetupCompleted: userData.profileSetupCompleted } : {}),
    workspaceState: sanitizeWorkspaceState(userData.workspaceState),
    registeredFromHost: clampString(userData.registeredFromHost, 128),
    swiAppLink: clampString(userData.swiAppLink, 500),
    swiAppNote: clampString(userData.swiAppNote, 500),
    isVipRoom: Boolean(userData.isVipRoom),
    vipRoomLabel: clampString(userData.vipRoomLabel, 64),
    vipTitle: clampString(userData.vipTitle, 64),
    promoEarnings: nonNegativeNumber(userData.promoEarnings, 0),
    verifiedAt: clampString(userData.verifiedAt, 64),
    rejectionReason: clampString(userData.rejectionReason, 500),
    rejectedAt: clampString(userData.rejectedAt, 64),
    ...(lockKeys?.phoneLockKey ? { phoneLockKey: lockKeys.phoneLockKey } : {}),
    ...(lockKeys?.emailLockKey ? { emailLockKey: lockKeys.emailLockKey } : {}),
    role,
    createdAt: createdAt.length >= 4 ? createdAt : nowIso,
    updatedAt: nowIso,
  };
}

function buildCloudRegistrationDoc(
  userData: any,
  hostOverride?: string,
  screenshotForCloud = '',
  lockKeys?: { phoneLockKey?: string; emailLockKey?: string; usernameLockKey?: string }
) {
  const safeUserId = sanitizeFirestoreId(userData.userId || userData.id);
  const nowIso = new Date().toISOString();
  const status =
    userData.status === 'active' || userData.status === 'rejected' ? userData.status : 'pending';
  const accountType = userData.accountType === 'gamer' ? 'gamer' : 'business';
  const vipTier =
    userData.vipTier === 'silver' || userData.vipTier === 'gold' || userData.vipTier === 'diamond'
      ? userData.vipTier
      : 'none';
  const phoneRaw = clampString(userData.phone, 24);
  const phone = phoneRaw.length >= 6 ? phoneRaw : '0000000000';
  const emailRaw = clampString(userData.email, 150);
  const email = emailRaw.includes('@') && emailRaw.length >= 3 ? emailRaw : `${safeUserId.toLowerCase()}@esp.local`;
  const createdAt = clampString(userData.createdAt, 64) || nowIso;
  const roomNum = clampString(userData.personalRoomId || userData.roomAddress, 24);
  const detectedHost =
    clampString(hostOverride || userData.registeredFromHost, 128) ||
    (typeof window !== 'undefined' ? clampString(window.location.hostname, 128) : 'web');
  const safeScreenshot = screenshotForCloud
    ? screenshotForCloud.slice(0, 249000)
    : typeof userData.paymentScreenshot === 'string' && userData.paymentScreenshot.length <= 249000
    ? userData.paymentScreenshot
    : '';

  return {
    id: clampString(userData.id, 128) || safeUserId,
    userId: safeUserId,
    gamingId: clampString(userData.gamingId || `GM-${safeUserId}`, 64),
    username: safeUsernameForFirestore(userData.username),
    fullName: clampString(userData.fullName, 120) || 'ESP Member',
    phone,
    email,
    fullAddress: clampString(userData.fullAddress, 300),
    paymentAddress: clampString(userData.paymentAddress, 120),
    payoutUpiId: clampString(userData.payoutUpiId || userData.paymentAddress, 120),
    sponsorId: clampString(userData.sponsorId, 64),
    sponsorName: clampString(userData.sponsorName, 120),
    chosenServiceCode: clampString(userData.chosenServiceCode, 24),
    chosenServiceName: clampString(userData.chosenServiceName, 120),
    joiningFee: nonNegativeNumber(userData.joiningFee, 0),
    joiningDate: clampString(userData.joiningDate, 32),
    paymentUtr: clampString(userData.paymentUtr, 64),
    ...(safeScreenshot ? { paymentScreenshot: safeScreenshot } : {}),
    status,
    accountType,
    balance: nonNegativeNumber(userData.balance, 0),
    coins: nonNegativeNumber(userData.coins, 0),
    charms: nonNegativeNumber(userData.charms, 0),
    gameLevel: nonNegativeNumber(userData.gameLevel, 1),
    gameXp: nonNegativeNumber(userData.gameXp, 0),
    vipTier,
    frameType: clampString(userData.frameType, 64) || 'standard',
    personalRoomId: roomNum,
    roomAddress: roomNum,
    ...(typeof userData.profileSetupCompleted === 'boolean' ? { profileSetupCompleted: userData.profileSetupCompleted } : {}),
    ...(userData.lastWeeklyPopupDate ? { lastWeeklyPopupDate: clampString(userData.lastWeeklyPopupDate, 32) } : {}),
    registeredFromHost: detectedHost,
    swiAppLink: clampString(userData.swiAppLink, 500),
    swiAppNote: clampString(userData.swiAppNote, 500),
    isVipRoom: Boolean(userData.isVipRoom),
    vipRoomLabel: clampString(userData.vipRoomLabel, 64),
    vipTitle: clampString(userData.vipTitle, 64),
    promoEarnings: nonNegativeNumber(userData.promoEarnings, 0),
    verifiedAt: clampString(userData.verifiedAt, 64),
    rejectionReason: clampString(userData.rejectionReason, 500),
    rejectedAt: clampString(userData.rejectedAt, 64),
    ...(lockKeys?.phoneLockKey ? { phoneLockKey: lockKeys.phoneLockKey } : {}),
    ...(lockKeys?.emailLockKey ? { emailLockKey: lockKeys.emailLockKey } : {}),
    ...(lockKeys?.usernameLockKey ? { usernameLockKey: lockKeys.usernameLockKey } : {}),
    role: 'member' as const,
    createdAt: createdAt.length >= 4 ? createdAt : nowIso,
    updatedAt: nowIso,
  };
}

// ======================== GLOBAL IDENTITY LOCKS (ZERO DUPLICATE ACROSS ORIGINS) ========================

async function makeLockKey(
  lockType: 'phone' | 'email' | 'username' | 'userId' | 'gamingId' | 'roomAddress',
  rawValue: string
): Promise<string> {
  const prefixMap: Record<string, string> = {
    phone: 'ph',
    email: 'em',
    username: 'un',
    userId: 'uid',
    gamingId: 'gid',
    roomAddress: 'rm',
  };
  const norm =
    lockType === 'phone'
      ? normalizePhone10(rawValue)
      : rawValue.trim().toLowerCase().replace(/^@+/, '');
  const hash = await sha256Hex(`esp_lock_v1|${lockType}|${norm}`);
  return `${prefixMap[lockType]}_${hash.slice(0, 48)}`;
}

async function computeIdentityLockKeys(userData: any): Promise<{
  safeUserId: string;
  phoneLockKey: string;
  emailLockKey: string;
  usernameLockKey: string;
  userIdLockKey: string;
  gamingIdLockKey: string;
  roomLockKey: string;
}> {
  const safeUserId = sanitizeFirestoreId(userData?.userId || userData?.id || 'esp_member');
  const p10 = normalizePhone10(userData?.phone || '') || clampString(userData?.phone, 24) || '0000000000';
  const emRaw = clampString(String(userData?.email || '').toLowerCase(), 150);
  const emailVal = emRaw.includes('@') && emRaw.length >= 3 ? emRaw : `${safeUserId.toLowerCase()}@esp.local`;
  const cleanUname = String(userData?.username || '').trim().toLowerCase().replace(/^@+/, '');
  const validUname = cleanUname && /^[a-z0-9]{3,24}$/.test(cleanUname) ? cleanUname : '';
  const gamingIdVal = String(userData?.gamingId || '').trim().toLowerCase();
  const roomVal = String(userData?.personalRoomId || userData?.roomAddress || '').trim();

  const [phoneLockKey, emailLockKey, usernameLockKey, userIdLockKey, gamingIdLockKey, roomLockKey] =
    await Promise.all([
      makeLockKey('phone', p10),
      makeLockKey('email', emailVal),
      validUname ? makeLockKey('username', validUname) : Promise.resolve(''),
      makeLockKey('userId', safeUserId.toLowerCase()),
      gamingIdVal ? makeLockKey('gamingId', gamingIdVal) : Promise.resolve(''),
      roomVal ? makeLockKey('roomAddress', roomVal) : Promise.resolve(''),
    ]);

  return {
    safeUserId,
    phoneLockKey,
    emailLockKey,
    usernameLockKey,
    userIdLockKey,
    gamingIdLockKey,
    roomLockKey,
  };
}

export async function checkIdentityLocksInCloud(params: {
  phone?: string;
  email?: string;
  username?: string;
  userId?: string;
  gamingId?: string;
  roomAddress?: string;
  excludeUserId?: string;
}): Promise<{ ok: boolean; conflictField?: string; existingUserId?: string; message?: string }> {
  const checks: Array<{
    type: 'phone' | 'email' | 'username' | 'userId' | 'gamingId' | 'roomAddress';
    val: string;
    label: string;
  }> = [];

  const phone10 = normalizePhone10(params.phone || '');
  if (phone10.length >= 10) checks.push({ type: 'phone', val: phone10, label: 'मोबाइल नंबर' });

  const emailClean = String(params.email || '').trim().toLowerCase();
  if (emailClean.includes('@') && emailClean.includes('.')) {
    checks.push({ type: 'email', val: emailClean, label: 'ईमेल आईडी' });
  }

  const unameClean = String(params.username || '').trim().toLowerCase().replace(/^@+/, '');
  if (unameClean && /^[a-z0-9]{3,24}$/.test(unameClean)) {
    checks.push({ type: 'username', val: unameClean, label: 'यूनिक @username' });
  }

  if (params.userId && params.userId.trim()) {
    checks.push({ type: 'userId', val: params.userId.trim().toLowerCase(), label: 'User ID' });
  }
  if (params.gamingId && params.gamingId.trim()) {
    checks.push({ type: 'gamingId', val: params.gamingId.trim().toLowerCase(), label: 'Gaming ID' });
  }
  if (params.roomAddress && params.roomAddress.trim()) {
    checks.push({ type: 'roomAddress', val: params.roomAddress.trim(), label: 'Room ID' });
  }

  for (const c of checks) {
    try {
      const key = await makeLockKey(c.type, c.val);
      const snap = await getDoc(doc(db, 'identity_locks', key));
      if (snap.exists()) {
        const ownerId = String(snap.data()?.userId || '');
        if (!params.excludeUserId || ownerId.toLowerCase() !== params.excludeUserId.toLowerCase()) {
          return {
            ok: false,
            conflictField: c.type,
            existingUserId: ownerId,
            message: `यह ${c.label} पहले से दूसरे खाते (${ownerId}) में पंजीकृत है! कृपया नया ${c.label} दर्ज करें या लॉगिन / "Forget ID?" का उपयोग करें।`,
          };
        }
      }
    } catch {
      // network offline: fall back cleanly to local/server uniqueness check
    }
  }

  return { ok: true };
}

export async function registerIdentityLocksInCloud(userData: any): Promise<void> {
  if (!userData || !userData.userId) return;
  const safeUserId = sanitizeFirestoreId(userData.userId);
  const nowIso = clampString(userData.createdAt, 64) || new Date().toISOString();
  const baseMeta = {
    userId: safeUserId,
    gamingId: clampString(userData.gamingId || '', 64),
    accountType: (userData.accountType === 'gamer' ? 'gamer' : 'business') as 'gamer' | 'business',
    chosenServiceCode: clampString(userData.chosenServiceCode || '', 24),
    createdAt: nowIso,
  };

  const pairs: Array<['phone' | 'email' | 'username' | 'userId' | 'gamingId' | 'roomAddress', string]> = [];
  const p10 = normalizePhone10(userData.phone || '');
  if (p10.length >= 10) pairs.push(['phone', p10]);
  const em = String(userData.email || '').trim().toLowerCase();
  if (em.includes('@') && em.includes('.')) pairs.push(['email', em]);
  const un = String(userData.username || '').trim().toLowerCase().replace(/^@+/, '');
  if (un && /^[a-z0-9]{3,24}$/.test(un)) pairs.push(['username', un]);
  pairs.push(['userId', safeUserId.toLowerCase()]);
  if (userData.gamingId) pairs.push(['gamingId', String(userData.gamingId).trim().toLowerCase()]);
  const roomNum = String(userData.personalRoomId || userData.roomAddress || '').trim();
  if (roomNum) pairs.push(['roomAddress', roomNum]);

  await Promise.all(
    pairs.map(async ([lockType, val]) => {
      try {
        const lockKey = await makeLockKey(lockType, val);
        const ref = doc(db, 'identity_locks', lockKey);
        const existing = await getDoc(ref);
        if (!existing.exists()) {
          await setDoc(ref, {
            lockKey,
            lockType,
            ...baseMeta,
          });
        }
      } catch {
        // non-fatal
      }
    })
  );
}

export async function lookupUserIdByLockInCloud(phoneOrEmailOrHandle: string): Promise<{
  userId: string;
  gamingId: string;
  accountType: string;
  chosenServiceCode: string;
} | null> {
  const clean = String(phoneOrEmailOrHandle || '').trim();
  if (!clean) return null;
  const candidates: Array<['phone' | 'email' | 'username', string]> = [];
  const digits = normalizePhone10(clean);
  if (digits.length >= 10) candidates.push(['phone', digits]);
  if (clean.includes('@') && clean.includes('.')) candidates.push(['email', clean.toLowerCase()]);
  const uname = clean.replace(/^@+/, '').toLowerCase();
  if (/^[a-z0-9]{3,24}$/.test(uname)) candidates.push(['username', uname]);

  for (const [lockType, val] of candidates) {
    try {
      const lockKey = await makeLockKey(lockType, val);
      const snap = await getDoc(doc(db, 'identity_locks', lockKey));
      if (snap.exists()) {
        const d = snap.data();
        return {
          userId: String(d.userId || ''),
          gamingId: String(d.gamingId || ''),
          accountType: String(d.accountType || 'business'),
          chosenServiceCode: String(d.chosenServiceCode || 'EMO'),
        };
      }
    } catch {
      // continue trying other lock types
    }
  }
  return null;
}

function extractCloudInitials(fullName: string): string {
  const cleaned = String(fullName || '').replace(/[^a-zA-Z]/g, '').toUpperCase();
  if (cleaned.length >= 2) return cleaned.slice(0, 2);
  if (cleaned.length === 1) return `${cleaned}X`;
  return 'ES';
}

export async function reserveUniqueRegistrationIdsInCloud(params: {
  fullName: string;
  serviceCode?: string;
  accountType: 'business' | 'gamer';
}): Promise<{ userId?: string; gamingId?: string; roomAddress?: string }> {
  try {
    const initials = extractCloudInitials(params.fullName);
    const isGamer = params.accountType === 'gamer';
    const cleanService =
      String(params.serviceCode || 'EMO').replace(/[^a-zA-Z0-9]/g, '').toUpperCase() || 'EMO';
    const idPrefix = isGamer ? `ESPGT${initials}` : `${cleanService}${initials}ESP`;

    let chosenUserId: string | undefined;
    for (let seq = 1; seq <= 45; seq++) {
      const candidate = `${idPrefix}${String(seq).padStart(2, '0')}`;
      const lockKey = await makeLockKey('userId', candidate.toLowerCase());
      const snap = await getDoc(doc(db, 'identity_locks', lockKey));
      if (!snap.exists()) {
        chosenUserId = candidate;
        break;
      }
    }
    if (!chosenUserId) {
      chosenUserId = `${idPrefix}${String(Math.floor(100 + Math.random() * 899))}`;
    }

    let chosenGamingId: string | undefined = isGamer ? chosenUserId : undefined;
    if (!isGamer) {
      const gamerPrefix = `ESPGT${initials}`;
      for (let seq = 1; seq <= 45; seq++) {
        const candidate = `${gamerPrefix}${String(seq).padStart(2, '0')}`;
        if (candidate.toLowerCase() === chosenUserId.toLowerCase()) continue;
        const lockKey = await makeLockKey('gamingId', candidate.toLowerCase());
        const snap = await getDoc(doc(db, 'identity_locks', lockKey));
        if (!snap.exists()) {
          chosenGamingId = candidate;
          break;
        }
      }
      if (!chosenGamingId) {
        chosenGamingId = `${chosenUserId}G`;
      }
    }

    let chosenRoomAddress: string | undefined;
    for (let roomNum = 10001; roomNum <= 10050; roomNum++) {
      const candidate = String(roomNum);
      const lockKey = await makeLockKey('roomAddress', candidate);
      const snap = await getDoc(doc(db, 'identity_locks', lockKey));
      if (!snap.exists()) {
        chosenRoomAddress = candidate;
        break;
      }
    }
    if (!chosenRoomAddress) {
      chosenRoomAddress = String(Math.floor(11000 + Math.random() * 88000));
    }

    return {
      userId: chosenUserId,
      gamingId: chosenGamingId,
      roomAddress: chosenRoomAddress,
    };
  } catch {
    return {};
  }
}

// ======================== CREDENTIAL-KEYED CROSS-DEVICE VAULT ========================

async function makeVaultKey(identifier: string, password: string): Promise<string> {
  const normId = String(identifier || '').trim().toLowerCase();
  const pass = String(password || '').trim();
  const h = await sha256Hex(`esp_vault_v2|${normId}|${pass}`);
  return `v_${h}`;
}

export async function pushDeviceSyncVault(userData: any, passwordOverride?: string): Promise<boolean> {
  if (!userData || !userData.userId) return false;
  const pass = String(passwordOverride || userData.password || '').trim();
  if (!pass) return false;

  const safeUserId = sanitizeFirestoreId(userData.userId);
  const nowIso = new Date().toISOString();
  const primaryVaultKey = await makeVaultKey(safeUserId, pass);
  const vaultRef = doc(db, 'device_sync_vault', primaryVaultKey);
  const existingVaultSnap = await getDoc(vaultRef).catch(() => null);
  const existingVaultData =
    existingVaultSnap && existingVaultSnap.exists() ? existingVaultSnap.data() : null;
  const adminCaller = isVerifiedOwnerAdmin();

  const roomNum = clampString(userData.personalRoomId || userData.roomAddress, 24);
  const phone10 = normalizePhone10(userData.phone || '') || clampString(userData.phone, 24);
  const emailClean = clampString(String(userData.email || '').toLowerCase(), 150);
  const cleanUsername = safeUsernameForFirestore(userData.username);

  const incomingStatus: 'pending' | 'active' | 'rejected' =
    userData.status === 'active' || userData.status === 'rejected' ? userData.status : 'pending';
  const safeStatus =
    !adminCaller && existingVaultData && existingVaultData.status && existingVaultData.status !== 'active'
      ? existingVaultData.status
      : incomingStatus;

  const safeGamingId =
    !adminCaller && existingVaultData?.gamingId
      ? String(existingVaultData.gamingId)
      : clampString(userData.gamingId || `GM-${safeUserId}`, 64);
  const safePersonalRoomId =
    !adminCaller && existingVaultData?.personalRoomId
      ? String(existingVaultData.personalRoomId)
      : roomNum;
  const safeRoomAddress =
    !adminCaller && existingVaultData?.roomAddress
      ? String(existingVaultData.roomAddress)
      : roomNum;
  const safeSponsorId =
    !adminCaller && existingVaultData?.sponsorId
      ? String(existingVaultData.sponsorId)
      : clampString(userData.sponsorId, 64);
  const safeRole: 'admin' | 'member' =
    !adminCaller && existingVaultData?.role
      ? (existingVaultData.role === 'admin' ? 'admin' : 'member')
      : userData.role === 'admin'
      ? 'admin'
      : 'member';

  const safeReceivedGifts: Record<string, any> = {};
  if (userData.receivedGifts && typeof userData.receivedGifts === 'object') {
    for (const [k, v] of Object.entries(userData.receivedGifts).slice(0, 80)) {
      if (!v || typeof v !== 'object') continue;
      const g = v as any;
      safeReceivedGifts[clampString(k, 48)] = {
        id: clampString(g.id || k, 48),
        name: clampString(g.name || 'Gift', 80),
        icon: clampString(g.icon || '🎁', 16),
        count: nonNegativeNumber(g.count, 1),
        coinCost: nonNegativeNumber(g.coinCost, 0),
        charmValue: nonNegativeNumber(g.charmValue, 0),
        coinsReturned: nonNegativeNumber(g.coinsReturned, 0),
        ...(g.lastSenderName ? { lastSenderName: clampString(g.lastSenderName, 80) } : {}),
        ...(g.lastReceivedAt ? { lastReceivedAt: clampString(g.lastReceivedAt, 64) } : {}),
      };
    }
  }

  const canonicalPayload = {
    vaultKey: primaryVaultKey,
    isPointer: false,
    pointerTargetKey: '',
    userId: safeUserId,
    gamingId: safeGamingId,
    personalRoomId: safePersonalRoomId,
    roomAddress: safeRoomAddress,
    sponsorId: safeSponsorId,
    sponsorName: clampString(userData.sponsorName, 120),
    username: cleanUsername,
    fullName: clampString(userData.fullName, 120) || 'ESP Member',
    phone: phone10 || '0000000000',
    email: emailClean || `${safeUserId.toLowerCase()}@esp.local`,
    fullAddress: clampString(userData.fullAddress, 300),
    paymentAddress: clampString(userData.paymentAddress, 120),
    payoutUpiId: clampString(userData.payoutUpiId || userData.paymentAddress, 120),
    chosenServiceCode: clampString(userData.chosenServiceCode, 24),
    chosenServiceName: clampString(userData.chosenServiceName, 120),
    joiningFee: nonNegativeNumber(userData.joiningFee, 0),
    joiningDate: clampString(userData.joiningDate, 32),
    paymentUtr: clampString(userData.paymentUtr, 64),
    status: safeStatus,
    accountType: userData.accountType === 'gamer' ? 'gamer' : 'business',
    role: safeRole,
    balance: nonNegativeNumber(userData.balance, 0),
    totalEarnings: nonNegativeNumber(userData.totalEarnings, 0),
    referralEarnings: nonNegativeNumber(userData.referralEarnings, 0),
    totalWithdrawn: nonNegativeNumber(userData.totalWithdrawn, 0),
    coins: nonNegativeNumber(userData.coins, 0),
    charms: nonNegativeNumber(userData.charms, 0),
    gameLevel: nonNegativeNumber(userData.gameLevel, 1),
    gameXp: nonNegativeNumber(userData.gameXp, 0),
    vipTier:
      userData.vipTier === 'silver' || userData.vipTier === 'gold' || userData.vipTier === 'diamond'
        ? userData.vipTier
        : 'none',
    frameType: clampString(userData.frameType, 64) || 'standard',
    unlockedFrames:
      Array.isArray(userData.unlockedFrames) && userData.unlockedFrames.length > 0
        ? userData.unlockedFrames.filter((f: unknown): f is string => typeof f === 'string' && f.length > 0).slice(0, 20)
        : ['standard'],
    tasksCompletedCount: nonNegativeNumber(userData.tasksCompletedCount, 0),
    totalGamesPlayed: nonNegativeNumber(userData.totalGamesPlayed, 0),
    totalGamesWon: nonNegativeNumber(userData.totalGamesWon, 0),
    totalGamesLost: nonNegativeNumber(userData.totalGamesLost, 0),
    totalCoinsWon: nonNegativeNumber(userData.totalCoinsWon, 0),
    totalCoinsSpent: nonNegativeNumber(userData.totalCoinsSpent, 0),
    joinedRoomsCount: Array.isArray(userData.joinedRooms)
      ? userData.joinedRooms.length
      : nonNegativeNumber(userData.joinedRoomsCount, 0),
    unlockedRooms: Array.isArray(userData.unlockedRooms)
      ? userData.unlockedRooms.filter((r: unknown): r is string => typeof r === 'string' && r.trim().length > 0).slice(0, 30)
      : ['default_dark'],
    roomTheme: clampString(userData.roomTheme, 64) || 'default_dark',
    clanName: clampString(userData.clanName, 100),
    clanRole: clampString(userData.clanRole, 64) || 'Member',
    houseName: clampString(userData.houseName, 120),
    birthday: clampString(userData.birthday, 32),
    priceTag: clampString(userData.priceTag, 64),
    showEspShowOnHome: Boolean(userData.showEspShowOnHome),
    receivedGifts: safeReceivedGifts,
    activeRelationships: Array.isArray(userData.activeRelationships)
      ? userData.activeRelationships.filter((r: unknown): r is Record<string, any> => Boolean(r && typeof r === 'object')).slice(0, 40)
      : [],
    familyId: clampString(userData.familyId, 64),
    familyRole: clampString(userData.familyRole, 64) || 'Member',
    unlockedRoomTiers: Array.isArray(userData.unlockedRoomTiers) && userData.unlockedRoomTiers.length > 0
      ? userData.unlockedRoomTiers.filter((t: unknown): t is string => typeof t === 'string' && t.length > 0).slice(0, 20)
      : ['normal'],
    claimedEventIds: Array.isArray(userData.claimedEventIds)
      ? userData.claimedEventIds.filter((e: unknown): e is string => typeof e === 'string' && e.length > 0).slice(0, 50)
      : [],
    friendsCount: Array.isArray(userData.friendsList)
      ? userData.friendsList.length
      : nonNegativeNumber(userData.friendsCount, 0),
    visitorCount: nonNegativeNumber(userData.visitorCount, 0),
    totalDaysPlayed: nonNegativeNumber(userData.totalDaysPlayed, 0),
    avatar: safeAvatarForFirestore(userData.avatar),
    coverPhoto: safeAvatarForFirestore(userData.coverPhoto),
    bio: clampString(userData.bio, 240),
    gender: clampString(userData.gender, 24),
    location: clampString(userData.location, 100),
    friendsList: Array.isArray(userData.friendsList)
      ? userData.friendsList.filter((f: unknown): f is string => typeof f === 'string' && f.trim().length > 0).slice(0, 500)
      : [],
    todayActiveness: nonNegativeNumber(userData.todayActiveness, 0),
    loginStreak: nonNegativeNumber(userData.loginStreak, 0),
    claimedDays: Array.isArray(userData.claimedDays)
      ? userData.claimedDays.map((d: unknown) => Number(d)).filter((n: number) => Number.isFinite(n)).slice(0, 7)
      : [],
    lastDailyCheckInDate: clampString(userData.lastDailyCheckInDate, 32),
    lastDailySpin: clampString(userData.lastDailySpin, 64),
    ...(userData.lastWeeklyPopupDate ? { lastWeeklyPopupDate: clampString(userData.lastWeeklyPopupDate, 32) } : {}),
    ...(typeof userData.profileSetupCompleted === 'boolean' ? { profileSetupCompleted: userData.profileSetupCompleted } : {}),
    workspaceState: sanitizeWorkspaceState(userData.workspaceState),
    registeredFromHost: clampString(userData.registeredFromHost, 128),
    swiAppLink: clampString(userData.swiAppLink, 500),
    swiAppNote: clampString(userData.swiAppNote, 500),
    isVipRoom: Boolean(userData.isVipRoom),
    vipRoomLabel: clampString(userData.vipRoomLabel, 64),
    vipTitle: clampString(userData.vipTitle, 64),
    promoEarnings: nonNegativeNumber(userData.promoEarnings, 0),
    verifiedAt: clampString(userData.verifiedAt, 64),
    rejectionReason: clampString(userData.rejectionReason, 500),
    rejectedAt: clampString(userData.rejectedAt, 64),
    isFrozen: Boolean(userData.isFrozen),
    frozenReason: clampString(userData.frozenReason, 500),
    frozenAt: clampString(userData.frozenAt, 64),
    createdAt: clampString(userData.createdAt, 64) || nowIso,
    updatedAt: nowIso,
  };

  try {
    await setDoc(vaultRef, canonicalPayload);
    // Write alias pointers for phone, email, username, gamingId
    const aliases: string[] = [];
    if (phone10.length >= 10) aliases.push(phone10);
    if (emailClean.includes('@')) aliases.push(emailClean);
    if (cleanUsername && /^[a-z0-9]{3,24}$/.test(cleanUsername)) aliases.push(cleanUsername);
    if (safeGamingId && safeGamingId.toLowerCase() !== safeUserId.toLowerCase()) {
      aliases.push(safeGamingId.trim().toLowerCase());
    }

    await Promise.all(
      aliases.map(async (alias) => {
        try {
          const aliasKey = await makeVaultKey(alias, pass);
          if (aliasKey === primaryVaultKey) return;
          await setDoc(doc(db, 'device_sync_vault', aliasKey), {
            vaultKey: aliasKey,
            isPointer: true,
            pointerTargetKey: primaryVaultKey,
            userId: safeUserId,
            updatedAt: nowIso,
          });
        } catch {
          // ignore alias failure
        }
      })
    );
    return true;
  } catch {
    return false;
  }
}

export async function pullUserFromDeviceVault(identifier: string, password: string): Promise<any | null> {
  const raw = String(identifier || '').trim();
  const pass = String(password || '').trim();
  if (!raw || !pass) return null;

  const candidateIds = new Set<string>([raw.toLowerCase()]);
  const digits = normalizePhone10(raw);
  if (digits.length >= 10) candidateIds.add(digits);
  if (raw.startsWith('@')) candidateIds.add(raw.slice(1).toLowerCase());

  for (const idCandidate of candidateIds) {
    try {
      const vaultKey = await makeVaultKey(idCandidate, pass);
      const snap = await getDoc(doc(db, 'device_sync_vault', vaultKey));
      if (!snap.exists()) continue;
      let data = snap.data();
      if (data.isPointer && data.pointerTargetKey) {
        const targetSnap = await getDoc(doc(db, 'device_sync_vault', String(data.pointerTargetKey)));
        if (targetSnap.exists()) {
          data = targetSnap.data();
        } else {
          continue;
        }
      }
      if (data && data.userId) {
        return data;
      }
    } catch {
      // ignore read failure and try next candidate
    }
  }
  return null;
}

// ======================== CROSS-DEVICE HISTORY VAULT & CLOUD ACTIVITY LEDGER ========================

function sanitizeCompactCoinTx(tx: any, fallbackUserId: string) {
  if (!tx || !tx.id) return null;
  const uid = sanitizeFirestoreId(tx.userId || fallbackUserId);
  return {
    id: sanitizeFirestoreId(tx.id),
    userId: uid,
    userName: clampString(tx.userName, 120),
    type: tx.type === 'debit' ? 'debit' : 'credit',
    category: clampString(tx.category, 64) || 'admin_adjustment',
    categoryLabel: clampString(tx.categoryLabel, 120) || 'Coin Update',
    amount: nonNegativeNumber(tx.amount, 0),
    balanceBefore: nonNegativeNumber(tx.balanceBefore, 0),
    balanceAfter: nonNegativeNumber(tx.balanceAfter, 0),
    description: clampString(tx.description, 400),
    timestamp: clampString(tx.timestamp, 64) || new Date().toISOString(),
  };
}

function sanitizeCompactGiftRecord(gift: any) {
  if (!gift || !gift.id) return null;
  const senderId = sanitizeFirestoreId(gift.senderId || 'unknown');
  return {
    id: sanitizeFirestoreId(gift.id),
    giftId: clampString(gift.giftId, 64),
    giftName: clampString(gift.giftName, 120) || 'Gift',
    giftIcon: clampString(gift.giftIcon, 32) || '🎁',
    quantity: Math.max(1, nonNegativeNumber(gift.quantity, 1)),
    coinCost: nonNegativeNumber(gift.coinCost, 0),
    charmValue: nonNegativeNumber(gift.charmValue, 0),
    recipientCoinsReturn: nonNegativeNumber(gift.recipientCoinsReturn, 0),
    senderId,
    senderName: clampString(gift.senderName, 120),
    recipientId: clampString(gift.recipientId, 64),
    recipientName: clampString(gift.recipientName, 120) || 'Player',
    context:
      gift.context === 'family_chat' || gift.context === 'profile' ? gift.context : 'voice_room',
    roomId: clampString(gift.roomId, 64),
    familyId: clampString(gift.familyId, 64),
    createdAt: clampString(gift.createdAt, 64) || new Date().toISOString(),
  };
}

function sanitizeCompactGamePlay(play: any, fallbackUserId: string) {
  if (!play || !play.id) return null;
  const uid = sanitizeFirestoreId(play.userId || fallbackUserId);
  const result =
    play.result === 'win' || play.result === 'loss' || play.result === 'draw' || play.result === 'reward'
      ? play.result
      : Number(play.wonCoins || 0) >= Number(play.betCoins || 0)
      ? 'win'
      : 'loss';
  const betCoins = nonNegativeNumber(play.betCoins, 0);
  const wonCoins = nonNegativeNumber(play.wonCoins, 0);
  return {
    id: sanitizeFirestoreId(play.id),
    userId: uid,
    userName: clampString(play.userName, 120),
    gameId: clampString(play.gameId, 64),
    gameName: clampString(play.gameName, 100) || 'ESP Game',
    betCoins,
    wonCoins,
    netChange: Number.isFinite(Number(play.netChange)) ? Number(play.netChange) : wonCoins - betCoins,
    result,
    durationSeconds: nonNegativeNumber(play.durationSeconds, 0),
    details: clampString(play.details, 300),
    playedAt: clampString(play.playedAt, 64) || new Date().toISOString(),
  };
}

function sanitizeCompactJoinedRoom(room: any, fallbackUserId: string) {
  if (!room || (!room.roomId && !room.roomAddress)) return null;
  const uid = sanitizeFirestoreId(room.userId || fallbackUserId);
  const roomId = clampString(room.roomId || room.roomAddress, 64) || '10001';
  const roomAddress = clampString(room.roomAddress || roomId, 24) || '10001';
  const nowIso = new Date().toISOString();
  return {
    id: sanitizeFirestoreId(room.id || `${uid}__${roomId}`),
    userId: uid,
    roomId,
    roomAddress,
    title: clampString(room.title, 160) || `Room #${roomAddress}`,
    topic: clampString(room.topic, 160),
    category: clampString(room.category, 32),
    hostUserId: clampString(room.hostUserId, 64),
    hostName: clampString(room.hostName, 120),
    isVipRoom: Boolean(room.isVipRoom),
    joinedAt: clampString(room.joinedAt, 64) || nowIso,
    lastVisitedAt: clampString(room.lastVisitedAt, 64) || nowIso,
    visitCount: Math.max(1, nonNegativeNumber(room.visitCount, 1)),
  };
}

function mergeCompactById<T extends { id?: string }>(
  primaryList: T[],
  secondaryList: T[],
  sortDateField: string,
  maxItems: number
): T[] {
  const map = new Map<string, T>();
  for (const item of [...primaryList, ...secondaryList]) {
    if (!item) continue;
    const key = String(item.id || '').trim().toLowerCase();
    if (!key) continue;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, item);
    } else {
      const eVisits = Number((existing as any).visitCount || 0);
      const nVisits = Number((item as any).visitCount || 0);
      const eTime = Date.parse(String((existing as any)[sortDateField] || '')) || 0;
      const nTime = Date.parse(String((item as any)[sortDateField] || '')) || 0;
      if (nVisits > eVisits || nTime >= eTime) {
        map.set(key, {
          ...existing,
          ...item,
          ...(Math.max(eVisits, nVisits) > 0 ? { visitCount: Math.max(eVisits, nVisits) } : {}),
        });
      }
    }
  }
  return Array.from(map.values())
    .sort((a: any, b: any) => {
      const ta = Date.parse(String(a[sortDateField] || '')) || 0;
      const tb = Date.parse(String(b[sortDateField] || '')) || 0;
      return tb - ta;
    })
    .slice(0, maxItems);
}

export async function pushHistoryVault(
  userData: any,
  histories: {
    coinTransactions?: any[];
    giftHistory?: any[];
    gamePlayHistory?: any[];
    joinedRooms?: any[];
  },
  passwordOverride?: string
): Promise<boolean> {
  if (!userData || !userData.userId) return false;
  const pass = String(passwordOverride || userData.password || '').trim();
  if (!pass) return false;

  const safeUserId = sanitizeFirestoreId(userData.userId);
  const primaryVaultKey = await makeVaultKey(safeUserId, pass);
  const ref = doc(db, 'device_history_vault', primaryVaultKey);

  try {
    const existingSnap = await getDoc(ref).catch(() => null);
    const existing = existingSnap && existingSnap.exists() ? existingSnap.data() : {};

    const nextCoins = (histories.coinTransactions || [])
      .map((t) => sanitizeCompactCoinTx(t, safeUserId))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    const prevCoins = (Array.isArray(existing.coinTransactions) ? existing.coinTransactions : [])
      .map((t: any) => sanitizeCompactCoinTx(t, safeUserId))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const nextGifts = (histories.giftHistory || [])
      .map((g) => sanitizeCompactGiftRecord(g))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    const prevGifts = (Array.isArray(existing.giftHistory) ? existing.giftHistory : [])
      .map((g: any) => sanitizeCompactGiftRecord(g))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const nextPlays = (histories.gamePlayHistory || [])
      .map((p) => sanitizeCompactGamePlay(p, safeUserId))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    const prevPlays = (Array.isArray(existing.gamePlayHistory) ? existing.gamePlayHistory : [])
      .map((p: any) => sanitizeCompactGamePlay(p, safeUserId))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const roomSource = histories.joinedRooms ?? userData.joinedRooms ?? [];
    const nextRooms = (Array.isArray(roomSource) ? roomSource : [])
      .map((r) => sanitizeCompactJoinedRoom(r, safeUserId))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));
    const prevRooms = (Array.isArray(existing.joinedRooms) ? existing.joinedRooms : [])
      .map((r: any) => sanitizeCompactJoinedRoom(r, safeUserId))
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    await setDoc(ref, {
      vaultKey: primaryVaultKey,
      userId: safeUserId,
      coinTransactions: mergeCompactById(nextCoins, prevCoins, 'timestamp', 120),
      giftHistory: mergeCompactById(nextGifts, prevGifts, 'createdAt', 120),
      gamePlayHistory: mergeCompactById(nextPlays, prevPlays, 'playedAt', 120),
      joinedRooms: mergeCompactById(nextRooms, prevRooms, 'lastVisitedAt', 40),
      updatedAt: new Date().toISOString(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function pullHistoryVault(
  identifier: string,
  password: string
): Promise<{
  coinTransactions: any[];
  giftHistory: any[];
  gamePlayHistory: any[];
  joinedRooms: any[];
} | null> {
  const raw = String(identifier || '').trim();
  const pass = String(password || '').trim();
  if (!raw || !pass) return null;

  const candidateIds = new Set<string>([raw.toLowerCase()]);
  const digits = normalizePhone10(raw);
  if (digits.length >= 10) candidateIds.add(digits);
  if (raw.startsWith('@')) candidateIds.add(raw.slice(1).toLowerCase());

  for (const idCandidate of candidateIds) {
    try {
      const vaultKey = await makeVaultKey(idCandidate, pass);
      let targetKey = vaultKey;
      const syncSnap = await getDoc(doc(db, 'device_sync_vault', vaultKey)).catch(() => null);
      if (syncSnap && syncSnap.exists()) {
        const syncData = syncSnap.data();
        if (syncData.isPointer && syncData.pointerTargetKey) {
          targetKey = String(syncData.pointerTargetKey);
        }
      }
      const histSnap = await getDoc(doc(db, 'device_history_vault', targetKey));
      if (histSnap.exists()) {
        const d = histSnap.data();
        return {
          coinTransactions: Array.isArray(d.coinTransactions) ? d.coinTransactions : [],
          giftHistory: Array.isArray(d.giftHistory) ? d.giftHistory : [],
          gamePlayHistory: Array.isArray(d.gamePlayHistory) ? d.gamePlayHistory : [],
          joinedRooms: Array.isArray(d.joinedRooms) ? d.joinedRooms : [],
        };
      }
    } catch {
      // try next candidate
    }
  }
  return null;
}

export async function pushCoinTransactionToCloud(tx: any): Promise<boolean> {
  if (!tx || !tx.id || !tx.userId) return false;
  try {
    const clean = sanitizeCompactCoinTx(tx, tx.userId);
    if (!clean) return false;
    await setDoc(doc(db, 'cloud_coin_transactions', clean.id), clean);
    return true;
  } catch {
    return false;
  }
}

export async function pushGiftHistoryToCloud(gift: any): Promise<boolean> {
  if (!gift || !gift.id || !gift.senderId) return false;
  try {
    const clean = sanitizeCompactGiftRecord(gift);
    if (!clean) return false;
    await setDoc(doc(db, 'cloud_gift_history', clean.id), clean);
    return true;
  } catch {
    return false;
  }
}

export async function pushGiftToRecipientCloudInbox(
  gift: any,
  recipientSummary?: {
    userId?: string;
    charms?: number;
    receivedGifts?: Record<string, any>;
  }
): Promise<boolean> {
  const rawRecipientId = String(recipientSummary?.userId || gift?.recipientId || '').trim();
  if (!rawRecipientId || rawRecipientId.toUpperCase() === 'STAGE') return false;
  const cleanGift = sanitizeCompactGiftRecord(gift);
  if (!cleanGift) return false;

  const recipientKey = sanitizeFirestoreId(rawRecipientId.toLowerCase());
  const ref = doc(db, 'recipient_gift_inbox', recipientKey);

  try {
    const existingSnap = await getDocFromServer(ref).catch(() => getDoc(ref)).catch(() => null);
    const existing = existingSnap && existingSnap.exists() ? existingSnap.data() : null;

    const existingRecent = Array.isArray(existing?.recentGifts) ? existing.recentGifts : [];
    const mergedMap = new Map<string, any>();
    for (const item of [...existingRecent, cleanGift]) {
      if (!item || !item.id) continue;
      const clean = sanitizeCompactGiftRecord(item);
      if (clean) mergedMap.set(String(clean.id), clean);
    }
    const mergedRecent = Array.from(mergedMap.values())
      .sort((a, b) => (Date.parse(String(b.createdAt || '')) || 0) - (Date.parse(String(a.createdAt || '')) || 0))
      .slice(0, 100);

    const prevWall =
      existing?.receivedGifts && typeof existing.receivedGifts === 'object' ? existing.receivedGifts : {};
    const mergedWall: Record<string, any> = {};
    for (const [k, v] of Object.entries(prevWall).slice(0, 80)) {
      if (!v || typeof v !== 'object') continue;
      const g = v as any;
      mergedWall[clampString(k, 48)] = {
        id: clampString(g.id || k, 48),
        name: clampString(g.name || 'Gift', 80),
        icon: clampString(g.icon || '🎁', 16),
        count: nonNegativeNumber(g.count, 1),
        coinCost: nonNegativeNumber(g.coinCost, 0),
        charmValue: nonNegativeNumber(g.charmValue, 0),
        coinsReturned: nonNegativeNumber(g.coinsReturned, 0),
        ...(g.lastSenderName ? { lastSenderName: clampString(g.lastSenderName, 80) } : {}),
        ...(g.lastReceivedAt ? { lastReceivedAt: clampString(g.lastReceivedAt, 64) } : {}),
      };
    }

    if (recipientSummary?.receivedGifts && typeof recipientSummary.receivedGifts === 'object') {
      for (const [k, v] of Object.entries(recipientSummary.receivedGifts).slice(0, 80)) {
        if (!v || typeof v !== 'object') continue;
        const g = v as any;
        const wk = clampString(k, 48);
        const prev = mergedWall[wk];
        mergedWall[wk] = {
          id: clampString(g.id || k, 48),
          name: clampString(g.name || 'Gift', 80),
          icon: clampString(g.icon || '🎁', 16),
          count: Math.max(nonNegativeNumber(prev?.count, 0), nonNegativeNumber(g.count, 1)),
          coinCost: nonNegativeNumber(g.coinCost, 0),
          charmValue: nonNegativeNumber(g.charmValue, 0),
          coinsReturned: Math.max(nonNegativeNumber(prev?.coinsReturned, 0), nonNegativeNumber(g.coinsReturned, 0)),
          ...(g.lastSenderName ? { lastSenderName: clampString(g.lastSenderName, 80) } : {}),
          ...(g.lastReceivedAt ? { lastReceivedAt: clampString(g.lastReceivedAt, 64) } : {}),
        };
      }
    } else {
      const wk = clampString(cleanGift.giftId || cleanGift.giftName || 'gift', 48);
      const alreadyCounted = existingRecent.some((x: any) => String(x?.id) === String(cleanGift.id));
      if (!alreadyCounted) {
        const prev = mergedWall[wk];
        mergedWall[wk] = {
          id: wk,
          name: cleanGift.giftName,
          icon: cleanGift.giftIcon,
          count: nonNegativeNumber(prev?.count, 0) + cleanGift.quantity,
          coinCost: Math.max(1, Math.round(cleanGift.coinCost / cleanGift.quantity)),
          charmValue: Math.max(1, Math.round(cleanGift.charmValue / cleanGift.quantity)),
          coinsReturned: nonNegativeNumber(prev?.coinsReturned, 0) + nonNegativeNumber(cleanGift.recipientCoinsReturn, 0),
          lastSenderName: cleanGift.senderName,
          lastReceivedAt: cleanGift.createdAt,
        };
      }
    }

    const alreadyHad = existingRecent.some((x: any) => String(x?.id) === String(cleanGift.id));
    const prevCount = nonNegativeNumber(existing?.totalReceivedCount, 0);
    const prevItems = nonNegativeNumber(existing?.totalReceivedGiftItems, 0);
    const prevCharms = nonNegativeNumber(existing?.totalReceivedCharms, 0);
    const prevReturn = nonNegativeNumber(existing?.totalReceivedCoinsReturn, 0);

    const wallItems = Object.values(mergedWall).reduce((s, g: any) => s + nonNegativeNumber(g?.count, 0), 0);
    const totalReceivedCount = Math.max(prevCount + (alreadyHad ? 0 : 1), mergedRecent.length);
    const totalReceivedGiftItems = Math.max(prevItems + (alreadyHad ? 0 : cleanGift.quantity), wallItems);
    const totalReceivedCharms = Math.max(
      prevCharms + (alreadyHad ? 0 : cleanGift.charmValue),
      nonNegativeNumber(recipientSummary?.charms, 0)
    );
    const totalReceivedCoinsReturn = Math.max(
      prevReturn + (alreadyHad ? 0 : nonNegativeNumber(cleanGift.recipientCoinsReturn, 0)),
      mergedRecent.reduce((s, x) => s + nonNegativeNumber(x.recipientCoinsReturn, 0), 0)
    );

    await setDoc(ref, {
      recipientKey,
      recipientId: existing?.recipientId ? String(existing.recipientId) : rawRecipientId,
      totalReceivedCount,
      totalReceivedGiftItems,
      totalReceivedCharms,
      totalReceivedCoinsReturn,
      receivedGifts: mergedWall,
      recentGifts: mergedRecent,
      updatedAt: new Date().toISOString(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function pullRecipientGiftInboxFromCloud(recipientId: string): Promise<{
  recipientId: string;
  totalReceivedCount: number;
  totalReceivedGiftItems: number;
  totalReceivedCharms: number;
  totalReceivedCoinsReturn: number;
  receivedGifts: Record<string, any>;
  recentGifts: any[];
} | null> {
  const cleanId = String(recipientId || '').trim();
  if (!cleanId) return null;
  const key = sanitizeFirestoreId(cleanId.toLowerCase());
  try {
    const ref = doc(db, 'recipient_gift_inbox', key);
    const snap = await getDocFromServer(ref).catch(() => getDoc(ref));
    if (!snap.exists()) return null;
    const d = snap.data() as any;
    return {
      recipientId: String(d?.recipientId || cleanId),
      totalReceivedCount: nonNegativeNumber(d?.totalReceivedCount, 0),
      totalReceivedGiftItems: nonNegativeNumber(d?.totalReceivedGiftItems, 0),
      totalReceivedCharms: nonNegativeNumber(d?.totalReceivedCharms, 0),
      totalReceivedCoinsReturn: nonNegativeNumber(d?.totalReceivedCoinsReturn, 0),
      receivedGifts: d?.receivedGifts && typeof d.receivedGifts === 'object' ? d.receivedGifts : {},
      recentGifts: Array.isArray(d?.recentGifts) ? d.recentGifts : [],
    };
  } catch {
    return null;
  }
}

export async function pushGamePlayToCloud(play: any): Promise<boolean> {
  if (!play || !play.id || !play.userId) return false;
  try {
    const clean = sanitizeCompactGamePlay(play, play.userId);
    if (!clean) return false;
    await setDoc(doc(db, 'cloud_gameplay_history', clean.id), clean);
    return true;
  } catch {
    return false;
  }
}

export async function pushJoinedRoomToCloud(userId: string, roomRecord: any): Promise<boolean> {
  if (!userId || !roomRecord) return false;
  try {
    const clean = sanitizeCompactJoinedRoom(roomRecord, userId);
    if (!clean) return false;
    const docId = sanitizeFirestoreId(`${clean.userId}__${clean.roomId}`);
    await setDoc(doc(db, 'cloud_joined_rooms', docId), {
      ...clean,
      id: docId,
    });
    return true;
  } catch {
    return false;
  }
}

export async function fetchCloudUserActivityForAdmin(
  userId: string,
  forceServer = false
): Promise<{
  coinTransactions: any[];
  giftHistory: any[];
  gamePlayHistory: any[];
  joinedRooms: any[];
} | null> {
  if (!isVerifiedOwnerAdmin() || !userId) return null;
  const safeUid = sanitizeFirestoreId(userId);
  const runQ = async (q: ReturnType<typeof query>) => {
    if (forceServer) {
      return await getDocsFromServer(q).catch(() => getDocs(q));
    }
    return await getDocs(q);
  };

  try {
    const [txSnap, sentSnap, recvSnap, playSnap, roomSnap] = await Promise.all([
      runQ(query(collection(db, 'cloud_coin_transactions'), where('userId', '==', safeUid), limit(150))).catch(() => null),
      runQ(query(collection(db, 'cloud_gift_history'), where('senderId', '==', safeUid), limit(150))).catch(() => null),
      runQ(query(collection(db, 'cloud_gift_history'), where('recipientId', '==', safeUid), limit(150))).catch(() => null),
      runQ(query(collection(db, 'cloud_gameplay_history'), where('userId', '==', safeUid), limit(150))).catch(() => null),
      runQ(query(collection(db, 'cloud_joined_rooms'), where('userId', '==', safeUid), limit(60))).catch(() => null),
    ]);

    const sortDesc = (arr: any[], field: string) =>
      arr.sort((a, b) => (Date.parse(String(b?.[field] || '')) || 0) - (Date.parse(String(a?.[field] || '')) || 0));

    const coinTransactions = sortDesc(txSnap ? txSnap.docs.map(d => d.data()) : [], 'timestamp');
    const giftMap = new Map<string, any>();
    for (const d of [...(sentSnap?.docs || []), ...(recvSnap?.docs || [])]) {
      const val = d.data() as any;
      if (val?.id) giftMap.set(String(val.id), val);
    }
    const giftHistory = sortDesc(Array.from(giftMap.values()), 'createdAt');
    const gamePlayHistory = sortDesc(playSnap ? playSnap.docs.map(d => d.data()) : [], 'playedAt');
    const joinedRooms = sortDesc(roomSnap ? roomSnap.docs.map(d => d.data()) : [], 'lastVisitedAt');

    return { coinTransactions, giftHistory, gamePlayHistory, joinedRooms };
  } catch {
    return null;
  }
}

// ======================== CROSS-ORIGIN CLOUD BRIDGE & ADMIN SYNC ========================

function bytesToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(String(b64 || '').trim());
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = String(hex || '').trim();
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16) || 0;
  }
  return out;
}

export async function fetchPublicIntakeKeyFromCloud(forceServer = true): Promise<{
  keyId: string;
  publicKeyJwk: any;
  hasAdminPassword: boolean;
  userCount: number;
  updatedAt?: string;
} | null> {
  try {
    const ref = doc(db, 'public_intake_keys', 'esp_intake_v1');
    const snap = forceServer ? await getDocFromServer(ref).catch(() => getDoc(ref)) : await getDoc(ref);
    if (!snap.exists()) return null;
    const d = snap.data() as any;
    if (!d?.publicKeyJwk) return null;
    return {
      keyId: String(d.keyId || 'esp_intake_v1'),
      publicKeyJwk: d.publicKeyJwk,
      hasAdminPassword: Boolean(d.hasAdminPassword),
      userCount: nonNegativeNumber(d.userCount, 0),
      updatedAt: d.updatedAt,
    };
  } catch {
    return null;
  }
}

export async function pushSealedRegistrationToCloud(
  userData: any,
  hostOverride?: string
): Promise<boolean> {
  if (!userData || !userData.userId || typeof crypto === 'undefined' || !crypto.subtle) return false;
  try {
    const intake = await fetchPublicIntakeKeyFromCloud(false);
    if (!intake?.publicKeyJwk) return false;

    const compactShot = await compressDataUrlForFirestore(userData.paymentScreenshot, 45000);
    const sealObj = {
      ...userData,
      ...(compactShot ? { paymentScreenshot: compactShot } : { paymentScreenshot: '' }),
      registeredFromHost: clampString(hostOverride || userData.registeredFromHost, 128) || 'playesp.github.io',
      updatedAt: clampString(userData.updatedAt, 64) || new Date().toISOString(),
    };
    const plainJson = JSON.stringify(sealObj);
    const plainBytes = new TextEncoder().encode(plainJson);
    const checksum = await sha256Hex(plainJson);

    const aesKey = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipherBuf = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plainBytes);
    const rawAes = new Uint8Array(await crypto.subtle.exportKey('raw', aesKey));

    const rsaPublicKey = await crypto.subtle.importKey(
      'jwk',
      intake.publicKeyJwk,
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      false,
      ['encrypt']
    );
    const encryptedKeyBuf = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, rsaPublicKey, rawAes);

    const regId = sanitizeFirestoreId(String(userData.userId));
    await setDoc(doc(db, 'sealed_registrations', regId), {
      id: regId,
      keyId: 'esp_intake_v1',
      encryptedKey: bytesToBase64(new Uint8Array(encryptedKeyBuf)),
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipherBuf)),
      checksum,
      createdAt: clampString(userData.createdAt, 64) || new Date().toISOString(),
    });
    return true;
  } catch {
    return false;
  }
}

export async function restoreAdminDirectoryFromCloud(adminPassword: string): Promise<{
  success: boolean;
  users: any[];
  adminMasterKeyHash?: string;
  adminIntakePrivateKeyJwk?: any;
  settings?: any;
  services?: any[];
  homeSliderPhotos?: any[];
  payouts?: any[];
  referrals?: any[];
  coinRecharges?: any[];
  giftCardRedemptions?: any[];
  complaints?: any[];
  contactMessages?: any[];
  giftHistory?: any[];
  coinTransactions?: any[];
} | null> {
  const pass = String(adminPassword || '').trim();
  if (!pass || typeof crypto === 'undefined' || !crypto.subtle) return null;
  try {
    const projectId = firebaseConfig.projectId;
    const keySeedBytes = new TextEncoder().encode(`${projectId}:esp_adm_dir_v1:${pass}`);
    const keyDigest = await crypto.subtle.digest('SHA-256', keySeedBytes);
    const aesKey = await crypto.subtle.importKey('raw', keyDigest, { name: 'AES-GCM' }, false, ['decrypt']);

    const decryptShardDoc = async (docData: any): Promise<string | null> => {
      if (!docData?.iv || !docData?.tag || !docData?.ciphertext) return null;
      try {
        const iv = hexToBytes(String(docData.iv));
        const tag = hexToBytes(String(docData.tag));
        const cipher = base64ToBytes(String(docData.ciphertext));
        const combined = new Uint8Array(cipher.length + tag.length);
        combined.set(cipher, 0);
        combined.set(tag, cipher.length);
        const plainBuf = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: iv as BufferSource },
          aesKey,
          combined as BufferSource
        );
        const plainText = new TextDecoder().decode(plainBuf);
        if (docData.checksum && (await sha256Hex(plainText)) !== String(docData.checksum)) {
          return null;
        }
        return plainText;
      } catch {
        return null;
      }
    };

    const manifestId = `am_${(await sha256Hex(`${projectId}:esp_adm_manifest_v1:${pass}`)).slice(0, 48)}`;
    const manifestSnap = await getDocFromServer(doc(db, 'server_cloud_snapshots', manifestId)).catch(() =>
      getDoc(doc(db, 'server_cloud_snapshots', manifestId))
    );
    if (!manifestSnap.exists()) return null;

    const manifestPlain = await decryptShardDoc(manifestSnap.data());
    if (!manifestPlain) return null;
    const manifest = JSON.parse(manifestPlain);
    const chunkCount = Math.max(0, Number(manifest?.chunkCount) || 0);
    if (chunkCount <= 0) return null;

    const parts: string[] = [];
    for (let idx = 0; idx < chunkCount; idx++) {
      const chunkId = `ac_${(await sha256Hex(`${projectId}:esp_adm_chunk_v1:${pass}:${idx}`)).slice(0, 48)}`;
      const chunkSnap = await getDocFromServer(doc(db, 'server_cloud_snapshots', chunkId)).catch(() =>
        getDoc(doc(db, 'server_cloud_snapshots', chunkId))
      );
      if (!chunkSnap.exists()) return null;
      const plainChunk = await decryptShardDoc(chunkSnap.data());
      if (plainChunk === null) return null;
      parts.push(plainChunk);
    }

    const combinedJson = parts.join('');
    if (manifest.dataChecksum && (await sha256Hex(combinedJson)) !== String(manifest.dataChecksum)) {
      return null;
    }
    const parsed = JSON.parse(combinedJson);
    if (!parsed || !Array.isArray(parsed.users)) return null;

    // Cryptographically prove the decrypted directory originated from the genuine ESP server
    const intake = await fetchPublicIntakeKeyFromCloud(false).catch(() => null);
    if (intake?.publicKeyJwk && parsed.adminIntakePrivateKeyJwk) {
      const pub = intake.publicKeyJwk;
      const priv = parsed.adminIntakePrivateKeyJwk;
      if (!priv.n || !pub.n || String(priv.n) !== String(pub.n) || String(priv.e || '') !== String(pub.e || '')) {
        return null;
      }
      try {
        const pubKey = await crypto.subtle.importKey('jwk', pub, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
        const privKey = await crypto.subtle.importKey('jwk', priv, { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['decrypt']);
        const challenge = crypto.getRandomValues(new Uint8Array(16));
        const enc = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, pubKey, challenge);
        const dec = new Uint8Array(await crypto.subtle.decrypt({ name: 'RSA-OAEP' }, privKey, enc));
        if (dec.length !== challenge.length || dec.some((b, i) => b !== challenge[i])) {
          return null;
        }
      } catch {
        return null;
      }
    }

    return {
      success: true,
      ...parsed,
    };
  } catch {
    return null;
  }
}

export async function pullSealedRegistrationsForAdmin(privateKeyJwk: any): Promise<any[]> {
  if (!privateKeyJwk || typeof crypto === 'undefined' || !crypto.subtle) return [];
  try {
    const rsaPrivateKey = await crypto.subtle.importKey(
      'jwk',
      privateKeyJwk,
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      false,
      ['decrypt']
    );
    const colRef = collection(db, 'sealed_registrations');
    const snap = await getDocsFromServer(colRef).catch(() => getDocs(colRef));
    const users: any[] = [];
    for (const d of snap.docs) {
      const sdoc = d.data() as any;
      if (!sdoc?.encryptedKey || !sdoc?.iv || !sdoc?.ciphertext) continue;
      try {
        const rawAesBuf = await crypto.subtle.decrypt(
          { name: 'RSA-OAEP' },
          rsaPrivateKey,
          base64ToBytes(String(sdoc.encryptedKey)) as BufferSource
        );
        const aesKey = await crypto.subtle.importKey('raw', rawAesBuf, { name: 'AES-GCM' }, false, ['decrypt']);
        const plainBuf = await crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: base64ToBytes(String(sdoc.iv)) as BufferSource },
          aesKey,
          base64ToBytes(String(sdoc.ciphertext)) as BufferSource
        );
        const plain = new TextDecoder().decode(plainBuf);
        if (sdoc.checksum && (await sha256Hex(plain)) !== String(sdoc.checksum)) continue;
        const parsedUser = JSON.parse(plain);
        if (parsedUser && parsedUser.userId) {
          users.push(parsedUser);
        }
      } catch {
        // ignore corrupted/foreign record
      }
    }
    return users;
  } catch {
    return [];
  }
}

export async function pushRegistrationToCloudBridge(userData: any, hostOverride?: string): Promise<boolean> {
  if (!userData || (!userData.userId && !userData.id)) return false;
  const [compressedShot, lockKeys] = await Promise.all([
    compressDataUrlForFirestore(userData.paymentScreenshot, 220000),
    computeIdentityLockKeys(userData),
  ]);
  const payload = buildCloudRegistrationDoc(userData, hostOverride, compressedShot, lockKeys);

  if (userData.password) {
    void pushDeviceSyncVault(userData, userData.password);
  }
  void pushPublicSponsorToCloud(userData);
  const sealedPromise = pushSealedRegistrationToCloud(
    { ...userData, paymentScreenshot: compressedShot, registeredFromHost: payload.registeredFromHost },
    hostOverride
  ).catch(() => false);

  const ref = doc(db, 'cloud_registrations', payload.userId);

  try {
    const existing = await getDoc(ref).catch(() => null);
    if (existing && existing.exists()) {
      void registerIdentityLocksInCloud(userData);
      if (isVerifiedOwnerAdmin()) {
        await setDoc(ref, payload, { merge: true }).catch(() => {});
      }
      await sealedPromise;
      return true;
    }

    const baseLockMeta = {
      userId: payload.userId,
      gamingId: clampString(payload.gamingId || '', 64),
      accountType: payload.accountType,
      chosenServiceCode: clampString(payload.chosenServiceCode || '', 24),
      createdAt: payload.createdAt,
    };

    const batch = writeBatch(db);
    batch.set(ref, payload);
    // Phone & Email locks are atomically verified by Firestore Security Rules (!exists + existsAfter + getAfter)
    batch.set(doc(db, 'identity_locks', lockKeys.phoneLockKey), {
      lockKey: lockKeys.phoneLockKey,
      lockType: 'phone',
      ...baseLockMeta,
    });
    batch.set(doc(db, 'identity_locks', lockKeys.emailLockKey), {
      lockKey: lockKeys.emailLockKey,
      lockType: 'email',
      ...baseLockMeta,
    });

    const optionalPairs: Array<['username' | 'userId' | 'gamingId' | 'roomAddress', string]> = [];
    if (lockKeys.usernameLockKey) optionalPairs.push(['username', lockKeys.usernameLockKey]);
    if (lockKeys.userIdLockKey) optionalPairs.push(['userId', lockKeys.userIdLockKey]);
    if (lockKeys.gamingIdLockKey) optionalPairs.push(['gamingId', lockKeys.gamingIdLockKey]);
    if (lockKeys.roomLockKey) optionalPairs.push(['roomAddress', lockKeys.roomLockKey]);

    await Promise.all(
      optionalPairs.map(async ([lockType, key]) => {
        try {
          const lockRef = doc(db, 'identity_locks', key);
          const snap = await getDoc(lockRef);
          if (!snap.exists()) {
            batch.set(lockRef, { lockKey: key, lockType, ...baseLockMeta });
          }
        } catch {
          // ignore preflight read failure
        }
      })
    );

    await batch.commit();
    await sealedPromise;
    return true;
  } catch (err: any) {
    const msg = String(err?.message || '').toLowerCase();
    const code = String(err?.code || '').toLowerCase();
    if (
      code.includes('permission-denied') ||
      code.includes('already-exists') ||
      msg.includes('permission') ||
      msg.includes('insufficient permissions') ||
      msg.includes('already exists')
    ) {
      const conflict = await checkIdentityLocksInCloud({
        phone: userData.phone,
        email: userData.email,
        username: userData.username,
        excludeUserId: payload.userId,
      }).catch(() => ({ ok: true as const }));
      if (!conflict.ok) {
        const dupErr: any = new Error(
          conflict.message ||
            'यह मोबाइल नंबर या ईमेल पहले से Firestore डेटाबेस में पंजीकृत है। कृपया लॉगिन करें।'
        );
        dupErr.code = 'DUPLICATE_CLOUD_IDENTITY';
        dupErr.conflictField = conflict.conflictField;
        throw dupErr;
      }
      // Lock doesn't belong to someone else — ensure locks, vault & sealed intake sync succeed
      void registerIdentityLocksInCloud(userData);
      const sealedOk = await sealedPromise;
      return sealedOk;
    }
    return await sealedPromise;
  }
}

export async function pushPlanUpgradeToCloud(upgradeReq: any): Promise<boolean> {
  if (!upgradeReq || !upgradeReq.id || !upgradeReq.userId) return false;
  try {
    const compressedShot = await compressDataUrlForFirestore(upgradeReq.paymentScreenshot, 220000);
    const safeId = sanitizeFirestoreId(upgradeReq.id);
    const safeUserId = sanitizeFirestoreId(upgradeReq.userId);
    await setDoc(doc(db, 'cloud_plan_upgrades', safeId), {
      id: safeId,
      userId: safeUserId,
      userName: clampString(upgradeReq.userName, 120),
      fromAccountType: upgradeReq.fromAccountType === 'gamer' ? 'gamer' : 'business',
      upgradeType: upgradeReq.upgradeType === 'gamer_to_business' ? 'gamer_to_business' : 'plan_upgrade',
      fromServiceCode: clampString(upgradeReq.fromServiceCode, 24),
      fromFee: nonNegativeNumber(upgradeReq.fromFee, 0),
      targetServiceCode: clampString(upgradeReq.targetServiceCode, 24) || 'EMO',
      targetServiceName: clampString(upgradeReq.targetServiceName, 120),
      upgradeFee: nonNegativeNumber(upgradeReq.upgradeFee, 0),
      paymentUtr: clampString(upgradeReq.paymentUtr, 64),
      ...(compressedShot ? { paymentScreenshot: compressedShot } : {}),
      status: upgradeReq.status === 'approved' || upgradeReq.status === 'rejected' ? upgradeReq.status : 'pending',
      createdAt: clampString(upgradeReq.createdAt, 64) || new Date().toISOString(),
      ...(upgradeReq.processedAt ? { processedAt: clampString(upgradeReq.processedAt, 64) } : {}),
    });
    return true;
  } catch {
    return false;
  }
}

async function fetchCollectionDocsForAdmin(collectionName: string, forceServer: boolean) {
  const colRef = collection(db, collectionName);
  if (forceServer) {
    try {
      return await getDocsFromServer(colRef);
    } catch (err: any) {
      const msg = String(err?.message || '').toLowerCase();
      if (msg.includes('permission') || msg.includes('denied')) {
        handleFirestoreError(err, OperationType.LIST, collectionName);
      }
      return await getDocs(colRef);
    }
  }
  return await getDocs(colRef);
}

export async function fetchAllCloudUpgradesForAdmin(forceServer = false): Promise<any[]> {
  if (!isVerifiedOwnerAdmin()) return [];
  try {
    const snap = await fetchCollectionDocsForAdmin('cloud_plan_upgrades', forceServer);
    return snap.docs
      .map((d) => d.data())
      .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
  } catch (err: any) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('permission') || msg.includes('denied')) {
      handleFirestoreError(err, OperationType.LIST, 'cloud_plan_upgrades');
    }
    return [];
  }
}

function mergeAdminCloudRecords(records: any[]): any[] {
  const merged = new Map<string, any>();
  for (const raw of records) {
    if (!raw || !raw.userId) continue;
    const key = String(raw.userId).toLowerCase();
    const prev = merged.get(key);
    if (!prev) {
      merged.set(key, raw);
      continue;
    }
    const prevTime = Date.parse(prev.updatedAt || prev.createdAt || '') || 0;
    const nextTime = Date.parse(raw.updatedAt || raw.createdAt || '') || 0;
    const newer = nextTime >= prevTime ? raw : prev;
    const older = nextTime >= prevTime ? prev : raw;
    merged.set(key, {
      ...older,
      ...newer,
      paymentScreenshot: newer.paymentScreenshot || older.paymentScreenshot || '',
      fullAddress: newer.fullAddress || older.fullAddress || '',
      paymentAddress: newer.paymentAddress || older.paymentAddress || '',
      payoutUpiId: newer.payoutUpiId || older.payoutUpiId || '',
      swiAppLink: newer.swiAppLink || older.swiAppLink || '',
      swiAppNote: newer.swiAppNote || older.swiAppNote || '',
      rejectionReason: newer.rejectionReason ?? older.rejectionReason ?? '',
      rejectedAt: newer.rejectedAt ?? older.rejectedAt ?? '',
    });
  }
  return Array.from(merged.values());
}

export async function fetchAllCloudUsersForAdmin(forceServer = false): Promise<any[]> {
  if (!isVerifiedOwnerAdmin()) return [];
  try {
    const [regSnap, usersSnap] = await Promise.all([
      fetchCollectionDocsForAdmin('cloud_registrations', forceServer),
      fetchCollectionDocsForAdmin('users', forceServer).catch(() => null),
    ]);
    const records: any[] = [];
    regSnap.docs.forEach((d) => records.push(d.data()));
    if (usersSnap) {
      usersSnap.docs.forEach((d) => records.push(d.data()));
    }
    return mergeAdminCloudRecords(records).sort(
      (a, b) => (Date.parse(b.createdAt || '') || 0) - (Date.parse(a.createdAt || '') || 0)
    );
  } catch (err: any) {
    const msg = String(err?.message || '').toLowerCase();
    if (msg.includes('permission') || msg.includes('denied')) {
      handleFirestoreError(err, OperationType.LIST, 'cloud_registrations');
    }
    return [];
  }
}

export function subscribeToAdminLiveUsers(callbacks: {
  onUsersUpdate: (
    cloudUsers: any[],
    meta: {
      isInitial: boolean;
      newlyPendingBusiness: any[];
      newlyRegisteredUsers: any[];
      source: 'cloud_registrations' | 'users';
    }
  ) => void;
  onError?: (error: unknown) => void;
}): Unsubscribe {
  if (!isVerifiedOwnerAdmin()) return () => {};
  let initialDone = false;
  const knownIds = new Set<string>();
  const knownPendingBiz = new Set<string>();

  return onSnapshot(
    collection(db, 'cloud_registrations'),
    (snap) => {
      const list = mergeAdminCloudRecords(snap.docs.map((d) => d.data()));
      const newlyRegisteredUsers: any[] = [];
      const newlyPendingBusiness: any[] = [];

      for (const u of list) {
        const uid = String(u.userId || '').toLowerCase();
        if (!uid) continue;
        if (!initialDone) {
          knownIds.add(uid);
          if (u.accountType !== 'gamer' && u.status === 'pending') {
            knownPendingBiz.add(uid);
          }
        } else {
          if (!knownIds.has(uid)) {
            knownIds.add(uid);
            newlyRegisteredUsers.push(u);
          }
          if (u.accountType !== 'gamer' && u.status === 'pending' && !knownPendingBiz.has(uid)) {
            knownPendingBiz.add(uid);
            newlyPendingBusiness.push(u);
          }
        }
      }

      const isInitial = !initialDone;
      initialDone = true;
      callbacks.onUsersUpdate(list, {
        isInitial,
        newlyPendingBusiness,
        newlyRegisteredUsers,
        source: 'cloud_registrations',
      });
    },
    (error) => {
      callbacks.onError?.(error);
      try {
        handleFirestoreError(error, OperationType.LIST, 'cloud_registrations');
      } catch {
        // already forwarded to callbacks.onError
      }
    }
  );
}

export function subscribeToAdminLiveUpgrades(callbacks: {
  onUpgradesUpdate: (
    upgrades: any[],
    meta: { isInitial: boolean; newlySubmittedUpgrades: any[] }
  ) => void;
  onError?: (error: unknown) => void;
}): Unsubscribe {
  if (!isVerifiedOwnerAdmin()) return () => {};
  let initialDone = false;
  const knownIds = new Set<string>();

  return onSnapshot(
    collection(db, 'cloud_plan_upgrades'),
    (snap) => {
      const list = snap.docs
        .map((d) => d.data())
        .sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''));
      const newlySubmittedUpgrades: any[] = [];
      for (const item of list) {
        const id = String(item.id || '').toLowerCase();
        if (!id) continue;
        if (!initialDone) {
          knownIds.add(id);
        } else if (!knownIds.has(id)) {
          knownIds.add(id);
          newlySubmittedUpgrades.push(item);
        }
      }
      const isInitial = !initialDone;
      initialDone = true;
      callbacks.onUpgradesUpdate(list, { isInitial, newlySubmittedUpgrades });
    },
    (error) => {
      callbacks.onError?.(error);
    }
  );
}

export async function updateUserStatusInFirestore(
  userId: string,
  newStatus: 'active' | 'pending' | 'rejected',
  fullUserSnapshot?: any
): Promise<boolean> {
  const nowIso = new Date().toISOString();
  const merged = fullUserSnapshot
    ? {
        ...fullUserSnapshot,
        userId,
        status: newStatus,
        ...(newStatus === 'active'
          ? { verifiedAt: fullUserSnapshot.verifiedAt || nowIso, rejectionReason: '', rejectedAt: '' }
          : newStatus === 'rejected'
          ? { rejectedAt: fullUserSnapshot.rejectedAt || nowIso }
          : {}),
        updatedAt: nowIso,
      }
    : { userId, status: newStatus, updatedAt: nowIso };

  // Always update device vault if password is known so user sees approval/rejection immediately across all devices
  if (merged.password) {
    void pushDeviceSyncVault(merged, merged.password);
  }
  void pushPublicSponsorToCloud(merged);

  if (isVerifiedOwnerAdmin()) {
    const safeUserId = sanitizeFirestoreId(userId);
    try {
      const lockKeys = await computeIdentityLockKeys(merged);
      const compressedShot = await compressDataUrlForFirestore(merged.paymentScreenshot, 220000);
      const regDoc = buildCloudRegistrationDoc(merged, merged.registeredFromHost, compressedShot, lockKeys);
      await setDoc(doc(db, 'cloud_registrations', safeUserId), regDoc, { merge: true });
      const userSnap = await getDoc(doc(db, 'users', safeUserId)).catch(() => null);
      if (userSnap && userSnap.exists()) {
        const authUid = String(userSnap.data()?.authUid || auth.currentUser?.uid || safeUserId);
        await setDoc(
          doc(db, 'users', safeUserId),
          buildValidatedUserDoc(merged, authUid, compressedShot, lockKeys),
          { merge: true }
        );
      }
    } catch (err) {
      console.warn('Firestore admin status sync warning:', err);
    }
  }
  return true;
}

async function sanitizeSliderPhotosForFirestore(photos: any[]): Promise<any[]> {
  if (!Array.isArray(photos)) return [];
  const limited = photos.slice(0, 7);
  const cleaned: any[] = [];
  for (let i = 0; i < limited.length; i++) {
    const p = limited[i];
    if (!p || typeof p !== 'object') continue;
    const compressedImg = await compressDataUrlForFirestore(p.imageUrl, 90000);
    if (!compressedImg) continue;
    cleaned.push({
      id: clampString(p.id, 64) || `slider-${i + 1}`,
      imageUrl: compressedImg,
      title: clampString(p.title, 140),
      subtitle: clampString(p.subtitle, 240),
      linkUrl: clampString(p.linkUrl, 300),
      active: p.active !== false,
      order: Number.isFinite(Number(p.order)) ? Number(p.order) : i + 1,
      createdAt: clampString(p.createdAt, 64) || new Date().toISOString(),
    });
  }
  return cleaned;
}

function hydratePlatformConfigPayload(data: any): {
  settings?: any;
  services?: any[];
  homeSliderPhotos?: any[];
  updatedAt?: string;
} {
  const photos = Array.isArray(data?.homeSliderPhotos)
    ? data.homeSliderPhotos
    : Array.isArray(data?.settings?.homeSliderPhotos)
    ? data.settings.homeSliderPhotos
    : undefined;
  const settings =
    data?.settings && typeof data.settings === 'object'
      ? {
          ...data.settings,
          ...(Array.isArray(photos) ? { homeSliderPhotos: photos } : {}),
        }
      : undefined;
  return {
    settings,
    services: Array.isArray(data?.services) ? data.services : undefined,
    homeSliderPhotos: photos,
    updatedAt: data?.updatedAt,
  };
}

export async function pushPlatformConfigToFirestore(
  settings?: any,
  services?: any[],
  homeSliderPhotos?: any[]
): Promise<boolean> {
  if (!isVerifiedOwnerAdmin()) return false;
  try {
    const cleanedPhotos = homeSliderPhotos ? await sanitizeSliderPhotosForFirestore(homeSliderPhotos) : undefined;
    const payload: Record<string, any> = {
      configId: 'global',
      updatedAt: new Date().toISOString(),
      updatedBy: 'esp-admin',
    };
    if (settings && typeof settings === 'object') {
      const { supportEmail: _se, supportPhone: _sp, whatsappNumber: _wn, ...publicSettings } = settings as any;
      payload.settings = publicSettings;
    }
    if (Array.isArray(services)) {
      payload.services = services;
    }
    if (cleanedPhotos) {
      payload.homeSliderPhotos = cleanedPhotos;
    }
    await setDoc(doc(db, 'platform_config', 'global'), payload, { merge: true });
    return true;
  } catch (err) {
    console.warn('pushPlatformConfigToFirestore failed:', err);
    return false;
  }
}

export async function fetchPlatformConfigFromFirestore(forceServer = false): Promise<{
  settings?: any;
  services?: any[];
  homeSliderPhotos?: any[];
  updatedAt?: string;
} | null> {
  try {
    const ref = doc(db, 'platform_config', 'global');
    let snap;
    if (forceServer) {
      try {
        snap = await getDocFromServer(ref);
      } catch {
        snap = await getDoc(ref);
      }
    } else {
      snap = await getDoc(ref);
    }
    if (!snap.exists()) return null;
    return hydratePlatformConfigPayload(snap.data());
  } catch {
    return null;
  }
}

export function subscribeToPlatformConfig(
  onUpdate: (config: {
    settings?: any;
    services?: any[];
    homeSliderPhotos?: any[];
    updatedAt?: string;
  }) => void,
  onError?: (error: unknown) => void
): Unsubscribe {
  return onSnapshot(
    doc(db, 'platform_config', 'global'),
    (snap) => {
      if (!snap.exists()) return;
      onUpdate(hydratePlatformConfigPayload(snap.data()));
    },
    (error) => {
      onError?.(error);
    }
  );
}

// ======================== ZERO-PII PUBLIC SPONSOR LOOKUP (?ref=) ========================

export async function pushPublicSponsorToCloud(userData: any): Promise<boolean> {
  if (!userData || (!userData.userId && !userData.id)) return false;
  const sponsorId = sanitizeFirestoreId(userData.userId || userData.id);
  const nowIso = new Date().toISOString();
  const cleanUsername = clampString(
    String(userData.username || '').replace(/^@+/, '').toLowerCase(),
    24
  );
  const validUsername = cleanUsername && /^[a-z0-9]{3,24}$/.test(cleanUsername) ? cleanUsername : '';
  const vipTier =
    userData.vipTier === 'silver' || userData.vipTier === 'gold' || userData.vipTier === 'diamond'
      ? userData.vipTier
      : 'none';
  const status =
    userData.status === 'active' || userData.status === 'rejected' ? userData.status : 'pending';

  const keys = new Set<string>([sanitizeFirestoreId(sponsorId.toLowerCase())]);
  if (validUsername) keys.add(sanitizeFirestoreId(validUsername));
  if (userData.gamingId) keys.add(sanitizeFirestoreId(String(userData.gamingId).trim().toLowerCase()));

  let ok = false;
  for (const key of keys) {
    try {
      const ref = doc(db, 'public_sponsors', key);
      const snap = await getDoc(ref).catch(() => null);
      if (snap && snap.exists()) continue;
      await setDoc(ref, {
        sponsorKey: key,
        sponsorId,
        gamingId: clampString(userData.gamingId || '', 64),
        username: validUsername,
        fullName: clampString(userData.fullName, 120) || 'ESP Member',
        chosenServiceCode: clampString(userData.chosenServiceCode, 24),
        chosenServiceName: clampString(userData.chosenServiceName, 120),
        vipTier,
        gameLevel: nonNegativeNumber(userData.gameLevel, 1),
        avatar: safeAvatarForFirestore(userData.avatar),
        status,
        isOwner: sponsorId.toUpperCase() === 'EMO-MOM-MMO' || sponsorId.toUpperCase() === 'ESP-OWNER-01',
        updatedAt: nowIso,
      });
      ok = true;
    } catch {
      // non-fatal
    }
  }
  return ok;
}

export async function fetchPublicSponsorFromCloud(refOrUsername: string): Promise<{
  valid: boolean;
  sponsorId: string;
  sponsorUsername?: string;
  sponsorName: string;
  chosenServiceCode?: string;
  chosenServiceName?: string;
  vipTier?: string;
  avatar?: string;
  gameLevel?: number;
  isOwner?: boolean;
} | null> {
  const raw = String(refOrUsername || '').trim().replace(/^@+/, '');
  if (!raw) return null;
  const candidateKeys = Array.from(
    new Set([sanitizeFirestoreId(raw.toLowerCase()), sanitizeFirestoreId(raw)])
  );
  for (const key of candidateKeys) {
    try {
      const snap = await getDoc(doc(db, 'public_sponsors', key));
      if (!snap.exists()) continue;
      const d = snap.data();
      if (!d?.sponsorId || !d?.fullName) continue;
      return {
        valid: true,
        sponsorId: String(d.sponsorId),
        sponsorUsername: d.username ? String(d.username) : undefined,
        sponsorName: String(d.fullName),
        chosenServiceCode: d.chosenServiceCode ? String(d.chosenServiceCode) : undefined,
        chosenServiceName: d.chosenServiceName ? String(d.chosenServiceName) : undefined,
        vipTier: d.vipTier ? String(d.vipTier) : 'none',
        avatar: d.avatar ? String(d.avatar) : undefined,
        gameLevel: Number(d.gameLevel || 1),
        isOwner: Boolean(d.isOwner),
      };
    } catch {
      // try next key
    }
  }
  return null;
}

// ======================== CROSS-ORIGIN OPERATIONAL QUEUES SYNC ========================

export function isVerifiedOwnerAdmin(): boolean {
  const user = auth.currentUser;
  const email = String(user?.email || '').trim().toLowerCase();
  return Boolean(user && user.emailVerified && isAllowedOwnerEmail(email));
}

export function getAdminFirebaseUser(): FirebaseUser | null {
  return auth.currentUser;
}

export function getGoogleAccessToken(): string | null {
  return cachedGoogleAccessToken;
}

export async function googleSignInForAdmin(): Promise<{
  user: FirebaseUser;
  accessToken: string | null;
  isOwnerAdmin: boolean;
  message: string;
}> {
  const provider = new GoogleAuthProvider();
  GOOGLE_SHEETS_SCOPES.forEach((s) => provider.addScope(s));
  provider.setCustomParameters({
    prompt: 'consent select_account',
  });
  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  cachedGoogleAccessToken = credential?.accessToken || null;
  const email = String(result.user.email || '').trim().toLowerCase();
  const isOwnerAdmin = Boolean(result.user.emailVerified && isAllowedOwnerEmail(email));
  return {
    user: result.user,
    accessToken: cachedGoogleAccessToken,
    isOwnerAdmin,
    message: isOwnerAdmin
      ? 'Google Admin & Google Sheets सफलतापूर्वक कनेक्ट हो गए!'
      : 'यह Google खाता अधिकृत Admin Owner नहीं है — कृपया अधिकृत Owner Google खाते से साइन इन करें।',
  };
}

export async function reauthorizeGoogleSheetsScope(): Promise<string | null> {
  const res = await googleSignInForAdmin();
  return res.accessToken;
}

export async function logoutAdminGoogleAuth(): Promise<void> {
  cachedGoogleAccessToken = null;
  try {
    await signOut(auth);
  } catch {
    // ignore signout error
  }
}

export async function pushPayoutToCloud(p: any): Promise<boolean> {
  if (!p || !p.id || !p.userId) return false;
  const safeId = sanitizeFirestoreId(p.id);
  const amount = Number(p.amount);
  if (!Number.isFinite(amount) || amount < 10) return false;
  try {
    const ref = doc(db, 'cloud_payouts', safeId);
    if (!isVerifiedOwnerAdmin()) {
      const ex = await getDoc(ref).catch(() => null);
      if (ex && ex.exists()) return true;
    }
    await setDoc(ref, {
      id: safeId,
      userId: sanitizeFirestoreId(p.userId),
      userName: clampString(p.userName, 120),
      userPhone: clampString(p.userPhone, 24),
      amount,
      payoutAddress: clampString(p.payoutAddress, 120) || 'UPI',
      status: p.status === 'approved' || p.status === 'rejected' ? p.status : 'pending',
      requestDate: clampString(p.requestDate, 64) || new Date().toISOString(),
      processedDate: clampString(p.processedDate, 64),
      transactionRef: clampString(p.transactionRef, 128),
    });
    return true;
  } catch {
    return false;
  }
}

export async function pushCoinRechargeToCloud(r: any): Promise<boolean> {
  if (!r || !r.id || !r.userId) return false;
  const safeId = sanitizeFirestoreId(r.id);
  const amount = Number(r.amount);
  if (!Number.isFinite(amount) || amount < 1) return false;
  try {
    const ref = doc(db, 'cloud_coin_recharges', safeId);
    if (!isVerifiedOwnerAdmin()) {
      const ex = await getDoc(ref).catch(() => null);
      if (ex && ex.exists()) return true;
    }
    const compressedShot = await compressDataUrlForFirestore(r.paymentScreenshot, 220000);
    await setDoc(ref, {
      id: safeId,
      userId: sanitizeFirestoreId(r.userId),
      userName: clampString(r.userName, 120),
      userPhone: clampString(r.userPhone, 24),
      packId: clampString(r.packId, 64),
      coins: nonNegativeNumber(r.coins, 0),
      bonusCoins: nonNegativeNumber(r.bonusCoins, 0),
      amount,
      paymentUtr: clampString(r.paymentUtr, 64),
      ...(compressedShot ? { paymentScreenshot: compressedShot } : {}),
      status: r.status === 'approved' || r.status === 'rejected' ? r.status : 'pending',
      createdAt: clampString(r.createdAt, 64) || new Date().toISOString(),
      processedAt: clampString(r.processedAt, 64),
      rejectionReason: clampString(r.rejectionReason, 240),
    });
    return true;
  } catch {
    return false;
  }
}

export async function pushGiftCardToCloud(g: any): Promise<boolean> {
  if (!g || !g.id || !g.userId) return false;
  const safeId = sanitizeFirestoreId(g.id);
  const coinsSpent = Number(g.coinsSpent);
  if (!Number.isFinite(coinsSpent) || coinsSpent < 10) return false;
  try {
    const ref = doc(db, 'cloud_gift_cards', safeId);
    if (!isVerifiedOwnerAdmin()) {
      const ex = await getDoc(ref).catch(() => null);
      if (ex && ex.exists()) return true;
    }
    await setDoc(ref, {
      id: safeId,
      userId: sanitizeFirestoreId(g.userId),
      userName: clampString(g.userName, 120),
      userPhone: clampString(g.userPhone, 24),
      catalogId: sanitizeFirestoreId(g.catalogId || 'gift'),
      brand: clampString(g.brand, 64),
      title: clampString(g.title, 120),
      denomination: nonNegativeNumber(g.denomination, 0),
      coinsSpent,
      status: g.status === 'fulfilled' || g.status === 'rejected' ? g.status : 'pending_fulfillment',
      voucherCode: clampString(g.voucherCode, 128),
      voucherPin: clampString(g.voucherPin, 64),
      rejectionReason: clampString(g.rejectionReason, 200),
      requestedAt: clampString(g.requestedAt, 64) || new Date().toISOString(),
      fulfilledAt: clampString(g.fulfilledAt, 64),
    });
    return true;
  } catch {
    return false;
  }
}

export async function pushComplaintToCloud(c: any): Promise<boolean> {
  if (!c || !c.id || !c.userId) return false;
  const safeId = sanitizeFirestoreId(c.id);
  try {
    const ref = doc(db, 'cloud_complaints', safeId);
    if (!isVerifiedOwnerAdmin()) {
      const ex = await getDoc(ref).catch(() => null);
      if (ex && ex.exists()) return true;
    }
    const compressedShot = await compressDataUrlForFirestore(c.proofScreenshot, 220000);
    await setDoc(ref, {
      id: safeId,
      userId: sanitizeFirestoreId(c.userId),
      userName: clampString(c.userName, 120),
      userPhone: clampString(c.userPhone, 24),
      userRoll: clampString(c.userRoll, 64),
      category: clampString(c.category, 64) || 'other',
      categoryLabel: clampString(c.categoryLabel, 120),
      subject: clampString(c.subject, 160) || 'Support Ticket',
      description: clampString(c.description, 2000) || 'Support request',
      ...(compressedShot ? { proofScreenshot: compressedShot } : {}),
      status:
        c.status === 'in_progress' || c.status === 'resolved' || c.status === 'rejected'
          ? c.status
          : 'open',
      adminResponse: clampString(c.adminResponse, 1000),
      adminResolvedBy: clampString(c.adminResolvedBy, 120),
      refundCoins: nonNegativeNumber(c.refundCoins, 0),
      createdAt: clampString(c.createdAt, 64) || new Date().toISOString(),
      updatedAt: clampString(c.updatedAt, 64) || new Date().toISOString(),
      resolvedAt: clampString(c.resolvedAt, 64),
    });
    return true;
  } catch {
    return false;
  }
}

export async function pushContactMessageToCloud(m: any): Promise<boolean> {
  if (!m || !m.id || !m.name) return false;
  const safeId = sanitizeFirestoreId(m.id);
  try {
    const ref = doc(db, 'cloud_contact_messages', safeId);
    if (!isVerifiedOwnerAdmin()) {
      const ex = await getDoc(ref).catch(() => null);
      if (ex && ex.exists()) return true;
    }
    await setDoc(ref, {
      id: safeId,
      name: clampString(m.name, 120) || 'Visitor',
      email: clampString(m.email, 150),
      phone: clampString(m.phone, 24),
      telegramUsername: clampString(m.telegramUsername, 64),
      subject: clampString(m.subject, 160) || 'Inquiry',
      message: clampString(m.message, 2000) || 'Hello',
      createdAt: clampString(m.createdAt, 64) || new Date().toISOString(),
      status: m.status === 'read' || m.status === 'replied' ? m.status : 'unread',
      adminReply: clampString(m.adminReply, 1000),
    });
    return true;
  } catch {
    return false;
  }
}

export async function pushReferralToCloud(r: any): Promise<boolean> {
  if (!r || !r.id || !r.sponsorUserId || !r.downlineUserId) return false;
  const safeId = sanitizeFirestoreId(r.id);
  try {
    const ref = doc(db, 'cloud_referrals', safeId);
    if (!isVerifiedOwnerAdmin()) {
      const ex = await getDoc(ref).catch(() => null);
      if (ex && ex.exists()) return true;
    }
    await setDoc(ref, {
      id: safeId,
      sponsorUserId: sanitizeFirestoreId(r.sponsorUserId),
      downlineUserId: sanitizeFirestoreId(r.downlineUserId),
      downlineName: clampString(r.downlineName, 120),
      downlinePhone: clampString(r.downlinePhone, 24),
      serviceCode: clampString(r.serviceCode, 24),
      joiningFee: nonNegativeNumber(r.joiningFee, 0),
      commissionAmount: nonNegativeNumber(r.commissionAmount, 0),
      status: r.status === 'credited' || r.status === 'rejected' ? r.status : 'pending',
      date: clampString(r.date, 64) || new Date().toISOString(),
    });
    return true;
  } catch {
    return false;
  }
}

export interface AdminCloudQueuesBundle {
  payouts: any[];
  coinRecharges: any[];
  giftCards: any[];
  complaints: any[];
  contactMessages: any[];
  referrals: any[];
  platformConfig?: {
    settings?: any;
    services?: any[];
    homeSliderPhotos?: any[];
    updatedAt?: string;
  } | null;
}

export async function fetchAllCloudQueuesForAdmin(
  forceServer = false
): Promise<AdminCloudQueuesBundle | null> {
  if (!isVerifiedOwnerAdmin()) return null;
  try {
    const [payoutsSnap, rechargesSnap, giftSnap, complaintsSnap, messagesSnap, referralsSnap] =
      await Promise.all([
        fetchCollectionDocsForAdmin('cloud_payouts', forceServer).catch(() => null),
        fetchCollectionDocsForAdmin('cloud_coin_recharges', forceServer).catch(() => null),
        fetchCollectionDocsForAdmin('cloud_gift_cards', forceServer).catch(() => null),
        fetchCollectionDocsForAdmin('cloud_complaints', forceServer).catch(() => null),
        fetchCollectionDocsForAdmin('cloud_contact_messages', forceServer).catch(() => null),
        fetchCollectionDocsForAdmin('cloud_referrals', forceServer).catch(() => null),
      ]);
    const cfg = await fetchPlatformConfigFromFirestore(forceServer).catch(() => null);
    return {
      payouts: payoutsSnap ? payoutsSnap.docs.map((d) => d.data()) : [],
      coinRecharges: rechargesSnap ? rechargesSnap.docs.map((d) => d.data()) : [],
      giftCards: giftSnap ? giftSnap.docs.map((d) => d.data()) : [],
      complaints: complaintsSnap ? complaintsSnap.docs.map((d) => d.data()) : [],
      contactMessages: messagesSnap ? messagesSnap.docs.map((d) => d.data()) : [],
      referrals: referralsSnap ? referralsSnap.docs.map((d) => d.data()) : [],
      platformConfig: cfg,
    };
  } catch {
    return null;
  }
}

export function subscribeToAdminCloudQueues(callbacks: {
  onQueuesUpdate: (partial: Partial<AdminCloudQueuesBundle>) => void;
  onError?: (error: unknown) => void;
}): Unsubscribe {
  if (!isVerifiedOwnerAdmin()) return () => {};
  const unsubs: Unsubscribe[] = [];

  const bindCol = (colName: string, key: keyof AdminCloudQueuesBundle) => {
    try {
      const unsub = onSnapshot(
        collection(db, colName),
        (snap) => {
          callbacks.onQueuesUpdate({ [key]: snap.docs.map((d) => d.data()) } as Partial<AdminCloudQueuesBundle>);
        },
        (err) => callbacks.onError?.(err)
      );
      unsubs.push(unsub);
    } catch {
      // non-fatal
    }
  };

  bindCol('cloud_payouts', 'payouts');
  bindCol('cloud_coin_recharges', 'coinRecharges');
  bindCol('cloud_gift_cards', 'giftCards');
  bindCol('cloud_complaints', 'complaints');
  bindCol('cloud_contact_messages', 'contactMessages');
  bindCol('cloud_referrals', 'referrals');

  return () => {
    unsubs.forEach((u) => {
      try {
        u();
      } catch {}
    });
  };
}

export async function syncUserToFirestore(userData: any, _forceSync = false): Promise<boolean> {
  if (!userData || (!userData.userId && !userData.id)) return false;

  // Keep zero-PII identity locks, public sponsor lookup & multi-device credential vault synced without Google Auth
  void pushRegistrationToCloudBridge(userData);
  void pushPublicSponsorToCloud(userData);
  return true;
}

export async function fetchPublicProfilesFromFirestore() {
  try {
    const snap = await getDocs(query(collection(db, 'public_sponsors'), limit(100)));
    return snap.docs.map((d) => d.data());
  } catch {
    return [];
  }
}

function buildPublicDirectoryPlayersList(users: any[]) {
  return (users || [])
    .filter((u) => u && (u.userId || u.id))
    .slice(0, 500)
    .map((u) => ({
      userId: clampString(u.userId || u.id, 64),
      gamingId: clampString(u.gamingId || u.userId || '', 64),
      username: safeUsernameForFirestore(u.username),
      fullName: clampString(u.fullName, 120) || 'ESP Member',
      avatar: safeAvatarForFirestore(u.avatar),
      coverPhoto: safeAvatarForFirestore(u.coverPhoto),
      gameLevel: nonNegativeNumber(u.gameLevel, 1),
      gameXp: nonNegativeNumber(u.gameXp, 0),
      coins: nonNegativeNumber(u.coins, 0),
      charms: nonNegativeNumber(u.charms, 0),
      vipTier:
        u.vipTier === 'silver' || u.vipTier === 'gold' || u.vipTier === 'diamond' ? u.vipTier : 'none',
      vipTitle: clampString(u.vipTitle, 64),
      frameType: clampString(u.frameType, 64) || 'standard',
      roomAddress: clampString(u.roomAddress || u.personalRoomId, 24),
      personalRoomId: clampString(u.personalRoomId || u.roomAddress, 24),
      isVipRoom: Boolean(u.isVipRoom),
      vipRoomLabel: clampString(u.vipRoomLabel, 64),
      houseName: clampString(u.houseName, 120),
      clanName: clampString(u.clanName, 100),
      clanRole: clampString(u.clanRole, 64),
      chosenServiceCode: clampString(u.chosenServiceCode, 24),
      chosenServiceName: clampString(u.chosenServiceName, 120),
      accountType: u.accountType === 'gamer' ? 'gamer' : 'business',
      status: u.status === 'active' || u.status === 'rejected' ? u.status : 'pending',
      friendsCount: Array.isArray(u.friendsList) ? u.friendsList.length : nonNegativeNumber(u.friendsCount, 0),
      totalGamesPlayed: nonNegativeNumber(u.totalGamesPlayed, 0),
      totalGamesWon: nonNegativeNumber(u.totalGamesWon, 0),
      bio: clampString(u.bio, 240),
      location: clampString(u.location, 100),
      gender: clampString(u.gender, 24),
    }));
}

function buildPublicDirectoryRoomsList(rooms: any[]) {
  return (rooms || [])
    .filter((r) => r && (r.id || r.roomAddress))
    .slice(0, 500)
    .map((r) => ({
      id: clampString(r.id || r.roomAddress, 64),
      roomAddress: clampString(r.roomAddress || r.id, 24),
      title: clampString(r.title, 160) || `Room #${r.roomAddress || '10001'}`,
      topic: clampString(r.topic, 160),
      category: clampString(r.category, 32),
      hostUserId: clampString(r.hostUserId, 64),
      hostName: clampString(r.hostName, 120),
      isVipRoom: Boolean(r.isVipRoom),
      vipRoomLabel: clampString(r.vipRoomLabel, 64),
      roomTier: clampString(r.roomTier, 32) || 'normal',
      roomCharms: nonNegativeNumber(r.roomCharms, 0),
    }));
}

export async function pushPublicDirectoryToFirestore(users: any[], rooms?: any[]): Promise<boolean> {
  if (!isVerifiedOwnerAdmin()) return false;
  try {
    const payload = {
      configId: 'public_directory',
      players: buildPublicDirectoryPlayersList(users),
      ...(Array.isArray(rooms) ? { rooms: buildPublicDirectoryRoomsList(rooms) } : {}),
      updatedAt: new Date().toISOString(),
      updatedBy: 'esp-admin',
    };
    await setDoc(doc(db, 'platform_config', 'public_directory'), payload, { merge: true });
    return true;
  } catch (err) {
    console.warn('pushPublicDirectoryToFirestore failed:', err);
    return false;
  }
}

export async function fetchPublicDirectoryFromFirestore(forceServer = false): Promise<{
  players: any[];
  rooms: any[];
  updatedAt?: string;
} | null> {
  try {
    const ref = doc(db, 'platform_config', 'public_directory');
    let snap;
    if (forceServer) {
      try {
        snap = await getDocFromServer(ref);
      } catch {
        snap = await getDoc(ref);
      }
    } else {
      snap = await getDoc(ref);
    }
    if (!snap.exists()) return null;
    const d = snap.data();
    return {
      players: Array.isArray(d?.players) ? d.players : [],
      rooms: Array.isArray(d?.rooms) ? d.rooms : [],
      updatedAt: d?.updatedAt,
    };
  } catch {
    return null;
  }
}

export async function syncAdminDatasetToFirestore(dataset: {
  users: any[];
  payouts?: any[];
  coinRecharges?: any[];
  giftCards?: any[];
  complaints?: any[];
  contactMessages?: any[];
  referrals?: any[];
  planUpgrades?: any[];
  coinTransactions?: any[];
  giftHistory?: any[];
  gamePlayHistory?: any[];
  rooms?: any[];
  settings?: any;
  services?: any[];
  homeSliderPhotos?: any[];
}): Promise<{ syncedUsers: number; syncedPayouts: number; syncedGiftCards: number }> {
  let syncedUsers = 0;
  const adminOk = isVerifiedOwnerAdmin();

  const coinTxByUser = new Map<string, any[]>();
  for (const tx of dataset.coinTransactions || []) {
    if (!tx?.userId) continue;
    const key = String(tx.userId).toLowerCase();
    const list = coinTxByUser.get(key) || [];
    list.push(tx);
    coinTxByUser.set(key, list);
  }

  const giftsByUser = new Map<string, any[]>();
  for (const g of dataset.giftHistory || []) {
    if (g?.senderId) {
      const k1 = String(g.senderId).toLowerCase();
      const l1 = giftsByUser.get(k1) || [];
      l1.push(g);
      giftsByUser.set(k1, l1);
    }
    if (g?.recipientId && String(g.recipientId).toLowerCase() !== String(g.senderId || '').toLowerCase()) {
      const k2 = String(g.recipientId).toLowerCase();
      const l2 = giftsByUser.get(k2) || [];
      l2.push(g);
      giftsByUser.set(k2, l2);
    }
  }

  const playsByUser = new Map<string, any[]>();
  for (const p of dataset.gamePlayHistory || []) {
    if (!p?.userId) continue;
    const key = String(p.userId).toLowerCase();
    const list = playsByUser.get(key) || [];
    list.push(p);
    playsByUser.set(key, list);
  }

  for (const u of dataset.users || []) {
    try {
      await registerIdentityLocksInCloud(u);
      await pushPublicSponsorToCloud(u);
      if (adminOk) {
        const lockKeys = await computeIdentityLockKeys(u);
        const regPayload = buildCloudRegistrationDoc(u, u.registeredFromHost, '', lockKeys);
        await setDoc(doc(db, 'cloud_registrations', regPayload.userId), regPayload, { merge: true }).catch(() => {});
      }
      if (u.password) {
        await pushDeviceSyncVault(u, u.password);
        const uidKey = String(u.userId || '').toLowerCase();
        await pushHistoryVault(
          u,
          {
            coinTransactions: coinTxByUser.get(uidKey) || [],
            giftHistory: giftsByUser.get(uidKey) || [],
            gamePlayHistory: playsByUser.get(uidKey) || [],
            joinedRooms: Array.isArray(u.joinedRooms) ? u.joinedRooms : [],
          },
          u.password
        );
      }
      if (Array.isArray(u.joinedRooms)) {
        for (const r of u.joinedRooms.slice(0, 20)) {
          await pushJoinedRoomToCloud(u.userId, r).catch(() => {});
        }
      }
      syncedUsers++;
    } catch {
      // ignore per-record failure
    }
  }

  for (const tx of (dataset.coinTransactions || []).slice(0, 120)) {
    await pushCoinTransactionToCloud(tx).catch(() => {});
  }
  for (const g of (dataset.giftHistory || []).slice(0, 120)) {
    await pushGiftHistoryToCloud(g).catch(() => {});
  }
  for (const p of (dataset.gamePlayHistory || []).slice(0, 120)) {
    await pushGamePlayToCloud(p).catch(() => {});
  }

  for (const upg of dataset.planUpgrades || []) {
    await pushPlanUpgradeToCloud(upg).catch(() => {});
  }
  for (const p of dataset.payouts || []) {
    await pushPayoutToCloud(p).catch(() => {});
  }
  for (const g of dataset.giftCards || []) {
    await pushGiftCardToCloud(g).catch(() => {});
  }
  for (const cr of dataset.coinRecharges || []) {
    await pushCoinRechargeToCloud(cr).catch(() => {});
  }
  for (const cmp of dataset.complaints || []) {
    await pushComplaintToCloud(cmp).catch(() => {});
  }
  for (const msg of dataset.contactMessages || []) {
    await pushContactMessageToCloud(msg).catch(() => {});
  }
  for (const rf of dataset.referrals || []) {
    await pushReferralToCloud(rf).catch(() => {});
  }

  if (adminOk) {
    await pushPublicDirectoryToFirestore(dataset.users || [], dataset.rooms).catch(() => false);
    if (dataset.settings || dataset.services || dataset.homeSliderPhotos) {
      await pushPlatformConfigToFirestore(dataset.settings, dataset.services, dataset.homeSliderPhotos).catch(() => false);
    }
  }

  return { syncedUsers, syncedPayouts: 0, syncedGiftCards: 0 };
}
