import crypto from 'crypto';
import fs from 'fs';
import path from 'path';

interface FirebaseAppletConfig {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

let cachedConfig: FirebaseAppletConfig | null = null;

function getFirebaseConfig(): FirebaseAppletConfig | null {
  if (cachedConfig) return cachedConfig;
  try {
    const cfgPath = path.join(process.cwd(), 'firebase-applet-config.json');
    if (!fs.existsSync(cfgPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
    if (parsed?.projectId && parsed?.apiKey) {
      cachedConfig = {
        projectId: String(parsed.projectId),
        apiKey: String(parsed.apiKey),
        firestoreDatabaseId: String(parsed.firestoreDatabaseId || '(default)'),
      };
      return cachedConfig;
    }
  } catch {
    // ignore missing config
  }
  return null;
}

function getFirestoreBaseUrl(): { docsRoot: string; commitUrl: string; apiKey: string; dbPathPrefix: string } | null {
  const cfg = getFirebaseConfig();
  if (!cfg) return null;
  const dbId = cfg.firestoreDatabaseId || '(default)';
  const dbPathPrefix = `projects/${cfg.projectId}/databases/${dbId}/documents`;
  const docsRoot = `https://firestore.googleapis.com/v1/${dbPathPrefix}`;
  const commitUrl = `https://firestore.googleapis.com/v1/${dbPathPrefix}:commit?key=${encodeURIComponent(cfg.apiKey)}`;
  return { docsRoot, commitUrl, apiKey: cfg.apiKey, dbPathPrefix };
}

function sha256Hex(input: string): string {
  return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
}

function sanitizeFirestoreId(raw: unknown): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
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

function safeUsernameForFirestore(raw: unknown): string {
  const clean = String(raw || '')
    .trim()
    .replace(/^@+/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '')
    .slice(0, 24);
  return clean.length >= 3 ? clean : '';
}

function safeAvatarForFirestore(avatar: unknown): string {
  if (typeof avatar !== 'string') return '';
  const trimmed = avatar.trim();
  if (!trimmed || trimmed.startsWith('data:') || trimmed.length > 490) return '';
  return trimmed;
}

function makeLockKey(
  lockType: 'phone' | 'email' | 'username' | 'userId' | 'gamingId' | 'roomAddress',
  rawValue: string
): string {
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
  const hash = sha256Hex(`esp_lock_v1|${lockType}|${norm}`);
  return `${prefixMap[lockType]}_${hash.slice(0, 48)}`;
}

function makeVaultKey(identifier: string, password: string): string {
  const normId = String(identifier || '').trim().toLowerCase();
  const pass = String(password || '').trim();
  return `v_${sha256Hex(`esp_vault_v2|${normId}|${pass}`)}`;
}

// ---------- Firestore REST Value Encoding / Decoding ----------

type FsValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { stringValue: string }
  | { arrayValue: { values?: FsValue[] } }
  | { mapValue: { fields?: Record<string, FsValue> } };

function toFsValue(val: any): FsValue {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    if (Number.isInteger(val) && Math.abs(val) <= 9007199254740991) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map((item) => toFsValue(item)) } };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FsValue> = {};
    for (const [k, v] of Object.entries(val)) {
      if (v !== undefined) {
        fields[k] = toFsValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function toFsFields(obj: Record<string, any>): Record<string, FsValue> {
  const fields: Record<string, FsValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = toFsValue(v);
    }
  }
  return fields;
}

function fromFsValue(v: any): any {
  if (!v || typeof v !== 'object') return undefined;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('arrayValue' in v) {
    return Array.isArray(v.arrayValue?.values) ? v.arrayValue.values.map(fromFsValue) : [];
  }
  if ('mapValue' in v) {
    const out: Record<string, any> = {};
    const fields = v.mapValue?.fields || {};
    for (const [k, val] of Object.entries(fields)) {
      out[k] = fromFsValue(val);
    }
    return out;
  }
  return undefined;
}

function fromFsDoc(docJson: any): Record<string, any> | null {
  if (!docJson || typeof docJson !== 'object' || !docJson.fields) return null;
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(docJson.fields)) {
    out[k] = fromFsValue(v);
  }
  return out;
}

async function fsGetDoc(col: string, docId: string): Promise<Record<string, any> | null> {
  const base = getFirestoreBaseUrl();
  if (!base) return null;
  try {
    const res = await fetch(
      `${base.docsRoot}/${encodeURIComponent(col)}/${encodeURIComponent(docId)}?key=${encodeURIComponent(base.apiKey)}`
    );
    if (!res.ok) return null;
    const json = await res.json();
    return fromFsDoc(json);
  } catch {
    return null;
  }
}

async function fsCreateDoc(col: string, docId: string, data: Record<string, any>): Promise<boolean> {
  const base = getFirestoreBaseUrl();
  if (!base) return false;
  try {
    const res = await fetch(
      `${base.docsRoot}/${encodeURIComponent(col)}/${encodeURIComponent(docId)}?currentDocument.exists=false&key=${encodeURIComponent(base.apiKey)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: toFsFields(data) }),
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

async function fsSetDoc(col: string, docId: string, data: Record<string, any>): Promise<boolean> {
  const base = getFirestoreBaseUrl();
  if (!base) return false;
  try {
    const res = await fetch(
      `${base.docsRoot}/${encodeURIComponent(col)}/${encodeURIComponent(docId)}?key=${encodeURIComponent(base.apiKey)}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ fields: toFsFields(data) }),
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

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

function sanitizeReceivedGiftsForVault(rawGifts: any): Record<string, any> | undefined {
  if (!rawGifts || typeof rawGifts !== 'object' || Array.isArray(rawGifts)) return undefined;
  const out: Record<string, any> = {};
  let count = 0;
  for (const [k, v] of Object.entries(rawGifts)) {
    if (count >= 60) break;
    if (!v || typeof v !== 'object') continue;
    const g = v as any;
    const safeKey = sanitizeFirestoreId(k);
    out[safeKey] = {
      id: clampString(g.id || k, 64),
      name: clampString(g.name, 80) || 'Gift',
      icon: clampString(g.icon, 24) || '🎁',
      count: nonNegativeNumber(g.count, 1),
      coinCost: nonNegativeNumber(g.coinCost, 0),
      charmValue: nonNegativeNumber(g.charmValue, 0),
      ...(g.coinsReturned ? { coinsReturned: nonNegativeNumber(g.coinsReturned, 0) } : {}),
      ...(g.lastSenderName ? { lastSenderName: clampString(g.lastSenderName, 80) } : {}),
      ...(g.lastReceivedAt ? { lastReceivedAt: clampString(g.lastReceivedAt, 64) } : {}),
    };
    count++;
  }
  return out;
}

async function fsListDocs(col: string, pageSize = 200): Promise<Record<string, any>[]> {
  const base = getFirestoreBaseUrl();
  if (!base) return [];
  try {
    const res = await fetch(
      `${base.docsRoot}/${encodeURIComponent(col)}?pageSize=${Math.min(300, Math.max(10, pageSize))}&key=${encodeURIComponent(base.apiKey)}`
    );
    if (!res.ok) return [];
    const json: any = await res.json();
    const docs = Array.isArray(json?.documents) ? json.documents : [];
    return docs.map((d: any) => fromFsDoc(d)).filter(Boolean) as Record<string, any>[];
  } catch {
    return [];
  }
}

export async function syncRecipientGiftInboxRest(
  recipientUserOrId: any,
  dbContext: any
): Promise<boolean> {
  const base = getFirestoreBaseUrl();
  if (!base || !dbContext) return false;

  const userObj =
    typeof recipientUserOrId === 'string'
      ? (Array.isArray(dbContext.users)
          ? dbContext.users.find(
              (u: any) =>
                String(u?.userId || '').toLowerCase() === recipientUserOrId.trim().toLowerCase() ||
                String(u?.id || '').toLowerCase() === recipientUserOrId.trim().toLowerCase() ||
                String(u?.gamingId || '').toLowerCase() === recipientUserOrId.trim().toLowerCase()
            )
          : undefined)
      : recipientUserOrId;

  const canonicalId = String(userObj?.userId || (typeof recipientUserOrId === 'string' ? recipientUserOrId : '')).trim();
  if (!canonicalId || canonicalId.toUpperCase() === 'STAGE') return false;

  const recipientKey = sanitizeFirestoreId(canonicalId.toLowerCase());
  const idSet = new Set<string>(
    [userObj?.userId, userObj?.id, userObj?.gamingId, canonicalId]
      .map((v) => String(v || '').trim().toLowerCase())
      .filter(Boolean)
  );
  const fullNameLower = String(userObj?.fullName || '').trim().toLowerCase();

  const localMatching: any[] = [];
  const rawList = Array.isArray(dbContext.giftHistory) ? dbContext.giftHistory : [];
  for (const g of rawList) {
    if (!g || !g.id) continue;
    const rid = String(g.recipientId || '').trim().toLowerCase();
    const rname = String(g.recipientName || '').trim().toLowerCase();
    const matches =
      (rid && idSet.has(rid)) ||
      (fullNameLower && (!rid || rid === 'stage' || rid === 'entire room' || rid === fullNameLower) && rname === fullNameLower);
    if (!matches) continue;
    const clean = sanitizeCompactGiftRecord(g);
    if (clean) localMatching.push(clean);
  }

  const existing = await fsGetDoc('recipient_gift_inbox', recipientKey).catch(() => null);
  const existingRecent = Array.isArray(existing?.recentGifts) ? existing.recentGifts : [];

  const mergedMap = new Map<string, any>();
  for (const item of [...existingRecent, ...localMatching]) {
    if (!item || !item.id) continue;
    const clean = sanitizeCompactGiftRecord(item);
    if (clean) mergedMap.set(String(clean.id), clean);
  }
  const mergedRecent = Array.from(mergedMap.values())
    .sort((a, b) => (Date.parse(String(b.createdAt || '')) || 0) - (Date.parse(String(a.createdAt || '')) || 0))
    .slice(0, 100);

  const computedCount = Math.max(localMatching.length, mergedRecent.length);
  const computedItems = mergedRecent.reduce((s, x) => s + Math.max(1, Number(x.quantity) || 1), 0);
  const computedCharms = Math.max(
    localMatching.reduce((s, x) => s + (Number(x.charmValue) || 0), 0),
    mergedRecent.reduce((s, x) => s + (Number(x.charmValue) || 0), 0)
  );
  const computedCoinsReturn = Math.max(
    localMatching.reduce((s, x) => s + (Number(x.recipientCoinsReturn) || 0), 0),
    mergedRecent.reduce((s, x) => s + (Number(x.recipientCoinsReturn) || 0), 0)
  );

  const mergedWall = sanitizeReceivedGiftsForVault({
    ...(existing?.receivedGifts && typeof existing.receivedGifts === 'object' ? existing.receivedGifts : {}),
    ...(userObj?.receivedGifts && typeof userObj.receivedGifts === 'object' ? userObj.receivedGifts : {}),
  }) || {};

  const wallTotalItems = Object.values(mergedWall).reduce((s, g: any) => s + Math.max(0, Number(g?.count) || 0), 0);
  const totalReceivedCount = Math.max(Number(existing?.totalReceivedCount || 0), computedCount);
  const totalReceivedGiftItems = Math.max(Number(existing?.totalReceivedGiftItems || 0), computedItems, wallTotalItems);
  const totalReceivedCharms = Math.max(Number(existing?.totalReceivedCharms || 0), computedCharms, nonNegativeNumber(userObj?.charms, 0));
  const totalReceivedCoinsReturn = Math.max(Number(existing?.totalReceivedCoinsReturn || 0), computedCoinsReturn);

  if (totalReceivedCount === 0 && Object.keys(mergedWall).length === 0) {
    return false;
  }

  return await fsSetDoc('recipient_gift_inbox', recipientKey, {
    recipientKey,
    recipientId: canonicalId,
    totalReceivedCount,
    totalReceivedGiftItems,
    totalReceivedCharms,
    totalReceivedCoinsReturn,
    receivedGifts: mergedWall,
    recentGifts: mergedRecent,
    updatedAt: new Date().toISOString(),
  });
}

export async function syncSingleUserToFirestoreRest(
  user: any,
  dbContext?: any,
  rawPasswordOverride?: string
): Promise<boolean> {
  const base = getFirestoreBaseUrl();
  if (!base || !user || !user.userId) return false;

  const safeUserId = sanitizeFirestoreId(user.userId);
  const nowIso = new Date().toISOString();
  const createdAt = clampString(user.createdAt, 64) || nowIso;
  const candidatePass = String(rawPasswordOverride || user.password || '').trim();
  const pass = candidatePass && !candidatePass.startsWith('$scrypt$') ? candidatePass : '';
  const roomNum = clampString(user.personalRoomId || user.roomAddress, 24);
  const phone10 = normalizePhone10(user.phone || '') || clampString(user.phone, 24) || '0000000000';
  const emailRaw = clampString(String(user.email || '').toLowerCase(), 150);
  const emailClean = emailRaw.includes('@') && emailRaw.length >= 3 ? emailRaw : `${safeUserId.toLowerCase()}@esp.local`;
  const cleanUsername = safeUsernameForFirestore(user.username);
  const gamingIdClean = clampString(user.gamingId || `GM-${safeUserId}`, 64);
  const vipTier =
    user.vipTier === 'silver' || user.vipTier === 'gold' || user.vipTier === 'diamond' ? user.vipTier : 'none';
  const status = user.status === 'active' || user.status === 'rejected' ? user.status : 'pending';
  const accountType = user.accountType === 'gamer' ? 'gamer' : 'business';
  const role = user.role === 'admin' ? 'admin' : 'member';

  const phoneLockKey = makeLockKey('phone', phone10);
  const emailLockKey = makeLockKey('email', emailClean);
  const usernameLockKey = cleanUsername ? makeLockKey('username', cleanUsername) : '';
  const userIdLockKey = makeLockKey('userId', safeUserId.toLowerCase());
  const gamingIdLockKey = gamingIdClean ? makeLockKey('gamingId', gamingIdClean.toLowerCase()) : '';
  const roomLockKey = roomNum ? makeLockKey('roomAddress', roomNum) : '';

  const baseLockMeta = {
    userId: safeUserId,
    gamingId: gamingIdClean,
    accountType,
    chosenServiceCode: clampString(user.chosenServiceCode || '', 24),
    createdAt,
  };

  // 1. Atomic Cloud Registration + Required Locks (for role == 'member' when not already in cloud_registrations)
  const regDocExists = await fsGetDoc('cloud_registrations', safeUserId);
  if (!regDocExists && role === 'member') {
    const safeScreenshot =
      typeof user.paymentScreenshot === 'string' && user.paymentScreenshot.length <= 249000
        ? user.paymentScreenshot
        : '';
    const regDoc: Record<string, any> = {
      id: clampString(user.id, 128) || safeUserId,
      userId: safeUserId,
      gamingId: gamingIdClean,
      username: cleanUsername,
      fullName: clampString(user.fullName, 120) || 'ESP Member',
      phone: phone10,
      email: emailClean,
      fullAddress: clampString(user.fullAddress, 300),
      paymentAddress: clampString(user.paymentAddress, 120),
      payoutUpiId: clampString(user.payoutUpiId || user.paymentAddress, 120),
      sponsorId: clampString(user.sponsorId, 64),
      sponsorName: clampString(user.sponsorName, 120),
      chosenServiceCode: clampString(user.chosenServiceCode, 24),
      chosenServiceName: clampString(user.chosenServiceName, 120),
      joiningFee: nonNegativeNumber(user.joiningFee, 0),
      joiningDate: clampString(user.joiningDate, 32),
      paymentUtr: clampString(user.paymentUtr, 64),
      ...(safeScreenshot ? { paymentScreenshot: safeScreenshot } : {}),
      status,
      accountType,
      balance: nonNegativeNumber(user.balance, 0),
      promoEarnings: nonNegativeNumber(user.promoEarnings, 0),
      coins: nonNegativeNumber(user.coins, 0),
      charms: nonNegativeNumber(user.charms, 0),
      gameLevel: nonNegativeNumber(user.gameLevel, 1),
      gameXp: nonNegativeNumber(user.gameXp, 0),
      vipTier,
      vipTitle: clampString(user.vipTitle, 64),
      frameType: clampString(user.frameType, 64) || 'standard',
      personalRoomId: roomNum,
      roomAddress: roomNum,
      isVipRoom: Boolean(user.isVipRoom),
      vipRoomLabel: clampString(user.vipRoomLabel, 64),
      ...(typeof user.profileSetupCompleted === 'boolean' ? { profileSetupCompleted: user.profileSetupCompleted } : {}),
      ...(user.lastWeeklyPopupDate ? { lastWeeklyPopupDate: clampString(user.lastWeeklyPopupDate, 32) } : {}),
      registeredFromHost: clampString(user.registeredFromHost, 128) || 'esp-server',
      swiAppLink: clampString(user.swiAppLink, 500),
      swiAppNote: clampString(user.swiAppNote, 500),
      verifiedAt: clampString(user.verifiedAt, 64),
      rejectionReason: clampString(user.rejectionReason, 500),
      rejectedAt: clampString(user.rejectedAt, 64),
      phoneLockKey,
      emailLockKey,
      ...(usernameLockKey ? { usernameLockKey } : {}),
      role: 'member',
      createdAt,
      updatedAt: clampString(user.updatedAt, 64) || nowIso,
    };

    try {
      const [phEx, emEx] = await Promise.all([
        fsGetDoc('identity_locks', phoneLockKey),
        fsGetDoc('identity_locks', emailLockKey),
      ]);
      if (!phEx && !emEx) {
        await fetch(base.commitUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            writes: [
              {
                currentDocument: { exists: false },
                update: {
                  name: `${base.dbPathPrefix}/cloud_registrations/${safeUserId}`,
                  fields: toFsFields(regDoc),
                },
              },
              {
                currentDocument: { exists: false },
                update: {
                  name: `${base.dbPathPrefix}/identity_locks/${phoneLockKey}`,
                  fields: toFsFields({ lockKey: phoneLockKey, lockType: 'phone', ...baseLockMeta }),
                },
              },
              {
                currentDocument: { exists: false },
                update: {
                  name: `${base.dbPathPrefix}/identity_locks/${emailLockKey}`,
                  fields: toFsFields({ lockKey: emailLockKey, lockType: 'email', ...baseLockMeta }),
                },
              },
            ],
          }),
        });
      } else {
        const ownPhone = !phEx || String(phEx.userId || '').toLowerCase() === safeUserId.toLowerCase();
        const ownEmail = !emEx || String(emEx.userId || '').toLowerCase() === safeUserId.toLowerCase();
        if (ownPhone && ownEmail) {
          await fsCreateDoc('cloud_registrations', safeUserId, regDoc);
        }
      }
    } catch {
      // non-fatal
    }
  }

  // 2. Remaining Identity Locks (create-if-absent)
  const lockPairs: Array<['phone' | 'email' | 'username' | 'userId' | 'gamingId' | 'roomAddress', string]> = [
    ['phone', phoneLockKey],
    ['email', emailLockKey],
    ['userId', userIdLockKey],
  ];
  if (usernameLockKey) lockPairs.push(['username', usernameLockKey]);
  if (gamingIdLockKey) lockPairs.push(['gamingId', gamingIdLockKey]);
  if (roomLockKey) lockPairs.push(['roomAddress', roomLockKey]);

  await Promise.all(
    lockPairs.map(([lockType, lockKey]) =>
      fsCreateDoc('identity_locks', lockKey, { lockKey, lockType, ...baseLockMeta })
    )
  );

  // 3. Public Sponsor Lookup Cards (Zero PII, create-if-absent)
  const sponsorKeys = new Set<string>([sanitizeFirestoreId(safeUserId.toLowerCase())]);
  if (cleanUsername) sponsorKeys.add(sanitizeFirestoreId(cleanUsername));
  if (gamingIdClean) sponsorKeys.add(sanitizeFirestoreId(gamingIdClean.toLowerCase()));

  for (const sk of sponsorKeys) {
    void fsCreateDoc('public_sponsors', sk, {
      sponsorKey: sk,
      sponsorId: safeUserId,
      gamingId: gamingIdClean,
      username: cleanUsername,
      fullName: clampString(user.fullName, 120) || 'ESP Member',
      chosenServiceCode: clampString(user.chosenServiceCode, 24),
      chosenServiceName: clampString(user.chosenServiceName, 120),
      vipTier,
      gameLevel: nonNegativeNumber(user.gameLevel, 1),
      avatar: safeAvatarForFirestore(user.avatar),
      status,
      isOwner: safeUserId.toUpperCase() === 'EMO-MOM-MMO' || safeUserId.toUpperCase() === 'ESP-OWNER-01',
      updatedAt: nowIso,
    });
  }

  // 4. Cross-Device Vault + History Vault (when user has a password)
  if (pass) {
    const primaryVaultKey = makeVaultKey(safeUserId, pass);
    const existingVault = await fsGetDoc('device_sync_vault', primaryVaultKey);
    const preservedStatus =
      existingVault && existingVault.status && existingVault.status !== 'active'
        ? existingVault.status
        : status;
    const preservedSponsorId = existingVault?.sponsorId || clampString(user.sponsorId, 64);
    const preservedRoomId = existingVault?.personalRoomId || roomNum;
    const preservedRoomAddr = existingVault?.roomAddress || roomNum;
    const preservedGamingId = existingVault?.gamingId || gamingIdClean;
    const preservedRole = existingVault?.role === 'admin' || existingVault?.role === 'member' ? existingVault.role : role;

    const cleanReceivedGifts = sanitizeReceivedGiftsForVault(user.receivedGifts);
    const cleanRelationships = Array.isArray(user.activeRelationships)
      ? user.activeRelationships
          .filter((r: any) => r && typeof r === 'object')
          .slice(0, 100)
          .map((r: any) => ({
            id: clampString(r.id, 64),
            tokenId: clampString(r.tokenId, 64),
            tagName: clampString(r.tagName, 64),
            badgeIcon: clampString(r.badgeIcon, 16),
            partnerUserId: clampString(r.partnerUserId, 64),
            partnerName: clampString(r.partnerName, 120),
            partnerAvatar: safeAvatarForFirestore(r.partnerAvatar),
            intimacyPoints: nonNegativeNumber(r.intimacyPoints, 0),
            status: clampString(r.status, 32) || 'active',
          }))
      : [];

    const vaultPayload: Record<string, any> = {
      vaultKey: primaryVaultKey,
      isPointer: false,
      pointerTargetKey: '',
      userId: safeUserId,
      gamingId: preservedGamingId,
      personalRoomId: preservedRoomId,
      roomAddress: preservedRoomAddr,
      isVipRoom: Boolean(user.isVipRoom),
      vipRoomLabel: clampString(user.vipRoomLabel, 64),
      sponsorId: preservedSponsorId,
      sponsorName: clampString(user.sponsorName, 120),
      username: cleanUsername,
      fullName: clampString(user.fullName, 120) || 'ESP Member',
      phone: phone10,
      email: emailClean,
      fullAddress: clampString(user.fullAddress, 300),
      paymentAddress: clampString(user.paymentAddress, 120),
      payoutUpiId: clampString(user.payoutUpiId || user.paymentAddress, 120),
      chosenServiceCode: clampString(user.chosenServiceCode, 24),
      chosenServiceName: clampString(user.chosenServiceName, 120),
      joiningFee: nonNegativeNumber(user.joiningFee, 0),
      joiningDate: clampString(user.joiningDate, 32),
      paymentUtr: clampString(user.paymentUtr, 64),
      status: preservedStatus,
      accountType,
      role: preservedRole,
      balance: nonNegativeNumber(user.balance, 0),
      totalEarnings: nonNegativeNumber(user.totalEarnings, 0),
      referralEarnings: nonNegativeNumber(user.referralEarnings, 0),
      promoEarnings: nonNegativeNumber(user.promoEarnings, 0),
      totalWithdrawn: nonNegativeNumber(user.totalWithdrawn, 0),
      coins: nonNegativeNumber(user.coins, 0),
      charms: nonNegativeNumber(user.charms, 0),
      gameLevel: nonNegativeNumber(user.gameLevel, 1),
      gameXp: nonNegativeNumber(user.gameXp, 0),
      vipTier,
      vipTitle: clampString(user.vipTitle, 64),
      frameType: clampString(user.frameType, 64) || 'standard',
      unlockedFrames:
        Array.isArray(user.unlockedFrames) && user.unlockedFrames.length > 0
          ? user.unlockedFrames.filter((f: unknown): f is string => typeof f === 'string' && f.length > 0).slice(0, 20)
          : ['standard'],
      tasksCompletedCount: nonNegativeNumber(user.tasksCompletedCount, 0),
      totalGamesPlayed: nonNegativeNumber(user.totalGamesPlayed, 0),
      totalGamesWon: nonNegativeNumber(user.totalGamesWon, 0),
      totalGamesLost: nonNegativeNumber(user.totalGamesLost, 0),
      totalCoinsWon: nonNegativeNumber(user.totalCoinsWon, 0),
      totalCoinsSpent: nonNegativeNumber(user.totalCoinsSpent, 0),
      joinedRoomsCount: Array.isArray(user.joinedRooms)
        ? user.joinedRooms.length
        : nonNegativeNumber(user.joinedRoomsCount, 0),
      unlockedRooms: Array.isArray(user.unlockedRooms)
        ? user.unlockedRooms.filter((r: unknown): r is string => typeof r === 'string' && r.trim().length > 0).slice(0, 30)
        : ['default_dark'],
      roomTheme: clampString(user.roomTheme, 64) || 'default_dark',
      clanName: clampString(user.clanName, 100),
      clanRole: clampString(user.clanRole, 64),
      houseName: clampString(user.houseName, 120),
      avatar: safeAvatarForFirestore(user.avatar),
      coverPhoto: safeAvatarForFirestore(user.coverPhoto),
      bio: clampString(user.bio, 240),
      gender: clampString(user.gender, 24),
      birthday: clampString(user.birthday, 32),
      priceTag: clampString(user.priceTag, 64),
      showEspShowOnHome: user.showEspShowOnHome !== false,
      location: clampString(user.location, 100),
      friendsList: Array.isArray(user.friendsList)
        ? user.friendsList.filter((f: unknown): f is string => typeof f === 'string' && f.trim().length > 0).slice(0, 500)
        : [],
      friendsCount: nonNegativeNumber(
        Array.isArray(user.friendsList) ? user.friendsList.length : user.friendsCount,
        0
      ),
      visitorCount: nonNegativeNumber(user.visitorCount, 0),
      totalDaysPlayed: nonNegativeNumber(user.totalDaysPlayed, 0),
      todayActiveness: nonNegativeNumber(user.todayActiveness, 0),
      loginStreak: nonNegativeNumber(user.loginStreak, 0),
      claimedDays: Array.isArray(user.claimedDays)
        ? user.claimedDays.map((d: unknown) => Number(d)).filter((n: number) => Number.isFinite(n)).slice(0, 7)
        : [],
      lastDailyCheckInDate: clampString(user.lastDailyCheckInDate, 32),
      lastDailySpin: clampString(user.lastDailySpin, 64),
      ...(user.lastWeeklyPopupDate ? { lastWeeklyPopupDate: clampString(user.lastWeeklyPopupDate, 32) } : {}),
      ...(typeof user.profileSetupCompleted === 'boolean' ? { profileSetupCompleted: user.profileSetupCompleted } : {}),
      workspaceState: {
        lastTab: clampString(user.workspaceState?.lastTab, 48) || 'dashboard',
        lastGamingSubTab: clampString(user.workspaceState?.lastGamingSubTab, 48) || 'games',
        lastDashboardTab: clampString(user.workspaceState?.lastDashboardTab, 48) || 'overview',
        lastRoomAddress: clampString(user.workspaceState?.lastRoomAddress, 24),
        updatedAt: clampString(user.workspaceState?.updatedAt, 64) || nowIso,
      },
      registeredFromHost: clampString(user.registeredFromHost, 128),
      swiAppLink: clampString(user.swiAppLink, 500),
      swiAppNote: clampString(user.swiAppNote, 500),
      verifiedAt: clampString(user.verifiedAt, 64),
      rejectionReason: clampString(user.rejectionReason, 500),
      rejectedAt: clampString(user.rejectedAt, 64),
      isFrozen: Boolean(user.isFrozen),
      frozenReason: clampString(user.frozenReason, 500),
      frozenAt: clampString(user.frozenAt, 64),
      ...(cleanReceivedGifts ? { receivedGifts: cleanReceivedGifts } : {}),
      ...(cleanRelationships.length > 0 ? { activeRelationships: cleanRelationships } : {}),
      ...(user.familyId ? { familyId: clampString(user.familyId, 64) } : {}),
      ...(user.familyRole ? { familyRole: clampString(user.familyRole, 64) } : {}),
      ...(Array.isArray(user.unlockedRoomTiers)
        ? {
            unlockedRoomTiers: user.unlockedRoomTiers
              .filter((t: unknown): t is string => typeof t === 'string')
              .slice(0, 20),
          }
        : {}),
      ...(Array.isArray(user.claimedEventIds)
        ? {
            claimedEventIds: user.claimedEventIds
              .filter((e: unknown): e is string => typeof e === 'string')
              .slice(0, 50),
          }
        : {}),
      createdAt,
      updatedAt: clampString(user.updatedAt, 64) || nowIso,
    };

    await fsSetDoc('device_sync_vault', primaryVaultKey, vaultPayload);

    // Alias pointers
    const aliases = new Set<string>();
    if (phone10.length >= 10) aliases.add(phone10);
    if (emailClean.includes('@')) aliases.add(emailClean);
    if (cleanUsername) aliases.add(cleanUsername);
    if (gamingIdClean && gamingIdClean.toLowerCase() !== safeUserId.toLowerCase()) {
      aliases.add(gamingIdClean.toLowerCase());
    }

    await Promise.all(
      Array.from(aliases).map((alias) => {
        const aliasKey = makeVaultKey(alias, pass);
        if (aliasKey === primaryVaultKey) return Promise.resolve(true);
        return fsSetDoc('device_sync_vault', aliasKey, {
          vaultKey: aliasKey,
          isPointer: true,
          pointerTargetKey: primaryVaultKey,
          userId: safeUserId,
          updatedAt: nowIso,
        });
      })
    );

    // History Vault
    if (dbContext) {
      const uidLower = String(user.userId || '').toLowerCase();
      const userCoins = (Array.isArray(dbContext.coinTransactions) ? dbContext.coinTransactions : [])
        .filter((t: any) => String(t?.userId || '').toLowerCase() === uidLower)
        .map((t: any) => sanitizeCompactCoinTx(t, safeUserId))
        .filter((x: any): x is NonNullable<typeof x> => Boolean(x));

      const userGifts = (Array.isArray(dbContext.giftHistory) ? dbContext.giftHistory : [])
        .filter(
          (g: any) =>
            String(g?.senderId || '').toLowerCase() === uidLower ||
            String(g?.recipientId || '').toLowerCase() === uidLower
        )
        .map((g: any) => sanitizeCompactGiftRecord(g))
        .filter((x: any): x is NonNullable<typeof x> => Boolean(x));

      const userPlays = (Array.isArray(dbContext.gamePlayHistory) ? dbContext.gamePlayHistory : [])
        .filter((p: any) => String(p?.userId || '').toLowerCase() === uidLower)
        .map((p: any) => sanitizeCompactGamePlay(p, safeUserId))
        .filter((x: any): x is NonNullable<typeof x> => Boolean(x));

      const userRooms = (Array.isArray(user.joinedRooms) ? user.joinedRooms : [])
        .map((r: any) => sanitizeCompactJoinedRoom(r, safeUserId))
        .filter((x: any): x is NonNullable<typeof x> => Boolean(x));

      const existingHist = await fsGetDoc('device_history_vault', primaryVaultKey);
      const prevCoins = (Array.isArray(existingHist?.coinTransactions) ? existingHist.coinTransactions : [])
        .map((t: any) => sanitizeCompactCoinTx(t, safeUserId))
        .filter((x: any): x is NonNullable<typeof x> => Boolean(x));
      const prevGifts = (Array.isArray(existingHist?.giftHistory) ? existingHist.giftHistory : [])
        .map((g: any) => sanitizeCompactGiftRecord(g))
        .filter((x: any): x is NonNullable<typeof x> => Boolean(x));
      const prevPlays = (Array.isArray(existingHist?.gamePlayHistory) ? existingHist.gamePlayHistory : [])
        .map((p: any) => sanitizeCompactGamePlay(p, safeUserId))
        .filter((x: any): x is NonNullable<typeof x> => Boolean(x));
      const prevRooms = (Array.isArray(existingHist?.joinedRooms) ? existingHist.joinedRooms : [])
        .map((r: any) => sanitizeCompactJoinedRoom(r, safeUserId))
        .filter((x: any): x is NonNullable<typeof x> => Boolean(x));

      await fsSetDoc('device_history_vault', primaryVaultKey, {
        vaultKey: primaryVaultKey,
        userId: safeUserId,
        coinTransactions: mergeCompactById(userCoins, prevCoins, 'timestamp', 120),
        giftHistory: mergeCompactById(userGifts, prevGifts, 'createdAt', 120),
        gamePlayHistory: mergeCompactById(userPlays, prevPlays, 'playedAt', 120),
        joinedRooms: mergeCompactById(userRooms, prevRooms, 'lastVisitedAt', 40),
        updatedAt: nowIso,
      });

      // Push recent joined rooms & activity ledgers (create-only collections skip existing cleanly)
      for (const rm of userRooms.slice(0, 20)) {
        await fsSetDoc('cloud_joined_rooms', rm.id, rm);
      }
      for (const tx of userCoins.slice(0, 20)) {
        await fsCreateDoc('cloud_coin_transactions', tx.id, tx);
      }
      for (const gf of userGifts.slice(0, 20)) {
        await fsCreateDoc('cloud_gift_history', gf.id, gf);
      }
      for (const gp of userPlays.slice(0, 20)) {
        await fsCreateDoc('cloud_gameplay_history', gp.id, gp);
      }
    }
  }

  return true;
}

