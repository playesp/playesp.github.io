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
      ...(g.lastReceivedAt ? { lastReceivedAt: clampString(g.lastReceivedAt, 64) } : {}),
    };
    count++;
  }
  return out;
}

export async function syncSingleUserToFirestoreRest(user: any, dbContext?: any): Promise<boolean> {
  const base = getFirestoreBaseUrl();
  if (!base || !user || !user.userId) return false;

  const safeUserId = sanitizeFirestoreId(user.userId);
  const nowIso = new Date().toISOString();
  const createdAt = clampString(user.createdAt, 64) || nowIso;
  const pass = String(user.password || '').trim();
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
      password: clampString(pass, 128),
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
      password: clampString(pass, 128),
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

export function scheduleUserFirestoreSync(dbContext: any, userOrUsers: any | any[]) {
  const list = Array.isArray(userOrUsers) ? userOrUsers : [userOrUsers];
  for (const u of list) {
    if (!u || !u.userId) continue;
    const key = String(u.userId).toLowerCase();
    const existingTimer = pendingUserTimers.get(key);
    if (existingTimer) clearTimeout(existingTimer);
    pendingUserTimers.set(
      key,
      setTimeout(() => {
        pendingUserTimers.delete(key);
        void syncSingleUserToFirestoreRest(u, dbContext).catch(() => {});
      }, 350)
    );
  }
}

export async function syncAllDatabaseToFirestore(dbContext: any): Promise<number> {
  if (!dbContext || !Array.isArray(dbContext.users)) return 0;
  const base = getFirestoreBaseUrl();
  if (!base) return 0;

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

  return synced;
}
