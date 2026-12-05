import type {
  PlatformSettings,
  ServiceItem,
  UserProfile,
  ReferralRecord,
  WalletTransaction,
  PayoutRequest,
  NotificationItem,
  Moment,
  MomentComment,
  ChatRoom,
  ClubChatMessage,
  UserContact,
  UserComplaint,
  GamePlayRecord,
  CoinTransactionRecord,
  ProfileAuditRecord,
  OnlineActivitySession,
  HomeSliderPhoto,
  ContactMessage,
  GiftCardVoucher,
  GiftCardRedemption,
  NwiTreeRecord,
  PlanUpgradeRequest,
  RealTaskStatus,
  DailyGameHubData,
  EspFamily,
  GiftHistoryRecord,
  RoomAtmosphereEffect,
  RoomPacketDrop,
  DirectMessageRecord,
  UserWorkspaceState,
  UserSession,
  AdminSession,
  JoinedRoomRecord,
  PerGameStatSummary,
  UserGamingSummary,
  UserCompleteProfileBundle,
  FriendsHubPayload,
} from '../types/index.ts';
import type { VoiceRoomTierId } from '../config/espSocialCatalog.ts';
import type { TaskEventType, VipTierId } from '../config/economy.ts';
import { handleStaticApiRequest, applyStaticCloudConfig, applyStaticPublicDirectory } from './staticFallback.ts';
import {
  checkIdentityLocksInCloud,
  lookupUserIdByLockInCloud,
  reserveUniqueRegistrationIdsInCloud,
  pushDeviceSyncVault,
  pullUserFromDeviceVault,
  pushHistoryVault,
  pullHistoryVault,
  pushCoinTransactionToCloud,
  pushGiftHistoryToCloud,
  pushGamePlayToCloud,
  pushJoinedRoomToCloud,
  fetchCloudUserActivityForAdmin,
  pushRegistrationToCloudBridge,
  syncUserToFirestore,
  pushPlanUpgradeToCloud,
  pushPlatformConfigToFirestore,
  fetchPlatformConfigFromFirestore,
  fetchPublicDirectoryFromFirestore,
  updateUserStatusInFirestore,
  pushPublicSponsorToCloud,
  fetchPublicSponsorFromCloud,
  pushPayoutToCloud,
  pushCoinRechargeToCloud,
  pushGiftCardToCloud,
  pushComplaintToCloud,
  pushContactMessageToCloud,
  pushReferralToCloud,
  pushGiftToRecipientCloudInbox,
  pullRecipientGiftInboxFromCloud,
  fetchPublicIntakeKeyFromCloud,
  restoreAdminDirectoryFromCloud,
  pullSealedRegistrationsForAdmin,
  sha256HexSync,
} from './firebase.ts';

export const DEFAULT_CLOUD_BACKEND_URL =
  'https://ais-pre-b42wskkbqp347btvu3rkyx-396064223583.asia-northeast1.run.app';
const BACKEND_URL_OVERRIDE_KEY = 'esp_backend_url_override';
const PENDING_REG_SYNC_KEY = 'esp_pending_reg_sync_v1';

export interface PendingRegistrationSync {
  id: string;
  formData: any;
  createdAt: string;
  lastAttemptAt?: string;
  errorMessage?: string;
  serverSynced: boolean;
  cloudSynced: boolean;
  partialUser?: Partial<UserProfile>;
}

let sameOriginStaticDetected =
  typeof window !== 'undefined' &&
  (window.location.hostname.endsWith('.github.io') ||
    window.location.protocol === 'file:');

let remoteCloudOffline = false;

function isKnownDynamicServerHost(): boolean {
  if (typeof window === 'undefined') return true;
  const host = window.location.hostname.toLowerCase();
  return (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.endsWith('.run.app')
  );
}

export function resolveRemoteBackendUrl(): string {
  try {
    const override =
      typeof localStorage !== 'undefined'
        ? (localStorage.getItem(BACKEND_URL_OVERRIDE_KEY) || '').trim()
        : '';
    if (override) return override.replace(/\/+$/, '');
  } catch {}
  const envUrl = String((import.meta as any)?.env?.VITE_API_BASE_URL || '').trim();
  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    return envUrl.replace(/\/+$/, '');
  }
  return DEFAULT_CLOUD_BACKEND_URL;
}

export function resolveApiBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  try {
    const override = (localStorage.getItem(BACKEND_URL_OVERRIDE_KEY) || '').trim();
    if (override) return override.replace(/\/+$/, '');
  } catch {}
  if (sameOriginStaticDetected || !isKnownDynamicServerHost()) {
    return resolveRemoteBackendUrl();
  }
  return '';
}