const pendingUserTimers = new Map<string, ReturnType<typeof setTimeout>>();

export function scheduleUserFirestoreSync(
  dbContext: any,
  userOrUsers: any | string | Array<any | string>,
  rawPasswordOverride?: string
) {
  const list = Array.isArray(userOrUsers) ? userOrUsers : [userOrUsers];
  for (const item of list) {
    const resolved =
      typeof item === 'string'
        ? (Array.isArray(dbContext?.users)
            ? dbContext.users.find((candidate: any) => String(candidate?.userId || '').toLowerCase() === item.toLowerCase())
            : null)
        : item;
    if (!resolved || !resolved.userId) continue;
    const key = String(resolved.userId).toLowerCase();
    const existingTimer = pendingUserTimers.get(key);
    if (existingTimer) clearTimeout(existingTimer);
    pendingUserTimers.set(
      key,
      setTimeout(() => {
        pendingUserTimers.delete(key);
        const latestUser =
          (Array.isArray(dbContext?.users)
            ? dbContext.users.find((candidate: any) => String(candidate?.userId || '').toLowerCase() === key)
            : null) || resolved;
        void syncSingleUserToFirestoreRest(latestUser, dbContext, rawPasswordOverride).catch(() => {});
      }, 350)
    );
  }
}

// ---------- AES-256-GCM Encrypted Server Cloud Mirror & Startup Auto-Restore ----------

function getMirrorCipherKey(): Buffer | null {
  const cfg = getFirebaseConfig();
  const explicitSecret = String(process.env.CLOUD_BACKUP_SECRET || process.env.SESSION_SECRET || '').trim();
  const seed = explicitSecret || (cfg ? `${cfg.projectId}:${cfg.apiKey}:esp_cloud_mirror_v1` : '');
  if (!seed) return null;
  return crypto.createHash('sha256').update(seed, 'utf8').digest();
}

function getManifestShardId(cfg: FirebaseAppletConfig): string {
  return `m_${sha256Hex(`${cfg.projectId}:esp_manifest_v1`).slice(0, 48)}`;
}

function getChunkShardId(cfg: FirebaseAppletConfig, chunkIndex: number): string {
  return `c_${sha256Hex(`${cfg.projectId}:esp_chunk_v1:${chunkIndex}`).slice(0, 48)}`;
}

function encryptSnapshotText(plainText: string, key: Buffer): {
  iv: string;
  tag: string;
  ciphertext: string;
  checksum: string;
} {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plainText, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('hex'),
    tag: tag.toString('hex'),
    ciphertext: encrypted.toString('base64'),
    checksum: sha256Hex(plainText),
  };
}

function decryptSnapshotText(docData: Record<string, any> | null, key: Buffer): string | null {
  if (!docData || !docData.iv || !docData.tag || !docData.ciphertext) return null;
  try {
    const iv = Buffer.from(String(docData.iv), 'hex');
    const tag = Buffer.from(String(docData.tag), 'hex');
    const encrypted = Buffer.from(String(docData.ciphertext), 'base64');
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    if (docData.checksum && sha256Hex(decrypted) !== String(docData.checksum)) {
      return null;
    }
    return decrypted;
  } catch {
    return null;
  }
}