export function resolveWsBaseUrl(): string {
  if (typeof window === 'undefined') return '';
  const envWs = String((import.meta as any)?.env?.VITE_WS_BASE_URL || '').trim();
  if ((sameOriginStaticDetected || !isKnownDynamicServerHost()) && envWs && /^wss?:\/\//i.test(envWs)) {
    return envWs.replace(/\/+$/, '');
  }
  const apiBase = resolveApiBaseUrl();
  if (apiBase) {
    return apiBase.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:').replace(/\/+$/, '');
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}`;
}

function rewriteApiInput(input: string, base: string): string {
  if (!base || !input.startsWith('/')) return input;
  return `${base}${input}`;
}

function makeJsonResponse(data: any, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function withSessionHeader(init?: RequestInit): RequestInit {
  const token = safeGetStorageItem(SESSION_TOKEN_KEY);
  const adminToken = safeGetStorageItem(ADMIN_SESSION_TOKEN_KEY);
  const adminId = inMemoryAdminId;
  const headers = new Headers(init?.headers || {});
  if (token && !headers.has('x-session-token')) {
    headers.set('x-session-token', token);
  }
  if (adminToken && !headers.has('x-admin-token')) {
    headers.set('x-admin-token', adminToken);
  }
  if (adminId && !headers.has('x-admin-id')) {
    headers.set('x-admin-id', adminId);
  }
  return {
    ...(init || {}),
    headers,
  };
}

async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  const remoteBase = resolveRemoteBackendUrl();
  const shouldTrySameOriginFirst = !sameOriginStaticDetected && typeof window !== 'undefined';
  const requestInit = withSessionHeader(init);

  if (shouldTrySameOriginFirst) {
    try {
      const res = await window.fetch(input, requestInit);
      const ct = res.headers.get('content-type') || '';
      if (ct.includes('application/json')) {
        return res;
      }
      if (res.status === 404 || res.status === 405 || !ct.includes('application/json')) {
        sameOriginStaticDetected = true;
      }
    } catch {
      if (!isKnownDynamicServerHost()) {
        sameOriginStaticDetected = true;
      }
    }
  }

  // Forward /api/* requests from playesp.github.io or any custom domain to the shared live backend
  if (!remoteCloudOffline && remoteBase) {
    try {
      const targetUrl = rewriteApiInput(input, remoteBase);
      const remoteRes = await window.fetch(targetUrl, {
        ...requestInit,
        mode: 'cors',
      });
      const rct = remoteRes.headers.get('content-type') || '';
      if (rct.includes('application/json')) {
        return remoteRes;
      }
      if (!isKnownDynamicServerHost() && (remoteRes.status >= 400 || !rct.includes('application/json'))) {
        remoteCloudOffline = true;
      }
    } catch {
      // If external static host hits CORS/302 cookie-check block, short-circuit to Firestore + static fallback
      if (!isKnownDynamicServerHost()) {
        remoteCloudOffline = true;
      }
    }
  }

  // Offline / Local emergency fallback (never triggered while shared server responds)
  try {
    return makeJsonResponse(handleStaticApiRequest(input, requestInit));
  } catch {
    throw new Error('Network error');
  }
}

const SESSION_USER_KEY = 'esp_session_user';
const SESSION_TOKEN_KEY = 'esp_session_token';
const USERS_BACKUP_KEY = 'esp_users_backup_v1';
const SESSION_ADMIN_KEY = 'esp_admin_logged';
const ADMIN_PASS_KEY = 'esp_admin_pass';
const ADMIN_ID_KEY = 'esp_admin_id';
const ADMIN_SESSION_TOKEN_KEY = 'esp_admin_session_token';
const CLIENT_DEVICE_ID_KEY = 'esp_device_id';

const inMemoryVaultSecrets = new Map<string, string>();
let inMemoryAdminPass = '';
let inMemoryAdminId = '';

function rememberVaultSecret(userId: string | undefined, secret?: string) {
  if (!userId || !secret) return;
  const clean = String(secret).trim();
  if (!clean || clean.startsWith('$scrypt$') || clean.startsWith('$static$')) return;
  inMemoryVaultSecrets.set(userId.toLowerCase(), clean);
}

function sanitizeUserForClientStorage(user: UserProfile): UserProfile {
  const {
    password: _pw,
    passwordHash: _pwh,
    terminatedTokens: _tt,
    initialFormData: _init,
    paymentScreenshot: _shot,
    ...safeUser
  } = user as any;
  return safeUser as UserProfile;
}

function buildIdentityLookupHashes(email?: string, phone?: string): string[] {
  const hashes = new Set<string>();
  const cleanEmail = String(email || '').trim().toLowerCase();
  if (cleanEmail && cleanEmail.includes('@') && !cleanEmail.endsWith('@espgaming.club')) {
    hashes.add(sha256HexSync(`esp_id_lookup_v1|e|${cleanEmail}`));
  }
  const phoneTail = normalizePhoneTail(phone || '');
  if (phoneTail && phoneTail !== '0000000000' && phoneTail.length === 10) {
    hashes.add(sha256HexSync(`esp_id_lookup_v1|p|${phoneTail}`));
  }
  return Array.from(hashes);
}

function redactUserForLocalBackup(user: UserProfile): UserProfile {
  const safe = sanitizeUserForClientStorage(user) as any;
  const existingHashes = Array.isArray(safe.identityHashes) ? safe.identityHashes : [];
  const computedHashes = buildIdentityLookupHashes(user.email, user.phone);
  const mergedHashes = Array.from(new Set([...existingHashes, ...computedHashes]));
  delete safe.phone;
  delete safe.email;
  delete safe.fullAddress;
  delete safe.paymentAddress;
  delete safe.payoutUpiId;
  delete safe.paymentUtr;
  delete safe.activeSessions;
  safe.identityHashes = mergedHashes;
  return safe as UserProfile;
}

function readPendingRegQueue(): PendingRegistrationSync[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PENDING_REG_SYNC_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writePendingRegQueue(list: PendingRegistrationSync[]) {
  if (typeof window === 'undefined') return;
  try {
    if (!list.length) {
      localStorage.removeItem(PENDING_REG_SYNC_KEY);
    } else {
      localStorage.setItem(PENDING_REG_SYNC_KEY, JSON.stringify(list.slice(0, 20)));
    }
  } catch {}
}

function upsertPendingRegSync(entry: PendingRegistrationSync) {
  const queue = readPendingRegQueue();
  const idx = queue.findIndex(item => item.id === entry.id);
  if (idx >= 0) {
    queue[idx] = entry;
  } else {
    queue.unshift(entry);
  }
  writePendingRegQueue(queue);
}

function removePendingRegSync(id: string) {
  const queue = readPendingRegQueue().filter(item => item.id !== id);
  writePendingRegQueue(queue);
}

function safeGetStorageItem(key: string): string {
  try {
    return typeof localStorage !== 'undefined' ? localStorage.getItem(key) || '' : '';
  } catch {
    return '';
  }
}

export function getOrCreateClientDeviceId(): string {
  if (typeof window === 'undefined') return 'dev-ssr';
  try {
    let id = localStorage.getItem(CLIENT_DEVICE_ID_KEY) || '';
    if (!id) {
      id = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(CLIENT_DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return `dev_${Date.now().toString(36)}`;
  }
}

function normalizePhoneTail(raw: string): string {
  const digits = String(raw || '').replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : digits;
}

function matchesBackupIdentifier(u: any, rawIdentifier: string): boolean {
  if (!u) return false;
  const clean = String(rawIdentifier || '').trim().toLowerCase();
  if (!clean) return false;
  const cleanNoSpaces = clean.replace(/\s+/g, '');
  const cleanHandle = clean.replace(/^@+/, '').replace(/[^a-z0-9]/g, '');
  const inputDigits = normalizePhoneTail(clean);
  const uid = String(u.userId || '').trim().toLowerCase();
  const gid = String(u.gamingId || '').trim().toLowerCase();
  const uname = String(u.username || '').trim().replace(/^@+/, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const email = String(u.email || '').trim().toLowerCase();
  const phone = String(u.phone || '').trim().toLowerCase();
  const phoneDigits = normalizePhoneTail(phone);
  const storedHashes: string[] = Array.isArray(u.identityHashes) ? u.identityHashes : [];
  const emailLookupHash = clean.includes('@') ? sha256HexSync(`esp_id_lookup_v1|e|${clean}`) : '';
  const phoneLookupHash = inputDigits.length === 10 ? sha256HexSync(`esp_id_lookup_v1|p|${inputDigits}`) : '';

  return (
    uid === clean ||
    (uname !== '' && cleanHandle !== '' && uname === cleanHandle) ||
    (cleanNoSpaces.length >= 3 && uid.replace(/\s+/g, '') === cleanNoSpaces) ||
    (gid !== '' && (gid === clean || (cleanNoSpaces.length >= 3 && gid.replace(/\s+/g, '') === cleanNoSpaces))) ||
    (email !== '' && email === clean) ||
    (phone !== '' && phone === clean) ||
    (inputDigits.length === 10 && phoneDigits.length === 10 && phoneDigits === inputDigits) ||
    (emailLookupHash !== '' && storedHashes.includes(emailLookupHash)) ||
    (phoneLookupHash !== '' && storedHashes.includes(phoneLookupHash))
  );
}

function readAllLocalBackupUsers(): UserProfile[] {
  if (typeof window === 'undefined') return [];
  const results: UserProfile[] = [];
  const seen = new Set<string>();
  const addIfUnique = (u: any) => {
    if (!u || !u.userId) return;
    const key = String(u.userId).toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    results.push(u as UserProfile);
  };
  try {
    const rawBackup = localStorage.getItem(USERS_BACKUP_KEY);
    if (rawBackup) {
      const arr = JSON.parse(rawBackup);
      if (Array.isArray(arr)) arr.forEach(addIfUnique);
    }
  } catch {}
  try {
    for (const dbKey of ['esp_static_db_v2', 'esp_static_db']) {
      const rawDb = localStorage.getItem(dbKey);
      if (!rawDb) continue;
      const parsed = JSON.parse(rawDb);
      if (Array.isArray(parsed?.users)) parsed.users.forEach(addIfUnique);
    }
  } catch {}
  try {
    const cur = localStorage.getItem(SESSION_USER_KEY);
    if (cur) addIfUnique(JSON.parse(cur));
  } catch {}
  return results;
}

function saveUserToLocalBackup(user: UserProfile, overridePassword?: string) {
  if (typeof window === 'undefined' || !user?.userId) return;
  try {
    rememberVaultSecret(user.userId, overridePassword || user.password);
    const raw = localStorage.getItem(USERS_BACKUP_KEY);
    const list: UserProfile[] = raw ? JSON.parse(raw) : [];
    const safeList = Array.isArray(list) ? list : [];
    const idx = safeList.findIndex(
      u => (u.userId || '').toLowerCase() === user.userId.toLowerCase()
    );
    const merged = redactUserForLocalBackup(user);
    if (idx >= 0) {
      safeList[idx] = merged;
    } else {
      safeList.unshift(merged);
    }
    localStorage.setItem(USERS_BACKUP_KEY, JSON.stringify(safeList.slice(0, 100)));
  } catch {
    // ignore storage quota
  }
}

function removeUserFromLocalBackup(userId: string) {
  if (typeof window === 'undefined' || !userId) return;
  try {
    const raw = localStorage.getItem(USERS_BACKUP_KEY);
    if (!raw) return;
    const list: UserProfile[] = JSON.parse(raw);
    if (!Array.isArray(list)) return;
    const next = list.filter(u => (u.userId || '').toLowerCase() !== userId.toLowerCase());
    localStorage.setItem(USERS_BACKUP_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
}

export function detectClientDevice(): {
  deviceId: string;
  deviceType: 'mobile' | 'desktop' | 'tablet' | 'unknown';
  deviceName: string;
  browser: string;
  os: string;
} {
  const deviceId = getOrCreateClientDeviceId();
  if (typeof window === 'undefined' || !navigator) {
    return { deviceId, deviceType: 'desktop', deviceName: 'Web Device', browser: 'Browser', os: 'Web' };
  }

  const ua = navigator.userAgent.toLowerCase();
  const width = window.innerWidth;
  
  let deviceType: 'mobile' | 'desktop' | 'tablet' | 'unknown' = 'desktop';
  if (/ipad|tablet|(android(?!.*mobile))/i.test(ua) || (width >= 768 && width <= 1024 && 'ontouchstart' in window)) {
    deviceType = 'tablet';
  } else if (/mobile|iphone|ipod|android.*mobile|blackberry|iemobile|opera mini/i.test(ua) || width < 768) {
    deviceType = 'mobile';
  }

  let os = 'Unknown OS';
  if (/android/i.test(ua)) os = 'Android Mobile';
  else if (/iphone/i.test(ua)) os = 'Apple iPhone';
  else if (/ipad/i.test(ua)) os = 'Apple iPad';
  else if (/win/i.test(ua)) os = 'Windows PC';
  else if (/mac/i.test(ua)) os = 'macOS / Mac';
  else if (/linux/i.test(ua)) os = 'Linux PC';

  let browser = 'Browser';
  if (/edg/i.test(ua)) browser = 'Microsoft Edge';
  else if (/chrome/i.test(ua) && !/edg/i.test(ua)) browser = 'Google Chrome';
  else if (/safari/i.test(ua) && !/chrome/i.test(ua)) browser = 'Apple Safari';
  else if (/firefox/i.test(ua)) browser = 'Mozilla Firefox';
  else if (/opr|opera/i.test(ua)) browser = 'Opera';

  const deviceName = `${os} (${browser})`;
  return { deviceId, deviceType, deviceName, browser, os };
}

function resolvePasswordForUser(user: UserProfile, explicitPass?: string): string {
  const cleanExplicit = String(explicitPass || '').trim();
  if (cleanExplicit && !cleanExplicit.startsWith('$scrypt$') && !cleanExplicit.startsWith('$static$')) {
    rememberVaultSecret(user?.userId, cleanExplicit);
    return cleanExplicit;
  }
  const mem = user?.userId ? inMemoryVaultSecrets.get(user.userId.toLowerCase()) : undefined;
  if (mem) return mem;
  const userPw = String(user?.password || '').trim();
  if (userPw && !userPw.startsWith('$scrypt$') && !userPw.startsWith('$static$')) {
    rememberVaultSecret(user?.userId, userPw);
    return userPw;
  }
  const backups = readAllLocalBackupUsers();
  const matched = backups.find(b => (b.userId || '').toLowerCase() === (user.userId || '').toLowerCase());
  const bkPw = matched?.password ? String(matched.password).trim() : '';
  return bkPw && !bkPw.startsWith('$scrypt$') && !bkPw.startsWith('$static$') ? bkPw : '';
}

interface UserLedgerCache {
  coinTransactions: CoinTransactionRecord[];
  giftHistory: GiftHistoryRecord[];
  gamePlayHistory: GamePlayRecord[];
  joinedRooms: JoinedRoomRecord[];
}

function ledgerCacheKey(userId: string): string {
  return `esp_ledger_cache_${String(userId || '').trim().toLowerCase()}`;
}

function readLedgerCache(userId: string): UserLedgerCache {
  if (typeof window === 'undefined' || !userId) {
    return { coinTransactions: [], giftHistory: [], gamePlayHistory: [], joinedRooms: [] };
  }
  try {
    const raw = localStorage.getItem(ledgerCacheKey(userId));
    if (!raw) return { coinTransactions: [], giftHistory: [], gamePlayHistory: [], joinedRooms: [] };
    const parsed = JSON.parse(raw);
    return {
      coinTransactions: Array.isArray(parsed?.coinTransactions) ? parsed.coinTransactions : [],
      giftHistory: Array.isArray(parsed?.giftHistory) ? parsed.giftHistory : [],
      gamePlayHistory: Array.isArray(parsed?.gamePlayHistory) ? parsed.gamePlayHistory : [],
      joinedRooms: Array.isArray(parsed?.joinedRooms) ? parsed.joinedRooms : [],
    };
  } catch {
    return { coinTransactions: [], giftHistory: [], gamePlayHistory: [], joinedRooms: [] };
  }
}

function mergeUniqueRecords<T extends Record<string, any>>(
  primary: T[],
  secondary: T[],
  dateField: string,
  maxItems = 150
): T[] {
  const map = new Map<string, T>();
  for (const item of [...(primary || []), ...(secondary || [])]) {
    if (!item) continue;
    const rawKey = String(item.id || item.roomId || item.roomAddress || '').trim().toLowerCase();
    if (!rawKey) continue;
    const existing = map.get(rawKey);
    if (!existing) {
      map.set(rawKey, item);
    } else {
      const eVisits = Number(existing.visitCount || 0);
      const nVisits = Number(item.visitCount || 0);
      const eTime = Date.parse(String(existing[dateField] || '')) || 0;
      const nTime = Date.parse(String(item[dateField] || '')) || 0;
      if (nVisits > eVisits || nTime >= eTime) {
        map.set(rawKey, {
          ...existing,
          ...item,
          ...(Math.max(eVisits, nVisits) > 0 ? { visitCount: Math.max(eVisits, nVisits) } : {}),
        });
      }
    }
  }
  return Array.from(map.values())
    .sort((a, b) => (Date.parse(String(b[dateField] || '')) || 0) - (Date.parse(String(a[dateField] || '')) || 0))
    .slice(0, maxItems);
}

function upsertLedgerCache(
  userId: string,
  extras?: Partial<UserLedgerCache>
): UserLedgerCache {
  const current = readLedgerCache(userId);
  const next: UserLedgerCache = {
    coinTransactions: mergeUniqueRecords(
      extras?.coinTransactions || [],
      current.coinTransactions,
      'timestamp',
      150
    ),
    giftHistory: mergeUniqueRecords(
      extras?.giftHistory || [],
      current.giftHistory,
      'createdAt',
      150
    ),
    gamePlayHistory: mergeUniqueRecords(
      extras?.gamePlayHistory || [],
      current.gamePlayHistory,
      'playedAt',
      150
    ),
    joinedRooms: mergeUniqueRecords(
      extras?.joinedRooms || [],
      current.joinedRooms,
      'lastVisitedAt',
      50
    ),
  };
  if (typeof window !== 'undefined' && userId) {
    try {
      localStorage.setItem(ledgerCacheKey(userId), JSON.stringify(next));
    } catch {
      // ignore quota error
    }
  }
  return next;
}

function computeClientGamingSummary(
  user: Partial<UserProfile>,
  playHistory: GamePlayRecord[]
): UserGamingSummary {
  const perGameMap = new Map<string, PerGameStatSummary>();
  let winsFromHistory = 0;
  let lossesFromHistory = 0;
  let drawsFromHistory = 0;
  let totalBetCoins = 0;
  let totalWonCoins = 0;

  for (const rec of playHistory) {
    const gameKey = (rec.gameId || rec.gameName || 'game').toLowerCase().trim();
    const existing = perGameMap.get(gameKey) || {
      gameId: rec.gameId || gameKey,
      gameName: rec.gameName || 'ESP Game',
      played: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      winRate: 0,
      totalBet: 0,
      totalWon: 0,
      netCoins: 0,
      lastPlayedAt: rec.playedAt,
    };
    const bet = Number(rec.betCoins || 0);
    const won = Number(rec.wonCoins || 0);
    const net = Number.isFinite(Number(rec.netChange)) ? Number(rec.netChange) : won - bet;
    const isWin = rec.result === 'win' || rec.result === 'reward' || (won > bet && rec.result !== 'loss');
    const isDraw = rec.result === 'draw';
    existing.played += 1;
    if (isWin) {
      existing.wins += 1;
      winsFromHistory += 1;
    } else if (isDraw) {
      existing.draws += 1;
      drawsFromHistory += 1;
    } else {
      existing.losses += 1;
      lossesFromHistory += 1;
    }
    existing.totalBet += bet;
    existing.totalWon += won;
    existing.netCoins += net;
    if (!existing.lastPlayedAt || Date.parse(rec.playedAt) > Date.parse(existing.lastPlayedAt)) {
      existing.lastPlayedAt = rec.playedAt;
    }
    existing.winRate = existing.played > 0 ? Math.round((existing.wins / existing.played) * 100) : 0;
    perGameMap.set(gameKey, existing);
    totalBetCoins += bet;
    totalWonCoins += won;
  }

  const perGameStats = Array.from(perGameMap.values()).sort(
    (a, b) => (b.wins * 3 + b.netCoins / 100) - (a.wins * 3 + a.netCoins / 100)
  );
  const totalPlayed = Math.max(Number(user.totalGamesPlayed || 0), playHistory.length);
  const wins = Math.max(Number(user.totalGamesWon || 0), winsFromHistory);
  const losses = Math.max(
    Number(user.totalGamesLost || 0),
    lossesFromHistory,
    Math.max(0, totalPlayed - wins - drawsFromHistory)
  );
  const winRate = totalPlayed > 0 ? Math.round((wins / totalPlayed) * 100) : 0;
  const bestGame = perGameStats.length > 0 ? perGameStats[0] : null;
  const finalWon = Math.max(Number(user.totalCoinsWon || 0), totalWonCoins);
  const finalSpent = Math.max(Number(user.totalCoinsSpent || 0), totalBetCoins);

  return {
    totalPlayed,
    wins,
    losses,
    draws: drawsFromHistory,
    winRate,
    totalCoinsWon: finalWon,
    totalCoinsBet: finalSpent,
    netCoins: finalWon - finalSpent,
    bestGame,
    perGameStats,
  };
}

async function syncUserAndHistoryToCloud(
  user: UserProfile,
  extras?: Partial<UserLedgerCache>,
  explicitPass?: string
): Promise<void> {
  if (!user || !user.userId) return;
  const pass = resolvePasswordForUser(user, explicitPass);
  const cache = upsertLedgerCache(user.userId, {
    ...extras,
    joinedRooms: extras?.joinedRooms || user.joinedRooms || [],
  });

  const tasks: Promise<unknown>[] = [];
  if (pass) {
    tasks.push(pushDeviceSyncVault(user, pass).catch(() => false));
    tasks.push(pushHistoryVault(user, cache, pass).catch(() => false));
  }
  for (const tx of extras?.coinTransactions || []) {
    if (tx?.id) tasks.push(pushCoinTransactionToCloud(tx).catch(() => false));
  }
  for (const gift of extras?.giftHistory || []) {
    if (gift?.id) tasks.push(pushGiftHistoryToCloud(gift).catch(() => false));
  }
  for (const play of extras?.gamePlayHistory || []) {
    if (play?.id) tasks.push(pushGamePlayToCloud(play).catch(() => false));
  }
  for (const room of extras?.joinedRooms || []) {
    if (room?.roomId || room?.roomAddress) {
      tasks.push(pushJoinedRoomToCloud(user.userId, room).catch(() => false));
    }
  }
  await Promise.allSettled(tasks);
}

function shouldAdoptCloudUserSnapshot(localUser: UserProfile, cloudUser: any): boolean {
  if (!cloudUser || !cloudUser.userId) return false;
  const localTs = Date.parse(localUser.updatedAt || localUser.createdAt || '') || 0;
  const cloudTs = Date.parse(cloudUser.updatedAt || cloudUser.createdAt || '') || 0;
  if (cloudUser.status && cloudUser.status !== localUser.status && localUser.status === 'pending') {
    return true;
  }
  if (cloudUser.swiAppLink && cloudUser.swiAppLink !== localUser.swiAppLink) {
    return true;
  }
  if (Boolean(cloudUser.isVipRoom) && !localUser.isVipRoom) {
    return true;
  }
  if (cloudTs > localTs) {
    return (
      cloudUser.status !== localUser.status ||
      Boolean(cloudUser.isFrozen) !== Boolean(localUser.isFrozen) ||
      Number(cloudUser.coins ?? 0) !== Number(localUser.coins ?? 0) ||
      Number(cloudUser.charms ?? 0) !== Number(localUser.charms ?? 0) ||
      Number(cloudUser.balance ?? 0) !== Number(localUser.balance ?? 0) ||
      Number(cloudUser.totalGamesPlayed ?? 0) !== Number(localUser.totalGamesPlayed ?? 0) ||
      Number(cloudUser.totalGamesWon ?? 0) !== Number(localUser.totalGamesWon ?? 0) ||
      cloudUser.chosenServiceCode !== localUser.chosenServiceCode ||
      cloudUser.vipTier !== localUser.vipTier ||
      cloudUser.roomAddress !== localUser.roomAddress ||
      cloudUser.fullName !== localUser.fullName ||
      cloudUser.swiAppLink !== localUser.swiAppLink ||
      (cloudUser.lastDailySpin || '') !== (localUser.lastDailySpin || '')
    );
  }
  return false;
}

async function hydrateNewerUserFromCloudVault(
  localUser: UserProfile,
  sessionToken?: string,
  explicitPass?: string
): Promise<UserProfile> {
  try {
    const pass = resolvePasswordForUser(localUser, explicitPass);
    if (!pass) return localUser;
    const [cloudVaultUser, cloudHistoryVault] = await Promise.race([
      Promise.all([
        pullUserFromDeviceVault(localUser.userId, pass).catch(() => null),
        pullHistoryVault(localUser.userId, pass).catch(() => null),
      ]),
      new Promise<[null, null]>(resolve => setTimeout(() => resolve([null, null]), 2400)),
    ]);

    if (cloudHistoryVault) {
      upsertLedgerCache(localUser.userId, cloudHistoryVault);
    }

    const hasCloudUser = Boolean(cloudVaultUser && cloudVaultUser.userId);
    const shouldAdoptUser = hasCloudUser && shouldAdoptCloudUserSnapshot(localUser, cloudVaultUser);
    const hasVaultHistories = Boolean(
      cloudHistoryVault &&
        (cloudHistoryVault.coinTransactions.length > 0 ||
          cloudHistoryVault.giftHistory.length > 0 ||
          cloudHistoryVault.gamePlayHistory.length > 0 ||
          cloudHistoryVault.joinedRooms.length > 0)
    );

    if (!shouldAdoptUser && !hasVaultHistories) return localUser;

    const mergedRooms = mergeUniqueRecords(
      (cloudHistoryVault?.joinedRooms || []) as JoinedRoomRecord[],
      localUser.joinedRooms || [],
      'lastVisitedAt',
      50
    );

    rememberVaultSecret(localUser.userId, pass);
    const mergedCandidate: UserProfile = {
      ...localUser,
      ...(shouldAdoptUser ? cloudVaultUser : {}),
      ...(mergedRooms.length > 0 ? { joinedRooms: mergedRooms } : {}),
    };

    try {
      const restoreRes = await apiFetch('/api/auth/restore-account', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user: mergedCandidate,
          password: pass,
          forceCloudMerge: shouldAdoptUser,
          preferredToken: sessionToken || undefined,
          deviceId: getOrCreateClientDeviceId(),
          deviceInfo: detectClientDevice(),
          ...(cloudHistoryVault || {}),
        }),
      });
      const restoreData = await restoreRes.json();
      if (restoreData?.success && restoreData.user) {
        rememberVaultSecret(restoreData.user.userId, pass);
        return sanitizeUserForClientStorage(restoreData.user);
      }
    } catch {
      // keep merged cloud candidate offline
    }
    return mergedCandidate;
  } catch {
    return localUser;
  }
}

let inMemoryAdminIntakePrivateKeyJwk: any = null;

function mergeReceivedGiftsWalls(
  localWall?: Record<string, any>,
  cloudWall?: Record<string, any>
): Record<string, any> {
  const merged: Record<string, any> = { ...(localWall || {}) };
  if (!cloudWall || typeof cloudWall !== 'object') return merged;
  for (const [k, v] of Object.entries(cloudWall)) {
    if (!v || typeof v !== 'object') continue;
    const g = v as any;
    const prev = merged[k];
    merged[k] = {
      id: String(g.id || prev?.id || k),
      name: String(g.name || prev?.name || 'Gift'),
      icon: String(g.icon || prev?.icon || '🎁'),
      count: Math.max(Number(prev?.count || 0), Number(g.count || 0)),
      coinCost: Number(g.coinCost || prev?.coinCost || 0),
      charmValue: Number(g.charmValue || prev?.charmValue || 0),
      coinsReturned: Math.max(Number(prev?.coinsReturned || 0), Number(g.coinsReturned || 0)),
      ...(g.lastReceivedAt || prev?.lastReceivedAt ? { lastReceivedAt: String(g.lastReceivedAt || prev?.lastReceivedAt) } : {}),
      ...(g.lastSenderName || prev?.lastSenderName ? { lastSenderName: String(g.lastSenderName || prev?.lastSenderName) } : {}),
    };
  }
  return merged;
}

export const api = {
  getStoredUser(): UserProfile | null {
    try {
      const data = localStorage.getItem(SESSION_USER_KEY);
      return data ? JSON.parse(data) : null;
    } catch {
      return null;
    }
  },

  getStoredSessionToken(): string {
    return safeGetStorageItem(SESSION_TOKEN_KEY);
  },

  setStoredUser(user: UserProfile | null, sessionToken?: string) {
    try {
      if (user) {
        rememberVaultSecret(user.userId, user.password);
        const safeUser = sanitizeUserForClientStorage(user);
        localStorage.setItem(SESSION_USER_KEY, JSON.stringify(safeUser));
        saveUserToLocalBackup(safeUser);
        if (sessionToken) {
          localStorage.setItem(SESSION_TOKEN_KEY, sessionToken);
        }
      } else {
        localStorage.removeItem(SESSION_USER_KEY);
        localStorage.removeItem(SESSION_TOKEN_KEY);
      }
    } catch {
      // ignore restricted storage
    }
  },

  getStoredAdmin(): boolean {
    return safeGetStorageItem(SESSION_ADMIN_KEY) === 'true';
  },

  getStoredAdminPass(): string {
    return inMemoryAdminPass;
  },

  getStoredAdminId(): string {
    return inMemoryAdminId;
  },

  getStoredAdminToken(): string {
    return safeGetStorageItem(ADMIN_SESSION_TOKEN_KEY);
  },

  setStoredAdmin(isAdmin: boolean, password = '', adminToken?: string, adminId?: string) {
    try {
      localStorage.removeItem(ADMIN_PASS_KEY);
      localStorage.removeItem(ADMIN_ID_KEY);
      if (isAdmin) {
        if (password) inMemoryAdminPass = password;
        const cleanAdminId = String(adminId || '').trim();
        if (cleanAdminId) {
          inMemoryAdminId = cleanAdminId;
        }
        localStorage.setItem(SESSION_ADMIN_KEY, 'true');
        if (adminToken) localStorage.setItem(ADMIN_SESSION_TOKEN_KEY, adminToken);
      } else {
        inMemoryAdminPass = '';
        inMemoryAdminId = '';
        localStorage.removeItem(SESSION_ADMIN_KEY);
        localStorage.removeItem(ADMIN_SESSION_TOKEN_KEY);
      }
    } catch {
      // ignore restricted storage
    }
  },

  async getSettings(): Promise<PlatformSettings> {
    const defaultSettings: PlatformSettings = {
      ownerName: 'SANTOSH KUMAR',
      ownerSponsorId: 'EMO-MOM-MMO',
      adminUpiId: '',
      adminPayeeName: 'ESP PLATFORM',
      adminQrCodeUrl: '',
      contactAddress: 'ESP Headquarters, Bihar, India',
      supportPhone: '',
      supportEmail: '',
      whatsappNumber: '',
      minWithdrawal: 50,
      defaultReferralCommissionRate: 0.40,
      blogReferenceUrl: 'https://emofi100.blogspot.com/2024/03/earning-service-platform-esp.html?m=1',
      joiningFormUrl: '',
      bannerNotice: '🎉 Welcome to Earning System Platform (ESP)! Join starting at ₹10 & receive your Verified Member Digital ID Card!',
      welcomePopupEnabled: true,
    };
    let resolvedSettings = defaultSettings;
    try {
      const res = await apiFetch('/api/settings');
      const data = await res.json();
      if (data.success && data.settings) resolvedSettings = { ...defaultSettings, ...data.settings };
    } catch (e) {
      console.warn('API error fetching settings, fallback to defaults', e);
    }
    try {
      const cloudCfg = await fetchPlatformConfigFromFirestore();
      if (cloudCfg?.settings && typeof cloudCfg.settings === 'object') {
        resolvedSettings = {
          ...resolvedSettings,
          ...cloudCfg.settings,
          adminQrCodeUrl: cloudCfg.settings.adminQrCodeUrl || resolvedSettings.adminQrCodeUrl || '',
          ...(Array.isArray(cloudCfg.homeSliderPhotos) && cloudCfg.homeSliderPhotos.length > 0
            ? { homeSliderPhotos: cloudCfg.homeSliderPhotos }
            : {}),
        };
        applyStaticCloudConfig(resolvedSettings, cloudCfg.services, cloudCfg.homeSliderPhotos);
      } else if (Array.isArray(cloudCfg?.homeSliderPhotos) && cloudCfg.homeSliderPhotos.length > 0) {
        resolvedSettings = {
          ...resolvedSettings,
          homeSliderPhotos: cloudCfg.homeSliderPhotos,
        };
        applyStaticCloudConfig(null, cloudCfg.services, cloudCfg.homeSliderPhotos);
      }
    } catch {
      // ignore cloud config fetch failures
    }
    return resolvedSettings;
  },

  async updateSettings(settings: Partial<PlatformSettings>, adminPassword: string): Promise<PlatformSettings> {
    const res = await apiFetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...settings, adminPassword }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to update settings');
    await pushPlatformConfigToFirestore(data.settings, undefined, settings.homeSliderPhotos).catch(() => false);
    return data.settings;
  },

  async getServices(): Promise<ServiceItem[]> {
    let list: ServiceItem[] = [];
    try {
      const res = await apiFetch('/api/services');
      const data = await res.json();
      if (data.success && Array.isArray(data.services)) list = data.services;
    } catch (e) {
      console.warn('API error fetching services', e);
    }
    try {
      const cloudCfg = await fetchPlatformConfigFromFirestore();
      if (Array.isArray(cloudCfg?.services) && cloudCfg.services.length > 0) {
        list = cloudCfg.services;
        applyStaticCloudConfig(null, list, cloudCfg.homeSliderPhotos);
      }
    } catch {
      // ignore cloud config fetch error
    }
    return list;
  },

  async addService(newService: Partial<ServiceItem>, adminPassword: string) {
    const res = await apiFetch('/api/services', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ newService, adminPassword }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to add service');
    if (Array.isArray(data.services)) {
      await pushPlatformConfigToFirestore(undefined, data.services).catch(() => false);
    }
    return data;
  },

  async getPaymentGatewayStatus(): Promise<{
    success: boolean;
    automatedEnabled: boolean;
    keyId: string;
    provider: string;
    fallbackMode: string;
  }> {
    try {
      const res = await apiFetch('/api/payments/gateway-status');
      const data = await res.json();
      return {
        success: Boolean(data?.success),
        automatedEnabled: Boolean(data?.automatedEnabled),
        keyId: String(data?.keyId || ''),
        provider: String(data?.provider || 'razorpay'),
        fallbackMode: String(data?.fallbackMode || 'manual_utr'),
      };
    } catch {
      return { success: false, automatedEnabled: false, keyId: '', provider: 'razorpay', fallbackMode: 'manual_utr' };
    }
  },

  async createAutomatedPaymentOrder(userId: string, packId: string, purpose: 'coin_recharge' = 'coin_recharge') {
    const res = await apiFetch('/api/payments/create-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, packId, purpose }),
    });
    return await res.json();
  },

  async verifyAutomatedPaymentOrder(payload: {
    userId: string;
    razorpay_order_id: string;
    razorpay_payment_id: string;
    razorpay_signature: string;
  }) {
    const res = await apiFetch('/api/payments/verify-order', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'पेमेंट सत्यापन असफल रहा।');
    if (data.order) void pushCoinRechargeToCloud(data.order).catch(() => {});
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserToFirestore(data.user, true).catch(() => {});
      const vaultPass = resolvePasswordForUser(data.user);
      if (vaultPass) void pushDeviceSyncVault(data.user, vaultPass).catch(() => {});
    }
    return data;
  },

  async deleteService(id: string, adminPassword: string) {
    const res = await apiFetch(`/api/services/${id}`, {
      method: 'DELETE',
      headers: { 'x-admin-password': adminPassword },
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to delete service');
    if (Array.isArray(data.services)) {
      await pushPlatformConfigToFirestore(undefined, data.services).catch(() => false);
    }
    return data;
  },

  async checkSponsor(sponsorId: string) {
    let data: any = null;
    try {
      const res = await apiFetch(`/api/sponsor/check?id=${encodeURIComponent(sponsorId)}`);
      data = await res.json();
      if (data && data.valid) return data;
    } catch {
      // fall through to cloud lookup
    }
    const cloudSp = await fetchPublicSponsorFromCloud(sponsorId).catch(() => null);
    if (cloudSp && cloudSp.valid) {
      return {
        valid: true,
        sponsorId: cloudSp.sponsorId,
        sponsorName: cloudSp.sponsorName,
        sponsorUsername: cloudSp.sponsorUsername,
        chosenServiceCode: cloudSp.chosenServiceCode,
        chosenServiceName: cloudSp.chosenServiceName,
        vipTier: cloudSp.vipTier,
        gameLevel: cloudSp.gameLevel,
        isOwner: cloudSp.isOwner,
      };
    }
    return data || { valid: false, message: 'Sponsor ID not found' };
  },

  async getPublicSponsorPreview(sponsorRef: string): Promise<import('../types/index.ts').PublicSponsorPreview> {
    let data: any = null;
    try {
      const res = await apiFetch(`/api/public/sponsor/${encodeURIComponent(sponsorRef)}`);
      data = await res.json();
      if (data && data.valid && !data.isOwner) {
        return data;
      }
    } catch {
      // fall through to cloud lookup
    }
    const cloudSp = await fetchPublicSponsorFromCloud(sponsorRef).catch(() => null);
    if (cloudSp && cloudSp.valid) {
      return cloudSp;
    }
    if (data) return data;
    return {
      valid: false,
      sponsorId: 'EMO-MOM-MMO',
      sponsorName: 'SANTOSH KUMAR',
      chosenServiceCode: 'EMO',
      isOwner: true,
    };
  },

  async checkIdentityAvailability(params: {
    phone?: string;
    email?: string;
    username?: string;
    excludeUserId?: string;
  }): Promise<{ available: boolean; conflictField?: string; message?: string }> {
    const cloudLock = await checkIdentityLocksInCloud({
      phone: params.phone,
      email: params.email,
      username: params.username,
      excludeUserId: params.excludeUserId,
    });
    if (!cloudLock.ok) {
      return {
        available: false,
        conflictField: cloudLock.conflictField,
        message: cloudLock.message,
      };
    }
    try {
      const res = await apiFetch('/api/auth/check-identity', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(params),
      });
      const data = await res.json();
      if (data && data.available === false) {
        return {
          available: false,
          conflictField: data.conflictField,
          message: data.message,
        };
      }
    } catch {
      // fall through cleanly
    }
    return { available: true };
  },

  async register(formData: any) {
    const deviceInfo = detectClientDevice();
    const currentHost =
      typeof window !== 'undefined' ? window.location.hostname : 'web';

    // Pre-check global cloud + backend uniqueness across playesp.github.io & live domains before committing
    const [cloudCheck, serverDupCheck, reservedIds] = await Promise.all([
      checkIdentityLocksInCloud({
        phone: formData?.phone,
        email: formData?.email,
        username: formData?.username,
      }),
      this.checkIdentityAvailability({
        phone: formData?.phone,
        email: formData?.email,
        username: formData?.username,
      }).catch(() => ({ available: true as const })),
      reserveUniqueRegistrationIdsInCloud({
        fullName: formData?.fullName || 'ESP',
        serviceCode: formData?.chosenServiceCode || 'EMO',
        accountType: formData?.accountType === 'gamer' ? 'gamer' : 'business',
      }).catch(() => ({} as { userId?: string; gamingId?: string; roomAddress?: string })),
    ]);
    if (!cloudCheck.ok) {
      throw new Error(cloudCheck.message || 'यह मोबाइल नंबर या ईमेल पहले से पंजीकृत है।');
    }
    if (serverDupCheck && serverDupCheck.available === false) {
      throw new Error(serverDupCheck.message || 'यह मोबाइल नंबर, ईमेल या @username पहले से पंजीकृत है।');
    }

    const pendingSyncId =
      formData?._pendingSyncId ||
      `regsync_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const pendingEntry: PendingRegistrationSync = {
      id: pendingSyncId,
      formData: {
        ...formData,
        preferredUserId: formData?.preferredUserId || reservedIds.userId,
        preferredGamingId: formData?.preferredGamingId || reservedIds.gamingId,
        preferredRoomAddress: formData?.preferredRoomAddress || reservedIds.roomAddress,
        registeredFromHost: formData?.registeredFromHost || currentHost,
      },
      createdAt: new Date().toISOString(),
      lastAttemptAt: new Date().toISOString(),
      serverSynced: false,
      cloudSynced: false,
    };
    upsertPendingRegSync(pendingEntry);

    let data: any;
    try {
      const res = await apiFetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...pendingEntry.formData,
          deviceInfo,
        }),
      });
      data = await res.json();
    } catch (netErr: any) {
      upsertPendingRegSync({
        ...pendingEntry,
        lastAttemptAt: new Date().toISOString(),
        errorMessage: netErr?.message || 'सर्वर से कनेक्ट नहीं हो सका',
      });
      throw netErr;
    }

    if (!data.success) {
      // Remove pending entry if rejected due to validation / duplicate input (user must edit form)
      if (!String(data.message || '').toLowerCase().includes('network')) {
        removePendingRegSync(pendingSyncId);
      }
      throw new Error(data.message || 'Registration failed');
    }

    if (data.user) {
      const isServerOfflineBackup =
        typeof data.sessionToken === 'string' && data.sessionToken.startsWith('esp_static_');
      const mergedUser = {
        ...data.user,
        password: formData.password || resolvePasswordForUser(data.user),
        paymentScreenshot: formData.paymentScreenshot || data.user.paymentScreenshot || '',
        registeredFromHost: data.user.registeredFromHost || currentHost,
      };
      pendingEntry.serverSynced = !isServerOfflineBackup;
      pendingEntry.partialUser = mergedUser;
      upsertPendingRegSync(pendingEntry);

      // Atomic Firestore Security Rules + Identity Locks check (throws DUPLICATE_CLOUD_IDENTITY if DB blocks dup)
      try {
        const cloudOk = await pushRegistrationToCloudBridge(mergedUser, currentHost);
        pendingEntry.cloudSynced = Boolean(cloudOk);
      } catch (cloudErr: any) {
        if (cloudErr?.code === 'DUPLICATE_CLOUD_IDENTITY') {
          await apiFetch('/api/auth/rollback-registration', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: mergedUser.userId, sessionToken: data.sessionToken }),
          }).catch(() => {});
          removeUserFromLocalBackup(mergedUser.userId);
          removePendingRegSync(pendingSyncId);
          this.setStoredUser(null);
          throw new Error(cloudErr.message || 'यह मोबाइल नंबर या ईमेल पहले से पंजीकृत है।');
        }
        pendingEntry.cloudSynced = false;
        pendingEntry.errorMessage = cloudErr?.message || 'Cloud sync incomplete';
      }

      saveUserToLocalBackup(mergedUser, formData.password);
      this.setStoredUser(mergedUser, data.sessionToken);
      const sponsorRefId = String(mergedUser.sponsorId || '').trim();
      const pendingReferral =
        sponsorRefId && sponsorRefId.toLowerCase() !== mergedUser.userId.toLowerCase()
          ? {
              id: `ref-cloud-${mergedUser.userId}`,
              sponsorUserId: sponsorRefId,
              downlineUserId: mergedUser.userId,
              downlineName: mergedUser.fullName,
              downlinePhone: mergedUser.phone,
              serviceCode: mergedUser.chosenServiceCode || (mergedUser.accountType === 'gamer' ? 'GAME' : 'EMO'),
              joiningFee: Number(mergedUser.joiningFee || 0),
              commissionAmount:
                mergedUser.accountType === 'gamer'
                  ? 0
                  : Math.round(Number(mergedUser.joiningFee || 0) * 0.4 * 100) / 100,
              status: mergedUser.status === 'active' ? 'credited' : 'pending',
              date: new Date().toISOString().split('T')[0],
            }
          : null;
      await Promise.all([
        syncUserToFirestore(mergedUser, true).catch(() => false),
        pushPublicSponsorToCloud(mergedUser).catch(() => false),
        ...(pendingReferral ? [pushReferralToCloud(pendingReferral).catch(() => false)] : []),
      ]);

      if (pendingEntry.serverSynced && pendingEntry.cloudSynced) {
        removePendingRegSync(pendingSyncId);
      } else {
        upsertPendingRegSync(pendingEntry);
      }
    }
    return data;
  },

  async login(
    identifier: string,
    password: string,
    opts?: { replaceSessionId?: string; replaceOldestDevice?: boolean }
  ): Promise<UserProfile> {
    const deviceInfo = detectClientDevice();
    const res = await apiFetch('/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        identifier,
        password,
        deviceId: deviceInfo.deviceId,
        deviceInfo,
        replaceSessionId: opts?.replaceSessionId,
        replaceOldestDevice: opts?.replaceOldestDevice,
      }),
    });
    const data = await res.json();
    if (data.success && data.user) {
      const hydratedUser = await hydrateNewerUserFromCloudVault(data.user, data.sessionToken, password);
      saveUserToLocalBackup(hydratedUser, password);
      this.setStoredUser(hydratedUser, data.sessionToken);
      if (hydratedUser === data.user) {
        void pushDeviceSyncVault(hydratedUser, password).catch(() => {});
      }
      return hydratedUser;
    }

    if (data.code === 'DEVICE_LIMIT_REACHED' || res.status === 409) {
      const err: any = new Error(data.message || 'अधिकतम 4 डिवाइस लॉगिन सीमा पूरी हो चुकी है।');
      err.code = 'DEVICE_LIMIT_REACHED';
      err.maxDevices = data.maxDevices || 4;
      err.activeSessions = data.activeSessions || [];
      throw err;
    }

    // Fallback recovery across devices/origins: check local backup AND Firestore multi-device vault on 404 or cross-device password sync (401)!
    if (
      data.code === 'ACCOUNT_NOT_FOUND' ||
      data.code === 'PASSWORD_MISMATCH' ||
      res.status === 404 ||
      res.status === 401
    ) {
      let recoveredUser: UserProfile | null = null;
      const isPasswordMismatch = data.code === 'PASSWORD_MISMATCH' || res.status === 401;

      if (!isPasswordMismatch) {
        const backups = readAllLocalBackupUsers().filter(u => matchesBackupIdentifier(u, identifier));
        if (backups.length > 0) {
          const matchedBackup = backups.find(
            u => !u.password || u.password === password || u.password.trim() === password.trim()
          );
          if (!matchedBackup) {
            throw new Error(
              'पासवर्ड मेल नहीं खा रहा (Password details mismatch)। कृपया सही पासवर्ड दर्ज करें या नीचे "Forget Password?" का उपयोग करें।'
            );
          }
          recoveredUser = matchedBackup;
        }
      }

      let cloudHistoriesRecovered: UserLedgerCache | null = null;
      if (!recoveredUser) {
        const [cloudVaultUser, cloudHist] = await Promise.all([
          pullUserFromDeviceVault(identifier, password).catch(() => null),
          pullHistoryVault(identifier, password).catch(() => null),
        ]);
        if (cloudHist) {
          cloudHistoriesRecovered = cloudHist;
        }
        if (cloudVaultUser && cloudVaultUser.userId) {
          recoveredUser = {
            ...(cloudVaultUser as UserProfile),
            ...(cloudHist?.joinedRooms?.length ? { joinedRooms: cloudHist.joinedRooms } : {}),
          };
        }
      } else {
        cloudHistoriesRecovered = await pullHistoryVault(recoveredUser.userId, password).catch(() => null);
      }

      if (recoveredUser) {
        if (cloudHistoriesRecovered) {
          upsertLedgerCache(recoveredUser.userId, cloudHistoriesRecovered);
        }
        try {
          const restoreRes = await apiFetch('/api/auth/restore-account', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              user: recoveredUser,
              password,
              forceCloudMerge: true,
              updatePasswordFromVault: true,
              deviceId: deviceInfo.deviceId,
              deviceInfo,
              replaceSessionId: opts?.replaceSessionId,
              replaceOldestDevice: opts?.replaceOldestDevice,
              ...(cloudHistoriesRecovered || {}),
            }),
          });
          const restoreData = await restoreRes.json();
          if (restoreData.code === 'DEVICE_LIMIT_REACHED' || restoreRes.status === 409) {
            const err: any = new Error(restoreData.message || 'अधिकतम 4 डिवाइस लॉगिन सीमा पूरी हो चुकी है।');
            err.code = 'DEVICE_LIMIT_REACHED';
            err.maxDevices = restoreData.maxDevices || 4;
            err.activeSessions = restoreData.activeSessions || [];
            throw err;
          }
          if (restoreData.success && restoreData.user) {
            saveUserToLocalBackup(restoreData.user, password);
            this.setStoredUser(restoreData.user, restoreData.sessionToken);
            void syncUserAndHistoryToCloud(restoreData.user, cloudHistoriesRecovered || undefined, password).catch(() => {});
            return restoreData.user;
          }
        } catch (err: any) {
          if (err?.code === 'DEVICE_LIMIT_REACHED') throw err;
          saveUserToLocalBackup(recoveredUser, password);
          this.setStoredUser(recoveredUser, `esp_local_${Date.now()}`);
          return recoveredUser;
        }
      }
    }

    throw new Error(data.message || 'Login failed');
  },

  async logout(userId?: string, workspaceState?: UserWorkspaceState): Promise<void> {
    const sessionToken = this.getStoredSessionToken();
    const deviceId = getOrCreateClientDeviceId();
    const stored = this.getStoredUser();
    if (stored) {
      const snapshotToFlush = workspaceState ? { ...stored, workspaceState } : stored;
      void syncUserAndHistoryToCloud(
        snapshotToFlush,
        { joinedRooms: snapshotToFlush.joinedRooms || [] },
        resolvePasswordForUser(snapshotToFlush)
      ).catch(() => {});
    }
    try {
      await apiFetch('/api/auth/logout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-session-token': sessionToken,
        },
        body: JSON.stringify({ userId, sessionToken, deviceId, workspaceState }),
      });
    } catch {
      // ignore network failure during local logout
    }
    this.setStoredUser(null);
  },

  async saveWorkspaceState(userId: string, workspaceState: UserWorkspaceState): Promise<void> {
    const sessionToken = this.getStoredSessionToken();
    const stored = this.getStoredUser();
    if (stored && stored.userId.toLowerCase() === userId.toLowerCase()) {
      const updated = { ...stored, workspaceState };
      this.setStoredUser(updated, sessionToken || undefined);
      const vaultPass = resolvePasswordForUser(updated);
      if (vaultPass) void pushDeviceSyncVault(updated, vaultPass).catch(() => {});
    }
    try {
      await apiFetch(`/api/user/${encodeURIComponent(userId)}/workspace-state`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-session-token': sessionToken,
        },
        body: JSON.stringify(workspaceState),
      });
    } catch {
      // ignore background sync failures
    }
  },

  async forgetId(phoneOrEmail: string): Promise<{
    success: boolean;
    userId: string;
    gamingId: string;
    fullName: string;
    accountType: string;
    chosenServiceCode: string;
    accounts?: Array<{
      userId: string;
      gamingId: string;
      fullName: string;
      accountType: string;
      chosenServiceCode: string;
    }>;
  }> {
    const res = await apiFetch('/api/auth/forget-id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phoneOrEmail }),
    });
    const data = await res.json();
    if (data.success) return data;

    // Fallback check in local backup registry
    const backups = readAllLocalBackupUsers().filter(u => matchesBackupIdentifier(u, phoneOrEmail));
    if (backups.length > 0) {
      const primary = backups[0];
      return {
        success: true,
        userId: primary.userId,
        gamingId: primary.gamingId || `ESPGT${(primary.phone || '0001').slice(-4)}`,
        fullName: primary.fullName,
        accountType: primary.accountType || 'business',
        chosenServiceCode: primary.chosenServiceCode || 'EMO',
        accounts: backups.map(u => ({
          userId: u.userId,
          gamingId: u.gamingId || `ESPGT${(u.phone || '0001').slice(-4)}`,
          fullName: u.fullName,
          accountType: u.accountType || 'business',
          chosenServiceCode: u.chosenServiceCode || 'EMO',
        })),
      };
    }

    // Cross-origin zero-PII Firestore lock lookup
    const cloudHit = await lookupUserIdByLockInCloud(phoneOrEmail).catch(() => null);
    if (cloudHit && cloudHit.userId) {
      return {
        success: true,
        userId: cloudHit.userId,
        gamingId: cloudHit.gamingId || cloudHit.userId,
        fullName: 'ESP Verified Account',
        accountType: cloudHit.accountType || 'business',
        chosenServiceCode: cloudHit.chosenServiceCode || 'EMO',
        accounts: [
          {
            userId: cloudHit.userId,
            gamingId: cloudHit.gamingId || cloudHit.userId,
            fullName: 'ESP Verified Account',
            accountType: cloudHit.accountType || 'business',
            chosenServiceCode: cloudHit.chosenServiceCode || 'EMO',
          },
        ],
      };
    }

    throw new Error(data.message || 'आईडी खोजने में त्रुटि');
  },

  async forgetPassword(identifier: string, verifyPhone: string, newPassword: string): Promise<{
    success: boolean;
    userId: string;
    fullName: string;
    message: string;
  }> {
    const res = await apiFetch('/api/auth/forget-password', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, verifyPhone, newPassword }),
    });
    const data = await res.json();
    if (data.success) {
      const nextPass = newPassword.trim();
      const backups = readAllLocalBackupUsers().filter(u => u.userId.toLowerCase() === data.userId.toLowerCase());
      if (backups[0]) {
        const nextUser = { ...backups[0], password: nextPass, updatedAt: new Date().toISOString() };
        saveUserToLocalBackup(nextUser, nextPass);
        void pushDeviceSyncVault(nextUser, nextPass).catch(() => {});
        void pushHistoryVault(nextUser, readLedgerCache(nextUser.userId), nextPass).catch(() => {});
      } else {
        const stubUser = { userId: data.userId, fullName: data.fullName, password: nextPass };
        void pushDeviceSyncVault(stubUser, nextPass).catch(() => {});
        void pushHistoryVault(stubUser, readLedgerCache(data.userId), nextPass).catch(() => {});
      }
      return data;
    }

    // Fallback reset if account only existed in local backup
    if (res.status === 404 || data.success === false) {
      const cleanVerify = verifyPhone.trim().toLowerCase();
      const verifyDigits = normalizePhoneTail(cleanVerify);
      const backups = readAllLocalBackupUsers().filter(u => matchesBackupIdentifier(u, identifier));
      const matched = backups.find(u => {
        const uDigits = normalizePhoneTail(u.phone || '');
        return (
          (verifyDigits.length === 10 && uDigits === verifyDigits) ||
          (u.phone || '').trim().toLowerCase() === cleanVerify ||
          (u.email || '').trim().toLowerCase() === cleanVerify
        );
      });
      if (matched) {
        const nextPass = newPassword.trim();
        const updated = { ...matched, password: nextPass, updatedAt: new Date().toISOString() };
        saveUserToLocalBackup(updated, nextPass);
        const ledgerSnap = readLedgerCache(updated.userId);
        void pushDeviceSyncVault(updated, nextPass).catch(() => {});
        void pushHistoryVault(updated, ledgerSnap, nextPass).catch(() => {});
        try {
          await apiFetch('/api/auth/restore-account', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              user: updated,
              password: nextPass,
              forceCloudMerge: true,
              updatePasswordFromVault: true,
              ...ledgerSnap,
            }),
          });
        } catch {}
        return {
          success: true,
          userId: updated.userId,
          fullName: updated.fullName,
          message: 'पासवर्ड सफलतापूर्वक अपडेट हो गया! अब आप नए पासवर्ड से लॉगिन कर सकते हैं।',
        };
      }
    }

    throw new Error(data.message || 'पासवर्ड रीसेट असफल');
  },

  async requestResetOtp(identifier: string, verifyPhone: string): Promise<{
    success: boolean;
    resetToken: string;
    deliveryMode: 'sms' | 'preview';
    maskedTarget: string;
    expiresInSeconds: number;
    previewOtp?: string;
    message: string;
  }> {
    const res = await apiFetch('/api/auth/request-reset-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, verifyPhone }),
    });
    const data = await res.json();
    if (!data.success) {
      throw new Error(data.message || 'OTP भेजने में समस्या आई।');
    }
    return data;
  },

  async verifyResetOtp(payload: {
    resetToken: string;
    identifier: string;
    verifyPhone: string;
    otp: string;
    newPassword: string;
  }): Promise<{
    success: boolean;
    userId: string;
    fullName: string;
    message: string;
  }> {
    const res = await apiFetch('/api/auth/verify-reset-otp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.success) {
      throw new Error(data.message || 'OTP सत्यापन असफल रहा।');
    }
    const nextPass = payload.newPassword.trim();
    const backups = readAllLocalBackupUsers().filter(u => u.userId.toLowerCase() === data.userId.toLowerCase());
    if (backups[0]) {
      const nextUser = { ...backups[0], password: nextPass, updatedAt: new Date().toISOString() };
      saveUserToLocalBackup(nextUser, nextPass);
      void pushDeviceSyncVault(nextUser, nextPass).catch(() => {});
      void pushHistoryVault(nextUser, readLedgerCache(nextUser.userId), nextPass).catch(() => {});
    } else {
      const stubUser = { userId: data.userId, fullName: data.fullName, password: nextPass };
      void pushDeviceSyncVault(stubUser, nextPass).catch(() => {});
      void pushHistoryVault(stubUser, readLedgerCache(data.userId), nextPass).catch(() => {});
    }
    return data;
  },

  async verifySession(userId?: string): Promise<{
    valid: boolean;
    user?: UserProfile;
    sessionTerminated?: boolean;
    accountMissing?: boolean;
    message?: string;
  }> {
    const sessionToken = this.getStoredSessionToken();
    const query = new URLSearchParams();
    if (sessionToken) query.set('token', sessionToken);
    if (userId) query.set('userId', userId);

    const res = await apiFetch(`/api/auth/verify-session?${query.toString()}`, {
      headers: { 'x-session-token': sessionToken },
    });
    const data = await res.json();
    if (data.valid && data.user) {
      const resolvedToken = data.sessionToken || sessionToken;
      const hydrated = await hydrateNewerUserFromCloudVault(data.user, resolvedToken);
      this.setStoredUser(hydrated, resolvedToken);
      return { ...data, user: hydrated };
    }

    // If account was missing on a freshly restarted server, restore cleanly from stored user without logging user out
    if (data.accountMissing && !data.sessionTerminated) {
      const stored = this.getStoredUser();
      if (stored && (!userId || stored.userId.toLowerCase() === userId.toLowerCase())) {
        try {
          const hydratedStored = await hydrateNewerUserFromCloudVault(stored, sessionToken);
          const restoreRes = await apiFetch('/api/auth/restore-account', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              user: hydratedStored,
              forceCloudMerge: hydratedStored !== stored,
              preferredToken: sessionToken || undefined,
              deviceInfo: detectClientDevice(),
            }),
          });
          const restoreData = await restoreRes.json();
          if (restoreData.success && restoreData.user) {
            this.setStoredUser(restoreData.user, restoreData.sessionToken || sessionToken);
            return { valid: true, user: restoreData.user };
          }
          if (restoreData.sessionTerminated) {
            return restoreData;
          }
        } catch {
          // keep local session active offline
        }
        return { valid: true, user: stored };
      }
    }

    return data;
  },

  async getUserDashboard(userId: string): Promise<{
    user: UserProfile;
    referrals: ReferralRecord[];
    transactions: WalletTransaction[];
    notifications: NotificationItem[];
    payouts: PayoutRequest[];
  }> {
    const sessionToken = this.getStoredSessionToken();
    const res = await apiFetch(`/api/user/${userId}`, {
      headers: { 'x-session-token': sessionToken },
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to load user dashboard');
    if (data.user) {
      const hydrated = await hydrateNewerUserFromCloudVault(data.user, sessionToken);
      this.setStoredUser(hydrated, sessionToken);
      data.user = hydrated;
    }
    return data;
  },

  async updateUserProfile(userId: string, updates: Partial<UserProfile>) {
    const sessionToken = this.getStoredSessionToken();
    const res = await apiFetch(`/api/user/${userId}`, {
      method: 'PUT',
      headers: { 
        'Content-Type': 'application/json',
        'x-session-token': sessionToken,
      },
      body: JSON.stringify(updates),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to update profile');
    if (data.user) {
      this.setStoredUser(data.user, sessionToken);
      const vaultPass = resolvePasswordForUser(data.user);
      if (vaultPass) void pushDeviceSyncVault(data.user, vaultPass).catch(() => {});
      void syncUserToFirestore(data.user, true).catch(() => {});
    }
    return data.user;
  },

  async markWeeklyPopupSeen(userId: string, date: string): Promise<UserProfile | null> {
    const sessionToken = this.getStoredSessionToken();
    try {
      const res = await apiFetch(`/api/user/${encodeURIComponent(userId)}/weekly-popup-seen`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-session-token': sessionToken,
        },
        body: JSON.stringify({ date }),
      });
      const data = await res.json();
      if (data?.success && data.user) {
        this.setStoredUser(data.user, sessionToken);
        void syncUserToFirestore(data.user, true).catch(() => {});
        return data.user;
      }
    } catch {
      // ignore offline lock sync failure; localStorage fallback already handles offline state
    }
    return null;
  },

  async terminateSession(userId: string, sessionId?: string, terminateAllOthers = false) {
    const sessionToken = this.getStoredSessionToken();
    const res = await apiFetch(`/api/user/${userId}/terminate-session`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sessionId,
        terminateAllOthers,
        currentSessionToken: sessionToken,
      }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to terminate session');
    return data;
  },

  async requestWithdrawal(userId: string, amount: number, payoutAddress: string) {
    const res = await apiFetch(`/api/user/${userId}/withdraw`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ amount, payoutAddress }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Withdrawal failed');
    if (data.payout) {
      void pushPayoutToCloud(data.payout).catch(() => {});
    }
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserToFirestore(data.user, true).catch(() => {});
      const vaultPass = resolvePasswordForUser(data.user);
      if (vaultPass) void pushDeviceSyncVault(data.user, vaultPass).catch(() => {});
    }
    return data;
  },

  async chatWithAi(message: string): Promise<{ reply: string; options: string[]; time: string }> {
    const res = await apiFetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message }),
    });
    const data = await res.json();
    return data;
  },

  async getAdminOverview(adminPassword: string) {
    const effectivePass = String(adminPassword || this.getStoredAdminPass() || '').trim();
    const effectiveId = this.getStoredAdminId();
    const res = await apiFetch('/api/admin/overview', {
      headers: {
        'x-admin-password': effectivePass,
        ...(effectiveId ? { 'x-admin-id': effectiveId } : {}),
      },
    });
    let data = await res.json();
    if (!data.success) throw new Error(data.message || 'Admin authentication failed');

    // On GitHub Pages / 2nd device / offline static fallback, hydrate ALL 17+ members + queues from encrypted Admin Directory + sealed GitHub registrations
    const isOfflineOrSmall =
      remoteCloudOffline ||
      sameOriginStaticDetected ||
      !Array.isArray(data.users) ||
      data.users.length <= 2;
    if (isOfflineOrSmall) {
      try {
        const dir = effectivePass
          ? await restoreAdminDirectoryFromCloud(effectivePass).catch(() => null)
          : null;
        if (dir && Array.isArray(dir.users) && dir.users.length > 0) {
          if (dir.adminIntakePrivateKeyJwk) {
            inMemoryAdminIntakePrivateKeyJwk = dir.adminIntakePrivateKeyJwk;
          }
          const sealedUsers = inMemoryAdminIntakePrivateKeyJwk
            ? await pullSealedRegistrationsForAdmin(inMemoryAdminIntakePrivateKeyJwk).catch(() => [])
            : [];
          const combinedUsers = [...dir.users, ...sealedUsers];
          await apiFetch('/api/admin/import-cloud-users', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-admin-password': effectivePass,
              ...(effectiveId ? { 'x-admin-id': effectiveId } : {}),
            },
            body: JSON.stringify({
              adminId: effectiveId || undefined,
              adminPassword: effectivePass,
              seedFromVerifiedCloudDir: true,
              users: combinedUsers,
              payouts: dir.payouts || [],
              coinRecharges: dir.coinRecharges || [],
              giftCardRedemptions: dir.giftCardRedemptions || [],
              complaints: dir.complaints || [],
              contactMessages: dir.contactMessages || [],
              referrals: dir.referrals || [],
              giftHistory: dir.giftHistory || [],
              coinTransactions: dir.coinTransactions || [],
              settings: dir.settings,
              services: dir.services,
              homeSliderPhotos: dir.homeSliderPhotos,
            }),
          }).catch(() => null);
          const refreshedRes = await apiFetch('/api/admin/overview', {
            headers: {
              'x-admin-password': effectivePass,
              ...(effectiveId ? { 'x-admin-id': effectiveId } : {}),
            },
          });
          const refreshedData = await refreshedRes.json();
          if (refreshedData?.success) {
            data = refreshedData;
          }
        } else if (inMemoryAdminIntakePrivateKeyJwk) {
          const sealedUsers = await pullSealedRegistrationsForAdmin(inMemoryAdminIntakePrivateKeyJwk).catch(() => []);
          if (sealedUsers.length > 0) {
            await apiFetch('/api/admin/import-cloud-users', {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-admin-password': effectivePass,
                ...(effectiveId ? { 'x-admin-id': effectiveId } : {}),
              },
              body: JSON.stringify({
                adminId: effectiveId || undefined,
                adminPassword: effectivePass,
                users: sealedUsers,
              }),
            }).catch(() => null);
            const refreshedRes = await apiFetch('/api/admin/overview', {
              headers: {
                'x-admin-password': effectivePass,
                ...(effectiveId ? { 'x-admin-id': effectiveId } : {}),
              },
            });
            const refreshedData = await refreshedRes.json();
            if (refreshedData?.success) {
              data = refreshedData;
            }
          }
        } else if (!Array.isArray(data.users) || data.users.length <= 2) {
          await this.hydratePublicDirectoryFromCloud().catch(() => false);
        }
      } catch {
        // non-fatal cloud directory hydrate fallback
      }
    }
    return data;
  },

  async getUserFullAudit(userId: string, adminPassword: string) {
    const res = await apiFetch(`/api/admin/user/${userId}/full-audit`, {
      headers: { 'x-admin-password': adminPassword },
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to fetch user audit');
    return data;
  },

  async getMergedUserFullAudit(userId: string, adminPassword: string) {
    const [serverAudit, cloudActivity] = await Promise.all([
      this.getUserFullAudit(userId, adminPassword),
      fetchCloudUserActivityForAdmin(userId, true).catch(() => null),
    ]);
    const coinTransactions = mergeUniqueRecords<CoinTransactionRecord>(
      serverAudit.coinTransactions || [],
      cloudActivity?.coinTransactions || [],
      'timestamp',
      150
    );
    const serverGiftListRaw: GiftHistoryRecord[] = Array.isArray(serverAudit.giftHistory)
      ? serverAudit.giftHistory
      : Array.isArray(serverAudit.giftHistory?.all)
      ? serverAudit.giftHistory.all
      : [];
    const giftHistory = mergeUniqueRecords<GiftHistoryRecord>(
      serverGiftListRaw,
      cloudActivity?.giftHistory || [],
      'createdAt',
      250
    );
    const gamePlayHistory = mergeUniqueRecords<GamePlayRecord>(
      serverAudit.gamePlayHistory || [],
      cloudActivity?.gamePlayHistory || [],
      'playedAt',
      150
    );
    const joinedRooms = mergeUniqueRecords<JoinedRoomRecord>(
      serverAudit.joinedRooms || serverAudit.user?.joinedRooms || [],
      cloudActivity?.joinedRooms || [],
      'lastVisitedAt',
      50
    );
    const gamingSummary = computeClientGamingSummary(serverAudit.user || {}, gamePlayHistory);
    return {
      ...serverAudit,
      coinTransactions,
      giftHistory,
      gamePlayHistory,
      joinedRooms,
      gamingSummary,
    };
  },

  async updateUserStatus(userId: string, status: string, adminPassword: string, rejectionReason?: string) {
    const res = await apiFetch(`/api/admin/users/${userId}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, adminPassword, rejectionReason }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to update user status');
    const safeStatus = (status === 'active' || status === 'rejected' ? status : 'pending') as 'active' | 'pending' | 'rejected';
    await updateUserStatusInFirestore(userId, safeStatus, data.user).catch(() => false);
    if (data.user) saveUserToLocalBackup(data.user, resolvePasswordForUser(data.user));
    return data;
  },

  async approvePayout(payoutId: string, transactionRef: string, adminPassword: string) {
    const res = await apiFetch(`/api/admin/payouts/${payoutId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ transactionRef, adminPassword }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to approve payout');
    const vaultPass = data.user ? resolvePasswordForUser(data.user) : '';
    await Promise.allSettled([
      ...(data.payout ? [pushPayoutToCloud(data.payout)] : []),
      ...(data.user
        ? [
            syncUserToFirestore(data.user, true),
            ...(vaultPass ? [pushDeviceSyncVault(data.user, vaultPass)] : []),
          ]
        : []),
    ]);
    if (data.user) saveUserToLocalBackup(data.user, vaultPass);
    return data;
  },

  async rejectPayout(payoutId: string, reason: string, adminPassword: string) {
    const res = await apiFetch(`/api/admin/payouts/${payoutId}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason, adminPassword }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to reject payout');
    const vaultPass = data.user ? resolvePasswordForUser(data.user) : '';
    await Promise.allSettled([
      ...(data.payout ? [pushPayoutToCloud(data.payout)] : []),
      ...(data.user
        ? [
            syncUserToFirestore(data.user, true),
            ...(vaultPass ? [pushDeviceSyncVault(data.user, vaultPass)] : []),
          ]
        : []),
    ]);
    if (data.user) saveUserToLocalBackup(data.user, vaultPass);
    return data;
  },

  // Daily Moments
  async getMoments(): Promise<Moment[]> {
    try {
      const res = await apiFetch('/api/moments');
      const data = await res.json();
      return data.moments || [];
    } catch {
      return [];
    }
  },

  async postMoment(momentData: Partial<Moment>): Promise<Moment> {
    const res = await apiFetch('/api/moments', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(momentData),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to post moment');
    return data.moment;
  },

  async likeMoment(momentId: string, userId: string) {
    const res = await apiFetch(`/api/moments/${momentId}/like`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    });
    return res.json();
  },

  async commentMoment(momentId: string, commentData: { userId: string; userName: string; userRollNumber: string; userAvatar?: string; text: string }) {
    const res = await apiFetch(`/api/moments/${momentId}/comment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(commentData),
    });
    return res.json();
  },

  async shareMoment(momentId: string) {
    const res = await apiFetch(`/api/moments/${momentId}/share`, { method: 'POST' });
    return res.json();
  },

  async deleteMoment(momentId: string, userId: string): Promise<{ success: boolean; deletedId?: string; message?: string }> {
    const res = await apiFetch(`/api/moments/${momentId}?userId=${encodeURIComponent(userId)}`, {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        'x-user-id': userId,
      },
      body: JSON.stringify({ userId }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'मोमेंट डिलीट करने में त्रुटि आई');
    return data;
  },

  // WhatsApp-style Chatting Club
  async getChatRooms(): Promise<ChatRoom[]> {
    try {
      const res = await apiFetch('/api/chat/rooms');
      const data = await res.json();
      return data.rooms || [];
    } catch {
      return [];
    }
  },

  async createChatRoom(roomData: { name: string; hindiName?: string; description?: string; category?: string; createdById?: string }): Promise<ChatRoom> {
    const res = await apiFetch('/api/chat/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(roomData),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to create room');
    return data.room;
  },

  async getChatMessages(roomId: string): Promise<ClubChatMessage[]> {
    try {
      const res = await apiFetch(`/api/chat/messages/${roomId}`);
      const data = await res.json();
      return data.messages || [];
    } catch {
      return [];
    }
  },

  async sendChatMessage(msgData: Partial<ClubChatMessage>): Promise<ClubChatMessage> {
    const res = await apiFetch('/api/chat/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(msgData),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to send message');
    return data.message;
  },

  async getUserContacts(userId: string): Promise<UserContact[]> {
    try {
      const res = await apiFetch(`/api/chat/contacts/${userId}`);
      const data = await res.json();
      return data.contacts || [];
    } catch {
      return [];
    }
  },

  async saveUserContact(contactData: { userId: string; contactRollNumber: string; contactName: string; contactPhone?: string; notes?: string }): Promise<UserContact> {
    const res = await apiFetch('/api/chat/contacts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(contactData),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to save contact');
    return data.contact;
  },

  async getUserAudits(adminPassword: string) {
    const res = await apiFetch('/api/admin/user-audits', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminPassword }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to fetch user audits');
    return data.userAudits;
  },

  // ESP Gaming Room APIs
  async playCoinGame(userId: string, gameName: string, betAmount: number, choice?: string) {
    const res = await apiFetch('/api/game/play', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, gameName, betAmount, choice }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Game action failed');
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user, {
        gamePlayHistory: data.playRecord ? [data.playRecord] : [],
      }).catch(() => {});
    }
    return data;
  },

  async playCoinsGame(userId: string, gameName: string, betAmount: number) {
    const res = await apiFetch('/api/game/play', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, gameName, betAmount, choice: 'direct' }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Game action failed');
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user, {
        gamePlayHistory: data.playRecord ? [data.playRecord] : [],
      }).catch(() => {});
    }
    return { ...data, currentCoins: data.newBalance || data.user?.coins || 0 };
  },

  async claimGameWin(userId: string, gameName: string, winAmount: number) {
    const res = await apiFetch('/api/game/claim-win', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, gameName, winAmount }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Claim win failed');
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user, {
        ...(data.playRecord ? { gamePlayHistory: [data.playRecord] } : {}),
        ...(data.transaction ? { coinTransactions: [data.transaction] } : {}),
      }).catch(() => {});
    }
    return data;
  },

  async dailyLuckySpin(userId: string) {
    const res = await apiFetch('/api/game/daily-lucky-spin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Daily lucky spin failed');
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user, {
        ...(data.transaction ? { coinTransactions: [data.transaction] } : {}),
      }).catch(() => {});
    }
    return data;
  },

  async getDailyGameHub(userId: string): Promise<DailyGameHubData> {
    const res = await apiFetch(`/api/game/daily-hub/${encodeURIComponent(userId)}`);
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to load daily game hub');
    if (data.user) this.setStoredUser(data.user);
    return data.hub as DailyGameHubData;
  },

  async claimDailyCheckIn(userId: string, useShield = false) {
    const res = await apiFetch('/api/game/daily-checkin', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, useShield }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Check-in failed');
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user).catch(() => {});
    }
    return data;
  },

  async getLiveServerTime() {
    const res = await apiFetch('/api/time/live');
    return res.json();
  },

  async answerDailyQuiz(userId: string, selectedIndex: number) {
    const res = await apiFetch('/api/game/daily-quiz', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, selectedIndex }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Quiz submission failed');
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user).catch(() => {});
    }
    return data;
  },

  async playFreeSkillMatch(userId: string, gameName: string, outcome: 'win' | 'loss', score?: number) {
    const res = await apiFetch('/api/game/skill-play', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, gameName, outcome, score }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Skill play reward failed');
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user, {
        ...(data.playRecord ? { gamePlayHistory: [data.playRecord] } : {}),
      }).catch(() => {});
    }
    return data;
  },

  async buyCoinBooster(userId: string, boosterId: 'booster_2x_24h' | 'streak_shield') {
    const res = await apiFetch('/api/game/buy-booster', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, boosterId }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Booster purchase failed');
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user).catch(() => {});
    }
    return data;
  },

  async rechargeCoins(
    userId: string,
    coins: number,
    amount: number,
    paymentUtr?: string,
    bonusCoins = 0,
    packId = 'pack',
    paymentScreenshot = ''
  ) {
    const res = await apiFetch('/api/game/recharge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, coins, amount, paymentUtr, bonusCoins, packId, paymentScreenshot }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || data.error || 'Recharge failed');
    const order = data.order || data.recharge;
    if (order) void pushCoinRechargeToCloud(order).catch(() => {});
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserToFirestore(data.user, true).catch(() => {});
      const vaultPass = resolvePasswordForUser(data.user);
      if (vaultPass) void pushDeviceSyncVault(data.user, vaultPass).catch(() => {});
    }
    return data;
  },

  // Note: Coins cannot be converted into real INR cash; users buy/earn coins strictly for in-app items, VIP, frames & games.

  async sendRoomGift(
    senderId: string,
    targetName: string,
    giftId: string,
    giftName: string,
    coinCost: number,
    charmValue: number,
    giftIcon?: string,
    targetUserId?: string,
    quantity = 1,
    extra?: { context?: 'voice_room' | 'family_chat' | 'profile'; roomId?: string; familyId?: string; pkSide?: 'red' | 'blue'; comboStreak?: number }
  ) {
    const res = await apiFetch('/api/game/send-gift', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        senderId,
        targetName,
        targetUserId,
        giftId,
        giftName,
        giftIcon,
        coinCost,
        charmValue,
        quantity,
        ...(extra || {}),
      }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Gift send failed');
    if (data.user) {
      this.setStoredUser(data.user);
      const coinTxs = [data.debitTx, data.cashbackTx].filter(Boolean);
      void syncUserAndHistoryToCloud(data.user, {
        ...(data.giftRecord ? { giftHistory: [data.giftRecord] } : {}),
        ...(coinTxs.length > 0 ? { coinTransactions: coinTxs } : {}),
      }).catch(() => {});
    } else if (data.giftRecord) {
      void pushGiftHistoryToCloud(data.giftRecord).catch(() => {});
    }
    if (data.giftRecord) {
      void pushGiftToRecipientCloudInbox(data.giftRecord, data.recipientSummary).catch(() => {});
    }
    return data;
  },

  async getMediaPlaylist(): Promise<{ success: boolean; tracks: import('../types/index.ts').MediaPlaylistTrack[] }> {
    try {
      const res = await apiFetch('/api/media/playlist');
      return await res.json();
    } catch {
      return { success: false, tracks: [] };
    }
  },

  async addMediaPlaylistTrack(payload: {
    userId: string;
    title: string;
    artist: string;
    hindiCategory?: string;
    duration?: string;
    genre?: 'party' | 'dhol' | 'lofi' | 'royal' | 'gaming' | 'acoustic';
    bpm?: number;
    sourceType: 'upload' | 'online_url';
    audioUrl: string;
  }) {
    const res = await apiFetch('/api/media/playlist', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Track upload failed');
    return data;
  },

  async deleteMediaPlaylistTrack(trackId: string, userId: string) {
    const res = await apiFetch(`/api/media/playlist/${encodeURIComponent(trackId)}?userId=${encodeURIComponent(userId)}`, {
      method: 'DELETE',
    });
    return await res.json();
  },

  async getGiftHistory(
    userId: string,
    options?: {
      context?: 'all' | 'voice_room' | 'family_chat' | 'profile';
      direction?: 'all' | 'sent' | 'received';
      q?: string;
      limit?: number;
    }
  ): Promise<{
    success: boolean;
    sent: GiftHistoryRecord[];
    received: GiftHistoryRecord[];
    all: GiftHistoryRecord[];
    totalSentCoins: number;
    totalReceivedCharms: number;
    totalReceivedCoinsReturn: number;
    totalReceivedGiftItems: number;
    totalSentCount: number;
    totalReceivedCount: number;
    totalCashbackCoins: number;
    ledgerSource: string;
    resolvedUserId: string;
    ledgerUpdatedAt: string;
  }> {
    let serverData: any = null;
    try {
      const params = new URLSearchParams();
      if (options?.context && options.context !== 'all') params.set('context', options.context);
      if (options?.direction && options.direction !== 'all') params.set('direction', options.direction);
      if (options?.q) params.set('q', options.q);
      if (options?.limit) params.set('limit', String(options.limit));
      const qs = params.toString();
      const res = await apiFetch(
        `/api/game/gift-history/${encodeURIComponent(userId)}${qs ? `?${qs}` : ''}`
      );
      const parsed = await res.json();
      if (parsed?.success) serverData = parsed;
    } catch {
      serverData = null;
    }

    const stored = this.getStoredUser();
    const resolvedId = String(
      serverData?.resolvedUserId ||
        (stored &&
        (stored.userId.toLowerCase() === userId.toLowerCase() ||
          stored.id.toLowerCase() === userId.toLowerCase() ||
          String(stored.username || '').toLowerCase() === userId.replace(/^@+/, '').toLowerCase())
          ? stored.userId
          : userId)
    );
    const targetLower = resolvedId.toLowerCase();
    const isSelf = Boolean(stored && stored.userId.toLowerCase() === targetLower);
    const pass = isSelf && stored ? resolvePasswordForUser(stored) : '';
    const hasQueryFilters = Boolean(
      (options?.context && options.context !== 'all') ||
        (options?.direction && options.direction !== 'all') ||
        (options?.q && options.q.trim())
    );

    const [vaultHist, cloudInbox] = await Promise.all([
      pass ? pullHistoryVault(resolvedId, pass).catch(() => null) : Promise.resolve(null),
      !hasQueryFilters ? pullRecipientGiftInboxFromCloud(resolvedId).catch(() => null) : Promise.resolve(null),
    ]);
    const cache = readLedgerCache(resolvedId);

    const secondaryRecords = hasQueryFilters
      ? []
      : [...(vaultHist?.giftHistory || []), ...(cache.giftHistory || []), ...(cloudInbox?.recentGifts || [])];

    // If running offline/GitHub Pages fallback and cloud inbox has new received gifts, credit static DB once
    if (
      isSelf &&
      !hasQueryFilters &&
      cloudInbox &&
      serverData?.ledgerSource !== 'backend_ledger' &&
      (cloudInbox.recentGifts.length > 0 || Object.keys(cloudInbox.receivedGifts).length > 0)
    ) {
      try {
        const recRes = await apiFetch('/api/game/reconcile-received-gifts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            userId: resolvedId,
            recentGifts: cloudInbox.recentGifts,
            receivedGifts: cloudInbox.receivedGifts,
            totalReceivedCharms: cloudInbox.totalReceivedCharms,
          }),
        });
        const recData = await recRes.json();
        if (stored && recData?.success && recData.user && (recData.addedGifts > 0 || recData.coinsCredited > 0)) {
          this.setStoredUser({
            ...stored,
            coins: recData.user.coins,
            charms: recData.user.charms,
            receivedGifts: recData.user.receivedGifts,
          });
        }
      } catch {
        // non-fatal offline reconciliation
      }
    }

    const mergedAll = mergeUniqueRecords<GiftHistoryRecord>(
      serverData?.all || [],
      secondaryRecords,
      'createdAt',
      250
    ).filter(
      g =>
        String(g.senderId || '').toLowerCase() === targetLower ||
        String(g.recipientId || '').toLowerCase() === targetLower
    );

    if (isSelf && !hasQueryFilters && mergedAll.length > 0) {
      upsertLedgerCache(resolvedId, { giftHistory: mergedAll });
    }

    const sent = mergedAll.filter(g => String(g.senderId || '').toLowerCase() === targetLower);
    const received = mergedAll.filter(g => String(g.recipientId || '').toLowerCase() === targetLower);
    const computedSentCoins = sent.reduce((s, g) => s + Number(g.coinsSpent ?? g.coinCost ?? 0), 0);
    const computedRecvCharms = received.reduce((s, g) => s + Number(g.charmsEarned ?? g.charmValue ?? 0), 0);
    const computedRecvCoinsReturn = received.reduce((s, g) => s + Number(g.recipientCoinsReturn ?? 0), 0);
    const computedRecvItems = received.reduce((s, g) => s + Math.max(1, Number(g.quantity) || 1), 0);
    const computedCashback = sent.reduce((s, g) => s + Number(g.cashbackCoins ?? 0), 0);

    return {
      success: true,
      sent,
      received,
      all: mergedAll,
      totalSentCoins:
        typeof serverData?.totalSentCoins === 'number'
          ? Math.max(serverData.totalSentCoins, computedSentCoins)
          : computedSentCoins,
      totalReceivedCharms: Math.max(
        typeof serverData?.totalReceivedCharms === 'number' ? serverData.totalReceivedCharms : 0,
        cloudInbox?.totalReceivedCharms || 0,
        computedRecvCharms
      ),
      totalReceivedCoinsReturn: Math.max(
        typeof serverData?.totalReceivedCoinsReturn === 'number' ? serverData.totalReceivedCoinsReturn : 0,
        cloudInbox?.totalReceivedCoinsReturn || 0,
        computedRecvCoinsReturn
      ),
      totalReceivedGiftItems: Math.max(
        typeof serverData?.totalReceivedGiftItems === 'number' ? serverData.totalReceivedGiftItems : 0,
        cloudInbox?.totalReceivedGiftItems || 0,
        computedRecvItems
      ),
      totalSentCount:
        typeof serverData?.totalSentCount === 'number'
          ? Math.max(serverData.totalSentCount, sent.length)
          : sent.length,
      totalReceivedCount: Math.max(
        typeof serverData?.totalReceivedCount === 'number' ? serverData.totalReceivedCount : 0,
        cloudInbox?.totalReceivedCount || 0,
        received.length
      ),
      totalCashbackCoins:
        typeof serverData?.totalCashbackCoins === 'number'
          ? Math.max(serverData.totalCashbackCoins, computedCashback)
          : computedCashback,
      ledgerSource: String(
        serverData?.ledgerSource || (cloudInbox ? 'cloud_recipient_inbox' : vaultHist ? 'cloud_vault' : 'local_cache')
      ),
      resolvedUserId: resolvedId,
      ledgerUpdatedAt: String(serverData?.ledgerUpdatedAt || new Date().toISOString()),
    };
  },

  async getCoinRecharges(adminPassword: string) {
    const res = await apiFetch('/api/admin/coin-recharges', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminPassword }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to fetch coin recharges');
    return data.coinRecharges || [];
  },

  async approveCoinRecharge(rechargeId: string, adminPassword: string) {
    const res = await apiFetch(`/api/admin/coin-recharges/${rechargeId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminPassword }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to approve coin recharge');
    const order = data.order || data.recharge;
    await Promise.allSettled([
      ...(order ? [pushCoinRechargeToCloud(order)] : []),
      ...(data.user
        ? [
            syncUserToFirestore(data.user, true),
            syncUserAndHistoryToCloud(data.user, {
              coinTransactions: data.transaction ? [data.transaction] : [],
            }),
          ]
        : []),
    ]);
    if (data.user) saveUserToLocalBackup(data.user, resolvePasswordForUser(data.user));
    return data;
  },

  async rejectCoinRecharge(rechargeId: string, reason: string, adminPassword: string) {
    const res = await apiFetch(`/api/admin/coin-recharges/${rechargeId}/reject`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminPassword, reason }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to reject coin recharge');
    const order = data.order || data.recharge;
    if (order) await pushCoinRechargeToCloud(order).catch(() => false);
    return data;
  },

  async getUserCoinRecharges(userId: string) {
    const res = await apiFetch(`/api/game/user-recharges/${userId}`);
    const data = await res.json();
    return data.recharges || [];
  },

  async getVoiceRooms(viewerId?: string, q?: string) {
    const params = new URLSearchParams();
    if (viewerId) params.set('viewerId', viewerId);
    if (q) params.set('q', q);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const res = await apiFetch(`/api/game/voice-rooms${qs}`);
    return await res.json();
  },

  async getMyPersonalVoiceRoom(userId: string, viewerId?: string) {
    const qs = viewerId ? `?viewerId=${encodeURIComponent(viewerId)}` : '';
    const res = await apiFetch(`/api/game/voice-rooms/my-room/${encodeURIComponent(userId)}${qs}`);
    return await res.json();
  },

  async lookupVoiceRoom(query: string, viewerId?: string) {
    const qs = viewerId ? `?viewerId=${encodeURIComponent(viewerId)}` : '';
    const res = await apiFetch(`/api/game/voice-rooms/lookup/${encodeURIComponent(query)}${qs}`);
    return await res.json();
  },

  async getVoiceRoomState(roomId?: string, viewerId?: string) {
    const qs = viewerId ? `?viewerId=${encodeURIComponent(viewerId)}` : '';
    const url = roomId
      ? `/api/game/voice-rooms/${encodeURIComponent(roomId)}${qs}`
      : `/api/game/voice-room${qs}`;
    const res = await apiFetch(url);
    return await res.json();
  },

  async createVoiceRoom(payload: {
    userId: string;
    title: string;
    topic: string;
    category: string;
    isPrivate?: boolean;
    passcode?: string;
    hostName?: string;
    hostAvatar?: string;
    hostLevel?: number;
    hostCharms?: number;
    wallpaperId?: string;
    customWallpaperUrl?: string;
    stageLayout?: 'classic_8' | 'heart_stage' | 'event_hall' | 'watch_party';
    youtubeVideoUrl?: string;
    roomTier?: VoiceRoomTierId;
  }) {
    try {
      const res = await apiFetch('/api/game/voice-rooms/create', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.user) this.setStoredUser(data.user);
      return data;
    } catch (e: any) {
      return { success: false, message: e?.message || 'नेटवर्क समस्या के कारण कमरा नहीं बन सका' };
    }
  },

  async upgradeVoiceRoomTier(roomId: string, userId: string, tierId: VoiceRoomTierId) {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(roomId)}/upgrade-tier`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, tierId }),
    });
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  async startVoiceRoomPk(roomId: string, userId: string, title?: string, durationSeconds = 180) {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(roomId)}/pk/start`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, title, durationSeconds }),
    });
    return await res.json();
  },

  async voteVoiceRoomPk(roomId: string, userId: string, side: 'red' | 'blue', coinsToSpend = 0) {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(roomId)}/pk/vote`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, side, coinsToSpend }),
    });
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  async endVoiceRoomPk(roomId: string, userId: string) {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(roomId)}/pk/end`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    });
    return await res.json();
  },

  async joinVoiceRoom(roomId: string, userId: string, passcode?: string) {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(roomId)}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, passcode }),
    });
    const data = await res.json();
    if (data?.success && data.user) {
      const stored = this.getStoredUser();
      if (!stored || stored.userId.toLowerCase() === data.user.userId.toLowerCase()) {
        this.setStoredUser(data.user);
      }
      void syncUserAndHistoryToCloud(data.user, {
        joinedRooms: data.joinedRoomRecord ? [data.joinedRoomRecord] : data.user.joinedRooms || [],
      }).catch(() => {});
    } else if (data?.success && data.joinedRoomRecord) {
      void pushJoinedRoomToCloud(userId, data.joinedRoomRecord).catch(() => {});
    }
    return data;
  },

  async leaveVoiceRoom(roomId: string, userId: string) {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(roomId)}/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    });
    return await res.json();
  },

  async toggleFollowVoiceRoom(roomId: string, userId: string) {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(roomId)}/follow`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    });
    return await res.json();
  },

  async updateVoiceRoomDesign(
    roomId: string,
    payload: {
      userId: string;
      title?: string;
      topic?: string;
      category?: string;
      wallpaperId?: string;
      customWallpaperUrl?: string;
      stageLayout?: 'classic_8' | 'heart_stage' | 'event_hall' | 'watch_party';
      youtubeVideoUrl?: string;
      youtubeVideoTitle?: string;
      isPrivate?: boolean;
      passcode?: string;
    }
  ) {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(roomId)}/update-design`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await res.json();
  },

  async inviteToVoiceRoom(roomId: string, senderUserId: string, targetUserIds: string[]) {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(roomId)}/invite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ senderUserId, targetUserIds }),
    });
    return await res.json();
  },

  async setVoiceRoomEffect(roomId: string, userId: string, effect: RoomAtmosphereEffect) {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(roomId)}/set-effect`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, effect }),
    });
    return await res.json();
  },

  async dropVoiceRoomPacket(
    roomId: string,
    payload: {
      userId: string;
      packetType: 'red' | 'blue';
      totalCoins: number;
      maxClaims: number;
      message?: string;
    }
  ): Promise<{
    success: boolean;
    message?: string;
    packet?: RoomPacketDrop;
    user?: UserProfile;
    roomPayload?: any;
  }> {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(roomId)}/drop-packet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user, {
        ...(data.transaction ? { coinTransactions: [data.transaction] } : {}),
      }).catch(() => {});
    }
    return data;
  },

  async claimVoiceRoomPacket(
    roomId: string,
    userId: string,
    packetId: string
  ): Promise<{
    success: boolean;
    message?: string;
    coinsWon?: number;
    xpWon?: number;
    packetType?: 'red' | 'blue';
    user?: UserProfile;
    roomPayload?: any;
  }> {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(roomId)}/claim-packet`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, packetId }),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user, {
        ...(data.transaction ? { coinTransactions: [data.transaction] } : {}),
      }).catch(() => {});
    }
    return data;
  },

  async takeVoiceSeat(userId: string, seatIndex: number, roomId?: string) {
    const url = roomId ? `/api/game/voice-rooms/${encodeURIComponent(roomId)}/take-seat` : '/api/game/voice-room/take-seat';
    const res = await apiFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, seatIndex, roomId }),
    });
    return await res.json();
  },

  async leaveVoiceSeat(userId: string, roomId?: string) {
    const url = roomId ? `/api/game/voice-rooms/${encodeURIComponent(roomId)}/leave-seat` : '/api/game/voice-room/leave-seat';
    const res = await apiFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, roomId }),
    });
    return await res.json();
  },

  async sendVoiceRoomChat(userId: string, text: string, isGift = false, roomId?: string) {
    const url = roomId ? `/api/game/voice-rooms/${encodeURIComponent(roomId)}/chat` : '/api/game/voice-room/chat';
    const res = await apiFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, text, isGift, roomId }),
    });
    return await res.json();
  },

  async sendVoiceAudioClip(
    userId: string,
    audioDataUrl: string,
    durationSec: number,
    roomId?: string,
    voiceEffect?: { id: string; name: string; icon: string }
  ) {
    const url = roomId ? `/api/game/voice-rooms/${encodeURIComponent(roomId)}/voice-audio` : '/api/game/voice-room/voice-audio';
    const res = await apiFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, audioDataUrl, durationSec, roomId, voiceEffect }),
    });
    return await res.json();
  },

  async manageVoiceSeatHostAction(payload: {
    roomId: string;
    hostUserId: string;
    action: 'mute' | 'unmute' | 'kick' | 'update_topic' | 'lock_seat' | 'unlock_seat' | 'set_youtube';
    seatIndex?: number;
    newTopic?: string;
    youtubeVideoUrl?: string;
    youtubeVideoTitle?: string;
  }) {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(payload.roomId)}/host-action`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await res.json();
  },

  async manageVoiceRoomAdmins(roomId: string, ownerUserId: string, targetUserId: string, action: 'promote' | 'demote') {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(roomId)}/admins`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ownerUserId, targetUserId, action }),
    });
    return await res.json();
  },

  async inviteVisitorToVoiceSeat(roomId: string, actorUserId: string, targetUserId: string, seatIndex?: number) {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(roomId)}/invite-to-seat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ actorUserId, targetUserId, seatIndex }),
    });
    return await res.json();
  },

  async setVoiceRoomStageGame(roomId: string, userId: string, gameKey: string | null, gameTitle?: string) {
    const res = await apiFetch(`/api/game/voice-rooms/${encodeURIComponent(roomId)}/set-game`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, gameKey, gameTitle }),
    });
    return await res.json();
  },

  async getRealCommunityPlayers() {
    const res = await apiFetch('/api/community/real-players');
    const data = await res.json();
    return data.players || [];
  },

  async getPlayerProfile(userIdOrUsername: string, viewerId?: string) {
    const qs = viewerId ? `?viewerId=${encodeURIComponent(viewerId)}` : '';
    const res = await apiFetch(`/api/community/player-profile/${encodeURIComponent(userIdOrUsername)}${qs}`);
    return await res.json();
  },

  async checkUsernameAvailability(username: string, currentUserId?: string): Promise<{
    success: boolean;
    valid: boolean;
    available: boolean;
    normalized: string;
    message: string;
  }> {
    const qs = new URLSearchParams({
      username: username || '',
      ...(currentUserId ? { currentUserId } : {}),
    });
    const res = await apiFetch(`/api/users/check-username?${qs.toString()}`);
    return await res.json();
  },

  async searchUsersByUsername(q: string, currentUserId?: string) {
    const qs = new URLSearchParams({
      q: q || '',
      ...(currentUserId ? { currentUserId } : {}),
    });
    const res = await apiFetch(`/api/users/search?${qs.toString()}`);
    return await res.json();
  },

  async toggleFriend(userId: string, targetUserId: string) {
    const res = await apiFetch('/api/friends/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, targetUserId }),
    });
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  async getFriendsHub(userId: string, q = ''): Promise<FriendsHubPayload> {
    const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
    const res = await apiFetch(`/api/friends/hub/${encodeURIComponent(userId)}${qs}`);
    return await res.json();
  },

  async sendFriendRequest(fromUserId: string, targetUserId: string) {
    const res = await apiFetch('/api/friends/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fromUserId, targetUserId }),
    });
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  async respondFriendRequest(userId: string, requestId: string, action: 'accept' | 'reject') {
    const res = await apiFetch('/api/friends/respond', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, requestId, action }),
    });
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  async createFriendGroup(payload: { userId: string; name: string; description?: string; memberIds?: string[] }) {
    const res = await apiFetch('/api/friends/groups/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await res.json();
  },

  async inviteToFriendGroup(roomId: string, memberIds: string[]) {
    const res = await apiFetch(`/api/friends/groups/${encodeURIComponent(roomId)}/invite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ memberIds }),
    });
    return await res.json();
  },

  async getBots() {
    const res = await apiFetch('/api/game/bots');
    return await res.json();
  },

  async inviteBotToSeat(botId: string, seatIndex?: number, roomId?: string) {
    const url = roomId ? `/api/game/voice-rooms/${encodeURIComponent(roomId)}/invite-bot` : '/api/game/voice-room/invite-bot';
    const res = await apiFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botId, seatIndex, roomId }),
    });
    return await res.json();
  },

  async summonAllBots(roomId?: string) {
    const url = roomId ? `/api/game/voice-rooms/${encodeURIComponent(roomId)}/summon-all-bots` : '/api/game/voice-room/summon-all-bots';
    const res = await apiFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ roomId }),
    });
    return await res.json();
  },

  async interactWithBot(botCode: string, userId: string, actionType?: string, roomId?: string) {
    const url = roomId ? `/api/game/voice-rooms/${encodeURIComponent(roomId)}/bot-interact` : '/api/game/voice-room/bot-interact';
    const res = await apiFetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ botCode, userId, actionType, roomId }),
    });
    return await res.json();
  },

  // ---------------- User Complaints & Grievance Database ----------------
  async submitComplaint(payload: {
    userId: string;
    userName?: string;
    userPhone?: string;
    category: string;
    subject: string;
    description: string;
    proofScreenshot?: string;
  }): Promise<{ success: boolean; message: string; complaint?: UserComplaint }> {
    const res = await apiFetch('/api/complaints', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.success && data.complaint) {
      void pushComplaintToCloud(data.complaint).catch(() => {});
    }
    return data;
  },

  async getUserComplaints(userId: string): Promise<UserComplaint[]> {
    try {
      const res = await apiFetch(`/api/complaints/user/${encodeURIComponent(userId)}`);
      const data = await res.json();
      return data.complaints || [];
    } catch {
      return [];
    }
  },

  async getAdminComplaints(adminPassword: string, status?: string): Promise<UserComplaint[]> {
    const query = new URLSearchParams();
    if (status) query.set('status', status);
    const qs = query.toString() ? `?${query.toString()}` : '';
    const res = await apiFetch(`/api/admin/complaints${qs}`, {
      headers: { 'x-admin-password': adminPassword },
    });
    const data = await res.json();
    return data.complaints || [];
  },

  async respondToComplaint(
    complaintId: string,
    payload: {
      adminPassword: string;
      response: string;
      status?: 'in_progress' | 'resolved' | 'rejected';
      refundCoins?: number;
    }
  ): Promise<{ success: boolean; message: string; complaint?: UserComplaint; user?: UserProfile }> {
    const res = await apiFetch(`/api/admin/complaints/${encodeURIComponent(complaintId)}/respond`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.success && data.complaint) {
      void pushComplaintToCloud(data.complaint).catch(() => {});
    }
    if (data.success && data.user) {
      void syncUserToFirestore(data.user, true).catch(() => {});
      const vaultPass = resolvePasswordForUser(data.user);
      if (vaultPass) void pushDeviceSyncVault(data.user, vaultPass).catch(() => {});
    }
    return data;
  },

  // ---------------- Game Play History & Coin Audit Ledger ----------------
  async recordGamePlay(payload: {
    userId: string;
    gameId?: string;
    gameName: string;
    betCoins: number;
    wonCoins: number;
    durationSeconds?: number;
    details?: string;
  }): Promise<{ success: boolean; user?: UserProfile; record?: GamePlayRecord }> {
    const res = await apiFetch('/api/game/record-play', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user, {
        gamePlayHistory: data.record ? [data.record] : [],
      }).catch(() => {});
    } else if (data.record) {
      void pushGamePlayToCloud(data.record).catch(() => {});
    }
    return data;
  },

  async getGamePlayHistory(userId: string): Promise<GamePlayRecord[]> {
    let serverList: GamePlayRecord[] = [];
    try {
      const res = await apiFetch(`/api/game/history/${encodeURIComponent(userId)}`);
      const data = await res.json();
      if (Array.isArray(data.history)) serverList = data.history;
    } catch {
      serverList = [];
    }
    const stored = this.getStoredUser();
    const pass = stored && stored.userId.toLowerCase() === userId.toLowerCase() ? resolvePasswordForUser(stored) : '';
    const vaultHist = pass ? await pullHistoryVault(userId, pass).catch(() => null) : null;
    const cache = readLedgerCache(userId);
    return mergeUniqueRecords<GamePlayRecord>(
      serverList,
      [...(vaultHist?.gamePlayHistory || []), ...(cache.gamePlayHistory || [])],
      'playedAt',
      150
    );
  },

  async getCoinHistory(userId: string): Promise<CoinTransactionRecord[]> {
    let serverList: CoinTransactionRecord[] = [];
    try {
      const res = await apiFetch(`/api/game/coin-history/${encodeURIComponent(userId)}`);
      const data = await res.json();
      if (Array.isArray(data.transactions)) serverList = data.transactions;
    } catch {
      serverList = [];
    }
    const stored = this.getStoredUser();
    const pass = stored && stored.userId.toLowerCase() === userId.toLowerCase() ? resolvePasswordForUser(stored) : '';
    const vaultHist = pass ? await pullHistoryVault(userId, pass).catch(() => null) : null;
    const cache = readLedgerCache(userId);
    return mergeUniqueRecords<CoinTransactionRecord>(
      serverList,
      [...(vaultHist?.coinTransactions || []), ...(cache.coinTransactions || [])],
      'timestamp',
      150
    );
  },

  async getCompleteProfileBundle(userId: string): Promise<UserCompleteProfileBundle> {
    let serverBundle: any = null;
    try {
      const res = await apiFetch(`/api/user/${encodeURIComponent(userId)}/complete-profile-bundle`);
      const data = await res.json();
      if (data?.success) serverBundle = data;
    } catch {
      serverBundle = null;
    }

    const stored = this.getStoredUser();
    const isSelf = stored && stored.userId.toLowerCase() === userId.toLowerCase();
    const pass = isSelf ? resolvePasswordForUser(stored) : '';
    const [cloudVaultUser, cloudHistoryVault, cloudInbox] = await Promise.all([
      pass ? pullUserFromDeviceVault(userId, pass).catch(() => null) : Promise.resolve(null),
      pass ? pullHistoryVault(userId, pass).catch(() => null) : Promise.resolve(null),
      pullRecipientGiftInboxFromCloud(userId).catch(() => null),
    ]);

    const cache = readLedgerCache(userId);
    let baseUser: UserProfile = {
      ...(stored || ({} as UserProfile)),
      ...(serverBundle?.user || {}),
      ...(cloudVaultUser && shouldAdoptCloudUserSnapshot((serverBundle?.user || stored || {}) as UserProfile, cloudVaultUser)
        ? cloudVaultUser
        : {}),
    };

    if (cloudInbox) {
      baseUser = {
        ...baseUser,
        charms: Math.max(Number(baseUser.charms || 0), Number(cloudInbox.totalReceivedCharms || 0)),
        receivedGifts: mergeReceivedGiftsWalls(baseUser.receivedGifts, cloudInbox.receivedGifts),
      };
      if (
        isSelf &&
        serverBundle?.giftHistory?.ledgerSource !== 'backend_ledger' &&
        (cloudInbox.recentGifts.length > 0 || Object.keys(cloudInbox.receivedGifts).length > 0)
      ) {
        try {
          const recRes = await apiFetch('/api/game/reconcile-received-gifts', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              userId: baseUser.userId || userId,
              recentGifts: cloudInbox.recentGifts,
              receivedGifts: cloudInbox.receivedGifts,
              totalReceivedCharms: cloudInbox.totalReceivedCharms,
            }),
          });
          const recData = await recRes.json();
          if (recData?.success && recData.user) {
            baseUser = {
              ...baseUser,
              coins: Math.max(Number(baseUser.coins || 0), Number(recData.user.coins || 0)),
              charms: Math.max(Number(baseUser.charms || 0), Number(recData.user.charms || 0)),
              receivedGifts: mergeReceivedGiftsWalls(baseUser.receivedGifts, recData.user.receivedGifts),
            };
          }
        } catch {
          // non-fatal offline reconciliation
        }
      }
    }

    const coinTransactions = mergeUniqueRecords<CoinTransactionRecord>(
      serverBundle?.coinTransactions || [],
      [...(cloudHistoryVault?.coinTransactions || []), ...(cache.coinTransactions || [])],
      'timestamp',
      150
    );
    const canonicalUidLower = String(baseUser.userId || userId).toLowerCase();
    const serverGiftList: GiftHistoryRecord[] = Array.isArray(serverBundle?.giftHistory)
      ? serverBundle.giftHistory
      : Array.isArray(serverBundle?.giftHistory?.all)
      ? serverBundle.giftHistory.all
      : [];
    const giftHistory = mergeUniqueRecords<GiftHistoryRecord>(
      serverGiftList,
      [...(cloudHistoryVault?.giftHistory || []), ...(cache.giftHistory || []), ...(cloudInbox?.recentGifts || [])],
      'createdAt',
      250
    ).filter(
      g =>
        String(g.senderId || '').toLowerCase() === canonicalUidLower ||
        String(g.recipientId || '').toLowerCase() === canonicalUidLower
    );
    const gamePlayHistory = mergeUniqueRecords<GamePlayRecord>(
      serverBundle?.gamePlayHistory || [],
      [...(cloudHistoryVault?.gamePlayHistory || []), ...(cache.gamePlayHistory || [])],
      'playedAt',
      150
    );
    const joinedRooms = mergeUniqueRecords<JoinedRoomRecord>(
      serverBundle?.joinedRooms || baseUser.joinedRooms || [],
      [...(cloudHistoryVault?.joinedRooms || []), ...(cache.joinedRooms || [])],
      'lastVisitedAt',
      50
    );

    if (baseUser.userId && joinedRooms.length > 0) {
      baseUser.joinedRooms = joinedRooms;
    }
    if (isSelf && baseUser.userId) {
      upsertLedgerCache(baseUser.userId, { coinTransactions, giftHistory, gamePlayHistory, joinedRooms });
      this.setStoredUser(baseUser);
    }

    const giftSent = giftHistory.filter(g => String(g.senderId || '').toLowerCase() === canonicalUidLower);
    const giftReceived = giftHistory.filter(g => String(g.recipientId || '').toLowerCase() === canonicalUidLower);
    const computedSentCoins = giftSent.reduce((sum, g) => sum + Math.max(0, Number(g.coinsSpent ?? g.coinCost ?? 0)), 0);
    const computedReceivedCharms = giftReceived.reduce((sum, g) => sum + Math.max(0, Number(g.charmsEarned ?? g.charmValue ?? 0)), 0);
    const computedReceivedCoinsReturn = giftReceived.reduce((sum, g) => sum + Math.max(0, Number(g.recipientCoinsReturn ?? 0)), 0);
    const computedReceivedGiftItems = giftReceived.reduce((sum, g) => sum + Math.max(1, Number(g.quantity) || 1), 0);
    const computedCashback = giftSent.reduce((sum, g) => sum + Math.max(0, Number(g.cashbackCoins ?? 0)), 0);

    const totalSentCoins =
      typeof serverBundle?.giftHistory?.totalSentCoins === 'number'
        ? Math.max(serverBundle.giftHistory.totalSentCoins, computedSentCoins)
        : computedSentCoins;
    const totalReceivedCharms = Math.max(
      typeof serverBundle?.giftHistory?.totalReceivedCharms === 'number' ? serverBundle.giftHistory.totalReceivedCharms : 0,
      cloudInbox?.totalReceivedCharms || 0,
      computedReceivedCharms
    );
    const totalReceivedCoinsReturn = Math.max(
      typeof serverBundle?.giftHistory?.totalReceivedCoinsReturn === 'number'
        ? serverBundle.giftHistory.totalReceivedCoinsReturn
        : 0,
      cloudInbox?.totalReceivedCoinsReturn || 0,
      computedReceivedCoinsReturn
    );
    const totalReceivedGiftItems = Math.max(
      typeof serverBundle?.giftHistory?.totalReceivedGiftItems === 'number'
        ? serverBundle.giftHistory.totalReceivedGiftItems
        : 0,
      cloudInbox?.totalReceivedGiftItems || 0,
      computedReceivedGiftItems
    );

    return {
      success: true,
      user: baseUser,
      coinTransactions,
      giftHistory: {
        sent: giftSent,
        received: giftReceived,
        all: giftHistory,
        totalSentCoins,
        totalReceivedCharms,
        totalReceivedCoinsReturn,
        totalReceivedGiftItems,
        totalSentCount:
          typeof serverBundle?.giftHistory?.totalSentCount === 'number'
            ? Math.max(serverBundle.giftHistory.totalSentCount, giftSent.length)
            : giftSent.length,
        totalReceivedCount: Math.max(
          typeof serverBundle?.giftHistory?.totalReceivedCount === 'number'
            ? serverBundle.giftHistory.totalReceivedCount
            : 0,
          cloudInbox?.totalReceivedCount || 0,
          giftReceived.length
        ),
        totalCashbackCoins:
          typeof serverBundle?.giftHistory?.totalCashbackCoins === 'number'
            ? Math.max(serverBundle.giftHistory.totalCashbackCoins, computedCashback)
            : computedCashback,
        ledgerSource:
          serverBundle?.giftHistory?.ledgerSource ||
          (cloudInbox ? 'cloud_recipient_inbox' : cloudHistoryVault ? 'cloud_vault' : 'local_cache'),
        resolvedUserId: baseUser.userId || userId,
        ledgerUpdatedAt: serverBundle?.giftHistory?.ledgerUpdatedAt || new Date().toISOString(),
      },
      gamePlayHistory,
      joinedRooms,
      gamingSummary: computeClientGamingSummary(baseUser, gamePlayHistory),
    };
  },

  async getProfileHistory(userId: string): Promise<ProfileAuditRecord[]> {
    try {
      const res = await apiFetch(`/api/user/${encodeURIComponent(userId)}/profile-history`);
      const data = await res.json();
      return data.history || [];
    } catch {
      return [];
    }
  },

  // ---------------- Online Presence & Session Heartbeat ("कब से कब तक ऑन रहा") ----------------
  async sendHeartbeat(payload: {
    userId: string;
    sessionId?: string;
    deviceType?: string;
    deviceName?: string;
    browser?: string;
    os?: string;
  }): Promise<{
    success: boolean;
    sessionId: string;
    durationMinutes: number;
    totalOnlineMinutes: number;
    totalDaysPlayed: number;
  }> {
    const res = await apiFetch('/api/user/heartbeat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return await res.json();
  },

  async endSession(userId: string, sessionId?: string): Promise<{ success: boolean }> {
    try {
      const res = await apiFetch('/api/user/session-end', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId, sessionId }),
      });
      return await res.json();
    } catch {
      return { success: false };
    }
  },

  async getUserSessionHistory(userId: string): Promise<OnlineActivitySession[]> {
    try {
      const res = await apiFetch(`/api/user/${encodeURIComponent(userId)}/session-history`);
      const data = await res.json();
      return data.sessions || [];
    } catch {
      return [];
    }
  },

  async getAdminActivityOverview(adminPassword: string): Promise<{
    success: boolean;
    totalUsers: number;
    onlineCount: number;
    onlineUsers: any[];
    recentSessions: OnlineActivitySession[];
  }> {
    const res = await apiFetch('/api/admin/users/activity-overview', {
      headers: { 'x-admin-password': adminPassword },
    });
    return await res.json();
  },

  // ---------------- Server-side State Persistence (No localStorage dependency) ----------------
  async saveServerState(
    userId: string,
    state: {
      claimedTasksDate?: string;
      claimedTasksList?: string[];
      openedTimedBoxes?: string[];
      unlockedRooms?: string[];
      roomTheme?: string;
      voiceEffect?: string;
    }
  ): Promise<{ success: boolean; user?: UserProfile }> {
    const res = await apiFetch(`/api/user/${encodeURIComponent(userId)}/server-state`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(state),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
    }
    return data;
  },

  // ---------------- 7-Photo Home Popup Slider System ----------------
  async getHomeSliderPhotos(): Promise<HomeSliderPhoto[]> {
    let list: HomeSliderPhoto[] = [];
    try {
      const res = await apiFetch('/api/home-slider-photos');
      const data = await res.json();
      if (Array.isArray(data.photos)) list = data.photos;
    } catch {
      // ignore local fetch error
    }
    try {
      const cloudCfg = await fetchPlatformConfigFromFirestore();
      if (Array.isArray(cloudCfg?.homeSliderPhotos) && cloudCfg.homeSliderPhotos.length > 0) {
        list = cloudCfg.homeSliderPhotos;
        applyStaticCloudConfig(null, null, list);
      }
    } catch {
      // ignore cloud fetch error
    }
    return list;
  },

  async saveHomeSliderPhotos(adminPassword: string, photos: Partial<HomeSliderPhoto>[]): Promise<{ success: boolean; message: string; photos: HomeSliderPhoto[] }> {
    const res = await apiFetch('/api/admin/home-slider-photos', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminPassword, photos }),
    });
    const data = await res.json();
    if (data.success && Array.isArray(data.photos)) {
      await pushPlatformConfigToFirestore(undefined, undefined, data.photos).catch(() => false);
    }
    return data;
  },

  // ---------------- Contact & Telegram Inquiries ----------------
  async submitContactMessage(payload: {
    name: string;
    email: string;
    phone?: string;
    telegramUsername?: string;
    subject?: string;
    message: string;
  }): Promise<{ success: boolean; message: string; contactMessage?: ContactMessage }> {
    const res = await apiFetch('/api/contact/messages', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.success && data.contactMessage) {
      void pushContactMessageToCloud(data.contactMessage).catch(() => {});
    }
    return data;
  },

  async getAdminContactMessages(adminPassword: string): Promise<ContactMessage[]> {
    const res = await apiFetch('/api/admin/contact-messages', {
      headers: { 'x-admin-password': adminPassword },
    });
    const data = await res.json();
    return data.messages || [];
  },

  async replyContactMessage(id: string, adminPassword: string, adminReply: string, status = 'replied') {
    const res = await apiFetch(`/api/admin/contact-messages/${encodeURIComponent(id)}/reply`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminPassword, adminReply, status }),
    });
    const data = await res.json();
    if (data.success && data.contactMessage) {
      void pushContactMessageToCloud(data.contactMessage).catch(() => {});
    }
    return data;
  },

  // ---------------- Admin User Profile Editor ----------------
  async editUserDetails(userId: string, adminPassword: string, updates: any): Promise<{ success: boolean; message: string; user: UserProfile; coinTransaction?: CoinTransactionRecord | null }> {
    const res = await apiFetch(`/api/admin/user/${encodeURIComponent(userId)}/edit-details`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminPassword, ...updates }),
    });
    const data = await res.json();
    if (data.success && data.user) {
      const vaultPass = resolvePasswordForUser(data.user);
      saveUserToLocalBackup(data.user, vaultPass);
      await Promise.allSettled([
        syncUserToFirestore(data.user, true),
        ...(vaultPass ? [pushDeviceSyncVault(data.user, vaultPass)] : []),
        pushPublicSponsorToCloud(data.user),
        ...(data.coinTransaction
          ? [
              pushCoinTransactionToCloud(data.coinTransaction),
              syncUserAndHistoryToCloud(data.user, { coinTransactions: [data.coinTransaction] }),
            ]
          : []),
      ]);
    }
    return data;
  },

  detectClientDevice(): { deviceType: 'mobile' | 'desktop' | 'tablet'; deviceName: string; browser: string; os: string } {
    if (typeof window === 'undefined') {
      return { deviceType: 'desktop', deviceName: 'Server Node', browser: 'Node', os: 'Linux' };
    }
    const ua = navigator.userAgent;
    const isMobile = /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua);
    const isTablet = /(ipad|tablet|(android(?!.*mobile))|(windows(?!.*phone)(.*touch))|kindle|playbook|silk|(puffin(?!.*(IP|AP|WP))))/i.test(ua);
    const deviceType: 'mobile' | 'desktop' | 'tablet' = isTablet ? 'tablet' : isMobile ? 'mobile' : 'desktop';

    let browser = 'Chrome';
    if (ua.includes('Firefox')) browser = 'Firefox';
    else if (ua.includes('Safari') && !ua.includes('Chrome')) browser = 'Safari';
    else if (ua.includes('Edge') || ua.includes('Edg/')) browser = 'Edge';

    let os = 'Android';
    if (ua.includes('Windows')) os = 'Windows';
    else if (ua.includes('iPhone') || ua.includes('iPad')) os = 'iOS';
    else if (ua.includes('Macintosh')) os = 'MacOS';

    const deviceName = isMobile ? `${os} Smartphone` : `${os} Desktop (${browser})`;
    return { deviceType, deviceName, browser, os };
  },

  // ---------------- User Self Profile Pic Upload ----------------
  async uploadUserAvatar(userId: string, avatarDataUrl: string): Promise<{ success: boolean; message: string; avatar: string; user: UserProfile }> {
    const res = await apiFetch(`/api/user/${encodeURIComponent(userId)}/avatar`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ avatar: avatarDataUrl }),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
    }
    return data;
  },

  // ---------------- Authentic Real Player Online Counter ----------------
  async getRealOnlineCount(): Promise<{
    success: boolean;
    realCount: number;
    onlinePlayers: Array<{ userId: string; fullName: string; avatar?: string; gameLevel: number; clanName: string; lastActive?: string }>;
  }> {
    try {
      const res = await apiFetch('/api/community/real-online-count');
      return await res.json();
    } catch {
      return { success: true, realCount: 0, onlinePlayers: [] };
    }
  },

  // ---------------- Real Verified Task System (Daily, Activeness Chests, Growth & Family) ----------------
  async getTasksStatus(userId: string): Promise<{
    success: boolean;
    tasks: RealTaskStatus[];
    todayActiveness?: number;
    activenessChests?: import('../types/index.ts').ActivenessChestStatus[];
    growthTasks?: import('../types/index.ts').GrowthTaskStatus[];
    familyTasks?: import('../types/index.ts').FamilyTaskStatus[];
    tasksCompletedCount: number;
    claimedChestMilestones: string[];
    timeMeta?: import('../types/index.ts').LiveTimeMeta;
    user?: UserProfile;
  }> {
    const res = await apiFetch(`/api/tasks/${encodeURIComponent(userId)}`);
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  async recordTaskAction(userId: string, eventType: TaskEventType, incrementBy = 1) {
    const res = await apiFetch('/api/tasks/track', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, eventType, incrementBy }),
    });
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  async claimVerifiedTask(userId: string, taskId: string): Promise<{
    success: boolean;
    message: string;
    coinsAwarded?: number;
    coinsEarned?: number;
    xpAwarded?: number;
    xpEarned?: number;
    activenessEarned?: number;
    todayActiveness?: number;
    user?: UserProfile;
    tasks?: RealTaskStatus[];
  }> {
    const res = await apiFetch('/api/tasks/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, taskId }),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user).catch(() => {});
    }
    return data;
  },

  async claimActivenessChest(userId: string, threshold: number): Promise<{
    success: boolean;
    message: string;
    coinsEarned?: number;
    xpEarned?: number;
    activenessChests?: import('../types/index.ts').ActivenessChestStatus[];
    user?: UserProfile;
  }> {
    const res = await apiFetch('/api/tasks/claim-activeness-chest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, threshold }),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user).catch(() => {});
    }
    return data;
  },

  async claimGrowthTask(userId: string, taskId: string): Promise<{
    success: boolean;
    message: string;
    coinsEarned?: number;
    xpEarned?: number;
    growthTasks?: import('../types/index.ts').GrowthTaskStatus[];
    user?: UserProfile;
  }> {
    const res = await apiFetch('/api/tasks/claim-growth', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, taskId }),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user).catch(() => {});
    }
    return data;
  },

  async claimFamilyTask(userId: string, taskId: string): Promise<{
    success: boolean;
    message: string;
    coinsEarned?: number;
    xpEarned?: number;
    activenessEarned?: number;
    todayActiveness?: number;
    familyTasks?: import('../types/index.ts').FamilyTaskStatus[];
    user?: UserProfile;
  }> {
    const res = await apiFetch('/api/tasks/claim-family', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, taskId }),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user).catch(() => {});
    }
    return data;
  },

  async claimTaskMilestoneChest(userId: string, chestId: string): Promise<{
    success: boolean;
    message: string;
    coinsAwarded?: number;
    xpAwarded?: number;
    user?: UserProfile;
  }> {
    const res = await apiFetch('/api/tasks/claim-chest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, chestId }),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user).catch(() => {});
    }
    return data;
  },

  // ---------------- Real Coins Store: Quality-Tiered Frames, VIP & Rooms ----------------
  async buyAvatarFrame(userId: string, frameVariant: string): Promise<{
    success: boolean;
    code?: string;
    message: string;
    requiredCoins?: number;
    currentCoins?: number;
    user?: UserProfile;
  }> {
    const res = await apiFetch('/api/store/buy-frame', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, frameVariant }),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user).catch(() => {});
    }
    return data;
  },

  async equipAvatarFrame(userId: string, frameVariant: string): Promise<{
    success: boolean;
    message: string;
    user?: UserProfile;
  }> {
    const res = await apiFetch('/api/store/equip-frame', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, frameVariant }),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user).catch(() => {});
    }
    return data;
  },

  async buyVipTier(userId: string, vipTier: Exclude<VipTierId, 'none'>): Promise<{
    success: boolean;
    code?: string;
    message: string;
    requiredCoins?: number;
    currentCoins?: number;
    user?: UserProfile;
  }> {
    const res = await apiFetch('/api/store/buy-vip', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, vipTier }),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user).catch(() => {});
    }
    return data;
  },

  async buyRoomTheme(userId: string, themeId: string): Promise<{
    success: boolean;
    code?: string;
    message: string;
    requiredCoins?: number;
    currentCoins?: number;
    user?: UserProfile;
  }> {
    const res = await apiFetch('/api/store/buy-room', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, themeId }),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user).catch(() => {});
    }
    return data;
  },

  // ---------------- Real Community Leaderboard & Clans ----------------
  async getRealLeaderboard(period: 'daily' | 'weekly' | 'monthly' | 'all' = 'daily'): Promise<{
    success: boolean;
    period?: 'daily' | 'weekly' | 'monthly' | 'all';
    topEarners: Array<{
      userId: string;
      username?: string;
      fullName: string;
      avatar?: string;
      frameType?: string;
      vipTier?: string;
      vipTitle?: string;
      gameLevel: number;
      gameXp?: number;
      charms: number;
      coins: number;
      roomAddress?: string;
      isVipRoom?: boolean;
      isOnline?: boolean;
      periodScore?: number;
      periodCoins?: number;
      periodGames?: number;
      periodCharms?: number;
      chosenServiceCode?: string;
    }>;
  }> {
    try {
      const res = await apiFetch(`/api/community/leaderboard?period=${encodeURIComponent(period)}`);
      return await res.json();
    } catch {
      return { success: false, topEarners: [] };
    }
  },

  async trackReferralClick(sponsorIdentifier: string) {
    try {
      const res = await apiFetch('/api/referrals/track-click', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sponsorIdentifier }),
      });
      return await res.json();
    } catch {
      return { success: false };
    }
  },

  async getTopReferrers(currentUserId?: string): Promise<{
    success: boolean;
    topReferrers: import('../types/index.ts').TopReferrerEntry[];
    currentUserRank: import('../types/index.ts').TopReferrerEntry | null;
    totalRankedUsers: number;
  }> {
    try {
      const qs = currentUserId ? `?userId=${encodeURIComponent(currentUserId)}` : '';
      const res = await apiFetch(`/api/community/top-referrers${qs}`);
      return await res.json();
    } catch {
      return { success: false, topReferrers: [], currentUserRank: null, totalRankedUsers: 0 };
    }
  },

  async getRealClans(): Promise<{
    success: boolean;
    clans: Array<{ name: string; membersCount: number; totalLevel: number; totalCharms: number; leaderName: string }>;
  }> {
    try {
      const res = await apiFetch('/api/community/clans');
      return await res.json();
    } catch {
      return { success: false, clans: [] };
    }
  },

  // ---------------- Gift Cards & Digital Vouchers (Real Admin Fulfillment) ----------------
  async getGiftCards(): Promise<GiftCardVoucher[]> {
    try {
      const res = await apiFetch('/api/gift-cards');
      const data = await res.json();
      return data.vouchers || [];
    } catch {
      return [];
    }
  },

  async getGiftCardRedemptions(userId?: string, adminPassword?: string): Promise<GiftCardRedemption[]> {
    try {
      const query = new URLSearchParams();
      if (userId) query.set('userId', userId);
      const qs = query.toString() ? `?${query.toString()}` : '';
      const res = await apiFetch(`/api/gift-cards/redemptions${qs}`, {
        headers: adminPassword ? { 'x-admin-password': adminPassword } : undefined,
      });
      const data = await res.json();
      return data.redemptions || [];
    } catch {
      return [];
    }
  },

  async redeemGiftCard(userId: string, catalogId: string): Promise<{
    success: boolean;
    code?: string;
    message: string;
    redemption?: GiftCardRedemption;
    newBalance?: number;
    user?: UserProfile;
  }> {
    const res = await apiFetch('/api/gift-cards/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, voucherId: catalogId, catalogId }),
    });
    const data = await res.json();
    if (data.redemption) {
      void pushGiftCardToCloud(data.redemption).catch(() => {});
    }
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserToFirestore(data.user, true).catch(() => {});
      const vaultPass = resolvePasswordForUser(data.user);
      if (vaultPass) void pushDeviceSyncVault(data.user, vaultPass).catch(() => {});
    }
    return data;
  },

  async fulfillGiftCardRedemption(
    redemptionId: string,
    voucherCode: string,
    adminPassword: string,
    voucherPin = ''
  ): Promise<{ success: boolean; message: string; redemption?: GiftCardRedemption; user?: UserProfile }> {
    const res = await apiFetch(`/api/admin/gift-cards/${encodeURIComponent(redemptionId)}/fulfill`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ voucherCode, voucherPin, adminPassword }),
    });
    const data = await res.json();
    if (data.success) {
      const vaultPass = data.user ? resolvePasswordForUser(data.user) : '';
      await Promise.allSettled([
        ...(data.redemption ? [pushGiftCardToCloud(data.redemption)] : []),
        ...(data.user
          ? [
              syncUserToFirestore(data.user, true),
              ...(vaultPass ? [pushDeviceSyncVault(data.user, vaultPass)] : []),
            ]
          : []),
      ]);
      if (data.user) saveUserToLocalBackup(data.user, vaultPass);
    }
    return data;
  },

  // ---------------- NWI 3-Level Auto Tree & Non-Working Income ----------------
  async getNwiTree(userId: string): Promise<{ success: boolean; tree: NwiTreeRecord; message?: string }> {
    try {
      const res = await apiFetch(`/api/nwi/tree/${encodeURIComponent(userId)}`);
      return await res.json();
    } catch (err: any) {
      return { success: false, tree: null as any, message: err?.message || 'Network error' };
    }
  },

  async claimNwiReward(userId: string): Promise<{
    success: boolean;
    message: string;
    claimedAmount?: number;
    newBalance?: number;
    user?: UserProfile;
    tree?: NwiTreeRecord;
  }> {
    const res = await apiFetch('/api/nwi/claim-level-reward', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
    }
    return data;
  },

  async activateNwi(userId: string, tierFee: number): Promise<{
    success: boolean;
    message: string;
    tree?: NwiTreeRecord;
    user?: UserProfile;
  }> {
    const res = await apiFetch('/api/nwi/activate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, tierFee }),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
    }
    return data;
  },

  // ---------------- SWI 3.3% Special Recharge App Link (Admin -> Verified User) ----------------
  async shareSwiAppLink(userId: string, swiAppLink: string, swiAppNote: string, adminPassword: string): Promise<{
    success: boolean;
    message: string;
    user?: UserProfile;
  }> {
    const res = await apiFetch(`/api/admin/users/${encodeURIComponent(userId)}/share-swi-app`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ swiAppLink, swiAppNote, adminPassword }),
    });
    const data = await res.json();
    if (data.success && data.user) {
      const vaultPass = resolvePasswordForUser(data.user);
      saveUserToLocalBackup(data.user, vaultPass);
      await Promise.allSettled([
        syncUserToFirestore(data.user, true),
        ...(vaultPass ? [pushDeviceSyncVault(data.user, vaultPass)] : []),
      ]);
    }
    return data;
  },

  // ---------------- REFER Self Plan Upgrade & Same-ID Gamer->Business Upgrade ----------------
  async submitPlanUpgrade(
    userId: string,
    targetServiceCode: string,
    upgradeFee: number,
    paymentUtr: string,
    opts?: { paymentScreenshot?: string; upgradeType?: 'plan_upgrade' | 'gamer_to_business' }
  ): Promise<{ success: boolean; message: string; request?: PlanUpgradeRequest }> {
    const res = await apiFetch('/api/users/upgrade-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId,
        targetServiceCode,
        upgradeFee,
        paymentUtr,
        paymentScreenshot: opts?.paymentScreenshot,
        upgradeType: opts?.upgradeType,
      }),
    });
    const data = await res.json();
    if (data.success && data.request) {
      await pushPlanUpgradeToCloud(data.request).catch(() => false);
    }
    return data;
  },

  async getPlanUpgrades(adminPassword: string): Promise<{ success: boolean; upgrades: PlanUpgradeRequest[] }> {
    try {
      const res = await apiFetch('/api/admin/upgrades', {
        headers: { 'x-admin-password': adminPassword },
      });
      return await res.json();
    } catch {
      return { success: false, upgrades: [] };
    }
  },

  async approvePlanUpgrade(
    upgradeId: string,
    status: 'approved' | 'rejected',
    adminPassword: string
  ): Promise<{ success: boolean; message: string; user?: UserProfile; upgrade?: PlanUpgradeRequest }> {
    const res = await apiFetch(`/api/admin/upgrades/${encodeURIComponent(upgradeId)}/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status, adminPassword }),
    });
    const data = await res.json();
    if (data.success) {
      const vaultPass = data.user ? resolvePasswordForUser(data.user) : '';
      await Promise.allSettled([
        ...(data.upgrade ? [pushPlanUpgradeToCloud(data.upgrade)] : []),
        ...(data.user
          ? [
              syncUserToFirestore(data.user, true),
              ...(vaultPass ? [pushDeviceSyncVault(data.user, vaultPass)] : []),
            ]
          : []),
      ]);
      if (data.user) saveUserToLocalBackup(data.user, vaultPass);
    }
    return data;
  },

  // ---------------- Admin VIP Numeric Room ID Management ----------------
  async checkVipRoomAvailability(
    adminPassword: string,
    roomNumber: string,
    excludeUserId?: string
  ): Promise<{
    success: boolean;
    valid: boolean;
    available: boolean;
    normalized: string;
    isFancyVip: boolean;
    conflictOwner?: string | null;
    message: string;
  }> {
    const res = await apiFetch('/api/admin/vip-rooms/check', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminPassword, roomNumber, excludeUserId }),
    });
    return await res.json();
  },

  async assignVipRoomNumber(
    adminPassword: string,
    targetUserId: string,
    roomNumber: string,
    isVipRoom = true,
    vipRoomLabel = ''
  ): Promise<{
    success: boolean;
    message: string;
    user?: UserProfile;
    room?: any;
  }> {
    const res = await apiFetch('/api/admin/vip-rooms/assign', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminPassword, targetUserId, roomNumber, isVipRoom, vipRoomLabel }),
    });
    const data = await res.json();
    if (data.success && data.user) {
      const vaultPass = resolvePasswordForUser(data.user);
      saveUserToLocalBackup(data.user, vaultPass);
      await Promise.allSettled([
        syncUserToFirestore(data.user, true),
        ...(vaultPass ? [pushDeviceSyncVault(data.user, vaultPass)] : []),
      ]);
    }
    return data;
  },

  async resetVipRoomNumber(
    adminPassword: string,
    targetUserId: string
  ): Promise<{
    success: boolean;
    message: string;
    user?: UserProfile;
    room?: any;
  }> {
    const res = await apiFetch('/api/admin/vip-rooms/reset', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminPassword, targetUserId }),
    });
    const data = await res.json();
    if (data.success && data.user) {
      const vaultPass = resolvePasswordForUser(data.user);
      saveUserToLocalBackup(data.user, vaultPass);
      await Promise.allSettled([
        syncUserToFirestore(data.user, true),
        ...(vaultPass ? [pushDeviceSyncVault(data.user, vaultPass)] : []),
      ]);
    }
    return data;
  },

  // ---------------- Relationship Tokens & Two-Player Bonds / CP ----------------
  async buyRelationshipToken(userId: string, tokenId: string) {
    const res = await apiFetch('/api/social/relationships/buy-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, tokenId }),
    });
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  async requestRelationshipBond(userId: string, targetIdentifier: string, tokenId: string) {
    const res = await apiFetch('/api/social/relationships/request', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, targetIdentifier, tokenId }),
    });
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  async respondRelationshipBond(userId: string, bondId: string, action: 'accept' | 'reject') {
    const res = await apiFetch('/api/social/relationships/respond', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, bondId, action }),
    });
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  async removeRelationshipBond(userId: string, bondId: string) {
    const res = await apiFetch('/api/social/relationships/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, bondId }),
    });
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  // ---------------- ESP PLAY Families (Create, Join, Donate Coins, Invite, Chat + Gifts) ----------------
  async getFamilies(): Promise<{ success: boolean; families: EspFamily[] }> {
    try {
      const res = await apiFetch('/api/families');
      return await res.json();
    } catch {
      return { success: false, families: [] };
    }
  },

  async getFamilyDetail(familyId: string): Promise<{ success: boolean; family?: EspFamily; message?: string }> {
    const res = await apiFetch(`/api/families/${encodeURIComponent(familyId)}`);
    return await res.json();
  },

  async createFamily(userId: string, name: string, emblem: string, motto: string, isOpenJoin = true) {
    const res = await apiFetch('/api/families/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, name, emblem, motto, isOpenJoin }),
    });
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  async joinFamily(familyId: string, userId: string) {
    const res = await apiFetch(`/api/families/${encodeURIComponent(familyId)}/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    });
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  async leaveFamily(familyId: string, userId: string) {
    const res = await apiFetch(`/api/families/${encodeURIComponent(familyId)}/leave`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId }),
    });
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  async donateFamilyCoins(familyId: string, userId: string, amount: number) {
    const res = await apiFetch(`/api/families/${encodeURIComponent(familyId)}/donate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, amount }),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user).catch(() => {});
    }
    return data;
  },

  async inviteToFamily(familyId: string, userId: string, targetIdentifier: string) {
    const res = await apiFetch(`/api/families/${encodeURIComponent(familyId)}/invite`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, targetIdentifier }),
    });
    return await res.json();
  },

  async sendFamilyChat(familyId: string, userId: string, text: string) {
    const res = await apiFetch(`/api/families/${encodeURIComponent(familyId)}/chat`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, text }),
    });
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  // ---------------- ESP PLAY Events Center ----------------
  async getEventsCenter(userId: string) {
    const res = await apiFetch(`/api/events/${encodeURIComponent(userId)}`);
    return await res.json();
  },

  async claimEventReward(userId: string, eventId: string) {
    const res = await apiFetch('/api/events/claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, eventId }),
    });
    const data = await res.json();
    if (data.user) {
      this.setStoredUser(data.user);
      void syncUserAndHistoryToCloud(data.user).catch(() => {});
    }
    return data;
  },

  // ---------------- Admin Panel User Coin Grant / Adjust by User ID ----------------
  async adminAdjustUserCoins(
    adminPassword: string,
    userIdentifier: string,
    amount: number,
    mode: 'credit' | 'debit',
    reason = ''
  ): Promise<{
    success: boolean;
    message: string;
    user?: UserProfile;
    balanceBefore?: number;
    balanceAfter?: number;
    transaction?: CoinTransactionRecord;
  }> {
    const res = await apiFetch('/api/admin/users/adjust-coins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminPassword, userIdentifier, amount, mode, reason }),
    });
    const data = await res.json();
    if (data.success && data.user) {
      const vaultPass = resolvePasswordForUser(data.user);
      saveUserToLocalBackup(data.user, vaultPass);
      await Promise.allSettled([
        syncUserToFirestore(data.user, true),
        ...(vaultPass ? [pushDeviceSyncVault(data.user, vaultPass)] : []),
        ...(data.transaction ? [pushCoinTransactionToCloud(data.transaction)] : []),
        syncUserAndHistoryToCloud(data.user, {
          coinTransactions: data.transaction ? [data.transaction] : [],
        }),
      ]);
    }
    return data;
  },

  async adminCreatePlayer(
    adminPassword: string,
    payload: {
      fullName: string;
      username?: string;
      phone: string;
      email?: string;
      password: string;
      coins?: number;
      charms?: number;
      gameLevel?: number;
      vipTier?: 'none' | 'silver' | 'gold' | 'diamond';
      frameType?: string;
      avatar?: string;
      bio?: string;
      clanName?: string;
      roomNumber?: string;
      vipRoomLabel?: string;
    }
  ): Promise<{ success: boolean; message: string; user?: UserProfile }> {
    const res = await apiFetch('/api/admin/users/create', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ adminPassword, ...payload }),
    });
    const data = await res.json();
    if (data.success && data.user) {
      const vaultPass = payload.password || resolvePasswordForUser(data.user);
      saveUserToLocalBackup(data.user, vaultPass);
      await Promise.allSettled([
        syncUserToFirestore(data.user, true),
        ...(vaultPass ? [pushDeviceSyncVault(data.user, vaultPass)] : []),
        pushPublicSponsorToCloud(data.user),
      ]);
    }
    return data;
  },

  // ---------------- Synced 1-on-1 Direct Messages, Game Invites & Locked Room Invites ----------------
  async getDirectMessages(userId: string, peerId?: string): Promise<{
    success: boolean;
    messages: DirectMessageRecord[];
  }> {
    try {
      const qs = new URLSearchParams({ userId });
      if (peerId) qs.set('peerId', peerId);
      const res = await apiFetch(`/api/dm/thread?${qs.toString()}`);
      return await res.json();
    } catch {
      return { success: false, messages: [] };
    }
  },

  async sendDirectMessage(payload: {
    fromUserId: string;
    toUserId: string;
    text?: string;
    inviteType?: 'game' | 'locked_room';
    gameKey?: string;
    gameName?: string;
    roomAddress?: string;
    roomTitle?: string;
    passcode?: string;
  }): Promise<{
    success: boolean;
    message?: DirectMessageRecord;
    thread?: DirectMessageRecord[];
    user?: UserProfile;
  }> {
    const res = await apiFetch('/api/dm/send', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (data.user) this.setStoredUser(data.user);
    return data;
  },

  // ---------------- Admin Live 12 AM IST Clock & Weekly Rewards Monitor ----------------
  async getAdminTimeWeeklyStats(adminPassword: string) {
    const res = await apiFetch('/api/admin/time-weekly-stats', {
      headers: { 'x-admin-password': adminPassword },
    });
    return await res.json();
  },

  async resyncAdminLiveTime(adminPassword: string) {
    const res = await apiFetch('/api/admin/resync-time', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-password': adminPassword },
      body: JSON.stringify({ adminPassword }),
    });
    return await res.json();
  },

  async resetUserDailyClaim(adminPassword: string, userIdentifier: string, preserveStreak = true) {
    const res = await apiFetch('/api/admin/reset-user-daily-claim', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-admin-password': adminPassword },
      body: JSON.stringify({ adminPassword, userIdentifier, preserveStreak }),
    });
    return await res.json();
  },

  // ---------------- Multi-Device Admin Panel Auth & Device Controls (Max 4 Admin Devices) ----------------
  async getAdminAuthStatus(): Promise<{ success: boolean; needsSetup: boolean; hasAdminAccount?: boolean; maxDevices: number }> {
    try {
      const res = await apiFetch('/api/admin/auth/status');
      const data = await res.json();
      if (data?.needsSetup) {
        const intake = await fetchPublicIntakeKeyFromCloud(true).catch(() => null);
        if (intake?.hasAdminPassword || Number(intake?.userCount || 0) > 1) {
          return { ...data, needsSetup: false, hasAdminAccount: true };
        }
      }
      return data;
    } catch {
      return { success: true, needsSetup: false, hasAdminAccount: true, maxDevices: 4 };
    }
  },

  async bootstrapAdminPassword(
    newPassword: string
  ): Promise<{ success: boolean; adminToken?: string; adminId?: string; message?: string; activeSessions?: AdminSession[]; maxDevices?: number }> {
    const deviceInfo = detectClientDevice();
    const res = await apiFetch('/api/admin/auth/bootstrap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        newPassword,
        deviceId: deviceInfo.deviceId,
        deviceInfo,
      }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Admin पासवर्ड सेट नहीं हो सका');
    this.setStoredAdmin(true, newPassword, data.adminToken, data.adminId || '');
    return data;
  },

  async adminLogin(
    adminPassword: string,
    opts?: { adminId?: string; replaceSessionId?: string; replaceOldestDevice?: boolean }
  ): Promise<{ success: boolean; adminToken: string; adminId?: string; adminName?: string; activeSessions: AdminSession[]; maxDevices: number }> {
    const cleanPass = String(adminPassword || '').trim();
    const cleanAdminId = String(opts?.adminId || '').trim();
    const deviceInfo = detectClientDevice();
    const loginReqBody = JSON.stringify({
      ...(cleanAdminId ? { adminId: cleanAdminId } : {}),
      adminPassword: cleanPass,
      deviceId: deviceInfo.deviceId,
      deviceInfo,
      replaceSessionId: opts?.replaceSessionId,
      replaceOldestDevice: opts?.replaceOldestDevice,
    });
    const res = await apiFetch('/api/admin/auth/login', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(cleanAdminId ? { 'x-admin-id': cleanAdminId } : {}),
      },
      body: loginReqBody,
    });
    let data = await res.json();
    if (data.code === 'DEVICE_LIMIT_REACHED' || res.status === 409) {
      const err: any = new Error(data.message || 'Admin Panel अधिकतम 4 डिवाइसेस पर लॉगिन है!');
      err.code = 'DEVICE_LIMIT_REACHED';
      err.maxDevices = data.maxDevices || 4;
      err.activeSessions = data.activeSessions || [];
      throw err;
    }

    // On GitHub Pages / 2nd device fallback, decrypt the RSA-verified Admin Directory from Firestore using the entered password!
    let customCloudHint = '';
    if (!data.success) {
      const dir = await restoreAdminDirectoryFromCloud(cleanPass).catch(() => null);
      if (dir && Array.isArray(dir.users) && dir.users.length > 0) {
        const activeAdminsInDir = dir.users.filter((u: any) => u?.role === 'admin' && u?.status === 'active');
        const idValidInDir =
          !cleanAdminId ||
          activeAdminsInDir.some((u: any) => matchesBackupIdentifier(u, cleanAdminId));

        if (!idValidInDir) {
          customCloudHint = 'गलत Admin ID या Password!';
        } else {
          if (dir.adminIntakePrivateKeyJwk) {
            inMemoryAdminIntakePrivateKeyJwk = dir.adminIntakePrivateKeyJwk;
          }
          const sealedUsers = inMemoryAdminIntakePrivateKeyJwk
            ? await pullSealedRegistrationsForAdmin(inMemoryAdminIntakePrivateKeyJwk).catch(() => [])
            : [];
          await apiFetch('/api/admin/import-cloud-users', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-admin-password': cleanPass,
              ...(cleanAdminId ? { 'x-admin-id': cleanAdminId } : {}),
            },
            body: JSON.stringify({
              adminId: cleanAdminId || undefined,
              adminPassword: cleanPass,
              seedFromVerifiedCloudDir: true,
              users: [...dir.users, ...sealedUsers],
              payouts: dir.payouts || [],
              coinRecharges: dir.coinRecharges || [],
              giftCardRedemptions: dir.giftCardRedemptions || [],
              complaints: dir.complaints || [],
              contactMessages: dir.contactMessages || [],
              referrals: dir.referrals || [],
              giftHistory: dir.giftHistory || [],
              coinTransactions: dir.coinTransactions || [],
              settings: dir.settings,
              services: dir.services,
              homeSliderPhotos: dir.homeSliderPhotos,
            }),
          }).catch(() => null);

          const retryRes = await apiFetch('/api/admin/auth/login', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              ...(cleanAdminId ? { 'x-admin-id': cleanAdminId } : {}),
            },
            body: loginReqBody,
          });
          data = await retryRes.json();
        }
      } else if (cleanAdminId) {
        const vaultUser = await pullUserFromDeviceVault(cleanAdminId, cleanPass).catch(() => null);
        if (vaultUser?.role === 'admin') {
          customCloudHint =
            'आपकी Admin ID व Password सही है, लेकिन इस Account Password का Cloud Admin Snapshot अभी सक्रिय नहीं है — कृपया 1 बार मुख्य सर्वर URL पर इसी ID/Password से लॉगिन करें (या Master Password से खोलें)।';
        }
      }
    }

    if (!data.success) {
      throw new Error(customCloudHint || data.message || 'गलत Admin ID या Password!');
    }
    this.setStoredAdmin(true, cleanPass, data.adminToken, cleanAdminId || data.adminId || '');
    return data;
  },

  async adminLogout(): Promise<void> {
    const adminToken = this.getStoredAdminToken();
    const deviceId = getOrCreateClientDeviceId();
    try {
      await apiFetch('/api/admin/auth/logout', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-admin-token': adminToken,
        },
        body: JSON.stringify({ adminToken, deviceId }),
      });
    } catch {
      // ignore network error on logout
    }
    this.setStoredAdmin(false);
  },

  async verifyAdminSession(): Promise<{
    valid: boolean;
    sessionTerminated?: boolean;
    activeSessions?: AdminSession[];
    maxDevices?: number;
    message?: string;
  }> {
    const adminToken = this.getStoredAdminToken();
    const adminPassword = this.getStoredAdminPass();
    const qs = new URLSearchParams();
    if (adminToken) qs.set('token', adminToken);
    const res = await apiFetch(`/api/admin/auth/verify?${qs.toString()}`, {
      headers: {
        'x-admin-token': adminToken,
        'x-admin-password': adminPassword,
      },
    });
    return await res.json();
  },

  async getAdminSessions(adminPassword: string): Promise<{
    success: boolean;
    maxDevices: number;
    adminSessions: AdminSession[];
    userSessions: Array<{
      userId: string;
      fullName: string;
      username?: string;
      personalRoomId?: string;
      sponsorId?: string;
      role: string;
      activeCount: number;
      maxDevices: number;
      sessions: UserSession[];
    }>;
    identityAudit: {
      totalUsers: number;
      uniqueUserIds: number;
      uniqueRoomIds: number;
      uniqueUsernames: number;
      duplicateUserIds: string[];
      duplicateRoomIds: string[];
      duplicateUsernames: string[];
      integrityHealthy: boolean;
    };
  }> {
    const adminToken = this.getStoredAdminToken();
    const res = await apiFetch(`/api/admin/sessions?adminToken=${encodeURIComponent(adminToken)}`, {
      headers: {
        'x-admin-password': adminPassword,
        'x-admin-token': adminToken,
      },
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to load sessions');
    return data;
  },

  async terminateAdminSession(
    adminPassword: string,
    sessionId?: string,
    terminateAllOthers = false
  ): Promise<{ success: boolean; message?: string; adminSessions?: AdminSession[] }> {
    const adminToken = this.getStoredAdminToken();
    const res = await apiFetch('/api/admin/sessions/terminate', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-password': adminPassword,
        'x-admin-token': adminToken,
      },
      body: JSON.stringify({
        adminPassword,
        sessionId,
        terminateAllOthers,
        currentAdminToken: adminToken,
      }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to terminate admin session');
    return data;
  },

  async adminTerminateUserSession(
    adminPassword: string,
    userId: string,
    sessionId?: string,
    terminateAll = false
  ): Promise<{ success: boolean; message?: string; activeSessions?: UserSession[] }> {
    const res = await apiFetch(`/api/admin/user/${encodeURIComponent(userId)}/terminate-session`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-password': adminPassword,
      },
      body: JSON.stringify({ adminPassword, sessionId, terminateAll }),
    });
    const data = await res.json();
    if (!data.success) throw new Error(data.message || 'Failed to terminate user session');
    return data;
  },

  getLocalBackupUsers(): UserProfile[] {
    return readAllLocalBackupUsers();
  },

  async hydratePublicDirectoryFromCloud(): Promise<boolean> {
    try {
      const dir = await fetchPublicDirectoryFromFirestore(true);
      if (dir && Array.isArray(dir.players) && dir.players.length > 0) {
        applyStaticPublicDirectory(dir.players, dir.rooms);
        return true;
      }
      return false;
    } catch {
      return false;
    }
  },

  async syncLocalBackupsToCloudBridge(): Promise<number> {
    if (typeof window === 'undefined') return 0;
    const allLocal = readAllLocalBackupUsers();
    if (allLocal.length === 0) return 0;
    const PUSHED_KEY = 'esp_cloud_pushed_ids_v1';
    let pushedIds: string[] = [];
    try {
      const raw = localStorage.getItem(PUSHED_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) pushedIds = arr;
      }
    } catch {}
    const pushedSet = new Set(pushedIds.map(s => String(s).toLowerCase()));
    let newlyPushed = 0;
    const host = window.location.hostname || 'web';
    for (const u of allLocal) {
      if (!u?.userId) continue;
      if (pushedSet.has(u.userId.toLowerCase())) continue;
      const ok = await pushRegistrationToCloudBridge(u, u.registeredFromHost || host);
      void pushPublicSponsorToCloud(u).catch(() => {});
      if (u.password) {
        void pushHistoryVault(u, readLedgerCache(u.userId), u.password).catch(() => {});
      }
      if (ok) {
        pushedSet.add(u.userId.toLowerCase());
        newlyPushed++;
      }
    }
    try {
      localStorage.setItem(PUSHED_KEY, JSON.stringify(Array.from(pushedSet).slice(0, 500)));
    } catch {}
    return newlyPushed;
  },

  async importCloudUsersToAdmin(
    adminPassword: string,
    cloudUsers: Partial<UserProfile>[],
    cloudUpgrades: PlanUpgradeRequest[] = [],
    extras?: {
      payouts?: any[];
      coinRecharges?: any[];
      giftCardRedemptions?: any[];
      complaints?: any[];
      contactMessages?: any[];
      referrals?: any[];
      settings?: any;
      services?: any[];
      homeSliderPhotos?: any[];
    }
  ): Promise<{
    success: boolean;
    importedCount: number;
    updatedCount?: number;
    totalUsers: number;
    users?: UserProfile[];
    message?: string;
  }> {
    const res = await apiFetch('/api/admin/import-cloud-users', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-admin-password': adminPassword,
      },
      body: JSON.stringify({
        adminPassword,
        users: cloudUsers,
        upgrades: cloudUpgrades,
        ...(extras || {}),
      }),
    });
    return await res.json();
  },

  getUnsyncedLocalRegistrations(): PendingRegistrationSync[] {
    const queue = readPendingRegQueue().filter(item => !item.serverSynced || !item.cloudSynced);
    if (queue.length > 0) return queue;

    // Also inspect local session / static backup for locally created registrations missing server sync
    if (typeof window === 'undefined') return [];
    const storedTok = this.getStoredSessionToken();
    const storedUser = this.getStoredUser();
    if (storedUser && storedUser.userId && storedTok && storedTok.startsWith('esp_static_')) {
      return [
        {
          id: `local-session-${storedUser.userId}`,
          formData: {
            ...storedUser,
            preferredUserId: storedUser.userId,
            preferredGamingId: storedUser.gamingId,
            preferredRoomAddress: storedUser.roomAddress,
          },
          createdAt: storedUser.createdAt || new Date().toISOString(),
          serverSynced: false,
          cloudSynced: false,
          errorMessage: 'लोकल ब्राउज़र रजिस्ट्रेशन अभी लाइव सर्वर से सिंक नहीं हुआ है।',
          partialUser: storedUser,
        },
      ];
    }
    return [];
  },

  dismissUnsyncedLocalRegistration(id: string) {
    removePendingRegSync(id);
  },

  async retryUnsyncedLocalRegistration(entry: PendingRegistrationSync): Promise<{
    success: boolean;
    user?: UserProfile;
    message?: string;
  }> {
    const deviceInfo = detectClientDevice();
    const host = typeof window !== 'undefined' ? window.location.hostname : 'web';
    const candidateUser = entry.partialUser;
    try {
      if (candidateUser?.userId) {
        const res = await apiFetch('/api/auth/restore-account', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            user: candidateUser,
            password: entry.formData?.password || candidateUser.password,
            deviceId: getOrCreateClientDeviceId(),
            deviceInfo,
            forceCloudMerge: true,
          }),
        });
        const data = await res.json();
        if (data?.success && data?.user) {
          const isOfflineRes = typeof data.sessionToken === 'string' && data.sessionToken.startsWith('esp_static_');
          const cloudOk = await pushRegistrationToCloudBridge(data.user, host).catch(() => false);
          if (!isOfflineRes && cloudOk) {
            removePendingRegSync(entry.id);
            saveUserToLocalBackup(data.user, entry.formData?.password || resolvePasswordForUser(data.user));
            this.setStoredUser(data.user, data.sessionToken);
            return { success: true, user: data.user, message: '✅ आपका अकाउंट सर्वर और क्लाउड पर सफलतापूर्वक सिंक हो गया!' };
          }
          upsertPendingRegSync({
            ...entry,
            serverSynced: !isOfflineRes,
            cloudSynced: Boolean(cloudOk),
            lastAttemptAt: new Date().toISOString(),
            errorMessage: isOfflineRes ? 'सर्वर अभी ऑफ़लाइन है।' : 'क्लाउड सिंक अधूरा है।',
          });
          return { success: false, message: 'सिंक अधूरा रहा — कृपया इंटरनेट जांचकर दोबारा प्रयास करें।' };
        }
      }

      // Otherwise retry full registration submission
      const regRes = await this.register({
        ...(entry.formData || {}),
        _pendingSyncId: entry.id,
      });
      if (regRes?.success && regRes?.user) {
        return {
          success: true,
          user: regRes.user,
          message: '✅ आपका अधूरा रजिस्ट्रेशन सर्वर व क्लाउड पर पूरा सिंक हो गया!',
        };
      }
      return { success: false, message: regRes?.message || 'सिंक विफल रहा' };
    } catch (err: any) {
      upsertPendingRegSync({
        ...entry,
        lastAttemptAt: new Date().toISOString(),
        errorMessage: err?.message || 'सिंक प्रयास विफल',
      });
      return { success: false, message: err?.message || 'सर्वर सिंक में त्रुटि आई' };
    }
  },
};