function buildCompactCloudBackupPayload(dbContext: any): string {
  const compactUsers = (Array.isArray(dbContext?.users) ? dbContext.users : []).map((u: any) => {
    const copy = { ...u };
    // Trim oversized inline payment screenshots above 60KB so chunks stay compact
    if (typeof copy.paymentScreenshot === 'string' && copy.paymentScreenshot.length > 60000) {
      copy.paymentScreenshot = copy.paymentScreenshot.slice(0, 60000);
    }
    return copy;
  });

  const payload = {
    version: 1,
    updatedAt: new Date().toISOString(),
    adminMasterKeyHash: dbContext?.adminMasterKeyHash || '',
    adminIntakeRsaKeys: dbContext?.adminIntakeRsaKeys || null,
    settings: dbContext?.settings || {},
    services: Array.isArray(dbContext?.services) ? dbContext.services : [],
    homeSliderPhotos: Array.isArray(dbContext?.homeSliderPhotos) ? dbContext.homeSliderPhotos : [],
    users: compactUsers,
    payouts: Array.isArray(dbContext?.payouts) ? dbContext.payouts.slice(-1000) : [],
    referrals: Array.isArray(dbContext?.referrals) ? dbContext.referrals.slice(-1000) : [],
    transactions: Array.isArray(dbContext?.transactions) ? dbContext.transactions.slice(-1500) : [],
    coinTransactions: Array.isArray(dbContext?.coinTransactions) ? dbContext.coinTransactions.slice(0, 1500) : [],
    coinRecharges: Array.isArray(dbContext?.coinRecharges) ? dbContext.coinRecharges.slice(0, 1000) : [],
    giftHistory: Array.isArray(dbContext?.giftHistory) ? dbContext.giftHistory.slice(0, 1500) : [],
    gamePlayHistory: Array.isArray(dbContext?.gamePlayHistory) ? dbContext.gamePlayHistory.slice(0, 1500) : [],
    giftCardRedemptions: Array.isArray(dbContext?.giftCardRedemptions) ? dbContext.giftCardRedemptions.slice(0, 500) : [],
    complaints: Array.isArray(dbContext?.complaints) ? dbContext.complaints.slice(0, 500) : [],
    contactMessages: Array.isArray(dbContext?.contactMessages) ? dbContext.contactMessages.slice(0, 500) : [],
    notifications: Array.isArray(dbContext?.notifications) ? dbContext.notifications.slice(-500) : [],
    voiceRooms: Array.isArray(dbContext?.voiceRooms) ? dbContext.voiceRooms : [],
    dmMessages: Array.isArray(dbContext?.dmMessages) ? dbContext.dmMessages.slice(-1000) : [],
    moments: Array.isArray(dbContext?.moments) ? dbContext.moments.slice(0, 400) : [],
    clans: Array.isArray(dbContext?.clans) ? dbContext.clans : [],
    families: Array.isArray(dbContext?.families) ? dbContext.families : [],
    friendRequests: Array.isArray(dbContext?.friendRequests) ? dbContext.friendRequests.slice(0, 1000) : [],
  };

  return JSON.stringify(payload);
}

let isSnapshotSyncing = false;
let snapshotTimer: ReturnType<typeof setTimeout> | null = null;

export async function syncServerCloudSnapshot(dbContext: any): Promise<boolean> {
  const cfg = getFirebaseConfig();
  const key = getMirrorCipherKey();
  if (!cfg || !key || !dbContext || isSnapshotSyncing) return false;

  isSnapshotSyncing = true;
  try {
    const serialized = buildCompactCloudBackupPayload(dbContext);
    const dataChecksum = sha256Hex(serialized);
    const chunkSize = 350000;
    const chunks: string[] = [];
    for (let i = 0; i < serialized.length; i += chunkSize) {
      chunks.push(serialized.slice(i, i + chunkSize));
    }
    if (chunks.length === 0) chunks.push('{}');

    const nowIso = new Date().toISOString();
    const userCount = Array.isArray(dbContext.users) ? dbContext.users.length : 0;

    for (let idx = 0; idx < chunks.length; idx++) {
      const enc = encryptSnapshotText(chunks[idx], key);
      const shardId = getChunkShardId(cfg, idx);
      const ok = await fsSetDoc('server_cloud_snapshots', shardId, {
        shardId,
        kind: 'chunk',
        chunkIndex: idx,
        chunkCount: chunks.length,
        userCount,
        iv: enc.iv,
        tag: enc.tag,
        ciphertext: enc.ciphertext,
        checksum: enc.checksum,
        updatedAt: nowIso,
      });
      if (!ok) return false;
    }

    const manifestPlain = JSON.stringify({
      version: 1,
      chunkCount: chunks.length,
      userCount,
      totalLength: serialized.length,
      dataChecksum,
      updatedAt: nowIso,
    });
    const encManifest = encryptSnapshotText(manifestPlain, key);
    const manifestId = getManifestShardId(cfg);
    return await fsSetDoc('server_cloud_snapshots', manifestId, {
      shardId: manifestId,
      kind: 'manifest',
      chunkCount: chunks.length,
      userCount,
      iv: encManifest.iv,
      tag: encManifest.tag,
      ciphertext: encManifest.ciphertext,
      checksum: encManifest.checksum,
      updatedAt: nowIso,
    });
  } catch {
    return false;
  } finally {
    isSnapshotSyncing = false;
  }
}

let activeAdminDirPassword = '';

export function setActiveAdminDirPassword(adminPassword: string) {
  const clean = String(adminPassword || '').trim();
  if (clean.length >= 4) {
    activeAdminDirPassword = clean;
  }
}

function getAdminDirCipherKey(cfg: FirebaseAppletConfig, adminPassword: string): Buffer {
  return crypto
    .createHash('sha256')
    .update(`${cfg.projectId}:esp_adm_dir_v1:${adminPassword}`, 'utf8')
    .digest();
}

function getAdminDirManifestId(cfg: FirebaseAppletConfig, adminPassword: string): string {
  return `am_${sha256Hex(`${cfg.projectId}:esp_adm_manifest_v1:${adminPassword}`).slice(0, 48)}`;
}

function getAdminDirChunkId(cfg: FirebaseAppletConfig, adminPassword: string, chunkIndex: number): string {
  return `ac_${sha256Hex(`${cfg.projectId}:esp_adm_chunk_v1:${adminPassword}:${chunkIndex}`).slice(0, 48)}`;
}

function buildAdminDirectoryBackupPayload(dbContext: any): string {
  const safeUsers = (Array.isArray(dbContext?.users) ? dbContext.users : []).map((u: any) => {
    const copy = { ...u };
    delete copy.password;
    delete copy.activeSessions;
    delete copy.terminatedTokens;
    if (typeof copy.paymentScreenshot === 'string' && copy.paymentScreenshot.length > 45000) {
      copy.paymentScreenshot = copy.paymentScreenshot.slice(0, 45000);
    }
    return copy;
  });

  return JSON.stringify({
    version: 1,
    updatedAt: new Date().toISOString(),
    adminMasterKeyHash: dbContext?.adminMasterKeyHash || '',
    adminIntakePrivateKeyJwk: dbContext?.adminIntakeRsaKeys?.privateKeyJwk || null,
    settings: dbContext?.settings || {},
    services: Array.isArray(dbContext?.services) ? dbContext.services : [],
    homeSliderPhotos: Array.isArray(dbContext?.homeSliderPhotos) ? dbContext.homeSliderPhotos : [],
    users: safeUsers,
    payouts: Array.isArray(dbContext?.payouts) ? dbContext.payouts.slice(-600) : [],
    referrals: Array.isArray(dbContext?.referrals) ? dbContext.referrals.slice(-600) : [],
    coinRecharges: Array.isArray(dbContext?.coinRecharges) ? dbContext.coinRecharges.slice(0, 600) : [],
    giftCardRedemptions: Array.isArray(dbContext?.giftCardRedemptions) ? dbContext.giftCardRedemptions.slice(0, 400) : [],
    complaints: Array.isArray(dbContext?.complaints) ? dbContext.complaints.slice(0, 400) : [],
    contactMessages: Array.isArray(dbContext?.contactMessages) ? dbContext.contactMessages.slice(0, 400) : [],
    giftHistory: Array.isArray(dbContext?.giftHistory) ? dbContext.giftHistory.slice(0, 800) : [],
    coinTransactions: Array.isArray(dbContext?.coinTransactions) ? dbContext.coinTransactions.slice(0, 800) : [],
  });
}

let isAdminDirSyncing = false;

export async function syncAdminDirectorySnapshot(
  dbContext: any,
  adminPassOverride?: string
): Promise<boolean> {
  const cfg = getFirebaseConfig();
  const pass = String(adminPassOverride || activeAdminDirPassword || '').trim();
  if (!cfg || !pass || !dbContext || isAdminDirSyncing) return false;

  if (adminPassOverride) {
    setActiveAdminDirPassword(pass);
  }

  isAdminDirSyncing = true;
  try {
    const key = getAdminDirCipherKey(cfg, pass);
    const serialized = buildAdminDirectoryBackupPayload(dbContext);
    const dataChecksum = sha256Hex(serialized);
    const chunkSize = 350000;
    const chunks: string[] = [];
    for (let i = 0; i < serialized.length; i += chunkSize) {
      chunks.push(serialized.slice(i, i + chunkSize));
    }
    if (chunks.length === 0) chunks.push('{}');

    const nowIso = new Date().toISOString();
    const userCount = Array.isArray(dbContext.users) ? dbContext.users.length : 0;

    for (let idx = 0; idx < chunks.length; idx++) {
      const enc = encryptSnapshotText(chunks[idx], key);
      const shardId = getAdminDirChunkId(cfg, pass, idx);
      const ok = await fsSetDoc('server_cloud_snapshots', shardId, {
        shardId,
        kind: 'chunk',
        chunkIndex: idx,
        chunkCount: chunks.length,
        userCount,
        iv: enc.iv,
        tag: enc.tag,
        ciphertext: enc.ciphertext,
        checksum: enc.checksum,
        updatedAt: nowIso,
      });
      if (!ok) return false;
    }

    const manifestPlain = JSON.stringify({
      version: 1,
      chunkCount: chunks.length,
      userCount,
      totalLength: serialized.length,
      dataChecksum,
      updatedAt: nowIso,
    });
    const encManifest = encryptSnapshotText(manifestPlain, key);
    const manifestId = getAdminDirManifestId(cfg, pass);
    return await fsSetDoc('server_cloud_snapshots', manifestId, {
      shardId: manifestId,
      kind: 'manifest',
      chunkCount: chunks.length,
      userCount,
      iv: encManifest.iv,
      tag: encManifest.tag,
      ciphertext: encManifest.ciphertext,
      checksum: encManifest.checksum,
      updatedAt: nowIso,
    });
  } catch {
    return false;
  } finally {
    isAdminDirSyncing = false;
  }
}

export async function ensureServerIntakeRsaKeys(dbContext: any): Promise<boolean> {
  if (!dbContext) return false;
  try {
    if (
      !dbContext.adminIntakeRsaKeys ||
      !dbContext.adminIntakeRsaKeys.publicKeyJwk ||
      !dbContext.adminIntakeRsaKeys.privateKeyJwk
    ) {
      const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
        modulusLength: 2048,
      });
      dbContext.adminIntakeRsaKeys = {
        publicKeyJwk: publicKey.export({ format: 'jwk' }),
        privateKeyJwk: privateKey.export({ format: 'jwk' }),
        createdAt: new Date().toISOString(),
      };
    }
    const existingPublic = await fsGetDoc('public_intake_keys', 'esp_intake_v1');
    if (!existingPublic) {
      await fsCreateDoc('public_intake_keys', 'esp_intake_v1', {
        keyId: 'esp_intake_v1',
        publicKeyJwk: dbContext.adminIntakeRsaKeys.publicKeyJwk,
        hasAdminPassword: Boolean(dbContext.adminMasterKeyHash),
        userCount: Array.isArray(dbContext.users) ? dbContext.users.length : 0,
        updatedAt: new Date().toISOString(),
      });
    }
    return true;
  } catch {
    return false;
  }
}

export async function pullSealedRegistrationsIntoDb(dbContext: any): Promise<{
  imported: number;
  users: any[];
}> {
  if (!dbContext || !dbContext.adminIntakeRsaKeys?.privateKeyJwk) {
    return { imported: 0, users: [] };
  }
  try {
    const sealedDocs = await fsListDocs('sealed_registrations', 200);
    if (!sealedDocs.length) return { imported: 0, users: [] };

    const privateKeyObj = crypto.createPrivateKey({
      key: dbContext.adminIntakeRsaKeys.privateKeyJwk,
      format: 'jwk',
    });

    if (!Array.isArray(dbContext.users)) dbContext.users = [];
    const existingIds = new Set(dbContext.users.map((u: any) => String(u?.userId || '').toLowerCase()).filter(Boolean));
    const existingPhones = new Set(dbContext.users.map((u: any) => normalizePhone10(u?.phone)).filter((p: string) => p.length >= 10));
    const existingEmails = new Set(dbContext.users.map((u: any) => String(u?.email || '').trim().toLowerCase()).filter((e: string) => e.includes('@')));

    let imported = 0;
    const importedUsers: any[] = [];

    for (const sdoc of sealedDocs) {
      if (!sdoc?.encryptedKey || !sdoc?.iv || !sdoc?.ciphertext) continue;
      try {
        const aesRawKey = crypto.privateDecrypt(
          {
            key: privateKeyObj,
            padding: crypto.constants.RSA_PKCS1_OAEP_PADDING,
            oaepHash: 'sha256',
          },
          Buffer.from(String(sdoc.encryptedKey), 'base64')
        );
        const iv = Buffer.from(String(sdoc.iv), 'base64');
        const combined = Buffer.from(String(sdoc.ciphertext), 'base64');
        if (combined.length <= 16) continue;
        const authTag = combined.subarray(combined.length - 16);
        const cipherBytes = combined.subarray(0, combined.length - 16);
        const decipher = crypto.createDecipheriv('aes-256-gcm', aesRawKey, iv);
        decipher.setAuthTag(authTag);
        const plain = Buffer.concat([decipher.update(cipherBytes), decipher.final()]).toString('utf8');
        if (sdoc.checksum && sha256Hex(plain) !== String(sdoc.checksum)) continue;

        const u = JSON.parse(plain);
        if (!u || !u.userId) continue;
        const uidLow = String(u.userId).toLowerCase();
        const ph = normalizePhone10(u.phone);
        const em = String(u.email || '').trim().toLowerCase();

        if (
          existingIds.has(uidLow) ||
          (ph.length >= 10 && existingPhones.has(ph)) ||
          (em.includes('@') && existingEmails.has(em))
        ) {
          continue;
        }

        const newUser = {
          ...u,
          id: u.id || `usr-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
          role: 'member',
          status: u.status === 'active' || u.status === 'rejected' ? u.status : (u.accountType === 'gamer' ? 'active' : 'pending'),
          accountType: u.accountType === 'gamer' ? 'gamer' : 'business',
          registeredFromHost: u.registeredFromHost || 'playesp.github.io',
          createdAt: u.createdAt || sdoc.createdAt || new Date().toISOString(),
        };
        dbContext.users.push(newUser);
        existingIds.add(uidLow);
        if (ph.length >= 10) existingPhones.add(ph);
        if (em.includes('@')) existingEmails.add(em);
        imported++;
        importedUsers.push(newUser);
      } catch {
        // skip corrupted or foreign sealed payload
      }
    }

    return { imported, users: importedUsers };
  } catch {
    return { imported: 0, users: [] };
  }
}

export function scheduleServerCloudSnapshot(dbContext: any) {
  if (!dbContext) return;
  if (snapshotTimer) clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(() => {
    snapshotTimer = null;
    void syncServerCloudSnapshot(dbContext).catch(() => {});
    if (activeAdminDirPassword) {
      void syncAdminDirectorySnapshot(dbContext).catch(() => {});
    }
  }, 2500);
}

function mergeArrayById<T extends Record<string, any>>(localArr: T[], cloudArr: T[], maxItems = 2000): T[] {
  const existingIds = new Set<string>();
  const out: T[] = Array.isArray(localArr) ? [...localArr] : [];
  for (const item of out) {
    if (item?.id) existingIds.add(String(item.id));
  }
  for (const item of Array.isArray(cloudArr) ? cloudArr : []) {
    if (!item) continue;
    const id = item.id ? String(item.id) : '';
    if (id && existingIds.has(id)) continue;
    if (id) existingIds.add(id);
    out.push(item);
  }
  return out.slice(0, maxItems);
}

export async function restoreDatabaseFromFirestore(dbContext: any): Promise<{
  restored: boolean;
  restoredUsers: number;
  totalUsers: number;
}> {
  const cfg = getFirebaseConfig();
  const key = getMirrorCipherKey();
  if (!cfg || !key || !dbContext) {
    return { restored: false, restoredUsers: 0, totalUsers: Array.isArray(dbContext?.users) ? dbContext.users.length : 0 };
  }

  try {
    const manifestDoc = await fsGetDoc('server_cloud_snapshots', getManifestShardId(cfg));
    const manifestRaw = decryptSnapshotText(manifestDoc, key);
    if (!manifestRaw) {
      return { restored: false, restoredUsers: 0, totalUsers: Array.isArray(dbContext.users) ? dbContext.users.length : 0 };
    }
    const manifest = JSON.parse(manifestRaw);
    const chunkCount = Number(manifest?.chunkCount || 0);
    if (!Number.isInteger(chunkCount) || chunkCount <= 0 || chunkCount > 200) {
      return { restored: false, restoredUsers: 0, totalUsers: Array.isArray(dbContext.users) ? dbContext.users.length : 0 };
    }

    const parts: string[] = [];
    for (let idx = 0; idx < chunkCount; idx++) {
      const chunkDoc = await fsGetDoc('server_cloud_snapshots', getChunkShardId(cfg, idx));
      const chunkPlain = decryptSnapshotText(chunkDoc, key);
      if (chunkPlain === null) {
        return { restored: false, restoredUsers: 0, totalUsers: Array.isArray(dbContext.users) ? dbContext.users.length : 0 };
      }
      parts.push(chunkPlain);
    }

    const combined = parts.join('');
    if (manifest.dataChecksum && sha256Hex(combined) !== String(manifest.dataChecksum)) {
      return { restored: false, restoredUsers: 0, totalUsers: Array.isArray(dbContext.users) ? dbContext.users.length : 0 };
    }

    const cloudData = JSON.parse(combined);
    if (!cloudData || !Array.isArray(cloudData.users)) {
      return { restored: false, restoredUsers: 0, totalUsers: Array.isArray(dbContext.users) ? dbContext.users.length : 0 };
    }

    if (!Array.isArray(dbContext.users)) dbContext.users = [];
    const localIds = new Set(dbContext.users.map((u: any) => String(u?.userId || '').toLowerCase()).filter(Boolean));
    const localPhones = new Set(dbContext.users.map((u: any) => normalizePhone10(u?.phone)).filter((p: string) => p.length >= 10));
    const localEmails = new Set(dbContext.users.map((u: any) => String(u?.email || '').trim().toLowerCase()).filter((e: string) => e.includes('@')));

    let restoredUsers = 0;
    for (const cloudUser of cloudData.users) {
      if (!cloudUser || !cloudUser.userId) continue;
      const uidLow = String(cloudUser.userId).toLowerCase();
      const ph = normalizePhone10(cloudUser.phone);
      const em = String(cloudUser.email || '').trim().toLowerCase();
      if (localIds.has(uidLow) || (ph.length >= 10 && localPhones.has(ph)) || (em.includes('@') && localEmails.has(em))) {
        continue;
      }
      dbContext.users.push(cloudUser);
      localIds.add(uidLow);
      if (ph.length >= 10) localPhones.add(ph);
      if (em.includes('@')) localEmails.add(em);
      restoredUsers++;
    }

    if (cloudData.adminMasterKeyHash && !dbContext.adminMasterKeyHash) {
      dbContext.adminMasterKeyHash = cloudData.adminMasterKeyHash;
    }
    if (cloudData.adminIntakeRsaKeys && !dbContext.adminIntakeRsaKeys) {
      dbContext.adminIntakeRsaKeys = cloudData.adminIntakeRsaKeys;
    }
    if (cloudData.settings && (!dbContext.settings || restoredUsers > 0)) {
      dbContext.settings = { ...(cloudData.settings || {}), ...(dbContext.settings || {}) };
    }
    if (Array.isArray(cloudData.services) && (!Array.isArray(dbContext.services) || dbContext.services.length === 0)) {
      dbContext.services = cloudData.services;
    }
    if (Array.isArray(cloudData.homeSliderPhotos) && (!Array.isArray(dbContext.homeSliderPhotos) || dbContext.homeSliderPhotos.length === 0)) {
      dbContext.homeSliderPhotos = cloudData.homeSliderPhotos;
    }

    dbContext.payouts = mergeArrayById(dbContext.payouts || [], cloudData.payouts || [], 1500);
    dbContext.referrals = mergeArrayById(dbContext.referrals || [], cloudData.referrals || [], 1500);
    dbContext.transactions = mergeArrayById(dbContext.transactions || [], cloudData.transactions || [], 2000);
    dbContext.coinTransactions = mergeArrayById(dbContext.coinTransactions || [], cloudData.coinTransactions || [], 2000);
    dbContext.coinRecharges = mergeArrayById(dbContext.coinRecharges || [], cloudData.coinRecharges || [], 1200);
    dbContext.giftHistory = mergeArrayById(dbContext.giftHistory || [], cloudData.giftHistory || [], 2000);
    dbContext.gamePlayHistory = mergeArrayById(dbContext.gamePlayHistory || [], cloudData.gamePlayHistory || [], 2000);
    dbContext.giftCardRedemptions = mergeArrayById(dbContext.giftCardRedemptions || [], cloudData.giftCardRedemptions || [], 800);
    dbContext.complaints = mergeArrayById(dbContext.complaints || [], cloudData.complaints || [], 800);
    dbContext.contactMessages = mergeArrayById(dbContext.contactMessages || [], cloudData.contactMessages || [], 800);
    dbContext.notifications = mergeArrayById(dbContext.notifications || [], cloudData.notifications || [], 1000);
    dbContext.voiceRooms = mergeArrayById(dbContext.voiceRooms || [], cloudData.voiceRooms || [], 500);
    dbContext.dmMessages = mergeArrayById(dbContext.dmMessages || [], cloudData.dmMessages || [], 1500);
    dbContext.moments = mergeArrayById(dbContext.moments || [], cloudData.moments || [], 600);
    dbContext.clans = mergeArrayById(dbContext.clans || [], cloudData.clans || [], 200);
    dbContext.families = mergeArrayById(dbContext.families || [], cloudData.families || [], 200);
    dbContext.friendRequests = mergeArrayById(dbContext.friendRequests || [], cloudData.friendRequests || [], 1500);

    return {
      restored: restoredUsers > 0,
      restoredUsers,
      totalUsers: dbContext.users.length,
    };
  } catch {
    return { restored: false, restoredUsers: 0, totalUsers: Array.isArray(dbContext?.users) ? dbContext.users.length : 0 };
  }
}

export async function syncAllDatabaseToFirestore(dbContext: any): Promise<number> {
  if (!dbContext || !Array.isArray(dbContext.users)) return 0;
  const base = getFirestoreBaseUrl();
  if (!base) return 0;

  // Always write full encrypted cloud snapshot first so 100% of users & scrypt hashes are recoverable
  await ensureServerIntakeRsaKeys(dbContext).catch(() => false);
  await syncServerCloudSnapshot(dbContext).catch(() => false);
  if (activeAdminDirPassword) {
    await syncAdminDirectorySnapshot(dbContext).catch(() => false);
  }

  let synced = 0;
  for (const user of dbContext.users) {
    if (!user?.userId) continue;
    try {
      const ok = await syncSingleUserToFirestoreRest(user, dbContext);
      if (ok) synced++;
    } catch {
      // keep syncing remaining users
    }
    await new Promise((r) => setTimeout(r, 40));
  }

  // Also ensure full coinTransactions, giftHistory, gamePlayHistory are mirrored
  const allTx = Array.isArray(dbContext.coinTransactions) ? dbContext.coinTransactions.slice(0, 250) : [];
  const allGifts = Array.isArray(dbContext.giftHistory) ? dbContext.giftHistory.slice(0, 250) : [];
  const allPlays = Array.isArray(dbContext.gamePlayHistory) ? dbContext.gamePlayHistory.slice(0, 250) : [];

  for (const tx of allTx) {
    const clean = sanitizeCompactCoinTx(tx, tx?.userId || 'ESP');
    if (clean) await fsCreateDoc('cloud_coin_transactions', clean.id, clean);
  }
  for (const gf of allGifts) {
    const clean = sanitizeCompactGiftRecord(gf);
    if (clean) await fsCreateDoc('cloud_gift_history', clean.id, clean);
  }
  for (const gp of allPlays) {
    const clean = sanitizeCompactGamePlay(gp, gp?.userId || 'ESP');
    if (clean) await fsCreateDoc('cloud_gameplay_history', clean.id, clean);
  }

  // Pre-populate zero-PII recipient_gift_inbox for all recipients who have received gifts
  const recipientUserIds = new Set<string>();
  for (const u of dbContext.users) {
    if (u?.userId && u.receivedGifts && Object.keys(u.receivedGifts).length > 0) {
      recipientUserIds.add(String(u.userId));
    }
  }
  for (const gf of Array.isArray(dbContext.giftHistory) ? dbContext.giftHistory : []) {
    if (gf?.recipientId && String(gf.recipientId).toUpperCase() !== 'STAGE') {
      recipientUserIds.add(String(gf.recipientId));
    }
  }
  for (const rId of recipientUserIds) {
    await syncRecipientGiftInboxRest(rId, dbContext).catch(() => false);
  }

  return synced;
}
