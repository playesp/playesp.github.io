import express from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { attachLiveRealtimeEngine } from './server/liveRealtimeEngine.ts';
import {
  syncAllDatabaseToFirestore,
  scheduleUserFirestoreSync,
  restoreDatabaseFromFirestore,
  syncServerCloudSnapshot,
  scheduleServerCloudSnapshot,
  syncRecipientGiftInboxRest,
  setActiveAdminDirPassword,
  syncAdminDirectorySnapshot,
  ensureServerIntakeRsaKeys,
  pullSealedRegistrationsIntoDb,
} from './server/firestoreSync.ts';
import type { 
  UserProfile, 
  ServiceItem, 
  ReferralRecord, 
  WalletTransaction, 
  PayoutRequest, 
  PlatformSettings,
  NotificationItem,
  UserSession,
  AdminSession,
  Moment,
  MomentComment,
  ChatRoom,
  ClubChatMessage,
  UserContact,
  CoinRechargeRequest,
  VoiceRoomSeat,
  WePlayBot,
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
  NwiMemberNode,
  PlanUpgradeRequest,
  RelationshipBond,
  EspFamily,
  GiftHistoryRecord,
  PkBattleState,
  LiveChannelChatMessage,
  MediaPlaylistTrack,
  JoinedRoomRecord,
  PerGameStatSummary,
  UserGamingSummary,
  FriendRequestRecord,
  FriendSummary,
} from './src/types/index.ts';
import {
  FRAME_CATALOG,
  VIP_TIERS,
  REAL_TASKS_CATALOG,
  CHEST_MILESTONES,
  ACTIVENESS_CHESTS_CATALOG,
  GROWTH_TASKS_CATALOG,
  FAMILY_TASKS_CATALOG,
  ADVANCE_ROOM_THEMES,
  COIN_RECHARGE_PACKS,
  GIFT_CARD_CATALOG,
  calculateLevelFromXp,
  getFrameByVariant,
  getVipConfig,
  type TaskEventType,
} from './src/config/economy.ts';
import {
  FREE_SKILL_PLAY_DAILY_LIMIT,
  SEVEN_DAY_CHECKIN_REWARDS,
  COIN_UTILITY_BOOSTERS,
  getDailyIntelForDate,
  getDailyQuizForDate,
  getSpotlightGameForDate,
  getYesterdayDateString,
  getIstDateString,
  getLiveIstTimeMeta,
} from './src/config/dailyGameIntel.ts';
import {
  RELATIONSHIP_TOKENS,
  VOICE_ROOM_TIERS,
  ESP_EVENTS_CATALOG,
  FAMILY_EMBLEMS,
  getRelationshipTokenSpec,
  getVoiceRoomTierSpec,
  type VoiceRoomTierId,
} from './src/config/espSocialCatalog.ts';
import {
  ALL_GIFTS_CATALOG,
  resolveCanonicalGiftId,
} from './src/config/giftCatalog.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
// Environment constraint: Dev server must always listen on port 3000
const PORT = 3000;
const MAX_DEVICE_SESSIONS = 4;

function isAllowedOrigin(origin: string): boolean {
  if (!origin) return true;
  if (process.env.APP_URL && origin === process.env.APP_URL) return true;
  try {
    const parsed = new URL(origin);
    const host = parsed.hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1') return true;
    if (host.endsWith('.run.app') || host.endsWith('.github.io')) return true;
    return false;
  } catch {
    return false;
  }
}

app.use((req, res, next) => {
  const origin = String(req.headers.origin || '').trim();
  res.setHeader('Vary', 'Origin');
  if (origin && isAllowedOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Origin, X-Requested-With, Content-Type, Accept, Authorization, x-session-token, x-admin-password, x-admin-token, x-device-id'
    );
  }
  if (req.method === 'OPTIONS') {
    if (origin && !isAllowedOrigin(origin)) {
      return res.sendStatus(403);
    }
    return res.sendStatus(204);
  }
  next();
});

app.get('/api/health', (_req, res) => {
  res.json({
    success: true,
    ok: true,
    service: 'esp-live-api',
    usersCount: db.users.length,
    timestamp: new Date().toISOString(),
  });
});

app.use(express.json({ limit: '20mb' }));
app.use(express.urlencoded({ extended: true, limit: '20mb' }));

// Global defense-in-depth response sanitizer: never emit password/hash/revoked-token secrets in JSON
const REDACTED_RESPONSE_KEYS = new Set([
  'password',
  'passwordHash',
  'terminatedTokens',
  'adminMasterKey',
  'adminMasterKeyHash',
  'terminatedAdminTokens',
  'otpHash',
  'passwordResetOtps',
]);

function stripSecretsFromResponsePayload(value: any, callerToken?: string, depth = 0): any {
  if (value === null || value === undefined || depth > 8) return value;
  if (Array.isArray(value)) {
    return value.map(item => stripSecretsFromResponsePayload(item, callerToken, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      if (REDACTED_RESPONSE_KEYS.has(k)) continue;
      if (k === 'activeSessions' && Array.isArray(v)) {
        out[k] = v.map((s: any) =>
          s && typeof s === 'object'
            ? {
                ...s,
                token: callerToken && s.token === callerToken ? s.token : '',
                isCurrent: Boolean(s.isCurrent || (callerToken && s.token === callerToken)),
              }
            : s
        );
        continue;
      }
      out[k] = stripSecretsFromResponsePayload(v, callerToken, depth + 1);
    }
    return out;
  }
  return value;
}

app.use((req, res, next) => {
  const originalJson = res.json.bind(res);
  res.json = (body?: any) => {
    try {
      const callerTok = String(
        req.headers['x-session-token'] ||
          req.body?.preferredToken ||
          req.query?.token ||
          ''
      ).trim();
      const exposedTok =
        body && typeof body === 'object' && typeof body.sessionToken === 'string'
          ? body.sessionToken
          : callerTok;
      return originalJson(stripSecretsFromResponsePayload(body, exposedTok));
    } catch {
      return originalJson(body);
    }
  };
  next();
});

const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'esp_db.json');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

interface Database {
  settings: PlatformSettings;
  services: ServiceItem[];
  users: UserProfile[];
  referrals: ReferralRecord[];
  transactions: WalletTransaction[];
  payouts: PayoutRequest[];
  notifications: NotificationItem[];
  moments: Moment[];
  chatRooms: ChatRoom[];
  chatMessages: ClubChatMessage[];
  contacts: UserContact[];
  coinRecharges: CoinRechargeRequest[];
  complaints: UserComplaint[];
  gamePlayHistory: GamePlayRecord[];
  coinTransactions: CoinTransactionRecord[];
  profileHistory: ProfileAuditRecord[];
  activitySessions: OnlineActivitySession[];
  contactMessages?: ContactMessage[];
  homeSliderPhotos?: HomeSliderPhoto[];
  giftCardVouchers?: GiftCardVoucher[];
  giftCardRedemptions?: GiftCardRedemption[];
  activeGameWagers?: Record<string, { gameName: string; bet: number; createdAt: string }>;
  nwiTreeRecords?: NwiTreeRecord[];
  planUpgrades?: PlanUpgradeRequest[];
  families?: EspFamily[];
  giftHistory?: GiftHistoryRecord[];
  voiceRoomSeats?: VoiceRoomSeat[];
  voiceRoomChat?: Array<{ id: string; senderId: string; sender: string; senderRoll: string; text: string; isGift?: boolean; time: string; audioDataUrl?: string; audioDuration?: number; isVoiceNote?: boolean }>;
  customVoiceRooms?: Array<{
    id: string;
    title: string;
    topic: string;
    category: 'earning' | 'gaming' | 'chitchat' | 'clan' | 'help';
    roomAddress: string;
    roomNumber?: string;
    isPersonalFixed?: boolean;
    isVipRoom?: boolean;
    vipRoomLabel?: string;
    roomTier?: VoiceRoomTierId;
    isPremiumRoom?: boolean;
    roomEffect?: 'none' | 'sparkles' | 'petals' | 'fireflies' | 'snow' | 'neon_lasers';
    activePackets?: Array<{
      id: string;
      roomId: string;
      packetType: 'red' | 'blue';
      senderUserId: string;
      senderName: string;
      senderAvatar?: string;
      totalCoins: number;
      remainingCoins: number;
      maxClaims: number;
      claimedBy: Array<{ userId: string; fullName: string; coinsWon: number; xpWon?: number; claimedAt: string }>;
      message?: string;
      createdAt: string;
      expiresAt: string;
    }>;
    pkBattle?: PkBattleState;
    hostUserId: string;
    hostName: string;
    hostUsername?: string;
    hostAvatar?: string;
    hostLevel?: number;
    hostCharms?: number;
    wallpaperId?: string;
    customWallpaperUrl?: string;
    stageLayout?: 'classic_8' | 'heart_stage' | 'event_hall' | 'watch_party';
    youtubeVideoUrl?: string;
    youtubeVideoTitle?: string;
    lockedSeats?: number[];
    followers?: string[];
    roomCharms?: number;
    roomLevel?: number;
    adminUserIds?: string[];
    maxAdminSlots?: number;
    activeStageGame?: {
      gameKey: string;
      startedByUserId: string;
      startedByName: string;
      startedAt: string;
    } | null;
    createdAt: string;
    isPrivate?: boolean;
    passcode?: string;
    seats: VoiceRoomSeat[];
    chatMessages: Array<{
      id: string;
      senderId: string;
      sender: string;
      senderRoll?: string;
      senderAvatar?: string;
      text: string;
      audioDataUrl?: string;
      audioDuration?: number;
      isVoiceNote?: boolean;
      isGift?: boolean;
      time: string;
    }>;
    audience: string[];
  }>;
  directMessages?: Array<{
    id: string;
    fromUserId: string;
    fromName: string;
    fromAvatar?: string;
    toUserId: string;
    text: string;
    inviteType?: 'game' | 'locked_room';
    gameKey?: string;
    gameName?: string;
    roomAddress?: string;
    roomTitle?: string;
    passcode?: string;
    timestamp: string;
    createdAt: string;
  }>;
  publicLoungeChat?: LiveChannelChatMessage[];
  customPlaylistTracks?: MediaPlaylistTrack[];
  friendRequests?: FriendRequestRecord[];
  adminMasterKey?: string;
  adminMasterKeyHash?: string;
  adminSessions?: AdminSession[];
  terminatedAdminTokens?: string[];
  passwordResetOtps?: Array<{
    id: string;
    userId: string;
    otpHash: string;
    verifyTargetMasked: string;
    expiresAt: string;
    createdAt: string;
    attempts: number;
    used: boolean;
  }>;
  paymentGatewayOrders?: Array<{
    id: string;
    razorpayOrderId: string;
    razorpayPaymentId?: string;
    userId: string;
    purpose: 'coin_recharge' | 'joining' | 'plan_upgrade';
    packId?: string;
    coins: number;
    bonusCoins: number;
    amountInr: number;
    status: 'created' | 'paid' | 'failed';
    createdAt: string;
    paidAt?: string;
  }>;
}


const DEFAULT_SERVICES: ServiceItem[] = [
  {
    id: 'srv-1',
    code: 'EMO',
    name: 'EARN MONEY ONLINE',
    hindiName: 'अर्न मनी ऑनलाइन (Normal & Fast)',
    description: 'Dual Income System: EMO Normal Earning (50% Direct, ₹10+) & EMO Fast Income (55% Direct or 60% 3-Level Matrix, ₹100+).',
    hindiDescription: 'नॉर्मल प्लान (₹10/₹50/₹100 पर 50% डायरेक्ट) और फास्ट 3-लेवल प्लान (₹100/₹500/₹1000 पर 55% डायरेक्ट या 60% 3-लेवल इनकम)।',
    category: 'task',
    joiningFeeTiers: [10, 50, 100, 500, 1000],
    defaultFee: 10,
    dailyEarningEst: '₹5 - ₹550 / invite',
    referralBonusPercent: 55,
    icon: 'Coins',
    features: ['EMO Normal (50% Direct, ₹10+)', 'EMO Fast (55% Direct / 60% 3-Level)', 'Real 3-Level Matrix (35%+15%+10%)', 'Daily UPI Payout'],
    active: true,
  },
  {
    id: 'srv-2',
    code: 'MMO',
    name: 'MAKE MONEY ONLINE',
    hindiName: 'मेक मनी ऑनलाइन (Business Promotion)',
    description: 'Promote any business, shop, YouTube channel, or service and earn flat 55% direct cash referral across every tier.',
    hindiDescription: 'व्यवसाय, दुकान व यूट्यूब का प्रचार करें और हर टियर (₹50 से ₹1000) पर एक समान 55% (₹28 से ₹550) सीधा नकद कमीशन पाएं।',
    category: 'direct',
    joiningFeeTiers: [50, 100, 500, 1000],
    defaultFee: 50,
    dailyEarningEst: '₹28 - ₹550 / invite',
    referralBonusPercent: 55,
    icon: 'TrendingUp',
    features: ['Flat 55% Direct Commission', 'Business & YouTube Promotion', '₹28 to ₹550 per Invitation', 'High-converting viral posters'],
    active: true,
  },
  {
    id: 'srv-3',
    code: 'MOM',
    name: 'MAKE ONLINE MONEY',
    hindiName: 'मेक ऑनलाइन मनी (डिजिटल स्टार्टर किट)',
    description: '100% Legal Digital Marketing Assets (₹1500+ value) + Social media growth courses and flat 70% affiliate payouts.',
    hindiDescription: 'पंजीकरण पर ₹1500+ मूल्य की डिजिटल किट (AI प्रॉम्प्ट्स, सोशल पोस्टर्स, वीडियो हुक्स) और हर सेल पर 70% (₹70 से ₹3,499) कमीशन।',
    category: 'task',
    joiningFeeTiers: [100, 499, 999, 4999],
    defaultFee: 499,
    dailyEarningEst: '₹70 - ₹3,499 / refer',
    referralBonusPercent: 70,
    icon: 'Smartphone',
    features: ['Instant ₹1500+ Digital Asset Pack', 'Flat 70% Affiliate Commission', '₹70 to ₹3,499 per Referral', '100% Legal Deliverables'],
    active: true,
  },
  {
    id: 'srv-4',
    code: 'OES',
    name: 'ONLINE EARNING SYSTEM',
    hindiName: 'ऑनलाइन अर्निंग सिस्टम (क्रिएटर टूल्स व 5-लेवल)',
    description: 'Enterprise Digital Creator Suite (Verified ID & Resume Tools) + 5-Level transparent affiliate matrix totaling 70% (40% L1 + 30% L2-L5).',
    hindiDescription: 'स्टूडेंट व क्रिएटर टूल्स और वास्तविक 5-स्तरीय मैट्रिक्स (L1: 40%, L2: 12%, L3: 8%, L4: 5%, L5: 5% = कुल 70% पारदर्शी कमीशन)।',
    category: 'team',
    joiningFeeTiers: [500, 1000, 5000, 10000],
    defaultFee: 500,
    dailyEarningEst: '₹200 - ₹4,000 / refer',
    referralBonusPercent: 40,
    icon: 'Network',
    features: ['Enterprise SaaS Tool Access', '40% Direct + 30% Levels 2-5', 'Real 5-Level Auto Distribution', 'Govt Compliant Invoicing'],
    active: true,
  },
  {
    id: 'srv-5',
    code: 'MMS',
    name: 'MONEY MAKING SYSTEM',
    hindiName: 'मनी मेकिंग सिस्टम (5 Services)',
    description: '5 Specialized Earning Branches with 50% Direct + 20% Generational Levels 2-5 (70% Total Payout Distribution).',
    hindiDescription: 'MMS की 5 विशिष्ट सेवाएं: 50% डायरेक्ट कमीशन (₹50–₹1,250) + 20% लेवल 2 से 5 तक ऑटो डिस्ट्रीब्यूशन (कुल 70% पेआउट)।',
    category: 'team',
    joiningFeeTiers: [100, 250, 500, 1000, 2500],
    defaultFee: 250,
    dailyEarningEst: '₹50 - ₹1,250 / invite',
    referralBonusPercent: 50,
    icon: 'Zap',
    features: ['50% Direct + 20% Levels 2-5', '5 Branches: Non-Level to Ultra Pro', 'VIP Crown Badge', 'Direct Admin Hotline'],
    active: true,
  },
  {
    id: 'srv-6',
    code: 'NWI',
    name: 'NON WORKING INCOME (NWI)',
    hindiName: 'नॉन वर्किंग इनकम (असली लेवल टीम पैसिव आय)',
    description: 'Real 3-Level Passive Income: Neither admin nor system creates fake teams. When real level teams grow beneath you (L1: 10%, L2: 15%, L3: 25%), you earn genuine non-working income from their real activity.',
    hindiDescription: 'असली 3-लेवल पैसिव इनकम: कंपनी या सिस्टम कोई नकली टीम नहीं बनाता। आपके नीचे जो असली लेवल टीम (Level 1, 2, 3) बनेगी, उनके द्वारा आपको 10%, 15% और 25% नॉन-वर्किंग इनकम मिलेगी।',
    category: 'passive',
    joiningFeeTiers: [200, 500, 1000, 2000],
    defaultFee: 200,
    dailyEarningEst: '10% L1 + 15% L2 + 25% L3 Real Passive',
    referralBonusPercent: 35,
    icon: 'Clock',
    features: ['Real Downline Level Team Income', 'Zero Fake / Sample Bots', 'L1: 10% | L2: 15% | L3: 25% Passive', '35% Direct Sponsor Bonus'],
    active: true,
  },
  {
    id: 'srv-7',
    code: 'SWI',
    name: 'SELF WORKING INCOME',
    hindiName: 'सेल्फ वर्किंग इनकम (3.3% स्पेशल रिचार्ज ऐप)',
    description: 'Special 3.3% Commission Recharge App at ₹300 with 50% (₹150) Referral Commission! Once verified by Admin, your personal App Link is shared right in your Dashboard.',
    hindiDescription: '3.3% कमीशन वाला स्पेशल रिचार्ज ऐप मात्र ₹300 में और 50% (₹150) सीधा रेफरल कमीशन! अकाउंट वेरीफाई होने के बाद Admin द्वारा आपके डैशबोर्ड में ऐप लिंक शेयर किया जाएगा।',
    category: 'task',
    joiningFeeTiers: [100, 150, 300, 350, 597, 599, 1197, 1500],
    defaultFee: 300,
    dailyEarningEst: '3.3% App + 50% (₹150) Refer',
    referralBonusPercent: 50,
    icon: 'UserCheck',
    features: ['3.3% Special App Plan: ₹300', '50% Direct Referral (₹150)', 'Verified App Link in Dashboard', 'Save Extra PhonePe/GPay Fees'],
    active: true,
  },
  {
    id: 'srv-8',
    code: 'TWI',
    name: 'TEAM WORKING INCOME',
    hindiName: 'टीम वर्किंग इनकम (ऑल-प्लान क्रॉस-रेफरल टीम)',
    description: 'Cross-Plan Team & Referral System: Choose any TWI plan and refer members into ANY plan across ESP to build an unlimited team with 40% direct cash + team recharge overrides.',
    hindiDescription: 'ऑल-प्लान टीम सिस्टम: किसी भी टियर का प्लान चुनकर आप ESP के किसी भी दूसरे प्लान में रेफर करके टीम बना सकते हैं! एक समान 40% डायरेक्ट + टीम रिचार्ज कमीशन।',
    category: 'team',
    joiningFeeTiers: [100, 150, 300, 350, 597, 599, 1197, 1500],
    defaultFee: 100,
    dailyEarningEst: '40% Cross-Plan + Team Overrides',
    referralBonusPercent: 40,
    icon: 'Users',
    features: ['Any Plan -> Any Plan Cross Refer', 'Flat 40% Direct Cash Benefit', '0.1% - 0.5% Team Recharge Comm', 'Real-time Downline CRM'],
    active: true,
  },
  {
    id: 'srv-9',
    code: 'PROMOTE',
    name: 'PROMOTE & EARN',
    hindiName: 'प्रमोट & अर्न (खुद का बिज़नेस, पोस्टर व शुभकामना)',
    description: 'Co-Branded Self-Promotion Suite: Promote your own Business, Shop, Product, or Service alongside ESP Platform details using custom Banners, Posters, and Shubhkamna Greeting Cards + 40% Referral.',
    hindiDescription: 'ग्राहक खुद के बिज़नेस, दुकान या सर्विस का प्रचार हमारे प्लेटफॉर्म डिटेल्स के साथ कर सकते हैं! प्रमोशन बैनर, पोस्टर और शुभकामना कार्ड स्टूडियो + 40% रेफरल।',
    category: 'direct',
    joiningFeeTiers: [50, 100, 250],
    defaultFee: 50,
    dailyEarningEst: 'Self Promo Studio + 40% Refer',
    referralBonusPercent: 40,
    icon: 'Share2',
    features: ['Self-Business + ESP Co-Branding', 'Banners, Posters & Shubhkamna Cards', '40% Direct Referral Bonus', 'WhatsApp 1-Click Share'],
    active: true,
  },
  {
    id: 'srv-10',
    code: 'REFER',
    name: 'REFER & EARN',
    hindiName: 'रेफर & अर्न (यूनिक स्पॉन्सर कोड व ₹100 अपग्रेड)',
    description: 'Unified Master Referral & Upgrade Engine: Share your permanent Roll Number / Sponsor Code to earn flat 50% across plans, plus self-upgrade anytime from ₹100 (crediting 50% upgrade commission to sponsor).',
    hindiDescription: 'सम्पूर्ण क्रॉस-प्लान रेफरल व अपग्रेड इंजन: एक यूनिक स्पॉन्सर कोड से सभी प्लान में फ्लैट 50% कमीशन और मात्र ₹100 में डैशबोर्ड से लाइव प्लान अपग्रेड।',
    category: 'direct',
    joiningFeeTiers: [10, 50, 100, 250, 500, 1000],
    defaultFee: 100,
    dailyEarningEst: '50% Flat + ₹50/Upgrade',
    referralBonusPercent: 50,
    icon: 'Gift',
    features: ['Permanent Roll Number (Sponsor Code)', '₹100 Self Plan Upgrade in Dashboard', 'Flat 50% Direct Referral Bonus', 'Unlimited Cross-Plan Downlines'],
    active: true,
  },
];

const DEFAULT_SETTINGS: PlatformSettings = {
  ownerName: 'SANTOSH KUMAR',
  ownerSponsorId: 'EMO-MOM-MMO',
  adminUpiId: '',
  adminPayeeName: 'ESP PLATFORM',
  adminQrCodeUrl: '',
  contactAddress: 'ESP Corporate Office, Near City Center, Bihar, India (Operating Pan-India - PIN: 800001)',
  supportPhone: '',
  supportEmail: '',
  whatsappNumber: '',
  telegramUsername: '@espplatform_official',
  telegramLink: 'https://t.me/espplatform_official',
  minWithdrawal: 50,
  defaultReferralCommissionRate: 0.40,
  blogReferenceUrl: 'https://emofi100.blogspot.com/2024/03/earning-service-platform-esp.html?m=1',
  joiningFormUrl: '',
  bannerNotice: '🎉 Welcome to Earning System Platform (ESP)! Join starting at ₹10 & receive your Verified Member Digital ID Card!',
  homeSliderPhotos: [],
  swiSpecialAppLink: '',
  swiSpecialAppName: 'ESP 3.3% Special Recharge App',
};

const DEFAULT_CHAT_ROOMS: ChatRoom[] = [
  {
    id: 'room-global',
    name: 'ESP National Community Club',
    hindiName: 'राष्ट्रीय कम्युनिटी क्लब (सभी सदस्य)',
    description: 'All ESP verified members official chatting hub. Discuss daily earnings, share tips & ideas.',
    category: 'community',
    membersCount: 1,
    lastMessage: 'Welcome to ESP Club! Discuss plans and real community updates.',
    lastMessageTime: 'Live',
  },
  {
    id: 'room-services',
    name: '10 Services Earning Discussion',
    hindiName: '10 सर्विसेज पर चर्चा व रणनीति',
    description: 'Master all 10 earning services (EMO, MMO, MOM, NWI, SWI, TWI, Promote, Refer)',
    category: 'service',
    membersCount: 1,
    lastMessage: 'Discuss 10 business plans and referral commissions.',
    lastMessageTime: 'Live',
  },
  {
    id: 'room-referrals',
    name: 'Referral & Team Builders Club',
    hindiName: 'रेफरल & डाउनलाइन टीम बिल्डर्स',
    description: 'Connect with verified members, build real teams, and share promotion tools.',
    category: 'group',
    membersCount: 1,
    lastMessage: 'Share your Roll Number & promotion cards responsibly.',
    lastMessageTime: 'Live',
  },
  {
    id: 'room-support',
    name: 'Founder & Admin 24x7 Helpdesk',
    hindiName: 'फाउंडर मार्गदर्शन एवं हेल्पलाइन',
    description: 'Official ESP 24x7 Support & Verification Helpdesk channel.',
    category: 'help',
    membersCount: 1,
    lastMessage: 'Admin verifies 12-digit UTR payments manually.',
    lastMessageTime: 'Live',
  },
];

const DEFAULT_CHAT_MESSAGES: ClubChatMessage[] = [
  {
    id: 'msg-1',
    roomId: 'room-global',
    senderId: 'usr-admin',
    senderName: 'SANTOSH KUMAR (Founder)',
    senderRollNumber: 'EMO-MOM-MMO',
    senderAvatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
    text: '🙏 Welcome all verified members to the Official ESP Community Club! Discuss daily earnings, share tips & ideas.',
    createdAt: new Date().toISOString(),
    likes: 5,
  },
];

const DEFAULT_MOMENTS: Moment[] = [
  {
    id: 'moment-1',
    userId: 'usr-admin',
    userName: 'SANTOSH KUMAR (Founder)',
    userRollNumber: 'EMO-MOM-MMO',
    userAvatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=150&auto=format&fit=crop&q=80',
    caption: '🎉 ESP Portal Official Notice: All registered members can download their Verified Digital ID Card and participate in Live Voice Rooms and Online Games.',
    imageUrl: 'https://images.unsplash.com/photo-1579621970795-87facc2f976d?w=800&auto=format&fit=crop&q=80',
    serviceTag: 'OFFICIAL NOTICE',
    createdAt: new Date().toISOString(),
    likes: ['usr-admin'],
    comments: [],
    sharesCount: 10,
  }
];

export const DEFAULT_WEPLAY_BOTS: WePlayBot[] = [
  {
    id: 'BOT-JUDGE',
    code: 'judge',
    name: 'Nyayadhish (न्यायाधीश)',
    hindiName: '⚖️ न्यायाधीश बॉट',
    roleTitle: 'Rules Arbiter & Fair-Play Judge',
    hindiRole: 'नियम व निष्पक्षता निर्णायक',
    avatar: 'https://api.dicebear.com/7.x/bottts/svg?seed=JudgeNyayadhish99',
    frameType: 'judge-justice',
    level: 1,
    charms: 0,
    coins: 0,
    badge: '⚖️ JUSTICE',
    voiceAccent: 'Hindi-Formal',
    status: 'online',
    description: 'Voice room & game arbiter. Explains rules and encourages fair play.',
    hindiDescription: 'गेम व वॉइस रूम का नियम गाइड। निष्पक्ष खेल और नियमों की जानकारी देता है।',
    superpowers: [
      'निष्पक्ष नियम मार्गदर्शन (Fair-Play Rules)',
      'पेनल्टी व नियम जानकारी',
      'विवाद नियम समझाना',
    ],
    sampleDialogues: [
      '⚖️ रूम में आपका स्वागत है! हर खिलाड़ी के साथ निष्पक्ष नियम लागू होंगे।',
      '⚖️ किसी भी गेम में असली कॉइन्स से ही खेलें और टास्क पूरे कर के EXP कमाएं।',
    ]
  },
  {
    id: 'BOT-WOLF',
    code: 'wolf',
    name: 'Werewolf Narrator (भेड़िया बॉट)',
    hindiName: '🐺 भेड़िया गेम मास्टर',
    roleTitle: 'Werewolf Host & Game Master',
    hindiRole: 'वेयरवुल्फ कथावाचक व गेम सूत्रधार',
    avatar: 'https://api.dicebear.com/7.x/bottts/svg?seed=WerewolfHostWolf',
    frameType: 'wolf-night',
    level: 1,
    charms: 0,
    coins: 0,
    badge: '🐺 WEREWOLF',
    voiceAccent: 'Hindi-Dramatic',
    status: 'online',
    description: 'Moderates Werewolf night/day game narration.',
    hindiDescription: 'वेयरवुल्फ गेम का कथावाचक। रात और दिन के चक्र की घोषणा करता है।',
    superpowers: [
      'वेयरवुल्फ गेम होस्टिंग',
      'रात / दिन का कथावाचन',
    ],
    sampleDialogues: [
      '🐺 रात हो चुकी है... सभी खिलाड़ी अपनी भूमिका संभालें!',
      '🐺 सुबह हो चुकी है... अब वोटिंग शुरू करें!',
    ]
  },
  {
    id: 'BOT-BHAI',
    code: 'we_bhai',
    name: 'ESP Bhai (ईएसपी भाई)',
    hindiName: '🤝 ईएसपी भाई (गाइड)',
    roleTitle: 'ESP PLAY Guide Bot',
    hindiRole: 'ESP PLAY कम्युनिटी गाइड',
    avatar: 'https://api.dicebear.com/7.x/bottts/svg?seed=EspBhaiBrother',
    frameType: 'vip-gold',
    level: 1,
    charms: 0,
    coins: 0,
    badge: '🤝 GUIDE',
    voiceAccent: 'Hindi-Friendly',
    status: 'online',
    description: 'Friendly ESP PLAY guide that explains services, verified tasks, relationships, and coin store.',
    hindiDescription: 'दोस्ताना गाइड जो ESP PLAY गेम्स, असली टास्क सिस्टम, फैमिली और कॉइन शॉप की जानकारी देता है।',
    superpowers: [
      'ESP PLAY इकोसिस्टम मार्गदर्शन',
      'टास्क सिस्टम गाइड (+5 Coins)',
    ],
    sampleDialogues: [
      '🤝 नमस्ते! असली टास्क पूरे करें और हर टास्क पर +5 कॉइन्स व EXP पाएं।',
      '🤝 फ्रेम, रिलेशनशिप टैग और VIP अनलॉक करने के लिए कॉइन्स अर्न करें या UPI से खरीदें।',
    ]
  },
  {
    id: 'BOT-CHAT',
    code: 'we_chat',
    name: 'ESP Chat (ईएसपी चैट AI)',
    hindiName: '💬 ईएसपी चैट (मनोरंजन साथी)',
    roleTitle: 'ESP PLAY Voice Companion',
    hindiRole: 'शायरी व बातचीत साथी',
    avatar: 'https://api.dicebear.com/7.x/bottts/svg?seed=EspChatCompanionPoet',
    frameType: 'cosmic-neon',
    level: 1,
    charms: 0,
    coins: 0,
    badge: '💬 COMPANION',
    voiceAccent: 'Hindi-Sweet',
    status: 'online',
    description: 'Shares Hindi shayari and keeps the ESP PLAY stage welcoming.',
    hindiDescription: 'हिंदी शायरी और बातचीत से ESP PLAY रूम का माहौल खुशनुमा बनाता है।',
    superpowers: [
      'खूबसूरत हिंदी व उर्दू शायरी',
      'स्वस्थ मनोरंजन बातचीत',
    ],
    sampleDialogues: [
      '💬 महफ़िल में आपका स्वागत है! आइए सब मिलकर ESP PLAY रूम चैट में बात करें।',
      '💬 "मंजिल उन्हीं को मिलती है, जिनके सपनों में जान होती है... हौसलों से उड़ान होती है!"',
    ]
  },
];

const SYNTHETIC_USER_IDS = new Set(['SHARMA-JI-VIP', 'ESP-SHARMA-JI-VIP', 'ESP-GUEST-01', 'TEST-ESP-USER']);

let authoritativeTimeOffsetMs = 0;
let authoritativeTimeSource = 'Server System Clock (IST UTC+05:30)';
let authoritativeLastSyncedIso = new Date().toISOString();

function getVerifiedNowMs(): number {
  return Date.now() + authoritativeTimeOffsetMs;
}

function getVerifiedLiveIstTimeMeta() {
  return {
    ...getLiveIstTimeMeta(getVerifiedNowMs()),
    syncSource: authoritativeTimeSource,
    clockSkewMs: authoritativeTimeOffsetMs,
    lastSyncedIso: authoritativeLastSyncedIso,
  };
}

async function syncAuthoritativeTimeOffset(): Promise<void> {
  // 1. Primary: WorldTimeAPI Asia/Kolkata JSON
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2200);
    const t0 = Date.now();
    const res = await fetch('https://worldtimeapi.org/api/timezone/Asia/Kolkata', {
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (res.ok) {
      const data: any = await res.json();
      const t1 = Date.now();
      const externalMs =
        typeof data?.unixtime === 'number'
          ? data.unixtime * 1000
          : data?.datetime
          ? Date.parse(data.datetime)
          : NaN;
      if (Number.isFinite(externalMs) && externalMs > 1700000000000) {
        const midpoint = Math.round((t0 + t1) / 2);
        authoritativeTimeOffsetMs = externalMs - midpoint;
        authoritativeTimeSource = 'Live WorldTime IST API (Asia/Kolkata)';
        authoritativeLastSyncedIso = new Date(externalMs).toISOString();
        return;
      }
    }
  } catch {
    // Fallback to HTTP Date header check
  }

  // 2. Fallback: Live HTTP Date Header (NTP-backed Edge CDN)
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2200);
    const t0 = Date.now();
    const res = await fetch('https://www.google.com/generate_204', {
      method: 'HEAD',
      signal: controller.signal,
    });
    clearTimeout(timer);
    const dateHdr = res.headers.get('date');
    const t1 = Date.now();
    if (dateHdr) {
      const parsedMs = Date.parse(dateHdr);
      if (Number.isFinite(parsedMs) && parsedMs > 1700000000000) {
        const midpoint = Math.round((t0 + t1) / 2);
        authoritativeTimeOffsetMs = parsedMs - midpoint;
        authoritativeTimeSource = 'Live Network UTC Clock (IST Sync)';
        authoritativeLastSyncedIso = new Date(parsedMs).toISOString();
        return;
      }
    }
  } catch {
    // Keep existing server clock safely when offline
  }

  authoritativeTimeSource = 'Server System Clock (IST UTC+05:30)';
  authoritativeLastSyncedIso = new Date(getVerifiedNowMs()).toISOString();
}

// Non-blocking startup sync + periodic 15-minute clock re-calibration
syncAuthoritativeTimeOffset().catch(() => {});
setInterval(() => {
  syncAuthoritativeTimeOffset().catch(() => {});
}, 15 * 60 * 1000);

function getTodayDateString(): string {
  return getIstDateString(getVerifiedNowMs());
}

function ensureDailyTaskState(user: UserProfile) {
  const today = getTodayDateString();
  if (user.taskProgressDate !== today) {
    user.taskProgressDate = today;
    user.taskProgress = {};
    user.claimedTaskIds = [];
    user.claimedChestMilestones = [];
    user.todayActiveness = 0;
    user.claimedActivenessChests = [];
    user.claimedFamilyTaskIds = [];
  }
  if (!user.taskProgress || typeof user.taskProgress !== 'object') {
    user.taskProgress = {};
  }
  if (!Array.isArray(user.claimedTaskIds)) {
    user.claimedTaskIds = [];
  }
  if (!Array.isArray(user.claimedChestMilestones)) {
    user.claimedChestMilestones = [];
  }
  if (user.todayActiveness === undefined) {
    user.todayActiveness = 0;
  }
  if (!Array.isArray(user.claimedActivenessChests)) {
    user.claimedActivenessChests = [];
  }
  if (!Array.isArray(user.claimedGrowthTaskIds)) {
    user.claimedGrowthTaskIds = [];
  }
  if (!Array.isArray(user.claimedFamilyTaskIds)) {
    user.claimedFamilyTaskIds = [];
  }
  if (user.tasksCompletedCount === undefined) {
    user.tasksCompletedCount = 0;
  }
}

function incrementUserTaskProgress(user: UserProfile, eventType: TaskEventType, inc = 1) {
  ensureDailyTaskState(user);
  const current = Number(user.taskProgress?.[eventType] || 0);
  user.taskProgress![eventType] = current + Math.max(1, inc);
}

function getTasksStatusForUser(user: UserProfile) {
  ensureDailyTaskState(user);
  return REAL_TASKS_CATALOG.map(task => {
    const progress = Number(user.taskProgress?.[task.eventType] || 0);
    const isClaimed = (user.claimedTaskIds || []).includes(task.id);
    const isCompleted = progress >= task.targetCount;
    return {
      ...task,
      currentProgress: Math.min(progress, task.targetCount),
      isCompleted,
      isClaimed,
    };
  });
}

function getActivenessChestsForUser(user: UserProfile) {
  ensureDailyTaskState(user);
  const activeness = Number(user.todayActiveness || 0);
  return ACTIVENESS_CHESTS_CATALOG.map(ch => ({
    ...ch,
    isUnlocked: activeness >= ch.threshold,
    isClaimed: (user.claimedActivenessChests || []).includes(ch.threshold),
  }));
}

function getGrowthTasksForUser(user: UserProfile) {
  ensureDailyTaskState(user);
  const friendsCount = Math.max(Number(user.friendsList?.length || 0), Number(user.friendsCount || 0));
  const hasSentGift =
    Number(user.taskProgress?.gift_sent || 0) >= 1 ||
    Number(user.totalCoinsSpent || 0) > 0 ||
    (db.giftHistory || []).some(g => g.senderId === user.userId);
  const hasReceivedGift =
    Number(user.charms || 0) > 0 ||
    Object.keys(user.receivedGifts || {}).length > 0 ||
    (db.giftHistory || []).some(g => g.recipientId === user.userId);
  const hasPostedMoment =
    Number(user.taskProgress?.moment_posted || 0) >= 1 ||
    (db.moments || []).some(m => m.userId === user.userId);

  return GROWTH_TASKS_CATALOG.map(task => {
    let rawProgress = 0;
    if (task.id === 'growth-first-attempt') {
      rawProgress = Number(user.totalGamesPlayed || 0) >= 1 ? 1 : 0;
    } else if (task.id === 'growth-new-challenger') {
      rawProgress = Number(user.totalGamesPlayed || 0);
    } else if (task.id === 'growth-first-show') {
      rawProgress =
        Number(user.taskProgress?.voice_joined || 0) >= 1 ||
        Number(user.totalOnlineMinutes || 0) >= 1 ||
        (user.unlockedRooms || []).length > 1
          ? 1
          : 0;
    } else if (task.id === 'growth-make-friends') {
      rawProgress = friendsCount >= 1 ? 1 : 0;
    } else if (task.id === 'growth-soulmate') {
      rawProgress = (user.activeRelationships || []).length >= 1 || friendsCount >= 2 ? 1 : 0;
    } else if (task.id === 'growth-send-gift') {
      rawProgress = hasSentGift ? 1 : 0;
    } else if (task.id === 'growth-charming') {
      rawProgress = hasReceivedGift ? 1 : 0;
    } else if (task.id === 'growth-fun-times') {
      rawProgress = hasPostedMoment ? 1 : 0;
    }
    const isClaimed = (user.claimedGrowthTaskIds || []).includes(task.id);
    return {
      ...task,
      currentProgress: Math.min(rawProgress, task.targetCount),
      isCompleted: rawProgress >= task.targetCount,
      isClaimed,
    };
  });
}

function getFamilyTasksForUser(user: UserProfile) {
  ensureDailyTaskState(user);
  const inFamily = Boolean(user.familyId || user.clanName);
  return FAMILY_TASKS_CATALOG.map(task => {
    let rawProgress = 0;
    if (task.id === 'family-join') {
      rawProgress = inFamily ? 1 : 0;
    } else if (task.id === 'family-chat') {
      rawProgress = Number(user.taskProgress?.chat_sent || 0);
    } else if (task.id === 'family-game') {
      rawProgress = Number(user.taskProgress?.game_played || 0);
    } else if (task.id === 'family-gift') {
      rawProgress = Number(user.taskProgress?.gift_sent || 0);
    } else if (task.id === 'family-moment') {
      rawProgress = Number(user.taskProgress?.moment_posted || 0);
    }
    const isClaimed = (user.claimedFamilyTaskIds || []).includes(task.id);
    return {
      ...task,
      currentProgress: Math.min(rawProgress, task.targetCount),
      isCompleted: rawProgress >= task.targetCount,
      isClaimed,
    };
  });
}

function logCoinTransaction(
  database: Database,
  user: UserProfile,
  params: {
    type: 'credit' | 'debit';
    category: CoinTransactionRecord['category'];
    categoryLabel: string;
    amount: number;
    balanceBefore: number;
    balanceAfter: number;
    description: string;
  }
): CoinTransactionRecord {
  if (!Array.isArray(database.coinTransactions)) database.coinTransactions = [];
  const nowIso = new Date().toISOString();
  const txRecord: CoinTransactionRecord = {
    id: `CTX-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    userId: user.userId,
    userName: user.fullName,
    type: params.type,
    category: params.category,
    categoryLabel: params.categoryLabel,
    amount: params.amount,
    balanceBefore: params.balanceBefore,
    balanceAfter: params.balanceAfter,
    description: params.description,
    timestamp: nowIso,
  };
  database.coinTransactions.unshift(txRecord);
  if (database.coinTransactions.length > 5000) {
    database.coinTransactions = database.coinTransactions.slice(0, 5000);
  }
  (user as any).updatedAt = nowIso;
  return txRecord;
}

function recordUserJoinedRoom(user: UserProfile, room: any): JoinedRoomRecord {
  const nowIso = new Date().toISOString();
  if (!Array.isArray(user.joinedRooms)) user.joinedRooms = [];
  const rId = String(room.id || room.roomAddress || '');
  const rAddr = String(room.roomAddress || room.id || '');
  const existingIdx = user.joinedRooms.findIndex(
    jr =>
      (rId && jr.roomId.toLowerCase() === rId.toLowerCase()) ||
      (rAddr && jr.roomAddress.toLowerCase() === rAddr.toLowerCase())
  );
  let record: JoinedRoomRecord;
  if (existingIdx >= 0) {
    const prev = user.joinedRooms[existingIdx];
    record = {
      ...prev,
      title: String(room.title || prev.title || `Room ${rAddr}`),
      topic: String(room.topic || prev.topic || ''),
      category: String(room.category || prev.category || 'gaming'),
      hostUserId: String(room.hostUserId || prev.hostUserId || ''),
      hostName: String(room.hostName || prev.hostName || 'Host'),
      hostAvatar: room.hostAvatar || prev.hostAvatar,
      isVipRoom: Boolean(room.isVipRoom ?? prev.isVipRoom),
      lastVisitedAt: nowIso,
      visitCount: Math.max(1, (prev.visitCount || 1) + 1),
    };
    user.joinedRooms.splice(existingIdx, 1);
  } else {
    record = {
      roomId: rId,
      roomAddress: rAddr,
      title: String(room.title || `Room #${rAddr}`),
      topic: String(room.topic || ''),
      category: String(room.category || 'gaming'),
      hostUserId: String(room.hostUserId || ''),
      hostName: String(room.hostName || 'ESP Host'),
      hostAvatar: room.hostAvatar,
      isVipRoom: Boolean(room.isVipRoom),
      joinedAt: nowIso,
      lastVisitedAt: nowIso,
      visitCount: 1,
    };
  }
  user.joinedRooms.unshift(record);
  if (user.joinedRooms.length > 40) {
    user.joinedRooms = user.joinedRooms.slice(0, 40);
  }
  (user as any).updatedAt = nowIso;
  return record;
}

function buildUserGamingSummary(user: UserProfile, playHistory: GamePlayRecord[]): UserGamingSummary {
  const byGame = new Map<string, PerGameStatSummary>();
  let wins = 0;
  let losses = 0;
  let draws = 0;
  let totalCoinsBet = 0;
  let totalCoinsWonFromLogs = 0;

  for (const g of playHistory) {
    const rawName = String(g.gameName || g.gameId || 'ESP Game').trim();
    const key = rawName.toLowerCase();
    const cur = byGame.get(key) || {
      gameId: String(g.gameId || key),
      gameName: rawName,
      played: 0,
      wins: 0,
      losses: 0,
      draws: 0,
      winRate: 0,
      totalBet: 0,
      totalWon: 0,
      netCoins: 0,
      lastPlayedAt: g.playedAt,
    };
    cur.played += 1;
    if (g.result === 'win') {
      cur.wins += 1;
      wins += 1;
    } else if (g.result === 'loss') {
      cur.losses += 1;
      losses += 1;
    } else {
      cur.draws += 1;
      draws += 1;
    }
    const bet = Math.max(0, Number(g.betCoins) || 0);
    const won = Math.max(0, Number(g.wonCoins) || 0);
    cur.totalBet += bet;
    cur.totalWon += won;
    cur.netCoins += Number(g.netChange ?? (won - bet)) || 0;
    if (g.playedAt && (!cur.lastPlayedAt || Date.parse(g.playedAt) > Date.parse(cur.lastPlayedAt))) {
      cur.lastPlayedAt = g.playedAt;
    }
    totalCoinsBet += bet;
    totalCoinsWonFromLogs += won;
    byGame.set(key, cur);
  }

  const perGameStats = Array.from(byGame.values())
    .map(stat => ({
      ...stat,
      winRate: stat.played > 0 ? Math.round((stat.wins / stat.played) * 100) : 0,
    }))
    .sort((a, b) => {
      const scoreA = a.wins * 100 + a.netCoins + a.played * 5;
      const scoreB = b.wins * 100 + b.netCoins + b.played * 5;
      return scoreB - scoreA;
    });

  const totalPlayed = Math.max(Number(user.totalGamesPlayed || 0), playHistory.length);
  const totalWins = Math.max(Number(user.totalGamesWon || 0), wins);
  const totalLosses = Math.max(Number(user.totalGamesLost || 0), losses);
  const winRate = totalPlayed > 0 ? Math.round((totalWins / totalPlayed) * 100) : 0;
  const totalCoinsWon = Math.max(Number(user.totalCoinsWon || 0), totalCoinsWonFromLogs);

  return {
    totalPlayed,
    wins: totalWins,
    losses: totalLosses,
    draws,
    winRate,
    totalCoinsWon,
    totalCoinsBet,
    netCoins: totalCoinsWon - totalCoinsBet,
    bestGame: perGameStats[0] || null,
    perGameStats,
  };
}

function mergeArrayByIdUnique<T extends { id: string }>(target: T[], incoming: T[], maxItems = 5000) {
  const seen = new Set(target.map(x => String(x.id)));
  for (const item of incoming) {
    if (!item || !item.id || seen.has(String(item.id))) continue;
    seen.add(String(item.id));
    target.push(item);
  }
  if (target.length > maxItems) {
    target.length = maxItems;
  }
}

function verifyOptionalCallerSession(
  req: express.Request,
  targetUser?: UserProfile
): { ok: true } | { ok: false; status: number; code: string; message: string } {
  if (!targetUser) return { ok: true };
  const token = String(
    req.headers['x-session-token'] ||
      req.body?.sessionToken ||
      req.query?.token ||
      ''
  ).trim();
  if (!token) return { ok: true };

  if (Array.isArray(targetUser.terminatedTokens) && targetUser.terminatedTokens.includes(token)) {
    return {
      ok: false,
      status: 401,
      code: 'SESSION_TERMINATED',
      message: 'आपका सेशन समाप्त कर दिया गया है। कृपया पुनः लॉगिन करें।',
    };
  }

  const tokenOwner = db.users.find(u =>
    Array.isArray(u.activeSessions) && u.activeSessions.some(s => s.token === token)
  );
  if (tokenOwner && tokenOwner.userId.toLowerCase() !== targetUser.userId.toLowerCase()) {
    return {
      ok: false,
      status: 403,
      code: 'SESSION_MISMATCH',
      message: 'सत्र सत्यापन विफल: अमान्य यूज़र टोकन।',
    };
  }
  return { ok: true };
}

function requireUserSession(
  req: express.Request,
  res: express.Response,
  targetUser: UserProfile | undefined
): targetUser is UserProfile {
  if (!targetUser) {
    res.status(404).json({ success: false, message: 'User not found' });
    return false;
  }
  if (isAdminRequestAuthorized(req)) {
    return true;
  }
  const token = String(
    req.headers['x-session-token'] ||
      req.body?.sessionToken ||
      req.body?.currentSessionToken ||
      req.query?.token ||
      ''
  ).trim();
  if (!token) {
    res.status(401).json({
      success: false,
      code: 'SESSION_REQUIRED',
      message: 'सुरक्षित अनुरोध हेतु सक्रिय लॉगिन सेशन आवश्यक है। कृपया लॉगिन करें।',
    });
    return false;
  }
  if (Array.isArray(targetUser.terminatedTokens) && targetUser.terminatedTokens.includes(token)) {
    res.status(401).json({
      success: false,
      code: 'SESSION_TERMINATED',
      message: 'आपका सेशन समाप्त कर दिया गया है। कृपया पुनः लॉगिन करें।',
    });
    return false;
  }
  const sess = Array.isArray(targetUser.activeSessions)
    ? targetUser.activeSessions.find(s => s.token === token)
    : undefined;
  if (!sess) {
    res.status(401).json({
      success: false,
      code: 'INVALID_SESSION',
      message: 'अमान्य या समाप्त सेशन टोकन। कृपया पुनः लॉगिन करें।',
    });
    return false;
  }
  sess.lastActive = new Date().toISOString();
  return true;
}

function findAuthenticatedCaller(
  req: express.Request,
  database: Database
): { isAdmin: boolean; user?: UserProfile; sessionToken: string } | null {
  if (isAdminRequestAuthorized(req)) {
    return { isAdmin: true, sessionToken: '' };
  }
  const token = String(
    req.headers['x-session-token'] ||
      req.body?.sessionToken ||
      req.body?.currentSessionToken ||
      req.query?.token ||
      ''
  ).trim();
  if (!token) return null;
  for (const u of database.users) {
    if (Array.isArray(u.terminatedTokens) && u.terminatedTokens.includes(token)) {
      continue;
    }
    const sess = Array.isArray(u.activeSessions) ? u.activeSessions.find(s => s.token === token) : undefined;
    if (sess) {
      sess.lastActive = new Date().toISOString();
      return { isAdmin: false, user: u, sessionToken: token };
    }
  }
  return null;
}

function buildPublicPlayerSnapshot(u: UserProfile) {
  return {
    id: u.id,
    userId: u.userId,
    gamingId: u.gamingId || `GAME-${u.userId}`,
    username: u.username || '',
    fullName: u.fullName,
    chosenServiceName: u.chosenServiceName || u.chosenServiceCode,
    chosenServiceCode: u.chosenServiceCode,
    joiningDate: u.joiningDate,
    status: u.status,
    accountType: u.accountType || 'business',
    coins: u.coins || 0,
    charms: u.charms || 0,
    gameLevel: u.gameLevel || 1,
    gameXp: u.gameXp || 0,
    vipTier: u.vipTier || 'none',
    vipTitle: u.vipTitle || '',
    frameType: u.frameType || 'standard',
    unlockedFrames: u.unlockedFrames || ['standard'],
    roomAddress: u.roomAddress || '',
    personalRoomId: u.personalRoomId || u.roomAddress || '',
    isVipRoom: Boolean(u.isVipRoom),
    vipRoomLabel: u.vipRoomLabel || '',
    houseName: u.houseName || `${u.fullName} Gaming House`,
    clanName: u.clanName || 'Royal Warriors ESP',
    clanRole: u.clanRole || 'Member',
    loginStreak: u.loginStreak || 0,
    avatar: u.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${u.userId}`,
    coverPhoto: u.coverPhoto || '',
    bio: u.bio || '',
    gender: u.gender || 'male',
    location: u.location || 'India',
    friendsCount: (u.friendsList || []).length,
    isOnline: Boolean(u.isOnline),
    liveMood: u.liveMood || undefined,
    activeRelationships: (u.activeRelationships || []).filter(b => b.status === 'accepted'),
    ownedRelationshipTokens: u.ownedRelationshipTokens || [],
    familyId: u.familyId || '',
    familyRole: u.familyRole || 'Member',
    familyCoinsContributed: u.familyCoinsContributed || 0,
    receivedGifts: u.receivedGifts || {},
    role: u.role,
  };
}

function getUserGiftIdentitySet(user?: UserProfile, fallbackId?: string): Set<string> {
  const ids = new Set<string>();
  const candidates = [
    user?.userId,
    user?.id,
    user?.gamingId,
    fallbackId,
  ];
  for (const c of candidates) {
    const clean = String(c || '').trim().toLowerCase();
    if (clean) ids.add(clean);
  }
  return ids;
}

function isGiftSentByUser(g: GiftHistoryRecord, idSet: Set<string>): boolean {
  const sid = String(g.senderId || '').trim().toLowerCase();
  return Boolean(sid && idSet.has(sid));
}

function isGiftReceivedByUser(g: GiftHistoryRecord, idSet: Set<string>, userFullName?: string): boolean {
  const rid = String(g.recipientId || '').trim().toLowerCase();
  if (rid && idSet.has(rid)) return true;
  // Prevent same-name collisions across different accounts: only fall back to name
  // when recipientId was not bound to a specific user account.
  const targetName = String(userFullName || '').trim().toLowerCase();
  if (!targetName) return false;
  if (!rid || rid === 'stage' || rid === 'entire room' || rid === targetName) {
    return String(g.recipientName || '').trim().toLowerCase() === targetName;
  }
  return false;
}

function normalizeGiftRecordForLedger(g: GiftHistoryRecord): GiftHistoryRecord {
  const qty = Math.max(1, Math.round(Number(g.quantity) || 1));
  const coinCost = Math.max(0, Math.round(Number(g.coinsSpent ?? g.coinCost) || 0));
  const charmValue = Math.max(0, Math.round(Number(g.charmsEarned ?? g.charmValue) || 0));
  return {
    ...g,
    quantity: qty,
    coinCost,
    charmValue,
    unitCoinCost: g.unitCoinCost ?? Math.max(1, Math.round(coinCost / qty)),
    cashbackCoins: Math.max(0, Math.round(Number(g.cashbackCoins) || 0)),
    recipientCoinsReturn: Math.max(0, Math.round(Number(g.recipientCoinsReturn) || 0)),
    coinsSpent: coinCost,
    charmsEarned: charmValue,
    ledgerVerified: g.ledgerVerified ?? true,
  };
}

function buildUserGiftLedgerPayload(
  database: Database,
  user?: UserProfile,
  options?: {
    fallbackUserId?: string;
    context?: string;
    direction?: string;
    searchQuery?: string;
    limit?: number;
  }
) {
  const idSet = getUserGiftIdentitySet(user, options?.fallbackUserId);
  const fullName = user?.fullName;
  const maxSlice = Math.min(500, Math.max(20, Number(options?.limit) || 250));

  const sortedAllMatching: GiftHistoryRecord[] = [];
  const seenIds = new Set<string>();
  const rawList = Array.isArray(database.giftHistory) ? database.giftHistory : [];

  for (const raw of rawList) {
    if (!raw || !raw.id) continue;
    const key = String(raw.id).trim().toLowerCase();
    if (seenIds.has(key)) continue;
    const sent = isGiftSentByUser(raw, idSet);
    const recv = isGiftReceivedByUser(raw, idSet, fullName);
    if (!sent && !recv) continue;
    seenIds.add(key);
    sortedAllMatching.push(normalizeGiftRecordForLedger(raw));
  }

  sortedAllMatching.sort(
    (a, b) => (Date.parse(String(b.createdAt || '')) || 0) - (Date.parse(String(a.createdAt || '')) || 0)
  );

  // Compute totals across ALL matching records before slicing so no figures are ever missing or truncated
  const allSentFull = sortedAllMatching.filter(g => isGiftSentByUser(g, idSet));
  const allRecvFull = sortedAllMatching.filter(g => isGiftReceivedByUser(g, idSet, fullName));

  const totalSentCoins = allSentFull.reduce((s, x) => s + (Number(x.coinCost) || 0), 0);
  const totalCashbackCoins = allSentFull.reduce((s, x) => s + (Number(x.cashbackCoins) || 0), 0);
  const totalReceivedCharms = allRecvFull.reduce((s, x) => s + (Number(x.charmValue) || 0), 0);
  const totalReceivedCoinsReturn = allRecvFull.reduce((s, x) => s + (Number(x.recipientCoinsReturn) || 0), 0);
  const totalReceivedGiftItems = allRecvFull.reduce((s, x) => s + Math.max(1, Number(x.quantity) || 1), 0);

  // Optional filtering for API query parameters
  const ctxFilter = String(options?.context || 'all').trim().toLowerCase();
  const dirFilter = String(options?.direction || 'all').trim().toLowerCase();
  const q = String(options?.searchQuery || '').trim().toLowerCase();

  const matchesQueryFilters = (g: GiftHistoryRecord) => {
    if (ctxFilter && ctxFilter !== 'all' && String(g.context || '').toLowerCase() !== ctxFilter) {
      return false;
    }
    if (q) {
      const hay = `${g.giftName} ${g.giftId} ${g.senderName} ${g.senderId} ${g.recipientName} ${g.recipientId || ''} ${g.roomId || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  };

  const sent = allSentFull.filter(matchesQueryFilters).slice(0, maxSlice);
  const received = allRecvFull.filter(matchesQueryFilters).slice(0, maxSlice);

  // Merge sliced sent & received cleanly so neither sent nor received starves the other
  const mergedMap = new Map<string, GiftHistoryRecord>();
  const combinedSource =
    dirFilter === 'sent'
      ? sent
      : dirFilter === 'received'
      ? received
      : [...sent, ...received];
  for (const item of combinedSource) {
    mergedMap.set(item.id, item);
  }
  const all = Array.from(mergedMap.values()).sort(
    (a, b) => (Date.parse(String(b.createdAt || '')) || 0) - (Date.parse(String(a.createdAt || '')) || 0)
  );

  return {
    sent,
    received,
    all,
    totalSentCoins,
    totalReceivedCharms,
    totalReceivedCoinsReturn,
    totalReceivedGiftItems,
    totalSentCount: allSentFull.length,
    totalReceivedCount: allRecvFull.length,
    totalCashbackCoins,
    ledgerSource: 'backend_ledger',
    resolvedUserId: user?.userId || options?.fallbackUserId || '',
    ledgerUpdatedAt: new Date().toISOString(),
  };
}

function buildUserCompleteBundle(database: Database, user: UserProfile) {
  const targetUid = user.userId.toLowerCase();

  const coinTransactions = (database.coinTransactions || [])
    .filter(c => c.userId.toLowerCase() === targetUid)
    .slice(0, 200);

  const giftHistory = buildUserGiftLedgerPayload(database, user);

  const gamePlayHistory = (database.gamePlayHistory || [])
    .filter(g => g.userId.toLowerCase() === targetUid)
    .slice(0, 150);

  const joinedRooms = Array.isArray(user.joinedRooms) ? user.joinedRooms.slice(0, 40) : [];
  const gamingSummary = buildUserGamingSummary(user, gamePlayHistory);

  return {
    user,
    coinTransactions,
    giftHistory,
    gamePlayHistory,
    joinedRooms,
    gamingSummary,
  };
}

function normalizeUsername(raw: unknown): string {
  return String(raw || '').trim().replace(/^@+/, '').toLowerCase();
}

function isValidUsernameFormat(normalized: string): boolean {
  return /^[a-z0-9]{3,24}$/.test(normalized);
}

function isUsernameTaken(users: UserProfile[], normalized: string, excludeUserId?: string): boolean {
  if (!normalized) return false;
  return users.some(
    u =>
      u.userId !== excludeUserId &&
      (normalizeUsername(u.username) === normalized ||
        String(u.userId || '').trim().toLowerCase() === normalized ||
        String(u.gamingId || '').trim().toLowerCase() === normalized ||
        String(u.roomAddress || '').trim().toLowerCase() === normalized ||
        String(u.personalRoomId || '').trim().toLowerCase() === normalized)
  );
}

function findUserBySponsorRef(users: UserProfile[], rawRef: unknown): UserProfile | undefined {
  const clean = String(rawRef || '').trim().toLowerCase();
  const cleanHandle = normalizeUsername(rawRef);
  if (!clean && !cleanHandle) return undefined;
  return users.find(
    u =>
      (u.userId || '').trim().toLowerCase() === clean ||
      (cleanHandle !== '' && normalizeUsername(u.username) === cleanHandle) ||
      (u.gamingId || '').trim().toLowerCase() === clean
  );
}

function normalizeUserRecord(u: any): UserProfile {
  if (u.coins === undefined || u.coins === null || Number.isNaN(Number(u.coins))) u.coins = 0;
  if (u.charms === undefined || u.charms === null) u.charms = 0;
  if (u.gameXp === undefined || u.gameXp === null) u.gameXp = 0;
  u.gameLevel = calculateLevelFromXp(u.gameXp || 0);
  if (!u.vipTier) u.vipTier = 'none';
  if (u.vipTier === 'none' && (!u.vipTitle || u.vipTitle.includes('शर्मा जी'))) u.vipTitle = '';
  if (!Array.isArray(u.unlockedFrames) || u.unlockedFrames.length === 0) {
    u.unlockedFrames = ['standard'];
  }
  if (!u.unlockedFrames.includes('standard')) {
    u.unlockedFrames.unshift('standard');
  }
  if (!u.frameType || !u.unlockedFrames.includes(u.frameType)) {
    u.frameType = 'standard';
  }
  if (!Array.isArray(u.unlockedRooms) || u.unlockedRooms.length === 0) {
    u.unlockedRooms = ['default_dark'];
  }
  if (!u.unlockedRooms.includes('default_dark')) {
    u.unlockedRooms.unshift('default_dark');
  }
  if (!u.roomTheme || !u.unlockedRooms.includes(u.roomTheme)) {
    u.roomTheme = 'default_dark';
  }
  if (!Array.isArray(u.followedRooms)) u.followedRooms = [];
  if (u.roomAddress && /[^A-Za-z0-9]/.test(String(u.roomAddress))) {
    // Legacy alphanumeric roomAddress will be normalized to unique numeric counting ID (10001+) or VIP Room ID (1111) during room hydration
    u.roomAddress = '';
  }
  if (u.roomAddress && !u.personalRoomId) {
    u.personalRoomId = u.roomAddress;
  }
  if (!u.houseName) u.houseName = `${u.fullName || 'Member'} Gaming House`;
  if (!u.clanName) u.clanName = 'Royal Warriors ESP';
  if (!u.clanRole) u.clanRole = 'Member';
  if (u.loginStreak === undefined) u.loginStreak = 0;
  if (!Array.isArray(u.claimedDays)) u.claimedDays = [];
  if (!Array.isArray(u.friendsList)) u.friendsList = [];
  u.friendsCount = u.friendsList.length;
  if (!u.receivedGifts || typeof u.receivedGifts !== 'object') u.receivedGifts = {};
  if (u.username) u.username = normalizeUsername(u.username);
  if (u.visitorCount === undefined) u.visitorCount = 0;
  if (!Array.isArray(u.daysPlayed)) u.daysPlayed = [];
  if (u.totalDaysPlayed === undefined) u.totalDaysPlayed = u.daysPlayed.length;
  if (u.totalGamesPlayed === undefined) u.totalGamesPlayed = 0;
  if (u.totalGamesWon === undefined) u.totalGamesWon = 0;
  if (u.totalGamesLost === undefined) u.totalGamesLost = 0;
  if (u.totalCoinsWon === undefined) u.totalCoinsWon = 0;
  if (u.totalCoinsSpent === undefined) u.totalCoinsSpent = 0;
  if (u.totalOnlineMinutes === undefined) u.totalOnlineMinutes = 0;
  if (u.isOnline === undefined) u.isOnline = false;
  if (!Array.isArray(u.ownedRelationshipTokens)) u.ownedRelationshipTokens = [];
  if (!Array.isArray(u.activeRelationships)) u.activeRelationships = [];
  if (u.familyId === undefined) u.familyId = '';
  if (!u.familyRole) u.familyRole = 'Member';
  if (u.familyCoinsContributed === undefined) u.familyCoinsContributed = 0;
  if (!Array.isArray(u.unlockedRoomTiers) || u.unlockedRoomTiers.length === 0) {
    u.unlockedRoomTiers = ['normal'];
  }
  if (!u.unlockedRoomTiers.includes('normal')) u.unlockedRoomTiers.unshift('normal');
  if (!Array.isArray(u.claimedEventIds)) u.claimedEventIds = [];
  ensureDailyTaskState(u);
  return u;
}

function hydrateLoadedDbObject(data: any): Database {
  data.services = DEFAULT_SERVICES;
  const envAdminPass = String(process.env.ADMIN_MASTER_PASSWORD || '').trim();
  if (envAdminPass && envAdminPass !== 'SET_YOUR_ADMIN_PASSWORD') {
    data.adminMasterKeyHash = hashPassword(envAdminPass);
    delete data.adminMasterKey;
  }
      if (!data.moments || !Array.isArray(data.moments)) data.moments = DEFAULT_MOMENTS;
      if (!data.chatRooms || !Array.isArray(data.chatRooms)) data.chatRooms = DEFAULT_CHAT_ROOMS;
      if (!data.chatMessages || !Array.isArray(data.chatMessages)) data.chatMessages = DEFAULT_CHAT_MESSAGES;
      if (!data.contacts || !Array.isArray(data.contacts)) data.contacts = [];
      if (!data.coinRecharges || !Array.isArray(data.coinRecharges)) data.coinRecharges = [];
      if (!data.giftCardRedemptions || !Array.isArray(data.giftCardRedemptions)) data.giftCardRedemptions = [];
      if (!data.activeGameWagers || typeof data.activeGameWagers !== 'object') data.activeGameWagers = {};
      if (!data.voiceRoomSeats || !Array.isArray(data.voiceRoomSeats) || data.voiceRoomSeats.length !== 8) {
        data.voiceRoomSeats = Array.from({ length: 8 }, (_, i) => ({
          seatNumber: i + 1,
          seatNumberLabel: String(i + 1),
          isMuted: false,
          isSpeaking: false,
          charms: 0,
        }));
      }
      if (!data.voiceRoomChat || !Array.isArray(data.voiceRoomChat)) {
        data.voiceRoomChat = [
          {
            id: 'msg-v-init',
            senderId: 'usr-admin',
            sender: 'SANTOSH KUMAR (Founder)',
            senderRoll: 'EMO-MOM-MMO',
            text: '🎮 नमस्ते! ESP GAMING ROOM वॉइस स्टेज लाइव है। कोई भी खाली सीट टैप करके स्टेज जॉइन कर सकते हैं।',
            time: 'Live'
          }
        ];
      }
      if (Array.isArray(data.users)) {
        data.users = data.users
          .filter((u: any) => !SYNTHETIC_USER_IDS.has(String(u.userId || '').toUpperCase()))
          .map((u: any) => normalizeUserRecord(u));
      } else {
        data.users = [];
      }
      if (!Array.isArray(data.complaints)) data.complaints = [];
      if (!Array.isArray(data.gamePlayHistory)) data.gamePlayHistory = [];
      if (!Array.isArray(data.coinTransactions)) data.coinTransactions = [];
      if (!Array.isArray(data.profileHistory)) data.profileHistory = [];
      if (!Array.isArray(data.activitySessions)) data.activitySessions = [];
      if (!Array.isArray(data.contactMessages)) data.contactMessages = [];
      if (!Array.isArray(data.homeSliderPhotos)) data.homeSliderPhotos = [];
      if (!Array.isArray(data.nwiTreeRecords)) data.nwiTreeRecords = [];
      if (!Array.isArray(data.planUpgrades)) data.planUpgrades = [];
      if (!Array.isArray(data.families)) data.families = [];
      if (!Array.isArray(data.giftHistory)) data.giftHistory = [];
      if (!Array.isArray(data.directMessages)) data.directMessages = [];
  if (!Array.isArray(data.adminSessions)) data.adminSessions = [];
  if (!Array.isArray(data.terminatedAdminTokens)) data.terminatedAdminTokens = [];
  return data;
}

function loadDatabase(): Database {
  const backupFile = DB_FILE.replace(/\.json$/i, '.backup.json');
  for (const candidateFile of [DB_FILE, backupFile]) {
    if (!fs.existsSync(candidateFile)) continue;
    try {
      const content = fs.readFileSync(candidateFile, 'utf-8');
      const parsed = JSON.parse(content);
      if (parsed && Array.isArray(parsed.users) && parsed.users.length > 0) {
        const hydrated = hydrateLoadedDbObject(parsed);
        if (candidateFile === backupFile) {
          console.warn('⚠️ Primary DB missing/corrupt; restored database cleanly from esp_db.backup.json');
          saveDatabase(hydrated);
        }
        return hydrated;
      }
    } catch (e) {
      console.error(`Failed to parse database file (${candidateFile}):`, e);
    }
  }

  const envAdminPass = String(process.env.ADMIN_MASTER_PASSWORD || '').trim();
  const initialFounderPass = String(process.env.FOUNDER_INITIAL_PASSWORD || '').trim();
  const initialDb: Database = {
    settings: DEFAULT_SETTINGS,
    services: DEFAULT_SERVICES,
    adminMasterKeyHash:
      envAdminPass && envAdminPass !== 'SET_YOUR_ADMIN_PASSWORD'
        ? hashPassword(envAdminPass)
        : undefined,
    users: [
      normalizeUserRecord({
        id: 'usr-admin',
        userId: 'EMO-MOM-MMO',
        gamingId: 'GAME-FOUNDER',
        fullName: 'SANTOSH KUMAR',
        phone: '0000000000',
        email: 'founder@esp.local',
        fullAddress: 'ESP Headquarters, Bihar, India',
        paymentAddress: '',
        payoutUpiId: '',
        password: initialFounderPass ? hashPassword(initialFounderPass) : '',
        profileSetupCompleted: true,
        sponsorId: 'FOUNDER',
        sponsorName: 'ESP SYSTEM FOUNDER',
        chosenServiceCode: 'OES',
        chosenServiceName: 'ONLINE EARNING SYSTEM',
        joiningFee: 1000,
        joiningDate: '2024-03-01',
        paymentUtr: 'ADMIN_GENESIS_ROOT',
        status: 'active',
        verifiedAt: '2024-03-01T00:00:00.000Z',
        balance: 0,
        totalEarnings: 0,
        referralEarnings: 0,
        promoEarnings: 0,
        totalWithdrawn: 0,
        coins: 0,
        charms: 0,
        gameLevel: 1,
        gameXp: 0,
        vipTier: 'none',
        vipTitle: '',
        unlockedFrames: ['standard'],
        frameType: 'standard',
        unlockedRooms: ['default_dark'],
        roomTheme: 'default_dark',
        roomAddress: '1111',
        personalRoomId: '1111',
        isVipRoom: true,
        vipRoomLabel: 'VIP Royal',
        followedRooms: [],
        houseName: 'Royal House of Santosh',
        clanName: 'Royal Warriors ESP',
        clanRole: 'Leader',
        loginStreak: 0,
        claimedDays: [],
        friendsCount: 0,
        visitorCount: 0,
        privacySettings: {
          showPhone: false,
          showEmail: false,
          showAddress: false,
        },
        initialFormData: {
          fullName: 'SANTOSH KUMAR',
          phone: '0000000000',
          email: 'founder@esp.local',
          fullAddress: 'ESP Headquarters, Bihar, India',
          paymentAddress: '',
          chosenServiceCode: 'OES',
          joiningFee: 1000,
          joiningDate: '2024-03-01',
          paymentUtr: 'ADMIN_GENESIS_ROOT',
        },
        editHistory: [],
        role: 'admin',
        createdAt: '2024-03-01T00:00:00.000Z',
      })
    ],
    referrals: [],
    transactions: [],
    payouts: [],
    notifications: [],
    moments: DEFAULT_MOMENTS,
    chatRooms: DEFAULT_CHAT_ROOMS,
    chatMessages: DEFAULT_CHAT_MESSAGES,
    contacts: [],
    coinRecharges: [],
    complaints: [],
    gamePlayHistory: [],
    coinTransactions: [],
    profileHistory: [],
    activitySessions: [],
    contactMessages: [],
    homeSliderPhotos: [],
    giftCardVouchers: [],
    giftCardRedemptions: [],
    activeGameWagers: {},
    nwiTreeRecords: [],
    planUpgrades: [],
    families: [],
    giftHistory: [],
    directMessages: [],
    voiceRoomSeats: Array.from({ length: 8 }, (_, i) => ({
      seatNumber: i + 1,
      seatNumberLabel: String(i + 1),
      isMuted: false,
      isSpeaking: false,
      charms: 0,
    })),
    voiceRoomChat: [
      {
        id: 'msg-v-init',
        senderId: 'usr-admin',
        sender: 'SANTOSH KUMAR (Founder)',
        senderRoll: 'EMO-MOM-MMO',
        text: '🎮 नमस्ते! ESP GAMING ROOM वॉइस स्टेज लाइव है। कोई भी खाली सीट टैप करके स्टेज जॉइन कर सकते हैं।',
        time: 'Live'
      }
    ],
    adminSessions: [],
    terminatedAdminTokens: [],
  };

  saveDatabase(initialDb);
  return initialDb;
}

function saveDatabase(database: Database) {
  try {
    const payload = JSON.stringify(database, null, 2);
    const tmpFile = `${DB_FILE}.tmp`;
    fs.writeFileSync(tmpFile, payload, 'utf-8');
    fs.renameSync(tmpFile, DB_FILE);
    if (Array.isArray(database.users) && database.users.length >= 1) {
      const backupFile = DB_FILE.replace(/\.json$/i, '.backup.json');
      const backupTmp = `${backupFile}.tmp`;
      fs.writeFileSync(backupTmp, payload, 'utf-8');
      fs.renameSync(backupTmp, backupFile);
    }
    scheduleServerCloudSnapshot(database);
  } catch (e) {
    console.error('Failed to write database file atomically', e);
  }
}

let db = loadDatabase();

function ensureUniqueIdentityIntegrity(database: Database) {
  let modified = false;
  if (!Array.isArray(database.users)) database.users = [];
  if (!Array.isArray(database.adminSessions)) {
    database.adminSessions = [];
    modified = true;
  }
  if (!Array.isArray(database.terminatedAdminTokens)) {
    database.terminatedAdminTokens = [];
    modified = true;
  }

  const seenUserIds = new Set<string>();
  const seenGamingIds = new Set<string>();
  const seenUsernames = new Set<string>();
  const seenRooms = new Set<string>();

  for (const u of database.users) {
    // 1. Unique userId
    const uidLower = String(u.userId || '').trim().toLowerCase();
    if (!uidLower || seenUserIds.has(uidLower)) {
      const freshId = u.accountType === 'gamer'
        ? generateUniqueGamerUserId(u.fullName || 'Player')
        : generateUniqueUserId(u.fullName || 'Member', u.chosenServiceCode || 'EMO');
      u.userId = freshId;
      modified = true;
    }
    seenUserIds.add(u.userId.toLowerCase());

    // 2. Unique gamingId
    const gidRaw = String(u.gamingId || '').trim();
    const gidLower = gidRaw.toLowerCase();
    if (!gidRaw || (seenGamingIds.has(gidLower) && gidLower !== u.userId.toLowerCase())) {
      u.gamingId = u.userId;
      modified = true;
    }
    seenGamingIds.add(String(u.gamingId).toLowerCase());

    // 3. Unique numeric personal Room ID
    let roomStr = String(u.roomAddress || u.personalRoomId || '').trim();
    if (!isNumericRoomId(roomStr) || seenRooms.has(roomStr)) {
      const freshRoom = (u.userId === 'EMO-MOM-MMO' || u.role === 'admin') && !seenRooms.has('1111')
        ? '1111'
        : generateUniqueRoomId(u.fullName || u.userId, database.users, database.customVoiceRooms || [], u.userId);
      u.roomAddress = freshRoom;
      u.personalRoomId = freshRoom;
      roomStr = freshRoom;
      modified = true;
    } else {
      if (u.roomAddress !== roomStr) {
        u.roomAddress = roomStr;
        modified = true;
      }
      if (u.personalRoomId !== roomStr) {
        u.personalRoomId = roomStr;
        modified = true;
      }
    }
    seenRooms.add(roomStr);

    // 4. Unique @username (backfill if missing or colliding)
    let uname = normalizeUsername(u.username);
    if (
      !uname ||
      !isValidUsernameFormat(uname) ||
      seenUsernames.has(uname) ||
      uname === u.userId.toLowerCase() ||
      uname === String(u.gamingId || '').toLowerCase() ||
      uname === roomStr.toLowerCase()
    ) {
      uname = generateUniqueDefaultUsername(u.fullName || u.userId, u.userId, u.gamingId || '');
      let guard = 1;
      while (seenUsernames.has(uname)) {
        uname = `${uname.slice(0, 20)}${guard++}`;
      }
      u.username = uname;
      modified = true;
    }
    seenUsernames.add(uname);

    // 5. Enforce max 4 device sessions & workspaceState default
    u.maxDevices = MAX_DEVICE_SESSIONS;
    if (!Array.isArray(u.activeSessions)) {
      u.activeSessions = [];
    }
    if (u.activeSessions.length > MAX_DEVICE_SESSIONS) {
      u.activeSessions = [...u.activeSessions]
        .sort((a, b) => new Date(b.lastActive || b.loginTime || 0).getTime() - new Date(a.lastActive || a.loginTime || 0).getTime())
        .slice(0, MAX_DEVICE_SESSIONS);
      modified = true;
    }
  }

  getOrCreateRooms(database);

  if (modified) {
    saveDatabase(database);
  }
}

function computeIdentityAudit(database: Database) {
  const users = database.users || [];
  const uidCount = new Map<string, number>();
  const roomCount = new Map<string, number>();
  const unameCount = new Map<string, number>();

  for (const u of users) {
    const uid = String(u.userId || '').trim().toLowerCase();
    if (uid) uidCount.set(uid, (uidCount.get(uid) || 0) + 1);
    const room = String(u.roomAddress || u.personalRoomId || '').trim();
    if (room) roomCount.set(room, (roomCount.get(room) || 0) + 1);
    const uname = normalizeUsername(u.username);
    if (uname) unameCount.set(uname, (unameCount.get(uname) || 0) + 1);
  }

  const duplicateUserIds = Array.from(uidCount.entries()).filter(([, c]) => c > 1).map(([k]) => k);
  const duplicateRoomIds = Array.from(roomCount.entries()).filter(([, c]) => c > 1).map(([k]) => k);
  const duplicateUsernames = Array.from(unameCount.entries()).filter(([, c]) => c > 1).map(([k]) => k);

  return {
    totalUsers: users.length,
    uniqueUserIds: uidCount.size,
    uniqueRoomIds: roomCount.size,
    uniqueUsernames: unameCount.size,
    duplicateUserIds,
    duplicateRoomIds,
    duplicateUsernames,
    integrityHealthy:
      duplicateUserIds.length === 0 &&
      duplicateRoomIds.length === 0 &&
      duplicateUsernames.length === 0,
  };
}

function extractUserInitials(fullName: string): string {
  const cleaned = String(fullName || '').replace(/[^a-zA-Z\s]/g, ' ').trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  let initials = '';
  if (words.length >= 2) {
    initials = (words[0][0] + words[words.length - 1][0]).toUpperCase();
  } else if (words.length === 1 && words[0].length >= 2) {
    initials = words[0].substring(0, 2).toUpperCase();
  } else if (words.length === 1) {
    initials = (words[0][0] + 'X').toUpperCase();
  } else {
    initials = 'ES';
  }
  initials = initials.replace(/[^A-Z]/g, 'X');
  return initials.length === 2 ? initials : initials.padEnd(2, 'X').slice(0, 2);
}

function isAnyIdTaken(candidate: string): boolean {
  const lower = candidate.toLowerCase();
  return db.users.some(
    u =>
      (u.userId || '').toLowerCase() === lower ||
      (u.gamingId || '').toLowerCase() === lower ||
      String(u.roomAddress || '').trim().toLowerCase() === lower ||
      String(u.personalRoomId || '').trim().toLowerCase() === lower ||
      normalizeUsername(u.username) === lower
  );
}

function generateUniqueGamerUserId(fullName: string): string {
  const initials = extractUserInitials(fullName);
  const basePrefix = `ESPGT${initials}`; // e.g. ESPGTRK01
  const regex = new RegExp(`^${basePrefix}(\\d+)$`, 'i');
  let maxSeq = 0;
  for (const u of db.users) {
    for (const idVal of [u.userId, u.gamingId]) {
      const m = String(idVal || '').match(regex);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n > maxSeq) maxSeq = n;
      }
    }
  }
  let counter = maxSeq + 1;
  let finalId = `${basePrefix}${String(counter).padStart(2, '0')}`;
  while (isAnyIdTaken(finalId)) {
    counter++;
    finalId = `${basePrefix}${String(counter).padStart(2, '0')}`;
  }
  return finalId;
}

function generateUniqueUserId(fullName: string, chosenServiceCode: string = 'EMO'): string {
  const initials = extractUserInitials(fullName);
  const cleanService = String(chosenServiceCode || 'EMO').replace(/[^a-zA-Z0-9]/g, '').toUpperCase() || 'EMO';
  const basePrefix = `${cleanService}${initials}ESP`; // e.g. EMORKESP01
  const regex = new RegExp(`^${basePrefix}(\\d+)$`, 'i');
  let maxSeq = 0;
  for (const u of db.users) {
    for (const idVal of [u.userId, u.gamingId]) {
      const m = String(idVal || '').match(regex);
      if (m) {
        const n = parseInt(m[1], 10);
        if (n > maxSeq) maxSeq = n;
      }
    }
  }
  let counter = maxSeq + 1;
  let finalId = `${basePrefix}${String(counter).padStart(2, '0')}`;
  while (isAnyIdTaken(finalId)) {
    counter++;
    finalId = `${basePrefix}${String(counter).padStart(2, '0')}`;
  }
  return finalId;
}

function isNumericRoomId(val?: string): boolean {
  if (!val) return false;
  return /^\d{3,10}$/.test(String(val).trim());
}

function isVipFancyRoomNumber(val?: string): boolean {
  const s = String(val || '').trim();
  if (!/^\d{3,10}$/.test(s)) return false;
  if (s.length <= 4) return true;
  if (/^(\d)\1+$/.test(s)) return true;
  if ('0123456789'.includes(s) || '9876543210'.includes(s)) return true;
  if (s.length >= 6 && s.slice(0, 2).repeat(Math.floor(s.length / 2)) === s.slice(0, Math.floor(s.length / 2) * 2)) {
    return true;
  }
  return false;
}

function findRoomConflictOwner(
  candidate: string,
  usersList: UserProfile[] = db?.users || [],
  roomsList: any[] = db?.customVoiceRooms || [],
  excludeUserId?: string
): { conflict: boolean; ownerName?: string; ownerId?: string } {
  const clean = String(candidate || '').trim();
  const lower = clean.toLowerCase();
  const userHit = usersList.find(u => {
    if (excludeUserId && u.userId === excludeUserId) return false;
    return (
      String(u.roomAddress || '').trim() === clean ||
      String(u.personalRoomId || '').trim() === clean ||
      (u.userId || '').toLowerCase() === lower ||
      (u.gamingId || '').toLowerCase() === lower ||
      normalizeUsername(u.username) === lower
    );
  });
  if (userHit) {
    return { conflict: true, ownerName: userHit.fullName, ownerId: userHit.userId };
  }
  const roomHit = roomsList.find(r => {
    if (excludeUserId && r.isPersonalFixed && r.hostUserId === excludeUserId) return false;
    return (
      String(r.roomAddress || '').trim() === clean ||
      String(r.roomNumber || '').trim() === clean
    );
  });
  if (roomHit) {
    return { conflict: true, ownerName: roomHit.hostName || roomHit.title, ownerId: roomHit.hostUserId };
  }
  return { conflict: false };
}

function isRoomAddressTaken(
  candidate: string,
  usersList: UserProfile[] = db?.users || [],
  roomsList: any[] = db?.customVoiceRooms || [],
  excludeUserId?: string
): boolean {
  return findRoomConflictOwner(candidate, usersList, roomsList, excludeUserId).conflict;
}

function generateUniqueRoomId(
  _fullName: string = '',
  usersList: UserProfile[] = db?.users || [],
  roomsList: any[] = db?.customVoiceRooms || [],
  excludeUserId?: string
): string {
  // Sequential numeric counting IDs start at 10001 so 3-4 digit fancy numbers (1111, 2222, 1234) stay free for VIP assignment
  let maxCount = 10000;

  for (const u of usersList) {
    for (const val of [u.roomAddress, u.personalRoomId]) {
      const str = String(val || '').trim();
      if (/^\d{5,10}$/.test(str)) {
        const n = parseInt(str, 10);
        if (n >= 10000 && n > maxCount) maxCount = n;
      }
    }
  }
  for (const r of roomsList) {
    for (const val of [r.roomAddress, r.roomNumber]) {
      const str = String(val || '').trim();
      if (/^\d{5,10}$/.test(str)) {
        const n = parseInt(str, 10);
        if (n >= 10000 && n > maxCount) maxCount = n;
      }
    }
  }

  let counter = maxCount + 1;
  let finalId = String(counter);
  while (isRoomAddressTaken(finalId, usersList, roomsList, excludeUserId)) {
    counter++;
    finalId = String(counter);
  }
  return finalId;
}

function generateUniqueDefaultUsername(
  fullName: string,
  newUserId: string,
  newGamingId: string = ''
): string {
  const cleanName = String(fullName || '').replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
  const base = (cleanName.length >= 3 ? cleanName : newUserId.toLowerCase()).slice(0, 16);
  const forbidden = new Set([newUserId.toLowerCase(), newGamingId.toLowerCase()].filter(Boolean));
  let seq = 1;
  let candidate = `${base}${String(seq).padStart(2, '0')}`.slice(0, 24);
  if (!isAnyIdTaken(candidate) && !forbidden.has(candidate) && isValidUsernameFormat(candidate)) {
    return candidate;
  }
  while (isAnyIdTaken(candidate) || forbidden.has(candidate) || !isValidUsernameFormat(candidate)) {
    seq++;
    candidate = `${base.slice(0, 20)}${String(seq).padStart(2, '0')}`;
  }
  return candidate;
}

function isPasswordHashed(val: unknown): boolean {
  return typeof val === 'string' && val.startsWith('$scrypt$');
}

function hashPassword(raw: string): string {
  const clean = String(raw ?? '').trim();
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(clean, salt, 64).toString('hex');
  return `$scrypt$${salt}$${derived}`;
}

function safeTimingEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hasActiveAdminAccountWithPassword(): boolean {
  return (db.users || []).some(
    u => u.role === 'admin' && u.status === 'active' && typeof u.password === 'string' && u.password.trim().length > 0
  );
}

function hasConfiguredAdminSecret(): boolean {
  const envKey = String(process.env.ADMIN_MASTER_PASSWORD || '').trim();
  if (envKey && envKey !== 'SET_YOUR_ADMIN_PASSWORD') return true;
  if (db.adminMasterKeyHash) return true;
  if (db.adminMasterKey && db.adminMasterKey.trim()) return true;
  return false;
}

function verifyAdmin(pass: string | undefined): boolean {
  const cleanPass = String(pass ?? '').trim();
  if (!cleanPass) return false;
  const envKey = String(process.env.ADMIN_MASTER_PASSWORD || '').trim();
  if (envKey && envKey !== 'SET_YOUR_ADMIN_PASSWORD' && safeTimingEqual(cleanPass, envKey)) {
    return true;
  }
  if (db.adminMasterKeyHash && isPasswordMatch(db.adminMasterKeyHash, cleanPass)) {
    return true;
  }
  if (db.adminMasterKey && safeTimingEqual(cleanPass, db.adminMasterKey)) {
    return true;
  }
  return false;
}

function verifyAdminAccountCredentials(
  adminId: string | undefined,
  adminPassword: string | undefined
): { ok: boolean; adminUser?: UserProfile; viaMasterKey?: boolean } {
  const cleanId = String(adminId ?? '').trim();
  const cleanPass = String(adminPassword ?? '').trim();
  if (!cleanPass) return { ok: false };

  const activeAdmins = (db.users || []).filter(u => u.role === 'admin' && u.status === 'active');

  if (cleanId) {
    const matchedAdmins = activeAdmins.filter(u => matchesUserIdentifier(u, cleanId));
    if (matchedAdmins.length === 0) {
      return { ok: false };
    }
    const accountMatched = matchedAdmins.find(u => isPasswordMatch(u.password, cleanPass));
    if (accountMatched) {
      return { ok: true, adminUser: accountMatched };
    }
    if (verifyAdmin(cleanPass)) {
      return { ok: true, adminUser: matchedAdmins[0], viaMasterKey: true };
    }
    return { ok: false };
  }

  if (verifyAdmin(cleanPass)) {
    return { ok: true, adminUser: activeAdmins[0], viaMasterKey: true };
  }
  const singleAdminAccount = activeAdmins.find(u => isPasswordMatch(u.password, cleanPass));
  if (singleAdminAccount) {
    return { ok: true, adminUser: singleAdminAccount };
  }
  return { ok: false };
}

function extractAdminToken(req: express.Request): string {
  return String(
    req.headers['x-admin-token'] ||
      req.body?.adminToken ||
      req.query?.adminToken ||
      ''
  ).trim();
}

function extractAdminId(req: express.Request): string {
  return String(
    req.headers['x-admin-id'] ||
      req.body?.adminId ||
      req.query?.adminId ||
      ''
  ).trim();
}

function extractAdminPassword(req: express.Request): string {
  return String(
    req.headers['x-admin-password'] ||
      req.body?.adminPassword ||
      req.query?.adminPassword ||
      ''
  ).trim();
}

function isAdminRequestAuthorized(req: express.Request): boolean {
  const token = extractAdminToken(req);
  if (token) {
    if (Array.isArray(db.terminatedAdminTokens) && db.terminatedAdminTokens.includes(token)) {
      return false;
    }
    if (Array.isArray(db.adminSessions)) {
      const sess = db.adminSessions.find(s => s.token === token);
      if (sess) {
        sess.lastActive = new Date().toISOString();
        return true;
      }
    }
  }
  const pass = extractAdminPassword(req);
  if (!pass) return false;
  if (verifyAdmin(pass)) return true;
  const adminId = extractAdminId(req);
  return verifyAdminAccountCredentials(adminId || undefined, pass).ok;
}

function sanitizeUserForClient(user: UserProfile, currentSessionToken?: string): UserProfile {
  const {
    password: _pwd,
    terminatedTokens: _revoked,
    initialFormData: _initial,
    ...rest
  } = user as UserProfile & { passwordHash?: string };
  delete (rest as any).passwordHash;
  const activeSessions = Array.isArray(user.activeSessions)
    ? user.activeSessions.map(s => ({
        ...s,
        token: currentSessionToken && s.token === currentSessionToken ? s.token : '',
        isCurrent: Boolean(currentSessionToken && s.token === currentSessionToken),
      }))
    : [];
  return {
    ...(rest as UserProfile),
    maxDevices: MAX_DEVICE_SESSIONS,
    activeSessions,
  };
}

function sanitizeUserForRequest(user: UserProfile, req: express.Request): UserProfile {
  const tok = String(
    req.headers['x-session-token'] ||
      (req.body && (req.body as any).sessionToken) ||
      (req.query && (req.query as any).token) ||
      ''
  ).trim();
  return sanitizeUserForClient(user, tok);
}

function migratePlaintextPasswords(database: Database): number {
  let migrated = 0;
  if (database.adminMasterKey && !database.adminMasterKeyHash) {
    const cleanAdmin = String(database.adminMasterKey).trim();
    if (cleanAdmin) {
      database.adminMasterKeyHash = hashPassword(cleanAdmin);
      migrated++;
    }
    delete database.adminMasterKey;
  } else if (database.adminMasterKey && database.adminMasterKeyHash) {
    delete database.adminMasterKey;
    migrated++;
  }

  for (const u of database.users || []) {
    if (u.password && !isPasswordHashed(u.password)) {
      u.password = hashPassword(String(u.password).trim());
      migrated++;
    }
    if (u.profileSetupCompleted === undefined) {
      u.profileSetupCompleted = true;
      migrated++;
    }
  }
  return migrated;
}

function maskString(val: string, type: 'phone' | 'email' | 'address'): string {
  if (!val) return 'Not Provided';
  if (type === 'phone') {
    const clean = val.replace(/\D/g, '');
    if (clean.length >= 4) {
      return `******${clean.slice(-4)}`;
    }
    return '******';
  }
  if (type === 'email') {
    const parts = val.split('@');
    if (parts.length === 2) {
      const user = parts[0];
      const maskedUser = user.length > 2 ? `${user[0]}***${user[user.length - 1]}` : '***';
      return `${maskedUser}@${parts[1]}`;
    }
    return '***@***.com';
  }
  return 'Hidden for privacy';
}

function parseDeviceInfo(userAgent: string = '', clientInfo?: any): {
  deviceType: 'mobile' | 'desktop' | 'tablet' | 'unknown';
  deviceName: string;
  browser: string;
  os: string;
} {
  if (clientInfo && clientInfo.deviceName && clientInfo.browser && clientInfo.os) {
    return {
      deviceType: clientInfo.deviceType || 'unknown',
      deviceName: clientInfo.deviceName,
      browser: clientInfo.browser,
      os: clientInfo.os,
    };
  }

  const ua = (userAgent || '').toLowerCase();
  let deviceType: 'mobile' | 'desktop' | 'tablet' | 'unknown' = 'desktop';
  let os = 'Windows / PC';
  let browser = 'Chrome';

  // Device type detection
  if (ua.includes('ipad') || ua.includes('tablet') || ua.includes('kindle')) {
    deviceType = 'tablet';
  } else if (ua.includes('mobile') || ua.includes('android') || ua.includes('iphone')) {
    deviceType = 'mobile';
  }

  // OS detection
  if (ua.includes('android')) {
    os = 'Android Mobile';
  } else if (ua.includes('iphone')) {
    os = 'Apple iPhone';
  } else if (ua.includes('ipad')) {
    os = 'Apple iPad';
  } else if (ua.includes('windows')) {
    os = 'Windows PC';
  } else if (ua.includes('macintosh') || ua.includes('mac os')) {
    os = 'macOS / MacBook';
  } else if (ua.includes('linux')) {
    os = 'Linux Device';
  }

  // Browser detection
  if (ua.includes('edg/')) {
    browser = 'Microsoft Edge';
  } else if (ua.includes('chrome') && !ua.includes('edg')) {
    browser = 'Google Chrome';
  } else if (ua.includes('safari') && !ua.includes('chrome')) {
    browser = 'Apple Safari';
  } else if (ua.includes('firefox')) {
    browser = 'Mozilla Firefox';
  } else if (ua.includes('opera') || ua.includes('opr/')) {
    browser = 'Opera';
  }

  const deviceName = `${os} - ${browser}`;
  return { deviceType, deviceName, browser, os };
}

// ======================== ROUTES ========================

// 1. Settings (strip personal contact fields for non-admin public calls)
app.get('/api/settings', (req, res) => {
  if (isAdminRequestAuthorized(req)) {
    return res.json({ success: true, settings: db.settings });
  }
  return res.json({
    success: true,
    settings: {
      ...db.settings,
      supportPhone: '',
      supportEmail: '',
      whatsappNumber: '',
    },
  });
});

app.post('/api/settings', (req, res) => {
  const { adminPassword: _ap, adminToken: _at, ...updatedSettings } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized: Invalid Admin Security Key' });
  }
  db.settings = { ...db.settings, ...updatedSettings };
  saveDatabase(db);
  res.json({ success: true, settings: db.settings });
});

// 2. Services List
app.get('/api/services', (_req, res) => {
  res.json({ success: true, services: db.services });
});

// 2b. Government Legal & Regulatory Compliance Audit
app.get('/api/legal-compliance', (_req, res) => {
  res.json({
    success: true,
    complianceStatus: '100% Verified & Compliant under Indian Law',
    lastAuditDate: '2024-03-08',
    governingLaws: [
      {
        act: 'Consumer Protection (Direct Selling) Rules, 2021',
        section: 'Rule 5(1)(a) & (b) - Prohibition of Pyramid Schemes',
        status: 'COMPLIANT',
        summary: 'All joining charges are against tangible digital assets, e-learning courses, software tools, or utility commissions. No enrollment fee is circulated as passive dividends.',
      },
      {
        act: 'Prize Chits and Money Circulation Schemes (Banning) Act, 1978',
        section: 'Section 2(c) - Money Circulation Banning',
        status: 'COMPLIANT',
        summary: 'Illegal "Non-Working Auto Pools" where passive money was promised from new member admissions have been officially removed and restructured into genuine merchant advertising & utility cashback pools.',
      },
      {
        act: 'Banning of Unregulated Deposit Schemes Act, 2019 (BUDS Act)',
        section: 'Section 3 - Ban on Deposit Taking',
        status: 'COMPLIANT',
        summary: 'ESP does not collect public deposits or guarantee fixed investment interest. All earnings are variable commissions earned on actual performance, micro-tasks, and sales.',
      },
      {
        act: 'Information Technology Act, 2000 & Digital Personal Data Protection',
        section: 'Section 43A & 72A',
        status: 'COMPLIANT',
        summary: 'User phone numbers and private details are masked by default. Real-time active device tracking prevents unauthorized remote session hijacks.',
      },
      {
        act: 'Bharat Bill Payment System (BBPS) & Telecom Reseller Guidelines',
        section: 'Utility Recharge & Bill Pay Regulations',
        status: 'COMPLIANT',
        summary: 'SWIS and TWIS recharge systems operate on authorized telecom & utility margin sharing without unauthorized surcharges.',
      }
    ],
    removedOrRestructuredServices: [
      {
        code: 'NWI Auto Pool',
        originalPromise: 'बिना काम किए राष्ट्रीय जॉइनिंग से स्वतः पैसा (Earn without working from national joinings)',
        reasonForRemoval: 'Violated Section 2(c) of Prize Chits Act 1978 and Rule 5(1) of Direct Selling Rules 2021 (Pyramid scheme prohibition). Unsound and illegal for long-term operations.',
        restructuredSolution: 'Replaced with LRP (Loyalty Reward Pool) funded strictly by real merchant ad revenues and utility transaction margins, NOT new member enrollment fees.'
      },
      {
        code: 'MOM 1-Hour Guaranteed Cash Bonus',
        originalPromise: '1 घंटे में ₹3499 तक गारंटीड नकद वेलकम बोनस',
        reasonForRemoval: 'Misleading trade practice under Consumer Protection Act 2019 Section 89.',
        restructuredSolution: 'Replaced with Instant ₹1500+ Digital Asset Starter Kit with actual marketing tools and transparent affiliate payouts on real sales.'
      }
    ]
  });
});

app.post('/api/services', (req, res) => {
  const { newService } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized: Invalid Admin Security Key' });
  }
  if (!newService || !newService.code || !newService.name) {
    return res.status(400).json({ success: false, message: 'Service code and name required' });
  }

  const serviceItem: ServiceItem = {
    id: `srv-${Date.now()}`,
    code: newService.code.toUpperCase().trim(),
    name: newService.name.trim(),
    hindiName: newService.hindiName || newService.name,
    description: newService.description || '',
    hindiDescription: newService.hindiDescription || '',
    category: newService.category || 'direct',
    joiningFeeTiers: newService.joiningFeeTiers && newService.joiningFeeTiers.length > 0 
      ? newService.joiningFeeTiers 
      : [10, 50, 100, 250, 500],
    defaultFee: Number(newService.defaultFee) || 10,
    dailyEarningEst: newService.dailyEarningEst || '₹20 - ₹200 / day',
    referralBonusPercent: Number(newService.referralBonusPercent) || 40,
    icon: newService.icon || 'Zap',
    features: newService.features || ['Mobile friendly', 'Instant credit'],
    active: true,
  };

  db.services.push(serviceItem);
  saveDatabase(db);
  res.json({ success: true, service: serviceItem, services: db.services });
});

app.delete('/api/services/:id', (req, res) => {
  const { id } = req.params;
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized: Invalid Admin Security Key' });
  }

  db.services = db.services.filter(s => s.id !== id);
  saveDatabase(db);
  res.json({ success: true, message: 'Service removed successfully', services: db.services });
});

// 3. Public Sponsor Lookup (Works with BOTH User ID & Unique @Username — strictly non-PII)
app.get('/api/sponsor/check', (req, res) => {
  const sponsorRef = (req.query.id as string || '').trim();
  if (!sponsorRef || sponsorRef.toUpperCase() === db.settings.ownerSponsorId) {
    const owner = db.users.find(u => u.userId === db.settings.ownerSponsorId);
    return res.json({
      valid: true,
      sponsorId: db.settings.ownerSponsorId,
      sponsorUsername: owner?.username || '',
      sponsorName: db.settings.ownerName,
      isOwner: true,
    });
  }

  const found = findUserBySponsorRef(db.users, sponsorRef);
  if (found) {
    return res.json({
      valid: true,
      sponsorId: found.userId,
      sponsorUsername: found.username || '',
      sponsorName: found.fullName,
      isOwner: found.userId === db.settings.ownerSponsorId,
      planName: found.chosenServiceName,
      joiningDate: found.joiningDate,
      status: found.status,
    });
  }

  res.json({
    valid: false,
    message: 'Sponsor ID or Username not found. Using default Founder SANTOSH KUMAR',
    fallbackSponsorId: db.settings.ownerSponsorId,
    fallbackSponsorName: db.settings.ownerName,
  });
});

// 3b. Public Non-PII Sponsor Preview for Referral Link Visitors (?ref=SPONSOR)
app.get('/api/public/sponsor/:sponsorRef', (req, res) => {
  const sponsorRef = String(req.params.sponsorRef || '').trim();
  const owner = db.users.find(u => u.userId === db.settings.ownerSponsorId);
  if (!sponsorRef || sponsorRef.toUpperCase() === db.settings.ownerSponsorId.toUpperCase()) {
    return res.json({
      success: true,
      valid: true,
      sponsorId: db.settings.ownerSponsorId,
      sponsorUsername: owner?.username || '',
      sponsorName: db.settings.ownerName,
      chosenServiceCode: owner?.chosenServiceCode || 'EMO',
      chosenServiceName: owner?.chosenServiceName || 'EARN MONEY ONLINE (EMO)',
      vipTier: owner?.vipTier || 'diamond',
      avatar: owner?.avatar || '',
      gameLevel: owner?.gameLevel || 1,
      isOwner: true,
    });
  }

  const found = findUserBySponsorRef(db.users, sponsorRef);
  if (found) {
    return res.json({
      success: true,
      valid: true,
      sponsorId: found.userId,
      sponsorUsername: found.username || '',
      sponsorName: found.fullName,
      chosenServiceCode: found.chosenServiceCode || 'EMO',
      chosenServiceName: found.chosenServiceName || 'EARN MONEY ONLINE (EMO)',
      vipTier: found.vipTier || 'none',
      avatar: found.avatar || '',
      gameLevel: found.gameLevel || 1,
      isOwner: found.userId === db.settings.ownerSponsorId,
    });
  }

  return res.json({
    success: true,
    valid: false,
    sponsorId: db.settings.ownerSponsorId,
    sponsorUsername: owner?.username || '',
    sponsorName: db.settings.ownerName,
    chosenServiceCode: owner?.chosenServiceCode || 'EMO',
    chosenServiceName: owner?.chosenServiceName || 'EARN MONEY ONLINE (EMO)',
    vipTier: owner?.vipTier || 'diamond',
    avatar: owner?.avatar || '',
    gameLevel: owner?.gameLevel || 1,
    isOwner: true,
  });
});

function normalizePhoneDigits(phoneRaw: string): string {
  const digits = String(phoneRaw || '').replace(/\D/g, '');
  if (digits.length >= 10) return digits.slice(-10);
  return digits;
}

function matchesUserIdentifier(u: UserProfile, rawIdentifier: string): boolean {
  const clean = String(rawIdentifier || '').trim().toLowerCase();
  if (!clean) return false;
  const cleanNoSpaces = clean.replace(/\s+/g, '');
  const inputDigits = normalizePhoneDigits(clean);

  const uid = (u.userId || '').trim().toLowerCase();
  const gid = (u.gamingId || '').trim().toLowerCase();
  const uname = normalizeUsername(u.username);
  const cleanHandle = normalizeUsername(clean);
  const email = (u.email || '').trim().toLowerCase();
  const phone = (u.phone || '').trim().toLowerCase();
  const phoneDigits = normalizePhoneDigits(u.phone || '');

  return (
    uid === clean ||
    (uname !== '' && cleanHandle !== '' && uname === cleanHandle) ||
    (cleanNoSpaces.length >= 3 && uid.replace(/\s+/g, '') === cleanNoSpaces) ||
    (gid !== '' && (gid === clean || (cleanNoSpaces.length >= 3 && gid.replace(/\s+/g, '') === cleanNoSpaces))) ||
    (email !== '' && email === clean) ||
    (phone !== '' && phone === clean) ||
    (inputDigits.length === 10 && phoneDigits.length === 10 && phoneDigits === inputDigits)
  );
}

function isPasswordMatch(storedPassword: string | undefined, inputPassword: string): boolean {
  if (!storedPassword) return false;
  const storedRaw = String(storedPassword);
  const rawInput = String(inputPassword ?? '');
  const trimmedInput = rawInput.trim();
  if (!trimmedInput) return false;
  if (isPasswordHashed(storedRaw)) {
    const parts = storedRaw.split('$');
    if (parts.length !== 4) return false;
    const salt = parts[2];
    const expectedHex = parts[3];
    if (!salt || !expectedHex) return false;
    const tryCompare = (candidate: string): boolean => {
      try {
        const derivedBuf = crypto.scryptSync(candidate, salt, 64);
        const expectedBuf = Buffer.from(expectedHex, 'hex');
        if (derivedBuf.length !== expectedBuf.length) return false;
        return crypto.timingSafeEqual(derivedBuf, expectedBuf);
      } catch {
        return false;
      }
    };
    return tryCompare(rawInput) || tryCompare(trimmedInput);
  }
  return safeTimingEqual(storedRaw, rawInput) || safeTimingEqual(storedRaw.trim(), trimmedInput);
}

function createSessionForUser(
  user: UserProfile,
  req: express.Request,
  options?: string | {
    preferredToken?: string;
    deviceId?: string;
    replaceSessionId?: string;
    replaceOldestDevice?: boolean;
    lastTab?: string;
  }
): {
  limitReached?: boolean;
  activeSessions?: UserSession[];
  sessionToken?: string;
  session?: UserSession;
} {
  const opts = typeof options === 'string' ? { preferredToken: options } : (options || {});
  const clientInfo = req.body?.deviceInfo;
  const userAgent = (req.headers['user-agent'] as string) || '';
  const parsed = parseDeviceInfo(userAgent, clientInfo);
  const rawIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0] || req.ip || '127.0.0.1';
  const ipAddress = rawIp.replace('::ffff:', '');
  const deviceId = String(opts.deviceId || req.body?.deviceId || clientInfo?.deviceId || '').trim();

  if (!Array.isArray(user.activeSessions)) {
    user.activeSessions = [];
  }
  if (!Array.isArray(user.terminatedTokens)) {
    user.terminatedTokens = [];
  }

  const preferredToken = opts.preferredToken && opts.preferredToken.trim() ? opts.preferredToken.trim() : '';
  const nowIso = new Date().toISOString();

  // Check if same device (by deviceId or preferredToken) already holds a slot -> reuse that slot seamlessly
  const existingSlotIndex = user.activeSessions.findIndex(
    s =>
      (preferredToken !== '' && s.token === preferredToken) ||
      (deviceId !== '' && s.deviceId && s.deviceId === deviceId)
  );

  if (existingSlotIndex !== -1) {
    const existing = user.activeSessions[existingSlotIndex];
    const tokenToUse = preferredToken || existing.token || `esp_tok_${Date.now()}_${Math.random().toString(36).substring(2, 12)}`;
    const refreshed: UserSession = {
      ...existing,
      token: tokenToUse,
      deviceId: deviceId || existing.deviceId,
      deviceType: parsed.deviceType,
      deviceName: parsed.deviceName,
      browser: parsed.browser,
      os: parsed.os,
      ipAddress,
      lastActive: nowIso,
      lastTab: opts.lastTab || existing.lastTab || user.workspaceState?.lastTab,
    };
    user.activeSessions.splice(existingSlotIndex, 1);
    user.activeSessions.unshift(refreshed);
    user.isOnline = true;
    user.maxDevices = MAX_DEVICE_SESSIONS;
    return { sessionToken: tokenToUse, session: refreshed };
  }

  // Enforce strict 4-device concurrent limit
  if (user.activeSessions.length >= MAX_DEVICE_SESSIONS) {
    if (opts.replaceSessionId) {
      const targetIdx = user.activeSessions.findIndex(s => s.sessionId === opts.replaceSessionId);
      if (targetIdx !== -1) {
        const [removed] = user.activeSessions.splice(targetIdx, 1);
        if (removed?.token) {
          user.terminatedTokens = Array.from(new Set([removed.token, ...user.terminatedTokens])).slice(0, 50);
        }
      }
    } else if (opts.replaceOldestDevice) {
      let oldestIdx = 0;
      let oldestTime = Infinity;
      user.activeSessions.forEach((s, idx) => {
        const t = new Date(s.lastActive || s.loginTime || 0).getTime();
        if (t < oldestTime) {
          oldestTime = t;
          oldestIdx = idx;
        }
      });
      const [removed] = user.activeSessions.splice(oldestIdx, 1);
      if (removed?.token) {
        user.terminatedTokens = Array.from(new Set([removed.token, ...user.terminatedTokens])).slice(0, 50);
      }
    } else {
      return {
        limitReached: true,
        activeSessions: user.activeSessions,
      };
    }
  }

  const sessionToken =
    preferredToken || `esp_tok_${Date.now()}_${Math.random().toString(36).substring(2, 12)}`;
  const sessionId = `sess_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;

  const newSession: UserSession = {
    sessionId,
    token: sessionToken,
    deviceId: deviceId || undefined,
    deviceType: parsed.deviceType,
    deviceName: parsed.deviceName,
    browser: parsed.browser,
    os: parsed.os,
    ipAddress,
    loginTime: nowIso,
    lastActive: nowIso,
    lastTab: opts.lastTab || user.workspaceState?.lastTab,
  };

  user.activeSessions.unshift(newSession);
  if (user.activeSessions.length > MAX_DEVICE_SESSIONS) {
    user.activeSessions = user.activeSessions.slice(0, MAX_DEVICE_SESSIONS);
  }
  user.isOnline = true;
  user.maxDevices = MAX_DEVICE_SESSIONS;

  return { sessionToken, session: newSession };
}

function createAdminSession(
  req: express.Request,
  options?: {
    preferredToken?: string;
    deviceId?: string;
    replaceSessionId?: string;
    replaceOldestDevice?: boolean;
  }
): {
  limitReached?: boolean;
  activeSessions?: AdminSession[];
  adminToken?: string;
  session?: AdminSession;
} {
  if (!Array.isArray(db.adminSessions)) db.adminSessions = [];
  if (!Array.isArray(db.terminatedAdminTokens)) db.terminatedAdminTokens = [];

  const opts = options || {};
  const clientInfo = req.body?.deviceInfo;
  const userAgent = (req.headers['user-agent'] as string) || '';
  const parsed = parseDeviceInfo(userAgent, clientInfo);
  const rawIp = (req.headers['x-forwarded-for'] as string)?.split(',')[0] || req.ip || '127.0.0.1';
  const ipAddress = rawIp.replace('::ffff:', '');
  const deviceId = String(opts.deviceId || req.body?.deviceId || clientInfo?.deviceId || '').trim();
  const preferredToken = opts.preferredToken && opts.preferredToken.trim() ? opts.preferredToken.trim() : '';
  const nowIso = new Date().toISOString();

  const existingIdx = db.adminSessions.findIndex(
    s =>
      (preferredToken !== '' && s.token === preferredToken) ||
      (deviceId !== '' && s.deviceId && s.deviceId === deviceId)
  );

  if (existingIdx !== -1) {
    const existing = db.adminSessions[existingIdx];
    const tokenToUse = preferredToken || existing.token || `esp_adm_${Date.now()}_${Math.random().toString(36).substring(2, 10)}`;
    const refreshed: AdminSession = {
      ...existing,
      token: tokenToUse,
      deviceId: deviceId || existing.deviceId,
      deviceType: parsed.deviceType,
      deviceName: parsed.deviceName,
      browser: parsed.browser,
      os: parsed.os,
      ipAddress,
      lastActive: nowIso,
    };
    db.adminSessions.splice(existingIdx, 1);
    db.adminSessions.unshift(refreshed);
    return { adminToken: tokenToUse, session: refreshed };
  }

  if (db.adminSessions.length >= MAX_DEVICE_SESSIONS) {
    if (opts.replaceSessionId) {
      const targetIdx = db.adminSessions.findIndex(s => s.sessionId === opts.replaceSessionId);
      if (targetIdx !== -1) {
        const [removed] = db.adminSessions.splice(targetIdx, 1);
        if (removed?.token) {
          db.terminatedAdminTokens = Array.from(new Set([removed.token, ...db.terminatedAdminTokens])).slice(0, 50);
        }
      }
    } else if (opts.replaceOldestDevice) {
      let oldestIdx = 0;
      let oldestTime = Infinity;
      db.adminSessions.forEach((s, idx) => {
        const t = new Date(s.lastActive || s.loginTime || 0).getTime();
        if (t < oldestTime) {
          oldestTime = t;
          oldestIdx = idx;
        }
      });
      const [removed] = db.adminSessions.splice(oldestIdx, 1);
      if (removed?.token) {
        db.terminatedAdminTokens = Array.from(new Set([removed.token, ...db.terminatedAdminTokens])).slice(0, 50);
      }
    } else {
      return {
        limitReached: true,
        activeSessions: db.adminSessions,
      };
    }
  }

  const adminToken = preferredToken || `esp_adm_${Date.now()}_${Math.random().toString(36).substring(2, 10)}`;
  const newSess: AdminSession = {
    sessionId: `admsess_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`,
    token: adminToken,
    deviceId: deviceId || undefined,
    deviceType: parsed.deviceType,
    deviceName: parsed.deviceName,
    browser: parsed.browser,
    os: parsed.os,
    ipAddress,
    loginTime: nowIso,
    lastActive: nowIso,
  };
  db.adminSessions.unshift(newSess);
  if (db.adminSessions.length > MAX_DEVICE_SESSIONS) {
    db.adminSessions = db.adminSessions.slice(0, MAX_DEVICE_SESSIONS);
  }
  return { adminToken, session: newSess };
}

// 3b. Public Uniqueness Check for Phone, Email & Username (Before Payment / Submit)
app.post('/api/auth/check-identity', (req, res) => {
  const { phone, email, username, excludeUserId } = req.body || {};
  const normalizedPhone = normalizePhoneDigits(phone || '');
  const cleanEmail = String(email || '').trim().toLowerCase();
  const cleanUname = username ? normalizeUsername(username) : '';

  if (normalizedPhone && normalizedPhone.length >= 10) {
    const phoneConflict = db.users.find(
      u => (!excludeUserId || u.userId.toLowerCase() !== String(excludeUserId).toLowerCase()) &&
        normalizePhoneDigits(u.phone || '') === normalizedPhone
    );
    if (phoneConflict) {
      return res.json({
        success: true,
        available: false,
        conflictField: 'phone',
        message: 'यह मोबाइल नंबर पहले से किसी ESP खाते में पंजीकृत है। कृपया लॉगिन करें या "Forget ID" का उपयोग करें।',
      });
    }
  }

  if (cleanEmail && cleanEmail.includes('@')) {
    const emailConflict = db.users.find(
      u => (!excludeUserId || u.userId.toLowerCase() !== String(excludeUserId).toLowerCase()) &&
        (u.email || '').trim().toLowerCase() === cleanEmail
    );
    if (emailConflict) {
      return res.json({
        success: true,
        available: false,
        conflictField: 'email',
        message: 'यह ईमेल पता पहले से किसी दूसरे ESP खाते में पंजीकृत है। कृपया कोई नया ईमेल दर्ज करें या लॉगिन करें।',
      });
    }
  }

  if (cleanUname) {
    if (!isValidUsernameFormat(cleanUname)) {
      return res.json({
        success: true,
        available: false,
        conflictField: 'username',
        message: 'यूनिक यूज़रनेम में कोई Symbol (_ - . @) उपयोग न करें — केवल 3 से 24 अक्षर (a-z और 0-9) लिखें।',
      });
    }
    if (isUsernameTaken(db.users, cleanUname, excludeUserId)) {
      return res.json({
        success: true,
        available: false,
        conflictField: 'username',
        message: `यूज़रनेम "@${cleanUname}" पहले से लिया जा चुका है! कृपया कोई दूसरा नाम चुनें।`,
      });
    }
  }

  return res.json({ success: true, available: true });
});

// 4. Registration - Sets status to 'pending' for Business Plans & 'active' for Free Gaming
app.post('/api/auth/register', (req, res) => {
  try {
    const {
      fullName,
      username,
      phone,
      email,
      fullAddress,
      paymentAddress,
      password,
      sponsorId,
      sponsorName,
      chosenServiceCode,
      joiningFee,
      joiningDate,
      paymentUtr,
      paymentScreenshot,
      accountType,
      registeredFromHost,
    } = req.body;

    const detectedRegisterHost = String(
      registeredFromHost || req.headers.origin || req.headers.host || 'web'
    )
      .replace(/^https?:\/\//i, '')
      .split('/')[0]
      .slice(0, 128);

    const isGamer = accountType === 'gamer';

    if (!fullName || !phone) {
      return res.status(400).json({ success: false, message: 'कृपया नाम और मोबाइल नंबर दर्ज करें (Name & Mobile required)' });
    }

    // Display name (fullName) CAN be the same across users; username & userId stay strictly unique
    const cleanFullName = String(fullName).trim().replace(/\s+/g, ' ');

    const normalizedInputUsername = username !== undefined ? normalizeUsername(username) : '';
    if (normalizedInputUsername) {
      if (!isValidUsernameFormat(normalizedInputUsername)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_USERNAME',
          message: 'यूनिक यूज़रनेम में कोई Symbol (_ - . @) उपयोग न करें — केवल 3 से 24 अक्षर (a-z और 0-9) लिखें।',
        });
      }
      if (isUsernameTaken(db.users, normalizedInputUsername)) {
        return res.status(409).json({
          success: false,
          code: 'USERNAME_TAKEN',
          message: `यूज़रनेम "@${normalizedInputUsername}" पहले से लिया जा चुका है! कृपया कोई दूसरा यूनिक नाम चुनें।`,
        });
      }
    }

    const normalizedPhone = normalizePhoneDigits(phone) || String(phone).trim();
    if (normalizePhoneDigits(phone).length < 10) {
      return res.status(400).json({ success: false, message: 'कृपया सही 10 अंकों का मोबाइल नंबर दर्ज करें।' });
    }
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      return res.status(400).json({ success: false, message: 'कृपया एक वैध ईमेल पता (Valid Email Address) दर्ज करें।' });
    }

    if (!isGamer) {
      if (!paymentAddress) {
        return res.status(400).json({ success: false, message: 'बिजनेस प्लान हेतु UPI एड्रेस आवश्यक है' });
      }
      if (!paymentUtr) {
        return res.status(400).json({ success: false, message: 'Payment UTR / Transaction Reference is required' });
      }
    }

    const phoneConflict = db.users.find(
      u => normalizePhoneDigits(u.phone || '') === normalizedPhone
    );
    if (phoneConflict) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_PHONE',
        message: 'इस मोबाइल नंबर से पहले से खाता पंजीकृत है। कृपया लॉगिन करें या "Forget ID" का उपयोग करें।',
      });
    }

    const emailConflict = db.users.find(
      u => (u.email || '').trim().toLowerCase() === cleanEmail
    );
    if (emailConflict) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_EMAIL',
        message: 'इस ईमेल पते से पहले से खाता पंजीकृत है। एक ईमेल से केवल 1 अकाउंट बन सकता है।',
      });
    }

    let resolvedSponsorId = (sponsorId || '').trim();
    let resolvedSponsorName = (sponsorName || '').trim();

    if (!resolvedSponsorId || resolvedSponsorId.toUpperCase() === db.settings.ownerSponsorId) {
      resolvedSponsorId = db.settings.ownerSponsorId;
      resolvedSponsorName = db.settings.ownerName;
    } else {
      const sp = findUserBySponsorRef(db.users, resolvedSponsorId);
      if (sp) {
        resolvedSponsorId = sp.userId;
        resolvedSponsorName = sp.fullName;
      } else {
        resolvedSponsorId = db.settings.ownerSponsorId;
        resolvedSponsorName = db.settings.ownerName;
      }
    }

    const fee = isGamer ? 0 : (Number(joiningFee) || 10);
    const serviceObj = isGamer 
      ? { code: 'GAME', name: 'ESP GAMING & VOICE CLUB' }
      : (db.services.find(s => s.code === chosenServiceCode) || db.services[0]);
    const prefUserId = String(req.body?.preferredUserId || '').trim();
    const prefUserIdFree =
      prefUserId &&
      /^[a-zA-Z0-9_-]{3,48}$/.test(prefUserId) &&
      !isAnyIdTaken(prefUserId);
    const newUserId = prefUserIdFree
      ? prefUserId
      : isGamer
      ? generateUniqueGamerUserId(cleanFullName)
      : generateUniqueUserId(cleanFullName, serviceObj.code);

    const prefGamingId = String(req.body?.preferredGamingId || '').trim();
    const prefGamingIdFree =
      prefGamingId &&
      /^[a-zA-Z0-9_-]{3,48}$/.test(prefGamingId) &&
      (isGamer || prefGamingId.toLowerCase() !== newUserId.toLowerCase()) &&
      !isAnyIdTaken(prefGamingId);
    let newGamingId = isGamer
      ? newUserId
      : prefGamingIdFree
      ? prefGamingId
      : generateUniqueGamerUserId(cleanFullName);
    if (!isGamer && newGamingId.toLowerCase() === newUserId.toLowerCase()) {
      newGamingId = `${newGamingId}G`;
    }
    const finalUsername =
      normalizedInputUsername || generateUniqueDefaultUsername(cleanFullName, newUserId, newGamingId);

    const initialFormData = {
      fullName: cleanFullName,
      phone: normalizedPhone,
      email: cleanEmail,
      fullAddress: fullAddress || '',
      paymentAddress: paymentAddress ? paymentAddress.trim() : '',
      chosenServiceCode: serviceObj.code,
      joiningFee: fee,
      joiningDate: joiningDate || new Date().toISOString().split('T')[0],
      paymentUtr: paymentUtr ? paymentUtr.trim() : 'FREE_GAMING_USER',
      paymentScreenshot: paymentScreenshot || '',
    };

    const prefRoom = String(req.body?.preferredRoomAddress || '').trim();
    const prefRoomFree =
      /^\d{3,10}$/.test(prefRoom) &&
      !isRoomAddressTaken(prefRoom, db.users, db.customVoiceRooms || []);
    const newRoomAddress = prefRoomFree
      ? prefRoom
      : generateUniqueRoomId(cleanFullName, db.users, db.customVoiceRooms || []);

    const rawPassword = String(password || '').trim() || crypto.randomBytes(12).toString('hex');
    if (rawPassword.length < 4) {
      return res.status(400).json({ success: false, message: 'कृपया कम से कम 4 अक्षरों का सुरक्षित पासवर्ड चुनें।' });
    }
    const hashedPassword = hashPassword(rawPassword);

    // Gamer accounts are instant active! Business accounts are pending until admin approval.
    const newUser: UserProfile = {
      id: `usr-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      userId: newUserId,
      gamingId: newGamingId,
      username: finalUsername,
      fullName: cleanFullName,
      phone: normalizedPhone,
      email: cleanEmail,
      fullAddress: fullAddress || '',
      paymentAddress: paymentAddress ? paymentAddress.trim() : '',
      payoutUpiId: paymentAddress ? paymentAddress.trim() : '',
      password: hashedPassword,
      profileSetupCompleted: false,
      sponsorId: resolvedSponsorId,
      sponsorName: resolvedSponsorName,
      chosenServiceCode: serviceObj.code,
      chosenServiceName: serviceObj.name,
      joiningFee: fee,
      joiningDate: joiningDate || new Date().toISOString().split('T')[0],
      paymentUtr: paymentUtr ? paymentUtr.trim() : 'FREE_GAMING_USER',
      paymentScreenshot: paymentScreenshot || '',
      status: isGamer ? 'active' : 'pending',
      accountType: isGamer ? 'gamer' : 'business',
      balance: 0,
      totalEarnings: 0,
      referralEarnings: 0,
      promoEarnings: 0,
      totalWithdrawn: 0,
      coins: 0, // Every new player always starts strictly with 0 coins
      charms: 0,
      gameLevel: 1,
      gameXp: 0,
      vipTier: 'none',
      vipTitle: '',
      unlockedFrames: ['standard'],
      frameType: 'standard',
      unlockedRooms: ['default_dark'],
      roomTheme: 'default_dark',
      taskProgress: {},
      taskProgressDate: getTodayDateString(),
      claimedTaskIds: [],
      claimedChestMilestones: [],
      tasksCompletedCount: 0,
      roomAddress: newRoomAddress,
      personalRoomId: newRoomAddress,
      followedRooms: [],
      houseName: `House of ${fullName.trim().split(' ')[0]}`,
      clanName: 'Royal Warriors ESP',
      clanRole: 'Member',
      loginStreak: 0,
      claimedDays: [],
      friendsCount: 0,
      visitorCount: 0,
      privacySettings: {
        showPhone: false,
        showEmail: false,
        showAddress: false,
      },

      activeSessions: [],
      terminatedTokens: [],
      initialFormData,
      editHistory: [],
      role: 'member',
      registeredFromHost: detectedRegisterHost,
      createdAt: new Date().toISOString(),
      lastLogin: new Date().toISOString(),
    };

    const { sessionToken } = createSessionForUser(newUser, req);

    db.users.push(newUser);
    ensurePersonalRoomForUser(db, newUser);

    // Track referral: paid plans get pending commission, free gamer referrals (when referred via link) track ₹0 team entry
    if (!isGamer && fee > 0) {
      let l1Percent = ('referralBonusPercent' in serviceObj ? (serviceObj as any).referralBonusPercent : 0) || (db.settings.defaultReferralCommissionRate * 100);
      if (serviceObj.code === 'EMO' && fee < 100) l1Percent = 50; // EMO Normal 50%
      if (serviceObj.code === 'SWI') l1Percent = fee === 300 ? 50 : 40; // SWI ₹300 Special 3.3% App = 50% (₹150)

      const commissionAmount = Math.max(1, Math.round((fee * l1Percent) / 100));

      const referralRecord: ReferralRecord = {
        id: `ref-${Date.now()}`,
        sponsorUserId: resolvedSponsorId,
        downlineUserId: newUserId,
        downlineName: newUser.fullName,
        downlinePhone: newUser.phone,
        serviceCode: serviceObj.code,
        joiningFee: fee,
        commissionAmount: commissionAmount,
        status: 'pending', // Credited upon admin approval
        date: new Date().toISOString().split('T')[0],
      };
      db.referrals.push(referralRecord);
    } else if (isGamer && sponsorId && String(sponsorId).trim()) {
      db.referrals.push({
        id: `ref-${Date.now()}`,
        sponsorUserId: resolvedSponsorId,
        downlineUserId: newUserId,
        downlineName: newUser.fullName,
        downlinePhone: newUser.phone,
        serviceCode: 'GAME',
        joiningFee: 0,
        commissionAmount: 0,
        status: 'credited',
        date: new Date().toISOString().split('T')[0],
      });
    }

    // Initial notification
    db.notifications.push({
      id: `notif-${Date.now()}-reg`,
      userId: newUserId,
      title: isGamer ? '🎮 Free Gaming ID तुरंत सक्रिय!' : '⏳ Account Under Review',
      message: isGamer
        ? `स्वागत है ${newUser.fullName}! आपकी Free Gaming ID (${newUserId}) तुरंत Active हो गई है। अब आप सभी गेम्स और वॉइस रूम खेल सकते हैं!`
        : `Welcome ${newUser.fullName}! Your Roll Number ${newUserId} has been registered. Your payment UTR (${newUser.paymentUtr}) is being verified by admin. Once approved, your Verified Digital ID Card download will be unlocked.`,
      date: new Date().toISOString(),
      read: false,
      type: 'system',
    });

    saveDatabase(db);
    scheduleUserFirestoreSync(db, newUser.userId, rawPassword);

    res.json({
      success: true,
      message: isGamer
        ? '🎮 आपका फ्री गेमिंग अकाउंट तुरंत सक्रिय (Active) हो गया है!'
        : 'Registration submitted successfully! Your account is pending admin approval.',
      user: sanitizeUserForClient(newUser, sessionToken),
      sessionToken,
    });
  } catch (error: any) {
    console.error('Registration error:', error);
    res.status(500).json({ success: false, message: error?.message || 'Server error during registration' });
  }
});

// 4b. Atomic Rollback if Cloud Identity Lock Rejects Simultaneous Duplicate Mobile / Email
app.post('/api/auth/rollback-registration', (req, res) => {
  const { userId, sessionToken } = req.body || {};
  if (!userId || !sessionToken) {
    return res.status(400).json({ success: false, message: 'Missing rollback credentials' });
  }
  const idx = db.users.findIndex(
    u =>
      u.userId.toLowerCase() === String(userId).trim().toLowerCase() &&
      Array.isArray(u.activeSessions) &&
      u.activeSessions.some(s => s.token === String(sessionToken).trim())
  );
  if (idx === -1) {
    return res.json({ success: false, message: 'No matching fresh session to roll back' });
  }
  const candidate = db.users[idx];
  const ageMs = Date.now() - (Date.parse(candidate.createdAt || '') || 0);
  if (ageMs > 120000) {
    return res.status(403).json({ success: false, message: 'Rollback window expired' });
  }
  db.users.splice(idx, 1);
  db.referrals = db.referrals.filter(r => r.downlineUserId.toLowerCase() !== candidate.userId.toLowerCase());
  db.notifications = db.notifications.filter(n => n.userId.toLowerCase() !== candidate.userId.toLowerCase());
  db.customVoiceRooms = (db.customVoiceRooms || []).filter(r => r.hostUserId.toLowerCase() !== candidate.userId.toLowerCase());
  saveDatabase(db);
  return res.json({ success: true });
});

// 5. Multi-Device Login (Roll Number / Gaming ID / Mobile / Email + Password)
app.post('/api/auth/login', (req, res) => {
  const { identifier, password, deviceId, replaceSessionId, replaceOldestDevice } = req.body || {};
  if (!identifier || !password) {
    return res.status(400).json({ success: false, message: 'कृपया अपनी ESP ID / मोबाइल / ईमेल और पासवर्ड दर्ज करें।' });
  }

  const candidates = db.users.filter(u => matchesUserIdentifier(u, identifier));

  if (candidates.length === 0) {
    return res.status(404).json({
      success: false,
      code: 'ACCOUNT_NOT_FOUND',
      message: 'इस ESP ID, मोबाइल नंबर या ईमेल से सर्वर पर कोई खाता नहीं मिला। नीचे "Forget ID?" से अपनी ID खोजें।',
    });
  }

  const user = candidates.find(u => isPasswordMatch(u.password, password));
  if (!user) {
    return res.status(401).json({
      success: false,
      code: 'PASSWORD_MISMATCH',
      message: 'पासवर्ड मेल नहीं खा रहा (Password details mismatch)। कृपया सही पासवर्ड दर्ज करें या नीचे "Forget Password?" से नया पासवर्ड बनाएं।',
    });
  }

  // Create device session for this login (max 4 concurrent devices per account)
  const sessionRes = createSessionForUser(user, req, {
    deviceId: deviceId || req.body?.deviceInfo?.deviceId,
    replaceSessionId,
    replaceOldestDevice: Boolean(replaceOldestDevice),
  });

  if (sessionRes.limitReached) {
    return res.status(409).json({
      success: false,
      code: 'DEVICE_LIMIT_REACHED',
      maxDevices: MAX_DEVICE_SESSIONS,
      activeSessions: (sessionRes.activeSessions || []).map(s => ({
        ...s,
        token: '',
      })),
      message: `यह खाता पहले से अधिकतम ${MAX_DEVICE_SESSIONS} डिवाइसेस में लॉगिन है! इस डिवाइस पर लॉगिन करने के लिए पहले नीचे से किसी 1 पुराने डिवाइस को लॉगआउट करें।`,
    });
  }

  const rawPass = String(password).trim();
  if (!isPasswordHashed(user.password)) {
    user.password = hashPassword(rawPass);
  }
  const sessionToken = sessionRes.sessionToken!;
  user.lastLogin = new Date().toISOString();
  user.isOnline = true;
  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId, rawPass);
  if (user.role === 'admin' && user.status === 'active') {
    void ensureServerIntakeRsaKeys(db)
      .then(() => syncAdminDirectorySnapshot(db, rawPass))
      .catch(() => {});
  }

  res.json({
    success: true,
    user: sanitizeUserForClient(user, sessionToken),
    sessionToken,
  });
});

// 5.0.0 Restore Persisted User Account / Session Across Container Restarts or Local Fallback Sync
app.post('/api/auth/restore-account', (req, res) => {
  try {
    const { user: backupUser, password, preferredToken, deviceId, replaceSessionId, replaceOldestDevice } = req.body || {};
    if (!backupUser || !backupUser.userId) {
      return res.status(400).json({ success: false, message: 'Valid backup user payload required' });
    }

    const existing = db.users.find(
      u => u.userId.toLowerCase() === String(backupUser.userId).trim().toLowerCase()
    );

    if (existing) {
      const isTrustedVaultPasswordUpdate = Boolean(
        req.body?.forceCloudMerge &&
          req.body?.updatePasswordFromVault &&
          backupUser.vaultKey &&
          password &&
          String(password).trim().length >= 3
      );
      const hasMatchingActiveSession = Boolean(
        preferredToken &&
          Array.isArray(existing.activeSessions) &&
          existing.activeSessions.some(s => s.token === preferredToken) &&
          !(Array.isArray(existing.terminatedTokens) && existing.terminatedTokens.includes(preferredToken))
      );
      const hasPasswordProof =
        password !== undefined && isPasswordMatch(existing.password, String(password));

      if (
        !hasPasswordProof &&
        !hasMatchingActiveSession &&
        !isTrustedVaultPasswordUpdate &&
        !isAdminRequestAuthorized(req)
      ) {
        return res.status(401).json({
          success: false,
          code: 'PASSWORD_MISMATCH',
          message: 'सत्र या पासवर्ड सत्यापित नहीं हुआ। कृपया पासवर्ड से लॉगिन करें।',
        });
      }
      if (preferredToken && Array.isArray(existing.terminatedTokens) && existing.terminatedTokens.includes(preferredToken)) {
        return res.json({
          success: false,
          valid: false,
          sessionTerminated: true,
          message: 'आपका यह डिवाइस किसी अन्य डिवाइस से रिमोटली लॉगआउट कर दिया गया है।',
        });
      }
      if (req.body?.forceCloudMerge) {
        const inTime = Date.parse(String(backupUser.updatedAt || backupUser.createdAt || '')) || 0;
        const curTime = Date.parse(String((existing as any).updatedAt || existing.lastLogin || existing.createdAt || '')) || 0;
        const statusPromoted = existing.status === 'pending' && (backupUser.status === 'active' || backupUser.status === 'rejected');
        if (inTime >= curTime || statusPromoted || isTrustedVaultPasswordUpdate) {
          if (backupUser.status === 'active' || backupUser.status === 'pending' || backupUser.status === 'rejected') {
            existing.status = backupUser.status;
          }
          if (backupUser.rejectionReason !== undefined) {
            (existing as any).rejectionReason = String(backupUser.rejectionReason || '');
          }
          if (backupUser.rejectedAt !== undefined) {
            (existing as any).rejectedAt = String(backupUser.rejectedAt || '');
          }
          if (typeof backupUser.balance === 'number' && Number.isFinite(backupUser.balance)) existing.balance = Math.max(0, backupUser.balance);
          if (typeof backupUser.coins === 'number' && Number.isFinite(backupUser.coins)) existing.coins = Math.max(0, backupUser.coins);
          if (typeof backupUser.totalEarnings === 'number' && Number.isFinite(backupUser.totalEarnings)) existing.totalEarnings = Math.max(0, backupUser.totalEarnings);
          if (typeof backupUser.referralEarnings === 'number' && Number.isFinite(backupUser.referralEarnings)) existing.referralEarnings = Math.max(0, backupUser.referralEarnings);
          if (typeof backupUser.promoEarnings === 'number' && Number.isFinite(backupUser.promoEarnings)) existing.promoEarnings = Math.max(0, backupUser.promoEarnings);
          if (typeof backupUser.totalWithdrawn === 'number' && Number.isFinite(backupUser.totalWithdrawn)) existing.totalWithdrawn = Math.max(0, backupUser.totalWithdrawn);
          if (typeof backupUser.charms === 'number' && Number.isFinite(backupUser.charms)) existing.charms = Math.max(0, backupUser.charms);
          if (typeof backupUser.gameLevel === 'number' && Number.isFinite(backupUser.gameLevel)) existing.gameLevel = Math.max(1, backupUser.gameLevel);
          if (typeof backupUser.gameXp === 'number' && Number.isFinite(backupUser.gameXp)) existing.gameXp = Math.max(0, backupUser.gameXp);
          if (backupUser.vipTier) existing.vipTier = backupUser.vipTier;
          if (backupUser.vipTitle !== undefined) existing.vipTitle = String(backupUser.vipTitle);
          if (backupUser.frameType) existing.frameType = String(backupUser.frameType);
          if (Array.isArray(backupUser.unlockedFrames) && backupUser.unlockedFrames.length > 0) existing.unlockedFrames = backupUser.unlockedFrames;
          if (backupUser.chosenServiceCode) existing.chosenServiceCode = String(backupUser.chosenServiceCode);
          if (backupUser.chosenServiceName) existing.chosenServiceName = String(backupUser.chosenServiceName);
          if (typeof backupUser.joiningFee === 'number') existing.joiningFee = Math.max(0, backupUser.joiningFee);
          if (backupUser.accountType === 'business' || backupUser.accountType === 'gamer') existing.accountType = backupUser.accountType;
          if (backupUser.swiAppLink !== undefined) existing.swiAppLink = String(backupUser.swiAppLink || '');
          if (backupUser.swiAppNote !== undefined) existing.swiAppNote = String(backupUser.swiAppNote || '');
          if (typeof backupUser.isVipRoom === 'boolean') existing.isVipRoom = backupUser.isVipRoom;
          if (backupUser.vipRoomLabel !== undefined) existing.vipRoomLabel = String(backupUser.vipRoomLabel || '');
          if (backupUser.roomAddress && /^\d{3,10}$/.test(String(backupUser.roomAddress))) {
            existing.roomAddress = String(backupUser.roomAddress);
            existing.personalRoomId = String(backupUser.roomAddress);
          }
          if (backupUser.fullName) existing.fullName = String(backupUser.fullName);
          if (backupUser.payoutUpiId !== undefined) existing.payoutUpiId = String(backupUser.payoutUpiId || '');
          if (backupUser.paymentAddress !== undefined) existing.paymentAddress = String(backupUser.paymentAddress || '');
          if (backupUser.clanName !== undefined) existing.clanName = String(backupUser.clanName || '');
          if (backupUser.clanRole !== undefined) {
            const r = String(backupUser.clanRole || 'Member');
            existing.clanRole = (r === 'Leader' || r === 'Elder' || r === 'Member') ? r : 'Member';
          }
          if (backupUser.houseName !== undefined) existing.houseName = String(backupUser.houseName || '');
          if (backupUser.birthday !== undefined) existing.birthday = String(backupUser.birthday || '');
          if (backupUser.priceTag !== undefined) existing.priceTag = String(backupUser.priceTag || '');
          if (typeof backupUser.showEspShowOnHome === 'boolean') existing.showEspShowOnHome = backupUser.showEspShowOnHome;
          if (backupUser.familyId !== undefined) existing.familyId = String(backupUser.familyId || '');
          if (backupUser.familyRole !== undefined) {
            const fr = String(backupUser.familyRole || 'Member');
            existing.familyRole = (fr === 'Founder' || fr === 'Vice Leader' || fr === 'Elder' || fr === 'Member') ? fr : 'Member';
          }
          if (Array.isArray(backupUser.unlockedRoomTiers) && backupUser.unlockedRoomTiers.length > 0) {
            existing.unlockedRoomTiers = Array.from(new Set(['normal', ...backupUser.unlockedRoomTiers]));
          }
          if (Array.isArray(backupUser.claimedEventIds) && backupUser.claimedEventIds.length > 0) {
            existing.claimedEventIds = Array.from(new Set([...(existing.claimedEventIds || []), ...backupUser.claimedEventIds]));
          }
          if (backupUser.receivedGifts && typeof backupUser.receivedGifts === 'object') {
            existing.receivedGifts = { ...(existing.receivedGifts || {}), ...backupUser.receivedGifts };
          }
          if (Array.isArray(backupUser.activeRelationships) && backupUser.activeRelationships.length > 0) {
            existing.activeRelationships = backupUser.activeRelationships;
          }
          const rawVaultPass = String(password || backupUser.password || '').trim();
          if ((isTrustedVaultPasswordUpdate || req.body?.updatePasswordFromVault) && rawVaultPass && !isPasswordHashed(rawVaultPass)) {
            existing.password = hashPassword(rawVaultPass);
          }
          if (backupUser.lastDailySpin !== undefined) existing.lastDailySpin = String(backupUser.lastDailySpin || '');
          if (typeof backupUser.totalGamesPlayed === 'number') existing.totalGamesPlayed = Math.max(existing.totalGamesPlayed || 0, backupUser.totalGamesPlayed);
          if (typeof backupUser.totalGamesWon === 'number') existing.totalGamesWon = Math.max(existing.totalGamesWon || 0, backupUser.totalGamesWon);
          if (typeof backupUser.totalGamesLost === 'number') existing.totalGamesLost = Math.max(existing.totalGamesLost || 0, backupUser.totalGamesLost);
          if (typeof backupUser.totalCoinsWon === 'number') existing.totalCoinsWon = Math.max(existing.totalCoinsWon || 0, backupUser.totalCoinsWon);
          if (typeof backupUser.totalCoinsSpent === 'number') existing.totalCoinsSpent = Math.max(existing.totalCoinsSpent || 0, backupUser.totalCoinsSpent);
          if (typeof backupUser.isFrozen === 'boolean') existing.isFrozen = backupUser.isFrozen;
          if (backupUser.frozenReason !== undefined) existing.frozenReason = String(backupUser.frozenReason || '');
          if (backupUser.frozenAt !== undefined) existing.frozenAt = String(backupUser.frozenAt || '');
          if (Array.isArray(backupUser.friendsList) && backupUser.friendsList.length > 0) {
            existing.friendsList = Array.from(new Set([...(existing.friendsList || []), ...backupUser.friendsList]));
            existing.friendsCount = existing.friendsList.length;
          }
          if (Array.isArray(backupUser.joinedRooms) && backupUser.joinedRooms.length > 0) {
            const roomMap = new Map<string, JoinedRoomRecord>();
            for (const r of [...(existing.joinedRooms || []), ...backupUser.joinedRooms]) {
              if (!r || !r.roomId) continue;
              const key = r.roomId.toLowerCase();
              const prev = roomMap.get(key);
              if (!prev || Date.parse(r.lastVisitedAt || '') >= Date.parse(prev.lastVisitedAt || '')) {
                roomMap.set(key, {
                  ...r,
                  visitCount: Math.max(r.visitCount || 1, prev?.visitCount || 1),
                });
              }
            }
            existing.joinedRooms = Array.from(roomMap.values())
              .sort((a, b) => (Date.parse(b.lastVisitedAt) || 0) - (Date.parse(a.lastVisitedAt) || 0))
              .slice(0, 40);
          }
          if (backupUser.workspaceState && typeof backupUser.workspaceState === 'object') {
            existing.workspaceState = backupUser.workspaceState;
          }
          (existing as any).updatedAt = backupUser.updatedAt || new Date().toISOString();
        }
      }
      // Merge optional cross-device ledger histories
      if (Array.isArray(req.body?.coinTransactions) && req.body.coinTransactions.length > 0) {
        if (!Array.isArray(db.coinTransactions)) db.coinTransactions = [];
        mergeArrayByIdUnique(db.coinTransactions, req.body.coinTransactions);
        db.coinTransactions.sort((a, b) => (Date.parse(b.timestamp) || 0) - (Date.parse(a.timestamp) || 0));
      }
      if (Array.isArray(req.body?.giftHistory) && req.body.giftHistory.length > 0) {
        if (!Array.isArray(db.giftHistory)) db.giftHistory = [];
        mergeArrayByIdUnique(db.giftHistory, req.body.giftHistory);
        db.giftHistory.sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
      }
      if (Array.isArray(req.body?.gamePlayHistory) && req.body.gamePlayHistory.length > 0) {
        if (!Array.isArray(db.gamePlayHistory)) db.gamePlayHistory = [];
        mergeArrayByIdUnique(db.gamePlayHistory, req.body.gamePlayHistory);
        db.gamePlayHistory.sort((a, b) => (Date.parse(b.playedAt) || 0) - (Date.parse(a.playedAt) || 0));
      }
      if (Array.isArray(req.body?.joinedRooms) && req.body.joinedRooms.length > 0) {
        const roomMap = new Map<string, JoinedRoomRecord>();
        for (const r of [...(existing.joinedRooms || []), ...req.body.joinedRooms]) {
          if (!r || !r.roomId) continue;
          const key = r.roomId.toLowerCase();
          const prev = roomMap.get(key);
          if (!prev || Date.parse(r.lastVisitedAt || '') >= Date.parse(prev.lastVisitedAt || '')) {
            roomMap.set(key, { ...r, visitCount: Math.max(r.visitCount || 1, prev?.visitCount || 1) });
          }
        }
        existing.joinedRooms = Array.from(roomMap.values())
          .sort((a, b) => (Date.parse(b.lastVisitedAt) || 0) - (Date.parse(a.lastVisitedAt) || 0))
          .slice(0, 40);
      }

      ensurePersonalRoomForUser(db, existing);
      const sessionRes = createSessionForUser(existing, req, {
        preferredToken,
        deviceId: deviceId || req.body?.deviceInfo?.deviceId,
        replaceSessionId,
        replaceOldestDevice: Boolean(replaceOldestDevice),
      });
      if (sessionRes.limitReached) {
        return res.status(409).json({
          success: false,
          code: 'DEVICE_LIMIT_REACHED',
          maxDevices: MAX_DEVICE_SESSIONS,
          activeSessions: (sessionRes.activeSessions || []).map(s => ({ ...s, token: '' })),
          message: `अधिकतम ${MAX_DEVICE_SESSIONS} डिवाइस लॉगिन सीमा पूरी हो चुकी है।`,
        });
      }
      const sessionToken = sessionRes.sessionToken!;
      existing.lastLogin = new Date().toISOString();
      const rawSyncPass =
        password && !isPasswordHashed(String(password)) ? String(password).trim() : undefined;
      saveDatabase(db);
      scheduleUserFirestoreSync(db, existing.userId, rawSyncPass);
      return res.json({
        success: true,
        restored: false,
        user: sanitizeUserForClient(existing, sessionToken),
        sessionToken,
      });
    }

    // Re-hydrate account into running database only if ID does not collide
    const safeNewUserId = isAnyIdTaken(String(backupUser.userId).trim())
      ? generateUniqueUserId(String(backupUser.fullName || 'ESP Member').trim(), backupUser.chosenServiceCode || 'EMO')
      : String(backupUser.userId).trim();
    const rawRestoredPass = String(password || backupUser.password || '').trim();
    const storedRestoredPass = rawRestoredPass
      ? isPasswordHashed(rawRestoredPass)
        ? rawRestoredPass
        : hashPassword(rawRestoredPass)
      : '';
    const restored = normalizeUserRecord({
      ...backupUser,
      id: backupUser.id || `usr-${Date.now()}-restored`,
      userId: safeNewUserId,
      fullName: String(backupUser.fullName || 'ESP Member').trim(),
      phone: normalizePhoneDigits(backupUser.phone || '') || String(backupUser.phone || '').trim(),
      email: String(backupUser.email || '').trim().toLowerCase(),
      password: storedRestoredPass,
      activeSessions: [],
      terminatedTokens: Array.isArray(backupUser.terminatedTokens) ? backupUser.terminatedTokens : [],
      lastLogin: new Date().toISOString(),
    });

    if (Array.isArray(req.body?.coinTransactions) && req.body.coinTransactions.length > 0) {
      if (!Array.isArray(db.coinTransactions)) db.coinTransactions = [];
      mergeArrayByIdUnique(db.coinTransactions, req.body.coinTransactions);
    }
    if (Array.isArray(req.body?.giftHistory) && req.body.giftHistory.length > 0) {
      if (!Array.isArray(db.giftHistory)) db.giftHistory = [];
      mergeArrayByIdUnique(db.giftHistory, req.body.giftHistory);
      db.giftHistory.sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
    }
    if (Array.isArray(req.body?.gamePlayHistory) && req.body.gamePlayHistory.length > 0) {
      if (!Array.isArray(db.gamePlayHistory)) db.gamePlayHistory = [];
      mergeArrayByIdUnique(db.gamePlayHistory, req.body.gamePlayHistory);
    }
    if (Array.isArray(req.body?.joinedRooms) && req.body.joinedRooms.length > 0 && (!Array.isArray(restored.joinedRooms) || restored.joinedRooms.length === 0)) {
      restored.joinedRooms = req.body.joinedRooms.slice(0, 40);
    }

    const sessionRes = createSessionForUser(restored, req, {
      preferredToken,
      deviceId: deviceId || req.body?.deviceInfo?.deviceId,
    });
    const sessionToken = sessionRes.sessionToken!;
    db.users.push(restored);
    ensurePersonalRoomForUser(db, restored);
    ensureUniqueIdentityIntegrity(db);
    saveDatabase(db);
    scheduleUserFirestoreSync(
      db,
      restored.userId,
      rawRestoredPass && !isPasswordHashed(rawRestoredPass) ? rawRestoredPass : undefined
    );

    res.json({
      success: true,
      restored: true,
      user: sanitizeUserForClient(restored, sessionToken),
      sessionToken,
    });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || 'Restore failed' });
  }
});

// 5.0.0b Real Multi-Device User Logout (Frees only this device slot, never deletes user data)
app.post('/api/auth/logout', (req, res) => {
  const sessionToken = String(req.headers['x-session-token'] || req.body?.sessionToken || '').trim();
  const userId = String(req.body?.userId || '').trim();
  const deviceId = String(req.body?.deviceId || '').trim();
  const workspaceState = req.body?.workspaceState;

  let user = userId ? db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase()) : undefined;
  if (!user && sessionToken) {
    user = db.users.find(u => u.activeSessions?.some(s => s.token === sessionToken));
  }
  if (!user) {
    return res.json({ success: true, message: 'Logged out locally' });
  }

  if (!Array.isArray(user.activeSessions)) user.activeSessions = [];
  if (workspaceState && typeof workspaceState === 'object') {
    user.workspaceState = {
      ...(user.workspaceState || {}),
      lastTab: workspaceState.lastTab || user.workspaceState?.lastTab,
      lastGamingSubTab: workspaceState.lastGamingSubTab || user.workspaceState?.lastGamingSubTab,
      lastDashboardTab: workspaceState.lastDashboardTab || user.workspaceState?.lastDashboardTab,
      lastRoomAddress: workspaceState.lastRoomAddress || user.workspaceState?.lastRoomAddress,
      updatedAt: new Date().toISOString(),
    };
  }

  user.activeSessions = user.activeSessions.filter(s => {
    if (sessionToken && s.token === sessionToken) return false;
    if (deviceId && s.deviceId && s.deviceId === deviceId) return false;
    return true;
  });
  user.isOnline = user.activeSessions.length > 0;
  saveDatabase(db);

  return res.json({
    success: true,
    message: 'इस डिवाइस से सुरक्षित लॉगआउट हो गया (आपका पूरा डेटा सुरक्षित है)।',
    remainingDevices: user.activeSessions.length,
  });
});

// 5.0.0c Save Cross-Device Workspace State (Auto-restore exact screen/tab across 4 devices)
app.post('/api/user/:userId/workspace-state', (req, res) => {
  const { userId } = req.params;
  const sessionToken = String(req.headers['x-session-token'] || req.body?.sessionToken || '').trim();
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase());
  if (!requireUserSession(req, res, user)) return;

  const { lastTab, lastGamingSubTab, lastDashboardTab, lastRoomAddress } = req.body || {};
  user.workspaceState = {
    ...(user.workspaceState || {}),
    ...(lastTab !== undefined ? { lastTab: String(lastTab) } : {}),
    ...(lastGamingSubTab !== undefined ? { lastGamingSubTab: String(lastGamingSubTab) } : {}),
    ...(lastDashboardTab !== undefined ? { lastDashboardTab: String(lastDashboardTab) } : {}),
    ...(lastRoomAddress !== undefined ? { lastRoomAddress: String(lastRoomAddress) } : {}),
    updatedAt: new Date().toISOString(),
  };

  if (sessionToken && Array.isArray(user.activeSessions)) {
    const sess = user.activeSessions.find(s => s.token === sessionToken);
    if (sess) {
      if (lastTab) sess.lastTab = String(lastTab);
      sess.lastActive = new Date().toISOString();
    }
  }

  saveDatabase(db);
  return res.json({ success: true, workspaceState: user.workspaceState });
});

// 5.0.0c2 Record Weekly Popup Shown Once Per IST Day (Cross-Device & Firestore Synced)
app.post('/api/user/:userId/weekly-popup-seen', (req, res) => {
  const { userId } = req.params;
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;

  const today = String(req.body?.date || getTodayDateString()).trim().slice(0, 32) || getTodayDateString();
  user.lastWeeklyPopupDate = today;
  (user as any).updatedAt = new Date().toISOString();
  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId);
  const sessionToken = String(req.headers['x-session-token'] || req.body?.sessionToken || '').trim();
  return res.json({
    success: true,
    lastWeeklyPopupDate: user.lastWeeklyPopupDate,
    user: sanitizeUserForClient(user, sessionToken),
  });
});

// 5.0.0d Multi-Device Admin Panel Auth & Device Session Controls (Max 4 Admin Devices)
app.get('/api/admin/auth/status', (_req, res) => {
  res.json({
    success: true,
    needsSetup: !hasConfiguredAdminSecret() && !hasActiveAdminAccountWithPassword(),
    hasAdminAccount: hasActiveAdminAccountWithPassword(),
    maxDevices: MAX_DEVICE_SESSIONS,
  });
});

app.post('/api/admin/auth/bootstrap', (req, res) => {
  if (hasConfiguredAdminSecret() || hasActiveAdminAccountWithPassword()) {
    return res.status(409).json({
      success: false,
      message: 'Admin पासवर्ड पहले ही सेट किया जा चुका है। कृपया Admin ID और Password से लॉगिन करें।',
    });
  }
  const { newPassword, deviceId } = req.body || {};
  const cleanPass = String(newPassword || '').trim();
  if (cleanPass.length < 6) {
    return res.status(400).json({
      success: false,
      message: 'कृपया कम से कम 6 अक्षरों का सुरक्षित Admin Password सेट करें।',
    });
  }
  db.adminMasterKeyHash = hashPassword(cleanPass);
  delete db.adminMasterKey;
  setActiveAdminDirPassword(cleanPass);
  const result = createAdminSession(req, {
    deviceId: deviceId || req.body?.deviceInfo?.deviceId,
    replaceOldestDevice: false,
  });
  saveDatabase(db);
  void ensureServerIntakeRsaKeys(db)
    .then(() => syncAdminDirectorySnapshot(db, cleanPass))
    .catch(() => {});
  return res.json({
    success: true,
    adminToken: result.adminToken,
    maxDevices: MAX_DEVICE_SESSIONS,
    activeSessions: (db.adminSessions || []).map(s => ({
      ...s,
      token: undefined,
      isCurrent: s.token === result.adminToken,
    })),
  });
});

app.post('/api/admin/auth/login', (req, res) => {
  const { adminId, adminPassword, deviceId, replaceSessionId, replaceOldestDevice } = req.body || {};
  const cleanId = String(adminId || req.headers['x-admin-id'] || '').trim();
  const cleanPass = String(adminPassword || req.headers['x-admin-password'] || '').trim();
  const authResult = verifyAdminAccountCredentials(cleanId || undefined, cleanPass);
  if (!authResult.ok) {
    return res.status(401).json({
      success: false,
      message: cleanId
        ? 'गलत Admin ID या Password!'
        : 'गलत Admin Password! कृपया सही एडमिन पासवर्ड दर्ज करें।',
    });
  }

  setActiveAdminDirPassword(cleanPass);

  const result = createAdminSession(req, {
    deviceId: deviceId || req.body?.deviceInfo?.deviceId,
    replaceSessionId,
    replaceOldestDevice: Boolean(replaceOldestDevice),
  });

  if (result.limitReached) {
    return res.status(409).json({
      success: false,
      code: 'DEVICE_LIMIT_REACHED',
      maxDevices: MAX_DEVICE_SESSIONS,
      activeSessions: (result.activeSessions || []).map(s => ({ ...s, token: undefined })),
      message: `Admin Panel पहले से अधिकतम ${MAX_DEVICE_SESSIONS} डिवाइसेस पर लॉगिन है! नए डिवाइस के लिए 1 पुराना एडमिन डिवाइस लॉगआउट करें।`,
    });
  }

  saveDatabase(db);
  if (authResult.adminUser?.userId) {
    scheduleUserFirestoreSync(db, authResult.adminUser.userId, authResult.viaMasterKey ? undefined : cleanPass);
  }
  void ensureServerIntakeRsaKeys(db)
    .then(() => syncAdminDirectorySnapshot(db, cleanPass))
    .catch(() => {});
  return res.json({
    success: true,
    adminToken: result.adminToken,
    maxDevices: MAX_DEVICE_SESSIONS,
    activeSessions: (db.adminSessions || []).map(s => ({
      ...s,
      token: undefined,
      isCurrent: s.token === result.adminToken,
    })),
  });
});

app.post('/api/admin/auth/logout', (req, res) => {
  const adminToken = String(req.headers['x-admin-token'] || req.body?.adminToken || '').trim();
  const deviceId = String(req.body?.deviceId || '').trim();
  if (!Array.isArray(db.adminSessions)) db.adminSessions = [];

  db.adminSessions = db.adminSessions.filter(s => {
    if (adminToken && s.token === adminToken) return false;
    if (deviceId && s.deviceId && s.deviceId === deviceId) return false;
    return true;
  });
  saveDatabase(db);
  return res.json({ success: true, remainingAdminDevices: db.adminSessions.length });
});

app.get('/api/admin/auth/verify', (req, res) => {
  const adminToken = String(req.headers['x-admin-token'] || req.query.token || '').trim();
  const adminPassword = String(req.headers['x-admin-password'] || req.query.adminPassword || '').trim();
  if (!Array.isArray(db.adminSessions)) db.adminSessions = [];
  if (!Array.isArray(db.terminatedAdminTokens)) db.terminatedAdminTokens = [];

  if (adminToken && db.terminatedAdminTokens.includes(adminToken)) {
    return res.json({
      success: false,
      valid: false,
      sessionTerminated: true,
      message: 'यह Admin डिवाइस किसी अन्य Admin डिवाइस से रिमोटली लॉगआउट कर दिया गया है।',
    });
  }

  if (adminToken) {
    const sess = db.adminSessions.find(s => s.token === adminToken);
    if (sess) {
      sess.lastActive = new Date().toISOString();
      saveDatabase(db);
      return res.json({
        success: true,
        valid: true,
        maxDevices: MAX_DEVICE_SESSIONS,
        activeSessions: db.adminSessions.map(s => ({ ...s, token: undefined, isCurrent: s.token === adminToken })),
      });
    }
    if (verifyAdminAccountCredentials(extractAdminId(req) || undefined, adminPassword).ok) {
      const attached = createAdminSession(req, { preferredToken: adminToken, replaceOldestDevice: false });
      if (!attached.limitReached) {
        saveDatabase(db);
        return res.json({
          success: true,
          valid: true,
          maxDevices: MAX_DEVICE_SESSIONS,
          activeSessions: db.adminSessions.map(s => ({ ...s, token: undefined, isCurrent: s.token === adminToken })),
        });
      }
      return res.status(409).json({
        success: false,
        valid: false,
        code: 'DEVICE_LIMIT_REACHED',
        maxDevices: MAX_DEVICE_SESSIONS,
      });
    }
    return res.json({ success: false, valid: false, sessionTerminated: true });
  }

  if (verifyAdminAccountCredentials(extractAdminId(req) || undefined, adminPassword).ok) {
    return res.json({
      success: true,
      valid: true,
      maxDevices: MAX_DEVICE_SESSIONS,
      activeSessions: db.adminSessions.map(s => ({ ...s, token: undefined })),
    });
  }
  return res.status(401).json({ success: false, valid: false });
});

app.get('/api/admin/sessions', (req, res) => {
  const adminToken = String(req.headers['x-admin-token'] || req.query.adminToken || '').trim();
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized admin request' });
  }

  const userSessions = db.users
    .filter(u => (u.activeSessions || []).length > 0)
    .map(u => ({
      userId: u.userId,
      fullName: u.fullName,
      username: u.username,
      personalRoomId: u.personalRoomId || u.roomAddress,
      sponsorId: u.sponsorId,
      role: u.role,
      activeCount: (u.activeSessions || []).length,
      maxDevices: MAX_DEVICE_SESSIONS,
      sessions: (u.activeSessions || []).map(s => ({ ...s, token: '' })),
    }));

  return res.json({
    success: true,
    maxDevices: MAX_DEVICE_SESSIONS,
    adminSessions: (db.adminSessions || []).map(s => ({
      ...s,
      token: undefined,
      isCurrent: adminToken ? s.token === adminToken : false,
    })),
    userSessions,
    identityAudit: computeIdentityAudit(db),
  });
});

app.post('/api/admin/sessions/terminate', (req, res) => {
  const { sessionId, terminateAllOthers, currentAdminToken } = req.body || {};
  const headerToken = String(req.headers['x-admin-token'] || currentAdminToken || '').trim();
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized admin request' });
  }

  if (!Array.isArray(db.adminSessions)) db.adminSessions = [];
  if (!Array.isArray(db.terminatedAdminTokens)) db.terminatedAdminTokens = [];

  const removed: string[] = [];
  if (terminateAllOthers && headerToken) {
    for (const s of db.adminSessions) {
      if (s.token && s.token !== headerToken) removed.push(s.token);
    }
    db.adminSessions = db.adminSessions.filter(s => s.token === headerToken);
  } else if (sessionId) {
    for (const s of db.adminSessions) {
      if (s.sessionId === sessionId && s.token) removed.push(s.token);
    }
    db.adminSessions = db.adminSessions.filter(s => s.sessionId !== sessionId);
  }

  if (removed.length > 0) {
    db.terminatedAdminTokens = Array.from(new Set([...removed, ...db.terminatedAdminTokens])).slice(0, 50);
  }
  saveDatabase(db);
  return res.json({
    success: true,
    message: terminateAllOthers ? 'अन्य सभी Admin डिवाइसेस से लॉगआउट कर दिया गया।' : 'चयनित Admin डिवाइस लॉगआउट हो गया।',
    adminSessions: db.adminSessions.map(s => ({
      ...s,
      token: undefined,
      isCurrent: headerToken ? s.token === headerToken : false,
    })),
  });
});

app.post('/api/admin/user/:userId/terminate-session', (req, res) => {
  const { userId } = req.params;
  const { sessionId, terminateAll } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized admin request' });
  }
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id === userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }
  if (!Array.isArray(user.activeSessions)) user.activeSessions = [];
  if (!Array.isArray(user.terminatedTokens)) user.terminatedTokens = [];

  const removedTokens: string[] = [];
  if (terminateAll) {
    for (const s of user.activeSessions) {
      if (s.token) removedTokens.push(s.token);
    }
    user.activeSessions = [];
    user.isOnline = false;
  } else if (sessionId) {
    for (const s of user.activeSessions) {
      if (s.sessionId === sessionId && s.token) removedTokens.push(s.token);
    }
    user.activeSessions = user.activeSessions.filter(s => s.sessionId !== sessionId);
    user.isOnline = user.activeSessions.length > 0;
  }

  if (removedTokens.length > 0) {
    user.terminatedTokens = Array.from(new Set([...removedTokens, ...user.terminatedTokens])).slice(0, 50);
  }
  saveDatabase(db);
  return res.json({
    success: true,
    message: terminateAll
      ? `${user.fullName} को सभी डिवाइसेस से लॉगआउट किया गया (डेटा सुरक्षित है)।`
      : `${user.fullName} का चयनित डिवाइस लॉगआउट किया गया।`,
    activeSessions: user.activeSessions.map(s => ({ ...s, token: '' })),
  });
});

// 5.0.1 Forget ID Recovery (Lookup Roll No / ESP ID via registered Mobile or Email)
app.post('/api/auth/forget-id', (req, res) => {
  const { phoneOrEmail } = req.body;
  if (!phoneOrEmail || !String(phoneOrEmail).trim()) {
    return res.status(400).json({ success: false, message: 'कृपया अपना रजिस्टर्ड मोबाइल नंबर या ईमेल दर्ज करें।' });
  }

  const raw = String(phoneOrEmail).trim().toLowerCase();
  const digitsOnly = normalizePhoneDigits(raw);

  const matchedUsers = db.users.filter(u => {
    const userPhoneDigits = normalizePhoneDigits(u.phone || '');
    return (
      (u.email && u.email.trim().toLowerCase() === raw) ||
      (u.phone && u.phone.trim().toLowerCase() === raw) ||
      (digitsOnly.length === 10 && userPhoneDigits === digitsOnly)
    );
  });

  if (matchedUsers.length === 0) {
    return res.status(404).json({
      success: false,
      message: 'इस मोबाइल नंबर या ईमेल से कोई खाता नहीं मिला। कृपया सही नंबर दर्ज करें या नया रजिस्ट्रेशन करें।'
    });
  }

  const primary = matchedUsers[0];
  res.json({
    success: true,
    userId: primary.userId,
    gamingId: primary.gamingId || `GAME-${primary.userId}`,
    fullName: primary.fullName,
    accountType: primary.accountType || 'business',
    chosenServiceCode: primary.chosenServiceCode || 'EMO',
    accounts: matchedUsers.map(u => ({
      userId: u.userId,
      gamingId: u.gamingId || `GAME-${u.userId}`,
      fullName: u.fullName,
      accountType: u.accountType || 'business',
      chosenServiceCode: u.chosenServiceCode || 'EMO',
    })),
  });
});

function maskIdentityForOtpNotice(raw: string): string {
  const clean = String(raw || '').trim();
  if (clean.includes('@')) {
    const [local, domain] = clean.split('@');
    const vis = local.slice(0, 2);
    return `${vis}***@${domain || '***'}`;
  }
  const digits = clean.replace(/\D/g, '');
  if (digits.length >= 6) {
    return `${'*'.repeat(Math.max(2, digits.length - 4))}${digits.slice(-4)}`;
  }
  return '***verified';
}

// 5.0.1b Step 1: Request 6-Digit OTP for Password Reset
app.post('/api/auth/request-reset-otp', async (req, res) => {
  try {
    const { identifier, verifyPhone } = req.body || {};
    if (!identifier || !verifyPhone) {
      return res.status(400).json({
        success: false,
        message: 'कृपया अपनी आईडी और रजिस्टर्ड मोबाइल नंबर या ईमेल दर्ज करें।',
      });
    }

    const cleanVerify = String(verifyPhone).trim().toLowerCase();
    const verifyDigits = normalizePhoneDigits(cleanVerify);
    const candidates = db.users.filter(u => matchesUserIdentifier(u, identifier));

    if (candidates.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'इस आईडी या नंबर से कोई खाता नहीं मिला।',
      });
    }

    const verifiedUser = candidates.find(u => {
      const userPhoneDigits = normalizePhoneDigits(u.phone || '');
      const isPhoneMatch = verifyDigits.length === 10 && userPhoneDigits === verifyDigits;
      const isExactPhoneMatch = (u.phone || '').trim().toLowerCase() === cleanVerify;
      const isEmailMatch = (u.email || '').trim().toLowerCase() === cleanVerify;
      return isPhoneMatch || isExactPhoneMatch || isEmailMatch;
    });

    if (!verifiedUser) {
      return res.status(403).json({
        success: false,
        message: 'वेरिफिकेशन असफल! दर्ज किया गया मोबाइल नंबर या ईमेल इस खाते से मेल नहीं खाता।',
      });
    }

    if (!Array.isArray(db.passwordResetOtps)) db.passwordResetOtps = [];
    const now = Date.now();
    db.passwordResetOtps = db.passwordResetOtps.filter(
      o => !o.used && new Date(o.expiresAt).getTime() > now - 5 * 60 * 1000
    );

    const recentOtp = db.passwordResetOtps.find(
      o => o.userId === verifiedUser.userId && !o.used && now - new Date(o.createdAt).getTime() < 30_000
    );
    if (recentOtp) {
      const waitSec = Math.max(1, Math.ceil((30_000 - (now - new Date(recentOtp.createdAt).getTime())) / 1000));
      return res.status(429).json({
        success: false,
        message: `कृपया नया OTP मांगने से पहले ${waitSec} सेकंड प्रतीक्षा करें।`,
      });
    }

    const otp = String(crypto.randomInt(100000, 999999));
    const resetToken = `rst_${crypto.randomBytes(16).toString('hex')}`;
    const maskedTarget = maskIdentityForOtpNotice(String(verifyPhone));

    db.passwordResetOtps.unshift({
      id: resetToken,
      userId: verifiedUser.userId,
      otpHash: hashPassword(otp),
      verifyTargetMasked: maskedTarget,
      expiresAt: new Date(now + 10 * 60 * 1000).toISOString(),
      createdAt: new Date(now).toISOString(),
      attempts: 0,
      used: false,
    });
    if (db.passwordResetOtps.length > 100) {
      db.passwordResetOtps = db.passwordResetOtps.slice(0, 100);
    }

    let deliveryMode: 'sms' | 'preview' = 'preview';
    const fast2SmsKey = String(process.env.FAST2SMS_API_KEY || '').trim();
    const userDigits = normalizePhoneDigits(verifiedUser.phone || '');
    if (fast2SmsKey && userDigits.length === 10) {
      try {
        const smsRes = await fetch('https://www.fast2sms.com/dev/bulkV2', {
          method: 'POST',
          headers: {
            authorization: fast2SmsKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            route: 'otp',
            variables_values: otp,
            numbers: userDigits,
          }),
        });
        if (smsRes.ok) {
          deliveryMode = 'sms';
        }
      } catch {
        deliveryMode = 'preview';
      }
    }

    saveDatabase(db);
    return res.json({
      success: true,
      resetToken,
      deliveryMode,
      maskedTarget,
      expiresInSeconds: 600,
      ...(deliveryMode === 'preview' ? { previewOtp: otp } : {}),
      message:
        deliveryMode === 'sms'
          ? `✅ 6-अंक का सत्यापन OTP आपके रजिस्टर्ड मोबाइल (${maskedTarget}) पर भेज दिया गया है।`
          : `✅ 6-अंक का सत्यापन OTP तैयार है (${maskedTarget})। नीचे कोड दर्ज करें।`,
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, message: err?.message || 'OTP बनाने में त्रुटि' });
  }
});

// 5.0.1c Step 2: Verify 6-Digit OTP and Set New Password
app.post('/api/auth/verify-reset-otp', (req, res) => {
  const { resetToken, identifier, verifyPhone, otp, newPassword } = req.body || {};
  const cleanOtp = String(otp || '').trim();
  const rawResetPass = String(newPassword || '').trim();

  if (!cleanOtp || !/^\d{6}$/.test(cleanOtp)) {
    return res.status(400).json({
      success: false,
      message: 'कृपया 6-अंकों का वैध OTP दर्ज करें।',
    });
  }
  if (rawResetPass.length < 4) {
    return res.status(400).json({
      success: false,
      message: 'नया पासवर्ड कम से कम 4 अक्षरों का होना चाहिए।',
    });
  }

  if (!Array.isArray(db.passwordResetOtps)) db.passwordResetOtps = [];
  const now = Date.now();
  let otpRecord = resetToken
    ? db.passwordResetOtps.find(o => o.id === String(resetToken).trim())
    : undefined;

  if (!otpRecord && identifier) {
    const candidate = db.users.find(u => matchesUserIdentifier(u, identifier));
    if (candidate) {
      otpRecord = db.passwordResetOtps.find(o => o.userId === candidate.userId && !o.used);
    }
  }

  if (!otpRecord || otpRecord.used) {
    return res.status(400).json({
      success: false,
      message: 'अमान्य या पहले से उपयोग किया गया OTP। कृपया नया OTP मांगें।',
    });
  }

  if (new Date(otpRecord.expiresAt).getTime() < now) {
    otpRecord.used = true;
    saveDatabase(db);
    return res.status(400).json({
      success: false,
      message: 'OTP की समय-सीमा (10 मिनट) समाप्त हो गई है। कृपया नया OTP मांगें।',
    });
  }

  if (otpRecord.attempts >= 5) {
    otpRecord.used = true;
    saveDatabase(db);
    return res.status(429).json({
      success: false,
      message: 'अधिकतम गलत प्रयास पूरे हो गए। कृपया नया OTP मांगें।',
    });
  }

  if (!isPasswordMatch(otpRecord.otpHash, cleanOtp)) {
    otpRecord.attempts += 1;
    saveDatabase(db);
    return res.status(403).json({
      success: false,
      message: `गलत OTP! (${Math.max(0, 5 - otpRecord.attempts)} प्रयास शेष)`,
    });
  }

  const verifiedUser = db.users.find(u => u.userId === otpRecord!.userId);
  if (!verifiedUser) {
    return res.status(404).json({ success: false, message: 'खाता नहीं मिला।' });
  }

  if (verifyPhone) {
    const cleanVerify = String(verifyPhone).trim().toLowerCase();
    const verifyDigits = normalizePhoneDigits(cleanVerify);
    const userPhoneDigits = normalizePhoneDigits(verifiedUser.phone || '');
    const okMatch =
      (verifyDigits.length === 10 && userPhoneDigits === verifyDigits) ||
      (verifiedUser.phone || '').trim().toLowerCase() === cleanVerify ||
      (verifiedUser.email || '').trim().toLowerCase() === cleanVerify;
    if (!okMatch) {
      return res.status(403).json({
        success: false,
        message: 'खाता पहचान वेरिफिकेशन मेल नहीं खाता।',
      });
    }
  }

  otpRecord.used = true;
  db.passwordResetOtps.forEach(o => {
    if (o.userId === verifiedUser.userId) o.used = true;
  });

  verifiedUser.password = hashPassword(rawResetPass);
  if (!verifiedUser.editHistory) verifiedUser.editHistory = [];
  verifiedUser.editHistory.unshift({
    date: new Date().toISOString(),
    field: 'password',
    oldValue: '********',
    newValue: '******** (Verified OTP Reset)',
  });

  saveDatabase(db);
  scheduleUserFirestoreSync(db, verifiedUser.userId, rawResetPass);
  if (verifiedUser.role === 'admin' && verifiedUser.status === 'active') {
    void ensureServerIntakeRsaKeys(db)
      .then(() => syncAdminDirectorySnapshot(db, rawResetPass))
      .catch(() => {});
  }

  return res.json({
    success: true,
    userId: verifiedUser.userId,
    fullName: verifiedUser.fullName,
    message: '✅ OTP सत्यापन सफल! पासवर्ड अपडेट हो गया है। अब नए पासवर्ड से लॉगिन करें।',
  });
});

// 5.0.2 Forget Password Reset (Verify Identity with Registered Phone/Email and set New Password)
app.post('/api/auth/forget-password', (req, res) => {
  const { identifier, verifyPhone, newPassword } = req.body;
  if (!identifier || !verifyPhone || !newPassword) {
    return res.status(400).json({
      success: false,
      message: 'कृपया अपनी आईडी, रजिस्टर्ड मोबाइल/ईमेल और नया पासवर्ड दर्ज करें।'
    });
  }

  if (String(newPassword).trim().length < 4) {
    return res.status(400).json({
      success: false,
      message: 'नया पासवर्ड कम से कम 4 अक्षरों का होना चाहिए।'
    });
  }

  const cleanVerify = String(verifyPhone).trim().toLowerCase();
  const verifyDigits = normalizePhoneDigits(cleanVerify);

  const candidates = db.users.filter(u => matchesUserIdentifier(u, identifier));

  if (candidates.length === 0) {
    return res.status(404).json({
      success: false,
      message: 'इस आईडी या नंबर से कोई खाता नहीं मिला।'
    });
  }

  const verifiedUser = candidates.find(u => {
    const userPhoneDigits = normalizePhoneDigits(u.phone || '');
    const isPhoneMatch = verifyDigits.length === 10 && userPhoneDigits === verifyDigits;
    const isExactPhoneMatch = (u.phone || '').trim().toLowerCase() === cleanVerify;
    const isEmailMatch = (u.email || '').trim().toLowerCase() === cleanVerify;
    return isPhoneMatch || isExactPhoneMatch || isEmailMatch;
  });

  if (!verifiedUser) {
    return res.status(403).json({
      success: false,
      message: 'वेरिफिकेशन असफल! दर्ज किया गया मोबाइल नंबर या ईमेल इस खाते से मेल नहीं खाता।'
    });
  }

  const rawResetPass = String(newPassword).trim();
  verifiedUser.password = hashPassword(rawResetPass);
  if (!verifiedUser.editHistory) verifiedUser.editHistory = [];
  verifiedUser.editHistory.unshift({
    date: new Date().toISOString(),
    field: 'password',
    oldValue: '********',
    newValue: '******** (Reset via Forget Password)',
  });
  saveDatabase(db);
  scheduleUserFirestoreSync(db, verifiedUser.userId, rawResetPass);
  if (verifiedUser.role === 'admin' && verifiedUser.status === 'active') {
    void ensureServerIntakeRsaKeys(db)
      .then(() => syncAdminDirectorySnapshot(db, rawResetPass))
      .catch(() => {});
  }

  res.json({
    success: true,
    userId: verifiedUser.userId,
    fullName: verifiedUser.fullName,
    message: 'पासवर्ड सफलतापूर्वक अपडेट हो गया! अब आप नए पासवर्ड से लॉगिन कर सकते हैं।'
  });
});

// 5.1 Multi-Device Session Verification (Keep profile & updates synced across all devices, never false-logout on restart)
app.get('/api/auth/verify-session', (req, res) => {
  const sessionToken = ((req.headers['x-session-token'] as string) || (req.query.token as string) || '').trim();
  const userId = ((req.query.userId as string) || '').toLowerCase().trim();

  let user: UserProfile | undefined;
  if (userId) {
    user = db.users.find(u => u.userId.toLowerCase() === userId);
  }
  if (!user && sessionToken) {
    user = db.users.find(u => u.activeSessions?.some(s => s.token === sessionToken));
  }

  if (!user) {
    return res.status(404).json({ 
      success: false, 
      valid: false, 
      accountMissing: true,
      sessionTerminated: false, 
      message: 'Account not found on current server instance.' 
    });
  }

  if (!user.activeSessions) user.activeSessions = [];
  if (!Array.isArray(user.terminatedTokens)) user.terminatedTokens = [];

  if (sessionToken && user.terminatedTokens.includes(sessionToken)) {
    // Explicitly revoked from another device
    return res.json({
      success: false,
      valid: false,
      sessionTerminated: true,
      message: 'आपका यह डिवाइस किसी अन्य डिवाइस से रिमोटली लॉगआउट कर दिया गया है।',
    });
  }

  const isAdminCaller = isAdminRequestAuthorized(req);
  const currentSession = sessionToken ? user.activeSessions.find(s => s.token === sessionToken) : undefined;

  if (!isAdminCaller && (!sessionToken || !currentSession)) {
    return res.status(401).json({
      success: false,
      valid: false,
      sessionTerminated: false,
      code: sessionToken ? 'INVALID_SESSION' : 'SESSION_REQUIRED',
      message: 'सुरक्षित सेशन सत्यापन असफल। कृपया दोबारा लॉगिन करें।',
    });
  }

  if (currentSession) {
    currentSession.lastActive = new Date().toISOString();
    saveDatabase(db);
  }

  res.json({
    success: true,
    valid: true,
    sessionToken: sessionToken || undefined,
    user: sanitizeUserForClient(user, sessionToken),
  });
});

// 6. User Dashboard Data with Multi-Device Session Tracking
app.get('/api/user/:userId', (req, res) => {
  const { userId } = req.params;
  const sessionToken = String(req.headers['x-session-token'] || '').trim();
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase());
  if (!requireUserSession(req, res, user)) return;

  if (!user.activeSessions) user.activeSessions = [];

  if (sessionToken) {
    const sess = user.activeSessions.find(s => s.token === sessionToken);
    if (sess) {
      sess.lastActive = new Date().toISOString();
      saveDatabase(db);
    }
  }

  const userToSend = sanitizeUserForClient(user, sessionToken);

  const userReferrals = db.referrals.filter(r => r.sponsorUserId.toLowerCase() === userId.toLowerCase());
  const userTransactions = db.transactions
    .filter(t => t.userId.toLowerCase() === userId.toLowerCase())
    .slice(-30)
    .reverse();
  const userNotifications = db.notifications
    .filter(n => n.userId.toLowerCase() === userId.toLowerCase())
    .slice(-20)
    .reverse();
  const userPayouts = db.payouts
    .filter(p => p.userId.toLowerCase() === userId.toLowerCase())
    .slice(-10)
    .reverse();

  res.json({
    success: true,
    user: userToSend,
    referrals: userReferrals,
    transactions: userTransactions,
    notifications: userNotifications,
    payouts: userPayouts,
  });
});

// 6.1 Terminate / Remote Logout Device Session
app.post('/api/user/:userId/terminate-session', (req, res) => {
  const { userId } = req.params;
  const { sessionId, terminateAllOthers, currentSessionToken } = req.body;

  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase());
  if (!requireUserSession(req, res, user)) return;

  if (!user.activeSessions) user.activeSessions = [];
  if (!Array.isArray(user.terminatedTokens)) user.terminatedTokens = [];

  const removedTokens: string[] = [];
  if (terminateAllOthers && currentSessionToken) {
    for (const s of user.activeSessions) {
      if (s.token !== currentSessionToken && s.token) removedTokens.push(s.token);
    }
    user.activeSessions = user.activeSessions.filter(s => s.token === currentSessionToken);
  } else if (sessionId) {
    for (const s of user.activeSessions) {
      if (s.sessionId === sessionId && s.token) removedTokens.push(s.token);
    }
    user.activeSessions = user.activeSessions.filter(s => s.sessionId !== sessionId);
  }

  if (removedTokens.length > 0) {
    user.terminatedTokens = Array.from(new Set([...removedTokens, ...user.terminatedTokens])).slice(0, 50);
  }

  saveDatabase(db);

  res.json({
    success: true,
    message: terminateAllOthers 
      ? 'अन्य सभी डिवाइसेस से सफलतापूर्वक लॉगआउट कर दिया गया है।'
      : 'चयनित डिवाइस से सफलतापूर्वक लॉगआउट कर दिया गया है।',
    activeSessions: user.activeSessions.map(s => ({
      ...s,
      isCurrent: s.token === currentSessionToken,
    })),
  });
});



// 7. Update User Profile with Edit History (Telegram Style + Strict Immutable Identity Lock)
app.put('/api/user/:userId', (req, res) => {
  const { userId } = req.params;
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase());
  if (!requireUserSession(req, res, user)) return;

  // Strictly reject any mutation to immutable personal identity fields
  const reqBody = req.body || {};
  const attemptingImmutableEdit =
    (reqBody.userId !== undefined && String(reqBody.userId).trim() !== user.userId) ||
    (reqBody.gamingId !== undefined && String(reqBody.gamingId).trim() !== (user.gamingId || '')) ||
    (reqBody.personalRoomId !== undefined && String(reqBody.personalRoomId).trim() !== (user.personalRoomId || user.roomAddress || '')) ||
    (reqBody.roomAddress !== undefined && String(reqBody.roomAddress).trim() !== (user.roomAddress || '')) ||
    (reqBody.sponsorId !== undefined && String(reqBody.sponsorId).trim() !== user.sponsorId) ||
    (reqBody.sponsorName !== undefined && String(reqBody.sponsorName).trim() !== user.sponsorName);

  if (attemptingImmutableEdit) {
    return res.status(403).json({
      success: false,
      code: 'IMMUTABLE_IDENTITY_LOCKED',
      message: 'Personal User ID, Personal Room ID और Sponsor ID स्थायी रूप से लॉक हैं — इन्हें एडिट या डुप्लिकेट नहीं किया जा सकता!',
    });
  }

  if (!user.editHistory) user.editHistory = [];
  const now = new Date().toISOString();

  const { 
    fullName, 
    username,
    phone, 
    email, 
    avatar, 
    coverPhoto,
    bio, 
    gender, 
    location,
    birthday,
    showEspShowOnHome,
    priceTag,
    vipTitle,
    fullAddress, 
    paymentAddress, 
    payoutUpiId, 
    password, 
    privacySettings,
    accountType,
    profileSetupCompleted,
    lastWeeklyPopupDate,
  } = req.body;

  if (username !== undefined) {
    const cleanUsername = normalizeUsername(username);
    if (cleanUsername) {
      if (!isValidUsernameFormat(cleanUsername)) {
        return res.status(400).json({
          success: false,
          code: 'INVALID_USERNAME',
          message: 'यूनिक ID/यूज़रनेम में कोई Symbol (_ - . @) उपयोग न करें — केवल 3 से 24 अक्षर (a-z और 0-9) इस्तेमाल करें।',
        });
      }
      if (isUsernameTaken(db.users, cleanUsername, user.userId)) {
        return res.status(409).json({
          success: false,
          code: 'USERNAME_TAKEN',
          message: `यूजरनेम "@${cleanUsername}" पहले से किसी दूसरे यूजर के पास है! एक ही यूजरनेम से 2 लोग नहीं हो सकते।`,
        });
      }
      if (cleanUsername !== (user.username || '')) {
        user.editHistory.push({
          date: now,
          field: 'username',
          oldValue: user.username || '',
          newValue: cleanUsername,
        });
        user.username = cleanUsername;
      }
    }
  }

  if (fullName !== undefined && fullName.trim()) {
    const cleanUpdatedName = fullName.trim().replace(/\s+/g, ' ');
    if (cleanUpdatedName !== user.fullName) {
      user.editHistory.push({
        date: now,
        field: 'fullName',
        oldValue: user.fullName || '',
        newValue: cleanUpdatedName,
      });
      user.fullName = cleanUpdatedName;
    }
  }

  if (phone !== undefined && phone.trim() && phone !== user.phone) {
    const cleanNewPhone = normalizePhoneDigits(phone) || phone.trim();
    const phoneConflict = db.users.find(
      u => u.userId !== user.userId && normalizePhoneDigits(u.phone || '') === cleanNewPhone && cleanNewPhone.length >= 10
    );
    if (phoneConflict) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_PHONE',
        message: 'यह मोबाइल नंबर पहले से किसी दूसरे यूजर के पास पंजीकृत है।',
      });
    }
    user.editHistory.push({
      date: now,
      field: 'phone',
      oldValue: user.phone || '',
      newValue: cleanNewPhone,
    });
    user.phone = cleanNewPhone;
  }

  if (email !== undefined && email.trim() && email.trim().toLowerCase() !== (user.email || '').trim().toLowerCase()) {
    const cleanNewEmail = email.trim().toLowerCase();
    const emailConflict = db.users.find(
      u => u.userId !== user.userId && (u.email || '').trim().toLowerCase() === cleanNewEmail
    );
    if (emailConflict) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_EMAIL',
        message: 'यह ईमेल पता पहले से किसी दूसरे यूजर के खाते में जुड़ा है।',
      });
    }
    user.editHistory.push({
      date: now,
      field: 'email',
      oldValue: user.email || '',
      newValue: cleanNewEmail,
    });
    user.email = cleanNewEmail;
  }

  if (avatar !== undefined && avatar !== user.avatar) {
    user.editHistory.push({
      date: now,
      field: 'avatar',
      oldValue: user.avatar ? 'Custom Photo' : 'Default Avatar',
      newValue: avatar ? 'Updated Custom Photo' : 'Removed',
    });
    user.avatar = avatar;
  }

  if (coverPhoto !== undefined && coverPhoto !== user.coverPhoto) {
    user.editHistory.push({
      date: now,
      field: 'coverPhoto',
      oldValue: user.coverPhoto ? 'Custom Cover' : 'Default Cover',
      newValue: coverPhoto ? 'Updated Cover Photo' : 'Removed',
    });
    user.coverPhoto = coverPhoto;
  }

  if (bio !== undefined && bio !== user.bio) {
    user.editHistory.push({
      date: now,
      field: 'bio',
      oldValue: user.bio || '',
      newValue: bio,
    });
    user.bio = bio;
  }

  if (gender !== undefined && gender !== user.gender) {
    user.editHistory.push({
      date: now,
      field: 'gender',
      oldValue: user.gender || '',
      newValue: gender,
    });
    user.gender = gender;
  }

  if (location !== undefined && location !== user.location) {
    user.editHistory.push({
      date: now,
      field: 'location',
      oldValue: user.location || '',
      newValue: String(location).trim().slice(0, 80),
    });
    user.location = String(location).trim().slice(0, 80);
  }

  if (birthday !== undefined && birthday !== user.birthday) {
    user.birthday = String(birthday).trim().slice(0, 32);
  }

  if (showEspShowOnHome !== undefined) {
    user.showEspShowOnHome = Boolean(showEspShowOnHome);
  }

  if (priceTag !== undefined) {
    user.priceTag = String(priceTag).trim().slice(0, 40);
  }

  if (vipTitle !== undefined) {
    user.vipTitle = String(vipTitle).trim().slice(0, 40);
  }

  if (fullAddress !== undefined && fullAddress !== user.fullAddress) {
    user.editHistory.push({
      date: now,
      field: 'fullAddress',
      oldValue: user.fullAddress || '',
      newValue: fullAddress,
    });
    user.fullAddress = fullAddress;
  }

  if (paymentAddress !== undefined && paymentAddress !== user.paymentAddress) {
    user.editHistory.push({
      date: now,
      field: 'paymentAddress',
      oldValue: user.paymentAddress || '',
      newValue: paymentAddress,
    });
    user.paymentAddress = paymentAddress;
  }

  if (payoutUpiId !== undefined && payoutUpiId !== user.payoutUpiId) {
    user.editHistory.push({
      date: now,
      field: 'payoutUpiId',
      oldValue: user.payoutUpiId || '',
      newValue: payoutUpiId,
    });
    user.payoutUpiId = payoutUpiId;
  }

  let rawChangedPassword: string | undefined;
  if (password && String(password).trim() && !isPasswordHashed(password)) {
    rawChangedPassword = String(password).trim();
    user.editHistory.push({
      date: now,
      field: 'password',
      oldValue: '******',
      newValue: '******',
    });
    user.password = hashPassword(rawChangedPassword);
  }

  if (privacySettings) {
    user.privacySettings = {
      showPhone: Boolean(privacySettings.showPhone),
      showEmail: Boolean(privacySettings.showEmail),
      showAddress: Boolean(privacySettings.showAddress),
    };
  }

  if (accountType === 'business' || accountType === 'gamer') {
    if (user.accountType !== accountType) {
      user.editHistory.push({
        date: now,
        field: 'accountType',
        oldValue: user.accountType || 'business',
        newValue: accountType,
      });
    }
    user.accountType = accountType;
  }

  if (profileSetupCompleted !== undefined) {
    user.profileSetupCompleted = Boolean(profileSetupCompleted);
  }
  if (lastWeeklyPopupDate !== undefined && String(lastWeeklyPopupDate).trim()) {
    user.lastWeeklyPopupDate = String(lastWeeklyPopupDate).trim().slice(0, 32);
  }

  if (fullName !== undefined || bio !== undefined || avatar !== undefined || coverPhoto !== undefined || username !== undefined || accountType !== undefined || profileSetupCompleted !== undefined) {
    incrementUserTaskProgress(user, 'profile_completed', 1);
  }

  (user as any).updatedAt = now;
  const sessionToken = String(req.headers['x-session-token'] || '').trim();
  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId, rawChangedPassword);
  const userToSend = sanitizeUserForClient(user, sessionToken);
  res.json({ success: true, message: 'Profile details updated successfully', user: userToSend });
});

// 8. Withdrawal Request
app.post('/api/user/:userId/withdraw', (req, res) => {
  const { userId } = req.params;
  const { amount, payoutAddress } = req.body;

  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase());
  if (!requireUserSession(req, res, user)) return;

  if (user.isFrozen) {
    return res.status(403).json({
      success: false,
      code: 'ACCOUNT_FROZEN',
      message: `🔒 आपका खाता एडमिन द्वारा फ्रीज़ किया गया है (${user.frozenReason || 'Admin Security Hold'})।`,
    });
  }

  if (user.status !== 'active') {
    return res.status(403).json({ success: false, message: 'Withdrawals are locked until your account is approved by Admin.' });
  }

  const withdrawAmount = Number(amount);
  if (isNaN(withdrawAmount) || withdrawAmount <= 0) {
    return res.status(400).json({ success: false, message: 'Invalid withdrawal amount' });
  }

  const minAmt = db.settings.minWithdrawal || 50;
  if (withdrawAmount < minAmt) {
    return res.status(400).json({ success: false, message: `Minimum withdrawal amount is ₹${minAmt}` });
  }

  if (user.balance < withdrawAmount) {
    return res.status(400).json({ success: false, message: `Insufficient balance. Available: ₹${user.balance}` });
  }

  // Hold requested funds in escrow (balance deducted); totalWithdrawn increases ONLY when Admin approves payout
  user.balance -= withdrawAmount;

  const payoutReq: PayoutRequest = {
    id: `po-${Date.now()}`,
    userId: user.userId,
    userName: user.fullName,
    userPhone: user.phone,
    amount: withdrawAmount,
    payoutAddress: payoutAddress || user.payoutUpiId || user.paymentAddress,
    status: 'pending',
    requestDate: new Date().toISOString().split('T')[0],
  };

  db.payouts.push(payoutReq);

  db.transactions.push({
    id: `tx-${Date.now()}-wth`,
    userId: user.userId,
    amount: -withdrawAmount,
    type: 'withdrawal',
    description: `Withdrawal Request to UPI ${payoutReq.payoutAddress}`,
    date: new Date().toISOString(),
    status: 'pending',
    referenceId: payoutReq.id,
  });

  saveDatabase(db);

  res.json({
    success: true,
    message: 'Withdrawal request submitted successfully! UPI transfer will be credited shortly.',
    payout: payoutReq,
    user: sanitizeUserForRequest(user, req),
  });
});

// 9. AI Chatbot
app.post('/api/chat', (req, res) => {
  const { message } = req.body;
  const userMsg = (message || '').toLowerCase().trim();

  let reply = '';
  let options: string[] = [];

  if (userMsg.includes('esp') || userMsg.includes('iois') || userMsg.includes('kya hai') || userMsg.includes('what is')) {
    reply = `**EARNING SYSTEM PLATFORM (ESP)** एक आधुनिक सोशल मीडिया नेटवर्किंग एवं AI-असिस्टेड वर्क-फ्रॉम-होम अर्निंग प्लेटफॉर्म है। इसके माध्यम से लोग अपने मोबाइल फोन से EMO, MMO, MOM, NWI (ऑटो पूल) और Refer & Earn जैसी 10 सर्विसेज द्वारा प्रतिदिन ₹500 से ₹2,000 तक कमा सकते हैं।`;
    options = ['जॉइनिंग चार्ज कितना है?', '10 सर्विसेज कौन सी हैं?', 'पेमेंट कैसे मिलता है?'];
  } else if (userMsg.includes('₹10') || userMsg.includes('charge') || userMsg.includes('fee') || userMsg.includes('kitna') || userMsg.includes('plan')) {
    reply = `ESP में जॉइनिंग मात्र **₹10** से शुरू होती है! आप ₹10, ₹50, ₹100, ₹250, ₹500 या ₹1000 में से कोई भी सर्विस प्लान चुन सकते हैं। प्रत्येक प्लान के साथ आपका आधिकारिक Roll Number जारी होता है और एडमिन अप्रूवल के बाद वेरिफाइड डिजिटल आईडी कार्ड डाउनलोड के लिए उपलब्ध होता है।`;
    options = ['रजिस्ट्रेशन कैसे करें?', 'QR पेमेंट कैसे करें?', 'NWI ऑटो पूल क्या है?'];
  } else if (userMsg.includes('service') || userMsg.includes('सेवाएं') || userMsg.includes('10')) {
    reply = `ESP के अंतर्गत 10 मुख्य सेवाएं आती हैं:\n1️⃣ EARN MONEY ONLINE (EMO)\n2️⃣ MAKE MONEY ONLINE (MMO)\n3️⃣ MAKE ONLINE MONEY (MOM)\n4️⃣ ONLINE EARNING SYSTEM (OES)\n5️⃣ MONEY MAKING SYSTEM (MMS)\n6️⃣ NON WORKING INCOME (NWI - ऑटो पूल)\n7️⃣ SELF WORKING INCOME (SWI)\n8️⃣ TEAM WORKING INCOME (TWI)\n9️⃣ PROMOTE & EARN\n🔟 REFER & EARN (50% तक कमीशन)`;
    options = ['NWI नॉन-वर्किंग इनकम क्या है?', 'रेफरल कमीशन कितना है?'];
  } else if (userMsg.includes('approve') || userMsg.includes('reject') || userMsg.includes('approval') || userMsg.includes('active')) {
    reply = `फेक यूजर्स को रोकने के लिए ESP में सख्त अप्रूवल सिस्टम है। जब आप पेमेंट का 12 अंकों का UTR नंबर डालकर रजिस्टर करते हैं, तो एडमिन आपके पेमेंट प्रूफ का सत्यापन करके आपका अकाउंट अप्रूव करता है। अप्रूव होने के बाद ही आपका ओरिजिनल डिजिटल आईडी कार्ड डाउनलोड करने के लिए अनलॉक होता है।`;
    options = ['आईडी कार्ड कब डाउनलोड होगा?', 'पेमेंट UTR कैसे चेक करें?'];
  } else if (userMsg.includes('payment') || userMsg.includes('upi') || userMsg.includes('qr') || userMsg.includes('पेमेंट')) {
    reply = `ESP में रजिस्ट्रेशन व अपग्रेड चेकआउट स्क्रीन पर आधिकारिक पेमेंट QR कोड उपलब्ध रहता है। आप Google Pay, PhonePe, Paytm या BHIM से QR कोड स्कैन करके पेमेंट कर सकते हैं। पेमेंट के बाद 12 अंकों का UTR नंबर फॉर्म में दर्ज करना आवश्यक है।`;
    options = ['निकासी (Withdrawal) का नियम?', 'आईडी कार्ड कब मिलेगा?'];
  } else if (userMsg.includes('withdraw') || userMsg.includes('nikasi') || userMsg.includes('पैसे कैसे निकाले') || userMsg.includes('payout')) {
    reply = `आप अपने डैशबोर्ड के 'Wallet' सेक्शन से न्यूनतम **₹${db.settings.minWithdrawal}** होते ही अपने UPI ID (Google Pay / PhonePe) में सीधे निकासी का अनुरोध कर सकते हैं। ट्रांसफर तुरंत प्रोसेस किया जाता है।`;
    options = ['रेफरल लिंक कहाँ मिलेगा?', 'आईडी कार्ड कैसे डाउनलोड करें?'];
  } else {
    reply = `नमस्ते! मैं IOIS & ESP का AI असिस्टेंट हूँ। मैं EARNING SYSTEM PLATFORM की योजनाओं, 10 सर्विसेज, ₹10 से जॉइनिंग, QR पेमेंट चेकआउट, डिजिटल आईडी कार्ड और विथड्रॉल के बारे में आपकी पूरी सहायता कर सकता हूँ।`;
    options = ['ESP क्या है?', '₹10 से शुरुआत कैसे करें?', 'NWI ऑटो पूल क्या है?', 'पैसे कैसे निकाले?'];
  }

  res.json({
    success: true,
    reply,
    options,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  });
});

// 10. Admin Endpoints with Approval & Rejection System
app.get('/api/admin/overview', async (req, res) => {
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Invalid Admin Security Key' });
  }

  const passedAdminPassword = extractAdminPassword(req);
  const passedAdminId = extractAdminId(req);
  if (passedAdminPassword && verifyAdminAccountCredentials(passedAdminId || undefined, passedAdminPassword).ok) {
    setActiveAdminDirPassword(passedAdminPassword);
  }

  try {
    await ensureServerIntakeRsaKeys(db);
    const pulled = await pullSealedRegistrationsIntoDb(db);
    if (pulled.imported > 0) {
      migratePlaintextPasswords(db);
      ensureUniqueIdentityIntegrity(db);
      for (const u of pulled.users) {
        if (u?.userId) scheduleUserFirestoreSync(db, u.userId);
      }
    }
  } catch {
    // non-fatal cloud intake pull
  }

  getOrCreateRooms(db);
  saveDatabase(db);
  void syncAdminDirectorySnapshot(db).catch(() => {});

  const totalUsers = db.users.length;
  const activeUsers = db.users.filter(u => u.status === 'active').length;
  const pendingUsers = db.users.filter(u => u.status === 'pending').length;
  const rejectedUsers = db.users.filter(u => u.status === 'rejected').length;
  const totalVolume = db.users.filter(u => u.status === 'active').reduce((acc, u) => acc + (u.joiningFee || 0), 0);
  const totalPaidOut = db.payouts.filter(p => p.status === 'approved').reduce((acc, p) => acc + p.amount, 0);
  const pendingPayouts = db.payouts.filter(p => p.status === 'pending');

  const pendingCoinRechargesCount = (db.coinRecharges || []).filter(r => r.status === 'pending').length;

  res.json({
    success: true,
    stats: {
      totalUsers,
      activeUsers,
      pendingUsers,
      rejectedUsers,
      totalVolume,
      totalPaidOut,
      pendingPayoutsCount: pendingPayouts.length,
      pendingCoinRechargesCount,
      totalReferrals: db.referrals.length,
      activeServicesCount: db.services.filter(s => s.active).length,
    },
    users: db.users.slice().reverse().map(u => sanitizeUserForClient(u)),
    payouts: db.payouts.slice().reverse(),
    coinRecharges: (db.coinRecharges || []).slice(),
    contactMessages: (db.contactMessages || []).slice(),
    adminNotifications: (db.notifications || []).filter(n => n.userId === 'EMO-MOM-MMO').slice(0, 50),
    coinTransactions: (db.coinTransactions || []).slice(0, 500),
    giftHistory: (db.giftHistory || []).slice(0, 500),
    gamePlayHistory: (db.gamePlayHistory || []).slice(0, 500),
    rooms: getOrCreateRooms(db),
    services: db.services,
    settings: db.settings,
  });
});

// 10b. Import & Merge Cross-Origin Registrations (playesp.github.io / Firestore / Local Backup) cleanly without deleting or duplicating IDs
app.post('/api/admin/import-cloud-users', (req, res) => {
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Invalid Admin Security Key' });
  }

  const incoming = Array.isArray(req.body?.users) ? req.body.users : [];
  const incomingUpgrades = Array.isArray(req.body?.upgrades) ? req.body.upgrades : [];
  let importedCount = 0;
  let updatedCount = 0;

  for (const raw of incoming) {
    if (!raw || (!raw.userId && !raw.phone && !raw.email)) continue;
    const rawUserId = String(raw.userId || '').trim();
    const rawPhone = normalizePhoneDigits(raw.phone || '') || String(raw.phone || '').trim();
    const rawEmail = String(raw.email || '').trim().toLowerCase();

    const existingUser = db.users.find(
      u =>
        (rawUserId && u.userId.toLowerCase() === rawUserId.toLowerCase()) ||
        (rawPhone && normalizePhoneDigits(u.phone) === rawPhone && rawPhone.length >= 10) ||
        (rawEmail && rawEmail.includes('@') && (u.email || '').trim().toLowerCase() === rawEmail)
    );

    if (existingUser) {
      let touched = false;
      const incomingTime = Date.parse(String(raw.updatedAt || raw.lastLogin || raw.createdAt || '')) || 0;
      const localTime = Date.parse(String((existingUser as any).updatedAt || existingUser.lastLogin || existingUser.createdAt || '')) || 0;
      const incomingIsNewer = incomingTime > localTime;

      const fillIfMissing = (key: keyof UserProfile, maxLen = 300) => {
        const val = typeof raw[key] === 'string' ? String(raw[key]).trim() : '';
        const cur = typeof (existingUser as any)[key] === 'string' ? String((existingUser as any)[key]).trim() : '';
        if (val && (!cur || (incomingIsNewer && val !== cur))) {
          (existingUser as any)[key] = maxLen > 0 ? val.slice(0, maxLen) : val;
          touched = true;
        }
      };

      fillIfMissing('registeredFromHost', 128);
      fillIfMissing('fullAddress', 300);
      fillIfMissing('paymentAddress', 120);
      fillIfMissing('payoutUpiId', 120);
      if (typeof raw.password === 'string' && raw.password.trim() && !existingUser.password) {
        existingUser.password = isPasswordHashed(raw.password.trim())
          ? raw.password.trim()
          : hashPassword(raw.password.trim());
        touched = true;
      }
      fillIfMissing('swiAppLink', 300);
      fillIfMissing('swiAppNote', 300);

      if (raw.paymentScreenshot && (!existingUser.paymentScreenshot || (incomingIsNewer && String(raw.paymentScreenshot).startsWith('data:image/')))) {
        existingUser.paymentScreenshot = String(raw.paymentScreenshot);
        touched = true;
      }
      if (raw.paymentUtr && (!existingUser.paymentUtr || existingUser.paymentUtr === 'CLOUD_SYNC' || existingUser.paymentUtr === 'FREE_GAMING_USER')) {
        existingUser.paymentUtr = String(raw.paymentUtr).slice(0, 80);
        touched = true;
      }
      if ((!existingUser.email || existingUser.email.endsWith('@espgaming.club')) && rawEmail && rawEmail.includes('@') && !rawEmail.endsWith('@espgaming.club')) {
        existingUser.email = rawEmail;
        touched = true;
      }
      if ((!existingUser.phone || existingUser.phone === '0000000000') && rawPhone && rawPhone.length >= 10) {
        existingUser.phone = rawPhone;
        touched = true;
      }
      if (raw.chosenServiceCode && (!existingUser.chosenServiceCode || (existingUser.accountType === 'gamer' && raw.accountType === 'business'))) {
        existingUser.chosenServiceCode = String(raw.chosenServiceCode).slice(0, 24);
        if (raw.chosenServiceName) existingUser.chosenServiceName = String(raw.chosenServiceName).slice(0, 120);
        touched = true;
      }
      if (Number(raw.joiningFee) > (Number(existingUser.joiningFee) || 0)) {
        existingUser.joiningFee = Number(raw.joiningFee);
        touched = true;
      }
      if (raw.accountType === 'business' && existingUser.accountType === 'gamer') {
        existingUser.accountType = 'business';
        touched = true;
      }
      if (incomingIsNewer && (raw.status === 'active' || raw.status === 'pending' || raw.status === 'rejected') && existingUser.status !== raw.status) {
        existingUser.status = raw.status;
        touched = true;
      }
      if (incomingIsNewer) {
        const numFields: Array<keyof UserProfile> = [
          'coins', 'balance', 'totalEarnings', 'referralEarnings', 'promoEarnings', 'totalWithdrawn', 'charms', 'gameXp',
        ];
        for (const fk of numFields) {
          if (typeof raw[fk] === 'number' && Number.isFinite(raw[fk]) && Number(raw[fk]) !== Number((existingUser as any)[fk] || 0)) {
            (existingUser as any)[fk] = Math.max(0, Number(raw[fk]));
            touched = true;
          }
        }
        if (typeof raw.gameLevel === 'number' && Number.isFinite(raw.gameLevel) && Number(raw.gameLevel) >= 1 && Number(raw.gameLevel) !== Number(existingUser.gameLevel || 1)) {
          existingUser.gameLevel = Number(raw.gameLevel);
          touched = true;
        }
        if (raw.vipTier && raw.vipTier !== existingUser.vipTier) {
          existingUser.vipTier = raw.vipTier;
          touched = true;
        }
        if (raw.vipTitle !== undefined && raw.vipTitle !== existingUser.vipTitle) {
          existingUser.vipTitle = String(raw.vipTitle || '');
          touched = true;
        }
        if (raw.frameType && raw.frameType !== existingUser.frameType) {
          existingUser.frameType = String(raw.frameType);
          if (!Array.isArray(existingUser.unlockedFrames)) existingUser.unlockedFrames = ['standard'];
          if (!existingUser.unlockedFrames.includes(existingUser.frameType)) {
            existingUser.unlockedFrames.push(existingUser.frameType);
          }
          touched = true;
        }
        if (typeof raw.isVipRoom === 'boolean' && raw.isVipRoom !== existingUser.isVipRoom) {
          existingUser.isVipRoom = raw.isVipRoom;
          touched = true;
        }
        if (raw.vipRoomLabel !== undefined && raw.vipRoomLabel !== existingUser.vipRoomLabel) {
          existingUser.vipRoomLabel = String(raw.vipRoomLabel || '');
          touched = true;
        }
        if (raw.roomAddress && /^\d{3,10}$/.test(String(raw.roomAddress)) && String(raw.roomAddress) !== String(existingUser.roomAddress || '')) {
          existingUser.roomAddress = String(raw.roomAddress);
          existingUser.personalRoomId = String(raw.roomAddress);
          touched = true;
        }
        if (raw.chosenServiceCode && raw.chosenServiceCode !== existingUser.chosenServiceCode) {
          existingUser.chosenServiceCode = String(raw.chosenServiceCode).slice(0, 24);
          if (raw.chosenServiceName) existingUser.chosenServiceName = String(raw.chosenServiceName).slice(0, 120);
          touched = true;
        }
        if (raw.verifiedAt && raw.verifiedAt !== existingUser.verifiedAt) {
          existingUser.verifiedAt = String(raw.verifiedAt);
          touched = true;
        }
        if (raw.rejectionReason !== undefined && raw.rejectionReason !== (existingUser as any).rejectionReason) {
          (existingUser as any).rejectionReason = String(raw.rejectionReason || '');
          touched = true;
        }
        if (raw.rejectedAt !== undefined && raw.rejectedAt !== (existingUser as any).rejectedAt) {
          (existingUser as any).rejectedAt = String(raw.rejectedAt || '');
          touched = true;
        }
        (existingUser as any).updatedAt = String(raw.updatedAt || new Date().toISOString());
      }
      if (raw.workspaceState && typeof raw.workspaceState === 'object') {
        const wsIn = Date.parse(String(raw.workspaceState.updatedAt || '')) || 0;
        const wsCur = Date.parse(String(existingUser.workspaceState?.updatedAt || '')) || 0;
        if (wsIn > wsCur) {
          existingUser.workspaceState = raw.workspaceState;
          touched = true;
        }
      }
      if (touched) updatedCount++;
      continue;
    }

    const cleanName = String(raw.fullName || 'ESP Member').trim().replace(/\s+/g, ' ');
    const isGamer = raw.accountType === 'gamer';
    const fee = isGamer ? 0 : Math.max(0, Number(raw.joiningFee) || 10);
    const serviceObj = isGamer
      ? { code: raw.chosenServiceCode || 'GAME', name: raw.chosenServiceName || 'ESP GAMING & VOICE CLUB' }
      : db.services.find(s => s.code === raw.chosenServiceCode) || {
          code: raw.chosenServiceCode || 'EMO',
          name: raw.chosenServiceName || 'EARN MONEY ONLINE',
        };

    // Preserve incoming userId if unique, else mint non-colliding unique ID
    const userIdTaken =
      !rawUserId ||
      db.users.some(u => u.userId.toLowerCase() === rawUserId.toLowerCase());
    const finalUserId = userIdTaken
      ? isGamer
        ? generateUniqueGamerUserId(cleanName)
        : generateUniqueUserId(cleanName, serviceObj.code)
      : rawUserId;

    let finalGamingId = String(raw.gamingId || '').trim() || (isGamer ? finalUserId : generateUniqueGamerUserId(cleanName));
    if (!isGamer && finalGamingId.toLowerCase() === finalUserId.toLowerCase()) {
      finalGamingId = `${finalGamingId}G`;
    }

    const rawUname = normalizeUsername(raw.username || '');
    const finalUsername =
      rawUname && isValidUsernameFormat(rawUname) && !isUsernameTaken(db.users, rawUname)
        ? rawUname
        : generateUniqueDefaultUsername(cleanName, finalUserId, finalGamingId);

    const candidateRoom = String(raw.personalRoomId || raw.roomAddress || '').trim();
    const roomTaken =
      !candidateRoom ||
      db.users.some(u => (u.personalRoomId || u.roomAddress) === candidateRoom) ||
      (db.customVoiceRooms || []).some((r: any) => r.roomAddress === candidateRoom);
    const finalRoomAddress = roomTaken
      ? generateUniqueRoomId(cleanName, db.users, db.customVoiceRooms || [])
      : candidateRoom;

    const sp = findUserBySponsorRef(db.users, raw.sponsorId || db.settings.ownerSponsorId);
    const resolvedSponsorId = sp ? sp.userId : (String(raw.sponsorId || '').trim() || db.settings.ownerSponsorId);
    const resolvedSponsorName = sp ? sp.fullName : (String(raw.sponsorName || '').trim() || db.settings.ownerName);

    const importedUser: UserProfile = {
      id: String(raw.id || `usr-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`),
      userId: finalUserId,
      gamingId: finalGamingId,
      username: finalUsername,
      fullName: cleanName,
      phone: rawPhone || '0000000000',
      email: rawEmail || `${finalUserId.toLowerCase()}@espgaming.club`,
      fullAddress: String(raw.fullAddress || ''),
      paymentAddress: String(raw.paymentAddress || ''),
      payoutUpiId: String(raw.payoutUpiId || raw.paymentAddress || ''),
      password: (() => {
        const rp = String(raw.password || '').trim();
        if (!rp) return hashPassword(crypto.randomBytes(12).toString('hex'));
        return isPasswordHashed(rp) ? rp : hashPassword(rp);
      })(),
      profileSetupCompleted: typeof raw.profileSetupCompleted === 'boolean' ? raw.profileSetupCompleted : true,
      sponsorId: resolvedSponsorId,
      sponsorName: resolvedSponsorName,
      chosenServiceCode: serviceObj.code,
      chosenServiceName: serviceObj.name,
      joiningFee: fee,
      joiningDate: String(raw.joiningDate || (raw.createdAt ? String(raw.createdAt).split('T')[0] : new Date().toISOString().split('T')[0])),
      paymentUtr: String(raw.paymentUtr || (isGamer ? 'FREE_GAMING_USER' : 'CLOUD_SYNC')),
      paymentScreenshot: String(raw.paymentScreenshot || ''),
      status: raw.status === 'active' || raw.status === 'rejected' ? raw.status : isGamer ? 'active' : 'pending',
      accountType: isGamer ? 'gamer' : 'business',
      balance: Math.max(0, Number(raw.balance) || 0),
      totalEarnings: Math.max(0, Number(raw.totalEarnings) || 0),
      referralEarnings: Math.max(0, Number(raw.referralEarnings) || 0),
      promoEarnings: Math.max(0, Number(raw.promoEarnings) || 0),
      totalWithdrawn: Math.max(0, Number(raw.totalWithdrawn) || 0),
      coins: Math.max(0, Number(raw.coins) || 0),
      charms: Math.max(0, Number(raw.charms) || 0),
      gameLevel: Math.max(1, Number(raw.gameLevel) || 1),
      gameXp: Math.max(0, Number(raw.gameXp) || 0),
      vipTier: raw.vipTier === 'silver' || raw.vipTier === 'gold' || raw.vipTier === 'diamond' ? raw.vipTier : 'none',
      vipTitle: String(raw.vipTitle || ''),
      unlockedFrames: Array.isArray(raw.unlockedFrames) && raw.unlockedFrames.length > 0 ? raw.unlockedFrames : ['standard'],
      frameType: String(raw.frameType || 'standard'),
      unlockedRooms: Array.isArray(raw.unlockedRooms) && raw.unlockedRooms.length > 0 ? raw.unlockedRooms : ['default_dark'],
      roomTheme: String(raw.roomTheme || 'default_dark'),
      isVipRoom: Boolean(raw.isVipRoom),
      vipRoomLabel: raw.vipRoomLabel ? String(raw.vipRoomLabel) : '',
      swiAppLink: raw.swiAppLink ? String(raw.swiAppLink) : undefined,
      swiAppNote: raw.swiAppNote ? String(raw.swiAppNote) : undefined,
      verifiedAt: raw.verifiedAt ? String(raw.verifiedAt) : undefined,
      taskProgress: {},
      taskProgressDate: getTodayDateString(),
      claimedTaskIds: [],
      claimedChestMilestones: [],
      tasksCompletedCount: 0,
      roomAddress: finalRoomAddress,
      personalRoomId: finalRoomAddress,
      followedRooms: [],
      houseName: `House of ${cleanName.split(' ')[0]}`,
      clanName: String(raw.clanName || 'Royal Warriors ESP'),
      clanRole: 'Member',
      loginStreak: Math.max(0, Number(raw.loginStreak) || 0),
      claimedDays: Array.isArray(raw.claimedDays) ? raw.claimedDays : [],
      friendsCount: 0,
      visitorCount: 0,
      privacySettings: { showPhone: false, showEmail: false, showAddress: false },
      activeSessions: [],
      terminatedTokens: [],
      initialFormData: {
        fullName: cleanName,
        phone: rawPhone || '0000000000',
        email: rawEmail || `${finalUserId.toLowerCase()}@espgaming.club`,
        fullAddress: String(raw.fullAddress || ''),
        paymentAddress: String(raw.paymentAddress || ''),
        chosenServiceCode: serviceObj.code,
        joiningFee: fee,
        joiningDate: String(raw.joiningDate || new Date().toISOString().split('T')[0]),
        paymentUtr: String(raw.paymentUtr || (isGamer ? 'FREE_GAMING_USER' : 'CLOUD_SYNC')),
        paymentScreenshot: String(raw.paymentScreenshot || ''),
      },
      editHistory: [],
      role: 'member',
      totalGamesPlayed: Math.max(0, Number(raw.totalGamesPlayed) || 0),
      totalGamesWon: Math.max(0, Number(raw.totalGamesWon) || 0),
      totalGamesLost: Math.max(0, Number(raw.totalGamesLost) || 0),
      totalCoinsWon: Math.max(0, Number(raw.totalCoinsWon) || 0),
      totalCoinsSpent: Math.max(0, Number(raw.totalCoinsSpent) || 0),
      isFrozen: Boolean(raw.isFrozen),
      frozenReason: raw.frozenReason ? String(raw.frozenReason) : undefined,
      frozenAt: raw.frozenAt ? String(raw.frozenAt) : undefined,
      joinedRooms: Array.isArray(raw.joinedRooms) ? raw.joinedRooms.slice(0, 40) : [],
      registeredFromHost: String(raw.registeredFromHost || 'playesp.github.io').slice(0, 128),
      createdAt: String(raw.createdAt || new Date().toISOString()),
      lastLogin: String(raw.lastLogin || raw.createdAt || new Date().toISOString()),
      updatedAt: String(raw.updatedAt || raw.createdAt || new Date().toISOString()),
    } as any;

    db.users.push(importedUser);
    ensurePersonalRoomForUser(db, importedUser);
    importedCount++;
  }

  const mergeQueueById = (targetArr: any[], incomingArr: any[], resolvedStatuses: string[]) => {
    for (const item of incomingArr) {
      if (!item || !item.id) continue;
      const idx = targetArr.findIndex(x => x.id === item.id);
      if (idx === -1) {
        targetArr.unshift(item);
        updatedCount++;
      } else {
        const cur = targetArr[idx];
        const curResolved = resolvedStatuses.includes(String(cur.status || ''));
        const inResolved = resolvedStatuses.includes(String(item.status || ''));
        const inTs = Date.parse(String(item.updatedAt || item.processedDate || item.processedAt || item.fulfilledAt || item.resolvedAt || '')) || 0;
        const curTs = Date.parse(String(cur.updatedAt || cur.processedDate || cur.processedAt || cur.fulfilledAt || cur.resolvedAt || '')) || 0;
        if ((!curResolved && inResolved) || (inTs > curTs)) {
          targetArr[idx] = { ...cur, ...item };
          updatedCount++;
        }
      }
    }
  };

  if (incomingUpgrades.length > 0) {
    if (!Array.isArray(db.planUpgrades)) db.planUpgrades = [];
    mergeQueueById(db.planUpgrades, incomingUpgrades, ['approved', 'rejected']);
  }
  if (Array.isArray(req.body?.payouts) && req.body.payouts.length > 0) {
    if (!Array.isArray(db.payouts)) db.payouts = [];
    mergeQueueById(db.payouts, req.body.payouts, ['approved', 'rejected']);
  }
  if (Array.isArray(req.body?.coinRecharges) && req.body.coinRecharges.length > 0) {
    if (!Array.isArray(db.coinRecharges)) db.coinRecharges = [];
    mergeQueueById(db.coinRecharges, req.body.coinRecharges, ['approved', 'rejected']);
  }
  if (Array.isArray(req.body?.giftCardRedemptions) && req.body.giftCardRedemptions.length > 0) {
    if (!Array.isArray(db.giftCardRedemptions)) db.giftCardRedemptions = [];
    mergeQueueById(db.giftCardRedemptions, req.body.giftCardRedemptions, ['fulfilled', 'rejected']);
  }
  if (Array.isArray(req.body?.complaints) && req.body.complaints.length > 0) {
    if (!Array.isArray(db.complaints)) db.complaints = [];
    mergeQueueById(db.complaints, req.body.complaints, ['resolved', 'rejected']);
  }
  if (Array.isArray(req.body?.contactMessages) && req.body.contactMessages.length > 0) {
    if (!Array.isArray(db.contactMessages)) db.contactMessages = [];
    mergeQueueById(db.contactMessages, req.body.contactMessages, ['replied', 'read']);
  }
  if (Array.isArray(req.body?.referrals) && req.body.referrals.length > 0) {
    if (!Array.isArray(db.referrals)) db.referrals = [];
    mergeQueueById(db.referrals, req.body.referrals, ['credited', 'rejected']);
  }
  if (req.body?.settings && typeof req.body.settings === 'object') {
    db.settings = { ...db.settings, ...req.body.settings };
    updatedCount++;
  }
  if (Array.isArray(req.body?.services) && req.body.services.length > 0) {
    db.services = req.body.services;
    updatedCount++;
  }
  if (Array.isArray(req.body?.homeSliderPhotos)) {
    db.homeSliderPhotos = req.body.homeSliderPhotos.slice(0, 7);
    db.settings = { ...db.settings, homeSliderPhotos: db.homeSliderPhotos };
    updatedCount++;
  }

  if (importedCount > 0 || updatedCount > 0) {
    saveDatabase(db);
    void syncAllDatabaseToFirestore(db).catch(() => {});
  }

  res.json({
    success: true,
    importedCount,
    updatedCount,
    totalUsers: db.users.length,
    users: db.users.slice().reverse(),
  });
});

app.get('/api/admin/user/:userId/full-audit', (req, res) => {
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  const { userId } = req.params;
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase());
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }

  const downline = db.referrals.filter(r => r.sponsorUserId.toLowerCase() === userId.toLowerCase());
  const userTx = db.transactions.filter(t => t.userId.toLowerCase() === userId.toLowerCase());
  const userPo = db.payouts.filter(p => p.userId.toLowerCase() === userId.toLowerCase());
  const bundle = buildUserCompleteBundle(db, user);

  res.json({
    success: true,
    user: sanitizeUserForClient(user),
    initialFormData: user.initialFormData || null,
    editHistory: user.editHistory || [],
    downline,
    transactions: userTx,
    payouts: userPo,
    coinTransactions: bundle.coinTransactions,
    giftHistory: bundle.giftHistory,
    gamePlayHistory: bundle.gamePlayHistory,
    joinedRooms: bundle.joinedRooms,
    gamingSummary: bundle.gamingSummary,
  });
});

// Admin Approve or Reject User
app.post('/api/admin/users/:userId/status', (req, res) => {
  const { userId } = req.params;
  const { status, rejectionReason } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase());
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }

  const prevStatus = user.status;
  user.status = status;

  if (status === 'active') {
    user.verifiedAt = new Date().toISOString();
    (user as any).rejectionReason = '';
    (user as any).rejectedAt = '';

    // Auto-attach global SWI 3.3% app link if admin configured default link and user is on SWI
    if (user.chosenServiceCode === 'SWI' && !user.swiAppLink && db.settings.swiSpecialAppLink) {
      user.swiAppLink = db.settings.swiSpecialAppLink;
      user.swiAppSharedAt = new Date().toISOString();
      user.swiAppNote = 'वेरिफिकेशन पूरा होने पर आपका 3.3% स्पेशल रिचार्ज ऐप लिंक सक्रिय कर दिया गया है।';
    }

    // Credit Level-1 sponsor commission & Multi-Level upline distribution (EMO Fast, OES, MMS)
    const pendingRef = db.referrals.find(r => r.downlineUserId === user.userId && r.status === 'pending');
    if (pendingRef) {
      pendingRef.status = 'credited';
      const sponsor = db.users.find(u => u.userId === pendingRef.sponsorUserId);
      if (sponsor) {
        sponsor.balance += pendingRef.commissionAmount;
        sponsor.totalEarnings += pendingRef.commissionAmount;
        sponsor.referralEarnings += pendingRef.commissionAmount;

        db.transactions.push({
          id: `tx-${Date.now()}-ref-cred`,
          userId: sponsor.userId,
          amount: pendingRef.commissionAmount,
          type: 'referral_credit',
          description: `Direct Referral Reward (${user.fullName} • ${user.chosenServiceCode} ₹${user.joiningFee})`,
          date: new Date().toISOString(),
          status: 'completed',
          referenceId: pendingRef.id,
        });

        db.notifications.push({
          id: `notif-${Date.now()}-sp-appr`,
          userId: sponsor.userId,
          title: '💰 Referral Commission Credited!',
          message: `₹${pendingRef.commissionAmount} credited! Member ${user.fullName} (${user.userId}) verified (${user.chosenServiceCode} ₹${user.joiningFee}).`,
          date: new Date().toISOString(),
          read: false,
          type: 'referral',
        });

        // Multi-Level Upline Overrides (Levels 2 to 5)
        let extraLevelPercents: number[] = [];
        if (user.chosenServiceCode === 'OES') {
          extraLevelPercents = [12, 8, 5, 5]; // L2: 12%, L3: 8%, L4: 5%, L5: 5% (with 40% L1 = 70%)
        } else if (user.chosenServiceCode === 'MMS') {
          extraLevelPercents = [8, 5, 4, 3]; // L2: 8%, L3: 5%, L4: 4%, L5: 3% (with 50% L1 = 70%)
        } else if (user.chosenServiceCode === 'EMO' && (user.joiningFee || 0) >= 100) {
          extraLevelPercents = [15, 10]; // L2: 15%, L3: 10%
        }

        const visitedIds = new Set<string>([user.userId.toLowerCase(), sponsor.userId.toLowerCase()]);
        let currentDownlineSponsor = sponsor;
        for (let idx = 0; idx < extraLevelPercents.length; idx++) {
          const nextSponsorId = (currentDownlineSponsor.sponsorId || '').trim();
          if (!nextSponsorId || nextSponsorId === 'FOUNDER' || visitedIds.has(nextSponsorId.toLowerCase())) break;
          const upline = db.users.find(u => u.userId.toLowerCase() === nextSponsorId.toLowerCase() && u.status === 'active');
          if (!upline) break;
          visitedIds.add(upline.userId.toLowerCase());

          const lvlNum = idx + 2;
          const lvlAmt = Math.round(((user.joiningFee || 0) * extraLevelPercents[idx]) / 100);
          if (lvlAmt > 0) {
            upline.balance += lvlAmt;
            upline.totalEarnings += lvlAmt;
            upline.referralEarnings += lvlAmt;
            db.transactions.push({
              id: `tx-${Date.now()}-l${lvlNum}-${idx}`,
              userId: upline.userId,
              amount: lvlAmt,
              type: 'level_income',
              description: `Level-${lvlNum} Team Commission (${extraLevelPercents[idx]}%) from ${user.fullName} (${user.chosenServiceCode} ₹${user.joiningFee})`,
              date: new Date().toISOString(),
              status: 'completed',
              referenceId: pendingRef.id,
            });
            db.notifications.push({
              id: `notif-${Date.now()}-l${lvlNum}-${idx}`,
              userId: upline.userId,
              title: `🌐 Level-${lvlNum} टीम इनकम प्राप्त!`,
              message: `आपकी लेवल-${lvlNum} टीम में ${user.fullName} (${user.chosenServiceCode} ₹${user.joiningFee}) के जुड़ने पर ₹${lvlAmt} वॉलेट में जोड़े गए।`,
              date: new Date().toISOString(),
              read: false,
              type: 'referral',
            });
          }
          currentDownlineSponsor = upline;
        }
      }
    }

    // Notify User that they are verified and can download their ID Card!
    db.notifications.push({
      id: `notif-${Date.now()}-user-act`,
      userId: user.userId,
      title: '🎉 Account Approved & ID Card Unlocked!',
      message: `Congratulations ${user.fullName}! Your payment and account have been verified by Admin. Your Official Digital ID Card is now active and ready to download.${user.swiAppLink ? ' आपका Special 3.3% Recharge App Link भी डैशबोर्ड में जोड़ दिया गया है।' : ''}`,
      date: new Date().toISOString(),
      read: false,
      type: 'system',
    });
  } else if (status === 'rejected') {
    const cleanReason = String(
      rejectionReason ||
        'आपके द्वारा अपलोड किया गया पेमेंट UTR / स्क्रीनशॉट सत्यापित नहीं हो सका। कृपया सही विवरण के साथ एडमिन से संपर्क करें।'
    )
      .trim()
      .slice(0, 500);
    (user as any).rejectionReason = cleanReason;
    (user as any).rejectedAt = new Date().toISOString();
    db.notifications.push({
      id: `notif-${Date.now()}-user-rej`,
      userId: user.userId,
      title: '❌ Registration Rejected (अस्वीकृत कारण देखें)',
      message: `कारण: ${cleanReason} | सहायता के लिए डैशबोर्ड हेल्पडेस्क टिकट या इन-ऐप सपोर्ट से संपर्क करें।`,
      date: new Date().toISOString(),
      read: false,
      type: 'system',
    });
  }

  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId);

  res.json({
    success: true,
    message: `User status changed from ${prevStatus} to ${status}.`,
    user: sanitizeUserForClient(user),
  });
});

// Admin Share Special 3.3% Recharge App Link (SWI ₹300 Plan & Verified SWI Users)
app.post('/api/admin/users/:userId/share-swi-app', (req, res) => {
  const { userId } = req.params;
  const { swiAppLink, swiAppNote } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized: Invalid Admin Security Key' });
  }
  if (!swiAppLink || !String(swiAppLink).trim()) {
    return res.status(400).json({ success: false, message: 'कृपया वैध ऐप लिंक (App URL / Download Link) दर्ज करें' });
  }

  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase());
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }

  user.swiAppLink = String(swiAppLink).trim();
  user.swiAppSharedAt = new Date().toISOString();
  user.swiAppNote = swiAppNote ? String(swiAppNote).trim() : '3.3% कमीशन स्पेशल रिचार्ज ऐप लिंक (Admin Verified)';

  db.notifications.unshift({
    id: `notif-swi-${Date.now()}`,
    userId: user.userId,
    title: '📲 आपका 3.3% स्पेशल रिचार्ज ऐप लिंक आ गया!',
    message: `Admin ने आपके लिए 3.3% कमीशन वाला स्पेशल रिचार्ज ऐप लिंक शेयर कर दिया है। डैशबोर्ड के "Special 3.3% Recharge App" सेक्शन से लिंक खोलें।`,
    date: new Date().toISOString(),
    read: false,
    type: 'system',
  });

  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId);
  res.json({
    success: true,
    message: `${user.fullName} (${user.userId}) के डैशबोर्ड में 3.3% ऐप लिंक सफलतापूर्वक शेयर किया गया!`,
    user: sanitizeUserForClient(user),
  });
});

// Self Plan Upgrade & Same-ID Cross-Mode Conversion (Free Gaming -> Income OR Plan Upgrade)
app.post('/api/users/upgrade-plan', (req, res) => {
  const { userId, targetServiceCode, upgradeFee, paymentUtr, paymentScreenshot, upgradeType } = req.body || {};
  if (!userId || !targetServiceCode || upgradeFee === undefined || !paymentUtr) {
    return res.status(400).json({ success: false, message: 'कृपया प्लान, अपग्रेड राशि और 12 अंकों का UTR नंबर भरें' });
  }

  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase());
  if (!requireUserSession(req, res, user)) {
    return;
  }

  const srv = db.services.find(s => s.code === String(targetServiceCode).toUpperCase()) || db.services[0];
  const isGamerConversion = user.accountType === 'gamer' || upgradeType === 'gamer_to_business';
  const minAllowedFee = isGamerConversion ? Math.max(10, srv?.defaultFee ? Math.min(10, srv.defaultFee) : 10) : 100;
  const numericFee = Number(upgradeFee) || srv.defaultFee || 100;
  if (numericFee < minAllowedFee) {
    return res.status(400).json({
      success: false,
      message: `इस प्लान के लिए न्यूनतम अपग्रेड राशि ₹${minAllowedFee} है।`,
    });
  }

  const cleanUtr = String(paymentUtr).trim();
  if (cleanUtr.length < 6) {
    return res.status(400).json({ success: false, message: 'कृपया मान्य UPI UTR नंबर दर्ज करें (कम से कम 6 अक्षर)।' });
  }

  const reqItem: PlanUpgradeRequest = {
    id: `UPG-${Date.now().toString().slice(-6)}`,
    userId: user.userId,
    userName: user.fullName,
    fromAccountType: user.accountType || 'business',
    upgradeType: isGamerConversion ? 'gamer_to_business' : 'plan_upgrade',
    fromServiceCode: user.chosenServiceCode || (user.accountType === 'gamer' ? 'GAME' : 'EMO'),
    fromFee: user.joiningFee || 0,
    targetServiceCode: srv.code,
    targetServiceName: srv.name,
    upgradeFee: numericFee,
    paymentUtr: cleanUtr,
    paymentScreenshot: typeof paymentScreenshot === 'string' && paymentScreenshot.startsWith('data:image/')
      ? paymentScreenshot.slice(0, 600000)
      : undefined,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  if (!Array.isArray(db.planUpgrades)) db.planUpgrades = [];
  db.planUpgrades.unshift(reqItem);

  db.notifications.unshift({
    id: `notif-upg-${Date.now()}`,
    userId: user.userId,
    title: isGamerConversion ? '🚀 Same-ID Earning Upgrade सबमिट हुआ' : '⏳ प्लान अपग्रेड अनुरोध सबमिट हुआ',
    message: isGamerConversion
      ? `आपकी वही ID (${user.userId}) पर ${srv.code} (₹${reqItem.upgradeFee}) अर्निंग एक्टिवेशन (UTR: ${reqItem.paymentUtr}) एडमिन सत्यापन के लिए भेजा गया है।`
      : `आपका ${srv.code} (₹${reqItem.upgradeFee}) अपग्रेड अनुरोध (UTR: ${reqItem.paymentUtr}) एडमिन सत्यापन के लिए भेजा गया है।`,
    date: new Date().toISOString(),
    read: false,
    type: 'system',
  });

  saveDatabase(db);
  res.json({
    success: true,
    message: isGamerConversion
      ? `🎉 आपकी वही ID (${user.userId}) के लिए ${srv.code} (₹${reqItem.upgradeFee}) अपग्रेड अनुरोध एडमिन को भेजा गया! सत्यापन के बाद नया अकाउंट बनाए बिना आपकी आय सेवा शुरू हो जाएगी।`
      : 'प्लान अपग्रेड अनुरोध सफलतापूर्वक सबमिट हो गया! एडमिन वेरिफाई होते ही नया प्लान सक्रिय होगा।',
    request: reqItem,
  });
});

app.get('/api/admin/upgrades', (req, res) => {
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }
  res.json({ success: true, upgrades: db.planUpgrades || [] });
});

app.post('/api/admin/upgrades/:upgradeId/status', (req, res) => {
  const { upgradeId } = req.params;
  const { status } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  if (!Array.isArray(db.planUpgrades)) db.planUpgrades = [];
  const upg = db.planUpgrades.find(u => u.id === upgradeId);
  if (!upg) {
    return res.status(404).json({ success: false, message: 'Upgrade request not found' });
  }

  if (upg.status !== 'pending') {
    return res.status(400).json({ success: false, message: 'यह अपग्रेड पहले ही प्रोसेस हो चुका है' });
  }

  upg.status = status === 'approved' ? 'approved' : 'rejected';
  upg.processedAt = new Date().toISOString();

  const user = db.users.find(u => u.userId === upg.userId);
  if (user && upg.status === 'approved') {
    const wasGamer = user.accountType === 'gamer' || upg.upgradeType === 'gamer_to_business';
    // Preserve exact userId, gamingId, personalRoomId, roomAddress, sponsorId, username (ZERO new IDs created)
    user.accountType = 'business';
    user.status = 'active';
    user.verifiedAt = user.verifiedAt || new Date().toISOString();
    user.chosenServiceCode = upg.targetServiceCode;
    user.chosenServiceName = upg.targetServiceName;
    user.joiningFee = upg.upgradeFee;
    user.paymentUtr = upg.paymentUtr || user.paymentUtr;

    if (upg.targetServiceCode === 'SWI' && !user.swiAppLink && db.settings.swiSpecialAppLink) {
      user.swiAppLink = db.settings.swiSpecialAppLink;
      user.swiAppSharedAt = new Date().toISOString();
      user.swiAppNote = '3.3% स्पेशल रिचार्ज ऐप लिंक अपग्रेड पर सक्रिय किया गया।';
    }

    // Credit 50% upgrade/activation commission to direct sponsor
    if (user.sponsorId && user.sponsorId !== 'FOUNDER') {
      const sponsor = db.users.find(u => u.userId === user.sponsorId);
      if (sponsor) {
        const upgComm = Math.round(upg.upgradeFee * 0.50);
        sponsor.balance += upgComm;
        sponsor.totalEarnings += upgComm;
        sponsor.referralEarnings += upgComm;

        if (wasGamer && !db.referrals.some(r => r.downlineUserId === user.userId && r.status === 'credited')) {
          db.referrals.unshift({
            id: `ref-upg-${Date.now()}`,
            sponsorUserId: sponsor.userId,
            downlineUserId: user.userId,
            downlineName: user.fullName,
            downlinePhone: user.phone || '',
            serviceCode: upg.targetServiceCode,
            joiningFee: upg.upgradeFee,
            commissionAmount: upgComm,
            status: 'credited',
            date: new Date().toISOString().split('T')[0],
          });
        }

        db.transactions.unshift({
          id: `tx-upg-${Date.now()}`,
          userId: sponsor.userId,
          amount: upgComm,
          type: 'plan_upgrade',
          description: wasGamer
            ? `50% Same-ID Gaming->Income Commission from ${user.fullName} (${upg.targetServiceCode} ₹${upg.upgradeFee})`
            : `50% Plan Upgrade Commission from ${user.fullName} (${upg.targetServiceCode} ₹${upg.upgradeFee})`,
          date: new Date().toISOString(),
          status: 'completed',
          referenceId: upg.id,
        });
        db.notifications.unshift({
          id: `notif-upg-sp-${Date.now()}`,
          userId: sponsor.userId,
          title: '🚀 प्लान अपग्रेड कमीशन प्राप्त!',
          message: `आपके साथी ${user.fullName} ने ₹${upg.upgradeFee} में ${upg.targetServiceCode} सक्रिय किया — ₹${upgComm} (50%) आपके वॉलेट में जुड़े!`,
          date: new Date().toISOString(),
          read: false,
          type: 'referral',
        });
      }
    }

    db.notifications.unshift({
      id: `notif-upg-ok-${Date.now()}`,
      userId: user.userId,
      title: wasGamer ? '🎉 आपकी Same-ID पर ESP Income सक्रिय हुई!' : '🎉 आपका प्लान अपग्रेड हो गया!',
      message: wasGamer
        ? `बधाई हो! आपकी वही ID (${user.userId}) अब ${upg.targetServiceCode} (₹${upg.upgradeFee}) के लिए वेरिफाइड हो गई है — गेमिंग व अर्निंग दोनों एक ही ID से चलेंगे!`
        : `बधाई हो! आपका नया प्लान ${upg.targetServiceCode} (₹${upg.upgradeFee}) अब सक्रिय है।`,
      date: new Date().toISOString(),
      read: false,
      type: 'system',
    });
  } else if (user && upg.status === 'rejected') {
    db.notifications.unshift({
      id: `notif-upg-rej-${Date.now()}`,
      userId: user.userId,
      title: '⚠️ अपग्रेड अनुरोध अस्वीकृत',
      message: `आपका ${upg.targetServiceCode} (₹${upg.upgradeFee}, UTR: ${upg.paymentUtr}) अपग्रेड अनुरोध एडमिन द्वारा सत्यापित नहीं हो सका। कृपया सही UTR के साथ पुनः प्रयास करें।`,
      date: new Date().toISOString(),
      read: false,
      type: 'system',
    });
  }

  saveDatabase(db);
  res.json({ success: true, message: `Upgrade request ${upg.status}.`, upgrade: upg, user: user ? sanitizeUserForClient(user) : undefined });
});

app.post('/api/admin/payouts/:payoutId/approve', (req, res) => {
  const { payoutId } = req.params;
  const { transactionRef } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  const payout = db.payouts.find(p => p.id === payoutId);
  if (!payout) {
    return res.status(404).json({ success: false, message: 'Payout request not found' });
  }

  if (payout.status !== 'pending') {
    return res.status(400).json({ success: false, message: `Payout already processed (${payout.status})` });
  }

  const cleanRef = String(transactionRef || '').trim();
  if (cleanRef.length < 4) {
    return res.status(400).json({ success: false, message: 'कृपया वैध Bank / UPI Transaction UTR Ref दर्ज करें' });
  }

  payout.status = 'approved';
  payout.processedDate = new Date().toISOString().split('T')[0];
  payout.transactionRef = cleanRef;

  const user = db.users.find(u => u.userId.toLowerCase() === payout.userId.toLowerCase());
  if (user) {
    user.totalWithdrawn = (user.totalWithdrawn || 0) + payout.amount;
  }

  const linkedTx = db.transactions.find(t => t.referenceId === payout.id);
  if (linkedTx) {
    linkedTx.status = 'completed';
    linkedTx.description = `UPI Payout Paid to ${payout.payoutAddress} (UTR: ${cleanRef})`;
  }

  db.notifications.push({
    id: `notif-${Date.now()}-po-appr`,
    userId: payout.userId,
    title: '💰 Payout Sent Successfully!',
    message: `₹${payout.amount} has been paid to your UPI ID ${payout.payoutAddress}. UTR: ${cleanRef}`,
    date: new Date().toISOString(),
    read: false,
    type: 'withdrawal',
  });

  saveDatabase(db);
  res.json({ success: true, message: 'Payout approved and marked completed', payout });
});

app.post('/api/admin/payouts/:payoutId/reject', (req, res) => {
  const { payoutId } = req.params;
  const { reason } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  const payout = db.payouts.find(p => p.id === payoutId);
  if (!payout) {
    return res.status(404).json({ success: false, message: 'Payout request not found' });
  }

  if (payout.status !== 'pending') {
    return res.status(400).json({ success: false, message: `Payout already processed (${payout.status})` });
  }

  const rejectReason = String(reason || 'अमान्य UPI विवरण / भुगतान अस्वीकृत').trim();
  payout.status = 'rejected';
  payout.processedDate = new Date().toISOString().split('T')[0];
  payout.transactionRef = rejectReason;

  const user = db.users.find(u => u.userId.toLowerCase() === payout.userId.toLowerCase());
  if (user) {
    user.balance = (user.balance || 0) + payout.amount;
  }

  const linkedTx = db.transactions.find(t => t.referenceId === payout.id);
  if (linkedTx) {
    linkedTx.status = 'failed';
    linkedTx.description = `Withdrawal Rejected & Refunded (${rejectReason})`;
  }

  db.transactions.unshift({
    id: `tx-refund-${Date.now()}`,
    userId: payout.userId,
    amount: payout.amount,
    type: 'payout_refund',
    description: `Withdrawal Refund to Wallet (Payout #${payout.id}: ${rejectReason})`,
    date: new Date().toISOString(),
    status: 'completed',
    referenceId: payout.id,
  });

  db.notifications.push({
    id: `notif-${Date.now()}-po-rej`,
    userId: payout.userId,
    title: '↩️ Withdrawal Rejected & Refunded',
    message: `₹${payout.amount} का निकासी अनुरोध अस्वीकृत हुआ (${rejectReason})। पूरी राशि आपके वॉलेट बैलेंस में वापस जोड़ दी गई है।`,
    date: new Date().toISOString(),
    read: false,
    type: 'withdrawal',
  });

  saveDatabase(db);
  res.json({ success: true, message: 'Payout rejected and balance refunded to user wallet', payout });
});

// ==========================================
// 9. DAILY MOMENTS / STATUS FEED API
// ==========================================
app.get('/api/moments', (_req, res) => {
  if (!db.moments) db.moments = DEFAULT_MOMENTS;
  const sorted = [...db.moments].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  res.json({ success: true, moments: sorted });
});

app.post('/api/moments', (req, res) => {
  try {
    const { userId, userName, userRollNumber, userAvatar, caption, imageUrl, serviceTag, postStyle } = req.body;
    const caller = findAuthenticatedCaller(req, db);
    const momentAuthor = db.users.find(u => u.userId === userId || u.id === userId) || caller?.user;
    if (!caller && !momentAuthor) {
      return res.status(401).json({ success: false, code: 'SESSION_REQUIRED', message: 'मोमेंट पोस्ट करने के लिए कृपया लॉगिन करें।' });
    }
    if (momentAuthor && !requireUserSession(req, res, momentAuthor)) {
      return;
    }
    if ((!caption || !String(caption).trim()) && !imageUrl) {
      return res.status(400).json({ success: false, message: 'कृपया टेक्स्ट लिखें या फोटो अपलोड करें' });
    }

    const sanitizedStyle = postStyle && typeof postStyle === 'object' ? {
      fontFamily: String(postStyle.fontFamily || 'sans'),
      bgTheme: String(postStyle.bgTheme || 'classic'),
      textColor: postStyle.textColor ? String(postStyle.textColor).slice(0, 24) : '',
      textAlign: ['left', 'center', 'right'].includes(postStyle.textAlign) ? postStyle.textAlign : 'left',
      fontSize: ['sm', 'md', 'lg', 'xl'].includes(postStyle.fontSize) ? postStyle.fontSize : 'sm',
      textEffect: ['none', 'shadow', 'glow', 'outline'].includes(postStyle.textEffect) ? postStyle.textEffect : 'none',
      photoFrame: ['clean', 'polaroid', 'rounded_glow', 'cinema'].includes(postStyle.photoFrame) ? postStyle.photoFrame : 'clean',
      feeling: postStyle.feeling ? String(postStyle.feeling).slice(0, 48) : '',
      locationText: postStyle.locationText ? String(postStyle.locationText).slice(0, 48) : '',
      privacy: postStyle.privacy === 'friends' ? 'friends' : 'public',
    } : undefined;

    const newMoment: Moment = {
      id: `moment-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      userId: userId || 'anonymous',
      userName: userName || 'ESP Member',
      userRollNumber: userRollNumber || 'ESP10MEM',
      userAvatar: userAvatar || '',
      caption: String(caption || '').trim(),
      imageUrl: imageUrl || '',
      serviceTag: serviceTag || 'LIFE MOMENT',
      ...(sanitizedStyle ? { postStyle: sanitizedStyle as any } : {}),
      createdAt: new Date().toISOString(),
      likes: [],
      comments: [],
      sharesCount: 0,
    };

    if (!db.moments) db.moments = [];
    db.moments.unshift(newMoment);

    if (momentAuthor) {
      incrementUserTaskProgress(momentAuthor, 'moment_posted', 1);
    }

    saveDatabase(db);

    res.json({ success: true, message: 'Moment posted successfully!', moment: newMoment });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || 'Error posting moment' });
  }
});

app.delete('/api/moments/:id', (req, res) => {
  try {
    const { id } = req.params;
    const caller = findAuthenticatedCaller(req, db);
    if (!caller) {
      return res.status(401).json({ success: false, code: 'SESSION_REQUIRED', message: 'मोमेंट डिलीट करने के लिए सक्रिय लॉगिन सेशन आवश्यक है।' });
    }
    const reqUserId = String(
      caller.user?.userId || req.body?.userId || req.query?.userId || req.headers['x-user-id'] || ''
    ).trim();

    if (!db.moments) db.moments = [];
    const idx = db.moments.findIndex(m => m.id === id);
    if (idx === -1) {
      return res.status(404).json({ success: false, message: 'Moment not found' });
    }

    const target = db.moments[idx];
    const reqUser =
      caller.user ||
      (reqUserId
        ? db.users.find(
            u =>
              u.userId.toLowerCase() === reqUserId.toLowerCase() ||
              (u.id && u.id.toLowerCase() === reqUserId.toLowerCase())
          )
        : undefined);

    const isOwner = Boolean(
      reqUserId &&
        (target.userId?.toLowerCase() === reqUserId.toLowerCase() ||
          target.userRollNumber?.toLowerCase() === reqUserId.toLowerCase() ||
          (reqUser &&
            (target.userId?.toLowerCase() === reqUser.userId.toLowerCase() ||
              (reqUser.id && target.userId?.toLowerCase() === reqUser.id.toLowerCase()))))
    );
    const isAdminAuthorized = caller.isAdmin || reqUser?.role === 'admin' || reqUser?.userId === 'usr-admin';

    if (!isOwner && !isAdminAuthorized) {
      return res.status(403).json({
        success: false,
        message: 'आप केवल अपने खुद के पोस्ट किए गए मोमेंट को ही डिलीट कर सकते हैं।',
      });
    }

    db.moments.splice(idx, 1);
    saveDatabase(db);
    res.json({ success: true, deletedId: id, message: 'Moment deleted successfully!' });
  } catch (err: any) {
    res.status(500).json({ success: false, message: err?.message || 'Error deleting moment' });
  }
});

app.post('/api/moments/:id/like', (req, res) => {
  const { id } = req.params;
  const { userId } = req.body;
  const caller = findAuthenticatedCaller(req, db);
  const likeUser = (userId ? db.users.find(u => u.userId === userId || u.id === userId) : undefined) || caller?.user;
  if (!caller && !likeUser) {
    return res.status(401).json({ success: false, code: 'SESSION_REQUIRED', message: 'लाइक करने के लिए कृपया लॉगिन करें।' });
  }
  if (likeUser && !requireUserSession(req, res, likeUser)) return;
  const effectiveUserId = likeUser?.userId || userId;
  if (!effectiveUserId) {
    return res.status(400).json({ success: false, message: 'User ID is required' });
  }

  const moment = db.moments.find(m => m.id === id);
  if (!moment) {
    return res.status(404).json({ success: false, message: 'Moment not found' });
  }

  if (!moment.likes) moment.likes = [];
  const idx = moment.likes.indexOf(effectiveUserId);
  let isLiked = false;
  if (idx > -1) {
    moment.likes.splice(idx, 1);
    isLiked = false;
  } else {
    moment.likes.push(effectiveUserId);
    isLiked = true;
  }

  saveDatabase(db);
  res.json({ success: true, isLiked, likesCount: moment.likes.length, likes: moment.likes });
});

app.post('/api/moments/:id/comment', (req, res) => {
  const { id } = req.params;
  const { userId, userName, userRollNumber, userAvatar, text } = req.body;
  const caller = findAuthenticatedCaller(req, db);
  const commentUser = (userId ? db.users.find(u => u.userId === userId || u.id === userId) : undefined) || caller?.user;
  if (!caller && !commentUser) {
    return res.status(401).json({ success: false, code: 'SESSION_REQUIRED', message: 'कमेंट करने के लिए कृपया लॉगिन करें।' });
  }
  if (commentUser && !requireUserSession(req, res, commentUser)) return;
  if (!text || !text.trim()) {
    return res.status(400).json({ success: false, message: 'Comment text is required' });
  }

  const moment = db.moments.find(m => m.id === id);
  if (!moment) {
    return res.status(404).json({ success: false, message: 'Moment not found' });
  }

  if (!moment.comments) moment.comments = [];
  const newComment: MomentComment = {
    id: `c-${Date.now()}`,
    userId: userId || 'anonymous',
    userName: userName || 'Member',
    userRollNumber: userRollNumber || '',
    userAvatar: userAvatar || '',
    text: text.trim(),
    createdAt: new Date().toISOString(),
  };

  moment.comments.push(newComment);
  saveDatabase(db);
  res.json({ success: true, message: 'Comment added', comment: newComment });
});

app.post('/api/moments/:id/share', (req, res) => {
  const { id } = req.params;
  const moment = db.moments.find(m => m.id === id);
  if (!moment) {
    return res.status(404).json({ success: false, message: 'Moment not found' });
  }

  moment.sharesCount = (moment.sharesCount || 0) + 1;
  saveDatabase(db);
  res.json({ success: true, sharesCount: moment.sharesCount });
});

// ==========================================
// 10. WHATSAPP STYLE CHATTING CLUB API
// ==========================================
app.get('/api/chat/rooms', (_req, res) => {
  if (!db.chatRooms) db.chatRooms = DEFAULT_CHAT_ROOMS;
  const realMemberTotal = db.users.length;
  const roomsWithRealCount = db.chatRooms.map(r => ({
    ...r,
    membersCount: realMemberTotal,
  }));
  res.json({ success: true, rooms: roomsWithRealCount });
});

app.post('/api/chat/rooms', (req, res) => {
  const { name, hindiName, description, category, createdById, memberIds, isFriendGroup } = req.body;
  const caller = findAuthenticatedCaller(req, db);
  const creator = (createdById ? db.users.find(u => u.userId === createdById || u.id === createdById) : undefined) || caller?.user;
  if (!caller && !creator) {
    return res.status(401).json({ success: false, code: 'SESSION_REQUIRED', message: 'चैट रूम बनाने के लिए कृपया लॉगिन करें।' });
  }
  if (creator && !requireUserSession(req, res, creator)) return;
  if (!name || !name.trim()) {
    return res.status(400).json({ success: false, message: 'Room name is required' });
  }

  const normalizedMembers = Array.from(
    new Set(
      [createdById, ...(Array.isArray(memberIds) ? memberIds : [])]
        .filter((x): x is string => Boolean(x && String(x).trim()))
        .map(x => String(x).trim())
    )
  );

  const newRoom: ChatRoom = {
    id: `room-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    name: name.trim(),
    hindiName: hindiName || name.trim(),
    description: description || 'Custom ESP Friend Group',
    category: category || 'group',
    createdById,
    membersCount: Math.max(1, normalizedMembers.length),
    memberIds: normalizedMembers.length > 0 ? normalizedMembers : undefined,
    isFriendGroup: Boolean(isFriendGroup),
    lastMessage: 'Group room created! Invite your friends to join.',
    lastMessageTime: 'Just now',
  };

  if (!db.chatRooms) db.chatRooms = [];
  db.chatRooms.push(newRoom);
  saveDatabase(db);
  res.json({ success: true, message: 'Friend group room created!', room: newRoom });
});

app.get('/api/chat/messages/:roomId', (req, res) => {
  const { roomId } = req.params;
  if (!db.chatMessages) db.chatMessages = DEFAULT_CHAT_MESSAGES;
  const msgs = db.chatMessages.filter(m => m.roomId === roomId).slice(-100);
  res.json({ success: true, messages: msgs });
});

app.post('/api/chat/messages', (req, res) => {
  const { roomId, senderId, senderName, senderRollNumber, senderAvatar, text, imageUrl } = req.body;
  const caller = findAuthenticatedCaller(req, db);
  const msgSender = (senderId ? db.users.find(u => u.userId === senderId || u.id === senderId) : undefined) || caller?.user;
  if (!caller && !msgSender) {
    return res.status(401).json({ success: false, code: 'SESSION_REQUIRED', message: 'मैसेज भेजने के लिए कृपया लॉगिन करें।' });
  }
  if (msgSender && !requireUserSession(req, res, msgSender)) return;
  if (!roomId || (!text && !imageUrl)) {
    return res.status(400).json({ success: false, message: 'Message text or image is required' });
  }

  const newMsg: ClubChatMessage = {
    id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    roomId,
    senderId: senderId || 'guest',
    senderName: senderName || 'ESP Member',
    senderRollNumber: senderRollNumber || '',
    senderAvatar: senderAvatar || '',
    text: text || '',
    imageUrl: imageUrl || '',
    createdAt: new Date().toISOString(),
    likes: 0,
  };

  if (!db.chatMessages) db.chatMessages = [];
  db.chatMessages.push(newMsg);

  const senderUser = db.users.find(u => u.userId === senderId || u.id === senderId);
  if (senderUser) {
    incrementUserTaskProgress(senderUser, 'chat_sent', 1);
  }

  // Update room last message
  const room = db.chatRooms.find(r => r.id === roomId);
  if (room) {
    room.lastMessage = (text || 'Sent an attachment').substring(0, 60);
    room.lastMessageTime = 'Just now';
  }

  saveDatabase(db);
  res.json({ success: true, message: newMsg });
});

app.get('/api/chat/contacts/:userId', (req, res) => {
  const { userId } = req.params;
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  if (!db.contacts) db.contacts = [];
  const contacts = db.contacts.filter(c => c.userId.toLowerCase() === user.userId.toLowerCase());
  res.json({ success: true, contacts });
});

app.post('/api/chat/contacts', (req, res) => {
  const { userId, contactRollNumber, contactName, contactPhone, notes } = req.body;
  if (!userId || !contactRollNumber) {
    return res.status(400).json({ success: false, message: 'User ID and contact Roll Number are required' });
  }
  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;

  if (!db.contacts) db.contacts = [];
  const newContact: UserContact = {
    id: `cnt-${Date.now()}`,
    userId: user.userId,
    contactRollNumber: contactRollNumber.trim().toUpperCase(),
    contactName: contactName || 'Friend',
    contactPhone: contactPhone || '',
    notes: notes || '',
    addedAt: new Date().toISOString(),
  };

  db.contacts.push(newContact);
  saveDatabase(db);
  res.json({ success: true, message: 'Contact saved successfully', contact: newContact });
});

// ==========================================
// 11. ADMIN USER AUDIT HISTORY & FORM REVIEW
// ==========================================
app.post('/api/admin/user-audits', (req, res) => {
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  const audits = db.users.map(u => ({
    userId: u.userId,
    fullName: u.fullName,
    phone: u.phone,
    email: u.email,
    paymentAddress: u.paymentAddress,
    fullAddress: u.fullAddress,
    status: u.status,
    joiningDate: u.joiningDate,
    chosenServiceName: u.chosenServiceName,
    paymentUtr: u.paymentUtr,
    initialFormData: u.initialFormData || {
      fullName: u.fullName,
      phone: u.phone,
      email: u.email,
      fullAddress: u.fullAddress,
      paymentAddress: u.paymentAddress,
      chosenServiceCode: u.chosenServiceCode,
      joiningFee: u.joiningFee,
      joiningDate: u.joiningDate,
      paymentUtr: u.paymentUtr,
    },
    editHistory: u.editHistory || [],
    avatar: u.avatar,
    bio: u.bio,
    gender: u.gender,
  }));

  res.json({ success: true, userAudits: audits });
});

// ===================== ESP GAMING ROOM & REAL COIN ECONOMY APIS =====================

// 1. Play Coin Game (Spin & Win, Lucky Dice, Coin Flip, or Wager Reservation for Direct Arcade Games)
app.post('/api/game/play', (req, res) => {
  const { userId, gameName, betAmount, choice } = req.body;
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) {
    return;
  }
  if (user.isFrozen) {
    return res.status(403).json({
      success: false,
      code: 'ACCOUNT_FROZEN',
      message: `🔒 आपका खाता एडमिन द्वारा फ्रीज़ है (${user.frozenReason || 'Admin Security Hold'})।`,
    });
  }

  const bet = Math.max(10, Math.round(Number(betAmount) || 10));
  const balanceBefore = user.coins || 0;
  if (balanceBefore < bet) {
    return res.status(400).json({
      success: false,
      code: 'INSUFFICIENT_COINS',
      requiredCoins: bet,
      currentCoins: balanceBefore,
      message: `सिक्के (Coins) कम हैं! खेलने के लिए ${bet} Coins चाहिए, आपके पास ${balanceBefore} हैं। कृपया कॉइन्स खरीदें या असली टास्क पूरे करें।`,
    });
  }

  user.coins = balanceBefore - bet;
  user.totalCoinsSpent = (user.totalCoinsSpent || 0) + bet;

  const today = getTodayDateString();
  if (!Array.isArray(user.daysPlayed)) user.daysPlayed = [];
  if (!user.daysPlayed.includes(today)) user.daysPlayed.push(today);
  user.totalDaysPlayed = user.daysPlayed.length;
  user.totalGamesPlayed = (user.totalGamesPlayed || 0) + 1;

  incrementUserTaskProgress(user, 'game_played', 1);

  if (choice === 'direct') {
    if (!db.activeGameWagers || typeof db.activeGameWagers !== 'object') {
      db.activeGameWagers = {};
    }
    db.activeGameWagers[user.userId] = {
      gameName: String(gameName || 'Arcade Game'),
      bet,
      createdAt: new Date().toISOString(),
    };

    user.gameXp = (user.gameXp || 0) + 10;
    user.gameLevel = calculateLevelFromXp(user.gameXp);

    logCoinTransaction(db, user, {
      type: 'debit',
      category: 'game_bet',
      categoryLabel: String(gameName || 'Arcade Game'),
      amount: bet,
      balanceBefore,
      balanceAfter: user.coins,
      description: `${gameName || 'Arcade Game'} एंट्री बेट: -${bet} कॉइन्स`,
    });

    saveDatabase(db);
    scheduleUserFirestoreSync(db, user.userId);
    return res.json({
      success: true,
      result: 'wager_placed',
      betAmount: bet,
      winAmount: 0,
      netChange: -bet,
      newBalance: user.coins,
      gameXp: user.gameXp,
      gameLevel: user.gameLevel,
      message: `${bet} कॉइन्स का बेट कन्फर्म हुआ। अब गेम खेलें!`,
      user: sanitizeUserForRequest(user, req),
    });
  }

  let isWin = false;
  let multiplier = 0;
  let gameOutcomeMessage = '';
  let diceValues = [1, 1];
  let wheelSegment = 0;
  let coinResult: 'heads' | 'tails' = 'heads';

  if (gameName === 'Spin & Win') {
    const segments = [0, 2, 0, 5, 1.5, 0, 3, 10];
    wheelSegment = Math.floor(Math.random() * segments.length);
    multiplier = segments[wheelSegment];
    isWin = multiplier > 0;
  } else if (gameName === 'Lucky Dice') {
    const d1 = Math.floor(Math.random() * 6) + 1;
    const d2 = Math.floor(Math.random() * 6) + 1;
    diceValues = [d1, d2];
    const sum = d1 + d2;
    if (choice === 'seven' && sum === 7) {
      isWin = true;
      multiplier = 5;
    } else if (choice === 'low' && sum >= 2 && sum <= 6) {
      isWin = true;
      multiplier = 2;
    } else if (choice === 'high' && sum >= 8 && sum <= 12) {
      isWin = true;
      multiplier = 2;
    }
  } else if (gameName === 'Coin Flip') {
    coinResult = Math.random() < 0.5 ? 'heads' : 'tails';
    if (choice === coinResult) {
      isWin = true;
      multiplier = 2;
    }
  }

  const winCoins = Math.round(bet * multiplier);
  if (isWin && winCoins > 0) {
    user.coins = (user.coins || 0) + winCoins;
    user.totalGamesWon = (user.totalGamesWon || 0) + 1;
    user.totalCoinsWon = (user.totalCoinsWon || 0) + winCoins;
    gameOutcomeMessage = `बधाई हो! आप ${winCoins} सिक्के जीत गए! 🎉`;
  } else {
    user.totalGamesLost = (user.totalGamesLost || 0) + 1;
    gameOutcomeMessage = `अफसोस! इस बार चूक गए (-${bet} Coins)। अगली बार प्रयास करें!`;
  }

  const vipCfg = getVipConfig(user.vipTier);
  const xpGain = Math.round((isWin ? 25 : 10) * (vipCfg?.bonusXpMultiplier || 1));
  user.gameXp = (user.gameXp || 0) + xpGain;
  user.gameLevel = calculateLevelFromXp(user.gameXp);

  const netChange = winCoins - bet;
  if (netChange !== 0) {
    logCoinTransaction(db, user, {
      type: netChange >= 0 ? 'credit' : 'debit',
      category: netChange >= 0 ? 'game_win' : 'game_bet',
      categoryLabel: String(gameName || 'Coin Game'),
      amount: Math.abs(netChange),
      balanceBefore,
      balanceAfter: user.coins,
      description: `${gameName}: बेट ${bet}, जीत ${winCoins} (${netChange > 0 ? '+' : ''}${netChange} कॉइन्स)`,
    });
  }

  if (!Array.isArray(db.gamePlayHistory)) db.gamePlayHistory = [];
  const playRecord: GamePlayRecord = {
    id: `GP-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    userId: user.userId,
    userName: user.fullName,
    gameId: String(gameName || 'coin-game').toLowerCase().replace(/\s+/g, '-'),
    gameName: String(gameName || 'Coin Game'),
    betCoins: bet,
    wonCoins: winCoins,
    netChange,
    result: isWin ? 'win' : 'loss',
    durationSeconds: 15,
    playedAt: new Date().toISOString(),
  };
  db.gamePlayHistory.unshift(playRecord);
  (user as any).updatedAt = playRecord.playedAt;

  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId);
  res.json({
    success: true,
    result: isWin ? 'win' : 'loss',
    multiplier,
    betAmount: bet,
    playRecord,
    winAmount: winCoins,
    netChange,
    newBalance: user.coins,
    gameXp: user.gameXp,
    gameLevel: user.gameLevel,
    message: gameOutcomeMessage,
    diceValues,
    wheelSegment,
    coinResult,
    user: sanitizeUserForRequest(user, req),
  });
});

// 2. Buy / Recharge Coins (Real 12-Digit Unique UPI UTR with Admin Approval)
app.post('/api/game/recharge', (req, res) => {
  const { userId, packId, coins, bonusCoins, amount, paymentUtr, paymentScreenshot } = req.body;
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) {
    return;
  }

  const utr = String(paymentUtr || '').replace(/\s+/g, '').toUpperCase();
  if (!/^\d{12}$/.test(utr)) {
    return res.status(400).json({
      success: false,
      message: 'कृपया PhonePe, Google Pay या Paytm से भुगतान के बाद सही 12-अंकों का संख्यात्मक UPI UTR नंबर दर्ज करें।',
    });
  }

  const cleanScreenshot = typeof paymentScreenshot === 'string' ? paymentScreenshot.trim() : '';
  if (!cleanScreenshot || cleanScreenshot.length < 20) {
    return res.status(400).json({
      success: false,
      message: 'कृपया UPI भुगतान के बाद पेमेंट स्क्रीनशॉट (Payment Screenshot) जरूर अपलोड करें।',
    });
  }

  if (!db.coinRecharges) db.coinRecharges = [];
  const duplicate = db.coinRecharges.find(
    r => r.paymentUtr === utr && (r.status === 'pending' || r.status === 'approved')
  );
  if (duplicate) {
    return res.status(400).json({
      success: false,
      message: `यह UTR नंबर (${utr}) पहले से ही सिस्टम में दर्ज है। कृपया नया/असली भुगतान UTR दर्ज करें।`,
    });
  }

  const matchedPack = packId ? COIN_RECHARGE_PACKS.find(p => p.id === packId) : undefined;
  const payAmount = matchedPack ? matchedPack.amount : Math.max(10, Math.round(Number(amount) || 10));
  const baseCoins = matchedPack ? matchedPack.coins : payAmount * 10;
  const bonus = matchedPack ? matchedPack.bonus : 0;

  const newRechargeOrder: CoinRechargeRequest = {
    id: `cr-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    userId: user.userId,
    userName: user.fullName,
    userPhone: user.phone,
    packId: matchedPack ? matchedPack.id : (packId || 'pack-custom'),
    coins: baseCoins,
    bonusCoins: bonus,
    amount: payAmount,
    paymentUtr: utr,
    paymentScreenshot: cleanScreenshot,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };

  db.coinRecharges.unshift(newRechargeOrder);

  db.transactions.unshift({
    id: `tx-recharge-${Date.now()}`,
    userId: user.userId,
    amount: payAmount,
    type: 'recharge_order',
    description: `Coins Recharge Order: ${baseCoins + bonus} Coins (UTR: ${utr})`,
    date: new Date().toISOString(),
    status: 'pending',
    referenceId: newRechargeOrder.id,
  });

  db.notifications.unshift({
    id: `notif-cr-${Date.now()}`,
    userId: user.userId,
    title: '⏳ कॉइन रिचार्ज अनुरोध पेंडिंग',
    message: `₹${payAmount} का पेमेंट UTR (${utr}) व स्क्रीनशॉट सत्यापन के लिए प्राप्त हुआ। एडमिन पुष्टि के बाद आपके वॉलेट में +${baseCoins + bonus} सिक्के जुड़ेंगे।`,
    date: new Date().toISOString(),
    read: false,
    type: 'payment',
  });

  db.notifications.unshift({
    id: `notif-admin-cr-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    userId: 'EMO-MOM-MMO',
    title: `🪙 नया कॉइन खरीद अनुरोध: ₹${payAmount} (+${baseCoins + bonus} Coins)`,
    message: `${user.fullName} (${user.userId}) ने ₹${payAmount} भुगतान कर ${baseCoins + bonus} कॉइन्स का अनुरोध भेजा है। 12-अंक UTR: ${utr} (पेमेंट स्क्रीनशॉट संलग्न है)।`,
    date: new Date().toISOString(),
    read: false,
    type: 'payment',
  });

  if (!Array.isArray(db.contactMessages)) db.contactMessages = [];
  db.contactMessages.unshift({
    id: `CNT-CR-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    name: user.fullName,
    email: user.email || `${user.userId.toLowerCase()}@esp.local`,
    phone: user.phone,
    subject: `🪙 Coin Buy Request: ₹${payAmount} (+${baseCoins + bonus} Coins) | UTR: ${utr}`,
    message: `यूजर ${user.fullName} (ID: ${user.userId}${user.username ? `, @${user.username}` : ''}) ने ₹${payAmount} भुगतान कर ${baseCoins + bonus} कॉइन्स के लिए अनुरोध भेजा है। 12-अंक UTR: ${utr} • पेमेंट स्क्रीनशॉट कॉइन रिचार्ज टैब में देखें।`,
    createdAt: new Date().toISOString(),
    status: 'unread',
  });

  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId);
  res.json({
    success: true,
    message: `पेमेंट UTR (${utr}) व स्क्रीनशॉट सबमिट हुआ! एडमिन सत्यापन के बाद +${baseCoins + bonus} सिक्के जुड़ेंगे।`,
    order: newRechargeOrder,
    coins: user.coins,
    user: sanitizeUserForRequest(user, req),
  });
});

// Automated UPI Gateway Status (Razorpay public Key ID only - secret never exposed)
app.get('/api/payments/gateway-status', (_req, res) => {
  const keyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
  const keySecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
  res.json({
    success: true,
    automatedEnabled: Boolean(keyId && keySecret),
    keyId: keyId && keySecret ? keyId : '',
    provider: 'razorpay',
    fallbackMode: 'manual_utr',
  });
});

// Create Automated Razorpay UPI Order (Server-calculated INR from packId)
app.post('/api/payments/create-order', async (req, res) => {
  try {
    const { userId, packId, purpose = 'coin_recharge' } = req.body || {};
    const caller = findAuthenticatedCaller(req, db);
    const user =
      (userId ? db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId) : undefined) ||
      caller?.user;
    if (!requireUserSession(req, res, user)) return;

    const keyId = String(process.env.RAZORPAY_KEY_ID || '').trim();
    const keySecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
    if (!keyId || !keySecret) {
      return res.json({
        success: false,
        code: 'GATEWAY_NOT_CONFIGURED',
        message: 'ऑटोमेटेड UPI गेटवे अभी सक्रिय नहीं है — कृपया नीचे दिए गए QR और 12-अंक UTR से रिचार्ज करें।',
      });
    }

    const matchedPack = packId ? COIN_RECHARGE_PACKS.find(p => p.id === packId) : COIN_RECHARGE_PACKS[0];
    if (!matchedPack) {
      return res.status(400).json({ success: false, message: 'अमान्य कॉइन पैक चुना गया।' });
    }

    const amountInr = matchedPack.amount;
    const baseCoins = matchedPack.coins;
    const bonusCoins = matchedPack.bonus || 0;
    const localOrderId = `ord_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`;
    const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString('base64');

    const rzResponse = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${authHeader}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: Math.round(amountInr * 100),
        currency: 'INR',
        receipt: localOrderId,
        notes: {
          userId: user.userId,
          packId: matchedPack.id,
          purpose: String(purpose || 'coin_recharge'),
        },
      }),
    });

    const rzData: any = await rzResponse.json().catch(() => ({}));
    if (!rzResponse.ok || !rzData?.id) {
      return res.status(502).json({
        success: false,
        message: rzData?.error?.description || 'पेमेंट गेटवे ऑर्डर बनाने में समस्या आई। कृपया मैन्युअल UTR उपयोग करें।',
      });
    }

    if (!Array.isArray(db.paymentGatewayOrders)) db.paymentGatewayOrders = [];
    db.paymentGatewayOrders.unshift({
      id: localOrderId,
      razorpayOrderId: rzData.id,
      userId: user.userId,
      purpose: 'coin_recharge',
      packId: matchedPack.id,
      coins: baseCoins,
      bonusCoins,
      amountInr,
      status: 'created',
      createdAt: new Date().toISOString(),
    });
    if (db.paymentGatewayOrders.length > 500) {
      db.paymentGatewayOrders = db.paymentGatewayOrders.slice(0, 500);
    }
    saveDatabase(db);

    return res.json({
      success: true,
      keyId,
      order: rzData,
      localOrderId,
      amountInr,
      coins: baseCoins,
      bonusCoins,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      message: err?.message || 'पेमेंट गेटवे कनेक्शन त्रुटि।',
    });
  }
});

// Verify Razorpay HMAC-SHA256 Payment Signature & Instantly Credit Coins (Idempotent)
app.post('/api/payments/verify-order', (req, res) => {
  const { userId, razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body || {};
  const caller = findAuthenticatedCaller(req, db);
  const user =
    (userId ? db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId) : undefined) ||
    caller?.user;
  if (!requireUserSession(req, res, user)) return;

  const keySecret = String(process.env.RAZORPAY_KEY_SECRET || '').trim();
  if (!keySecret) {
    return res.status(503).json({
      success: false,
      code: 'GATEWAY_NOT_CONFIGURED',
      message: 'पेमेंट गेटवे कॉन्फ़िगर नहीं है।',
    });
  }

  const orderId = String(razorpay_order_id || '').trim();
  const paymentId = String(razorpay_payment_id || '').trim();
  const signature = String(razorpay_signature || '').trim();
  if (!orderId || !paymentId || !signature) {
    return res.status(400).json({
      success: false,
      message: 'पेमेंट सत्यापन विवरण अधूरा है।',
    });
  }

  const expectedHex = crypto
    .createHmac('sha256', keySecret)
    .update(`${orderId}|${paymentId}`)
    .digest('hex');

  const sigBuf = Buffer.from(signature, 'utf8');
  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return res.status(403).json({
      success: false,
      message: 'अमान्य पेमेंट सिग्नेचर! सत्यापन अस्वीकृत किया गया।',
    });
  }

  if (!Array.isArray(db.paymentGatewayOrders)) db.paymentGatewayOrders = [];
  const gatewayOrder = db.paymentGatewayOrders.find(
    o => o.razorpayOrderId === orderId && o.userId.toLowerCase() === user.userId.toLowerCase()
  );
  if (!gatewayOrder) {
    return res.status(404).json({
      success: false,
      message: 'पेमेंट ऑर्डर रिकॉर्ड नहीं मिला।',
    });
  }

  if (gatewayOrder.status === 'paid') {
    return res.json({
      success: true,
      alreadyProcessed: true,
      coins: user.coins,
      user: sanitizeUserForRequest(user, req),
      message: 'यह भुगतान पहले ही सत्यापित कर आपके कॉइन्स जोड़े जा चुके हैं!',
    });
  }

  const totalCoinsCredit = gatewayOrder.coins + gatewayOrder.bonusCoins;
  const beforeCoins = user.coins || 0;
  user.coins = beforeCoins + totalCoinsCredit;

  gatewayOrder.status = 'paid';
  gatewayOrder.razorpayPaymentId = paymentId;
  gatewayOrder.paidAt = new Date().toISOString();

  if (!Array.isArray(db.coinRecharges)) db.coinRecharges = [];
  const rechargeRecord: CoinRechargeRequest = {
    id: `cr-gw-${Date.now()}`,
    userId: user.userId,
    userName: user.fullName,
    userPhone: user.phone,
    packId: gatewayOrder.packId || 'razorpay-pack',
    coins: gatewayOrder.coins,
    bonusCoins: gatewayOrder.bonusCoins,
    amount: gatewayOrder.amountInr,
    paymentUtr: paymentId,
    status: 'approved',
    createdAt: new Date().toISOString(),
  };
  db.coinRecharges.unshift(rechargeRecord);

  const createdTx = logCoinTransaction(db, user, {
    type: 'credit',
    category: 'coin_recharge',
    categoryLabel: 'ऑनलाइन UPI कॉइन रिचार्ज (Instant)',
    amount: totalCoinsCredit,
    balanceBefore: beforeCoins,
    balanceAfter: user.coins,
    description: `Razorpay Verified ₹${gatewayOrder.amountInr} → +${totalCoinsCredit} Coins (${paymentId})`,
  });

  db.notifications.unshift({
    id: `notif-gw-${Date.now()}`,
    userId: user.userId,
    title: `✅ +${totalCoinsCredit} Coins तुरंत जुड़ गए!`,
    message: `₹${gatewayOrder.amountInr} का ऑटोमेटेड UPI भुगतान (${paymentId}) सफल रहा। नया कॉइन बैलेंस: ${user.coins}।`,
    date: new Date().toISOString(),
    read: false,
    type: 'payment',
  });

  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId);

  return res.json({
    success: true,
    message: `🎉 ₹${gatewayOrder.amountInr} भुगतान सत्यापित! +${totalCoinsCredit} कॉइन्स तुरंत आपके वॉलेट में जुड़ गए।`,
    order: rechargeRecord,
    transaction: createdTx,
    coins: user.coins,
    user: sanitizeUserForRequest(user, req),
  });
});

// User's own coin recharge history
app.get('/api/game/user-recharges/:userId', (req, res) => {
  const { userId } = req.params;
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const recharges = (db.coinRecharges || []).filter(r => r.userId.toLowerCase() === user.userId.toLowerCase());
  res.json({ success: true, recharges });
});

// Admin: Get all Coin Recharge Orders
app.post('/api/admin/coin-recharges', (req, res) => {
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized Admin' });
  }
  res.json({
    success: true,
    coinRecharges: (db.coinRecharges || []).slice(),
  });
});

// Admin: Approve Coin Recharge Order and Credit Coins to User
app.post('/api/admin/coin-recharges/:id/approve', (req, res) => {
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized Admin' });
  }

  const { id } = req.params;
  if (!db.coinRecharges) db.coinRecharges = [];
  const order = db.coinRecharges.find(r => r.id === id);
  if (!order) {
    return res.status(404).json({ success: false, message: 'Recharge order not found' });
  }
  if (order.status === 'approved') {
    return res.status(400).json({ success: false, message: 'This recharge order is already approved' });
  }

  const user = db.users.find(u => u.userId === order.userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }

  const totalCoinsToAdd = (order.coins || 0) + (order.bonusCoins || 0);
  const balanceBefore = user.coins || 0;
  user.coins = balanceBefore + totalCoinsToAdd;

  order.status = 'approved';
  order.processedAt = new Date().toISOString();

  logCoinTransaction(db, user, {
    type: 'credit',
    category: 'recharge',
    categoryLabel: 'UPI कॉइन रिचार्ज',
    amount: totalCoinsToAdd,
    balanceBefore,
    balanceAfter: user.coins,
    description: `₹${order.amount} रिचार्ज स्वीकृत (UTR: ${order.paymentUtr}): +${totalCoinsToAdd} कॉइन्स`,
  });

  const tx = db.transactions.find(t => t.referenceId === order.id);
  if (tx) {
    tx.status = 'completed';
  }

  db.notifications.unshift({
    id: `notif-cr-ok-${Date.now()}`,
    userId: user.userId,
    title: '🎉 कॉइन रिचार्ज स्वीकृत!',
    message: `आपके ₹${order.amount} के रिचार्ज (UTR: ${order.paymentUtr}) को एडमिन द्वारा सत्यापित कर लिया गया है। आपके वॉलेट में +${totalCoinsToAdd} सिक्के जुड़ गए हैं!`,
    date: new Date().toISOString(),
    read: false,
    type: 'payment',
  });

  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId);
  res.json({
    success: true,
    message: `सफलतापूर्वक ${user.fullName} (${user.userId}) के खाते में +${totalCoinsToAdd} सिक्के जोड़े गए!`,
    order,
    user: sanitizeUserForClient(user),
  });
});

// Admin: Reject Coin Recharge Order
app.post('/api/admin/coin-recharges/:id/reject', (req, res) => {
  const { reason } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized Admin' });
  }

  const { id } = req.params;
  if (!db.coinRecharges) db.coinRecharges = [];
  const order = db.coinRecharges.find(r => r.id === id);
  if (!order) {
    return res.status(404).json({ success: false, message: 'Recharge order not found' });
  }

  order.status = 'rejected';
  order.processedAt = new Date().toISOString();
  order.rejectionReason = reason || 'अमान्य UTR नंबर / पेमेंट प्राप्त नहीं हुआ';

  const tx = db.transactions.find(t => t.referenceId === order.id);
  if (tx) {
    tx.status = 'failed';
  }

  db.notifications.unshift({
    id: `notif-cr-no-${Date.now()}`,
    userId: order.userId,
    title: '❌ कॉइन रिचार्ज अस्वीकृत',
    message: `आपके ₹${order.amount} के कॉइन रिचार्ज (UTR: ${order.paymentUtr}) को अस्वीकार कर दिया गया। कारण: ${order.rejectionReason}।`,
    date: new Date().toISOString(),
    read: false,
    type: 'payment',
  });

  saveDatabase(db);
  res.json({ success: true, message: 'रिचार्ज अनुरोध अस्वीकृत किया गया', order });
});

// 3. Coin-to-Cash Conversion Disabled (Coins are strictly for VIP, Frames, Gifts & Games)
app.post('/api/game/convert', (_req, res) => {
  return res.status(403).json({
    success: false,
    code: 'CONVERSION_DISABLED',
    message: 'कॉइन्स को नकद (Cash) में बदलने का सिस्टम बंद कर दिया गया है। कॉइन्स केवल VIP, फ्रेम, वॉइस गिफ्ट्स व इन-ऐप गेम्स के लिए उपयोग होते हैं।',
  });
});

// Claim Live Game Win (Verified against server-recorded activeGameWagers)
app.post('/api/game/claim-win', (req, res) => {
  const { userId, gameName, winAmount } = req.body;
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) {
    return;
  }

  const wager = db.activeGameWagers?.[user.userId];
  if (!wager) {
    return res.status(400).json({
      success: false,
      message: 'इस जीत के लिए कोई सक्रिय कॉइन बेट (Wager) नहीं मिला। पहले कॉइन्स से मैच शुरू करें।',
    });
  }

  const maxAllowedWin = wager.bet * 5;
  const win = Math.min(Math.max(0, Math.round(Number(winAmount) || 0)), maxAllowedWin);
  delete db.activeGameWagers![user.userId];

  if (win > 0) {
    const balanceBefore = user.coins || 0;
    user.coins = balanceBefore + win;
    user.totalCoinsWon = (user.totalCoinsWon || 0) + win;
    user.totalGamesWon = (user.totalGamesWon || 0) + 1;
    user.gameXp = (user.gameXp || 0) + Math.min(100, Math.max(10, Math.floor(win / 5)));
    user.gameLevel = calculateLevelFromXp(user.gameXp);

    logCoinTransaction(db, user, {
      type: 'credit',
      category: 'game_win',
      categoryLabel: String(gameName || wager.gameName),
      amount: win,
      balanceBefore,
      balanceAfter: user.coins,
      description: `${gameName || wager.gameName} जीत (बेट ${wager.bet}): +${win} कॉइन्स`,
    });

    if (!Array.isArray(db.gamePlayHistory)) db.gamePlayHistory = [];
    db.gamePlayHistory.unshift({
      id: `GP-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      userId: user.userId,
      userName: user.fullName,
      gameId: String(gameName || wager.gameName).toLowerCase().replace(/\s+/g, '-'),
      gameName: String(gameName || wager.gameName),
      betCoins: wager.bet,
      wonCoins: win,
      netChange: win - wager.bet,
      result: 'win',
      durationSeconds: 30,
      playedAt: new Date().toISOString(),
    });
  }

  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId);
  res.json({
    success: true,
    currentCoins: user.coins,
    coins: user.coins,
    gameXp: user.gameXp,
    gameLevel: user.gameLevel,
    user: sanitizeUserForRequest(user, req),
  });
});

// Daily Lucky Spin (Free once every 24 hours, random coin reward + Coin Ledger entry)
app.post('/api/game/daily-lucky-spin', (req, res) => {
  const { userId } = req.body;
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) {
    return;
  }

  const now = Date.now();
  const cooldownMs = 24 * 60 * 60 * 1000;
  if (user.lastDailySpin) {
    const lastSpinTime = new Date(user.lastDailySpin).getTime();
    if (!Number.isNaN(lastSpinTime)) {
      const elapsed = now - lastSpinTime;
      if (elapsed < cooldownMs) {
        const remainingMs = cooldownMs - elapsed;
        const hours = Math.floor(remainingMs / (1000 * 60 * 60));
        const mins = Math.floor((remainingMs % (1000 * 60 * 60)) / (1000 * 60));
        return res.status(400).json({
          success: false,
          cooldownActive: true,
          remainingMs,
          message: `अगला स्पिन ${hours} घंटे ${mins} मिनट बाद उपलब्ध होगा। (24 घंटे में 1 बार)`,
        });
      }
    }
  }

  const balanceBefore = Number(user.coins || 0);

  const SECTORS = [
    { id: 0, title: '10 Coins', label: '🪙 +10 Coins', type: 'coins', value: 10, charms: 5, xp: 15, weight: 0.22 },
    { id: 1, title: '25 Coins', label: '💰 +25 Coins', type: 'coins', value: 25, charms: 10, xp: 20, weight: 0.20 },
    { id: 2, title: '50 Coins', label: '✨ +50 Coins', type: 'coins', value: 50, charms: 15, xp: 30, weight: 0.15 },
    { id: 3, title: '100 Coins', label: '👑 +100 Coins', type: 'coins', value: 100, charms: 30, xp: 50, weight: 0.08 },
    { id: 4, title: '15 Coins', label: '💎 +15 Coins', type: 'coins', value: 15, charms: 8, xp: 20, weight: 0.18 },
    { id: 5, title: '40 Coins', label: '⚡ +40 Coins', type: 'coins', value: 40, charms: 15, xp: 25, weight: 0.10 },
    { id: 6, title: '200 Jackpot', label: '🌟 +200 Coins', type: 'coins', value: 200, charms: 50, xp: 100, weight: 0.02 },
    { id: 7, title: '75 Coins', label: '🎁 +75 Coins', type: 'coins', value: 75, charms: 20, xp: 40, weight: 0.05 },
  ];

  let r = Math.random();
  let sectorIndex = 0;
  for (let i = 0; i < SECTORS.length; i++) {
    r -= SECTORS[i].weight;
    if (r <= 0) {
      sectorIndex = i;
      break;
    }
  }
  const reward = SECTORS[sectorIndex];
  const coinsWon = reward.value;
  const nowIso = new Date(now).toISOString();

  user.coins = balanceBefore + coinsWon;
  user.totalCoinsWon = (user.totalCoinsWon || 0) + coinsWon;
  user.charms = (user.charms || 0) + (reward.charms || 0);
  user.gameXp = (user.gameXp || 0) + (reward.xp || 0);
  user.gameLevel = calculateLevelFromXp(user.gameXp);
  user.lastDailySpin = nowIso;
  (user as any).updatedAt = nowIso;
  incrementUserTaskProgress(user, 'game_played', 1);

  logCoinTransaction(db, user, {
    type: 'credit',
    category: 'fortune_spin',
    categoryLabel: 'डेली लकी स्पिन',
    amount: coinsWon,
    balanceBefore,
    balanceAfter: user.coins,
    description: `डेली लकी स्पिन रिवॉर्ड -> +${coinsWon} Coins (${reward.title})`,
  });
  const latestTransaction = db.coinTransactions?.[0] || null;

  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId);
  res.json({
    success: true,
    message: `बधाई हो! डेली लकी स्पिन से आपको +${coinsWon} Coins मिले! 🎉`,
    reward,
    sectorIndex,
    coinsWon,
    coins: user.coins,
    charms: user.charms,
    gameXp: user.gameXp,
    gameLevel: user.gameLevel,
    lastDailySpin: user.lastDailySpin,
    transaction: latestTransaction,
    user: sanitizeUserForRequest(user, req),
  });
});

// Helper: Build Daily Game Hub Payload
function buildDailyHubPayload(user: UserProfile) {
  const today = getTodayDateString();
  const yesterday = getYesterdayDateString(today);
  const intel = getDailyIntelForDate(today);
  const fullQuiz = getDailyQuizForDate(today);
  const spotlightGame = getSpotlightGameForDate(today);

  const timeMeta = getVerifiedLiveIstTimeMeta();
  const lastCheckIn = user.lastDailyCheckInDate || '';
  const claimedToday = lastCheckIn === today;
  const rawStreak = Number(user.loginStreak || 0);
  const isConsecutiveFromYesterday = Boolean(lastCheckIn && lastCheckIn === yesterday && rawStreak > 0);
  const streakMissedReset = Boolean(lastCheckIn && !claimedToday && !isConsecutiveFromYesterday && rawStreak > 0);
  // Strict consecutive rule: miss even 1 day -> resets cleanly back to Day 1!
  const effectiveStreak = claimedToday
    ? rawStreak
    : isConsecutiveFromYesterday
    ? rawStreak
    : 0;
  const nextDayNumber = claimedToday
    ? Math.max(1, ((effectiveStreak - 1) % 7) + 1)
    : (effectiveStreak % 7) + 1;

  const schedule = SEVEN_DAY_CHECKIN_REWARDS.map(item => {
    const completedDaysInCycle = claimedToday
      ? ((effectiveStreak - 1) % 7) + 1
      : (effectiveStreak % 7);
    const isClaimedInCycle = !streakMissedReset && item.day <= completedDaysInCycle;
    const isToday = !claimedToday && item.day === nextDayNumber;
    return {
      ...item,
      claimed: isClaimedInCycle,
      isToday,
    };
  });

  const playedToday = user.dailyFreeGameDate === today ? Number(user.dailyFreeGamesPlayed || 0) : 0;
  const coinBoosterActive = Boolean(
    user.coinBoosterUntil && new Date(user.coinBoosterUntil).getTime() > Date.now()
  );

  const topDailyPlayers = [...db.users]
    .sort((a, b) => (b.gameXp || 0) - (a.gameXp || 0) || (b.coins || 0) - (a.coins || 0))
    .slice(0, 5)
    .map(u => ({
      userId: u.userId,
      fullName: u.fullName,
      username: u.username,
      avatar: u.avatar,
      gameLevel: u.gameLevel || 1,
      gameXp: u.gameXp || 0,
      coins: u.coins || 0,
      totalGamesWon: u.totalGamesWon || 0,
    }));

  return {
    today,
    timeMeta,
    intel,
    quiz: {
      id: fullQuiz.id,
      topic: fullQuiz.topic,
      question: fullQuiz.question,
      options: fullQuiz.options,
      coinReward: coinBoosterActive ? fullQuiz.coinReward * 2 : fullQuiz.coinReward,
      xpReward: fullQuiz.xpReward,
      alreadyAnswered: user.dailyQuizDate === today,
    },
    spotlightGame,
    checkIn: {
      canClaimToday: !claimedToday,
      currentStreak: effectiveStreak,
      nextDayNumber,
      streakAtRisk: streakMissedReset,
      streakMissedReset,
      streakShields: Number(user.streakShields || 0),
      schedule,
    },
    freePlay: {
      playedToday,
      dailyLimit: FREE_SKILL_PLAY_DAILY_LIMIT,
      remaining: Math.max(0, FREE_SKILL_PLAY_DAILY_LIMIT - playedToday),
      coinBoosterActive,
      coinBoosterUntil: coinBoosterActive ? user.coinBoosterUntil : null,
    },
    topDailyPlayers,
  };
}

// Live IST Midnight Clock API
app.get('/api/time/live', (_req, res) => {
  res.json({ success: true, timeMeta: getVerifiedLiveIstTimeMeta() });
});

// 3A. GET Daily Fresh Hub (Rotating Knowledge Intel, Daily Quiz, 7-Day Streak, Free Play Cap, Leaderboard)
app.get('/api/game/daily-hub/:userId', (req, res) => {
  const uid = decodeURIComponent(req.params.userId || '').trim();
  const user = db.users.find(u => u.userId.toLowerCase() === uid.toLowerCase() || u.id === uid);
  if (!requireUserSession(req, res, user)) return;
  const sessionToken = String(req.headers['x-session-token'] || req.query?.token || '').trim();
  ensureDailyTaskState(user);
  const hub = buildDailyHubPayload(user);
  res.json({ success: true, hub, timeMeta: hub.timeMeta, user: sanitizeUserForClient(user, sessionToken) });
});

// 3B. Claim Daily 7-Day Check-In Streak (+5c -> +50c Mega Chest, supports Streak Shield)
app.post('/api/game/daily-checkin', (req, res) => {
  const { userId, useShield } = req.body;
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) {
    return;
  }

  const today = getTodayDateString();
  const yesterday = getYesterdayDateString(today);
  if (user.lastDailyCheckInDate === today) {
    return res.status(400).json({
      success: false,
      message: 'आज का डेली चेक-इन रिवॉर्ड पहले ही क्लेम किया जा चुका है! कल फिर आएं।',
    });
  }

  let newStreak = 1;
  let shieldConsumed = false;
  const prevDate = user.lastDailyCheckInDate || '';
  const prevStreak = Number(user.loginStreak || 0);

  if (prevDate === yesterday) {
    newStreak = prevStreak + 1;
  } else if (prevDate && prevStreak > 0) {
    // Missed at least one day
    if (useShield && Number(user.streakShields || 0) > 0) {
      user.streakShields = Number(user.streakShields || 0) - 1;
      newStreak = prevStreak + 1;
      shieldConsumed = true;
    } else {
      newStreak = 1;
    }
  }

  const dayIndex = (newStreak - 1) % 7;
  const rewardDef = SEVEN_DAY_CHECKIN_REWARDS[dayIndex];
  const boosterActive = Boolean(
    user.coinBoosterUntil && new Date(user.coinBoosterUntil).getTime() > Date.now()
  );
  const vipCfg = getVipConfig(user.vipTier);
  const coinsEarned = rewardDef.coins + (boosterActive ? 5 : 0);
  const xpEarned = Math.round(rewardDef.xp * (vipCfg?.bonusXpMultiplier || 1) * (boosterActive ? 1.5 : 1));

  const balanceBefore = user.coins || 0;
  user.coins = balanceBefore + coinsEarned;
  user.gameXp = (user.gameXp || 0) + xpEarned;
  user.gameLevel = calculateLevelFromXp(user.gameXp);
  user.loginStreak = newStreak;
  user.lastDailyCheckInDate = today;
  ensureDailyTaskState(user);
  user.todayActiveness = Math.min(100, Number(user.todayActiveness || 0) + 5);
  if (!Array.isArray(user.daysPlayed)) user.daysPlayed = [];
  if (!user.daysPlayed.includes(today)) user.daysPlayed.push(today);
  user.totalDaysPlayed = user.daysPlayed.length;

  logCoinTransaction(db, user, {
    type: 'credit',
    category: 'daily_checkin',
    categoryLabel: `Day ${rewardDef.day} Check-In Streak`,
    amount: coinsEarned,
    balanceBefore,
    balanceAfter: user.coins,
    description: `${rewardDef.label} (Streak #${newStreak}${shieldConsumed ? ' · 🛡️ Shield Used' : ''}): +${coinsEarned} कॉइन्स व +${xpEarned} EXP`,
  });

  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId);
  const hub = buildDailyHubPayload(user);
  res.json({
    success: true,
    message: `🎉 ${rewardDef.label} पूरा! +${coinsEarned} कॉइन्स और +${xpEarned} EXP मिले!${shieldConsumed ? ' (🛡️ स्ट्रीक शील्ड से स्ट्रीक सुरक्षित रही!)' : ''}`,
    coinsEarned,
    xpEarned,
    newStreak,
    shieldConsumed,
    hub,
    user: sanitizeUserForRequest(user, req),
  });
});

// 3C. Answer Today's Fresh Knowledge Trivia Quiz (+10 Coins + 25 EXP, 2x with Booster)
app.post('/api/game/daily-quiz', (req, res) => {
  const { userId, selectedIndex } = req.body;
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) {
    return;
  }

  const today = getTodayDateString();
  if (user.dailyQuizDate === today) {
    return res.status(400).json({
      success: false,
      message: 'आज का डेली नॉलेज क्विज़ पहले ही पूरा हो चुका है! कल नया सवाल मिलेगा।',
    });
  }

  const quiz = getDailyQuizForDate(today);
  const idx = Number(selectedIndex);
  if (!Number.isInteger(idx) || idx < 0 || idx >= quiz.options.length) {
    return res.status(400).json({ success: false, message: 'कृपया एक मान्य विकल्प चुनें।' });
  }

  const isCorrect = idx === quiz.correctIndex;
  const boosterActive = Boolean(
    user.coinBoosterUntil && new Date(user.coinBoosterUntil).getTime() > Date.now()
  );
  const vipCfg = getVipConfig(user.vipTier);

  const baseCoins = isCorrect ? quiz.coinReward : 2; // Learning bonus even on attempt
  const coinsEarned = boosterActive ? baseCoins * 2 : baseCoins;
  const baseXp = isCorrect ? quiz.xpReward : 10;
  const xpEarned = Math.round(baseXp * (vipCfg?.bonusXpMultiplier || 1) * (boosterActive ? 1.5 : 1));

  const balanceBefore = user.coins || 0;
  user.coins = balanceBefore + coinsEarned;
  user.gameXp = (user.gameXp || 0) + xpEarned;
  user.gameLevel = calculateLevelFromXp(user.gameXp);
  user.dailyQuizDate = today;
  if (isCorrect) {
    user.dailyQuizCorrectCount = (user.dailyQuizCorrectCount || 0) + 1;
  }

  logCoinTransaction(db, user, {
    type: 'credit',
    category: 'daily_quiz',
    categoryLabel: isCorrect ? 'डेली क्विज़ सही जवाब' : 'डेली क्विज़ प्रयास बोनस',
    amount: coinsEarned,
    balanceBefore,
    balanceAfter: user.coins,
    description: `${quiz.topic} — ${isCorrect ? 'सही जवाब!' : 'सीखने का बोनस'}: +${coinsEarned} कॉइन्स व +${xpEarned} EXP`,
  });

  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId);
  const hub = buildDailyHubPayload(user);
  res.json({
    success: true,
    isCorrect,
    correctIndex: quiz.correctIndex,
    explanation: quiz.explanation,
    coinsEarned,
    xpEarned,
    message: isCorrect
      ? `🧠 शानदार! सही जवाब — +${coinsEarned} कॉइन्स और +${xpEarned} EXP प्राप्त हुए!`
      : `💡 ${quiz.explanation} (प्रयास बोनस: +${coinsEarned} कॉइन्स व +${xpEarned} EXP)`,
    hub,
    user: sanitizeUserForRequest(user, req),
  });
});

// 3D. Free-to-Earn Skill Play (0-Coin players can play real matches & win Coins + EXP!)
app.post('/api/game/skill-play', (req, res) => {
  const { userId, gameName, outcome, score } = req.body;
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) {
    return;
  }
  if (user.isFrozen) {
    return res.status(403).json({
      success: false,
      code: 'ACCOUNT_FROZEN',
      message: `🔒 आपका खाता एडमिन द्वारा फ्रीज़ है (${user.frozenReason || 'Admin Security Hold'})।`,
    });
  }

  const today = getTodayDateString();
  if (user.dailyFreeGameDate !== today) {
    user.dailyFreeGameDate = today;
    user.dailyFreeGamesPlayed = 0;
  }

  const playedSoFar = Number(user.dailyFreeGamesPlayed || 0);
  const withinDailyRewardCap = playedSoFar < FREE_SKILL_PLAY_DAILY_LIMIT;

  const isWin = outcome === 'win';
  const spotlight = getSpotlightGameForDate(today);
  const cleanGameKey = String(gameName || 'skill').toLowerCase().trim();
  const isSpotlightMatch = spotlight.key === cleanGameKey;
  const boosterActive = Boolean(
    user.coinBoosterUntil && new Date(user.coinBoosterUntil).getTime() > Date.now()
  );
  const vipCfg = getVipConfig(user.vipTier);

  let coinsEarned = 0;
  let xpEarned = 8;

  if (withinDailyRewardCap) {
    const baseCoins = isWin ? 10 : 3;
    const spotlightBonus = isWin && isSpotlightMatch ? spotlight.extraCoins : 0;
    coinsEarned = (baseCoins + spotlightBonus) * (boosterActive ? 2 : 1);
    xpEarned = Math.round((isWin ? 25 : 10) * (isSpotlightMatch ? 1.5 : 1) * (vipCfg?.bonusXpMultiplier || 1) * (boosterActive ? 1.5 : 1));
    user.dailyFreeGamesPlayed = playedSoFar + 1;
  } else {
    xpEarned = 5;
  }

  const balanceBefore = user.coins || 0;
  user.coins = balanceBefore + coinsEarned;
  user.gameXp = (user.gameXp || 0) + xpEarned;
  user.gameLevel = calculateLevelFromXp(user.gameXp);
  user.totalGamesPlayed = (user.totalGamesPlayed || 0) + 1;
  if (isWin) {
    user.totalGamesWon = (user.totalGamesWon || 0) + 1;
    user.totalCoinsWon = (user.totalCoinsWon || 0) + coinsEarned;
  }
  if (!Array.isArray(user.daysPlayed)) user.daysPlayed = [];
  if (!user.daysPlayed.includes(today)) user.daysPlayed.push(today);
  user.totalDaysPlayed = user.daysPlayed.length;
  incrementUserTaskProgress(user, 'game_played', 1);

  if (coinsEarned > 0) {
    logCoinTransaction(db, user, {
      type: 'credit',
      category: 'skill_game_reward',
      categoryLabel: `${String(gameName || 'Skill Match')} (Free Earn)`,
      amount: coinsEarned,
      balanceBefore,
      balanceAfter: user.coins,
      description: `${String(gameName || 'Skill Game')} ${isWin ? 'जीत' : 'भागीदारी'}${isSpotlightMatch ? ' · ⭐ 2x Spotlight' : ''}${boosterActive ? ' · ⚡ 2x Pass' : ''}: +${coinsEarned} कॉइन्स`,
    });
  }

  if (!Array.isArray(db.gamePlayHistory)) db.gamePlayHistory = [];
  db.gamePlayHistory.unshift({
    id: `GP-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    userId: user.userId,
    userName: user.fullName,
    gameId: cleanGameKey,
    gameName: `${String(gameName || 'Skill Game')} (Free)`,
    betCoins: 0,
    wonCoins: coinsEarned,
    netChange: coinsEarned,
    result: isWin ? 'win' : 'reward',
    durationSeconds: 20,
    playedAt: new Date().toISOString(),
    details: score !== undefined ? `Score: ${score}` : undefined,
  });
  if (db.gamePlayHistory.length > 3000) db.gamePlayHistory = db.gamePlayHistory.slice(0, 3000);

  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId);
  const hub = buildDailyHubPayload(user);
  res.json({
    success: true,
    isWin,
    withinDailyRewardCap,
    isSpotlightMatch,
    boosterActive,
    coinsEarned,
    xpEarned,
    currentCoins: user.coins,
    newBalance: user.coins,
    message: withinDailyRewardCap
      ? `${isWin ? '🎉 शानदार जीत!' : '👏 बढ़िया प्रयास!'} +${coinsEarned} कॉइन्स और +${xpEarned} EXP मिले! (आज ${user.dailyFreeGamesPlayed}/${FREE_SKILL_PLAY_DAILY_LIMIT} फ्री रिवॉर्ड राउंड)`
      : `प्रैक्टिस राउंड पूरा! आज के ${FREE_SKILL_PLAY_DAILY_LIMIT} फ्री कॉइन राउंड पूरे हो चुके हैं — प्रो कॉइन टेबल खेलें या कल फिर आएं! (+${xpEarned} EXP)`,
    hub,
    user: sanitizeUserForRequest(user, req),
  });
});

// 3E. Buy Coin Power-Up / Utility Booster (2x Coin Surge Pass or Streak Shield)
app.post('/api/game/buy-booster', (req, res) => {
  const { userId, boosterId } = req.body;
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) {
    return;
  }

  const booster = COIN_UTILITY_BOOSTERS.find(b => b.id === boosterId);
  if (!booster) {
    return res.status(404).json({ success: false, message: 'Booster not found' });
  }

  const balanceBefore = user.coins || 0;
  if (balanceBefore < booster.coinPrice) {
    return res.status(400).json({
      success: false,
      code: 'INSUFFICIENT_COINS',
      requiredCoins: booster.coinPrice,
      currentCoins: balanceBefore,
      message: `${booster.hindiName} के लिए ${booster.coinPrice} कॉइन्स चाहिए (आपके पास: ${balanceBefore})। पहले फ्री स्किल गेम या डेली क्विज़ से कॉइन्स जीतें!`,
    });
  }

  user.coins = balanceBefore - booster.coinPrice;
  user.totalCoinsSpent = (user.totalCoinsSpent || 0) + booster.coinPrice;

  if (booster.id === 'booster_2x_24h') {
    const currentExpiry = user.coinBoosterUntil && new Date(user.coinBoosterUntil).getTime() > Date.now()
      ? new Date(user.coinBoosterUntil).getTime()
      : Date.now();
    user.coinBoosterUntil = new Date(currentExpiry + 24 * 60 * 60 * 1000).toISOString();
  } else if (booster.id === 'streak_shield') {
    user.streakShields = Number(user.streakShields || 0) + 1;
  }

  logCoinTransaction(db, user, {
    type: 'debit',
    category: 'coin_booster',
    categoryLabel: booster.name,
    amount: booster.coinPrice,
    balanceBefore,
    balanceAfter: user.coins,
    description: `${booster.hindiName} सक्रिय (-${booster.coinPrice} Coins)`,
  });

  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId);
  const hub = buildDailyHubPayload(user);
  res.json({
    success: true,
    message: `⚡ ${booster.hindiName} सफलतापूर्वक अनलॉक हो गया!`,
    booster,
    hub,
    user: sanitizeUserForRequest(user, req),
  });
});

// 4. Send Room / Family / Profile Gift (ESP PLAY Stage + Gift Wall + Gift History + PK Battle)
const SERVER_LEGACY_GIFT_MAP: Record<string, { id: string; name: string; icon: string }> = {
  g1: { id: 'pop_2', name: 'Red Rose', icon: '🌹' },
  g2: { id: 'pop_4', name: 'Choco Delight', icon: '🍫' },
  g3: { id: 'pop_5', name: 'Diamond Ring', icon: '💍' },
  g4: { id: 'lux_1', name: 'Super Ferrari', icon: '🏎️' },
  g5: { id: 'diwali_4', name: 'Sky Rocket Dhamaka', icon: '🚀' },
  g6: { id: 'lux_2', name: 'Emperor Crown', icon: '👑' },
  g7: { id: 'lux_3', name: 'Magic Castle', icon: '🏰' },
};

app.post('/api/game/send-gift', (req, res) => {
  const {
    senderId,
    targetName,
    targetUserId,
    giftId,
    giftName,
    giftIcon,
    coinCost,
    charmValue,
    quantity,
    context,
    roomId,
    familyId,
    pkSide,
    comboStreak,
  } = req.body || {};

  const sender = db.users.find(
    u =>
      u.userId.toLowerCase() === String(senderId || '').trim().toLowerCase() ||
      u.id.toLowerCase() === String(senderId || '').trim().toLowerCase()
  );
  if (!requireUserSession(req, res, sender)) {
    return;
  }

  if (sender.isFrozen) {
    return res.status(403).json({
      success: false,
      code: 'ACCOUNT_FROZEN',
      message: `🔒 आपका खाता एडमिन द्वारा फ्रीज़ है (${sender.frozenReason || 'Admin Security Hold'})।`,
    });
  }

  const qty = Math.min(9999, Math.max(1, Math.round(Number(quantity) || 1)));
  const streak = Math.min(999, Math.max(1, Math.round(Number(comboStreak) || 1)));

  // Authoritative canonical gift lookup & server-side price/charm validation
  const rawKey = String(giftId || giftName || 'pop_2').trim();
  const mapped = SERVER_LEGACY_GIFT_MAP[rawKey];
  const canonicalId = mapped ? mapped.id : resolveCanonicalGiftId(rawKey, String(giftName || ''));
  const catalogItem = ALL_GIFTS_CATALOG.find(item => item.id === canonicalId);

  const gKey = catalogItem ? catalogItem.id : (mapped ? mapped.id : rawKey);
  const canonicalName = catalogItem
    ? catalogItem.name
    : mapped
    ? mapped.name
    : String(giftName || 'Gift').replace(/^\d+x\s+/i, '').trim() || 'Gift';
  const canonicalIcon = catalogItem ? catalogItem.icon : mapped ? mapped.icon : String(giftIcon || '🎁');

  const unitCoinCost = catalogItem
    ? catalogItem.coinCost
    : Math.max(1, Math.round((Number(coinCost) || 10) / qty));
  const cost = unitCoinCost * qty;

  const balanceBefore = sender.coins || 0;
  if (balanceBefore < cost) {
    return res.status(400).json({
      success: false,
      code: 'INSUFFICIENT_COINS',
      requiredCoins: cost,
      currentCoins: balanceBefore,
      message: `गिफ्ट भेजने के लिए ${cost} सिक्के चाहिए! आपके पास केवल ${balanceBefore} सिक्के हैं।`,
    });
  }

  const baseCatalogCharms = catalogItem
    ? catalogItem.charmValue * qty
    : Math.max(1, Math.round(Number(charmValue) || cost));
  // Bound combo multiplier at max 2x of catalog base charms so charm values cannot be spoofed
  const requestedCharms = Math.max(baseCatalogCharms, Math.round(Number(charmValue) || baseCatalogCharms));
  const charmsVal = catalogItem
    ? Math.min(baseCatalogCharms * 2, requestedCharms)
    : Math.min(cost * 2, requestedCharms);

  sender.coins = balanceBefore - cost;

  // Gift Combo Coin Cashback Return (for multi-gift combo x10+ or rapid combo streak x2+)
  let cashbackCoins = 0;
  let cashbackRate = 0;
  if (qty >= 10 || streak >= 2) {
    if (qty >= 520 || streak >= 6) cashbackRate = 0.15;
    else if (qty >= 99 || streak >= 4) cashbackRate = 0.12;
    else if (qty >= 66 || streak >= 3) cashbackRate = 0.10;
    else cashbackRate = 0.08;

    const rawReturn = Math.max(1, Math.floor(cost * cashbackRate));
    cashbackCoins = cost > 1 ? Math.min(cost - 1, rawReturn) : 0;
    if (cashbackCoins > 0) {
      sender.coins += cashbackCoins;
    }
  }
  const cashbackMessage =
    cashbackCoins > 0
      ? `🎁 Combo Coin Return! आपको x${Math.max(qty, streak)} कॉम्बो बोनस से +${cashbackCoins} Coins वापस मिले!`
      : '';

  sender.totalCoinsSpent = (sender.totalCoinsSpent || 0) + cost;
  sender.charms = (sender.charms || 0) + Math.round(charmsVal * 0.2);
  sender.gameXp = (sender.gameXp || 0) + Math.max(10, Math.round(cost * 0.5));
  sender.gameLevel = calculateLevelFromXp(sender.gameXp);
  incrementUserTaskProgress(sender, 'gift_sent', 1);

  const cleanTargetUserId = String(targetUserId || '').trim().toLowerCase();
  const cleanTargetName = String(targetName || '').trim().replace(/^@+/, '').toLowerCase();
  const recipient = cleanTargetUserId
    ? db.users.find(
        u =>
          u.userId.toLowerCase() === cleanTargetUserId ||
          u.id.toLowerCase() === cleanTargetUserId ||
          String(u.gamingId || '').trim().toLowerCase() === cleanTargetUserId
      )
    : cleanTargetName && !cleanTargetName.includes('entire room') && !cleanTargetName.includes('stage')
      ? db.users.find(
          u =>
            u.userId.toLowerCase() === cleanTargetName ||
            (u.username || '').toLowerCase() === cleanTargetName ||
            (u.fullName || '').trim().toLowerCase() === cleanTargetName
        )
      : undefined;

  const nowIso = new Date().toISOString();

  // Recipient Coins Return (50% coin share credited to gift receiver when receiver !== sender; deflationary <= 65% combined with max 15% sender combo cashback)
  const recipientCoinsReturn =
    recipient && recipient.userId !== sender.userId
      ? cost >= 2
        ? Math.max(1, Math.floor(cost * 0.5))
        : 0
      : 0;

  let recipientReturnTx: CoinTransactionRecord | undefined;
  if (recipient) {
    if (recipient.userId !== sender.userId) {
      recipient.charms = (recipient.charms || 0) + charmsVal;
      if (recipientCoinsReturn > 0) {
        const recBalBefore = recipient.coins || 0;
        recipient.coins = recBalBefore + recipientCoinsReturn;
        recipientReturnTx = logCoinTransaction(db, recipient, {
          type: 'credit',
          category: 'gift_received',
          categoryLabel: 'गिफ्ट कॉइन रिटर्न',
          amount: recipientCoinsReturn,
          balanceBefore: recBalBefore,
          balanceAfter: recipient.coins,
          description: `🎁 ${sender.fullName} से ${qty}x ${canonicalName} प्राप्त करने पर +${recipientCoinsReturn} Coins Return (+${charmsVal} Charms)`,
        });
      }
    }
    if (!recipient.receivedGifts || typeof recipient.receivedGifts !== 'object') {
      recipient.receivedGifts = {};
    }
    const prevGift = recipient.receivedGifts[gKey];
    recipient.receivedGifts[gKey] = {
      id: gKey,
      name: canonicalName,
      icon: canonicalIcon,
      count: (prevGift?.count || 0) + qty,
      coinCost: unitCoinCost,
      charmValue: catalogItem ? catalogItem.charmValue : Math.round(charmsVal / qty),
      coinsReturned: (prevGift?.coinsReturned || 0) + recipientCoinsReturn,
      lastReceivedAt: nowIso,
      lastSenderName: sender.fullName,
    };

    // Boost intimacy points for any active mutual Relationship Bond / CP tag
    if (Array.isArray(sender.activeRelationships)) {
      sender.activeRelationships.forEach(b => {
        if (b.partnerUserId === recipient.userId && b.status === 'accepted') {
          b.intimacyPoints = (b.intimacyPoints || 0) + cost;
        }
      });
    }
    if (Array.isArray(recipient.activeRelationships)) {
      recipient.activeRelationships.forEach(b => {
        if (b.partnerUserId === sender.userId && b.status === 'accepted') {
          b.intimacyPoints = (b.intimacyPoints || 0) + cost;
        }
      });
    }
  }

  // Record permanent Gift History entry
  if (!Array.isArray(db.giftHistory)) db.giftHistory = [];
  const giftCtx: GiftHistoryRecord['context'] =
    context === 'family_chat' || familyId ? 'family_chat' : context === 'profile' ? 'profile' : 'voice_room';
  const giftRecord: GiftHistoryRecord = {
    id: `GH-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    senderId: sender.userId,
    senderName: sender.fullName,
    senderAvatar: sender.avatar,
    recipientId: recipient?.userId || String(targetUserId || '').trim() || 'STAGE',
    recipientName: recipient?.fullName || String(targetName || 'Voice Stage'),
    recipientAvatar: recipient?.avatar,
    giftId: gKey,
    giftName: canonicalName,
    giftIcon: canonicalIcon,
    quantity: qty,
    coinCost: cost,
    charmValue: charmsVal,
    unitCoinCost,
    cashbackCoins,
    recipientCoinsReturn,
    coinsSpent: cost,
    charmsEarned: charmsVal,
    ledgerVerified: true,
    context: giftCtx,
    roomId: roomId || undefined,
    familyId: familyId || undefined,
    createdAt: nowIso,
  };
  db.giftHistory.unshift(giftRecord);
  db.giftHistory.sort((a, b) => (Date.parse(b.createdAt) || 0) - (Date.parse(a.createdAt) || 0));
  if (db.giftHistory.length > 5000) db.giftHistory = db.giftHistory.slice(0, 5000);

  // If sent inside an active Voice Room, update room charms, PK score & stage chat
  let updatedRoomSummary: any = undefined;
  if (roomId) {
    const rooms = getOrCreateRooms(db);
    const room = rooms.find(r => r.id === roomId || String(r.roomAddress) === String(roomId));
    if (room) {
      const tierSpec = getVoiceRoomTierSpec(room.roomTier);
      const effectiveCharms = Math.round(charmsVal * (tierSpec.pkBoostMultiplier || 1));
      room.roomCharms = (room.roomCharms || 0) + effectiveCharms;
      if (room.pkBattle?.active) {
        if (pkSide === 'blue' || (recipient && recipient.userId !== room.hostUserId && pkSide !== 'red')) {
          room.pkBattle.blueScore = (room.pkBattle.blueScore || 0) + effectiveCharms;
        } else {
          room.pkBattle.redScore = (room.pkBattle.redScore || 0) + effectiveCharms;
        }
      }
      if (!Array.isArray(room.chatMessages)) room.chatMessages = [];
      room.chatMessages.push({
        id: `rgift-${Date.now()}`,
        senderId: sender.userId,
        sender: sender.fullName,
        senderRoll: sender.userId,
        senderAvatar: sender.avatar,
        isGift: true,
        text: `${canonicalIcon} ${sender.fullName} ने ${recipient?.fullName || targetName || 'Stage'} को ${qty}x ${canonicalName} भेजा! (+${effectiveCharms} Charms ✨${recipientCoinsReturn > 0 ? ` · +${recipientCoinsReturn} 🪙 Return` : ''})${cashbackCoins > 0 ? ` · 🪙 +${cashbackCoins} Combo Return!` : ''}`,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
      updatedRoomSummary = buildRoomDetailPayload(room, sender.userId);
    }
  }

  // If sent inside an ESP Family chat, credit Family Charms & Family Chat stream
  if (familyId && Array.isArray(db.families)) {
    const fam = db.families.find(f => f.id === familyId);
    if (fam) {
      fam.familyCharms = (fam.familyCharms || 0) + charmsVal;
      if (!Array.isArray(fam.chatMessages)) fam.chatMessages = [];
      fam.chatMessages.push({
        id: `fgift-${Date.now()}`,
        familyId: fam.id,
        senderId: sender.userId,
        senderName: sender.fullName,
        senderAvatar: sender.avatar,
        senderRole: (fam.members.find(m => m.userId === sender.userId)?.role) || 'Member',
        text: `${canonicalIcon} ${sender.fullName} ने ${recipient?.fullName || targetName || fam.name} को ${qty}x ${canonicalName} भेंट किया! (+${charmsVal} Family Charms${recipientCoinsReturn > 0 ? ` · +${recipientCoinsReturn} 🪙 Return` : ''})${cashbackCoins > 0 ? ` · 🪙 +${cashbackCoins} Combo Return!` : ''}`,
        isGift: true,
        giftId: gKey,
        giftName: canonicalName,
        giftIcon: canonicalIcon,
        giftQuantity: qty,
        recipientName: recipient?.fullName || targetName || fam.name,
        coinCost: cost,
        createdAt: nowIso,
      });
      if (fam.chatMessages.length > 200) fam.chatMessages = fam.chatMessages.slice(-200);
    }
  }

  const debitTx = logCoinTransaction(db, sender, {
    type: 'debit',
    category: 'gift_sent',
    categoryLabel: giftCtx === 'family_chat' ? 'फैमिली गिफ्ट भेंट' : giftCtx === 'profile' ? 'प्रोफाइल गिफ्ट भेंट' : 'रूम गिफ्ट भेंट',
    amount: cost,
    balanceBefore,
    balanceAfter: balanceBefore - cost,
    description: `${recipient?.fullName || targetName || 'रूम स्टेज'} को ${qty}x ${canonicalName} भेंट किया (-${cost} कॉइन्स)`,
  });

  let cashbackTx: CoinTransactionRecord | undefined;
  if (cashbackCoins > 0) {
    cashbackTx = logCoinTransaction(db, sender, {
      type: 'credit',
      category: 'daily_task',
      categoryLabel: 'गिफ्ट कॉम्बो कॉइन रिटर्न',
      amount: cashbackCoins,
      balanceBefore: balanceBefore - cost,
      balanceAfter: sender.coins,
      description: `🎁 ${qty}x ${canonicalName} (Combo x${Math.max(qty, streak)}) पर +${cashbackCoins} Coins Return`,
    });
  }

  db.chatMessages.push({
    id: `gift-${Date.now()}`,
    roomId: 'room-global',
    senderId: sender.userId,
    senderName: sender.fullName,
    senderRollNumber: sender.userId,
    senderAvatar: sender.avatar,
    text: `🎁 [गिफ्ट भेजा] ${sender.fullName} ने ${recipient?.fullName || targetName || 'रूम स्टेज'} को ${qty}x ${canonicalName} भेंट किया! (+${charmsVal} Charms ✨${recipientCoinsReturn > 0 ? ` · +${recipientCoinsReturn} 🪙 Return` : ''})${cashbackCoins > 0 ? ` · 🪙 +${cashbackCoins} Combo Return!` : ''}`,
    createdAt: nowIso,
  });

  saveDatabase(db);
  scheduleUserFirestoreSync(db, sender.userId);
  if (recipient && recipient.userId !== sender.userId) {
    scheduleUserFirestoreSync(db, recipient.userId);
  }
  if (recipient || (giftRecord.recipientId && giftRecord.recipientId !== 'STAGE')) {
    void syncRecipientGiftInboxRest(recipient || giftRecord.recipientId, db).catch(() => {});
  }
  const recipientSummary = recipient
    ? {
        userId: recipient.userId,
        fullName: recipient.fullName,
        charms: recipient.charms || 0,
        coins: recipient.coins || 0,
        coinsReturnedNow: recipientCoinsReturn,
        receivedGifts: recipient.receivedGifts || {},
      }
    : undefined;
  res.json({
    success: true,
    message: cashbackMessage
      ? `${qty}x ${canonicalName} भेजा गया! ${cashbackMessage}`
      : `${qty}x ${canonicalName} सफलतापूर्वक भेजा गया! ✨`,
    cashbackCoins,
    cashbackMessage,
    recipientCoinsReturn,
    recipientReturnTx,
    recipientSummary,
    coins: sender.coins,
    charms: sender.charms,
    gameXp: sender.gameXp,
    gameLevel: sender.gameLevel,
    giftRecord,
    debitTx,
    cashbackTx,
    roomPayload: updatedRoomSummary,
    user: sanitizeUserForRequest(sender, req),
  });
});

app.get('/api/game/gift-history/:userId', (req, res) => {
  const { userId } = req.params;
  const cleanId = String(userId || '').trim().toLowerCase();
  const normUser = normalizeUsername(userId);
  const user = db.users.find(
    u =>
      u.userId.toLowerCase() === cleanId ||
      u.id.toLowerCase() === cleanId ||
      String(u.gamingId || '').trim().toLowerCase() === cleanId ||
      (normUser && normalizeUsername(u.username) === normUser)
  );

  if (user) {
    const sessionCheck = verifyOptionalCallerSession(req, user);
    if (!sessionCheck.ok && sessionCheck.code === 'SESSION_TERMINATED') {
      return res.status(sessionCheck.status).json({
        success: false,
        code: sessionCheck.code,
        message: sessionCheck.message,
      });
    }
  }

  const ledger = buildUserGiftLedgerPayload(db, user, {
    fallbackUserId: userId,
    context: typeof req.query.context === 'string' ? req.query.context : undefined,
    direction: typeof req.query.direction === 'string' ? req.query.direction : undefined,
    searchQuery: typeof req.query.q === 'string' ? req.query.q : undefined,
    limit: typeof req.query.limit === 'string' ? Number(req.query.limit) : 250,
  });

  res.json({
    success: true,
    ...ledger,
  });
});

// ==============================================================
// SONG PLAYLIST ADD, UPLOAD & ONLINE LISTING API
// ==============================================================

app.get('/api/media/playlist', (_req, res) => {
  const tracks = Array.isArray(db.customPlaylistTracks) ? db.customPlaylistTracks : [];
  res.json({ success: true, tracks });
});

app.post('/api/media/playlist', (req, res) => {
  const { userId, title, artist, hindiCategory, duration, genre, bpm, sourceType, audioUrl } = req.body || {};
  const caller = findAuthenticatedCaller(req, db);
  const user = (userId ? db.users.find(u => u.userId === userId || u.id === userId) : undefined) || caller?.user;
  if (!caller && !user) {
    return res.status(401).json({ success: false, code: 'SESSION_REQUIRED', message: 'गाना जोड़ने के लिए कृपया लॉगिन करें।' });
  }
  if (user && !requireUserSession(req, res, user)) return;
  const cleanTitle = String(title || '').trim();
  const cleanUrl = String(audioUrl || '').trim();
  if (!cleanTitle || !cleanUrl) {
    return res.status(400).json({ success: false, message: 'गाने का नाम (Title) और ऑडियो फ़ाइल या ऑनलाइन URL जरूरी है।' });
  }
  const isDataAudio = /^data:audio\/[a-z0-9.+-]+;base64,/i.test(cleanUrl);
  const isHttpAudio = /^https?:\/\/.+/i.test(cleanUrl);
  if (!isDataAudio && !isHttpAudio) {
    return res.status(400).json({ success: false, message: 'केवल सुरक्षित ऑडियो फ़ाइल या http/https ऑडियो लिंक ही स्वीकार्य है।' });
  }
  if (cleanUrl.length > 9_000_000) {
    return res.status(400).json({ success: false, message: 'अपलोड की गई ऑडियो फ़ाइल 6MB से छोटी होनी चाहिए।' });
  }

  const allowedGenres = new Set(['party', 'dhol', 'lofi', 'royal', 'gaming', 'acoustic']);
  const safeGenre = allowedGenres.has(String(genre)) ? (genre as MediaPlaylistTrack['genre']) : 'party';
  const newTrack: MediaPlaylistTrack = {
    id: `trk-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    title: cleanTitle.slice(0, 80),
    artist: String(artist || user?.fullName || 'Community DJ').trim().slice(0, 60),
    hindiCategory: String(hindiCategory || (sourceType === 'upload' ? 'अपलोड गाना' : 'ऑनलाइन ट्रैक')).trim().slice(0, 40),
    duration: String(duration || (sourceType === 'upload' ? 'MP3' : 'Online')).trim().slice(0, 12),
    genre: safeGenre,
    bpm: Math.min(200, Math.max(60, Number(bpm) || 120)),
    coverGradient:
      sourceType === 'upload'
        ? 'from-emerald-500 via-teal-600 to-cyan-700'
        : 'from-fuchsia-600 via-purple-600 to-indigo-700',
    visualTheme: safeGenre === 'lofi' ? 'cosmic_star' : safeGenre === 'dhol' ? 'laser_edm' : 'neon_disco',
    sourceType: sourceType === 'upload' ? 'upload' : 'online_url',
    audioUrl: cleanUrl,
    uploadedByUserId: user?.userId || String(userId || ''),
    uploadedByName: user?.fullName || 'Member',
    createdAt: new Date().toISOString(),
  };

  if (!Array.isArray(db.customPlaylistTracks)) db.customPlaylistTracks = [];
  db.customPlaylistTracks.unshift(newTrack);
  if (db.customPlaylistTracks.length > 60) {
    db.customPlaylistTracks = db.customPlaylistTracks.slice(0, 60);
  }
  saveDatabase(db);
  res.json({ success: true, message: `🎵 "${newTrack.title}" प्लेलिस्ट में जुड़ गया!`, track: newTrack, tracks: db.customPlaylistTracks });
});

app.delete('/api/media/playlist/:trackId', (req, res) => {
  const { trackId } = req.params;
  const caller = findAuthenticatedCaller(req, db);
  if (!caller) {
    return res.status(401).json({ success: false, code: 'SESSION_REQUIRED', message: 'ट्रैक हटाने के लिए सक्रिय लॉगिन सेशन आवश्यक है।' });
  }
  if (!Array.isArray(db.customPlaylistTracks)) db.customPlaylistTracks = [];
  const idx = db.customPlaylistTracks.findIndex(t => t.id === trackId);
  if (idx < 0) return res.status(404).json({ success: false, message: 'Track not found' });
  const track = db.customPlaylistTracks[idx];
  const isOwner = caller.isAdmin || (caller.user && (!track.uploadedByUserId || track.uploadedByUserId === caller.user.userId));
  if (track.uploadedByUserId && !isOwner) {
    return res.status(403).json({ success: false, message: 'आप केवल अपने द्वारा जोड़े गए गाने हटा सकते हैं।' });
  }
  db.customPlaylistTracks.splice(idx, 1);
  saveDatabase(db);
  res.json({ success: true, message: 'ट्रैक हटाया गया।', tracks: db.customPlaylistTracks });
});

// ==============================================================
// REAL DAILY TASKS (+5 COINS & EXP), QUALITY FRAME STORE & VIP BUY SYSTEM
// ==============================================================

app.get('/api/tasks/:userId', (req, res) => {
  const { userId } = req.params;
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const sessionToken = String(req.headers['x-session-token'] || req.query?.token || '').trim();

  const tasks = getTasksStatusForUser(user);
  const claimedCount = (user.claimedTaskIds || []).length;
  const chests = CHEST_MILESTONES.map(ch => ({
    ...ch,
    isUnlocked: claimedCount >= ch.requiredTasksCompleted,
    isClaimed: (user.claimedChestMilestones || []).includes(ch.id),
  }));
  const activenessChests = getActivenessChestsForUser(user);
  const growthTasks = getGrowthTasksForUser(user);
  const familyTasks = getFamilyTasksForUser(user);
  saveDatabase(db);

  res.json({
    success: true,
    tasks,
    chests,
    todayActiveness: Number(user.todayActiveness || 0),
    activenessChests,
    growthTasks,
    familyTasks,
    claimedTodayCount: claimedCount,
    claimedChestMilestones: user.claimedChestMilestones || [],
    tasksCompletedCount: user.tasksCompletedCount || 0,
    timeMeta: getLiveIstTimeMeta(),
    user: sanitizeUserForClient(user, sessionToken),
  });
});

app.post('/api/tasks/track', (req, res) => {
  const { userId, eventType, increment } = req.body;
  const allowedEvents: TaskEventType[] = ['profile_completed', 'chat_sent', 'moment_posted', 'voice_joined', 'game_played', 'gift_sent'];
  if (!userId || !allowedEvents.includes(eventType)) {
    return res.status(400).json({ success: false, message: 'Valid userId and task eventType required' });
  }

  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const sessionToken = String(req.headers['x-session-token'] || req.body?.sessionToken || '').trim();

  incrementUserTaskProgress(user, eventType, Number(increment) || 1);
  const tasks = getTasksStatusForUser(user);
  saveDatabase(db);

  res.json({ success: true, tasks, user: sanitizeUserForClient(user, sessionToken) });
});

app.post('/api/tasks/claim', (req, res) => {
  const { userId, taskId } = req.body;
  if (!userId || !taskId) {
    return res.status(400).json({ success: false, message: 'userId and taskId are required' });
  }

  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const sessionToken = String(req.headers['x-session-token'] || req.body?.sessionToken || '').trim();

  ensureDailyTaskState(user);
  const taskDef = REAL_TASKS_CATALOG.find(t => t.id === taskId);
  if (!taskDef) {
    return res.status(404).json({ success: false, message: 'Task not found' });
  }

  const currentProgress = Number(user.taskProgress?.[taskDef.eventType] || 0);
  if (currentProgress < taskDef.targetCount) {
    return res.status(400).json({
      success: false,
      code: 'TASK_NOT_COMPLETED',
      message: `Complete "${taskDef.title}" (${currentProgress}/${taskDef.targetCount}) first to claim +${taskDef.coinReward} Coins & EXP.`,
    });
  }

  if ((user.claimedTaskIds || []).includes(taskDef.id)) {
    return res.status(400).json({
      success: false,
      message: 'This daily task reward has already been claimed today.',
    });
  }

  const balanceBefore = user.coins || 0;
  const coinsEarned = taskDef.coinReward;
  const activenessEarned = Number(taskDef.activenessReward || 15);
  const vipCfg = getVipConfig(user.vipTier);
  const xpEarned = Math.round(taskDef.xpReward * (vipCfg?.bonusXpMultiplier || 1));

  const newCoins = balanceBefore + coinsEarned;
  user.coins = newCoins;
  user.gameXp = (user.gameXp || 0) + xpEarned;
  user.gameLevel = calculateLevelFromXp(user.gameXp);
  user.claimedTaskIds!.push(taskDef.id);
  user.tasksCompletedCount = (user.tasksCompletedCount || 0) + 1;
  user.todayActiveness = Math.min(100, Number(user.todayActiveness || 0) + activenessEarned);

  logCoinTransaction(db, user, {
    type: 'credit',
    category: 'daily_task',
    categoryLabel: 'Daily Task Reward',
    amount: coinsEarned,
    balanceBefore,
    balanceAfter: newCoins,
    description: `${taskDef.title}: +${coinsEarned} Coins, +${activenessEarned} Activeness & +${xpEarned} EXP`,
  });

  const tasks = getTasksStatusForUser(user);
  const claimedCount = (user.claimedTaskIds || []).length;
  const chests = CHEST_MILESTONES.map(ch => ({
    ...ch,
    isUnlocked: claimedCount >= ch.requiredTasksCompleted,
    isClaimed: (user.claimedChestMilestones || []).includes(ch.id),
  }));
  const activenessChests = getActivenessChestsForUser(user);

  saveDatabase(db);
  res.json({
    success: true,
    message: `Claimed "${taskDef.title}": +${coinsEarned} Coins, +${activenessEarned} Activeness & +${xpEarned} EXP!`,
    coinsAwarded: coinsEarned,
    coinsEarned,
    xpAwarded: xpEarned,
    xpEarned,
    activenessEarned,
    todayActiveness: user.todayActiveness,
    activenessChests,
    newBalance: user.coins,
    gameXp: user.gameXp,
    gameLevel: user.gameLevel,
    tasks,
    chests,
    user: sanitizeUserForRequest(user, req),
  });
});

app.post('/api/tasks/claim-activeness-chest', (req, res) => {
  const { userId, threshold } = req.body;
  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;

  ensureDailyTaskState(user);
  const numThreshold = Number(threshold);
  const chest = ACTIVENESS_CHESTS_CATALOG.find(c => c.threshold === numThreshold);
  if (!chest) {
    return res.status(404).json({ success: false, message: 'Activeness chest not found' });
  }

  const currentActiveness = Number(user.todayActiveness || 0);
  if (currentActiveness < chest.threshold) {
    return res.status(400).json({
      success: false,
      message: `Reach ${chest.threshold} Today's Activeness to unlock ${chest.label} (Current: ${currentActiveness}).`,
    });
  }

  if ((user.claimedActivenessChests || []).includes(chest.threshold)) {
    return res.status(400).json({ success: false, message: 'This Activeness Chest has already been claimed today.' });
  }

  const balanceBefore = user.coins || 0;
  user.coins = balanceBefore + chest.coinReward;
  user.gameXp = (user.gameXp || 0) + chest.xpReward;
  user.gameLevel = calculateLevelFromXp(user.gameXp);
  user.claimedActivenessChests!.push(chest.threshold);

  logCoinTransaction(db, user, {
    type: 'credit',
    category: 'task_chest',
    categoryLabel: 'Activeness Chest Reward',
    amount: chest.coinReward,
    balanceBefore,
    balanceAfter: user.coins,
    description: `${chest.label} Opened: +${chest.coinReward} Coins & +${chest.xpReward} EXP`,
  });

  saveDatabase(db);
  res.json({
    success: true,
    message: `${chest.label} Opened! +${chest.coinReward} Coins & +${chest.xpReward} EXP!`,
    coinsEarned: chest.coinReward,
    xpEarned: chest.xpReward,
    activenessChests: getActivenessChestsForUser(user),
    user: sanitizeUserForRequest(user, req),
  });
});

app.post('/api/tasks/claim-growth', (req, res) => {
  const { userId, taskId } = req.body;
  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;

  ensureDailyTaskState(user);
  const growthTasks = getGrowthTasksForUser(user);
  const task = growthTasks.find(t => t.id === taskId);
  if (!task) {
    return res.status(404).json({ success: false, message: 'Growth milestone not found' });
  }
  if (!task.isCompleted) {
    return res.status(400).json({
      success: false,
      message: `Complete "${task.title}" (${task.currentProgress}/${task.targetCount}) first to claim +${task.coinReward} Coins.`,
    });
  }
  if (task.isClaimed) {
    return res.status(400).json({ success: false, message: 'Growth milestone already claimed!' });
  }

  const balanceBefore = user.coins || 0;
  user.coins = balanceBefore + task.coinReward;
  user.gameXp = (user.gameXp || 0) + task.xpReward;
  user.gameLevel = calculateLevelFromXp(user.gameXp);
  user.claimedGrowthTaskIds!.push(task.id);

  logCoinTransaction(db, user, {
    type: 'credit',
    category: 'daily_task',
    categoryLabel: 'Growth Milestone Reward',
    amount: task.coinReward,
    balanceBefore,
    balanceAfter: user.coins,
    description: `Growth Achievement "${task.title}": +${task.coinReward} Coins & +${task.xpReward} EXP`,
  });

  saveDatabase(db);
  res.json({
    success: true,
    message: `Growth Unlocked "${task.title}": +${task.coinReward} Coins & +${task.xpReward} EXP!`,
    coinsEarned: task.coinReward,
    xpEarned: task.xpReward,
    growthTasks: getGrowthTasksForUser(user),
    user: sanitizeUserForRequest(user, req),
  });
});

app.post('/api/tasks/claim-family', (req, res) => {
  const { userId, taskId } = req.body;
  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;

  ensureDailyTaskState(user);
  const familyTasks = getFamilyTasksForUser(user);
  const task = familyTasks.find(t => t.id === taskId);
  if (!task) {
    return res.status(404).json({ success: false, message: 'Family task not found' });
  }
  if (!task.isCompleted) {
    return res.status(400).json({
      success: false,
      message: `Complete "${task.title}" (${task.currentProgress}/${task.targetCount}) first to claim reward.`,
    });
  }
  if (task.isClaimed) {
    return res.status(400).json({ success: false, message: 'Family task already claimed today!' });
  }

  const balanceBefore = user.coins || 0;
  user.coins = balanceBefore + task.coinReward;
  user.gameXp = (user.gameXp || 0) + task.xpReward;
  user.gameLevel = calculateLevelFromXp(user.gameXp);
  user.claimedFamilyTaskIds!.push(task.id);
  user.todayActiveness = Math.min(100, Number(user.todayActiveness || 0) + task.activenessReward);

  logCoinTransaction(db, user, {
    type: 'credit',
    category: 'daily_task',
    categoryLabel: 'Family Task Reward',
    amount: task.coinReward,
    balanceBefore,
    balanceAfter: user.coins,
    description: `Family Task "${task.title}": +${task.coinReward} Coins, +${task.activenessReward} Activeness & +${task.xpReward} EXP`,
  });

  saveDatabase(db);
  res.json({
    success: true,
    message: `Family Task Claimed: +${task.coinReward} Coins, +${task.activenessReward} Activeness & +${task.xpReward} EXP!`,
    coinsEarned: task.coinReward,
    xpEarned: task.xpReward,
    activenessEarned: task.activenessReward,
    todayActiveness: user.todayActiveness,
    activenessChests: getActivenessChestsForUser(user),
    familyTasks: getFamilyTasksForUser(user),
    user: sanitizeUserForRequest(user, req),
  });
});

app.post('/api/tasks/claim-chest', (req, res) => {
  const { userId, chestId } = req.body;
  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;

  ensureDailyTaskState(user);
  const chest = CHEST_MILESTONES.find(c => c.id === chestId);
  if (!chest) {
    return res.status(404).json({ success: false, message: 'Milestone chest not found' });
  }

  const claimedTasksToday = (user.claimedTaskIds || []).length;
  if (claimedTasksToday < chest.requiredTasksCompleted) {
    return res.status(400).json({
      success: false,
      message: `इस चेस्ट के लिए पहले आज के ${chest.requiredTasksCompleted} असली टास्क पूरे करें (अभी ${claimedTasksToday}/${chest.requiredTasksCompleted} पूर्ण)।`,
    });
  }

  if ((user.claimedChestMilestones || []).includes(chest.id)) {
    return res.status(400).json({ success: false, message: 'यह माइलस्टोन चेस्ट आज पहले ही खोला जा चुका है!' });
  }

  const balanceBefore = user.coins || 0;
  const newCoins = balanceBefore + chest.coinReward;
  user.coins = newCoins;
  user.gameXp = (user.gameXp || 0) + chest.xpReward;
  user.gameLevel = calculateLevelFromXp(user.gameXp);
  user.claimedChestMilestones!.push(chest.id);

  logCoinTransaction(db, user, {
    type: 'credit',
    category: 'task_chest',
    categoryLabel: 'टास्क माइलस्टोन चेस्ट',
    amount: chest.coinReward,
    balanceBefore,
    balanceAfter: newCoins,
    description: `${chest.hindiLabel} अनलॉक: +${chest.coinReward} कॉइन्स व +${chest.xpReward} EXP`,
  });

  saveDatabase(db);
  res.json({
    success: true,
    message: `🎁 ${chest.hindiLabel} खुला! +${chest.coinReward} कॉइन्स व +${chest.xpReward} EXP प्राप्त हुए!`,
    coinsEarned: chest.coinReward,
    xpEarned: chest.xpReward,
    newBalance: newCoins,
    user: sanitizeUserForRequest(user, req),
  });
});

// Buy Avatar Frame (Quality-Tiered Coins System)
app.post('/api/store/buy-frame', (req, res) => {
  const { userId, frameId } = req.body;
  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;

  const frame = getFrameByVariant(frameId);
  if (!Array.isArray(user.unlockedFrames)) user.unlockedFrames = ['standard'];

  if (user.unlockedFrames.includes(frame.variant) || frame.coinPrice === 0) {
    if (!user.unlockedFrames.includes(frame.variant)) user.unlockedFrames.push(frame.variant);
    user.frameType = frame.variant;
    saveDatabase(db);
    return res.json({
      success: true,
      message: `${frame.hindiName} फ्रेम सफलतापूर्वक सक्रिय हो गया!`,
      user: sanitizeUserForRequest(user, req),
    });
  }

  const balanceBefore = user.coins || 0;
  if (balanceBefore < frame.coinPrice) {
    return res.status(400).json({
      success: false,
      code: 'INSUFFICIENT_COINS',
      requiredCoins: frame.coinPrice,
      currentCoins: balanceBefore,
      message: `${frame.hindiName} (${frame.quality}) फ्रेम के लिए ${frame.coinPrice} कॉइन्स चाहिए। आपके पास केवल ${balanceBefore} कॉइन्स हैं! कृपया कॉइन्स खरीदें या टास्क पूरे करें।`,
    });
  }

  const newCoins = balanceBefore - frame.coinPrice;
  user.coins = newCoins;
  user.totalCoinsSpent = (user.totalCoinsSpent || 0) + frame.coinPrice;
  user.unlockedFrames.push(frame.variant);
  user.frameType = frame.variant;

  logCoinTransaction(db, user, {
    type: 'debit',
    category: 'frame_purchase',
    categoryLabel: 'अवतार फ्रेम खरीद',
    amount: frame.coinPrice,
    balanceBefore,
    balanceAfter: newCoins,
    description: `${frame.hindiName} [${frame.quality}] फ्रेम खरीदा (-${frame.coinPrice} कॉइन्स)`,
  });

  db.notifications.unshift({
    id: `notif-frame-${Date.now()}`,
    userId: user.userId,
    title: `🖼️ ${frame.quality} फ्रेम अनलॉक!`,
    message: `आपने ${frame.coinPrice} कॉइन्स से "${frame.hindiName}" फ्रेम खरीदा और प्रोफाइल पर लगाया।`,
    date: new Date().toISOString(),
    read: false,
    type: 'system',
  });

  saveDatabase(db);
  res.json({
    success: true,
    message: `🎉 ${frame.hindiName} (${frame.quality}) फ्रेम सफलतापूर्वक खरीदा और सेट हो गया!`,
    newBalance: newCoins,
    user: sanitizeUserForRequest(user, req),
  });
});

// Equip Already-Owned Frame
app.post('/api/store/equip-frame', (req, res) => {
  const { userId, frameId } = req.body;
  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;

  const frame = getFrameByVariant(frameId);
  const owned = Array.isArray(user.unlockedFrames) ? user.unlockedFrames : ['standard'];
  if (frame.coinPrice > 0 && !owned.includes(frame.variant)) {
    return res.status(400).json({
      success: false,
      code: 'FRAME_LOCKED',
      requiredCoins: frame.coinPrice,
      currentCoins: user.coins || 0,
      message: `${frame.hindiName} फ्रेम लॉक है! इसे लगाने के लिए पहले ${frame.coinPrice} कॉइन्स से खरीदें।`,
    });
  }

  user.frameType = frame.variant;
  saveDatabase(db);
  res.json({
    success: true,
    message: `🖼️ ${frame.hindiName} फ्रेम आपकी प्रोफाइल पर लागू हो गया!`,
    user: sanitizeUserForRequest(user, req),
  });
});

// Buy VIP Pass with Real Coins
app.post('/api/store/buy-vip', (req, res) => {
  const { userId, vipTier } = req.body;
  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;

  const targetVip = VIP_TIERS.find(v => v.id === vipTier);
  if (!targetVip) {
    return res.status(400).json({ success: false, message: 'अमान्य VIP प्लान चयनित किया गया।' });
  }

  const tierOrder: Record<string, number> = { none: 0, silver: 1, gold: 2, diamond: 3 };
  const currentRank = tierOrder[user.vipTier || 'none'] || 0;
  const targetRank = tierOrder[targetVip.id] || 0;

  if (currentRank === targetRank) {
    return res.status(400).json({ success: false, message: `आपके पास पहले से ही ${targetVip.hindiName} सक्रिय है!` });
  }
  if (currentRank > targetRank) {
    return res.status(400).json({ success: false, message: 'आप इससे उच्च स्तर के VIP प्लान पर पहले से हैं।' });
  }

  const balanceBefore = user.coins || 0;
  if (balanceBefore < targetVip.coinPrice) {
    return res.status(400).json({
      success: false,
      code: 'INSUFFICIENT_COINS',
      requiredCoins: targetVip.coinPrice,
      currentCoins: balanceBefore,
      message: `${targetVip.hindiName} खरीदने के लिए ${targetVip.coinPrice} कॉइन्स चाहिए। आपके पास ${balanceBefore} कॉइन्स हैं! कृपया कॉइन्स खरीदें या टास्क पूरे करें।`,
    });
  }

  const newCoins = balanceBefore - targetVip.coinPrice;
  user.coins = newCoins;
  user.totalCoinsSpent = (user.totalCoinsSpent || 0) + targetVip.coinPrice;
  user.vipTier = targetVip.id;
  user.vipTitle = targetVip.badgeText;
  user.vipPurchasedAt = new Date().toISOString();
  if (targetVip.id === 'diamond') user.crownPost = true;

  logCoinTransaction(db, user, {
    type: 'debit',
    category: 'vip_purchase',
    categoryLabel: 'VIP मेंबरशिप खरीद',
    amount: targetVip.coinPrice,
    balanceBefore,
    balanceAfter: newCoins,
    description: `${targetVip.hindiName} खरीदा (-${targetVip.coinPrice} कॉइन्स)`,
  });

  db.notifications.unshift({
    id: `notif-vip-${Date.now()}`,
    userId: user.userId,
    title: `👑 ${targetVip.hindiName} सक्रिय हुआ!`,
    message: `बधाई! आपने ${targetVip.coinPrice} कॉइन्स से ${targetVip.hindiName} खरीदा। अब आपका एक्सक्लूसिव बैज व बोनस EXP पावर सक्रिय है!`,
    date: new Date().toISOString(),
    read: false,
    type: 'system',
  });

  saveDatabase(db);
  res.json({
    success: true,
    message: `👑 बधाई हो! ${targetVip.hindiName} सफलतापूर्वक सक्रिय हो गया!`,
    newBalance: newCoins,
    user: sanitizeUserForRequest(user, req),
  });
});

// Buy Room Theme with Real Coins
app.post('/api/store/buy-room', (req, res) => {
  const { userId, roomId } = req.body;
  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;

  const theme = ADVANCE_ROOM_THEMES.find(t => t.id === roomId);
  if (!theme) {
    return res.status(404).json({ success: false, message: 'Room theme not found' });
  }

  if (!Array.isArray(user.unlockedRooms)) user.unlockedRooms = ['default_dark'];
  if (user.unlockedRooms.includes(theme.id) || theme.coinPrice === 0) {
    if (!user.unlockedRooms.includes(theme.id)) user.unlockedRooms.push(theme.id);
    user.roomTheme = theme.id;
    saveDatabase(db);
    return res.json({ success: true, message: `${theme.name} थीम सक्रिय हो गई!`, user: sanitizeUserForRequest(user, req) });
  }

  const balanceBefore = user.coins || 0;
  if (balanceBefore < theme.coinPrice) {
    return res.status(400).json({
      success: false,
      code: 'INSUFFICIENT_COINS',
      requiredCoins: theme.coinPrice,
      currentCoins: balanceBefore,
      message: `"${theme.name}" रूम थीम के लिए ${theme.coinPrice} कॉइन्स चाहिए। आपके पास केवल ${balanceBefore} कॉइन्स हैं!`,
    });
  }

  const newCoins = balanceBefore - theme.coinPrice;
  user.coins = newCoins;
  user.totalCoinsSpent = (user.totalCoinsSpent || 0) + theme.coinPrice;
  user.unlockedRooms.push(theme.id);
  user.roomTheme = theme.id;

  logCoinTransaction(db, user, {
    type: 'debit',
    category: 'room_purchase',
    categoryLabel: 'रूम थीम खरीद',
    amount: theme.coinPrice,
    balanceBefore,
    balanceAfter: newCoins,
    description: `${theme.name} रूम थीम खरीदी (-${theme.coinPrice} कॉइन्स)`,
  });

  saveDatabase(db);
  res.json({
    success: true,
    message: `🏛️ "${theme.name}" रूम थीम अनलॉक होकर सक्रिय हो गई!`,
    newBalance: newCoins,
    user: sanitizeUserForRequest(user, req),
  });
});

// ==============================================================
// MULTI-ROOM VOICE STAGE & REAL AUDIO STREAMING SYSTEM
// ==============================================================

function ensureUserRoomAddress(database: Database, user: UserProfile): string {
  const roomsList = database.customVoiceRooms || [];
  if (!isNumericRoomId(user.roomAddress)) {
    let candidate = '';
    if (
      (user.userId === 'EMO-MOM-MMO' || user.role === 'admin') &&
      !isRoomAddressTaken('1111', database.users, roomsList, user.userId)
    ) {
      candidate = '1111';
      user.isVipRoom = true;
      user.vipRoomLabel = user.vipRoomLabel || 'VIP Royal';
    } else {
      candidate = generateUniqueRoomId(user.fullName || user.userId, database.users, roomsList, user.userId);
    }
    user.roomAddress = candidate;
    user.personalRoomId = candidate;
  } else {
    user.roomAddress = String(user.roomAddress).trim();
    user.personalRoomId = user.roomAddress;
    if (user.isVipRoom === undefined && isVipFancyRoomNumber(user.roomAddress)) {
      user.isVipRoom = true;
    }
  }
  return user.roomAddress!;
}

function ensurePersonalRoomForUser(database: Database, user: UserProfile): NonNullable<Database['customVoiceRooms']>[number] {
  if (!Array.isArray(database.customVoiceRooms)) {
    database.customVoiceRooms = [];
  }
  const fixedRoomIdCode = ensureUserRoomAddress(database, user);
  const isFounder = user.userId === 'EMO-MOM-MMO' || user.role === 'admin';
  const cleanTag = String(user.userId || 'USR').replace(/[^A-Za-z0-9]/g, '').toLowerCase();
  const targetId = isFounder ? 'room-founder' : `roompersonal${cleanTag}`;

  let existing = database.customVoiceRooms.find(
    r =>
      r.id === targetId ||
      (r.isPersonalFixed && r.hostUserId === user.userId) ||
      (isFounder && r.id === 'room-founder')
  );

  if (!existing) {
    existing = {
      id: targetId,
      title: isFounder ? 'ESP Royal Voice Stage (Official)' : `${user.fullName}'s Voice Room`,
      topic: isFounder
        ? 'ESP 10 Services Discussion & Real Gaming Club'
        : `Welcome to ${user.fullName}'s Personal Fixed Voice Room`,
      category: user.accountType === 'gamer' ? 'gaming' : 'earning',
      roomAddress: fixedRoomIdCode,
      roomNumber: fixedRoomIdCode,
      isPersonalFixed: true,
      isVipRoom: Boolean(user.isVipRoom || isVipFancyRoomNumber(fixedRoomIdCode)),
      vipRoomLabel: user.vipRoomLabel || (isFounder ? 'VIP Royal' : ''),
      hostUserId: user.userId,
      hostName: user.fullName,
      hostUsername: user.username || '',
      hostAvatar: user.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${user.userId}`,
      hostLevel: user.gameLevel || 1,
      hostCharms: user.charms || 0,
      wallpaperId: 'castle_night',
      customWallpaperUrl: '',
      stageLayout: 'classic_8',
      youtubeVideoUrl: '',
      youtubeVideoTitle: '',
      lockedSeats: [],
      followers: [],
      roomCharms: user.charms || 0,
      createdAt: user.createdAt || new Date().toISOString(),
      seats:
        isFounder && Array.isArray(database.voiceRoomSeats) && database.voiceRoomSeats.length === 8
          ? database.voiceRoomSeats
          : Array.from({ length: 8 }, (_, i) => ({
              seatNumber: i + 1,
              seatNumberLabel: String(i + 1),
              isMuted: false,
              isSpeaking: false,
              charms: 0,
            })),
      chatMessages: [
        {
          id: `msg-init-${cleanTag}`,
          senderId: 'SYSTEM',
          sender: 'System',
          senderRoll: 'STAGE',
          text: isFounder
            ? '🔔 System: Welcome to ESP Official Voice Stage! Join, follow, or tap an empty mic seat.'
            : `🔔 System: ${user.fullName}'s personal fixed room (ID: ${fixedRoomIdCode}) is live! Invite friends to join & follow.`,
          time: 'Live',
        },
      ],
      audience: [user.userId],
    };
    if (isFounder) {
      database.customVoiceRooms.unshift(existing);
    } else {
      database.customVoiceRooms.push(existing);
    }
  } else {
    existing.roomAddress = fixedRoomIdCode;
    existing.roomNumber = fixedRoomIdCode;
    existing.isPersonalFixed = true;
    existing.isVipRoom = Boolean(user.isVipRoom || isVipFancyRoomNumber(fixedRoomIdCode));
    existing.vipRoomLabel = user.vipRoomLabel || existing.vipRoomLabel || '';
    existing.hostName = user.fullName;
    existing.hostUsername = user.username || existing.hostUsername || '';
    existing.hostAvatar = user.avatar || existing.hostAvatar;
    existing.hostLevel = user.gameLevel || existing.hostLevel || 1;
    existing.hostCharms = user.charms ?? existing.hostCharms ?? 0;
    if (!existing.wallpaperId) existing.wallpaperId = 'castle_night';
    if (!existing.stageLayout) existing.stageLayout = 'classic_8';
    if (!Array.isArray(existing.lockedSeats)) existing.lockedSeats = [];
    if (!Array.isArray(existing.followers)) existing.followers = [];
    if (!Array.isArray(existing.audience)) existing.audience = [user.userId];
    if (!Array.isArray(existing.adminUserIds)) existing.adminUserIds = [];
    existing.roomLevel = Math.max(1, Number(existing.roomLevel || user.gameLevel || existing.hostLevel || 1));
    existing.maxAdminSlots = 1 + existing.roomLevel;
  }

  return existing;
}

function getOrCreateRooms(database: Database): NonNullable<Database['customVoiceRooms']> {
  if (!Array.isArray(database.customVoiceRooms)) {
    database.customVoiceRooms = [];
  }
  const rooms = database.customVoiceRooms;

  if (Array.isArray(database.users) && database.users.length > 0) {
    for (const u of database.users) {
      ensurePersonalRoomForUser(database, u);
    }
  } else if (database.customVoiceRooms.length === 0) {
    database.customVoiceRooms = [
      {
        id: 'room-founder',
        title: 'ESP Royal Voice Stage (Official)',
        topic: 'ESP 10 Services Discussion & Real Gaming Club',
        category: 'earning',
        roomAddress: '1111',
        roomNumber: '1111',
        isPersonalFixed: true,
        isVipRoom: true,
        vipRoomLabel: 'VIP Royal',
        hostUserId: 'EMO-MOM-MMO',
        hostName: 'SANTOSH KUMAR',
        hostAvatar: 'https://api.dicebear.com/7.x/bottts/svg?seed=SantoshKumarESP',
        hostLevel: 1,
        hostCharms: 0,
        wallpaperId: 'castle_night',
        customWallpaperUrl: '',
        stageLayout: 'classic_8',
        lockedSeats: [],
        followers: [],
        roomCharms: 0,
        createdAt: new Date().toISOString(),
        seats: database.voiceRoomSeats || Array.from({ length: 8 }, (_, i) => ({
          seatNumber: i + 1,
          seatNumberLabel: String(i + 1),
          isMuted: false,
          isSpeaking: false,
          charms: 0,
        })),
        chatMessages: [
          {
            id: 'msg-init',
            senderId: 'SYSTEM',
            sender: 'System',
            senderRoll: 'STAGE',
            text: '🔔 System: Welcome to ESP Royal Voice Stage! Tap + to grab an empty seat.',
            time: 'Live',
          }
        ],
        audience: ['EMO-MOM-MMO'],
      }
    ];
  }

  // Migrate any extra custom rooms with non-numeric roomAddress to sequential counting Room IDs
  for (const r of rooms) {
    if (!isNumericRoomId(r.roomAddress)) {
      const cleanAddr = generateUniqueRoomId(r.hostName || r.title || 'ESP', database.users, rooms);
      r.roomAddress = cleanAddr;
      r.roomNumber = cleanAddr;
    }
    if (!r.roomNumber) r.roomNumber = r.roomAddress;
    if (r.isVipRoom === undefined) {
      const hostUser = database.users.find(u => u.userId === r.hostUserId);
      r.isVipRoom = Boolean(hostUser?.isVipRoom || isVipFancyRoomNumber(r.roomAddress));
      r.vipRoomLabel = hostUser?.vipRoomLabel || '';
    }
    if (!r.wallpaperId) r.wallpaperId = 'castle_night';
    if (!r.stageLayout) r.stageLayout = 'classic_8';
    if (!Array.isArray(r.lockedSeats)) r.lockedSeats = [];
    if (!Array.isArray(r.followers)) r.followers = [];
    if (!Array.isArray(r.audience)) r.audience = [r.hostUserId];
  }

  return rooms;
}

function buildRoomSummary(r: any, viewerId?: string) {
  const followers = Array.isArray(r.followers) ? r.followers : [];
  const audience = Array.isArray(r.audience) ? r.audience : [];
  const lockedSeats = Array.isArray(r.lockedSeats) ? r.lockedSeats : [];
  const seats = Array.isArray(r.seats) ? r.seats : [];
  const tierId: VoiceRoomTierId = r.roomTier || 'normal';
  const nowMs = Date.now();
  const activePackets = (Array.isArray(r.activePackets) ? r.activePackets : []).filter(
    (p: any) => p.remainingCoins > 0 && p.claimedBy.length < p.maxClaims && new Date(p.expiresAt).getTime() > nowMs
  );
  const hostUser = db.users.find(u => u.userId === r.hostUserId);
  const roomLevel = Math.max(1, Number(r.roomLevel || hostUser?.gameLevel || r.hostLevel || 1));
  const maxAdminSlots = 1 + roomLevel;
  const adminUserIds = (Array.isArray(r.adminUserIds) ? r.adminUserIds : []).slice(0, maxAdminSlots);
  return {
    id: r.id,
    title: r.title,
    topic: r.topic,
    category: r.category,
    roomAddress: r.roomAddress,
    roomNumber: r.roomNumber || r.roomAddress,
    isPersonalFixed: Boolean(r.isPersonalFixed),
    isVipRoom: Boolean(r.isVipRoom || isVipFancyRoomNumber(r.roomAddress)),
    vipRoomLabel: r.vipRoomLabel || '',
    roomTier: tierId,
    isPremiumRoom: Boolean(r.isPremiumRoom || tierId !== 'normal'),
    roomEffect: r.roomEffect || 'none',
    activePackets,
    pkBattle: r.pkBattle || { active: false, redLabel: 'Team Red', blueLabel: 'Team Blue', redScore: 0, blueScore: 0 },
    hostUserId: r.hostUserId,
    hostName: r.hostName,
    hostUsername: r.hostUsername || '',
    hostAvatar: r.hostAvatar,
    hostLevel: r.hostLevel || 1,
    hostCharms: r.hostCharms || 0,
    roomLevel,
    maxAdminSlots,
    adminUserIds,
    activeStageGame: r.activeStageGame || null,
    wallpaperId: r.wallpaperId || 'castle_night',
    customWallpaperUrl: r.customWallpaperUrl || '',
    stageLayout: r.stageLayout || 'classic_8',
    youtubeVideoUrl: r.youtubeVideoUrl || '',
    youtubeVideoTitle: r.youtubeVideoTitle || '',
    lockedSeats,
    followers,
    followersCount: followers.length,
    isFollowed: Boolean(viewerId && followers.includes(viewerId)),
    roomCharms: r.roomCharms || r.hostCharms || 0,
    isPrivate: Boolean(r.isPrivate),
    passcode: viewerId && viewerId === r.hostUserId ? r.passcode || '' : undefined,
    occupiedSeatsCount: seats.filter((s: any) => Boolean(s.userId)).length,
    listenersCount: Math.max(1, audience.length),
    audience,
    seats,
    createdAt: r.createdAt,
  };
}

function buildRoomDetailPayload(room: any, viewerId?: string) {
  const hostUser = db.users.find(u => u.userId === room.hostUserId) || {
    userId: room.hostUserId,
    username: room.hostUsername || '',
    fullName: room.hostName,
    avatar: room.hostAvatar,
    gameLevel: room.hostLevel || 1,
    charms: room.hostCharms || 0,
    roomAddress: room.roomAddress,
  };

  const host = {
    userId: hostUser.userId,
    userName: hostUser.fullName,
    username: (hostUser as any).username || room.hostUsername || '',
    gameLevel: (hostUser as any).gameLevel || 1,
    charms: (hostUser as any).charms || 0,
    userAvatar: (hostUser as any).avatar || room.hostAvatar || 'https://api.dicebear.com/7.x/bottts/svg?seed=SantoshKumarESP',
    isSpeaking: true,
    isMuted: false,
    roleTitle: room.id === 'room-founder' ? 'ESP Founder & Room Host' : 'Room Owner & Host',
  };

  const realAudience = db.users.map(u => ({
    userId: u.userId,
    username: u.username || '',
    fullName: u.fullName,
    chosenServiceName: u.chosenServiceName || u.chosenServiceCode,
    joiningDate: u.joiningDate,
    status: u.status,
    coins: u.coins || 0,
    charms: u.charms || 0,
    gameLevel: u.gameLevel || 1,
    vipTier: u.vipTier || 'none',
    frameType: u.frameType || 'standard',
    roomAddress: ensureUserRoomAddress(db, u),
    clanName: u.clanName || 'Royal Warriors ESP',
    avatar: u.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${u.userId}`,
  }));

  const topContributors = [...db.users]
    .filter(u => (u.charms || 0) > 0 || (room.audience || []).includes(u.userId) || u.userId === room.hostUserId)
    .sort((a, b) => (b.charms || 0) - (a.charms || 0) || (b.gameXp || 0) - (a.gameXp || 0))
    .slice(0, 3)
    .map(u => ({
      userId: u.userId,
      fullName: u.fullName,
      avatar: u.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${u.userId}`,
      coins: Math.max(0, u.charms || 0),
    }));

  const lockedSet = new Set<number>(Array.isArray(room.lockedSeats) ? room.lockedSeats : []);
  const enrichedSeats = (room.seats || []).map((s: any, idx: number) => ({
    ...s,
    isLocked: lockedSet.has(idx),
  }));

  return {
    success: true,
    room: {
      ...buildRoomSummary(room, viewerId),
      seats: enrichedSeats,
      topContributors,
    },
    host,
    seats: enrichedSeats,
    audience: realAudience,
    audienceCount: Math.max(1, (room.audience || []).length),
    chatMessages: room.chatMessages || [],
  };
}

// 6. Get List of All Active Voice Rooms (Includes every user's Fixed Personal Room)
app.get('/api/game/voice-rooms', (req, res) => {
  const viewerId = String(req.query.viewerId || '').trim();
  const rawQ = String(req.query.q || '').trim().replace(/^(id:|room:|#)/i, '').trim();
  const q = rawQ.toLowerCase();
  const rooms = getOrCreateRooms(db);
  saveDatabase(db);

  let filtered = rooms;
  if (q) {
    const cleanQ = q.replace(/[^a-z0-9]/g, '');
    filtered = rooms.filter(r => {
      const addr = String(r.roomAddress || '').toLowerCase();
      const title = String(r.title || '').toLowerCase();
      const host = String(r.hostName || '').toLowerCase();
      const hostId = String(r.hostUserId || '').toLowerCase();
      const hostUname = String(r.hostUsername || '').toLowerCase();
      return (
        addr.includes(q) ||
        (cleanQ && addr.includes(cleanQ)) ||
        title.includes(q) ||
        host.includes(q) ||
        hostId.includes(q) ||
        (cleanQ && hostUname.includes(cleanQ))
      );
    }).sort((a, b) => {
      const aExact = String(a.roomAddress || '').toLowerCase() === cleanQ ? 1 : 0;
      const bExact = String(b.roomAddress || '').toLowerCase() === cleanQ ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      const aVip = (a.isVipRoom || isVipFancyRoomNumber(a.roomAddress)) ? 1 : 0;
      const bVip = (b.isVipRoom || isVipFancyRoomNumber(b.roomAddress)) ? 1 : 0;
      return bVip - aVip;
    });
  } else {
    filtered = [...rooms].sort((a, b) => {
      const aVip = (a.isVipRoom || isVipFancyRoomNumber(a.roomAddress)) ? 1 : 0;
      const bVip = (b.isVipRoom || isVipFancyRoomNumber(b.roomAddress)) ? 1 : 0;
      return bVip - aVip;
    });
  }

  const roomsSummary = filtered.map(r => buildRoomSummary(r, viewerId));
  res.json({ success: true, rooms: roomsSummary });
});

// 6.0 Get or Auto-Provision a User's Fixed Personal Voice Room
app.get('/api/game/voice-rooms/my-room/:userId', (req, res) => {
  const { userId } = req.params;
  const viewerId = String(req.query.viewerId || userId || '').trim();
  const user = db.users.find(
    u =>
      u.userId.toLowerCase() === userId.toLowerCase() ||
      u.id.toLowerCase() === userId.toLowerCase() ||
      (normalizeUsername(userId) && normalizeUsername(u.username) === normalizeUsername(userId))
  );
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }
  const room = ensurePersonalRoomForUser(db, user);
  saveDatabase(db);
  return res.json(buildRoomDetailPayload(room, viewerId));
});

// 6.05 Lookup Voice Room by Numeric/VIP Room ID (e.g. 1111, 10001), roomId, hostUserId, or @username
app.get('/api/game/voice-rooms/lookup/:query', (req, res) => {
  const rawQuery = decodeURIComponent(String(req.params.query || '')).trim().replace(/^(id:|room:|#)/i, '').trim();
  const viewerId = String(req.query.viewerId || '').trim();
  const rooms = getOrCreateRooms(db);
  const qLower = rawQuery.toLowerCase();
  const qClean = rawQuery.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();

  // Prioritize exact Room ID match (critical for quick VIP numeric lookup like 1111, 2222, 1234)
  const match =
    rooms.find(r => String(r.roomAddress || '').toLowerCase() === qLower || String(r.roomAddress || '').toLowerCase() === qClean) ||
    rooms.find(r => r.id.toLowerCase() === qLower) ||
    rooms.find(r => String(r.hostUserId || '').toLowerCase() === qLower) ||
    rooms.find(r => qClean && String(r.hostUsername || '').toLowerCase() === qClean);

  if (!match) {
    return res.status(404).json({ success: false, message: `रूम ID "${rawQuery}" नहीं मिला।` });
  }
  return res.json(buildRoomDetailPayload(match, viewerId));
});

// 6.1 Create New Custom Voice Room (Normal Free 0c OR Advance/Premium Tiers with Coins)
app.post('/api/game/voice-rooms/create', (req, res) => {
  const {
    userId,
    title,
    topic,
    category,
    isPrivate,
    passcode,
    hostName,
    hostAvatar,
    wallpaperId,
    customWallpaperUrl,
    stageLayout,
    youtubeVideoUrl,
    roomTier,
  } = req.body;
  const user = db.users.find(u =>
    (u.userId && userId && u.userId.toLowerCase() === String(userId).toLowerCase()) ||
    (u.id && userId && u.id.toLowerCase() === String(userId).toLowerCase())
  );

  if (!user) {
    return res.status(401).json({ success: false, message: 'वॉइस रूम बनाने के लिए कृपया पहले लॉगिन करें।' });
  }
  if (!requireUserSession(req, res, user)) return;
  if (!requireUserSession(req, res, user)) return;

  const chosenTier = getVoiceRoomTierSpec(roomTier || 'normal');
  if (!Array.isArray(user.unlockedRoomTiers)) user.unlockedRoomTiers = ['normal'];
  const alreadyUnlocked = chosenTier.coinPrice === 0 || user.unlockedRoomTiers.includes(chosenTier.id);
  if (!alreadyUnlocked) {
    const before = user.coins || 0;
    if (before < chosenTier.coinPrice) {
      return res.status(400).json({
        success: false,
        code: 'INSUFFICIENT_COINS',
        requiredCoins: chosenTier.coinPrice,
        currentCoins: before,
        message: `${chosenTier.hindiName} के लिए ${chosenTier.coinPrice} Coins चाहिए! आपके पास केवल ${before} Coins हैं (Normal Room बिल्कुल फ्री है)।`,
      });
    }
    user.coins = before - chosenTier.coinPrice;
    user.totalCoinsSpent = (user.totalCoinsSpent || 0) + chosenTier.coinPrice;
    user.unlockedRoomTiers.push(chosenTier.id);
    logCoinTransaction(db, user, {
      type: 'debit',
      category: 'room_purchase',
      categoryLabel: 'प्रीमियम रूम टियर अनलॉक',
      amount: chosenTier.coinPrice,
      balanceBefore: before,
      balanceAfter: user.coins,
      description: `${chosenTier.name} रूम क्रिएशन अनलॉक (-${chosenTier.coinPrice} कॉइन्स)`,
    });
  }

  const cleanTitle = (title || `${user.fullName}'s Voice Room`).trim();
  const cleanTopic = (topic || 'General Voice Discussion & Strategy').trim();
  const rooms = getOrCreateRooms(db);

  const cleanUserTag = user.userId.toLowerCase().replace(/[^a-z0-9]/g, '') || 'usr';
  const roomId = `room${cleanUserTag}${Date.now().toString(36)}`;
  const roomAddress = generateUniqueRoomId(user.fullName || cleanTitle, db.users, rooms);

  const initialSeats = [
    {
      seatNumber: 1,
      seatNumberLabel: '1 (Host)',
      userId: user.userId,
      userName: user.fullName,
      gameLevel: user.gameLevel || 1,
      charms: user.charms || 0,
      isMuted: false,
      isSpeaking: true,
      userAvatar: user.avatar || hostAvatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${user.userId}`,
    },
    ...Array.from({ length: 7 }, (_, i) => ({
      seatNumber: i + 2,
      seatNumberLabel: String(i + 2),
      isMuted: false,
      isSpeaking: false,
      charms: 0,
    }))
  ];

  const requestedLayout = (stageLayout || 'classic_8') as 'classic_8' | 'heart_stage' | 'event_hall' | 'watch_party';
  const safeLayout = chosenTier.allowedLayouts.includes(requestedLayout) ? requestedLayout : chosenTier.allowedLayouts[0];

  const newRoom = {
    id: roomId,
    title: cleanTitle,
    topic: cleanTopic,
    category: (category as any) || 'earning',
    roomAddress,
    roomNumber: roomAddress,
    isPersonalFixed: false,
    roomTier: chosenTier.id,
    isPremiumRoom: chosenTier.id !== 'normal',
    pkBattle: null as any,
    hostUserId: user.userId,
    hostName: hostName || user.fullName,
    hostUsername: user.username || '',
    hostAvatar: user.avatar || hostAvatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${user.userId}`,
    hostLevel: user.gameLevel || 1,
    hostCharms: user.charms || 0,
    wallpaperId: wallpaperId || 'castle_night',
    customWallpaperUrl: typeof customWallpaperUrl === 'string' ? customWallpaperUrl : '',
    stageLayout: safeLayout,
    youtubeVideoUrl: typeof youtubeVideoUrl === 'string' ? youtubeVideoUrl.trim() : '',
    youtubeVideoTitle: '',
    lockedSeats: [],
    followers: [user.userId],
    roomCharms: user.charms || 0,
    createdAt: new Date().toISOString(),
    isPrivate: Boolean(isPrivate),
    passcode: passcode || '',
    seats: initialSeats,
    chatMessages: [
      {
        id: `msg-${Date.now()}`,
        senderId: 'SYSTEM',
        sender: 'System',
        senderRoll: 'STAGE',
        text: `🔔 System: ${user.fullName} started ${chosenTier.badgeLabel} voice room "${cleanTitle}" (ID: ${roomAddress})!`,
        time: 'Live',
      }
    ],
    audience: [user.userId],
  };

  incrementUserTaskProgress(user, 'voice_joined', 1);
  rooms.unshift(newRoom);
  saveDatabase(db);

  res.json({
    success: true,
    message: `🎉 आपका ${chosenTier.name} "${cleanTitle}" (ID: ${roomAddress}) तैयार हो गया!`,
    room: buildRoomSummary(newRoom, user.userId),
    roomId: newRoom.id,
    user: sanitizeUserForRequest(user, req),
  });
});

// 6.2 Get Specific Room State (Matches by room.id OR symbol-free roomAddress)
app.get('/api/game/voice-rooms/:roomId', (req, res) => {
  const { roomId } = req.params;
  const viewerId = String(req.query.viewerId || '').trim();
  const rooms = getOrCreateRooms(db);
  const qLower = roomId.toLowerCase();
  const room =
    rooms.find(
      r =>
        r.id.toLowerCase() === qLower ||
        String(r.roomAddress || '').toLowerCase() === qLower
    ) || rooms[0];

  res.json(buildRoomDetailPayload(room, viewerId));
});

// Backward-compatible default room endpoint
app.get('/api/game/voice-room', (req, res) => {
  const viewerId = String(req.query.viewerId || '').trim();
  const rooms = getOrCreateRooms(db);
  const room = rooms[0];
  res.json(buildRoomDetailPayload(room, viewerId));
});

// 6.3 Join Room (Explicit Join + Task tracking + Audience tracking)
app.post('/api/game/voice-rooms/:roomId/join', (req, res) => {
  const { roomId } = req.params;
  const { userId, passcode } = req.body || {};
  const rooms = getOrCreateRooms(db);
  const qLower = roomId.toLowerCase();
  const room = rooms.find(
    r => r.id.toLowerCase() === qLower || String(r.roomAddress || '').toLowerCase() === qLower
  );
  if (!room) {
    return res.status(404).json({ success: false, message: 'Voice room not found' });
  }
  const user = db.users.find(
    u =>
      (u.userId && userId && u.userId.toLowerCase() === String(userId).toLowerCase()) ||
      (u.id && userId && u.id.toLowerCase() === String(userId).toLowerCase())
  );
  if (!user) {
    return res.status(404).json({ success: false, message: 'कृपया पहले लॉगिन करें।' });
  }
  if (!requireUserSession(req, res, user)) return;
  if (!requireUserSession(req, res, user)) return;
  if (room.isPrivate && room.passcode && room.hostUserId !== user.userId && String(passcode || '') !== String(room.passcode)) {
    return res.status(403).json({
      success: false,
      requiresPasscode: true,
      message: '🔒 यह प्राइवेट रूम है! प्रवेश के लिए सही पासकोड दर्ज करें।',
    });
  }

  if (!Array.isArray(room.audience)) room.audience = [];
  if (room.hostUserId === user.userId) {
    if (!room.audience.includes(user.userId)) room.audience.push(user.userId);
    const joinedRoomRecord = recordUserJoinedRoom(user, room);
    saveDatabase(db);
    scheduleUserFirestoreSync(db, user.userId);
    return res.json({
      ...buildRoomDetailPayload(room, user.userId),
      user: sanitizeUserForRequest(user, req),
      joinedRoomRecord,
      isOwner: true,
      message: `👑 आप अपने रूम "${room.title}" के Owner हैं — लाइव स्टेज सक्रिय है!`,
    });
  }
  const firstJoin = !room.audience.includes(user.userId);
  if (firstJoin) {
    room.audience.push(user.userId);
    incrementUserTaskProgress(user, 'voice_joined', 1);
    if (!room.chatMessages) room.chatMessages = [];
    room.chatMessages.push({
      id: `join-${Date.now()}`,
      senderId: 'SYSTEM',
      sender: 'System',
      senderRoll: 'STAGE',
      text: `🔔 System: ${user.fullName} joined the room`,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
    if (room.chatMessages.length > 80) room.chatMessages = room.chatMessages.slice(-80);
  }
  const joinedRoomRecord = recordUserJoinedRoom(user, room);

  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId);
  res.json({
    ...buildRoomDetailPayload(room, user.userId),
    user: sanitizeUserForRequest(user, req),
    joinedRoomRecord,
    message: `✅ आप "${room.title}" (${room.roomAddress}) में जुड़ गए!`,
  });
});

// 6.4 Leave Room Audience
app.post('/api/game/voice-rooms/:roomId/leave', (req, res) => {
  const { roomId } = req.params;
  const { userId } = req.body || {};
  const leaveUser = userId ? db.users.find(u => u.userId === userId || u.id === userId) : undefined;
  if (!isAdminRequestAuthorized(req) && !requireUserSession(req, res, leaveUser)) return;
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId);
  if (!room) return res.json({ success: true });
  if (Array.isArray(room.audience) && userId && userId !== room.hostUserId) {
    room.audience = room.audience.filter(id => id !== userId);
  }
  room.seats = (room.seats || []).map(s =>
    s.userId === userId
      ? ({ seatNumber: s.seatNumber, seatNumberLabel: String(s.seatNumber), isMuted: false, isSpeaking: false, charms: 0 } as any)
      : s
  );
  saveDatabase(db);
  res.json({ success: true });
});

// 6.5 Follow / Unfollow Room
app.post('/api/game/voice-rooms/:roomId/follow', (req, res) => {
  const { roomId } = req.params;
  const { userId } = req.body || {};
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId || String(r.roomAddress || '').toLowerCase() === roomId.toLowerCase());
  const user = db.users.find(
    u =>
      (u.userId && userId && u.userId.toLowerCase() === String(userId).toLowerCase()) ||
      (u.id && userId && u.id.toLowerCase() === String(userId).toLowerCase())
  );
  if (!room || !user) {
    return res.status(404).json({ success: false, message: 'Room or user not found' });
  }
  if (!requireUserSession(req, res, user)) return;
  if (!requireUserSession(req, res, user)) return;
  if (room.hostUserId === user.userId) {
    return res.status(400).json({
      success: false,
      message: 'रूम मालिक (Owner) अपने ही रूम को Follow नहीं कर सकता!',
    });
  }
  if (!Array.isArray(room.followers)) room.followers = [];
  if (!Array.isArray(user.followedRooms)) user.followedRooms = [];

  const currentlyFollowing = room.followers.includes(user.userId);
  if (currentlyFollowing) {
    room.followers = room.followers.filter(id => id !== user.userId);
    user.followedRooms = user.followedRooms.filter(id => id !== room.id);
  } else {
    room.followers.push(user.userId);
    if (!user.followedRooms.includes(room.id)) {
      user.followedRooms.push(room.id);
    }
    if (!room.chatMessages) room.chatMessages = [];
    room.chatMessages.push({
      id: `follow-${Date.now()}`,
      senderId: 'SYSTEM',
      sender: 'System',
      senderRoll: 'STAGE',
      text: `🔔 System: ${user.fullName} followed this room!`,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
    if (room.chatMessages.length > 80) room.chatMessages = room.chatMessages.slice(-80);
  }

  saveDatabase(db);
  res.json({
    success: true,
    isFollowed: !currentlyFollowing,
    followersCount: room.followers.length,
    room: buildRoomSummary(room, user.userId),
    user: sanitizeUserForRequest(user, req),
    message: !currentlyFollowing ? `⭐ आपने "${room.title}" को फॉलो किया!` : `रूम अनफॉलो किया गया।`,
  });
});

// 6.6 Update Personal/Owned Room Design (Name, Topic, Wallpaper Preset or Custom Upload, Stage Layout, YouTube URL, Privacy)
app.post('/api/game/voice-rooms/:roomId/update-design', (req, res) => {
  const { roomId } = req.params;
  const {
    userId,
    title,
    topic,
    category,
    wallpaperId,
    customWallpaperUrl,
    stageLayout,
    youtubeVideoUrl,
    youtubeVideoTitle,
    isPrivate,
    passcode,
  } = req.body || {};

  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId || String(r.roomAddress || '').toLowerCase() === roomId.toLowerCase());
  if (!room) {
    return res.status(404).json({ success: false, message: 'Voice room not found' });
  }
  const requester = db.users.find(u => u.userId === userId || u.id === userId);
  if (!isAdminRequestAuthorized(req) && !requireUserSession(req, res, requester)) return;
  if (!isAdminRequestAuthorized(req) && (!requester || (room.hostUserId !== requester.userId && requester.role !== 'admin'))) {
    return res.status(403).json({ success: false, message: 'केवल रूम के मालिक (Owner) ही रूम डिजाइन बदल सकते हैं।' });
  }

  let themeChanged = false;
  if (typeof title === 'string' && title.trim()) {
    room.title = title.trim().slice(0, 80);
  }
  if (typeof topic === 'string') {
    room.topic = topic.trim().slice(0, 140) || 'Community Discussion';
  }
  if (typeof category === 'string' && ['earning', 'gaming', 'chitchat', 'clan', 'help'].includes(category)) {
    room.category = category as any;
  }
  if (typeof wallpaperId === 'string' && wallpaperId.trim()) {
    if (room.wallpaperId !== wallpaperId) themeChanged = true;
    room.wallpaperId = wallpaperId.trim();
    if (wallpaperId !== 'custom_upload' && customWallpaperUrl === undefined) {
      room.customWallpaperUrl = '';
    }
  }
  if (typeof customWallpaperUrl === 'string') {
    if (customWallpaperUrl && customWallpaperUrl !== room.customWallpaperUrl) themeChanged = true;
    room.customWallpaperUrl = customWallpaperUrl;
    if (customWallpaperUrl) {
      room.wallpaperId = 'custom_upload';
    }
  }
  if (typeof stageLayout === 'string' && ['classic_8', 'heart_stage', 'event_hall', 'watch_party'].includes(stageLayout)) {
    if (room.stageLayout !== stageLayout) themeChanged = true;
    room.stageLayout = stageLayout as any;
  }
  if (typeof youtubeVideoUrl === 'string') {
    room.youtubeVideoUrl = youtubeVideoUrl.trim();
  }
  if (typeof youtubeVideoTitle === 'string') {
    room.youtubeVideoTitle = youtubeVideoTitle.trim();
  }
  if (typeof isPrivate === 'boolean') {
    room.isPrivate = isPrivate;
  }
  if (typeof passcode === 'string') {
    room.passcode = passcode.trim().slice(0, 12);
  }

  if (!room.chatMessages) room.chatMessages = [];
  room.chatMessages.push({
    id: `design-${Date.now()}`,
    senderId: 'SYSTEM',
    sender: 'System',
    senderRoll: 'STAGE',
    text: themeChanged
      ? '🔔 System: Owner changed the theme'
      : `🔔 System: Owner updated room settings (${room.title})`,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  });
  if (room.chatMessages.length > 80) room.chatMessages = room.chatMessages.slice(-80);

  saveDatabase(db);
  res.json({
    ...buildRoomDetailPayload(room, requester?.userId || room.hostUserId),
    message: '🎨 आपका पर्सनल वॉइस रूम डिज़ाइन व वॉलपेपर सेव हो गया!',
  });
});

// 6.7 Send Room Invite Notification to Real Friends / Players
app.post('/api/game/voice-rooms/:roomId/invite', (req, res) => {
  const { roomId } = req.params;
  const { senderUserId, targetUserIds } = req.body || {};
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId || String(r.roomAddress || '').toLowerCase() === roomId.toLowerCase());
  const sender = db.users.find(u => u.userId === senderUserId || u.id === senderUserId);
  if (!room || !sender) {
    return res.status(404).json({ success: false, message: 'Room or sender not found' });
  }
  if (!requireUserSession(req, res, sender)) return;
  if (!requireUserSession(req, res, sender)) return;

  const targets = Array.isArray(targetUserIds) ? targetUserIds : [];
  let sentCount = 0;
  for (const tid of targets) {
    const targetUser = db.users.find(
      u => u.userId === tid || u.id === tid || (normalizeUsername(tid) && normalizeUsername(u.username) === normalizeUsername(tid))
    );
    if (targetUser && targetUser.userId !== sender.userId) {
      db.notifications.unshift({
        id: `notif-rm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        userId: targetUser.userId,
        title: `🎙️ Voice Room Invite from ${sender.fullName}`,
        message: `${sender.fullName} invited you to "${room.title}" (Room ID: ${room.roomAddress}). Open Gaming Room -> Enter ID ${room.roomAddress}!`,
        type: 'system',
        read: false,
        date: new Date().toISOString().split('T')[0],
      });
      sentCount++;
    }
  }

  if (!room.chatMessages) room.chatMessages = [];
  if (sentCount > 0) {
    room.chatMessages.push({
      id: `inv-${Date.now()}`,
      senderId: 'SYSTEM',
      sender: 'System',
      senderRoll: 'STAGE',
      text: `🔔 System: ${sender.fullName} sent room invites to ${sentCount} friend(s)!`,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
  }

  saveDatabase(db);
  res.json({
    success: true,
    sentCount,
    roomAddress: room.roomAddress,
    message: sentCount > 0
      ? `✅ ${sentCount} दोस्तों को रूम इनवाइट (${room.roomAddress}) भेज दिया गया!`
      : `📋 रूम ID ${room.roomAddress} शेयर करने के लिए तैयार है!`,
  });
});

// 7. Take Mic Seat in Room (Checks lockedSeats!)
app.post(['/api/game/voice-rooms/:roomId/take-seat', '/api/game/voice-room/take-seat'], (req, res) => {
  const roomId = req.params.roomId || req.body.roomId || 'room-founder';
  const { userId, seatIndex } = req.body;
  const idx = Number(seatIndex);
  if (idx < 0 || idx >= 8) {
    return res.status(400).json({ success: false, message: 'Invalid seat index' });
  }

  const user = db.users.find(u =>
    (u.userId && userId && u.userId.toLowerCase() === String(userId).toLowerCase()) ||
    (u.id && userId && u.id.toLowerCase() === String(userId).toLowerCase())
  );
  if (!user) {
    return res.status(404).json({ success: false, message: 'माइक सीट लेने के लिए पहले लॉगिन करें।' });
  }
  if (!requireUserSession(req, res, user)) return;
  if (!requireUserSession(req, res, user)) return;

  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId || String(r.roomAddress || '').toLowerCase() === roomId.toLowerCase()) || rooms[0];

  const lockedSet = new Set<number>(Array.isArray(room.lockedSeats) ? room.lockedSeats : []);
  if (lockedSet.has(idx) && room.hostUserId !== user.userId) {
    return res.status(403).json({
      success: false,
      message: `🔒 सीट #${idx + 1} रूम के मालिक द्वारा लॉक है।`,
    });
  }

  if (!room.seats || room.seats.length !== 8) {
    room.seats = Array.from({ length: 8 }, (_, i) => ({
      seatNumber: i + 1,
      seatNumberLabel: String(i + 1),
      isMuted: false,
      isSpeaking: false,
      charms: 0,
    }));
  }

  room.seats = room.seats.map(s => {
    if (s.userId && user.userId && s.userId.toLowerCase() === user.userId.toLowerCase()) {
      return {
        seatNumber: s.seatNumber,
        seatNumberLabel: String(s.seatNumber),
        isMuted: false,
        isSpeaking: false,
        charms: 0,
      } as any;
    }
    return s;
  });

  room.seats[idx] = {
    seatNumber: idx + 1,
    userId: user.userId,
    userName: user.fullName,
    gameLevel: user.gameLevel || 1,
    charms: user.charms || 0,
    isMuted: false,
    isSpeaking: true,
    userAvatar: user.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${user.userId}`,
  };

  if (!Array.isArray(room.audience)) room.audience = [];
  if (!room.audience.includes(user.userId)) room.audience.push(user.userId);

  incrementUserTaskProgress(user, 'voice_joined', 1);

  if (!room.chatMessages) room.chatMessages = [];
  room.chatMessages.push({
    id: `seat-${Date.now()}`,
    senderId: 'SYSTEM',
    sender: 'System',
    senderRoll: 'STAGE',
    text: `🎙️ ${user.fullName} (${user.userId}) took mic seat #${idx + 1}`,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  });

  saveDatabase(db);
  res.json({
    success: true,
    seats: room.seats.map((s: any, sIdx: number) => ({ ...s, isLocked: lockedSet.has(sIdx) })),
    chatMessages: room.chatMessages,
    user: sanitizeUserForRequest(user, req),
  });
});

// 8. Leave Mic Seat in Room
app.post(['/api/game/voice-rooms/:roomId/leave-seat', '/api/game/voice-room/leave-seat'], (req, res) => {
  const roomId = req.params.roomId || req.body.roomId || 'room-founder';
  const { userId } = req.body;
  const user = db.users.find(u =>
    (u.userId && userId && u.userId.toLowerCase() === String(userId).toLowerCase()) ||
    (u.id && userId && u.id.toLowerCase() === String(userId).toLowerCase())
  );
  if (!isAdminRequestAuthorized(req) && !requireUserSession(req, res, user)) return;
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId || String(r.roomAddress || '').toLowerCase() === roomId.toLowerCase()) || rooms[0];

  if (!room.seats) {
    return res.json({ success: true, seats: [] });
  }

  room.seats = room.seats.map(s => {
    if (s.userId && userId && s.userId.toLowerCase() === String(userId).toLowerCase()) {
      return {
        seatNumber: s.seatNumber,
        seatNumberLabel: String(s.seatNumber),
        isMuted: false,
        isSpeaking: false,
        charms: 0,
      } as any;
    }
    return s;
  });

  const lockedSet = new Set<number>(Array.isArray(room.lockedSeats) ? room.lockedSeats : []);
  saveDatabase(db);
  res.json({
    success: true,
    seats: room.seats.map((s: any, idx: number) => ({ ...s, isLocked: lockedSet.has(idx) })),
  });
});

// 9. Send Real Voice Room Chat Message
app.post(['/api/game/voice-rooms/:roomId/chat', '/api/game/voice-room/chat'], (req, res) => {
  const roomId = req.params.roomId || req.body.roomId || 'room-founder';
  const { userId, text, isGift } = req.body;
  const cleanText = (text || '').trim();
  if (!cleanText) {
    return res.status(400).json({ success: false, message: 'Message cannot be empty' });
  }

  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }
  if (!requireUserSession(req, res, user)) return;
  if (!requireUserSession(req, res, user)) return;
  if (!requireUserSession(req, res, user)) return;

  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId || String(r.roomAddress || '').toLowerCase() === roomId.toLowerCase()) || rooms[0];

  if (!room.chatMessages) room.chatMessages = [];
  const newMsg = {
    id: `vchat-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    senderId: user.userId,
    sender: user.fullName,
    senderRoll: user.userId,
    senderAvatar: user.avatar,
    text: cleanText,
    isGift: Boolean(isGift),
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  };

  room.chatMessages.push(newMsg);
  if (room.chatMessages.length > 80) {
    room.chatMessages = room.chatMessages.slice(-80);
  }

  incrementUserTaskProgress(user, 'chat_sent', 1);

  saveDatabase(db);
  res.json({ success: true, message: newMsg, chatMessages: room.chatMessages });
});

// 9.1 Send Real Voice Audio Clip (Walkie-Talkie / Voice Stream Note)
app.post(['/api/game/voice-rooms/:roomId/voice-audio', '/api/game/voice-room/voice-audio'], (req, res) => {
  const roomId = req.params.roomId || req.body.roomId || 'room-founder';
  const { userId, audioDataUrl, durationSec, voiceEffect } = req.body;

  if (!audioDataUrl) {
    return res.status(400).json({ success: false, message: 'Audio data is required' });
  }

  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }
  if (!requireUserSession(req, res, user)) return;

  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId || String(r.roomAddress || '').toLowerCase() === roomId.toLowerCase()) || rooms[0];

  const effectLabel = voiceEffect && voiceEffect.name
    ? `${voiceEffect.icon || '🎭'} [${voiceEffect.name} Effect - Voice Note (${durationSec || 3}s)]`
    : `🎙️ [लाइव आवाज़ / Voice Note (${durationSec || 3}s)]`;

  if (!room.chatMessages) room.chatMessages = [];
  const audioMsg = {
    id: `vaudio-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    senderId: user.userId,
    sender: user.fullName,
    senderRoll: user.userId,
    senderAvatar: user.avatar,
    text: effectLabel,
    audioDataUrl,
    audioDuration: durationSec || 3,
    isVoiceNote: true,
    voiceEffect: voiceEffect || undefined,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  };

  room.chatMessages.push(audioMsg);
  if (room.chatMessages.length > 80) {
    room.chatMessages = room.chatMessages.slice(-80);
  }

  incrementUserTaskProgress(user, 'chat_sent', 1);
  incrementUserTaskProgress(user, 'voice_joined', 1);

  saveDatabase(db);
  res.json({
    success: true,
    message: audioMsg,
    chatMessages: room.chatMessages,
  });
});

// 9.2 Host Action (Mute/Unmute seat, Kick, Lock/Unlock Seat, Update Topic, Set YouTube Video)
app.post('/api/game/voice-rooms/:roomId/host-action', (req, res) => {
  const { roomId } = req.params;
  const { hostUserId, action, seatIndex, newTopic, youtubeVideoUrl, youtubeVideoTitle } = req.body;

  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId || String(r.roomAddress || '').toLowerCase() === roomId.toLowerCase());
  if (!room) {
    return res.status(404).json({ success: false, message: 'Room not found' });
  }

  const caller = findAuthenticatedCaller(req, db);
  const actor = (hostUserId ? db.users.find(u => u.userId === hostUserId || u.id === hostUserId) : undefined) || caller?.user;
  if (!isAdminRequestAuthorized(req) && !requireUserSession(req, res, actor)) return;

  const isOwnerOrPlatformAdmin = isAdminRequestAuthorized(req) || Boolean(actor && room.hostUserId === actor.userId);
  const isRoomAdmin = Boolean(actor && Array.isArray(room.adminUserIds) && room.adminUserIds.includes(actor.userId));
  if (!isOwnerOrPlatformAdmin && !isRoomAdmin) {
    return res.status(403).json({ success: false, message: 'केवल रूम Owner या Room Admin ही यह स्टेज कंट्रोल कर सकते हैं।' });
  }

  if (!Array.isArray(room.lockedSeats)) room.lockedSeats = [];

  if (action === 'update_topic' && newTopic) {
    room.topic = newTopic.trim();
  } else if (action === 'set_youtube') {
    room.youtubeVideoUrl = String(youtubeVideoUrl || '').trim();
    room.youtubeVideoTitle = String(youtubeVideoTitle || '').trim();
    room.stageLayout = 'watch_party';
  } else if (typeof seatIndex === 'number' && room.seats[seatIndex]) {
    if (room.seats[seatIndex].userId === room.hostUserId && !isOwnerOrPlatformAdmin) {
      return res.status(403).json({ success: false, message: 'Room Admin मालिक की सीट को म्यूट/किक नहीं कर सकता।' });
    }
    if (action === 'mute') {
      room.seats[seatIndex].isMuted = true;
      room.seats[seatIndex].isSpeaking = false;
    } else if (action === 'unmute') {
      room.seats[seatIndex].isMuted = false;
    } else if (action === 'kick') {
      room.seats[seatIndex] = {
        seatNumber: seatIndex + 1,
        seatNumberLabel: String(seatIndex + 1),
        isMuted: false,
        isSpeaking: false,
        charms: 0,
      } as any;
    } else if (action === 'lock_seat') {
      if (!room.lockedSeats.includes(seatIndex)) {
        room.lockedSeats.push(seatIndex);
      }
      room.seats[seatIndex] = {
        seatNumber: seatIndex + 1,
        seatNumberLabel: String(seatIndex + 1),
        isMuted: false,
        isSpeaking: false,
        charms: 0,
      } as any;
    } else if (action === 'unlock_seat') {
      room.lockedSeats = room.lockedSeats.filter(i => i !== seatIndex);
    }
  }

  const lockedSet = new Set<number>(room.lockedSeats);
  saveDatabase(db);
  res.json({
    success: true,
    room: buildRoomSummary(room, hostUserId),
    seats: room.seats.map((s: any, idx: number) => ({ ...s, isLocked: lockedSet.has(idx) })),
  });
});

// 9.2b Manage Level-Based Room Admins (Level 1 = 2 Admins, Level 2 = 3 Admins, +1 Admin per Level)
app.post('/api/game/voice-rooms/:roomId/admins', (req, res) => {
  const { roomId } = req.params;
  const { ownerUserId, targetUserId, action } = req.body || {};
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId || String(r.roomAddress || '').toLowerCase() === roomId.toLowerCase());
  if (!room) return res.status(404).json({ success: false, message: 'Room not found' });

  const caller = findAuthenticatedCaller(req, db);
  const actor = (ownerUserId ? db.users.find(u => u.userId === ownerUserId || u.id === ownerUserId) : undefined) || caller?.user;
  if (!isAdminRequestAuthorized(req) && !requireUserSession(req, res, actor)) return;

  if (!isAdminRequestAuthorized(req) && room.hostUserId !== actor?.userId) {
    return res.status(403).json({ success: false, message: 'केवल रूम Owner ही Room Admin नियुक्त या हटा सकते हैं।' });
  }
  const targetUser = db.users.find(u => u.userId.toLowerCase() === String(targetUserId || '').trim().toLowerCase());
  if (!targetUser) return res.status(404).json({ success: false, message: 'सदस्य नहीं मिला।' });
  if (targetUser.userId === room.hostUserId) {
    return res.status(400).json({ success: false, message: 'रूम Owner पहले से सर्वशक्तिमान Host हैं।' });
  }

  const hostUser = db.users.find(u => u.userId === room.hostUserId);
  const roomLevel = Math.max(1, Number(room.roomLevel || hostUser?.gameLevel || room.hostLevel || 1));
  const maxAdminSlots = 1 + roomLevel;
  room.roomLevel = roomLevel;
  room.maxAdminSlots = maxAdminSlots;
  if (!Array.isArray(room.adminUserIds)) room.adminUserIds = [];

  if (action === 'demote' || action === 'remove') {
    room.adminUserIds = room.adminUserIds.filter(id => id !== targetUser.userId);
    if (!room.chatMessages) room.chatMessages = [];
    room.chatMessages.push({
      id: `adm-rem-${Date.now()}`,
      senderId: 'SYSTEM',
      sender: 'System',
      senderRoll: 'STAGE',
      text: `🛡️ ${targetUser.fullName} को Room Admin पद से हटा दिया गया।`,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
  } else {
    if (room.adminUserIds.includes(targetUser.userId)) {
      return res.json({ ...buildRoomDetailPayload(room, ownerUserId), message: 'यह सदस्य पहले से Room Admin है।' });
    }
    if (room.adminUserIds.length >= maxAdminSlots) {
      return res.status(400).json({
        success: false,
        message: `Room Level ${roomLevel} पर अधिकतम ${maxAdminSlots} Room Admins ही रखे जा सकते हैं! (+1 सीट के लिए रूम लेवल बढ़ाएं)`,
      });
    }
    room.adminUserIds.push(targetUser.userId);
    if (!room.chatMessages) room.chatMessages = [];
    room.chatMessages.push({
      id: `adm-add-${Date.now()}`,
      senderId: 'SYSTEM',
      sender: 'System',
      senderRoll: 'STAGE',
      text: `🛡️ बधाई हो! ${targetUser.fullName} को Room Admin बनाया गया (${room.adminUserIds.length}/${maxAdminSlots} स्लॉट्स)।`,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    });
    db.notifications.unshift({
      id: `notif-adm-${Date.now()}`,
      userId: targetUser.userId,
      title: `🛡️ You are now Room Admin in ${room.title}`,
      message: `आपको रूम #${room.roomAddress} में Room Admin बनाया गया है! अब आप माइक सीट मैनेज कर सकते हैं और Stage Games स्टार्ट कर सकते हैं।`,
      type: 'system',
      read: false,
      date: new Date().toISOString().split('T')[0],
    });
  }

  saveDatabase(db);
  return res.json({
    ...buildRoomDetailPayload(room, ownerUserId),
    message: action === 'demote' ? `${targetUser.fullName} को हटाया गया।` : `🛡️ ${targetUser.fullName} को Room Admin बनाया गया!`,
  });
});

// 9.2c Invite Visitor to Grab a Mic Seat (Owner or Room Admin only)
app.post('/api/game/voice-rooms/:roomId/invite-to-seat', (req, res) => {
  const { roomId } = req.params;
  const { actorUserId, targetUserId, seatIndex } = req.body || {};
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId || String(r.roomAddress || '').toLowerCase() === roomId.toLowerCase());
  if (!room) return res.status(404).json({ success: false, message: 'Room not found' });

  const caller = findAuthenticatedCaller(req, db);
  const actor = (actorUserId ? db.users.find(u => u.userId === actorUserId || u.id === actorUserId) : undefined) || caller?.user;
  if (!isAdminRequestAuthorized(req) && !requireUserSession(req, res, actor)) return;

  const isAllowed =
    isAdminRequestAuthorized(req) ||
    (actor && room.hostUserId === actor.userId) ||
    (actor && Array.isArray(room.adminUserIds) && room.adminUserIds.includes(actor.userId));
  if (!isAllowed) {
    return res.status(403).json({ success: false, message: 'केवल Room Owner या Room Admin ही किसी प्लेयर को सीट पर बुला सकते हैं।' });
  }

  const targetUser = db.users.find(u => u.userId.toLowerCase() === String(targetUserId || '').trim().toLowerCase());
  if (!targetUser) return res.status(404).json({ success: false, message: 'Target user not found' });

  const lockedSet = new Set<number>(Array.isArray(room.lockedSeats) ? room.lockedSeats : []);
  let idx = typeof seatIndex === 'number' ? seatIndex : -1;
  if (idx < 0 || idx >= 8 || room.seats[idx]?.userId || lockedSet.has(idx)) {
    idx = (room.seats || []).findIndex((s: any, i: number) => !s.userId && !lockedSet.has(i));
  }
  if (idx === -1) {
    return res.status(400).json({ success: false, message: 'कोई खाली और अनलॉक माइक सीट उपलब्ध नहीं है।' });
  }

  // Clear any existing seat occupied by targetUser first
  room.seats = (room.seats || []).map((s: any) =>
    s.userId && s.userId.toLowerCase() === targetUser.userId.toLowerCase()
      ? { seatNumber: s.seatNumber, seatNumberLabel: String(s.seatNumber), isMuted: false, isSpeaking: false, charms: 0 }
      : s
  );
  room.seats[idx] = {
    seatNumber: idx + 1,
    userId: targetUser.userId,
    userName: targetUser.fullName,
    gameLevel: targetUser.gameLevel || 1,
    charms: targetUser.charms || 0,
    isMuted: false,
    isSpeaking: true,
    userAvatar: targetUser.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${targetUser.userId}`,
  };
  if (!Array.isArray(room.audience)) room.audience = [];
  if (!room.audience.includes(targetUser.userId)) room.audience.push(targetUser.userId);
  if (!room.chatMessages) room.chatMessages = [];
  room.chatMessages.push({
    id: `seat-inv-${Date.now()}`,
    senderId: 'SYSTEM',
    sender: 'System',
    senderRoll: 'STAGE',
    text: `🎙️ ${targetUser.fullName} को सीट #${idx + 1} पर आमंत्रित कर बैठाया गया!`,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  });

  saveDatabase(db);
  return res.json({
    ...buildRoomDetailPayload(room, actorUserId),
    message: `🎙️ ${targetUser.fullName} को सीट #${idx + 1} पर बुलाया गया!`,
  });
});

// 9.2d Start / Clear Voice Room Stage Game (Strictly Owner or Room Admin Only)
app.post('/api/game/voice-rooms/:roomId/set-game', (req, res) => {
  const { roomId } = req.params;
  const { userId, gameKey, gameTitle } = req.body || {};
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId || String(r.roomAddress || '').toLowerCase() === roomId.toLowerCase());
  if (!room) return res.status(404).json({ success: false, message: 'Room not found' });

  const caller = findAuthenticatedCaller(req, db);
  const actor = (userId ? db.users.find(u => u.userId === userId || u.id === userId) : undefined) || caller?.user;
  if (!isAdminRequestAuthorized(req) && !requireUserSession(req, res, actor)) return;

  const isAllowed =
    isAdminRequestAuthorized(req) ||
    (actor && room.hostUserId === actor.userId) ||
    (actor && Array.isArray(room.adminUserIds) && room.adminUserIds.includes(actor.userId));
  if (!isAllowed) {
    return res.status(403).json({
      success: false,
      message: '🔒 केवल Room Owner या Room Admin ही वॉइस रूम में Stage Game शुरू/चेंज कर सकते हैं!',
    });
  }
  const cleanGameKey = String(gameKey || '').trim();
  const cleanGameTitle = String(gameTitle || '').trim();
  room.activeStageGame = cleanGameKey
    ? {
        gameKey: cleanGameKey,
        ...(cleanGameTitle ? { gameTitle: cleanGameTitle } : {}),
        startedByUserId: userId,
        startedByName: actor?.fullName || room.hostName,
        startedAt: new Date().toISOString(),
      }
    : null;

  if (!room.chatMessages) room.chatMessages = [];
  room.chatMessages.push({
    id: `sgame-${Date.now()}`,
    senderId: 'SYSTEM',
    sender: 'System',
    senderRoll: 'STAGE',
    text: cleanGameKey
      ? `🎮 ${actor?.fullName || 'Host'} ने Stage Game "${cleanGameTitle || cleanGameKey}" शुरू किया!`
      : `🎮 Stage Game समाप्त किया गया।`,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  });
  if (room.chatMessages.length > 80) room.chatMessages = room.chatMessages.slice(-80);

  saveDatabase(db);
  return res.json({
    ...buildRoomDetailPayload(room, userId),
    message: cleanGameKey ? `🎮 Stage Game (${cleanGameTitle || cleanGameKey}) शुरू हो गया!` : 'Stage Game बंद किया गया।',
  });
});

// 9.3 Real Members Stage Policy (Bots removed - only real verified members take voice seats)
app.get('/api/game/bots', (_req, res) => {
  res.json({
    success: true,
    bots: [],
    realMembersOnly: true,
  });
});

// 9.4-9.5 Bot seating disabled (Voice stage supports real registered members only)
app.post(['/api/game/voice-rooms/:roomId/invite-bot', '/api/game/voice-room/invite-bot', '/api/game/voice-rooms/:roomId/summon-all-bots', '/api/game/voice-room/summon-all-bots'], (req, res) => {
  const roomId = req.params.roomId || req.body.roomId || 'room-founder';
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId) || rooms[0];
  res.status(400).json({
    success: false,
    message: 'ESP PLAY वॉइस रूम में केवल रियल रजिस्टर्ड मेंबर्स ही सीट ले सकते हैं। कृपया अपने दोस्तों को रूम एड्रेस से आमंत्रित करें!',
    seats: room.seats || [],
    chatMessages: room.chatMessages || [],
  });
});

// 9.6 Bot Interaction Trigger (Banter, Shayari, Rules Only - Zero Free Coins)
app.post(['/api/game/voice-rooms/:roomId/bot-interact', '/api/game/voice-room/bot-interact'], (req, res) => {
  const roomId = req.params.roomId || req.body.roomId || 'room-founder';
  const { botCode } = req.body;
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId) || rooms[0];

  let replyText = '';
  let botName = 'AI Bot';
  let botId = 'BOT-AI';
  let botAvatar = 'https://api.dicebear.com/7.x/bottts/svg?seed=BotESP';
  let botRoll = '🤖 BOT';

  if (botCode === 'judge') {
    botName = '⚖️ न्यायाधीश (Judge Bot)';
    botId = 'BOT-JUDGE';
    botRoll = '⚖️ JUSTICE';
    botAvatar = 'https://api.dicebear.com/7.x/bottts/svg?seed=JudgeNyayadhish99';
    const rulings = [
      '⚖️ नियम सूचना: सभी खिलाड़ियों के साथ निष्पक्ष नियम लागू होंगे। कोई भी फ्री/फेक कॉइन नहीं बांटा जाएगा।',
      '⚖️ फैसला: केवल असली टास्क पूरे करने और रियल गेम्स खेलने पर ही कॉइन्स व EXP मिलेंगे!',
      '⚖️ सम्मान बनाए रखें और स्वस्थ प्रतियोगिता में भाग लें!',
    ];
    replyText = rulings[Math.floor(Math.random() * rulings.length)];
  } else if (botCode === 'we_bhai') {
    botName = '🤝 We Bhai (वी भाई)';
    botId = 'BOT-BHAI';
    botRoll = '🤝 WE BHAI';
    botAvatar = 'https://api.dicebear.com/7.x/bottts/svg?seed=WeBhaiBhojpuriBrother';
    const advices = [
      '🤝 अरे भाई! रोज़ का टास्क सेक्शन पूरा करो — हर टास्क पूरा होने पर +5 असली कॉइन्स और EXP मिलते हैं!',
      '🤝 सीक्रेट टिप: VIP और बढ़िया फ्रेम अनलॉक करने के लिए टास्क व गेम से कॉइन्स कमाएं या UPI रिचार्ज करें!',
    ];
    replyText = advices[Math.floor(Math.random() * advices.length)];
  } else if (botCode === 'we_chat') {
    botName = '💬 We Chat (वी चैट AI)';
    botId = 'BOT-CHAT';
    botRoll = '💬 COMPANION';
    botAvatar = 'https://api.dicebear.com/7.x/bottts/svg?seed=WeChatCompanionPoet';
    const shayaris = [
      '💬 "तारों में अकेला चांद जगमगाता है, मुश्किलों में अकेला इंसान डगमगाता है... कांटों में ही अकेला गुलाब मुस्कुराता है!" 🌹',
      '💬 "हौसलों के तरकश में कोशिश का वो तीर जिंदा रखो, हार जाओ चाहे जिंदगी में सब कुछ मगर जीतने की उम्मीद जिंदा रखो!" 🎯',
    ];
    replyText = shayaris[Math.floor(Math.random() * shayaris.length)];
  } else {
    botName = '🐺 Werewolf Host (भेड़िया बॉट)';
    botId = 'BOT-WOLF';
    botRoll = '🐺 WEREWOLF';
    botAvatar = 'https://api.dicebear.com/7.x/bottts/svg?seed=WerewolfHostWolf';
    const wolfQuotes = [
      '🐺 ध्यान दें गांव वालो! रात ढल चुकी है... भेड़िया गेम में सोच-समझकर वोट करें!',
      '🐺 गांव की पंचायत बुलाई जाती है! सभी खिलाड़ी मिलकर तय करें कि असली भेड़िया कौन है!',
    ];
    replyText = wolfQuotes[Math.floor(Math.random() * wolfQuotes.length)];
  }

  if (!room.chatMessages) room.chatMessages = [];
  const msgObj = {
    id: `bot-msg-${Date.now()}`,
    senderId: botId,
    sender: botName,
    senderRoll: botRoll,
    senderAvatar: botAvatar,
    text: replyText,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  };
  room.chatMessages.push(msgObj);
  if (room.chatMessages.length > 80) room.chatMessages = room.chatMessages.slice(-80);

  saveDatabase(db);
  res.json({
    success: true,
    message: msgObj,
    coinsAwarded: 0,
    chatMessages: room.chatMessages,
  });
});

// 10. Real Community Players List, Leaderboard & Clans (zero PII)
app.get('/api/community/real-players', (_req, res) => {
  const realPlayers = db.users.map(u => ({
    userId: u.userId,
    gamingId: u.gamingId || `GAME-${u.userId}`,
    username: u.username || '',
    fullName: u.fullName,
    chosenServiceName: u.chosenServiceName || u.chosenServiceCode,
    chosenServiceCode: u.chosenServiceCode,
    joiningDate: u.joiningDate,
    status: u.status,
    coins: u.coins || 0,
    charms: u.charms || 0,
    gameLevel: u.gameLevel || 1,
    gameXp: u.gameXp || 0,
    vipTier: u.vipTier || 'none',
    vipTitle: u.vipTitle || '',
    frameType: u.frameType || 'standard',
    roomAddress: ensureUserRoomAddress(db, u),
    houseName: u.houseName || `${u.fullName} Gaming House`,
    clanName: u.clanName || 'Royal Warriors ESP',
    clanRole: u.clanRole || 'Member',
    avatar: u.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${u.userId}`,
    coverPhoto: u.coverPhoto || '',
    bio: u.bio || '',
    gender: u.gender || 'male',
    location: u.location || 'India',
    friendsCount: (u.friendsList || []).length,
    isOnline: Boolean(u.isOnline),
    role: u.role,
  }));

  res.json({ success: true, players: realPlayers });
});

app.get('/api/community/leaderboard', (req, res) => {
  const rawPeriod = String(req.query.period || 'daily').toLowerCase();
  const period: 'daily' | 'weekly' | 'monthly' | 'all' =
    rawPeriod === 'weekly' || rawPeriod === 'monthly' || rawPeriod === 'all' ? rawPeriod : 'daily';

  const nowMs = Date.now();
  const todayIst = getLiveIstTimeMeta(nowMs).istDate;
  const windowDays = period === 'daily' ? 1 : period === 'weekly' ? 7 : period === 'monthly' ? 30 : 36500;
  const cutoffMs = nowMs - windowDays * 24 * 60 * 60 * 1000;

  // Build real recent activity maps per user from gamePlayHistory, giftHistory, and coinTransactions
  const activityCoinsMap = new Map<string, number>();
  const activityGamesMap = new Map<string, number>();
  const activityCharmsMap = new Map<string, number>();

  for (const g of db.gamePlayHistory || []) {
    const tMs = new Date(g.playedAt).getTime();
    const inPeriod =
      period === 'daily'
        ? (Number.isFinite(tMs) && getIstDateString(tMs) === todayIst)
        : period === 'all' || (Number.isFinite(tMs) && tMs >= cutoffMs);
    if (!inPeriod) continue;
    activityCoinsMap.set(g.userId, (activityCoinsMap.get(g.userId) || 0) + Math.max(0, Number(g.wonCoins) || 0));
    activityGamesMap.set(g.userId, (activityGamesMap.get(g.userId) || 0) + 1);
  }

  for (const gh of db.giftHistory || []) {
    const tMs = new Date(gh.createdAt).getTime();
    const inPeriod =
      period === 'daily'
        ? (Number.isFinite(tMs) && getIstDateString(tMs) === todayIst)
        : period === 'all' || (Number.isFinite(tMs) && tMs >= cutoffMs);
    if (!inPeriod) continue;
    if (gh.recipientId) {
      activityCharmsMap.set(
        gh.recipientId,
        (activityCharmsMap.get(gh.recipientId) || 0) + Math.max(0, Number(gh.charmValue) || 0)
      );
    }
    if (gh.senderId) {
      activityCoinsMap.set(
        gh.senderId,
        (activityCoinsMap.get(gh.senderId) || 0) + Math.round((Number(gh.coinCost) || 0) * 0.5)
      );
    }
  }

  const vipWeight = (tier?: string) =>
    tier === 'diamond' ? 200 : tier === 'gold' ? 120 : tier === 'silver' ? 60 : 0;

  const enriched = [...db.users].map(u => {
    const recentWon = activityCoinsMap.get(u.userId) || 0;
    const recentGames = activityGamesMap.get(u.userId) || 0;
    const recentCharms = activityCharmsMap.get(u.userId) || 0;
    const baseCoins = u.coins || 0;
    const baseCharms = u.charms || 0;
    const baseXp = u.gameXp || (u.gameLevel || 1) * 150;

    // Combine real period activity with verified profile stats so daily/weekly/monthly reflect genuine differences cleanly
    const periodScore =
      period === 'daily'
        ? recentWon * 4 + recentCharms * 3 + recentGames * 40 + Math.round(baseCoins * 0.25 + baseCharms * 0.5 + baseXp * 0.2) + vipWeight(u.vipTier)
        : period === 'weekly'
        ? recentWon * 2 + recentCharms * 2 + Math.round(baseCoins * 0.55 + baseCharms * 0.8 + baseXp * 0.45) + vipWeight(u.vipTier) * 2
        : period === 'monthly'
        ? recentWon + recentCharms + Math.round(baseCoins * 0.85 + baseCharms + baseXp * 0.75) + vipWeight(u.vipTier) * 3
        : baseCoins + baseCharms * 2 + baseXp;

    return {
      userId: u.userId,
      username: u.username || '',
      fullName: u.fullName,
      avatar: u.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${u.userId}`,
      gameLevel: u.gameLevel || 1,
      gameXp: u.gameXp || 0,
      charms: u.charms || 0,
      coins: u.coins || 0,
      vipTier: u.vipTier || 'none',
      vipTitle: u.vipTitle || '',
      frameType: u.frameType || 'standard',
      roomAddress: ensureUserRoomAddress(db, u),
      isVipRoom: Boolean(u.isVipRoom || isVipFancyRoomNumber(u.roomAddress)),
      clanName: u.clanName || 'Royal Warriors ESP',
      chosenServiceCode: u.chosenServiceCode || 'GAME',
      isOnline: Boolean(u.isOnline),
      tasksCompletedCount: u.tasksCompletedCount || 0,
      periodScore,
      periodCoins: recentWon > 0 ? recentWon : baseCoins,
      periodGames: recentGames,
      periodCharms: recentCharms > 0 ? recentCharms : baseCharms,
    };
  });

  enriched.sort(
    (a, b) =>
      b.periodScore - a.periodScore ||
      b.coins - a.coins ||
      b.gameLevel - a.gameLevel ||
      b.charms - a.charms
  );

  const leaderboard = enriched.slice(0, 50).map((item, idx) => ({
    rank: idx + 1,
    ...item,
  }));

  res.json({ success: true, period, leaderboard, topEarners: leaderboard });
});

// Track genuine ?ref= referral link clicks for Conversion Rate Analytics
app.post('/api/referrals/track-click', (req, res) => {
  const { sponsorIdentifier } = req.body || {};
  const raw = String(sponsorIdentifier || '').trim().replace(/^@+/, '');
  if (!raw) {
    return res.status(400).json({ success: false, message: 'Missing sponsor identifier' });
  }
  const cleanHandle = normalizeUsername(raw);
  const sponsor = db.users.find(
    u =>
      u.userId.toLowerCase() === raw.toLowerCase() ||
      (cleanHandle && normalizeUsername(u.username) === cleanHandle)
  );
  if (!sponsor) {
    return res.status(404).json({ success: false, message: 'Sponsor not found' });
  }

  const today = getTodayDateString();
  sponsor.referralClicks = Number(sponsor.referralClicks || 0) + 1;
  if (!Array.isArray(sponsor.referralClickHistory)) {
    sponsor.referralClickHistory = [];
  }
  const existingDay = sponsor.referralClickHistory.find(h => h.date === today);
  if (existingDay) {
    existingDay.count = Number(existingDay.count || 0) + 1;
  } else {
    sponsor.referralClickHistory.push({ date: today, count: 1 });
    if (sponsor.referralClickHistory.length > 90) {
      sponsor.referralClickHistory = sponsor.referralClickHistory.slice(-90);
    }
  }
  saveDatabase(db);
  res.json({
    success: true,
    sponsorUserId: sponsor.userId,
    referralClicks: sponsor.referralClicks,
  });
});

// Top 5 Referrers Leaderboard based on real referral conversions & conversion rates
app.get('/api/community/top-referrers', (req, res) => {
  const currentUserId = String(req.query.userId || '').trim().toLowerCase();

  const statsMap = new Map<
    string,
    { total: number; converted: number; pending: number; creditedEarnings: number }
  >();

  for (const r of db.referrals || []) {
    const key = String(r.sponsorUserId || '').toLowerCase();
    if (!key) continue;
    const prev = statsMap.get(key) || {
      total: 0,
      converted: 0,
      pending: 0,
      creditedEarnings: 0,
    };
    prev.total += 1;
    if (r.status === 'credited') {
      prev.converted += 1;
      prev.creditedEarnings += Number(r.commissionAmount || 0);
    } else if (r.status === 'pending') {
      prev.pending += 1;
    }
    statsMap.set(key, prev);
  }

  const rankedAll = db.users
    .map(u => {
      const st = statsMap.get(u.userId.toLowerCase()) || {
        total: 0,
        converted: 0,
        pending: 0,
        creditedEarnings: 0,
      };
      const rawClicks = Number(u.referralClicks || 0);
      const effectiveClicks = Math.max(rawClicks, st.total);
      const conversionRate =
        effectiveClicks > 0
          ? Math.min(100, Number(((st.converted / effectiveClicks) * 100).toFixed(1)))
          : 0;
      const referralEarnings = Math.max(Number(u.referralEarnings || 0), st.creditedEarnings);
      return {
        userId: u.userId,
        username: u.username || '',
        fullName: u.fullName,
        avatar: u.avatar || '',
        vipTier: u.vipTier || 'none',
        gameLevel: u.gameLevel || 1,
        chosenServiceCode: u.chosenServiceCode || 'ESP',
        totalReferrals: st.total,
        convertedReferrals: st.converted,
        pendingReferrals: st.pending,
        totalClicks: effectiveClicks,
        conversionRate,
        referralEarnings,
      };
    })
    .sort(
      (a, b) =>
        b.convertedReferrals - a.convertedReferrals ||
        b.totalReferrals - a.totalReferrals ||
        b.referralEarnings - a.referralEarnings ||
        b.conversionRate - a.conversionRate ||
        b.gameLevel - a.gameLevel
    )
    .map((entry, idx) => ({
      rank: idx + 1,
      ...entry,
    }));

  const topReferrers = rankedAll.slice(0, 5);
  const currentUserEntry = currentUserId
    ? rankedAll.find(e => e.userId.toLowerCase() === currentUserId) || null
    : null;

  res.json({
    success: true,
    topReferrers,
    currentUserRank: currentUserEntry,
    totalRankedUsers: rankedAll.length,
  });
});

app.get('/api/community/clans', (_req, res) => {
  const clanMap = new Map<string, {
    clanName: string;
    membersCount: number;
    totalXp: number;
    totalCharms: number;
    leaderName: string;
    leaderId: string;
  }>();

  for (const u of db.users) {
    const clanName = (u.clanName || 'Royal Warriors ESP').trim();
    const existing = clanMap.get(clanName);
    if (!existing) {
      clanMap.set(clanName, {
        clanName,
        membersCount: 1,
        totalXp: u.gameXp || 0,
        totalCharms: u.charms || 0,
        leaderName: u.fullName,
        leaderId: u.userId,
      });
    } else {
      existing.membersCount += 1;
      existing.totalXp += (u.gameXp || 0);
      existing.totalCharms += (u.charms || 0);
      if (u.clanRole === 'Leader') {
        existing.leaderName = u.fullName;
        existing.leaderId = u.userId;
      }
    }
  }

  const clans = Array.from(clanMap.values()).sort(
    (a, b) => b.totalXp - a.totalXp || b.membersCount - a.membersCount
  );

  res.json({ success: true, clans });
});

// 11. Unique Username Check, Real User Search, Friend Toggle & Rich WePlay Player Profile
app.get('/api/users/check-username', (req, res) => {
  const raw = String(req.query.username || '');
  const currentUserId = String(req.query.currentUserId || '').trim();
  const normalized = normalizeUsername(raw);
  if (!normalized) {
    return res.json({
      success: true,
      valid: false,
      available: false,
      normalized: '',
      message: 'कृपया यूजरनेम दर्ज करें (कम से कम 3 अक्षर)',
    });
  }
  if (!isValidUsernameFormat(normalized)) {
    return res.json({
      success: true,
      valid: false,
      available: false,
      normalized,
      message: 'कोई Symbol (_ - . @) उपयोग न करें — केवल 3-24 अक्षर (a-z और 0-9) लिखें',
    });
  }
  const taken = isUsernameTaken(db.users, normalized, currentUserId);
  return res.json({
    success: true,
    valid: true,
    available: !taken,
    normalized,
    message: taken
      ? `@${normalized} पहले से किसी दूसरे यूजर ने लिया है!`
      : `✓ @${normalized} उपलब्ध है!`,
  });
});

app.get('/api/users/search', (req, res) => {
  const rawQ = String(req.query.q || '').trim();
  const cleanHandle = normalizeUsername(rawQ);
  const qLower = rawQ.toLowerCase();
  const currentUserId = String(req.query.currentUserId || '').trim();
  const viewer = currentUserId ? db.users.find(u => u.userId === currentUserId || u.id === currentUserId) : undefined;
  const viewerFriends = new Set(viewer?.friendsList || []);

  const matches = db.users
    .filter(u => {
      if (!qLower) return true;
      const uname = normalizeUsername(u.username);
      const fname = (u.fullName || '').toLowerCase();
      const uid = (u.userId || '').toLowerCase();
      const gid = (u.gamingId || '').toLowerCase();
      return (
        (cleanHandle && uname.includes(cleanHandle)) ||
        fname.includes(qLower) ||
        uid.includes(qLower) ||
        gid.includes(qLower)
      );
    })
    .sort((a, b) => {
      const aU = normalizeUsername(a.username);
      const bU = normalizeUsername(b.username);
      const aExact = cleanHandle && aU === cleanHandle ? 1 : 0;
      const bExact = cleanHandle && bU === cleanHandle ? 1 : 0;
      if (aExact !== bExact) return bExact - aExact;
      return (b.gameXp || 0) - (a.gameXp || 0);
    })
    .slice(0, 30)
    .map(u => ({
      userId: u.userId,
      gamingId: u.gamingId || `GAME-${u.userId}`,
      username: u.username || '',
      fullName: u.fullName,
      avatar: u.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${u.userId}`,
      coverPhoto: u.coverPhoto || '',
      location: u.location || 'India',
      gender: u.gender || 'male',
      bio: u.bio || '',
      vipTier: u.vipTier || 'none',
      vipTitle: u.vipTitle || '',
      frameType: u.frameType || 'standard',
      gameLevel: u.gameLevel || 1,
      gameXp: u.gameXp || 0,
      coins: u.coins || 0,
      charms: u.charms || 0,
      roomAddress: ensureUserRoomAddress(db, u),
      isVipRoom: Boolean(u.isVipRoom || isVipFancyRoomNumber(u.roomAddress)),
      vipRoomLabel: u.vipRoomLabel || '',
      clanName: u.clanName || 'Royal Warriors ESP',
      friendsCount: (u.friendsList || []).length,
      isFriend: viewerFriends.has(u.userId),
      isOnline: Boolean(u.isOnline),
    }));

  res.json({ success: true, users: matches });
});

app.post('/api/friends/toggle', (req, res) => {
  const { userId, targetUserId } = req.body || {};
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) {
    return;
  }
  const target = db.users.find(
    u =>
      u.userId === targetUserId ||
      u.id === targetUserId ||
      (normalizeUsername(targetUserId) && normalizeUsername(u.username) === normalizeUsername(targetUserId))
  );
  if (!target) {
    return res.status(404).json({ success: false, message: 'User or target player not found' });
  }
  if (user.userId === target.userId) {
    return res.status(400).json({ success: false, message: 'आप खुद को फ्रेंड लिस्ट में नहीं जोड़ सकते।' });
  }

  if (!Array.isArray(user.friendsList)) user.friendsList = [];
  if (!Array.isArray(target.friendsList)) target.friendsList = [];

  const alreadyFriend = user.friendsList.includes(target.userId);
  if (alreadyFriend) {
    user.friendsList = user.friendsList.filter(id => id !== target.userId);
    target.friendsList = target.friendsList.filter(id => id !== user.userId);
  } else {
    user.friendsList.push(target.userId);
    if (!target.friendsList.includes(user.userId)) {
      target.friendsList.push(user.userId);
    }
    incrementUserTaskProgress(user, 'profile_completed', 1);
  }

  user.friendsCount = user.friendsList.length;
  target.friendsCount = target.friendsList.length;
  saveDatabase(db);

  res.json({
    success: true,
    isFriend: !alreadyFriend,
    message: !alreadyFriend
      ? `✅ ${target.fullName} (${target.username ? `@${target.username}` : target.userId}) को फ्रेंड लिस्ट में जोड़ा गया!`
      : `${target.fullName} को फ्रेंड लिस्ट से हटाया गया।`,
    user: sanitizeUserForRequest(user, req),
    targetFriendsCount: target.friendsCount,
  });
});

// ======================== DEDICATED 4-PART FRIENDS HUB & GROUP CHAT API ========================
function computeRealOnlineSet(database: Database): Set<string> {
  const now = Date.now();
  const onlineSet = new Set<string>();
  (database.activitySessions || []).forEach(s => {
    if (s.status === 'online' && now - new Date(s.lastHeartbeat).getTime() < 3 * 60 * 1000) {
      onlineSet.add(String(s.userId).toLowerCase());
    }
  });
  (database.users || []).forEach(u => {
    if (u.isOnline && u.lastActiveTime && now - new Date(u.lastActiveTime).getTime() < 3 * 60 * 1000) {
      onlineSet.add(u.userId.toLowerCase());
    }
  });
  return onlineSet;
}

function buildFriendSummary(
  u: UserProfile,
  viewer: UserProfile | undefined,
  onlineSet: Set<string>,
  requests: FriendRequestRecord[]
): FriendSummary {
  const viewerFriends = new Set((viewer?.friendsList || []).map(id => id.toLowerCase()));
  const isFriend = viewerFriends.has(u.userId.toLowerCase());
  const outgoing = viewer
    ? requests.find(
        r =>
          r.status === 'pending' &&
          r.fromUserId.toLowerCase() === viewer.userId.toLowerCase() &&
          r.toUserId.toLowerCase() === u.userId.toLowerCase()
      )
    : undefined;
  const incoming = viewer
    ? requests.find(
        r =>
          r.status === 'pending' &&
          r.fromUserId.toLowerCase() === u.userId.toLowerCase() &&
          r.toUserId.toLowerCase() === viewer.userId.toLowerCase()
      )
    : undefined;

  return {
    userId: u.userId,
    gamingId: u.gamingId || `GAME-${u.userId}`,
    username: u.username || '',
    fullName: u.fullName,
    avatar: u.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(u.userId)}`,
    isOnline: onlineSet.has(u.userId.toLowerCase()),
    gameLevel: u.gameLevel || 1,
    charms: u.charms || 0,
    coins: u.coins || 0,
    roomAddress: ensureUserRoomAddress(db, u),
    bio: u.bio || `${u.chosenServiceCode || 'ESP'} Member`,
    vipTier: u.vipTier || 'none',
    frameType: u.frameType || 'standard',
    clanName: u.clanName || 'Royal Warriors ESP',
    lastActiveTime: u.lastActiveTime,
    isFriend,
    requestStatus: outgoing
      ? 'outgoing_pending'
      : incoming
      ? 'incoming_pending'
      : 'none',
    requestId: outgoing?.id || incoming?.id,
  };
}

app.get('/api/friends/hub/:userId', (req, res) => {
  const viewer = db.users.find(
    u => u.userId.toLowerCase() === String(req.params.userId).toLowerCase() || u.id === req.params.userId
  );
  if (!requireUserSession(req, res, viewer)) return;
  if (!Array.isArray(db.friendRequests)) db.friendRequests = [];
  if (!Array.isArray(db.chatRooms)) db.chatRooms = DEFAULT_CHAT_ROOMS;

  const q = String(req.query.q || '').trim().toLowerCase();
  const cleanHandleQ = q.replace(/^@+/, '');
  const onlineSet = computeRealOnlineSet(db);
  const friendIdsSet = new Set((viewer.friendsList || []).map(id => id.toLowerCase()));

  const allFriends: FriendSummary[] = db.users
    .filter(u => u.userId !== viewer.userId && friendIdsSet.has(u.userId.toLowerCase()))
    .map(u => buildFriendSummary(u, viewer, onlineSet, db.friendRequests!))
    .sort((a, b) => Number(b.isOnline) - Number(a.isOnline) || b.gameLevel - a.gameLevel);

  const onlineFriends = allFriends.filter(f => f.isOnline);

  const incomingRequests = db.friendRequests
    .filter(r => r.status === 'pending' && r.toUserId.toLowerCase() === viewer.userId.toLowerCase())
    .map(r => {
      const from = db.users.find(u => u.userId.toLowerCase() === r.fromUserId.toLowerCase());
      if (!from) return null;
      return { ...r, fromUser: buildFriendSummary(from, viewer, onlineSet, db.friendRequests!) };
    })
    .filter(Boolean);

  const outgoingRequests = db.friendRequests
    .filter(r => r.status === 'pending' && r.fromUserId.toLowerCase() === viewer.userId.toLowerCase())
    .map(r => {
      const to = db.users.find(u => u.userId.toLowerCase() === r.toUserId.toLowerCase());
      if (!to) return null;
      return { ...r, toUser: buildFriendSummary(to, viewer, onlineSet, db.friendRequests!) };
    })
    .filter(Boolean);

  const suggestedUsers = db.users
    .filter(u => u.userId !== viewer.userId && !friendIdsSet.has(u.userId.toLowerCase()))
    .filter(u => {
      if (!q) return true;
      return (
        u.fullName.toLowerCase().includes(q) ||
        u.userId.toLowerCase().includes(q) ||
        (u.gamingId || '').toLowerCase().includes(q) ||
        (cleanHandleQ !== '' && (u.username || '').toLowerCase().includes(cleanHandleQ))
      );
    })
    .map(u => buildFriendSummary(u, viewer, onlineSet, db.friendRequests!))
    .sort((a, b) => Number(b.isOnline) - Number(a.isOnline) || b.gameLevel - a.gameLevel)
    .slice(0, 60);

  const groupChats = db.chatRooms
    .filter(r => {
      if (r.isFriendGroup || (Array.isArray(r.memberIds) && r.memberIds.length > 0)) {
        const members = (r.memberIds || []).map(id => id.toLowerCase());
        return members.includes(viewer.userId.toLowerCase()) || r.createdById === viewer.userId;
      }
      return true;
    })
    .map(r => {
      const memberIds = Array.isArray(r.memberIds) && r.memberIds.length > 0
        ? r.memberIds
        : db.users.slice(0, 6).map(u => u.userId);
      const memberPreviews = memberIds
        .map(id => db.users.find(u => u.userId.toLowerCase() === id.toLowerCase()))
        .filter((u): u is UserProfile => Boolean(u))
        .slice(0, 6)
        .map(u => ({
          userId: u.userId,
          fullName: u.fullName,
          avatar: u.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${encodeURIComponent(u.userId)}`,
          isOnline: onlineSet.has(u.userId.toLowerCase()),
        }));
      const roomMsgs = (db.chatMessages || []).filter(m => m.roomId === r.id);
      const latestMsg = roomMsgs[roomMsgs.length - 1];
      return {
        ...r,
        membersCount: r.isFriendGroup ? memberIds.length : Math.max(r.membersCount || 0, db.users.length),
        lastMessage: latestMsg?.text || r.lastMessage || 'Say hello to the group!',
        lastMessageTime: latestMsg
          ? new Date(latestMsg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
          : r.lastMessageTime || 'Active',
        memberPreviews,
      };
    });

  res.json({
    success: true,
    onlineFriends,
    allFriends,
    incomingRequests,
    outgoingRequests,
    suggestedUsers,
    groupChats,
  });
});

app.post('/api/friends/request', (req, res) => {
  const { fromUserId, targetUserId } = req.body || {};
  const sender = db.users.find(u => u.userId.toLowerCase() === String(fromUserId || '').toLowerCase() || u.id === fromUserId);
  if (!requireUserSession(req, res, sender)) {
    return;
  }
  const cleanHandle = normalizeUsername(targetUserId);
  const target = db.users.find(
    u =>
      u.userId.toLowerCase() === String(targetUserId || '').toLowerCase() ||
      u.id === targetUserId ||
      (cleanHandle && normalizeUsername(u.username) === cleanHandle)
  );
  if (!target) {
    return res.status(404).json({ success: false, message: 'खिलाड़ी नहीं मिला।' });
  }
  if (sender.userId === target.userId) {
    return res.status(400).json({ success: false, message: 'आप खुद को फ्रेंड रिक्वेस्ट नहीं भेज सकते।' });
  }
  if (!Array.isArray(sender.friendsList)) sender.friendsList = [];
  if (!Array.isArray(target.friendsList)) target.friendsList = [];
  if (!Array.isArray(db.friendRequests)) db.friendRequests = [];

  if (sender.friendsList.includes(target.userId)) {
    return res.json({ success: true, alreadyFriend: true, message: `${target.fullName} पहले से आपकी फ्रेंड लिस्ट में हैं!` });
  }

  // Check if target already sent an incoming pending request -> auto-accept mutually!
  const reverseReq = db.friendRequests.find(
    r => r.status === 'pending' && r.fromUserId === target.userId && r.toUserId === sender.userId
  );
  if (reverseReq) {
    reverseReq.status = 'accepted';
    reverseReq.respondedAt = new Date().toISOString();
    sender.friendsList.push(target.userId);
    if (!target.friendsList.includes(sender.userId)) target.friendsList.push(sender.userId);
    sender.friendsCount = sender.friendsList.length;
    target.friendsCount = target.friendsList.length;
    incrementUserTaskProgress(sender, 'profile_completed', 1);
    saveDatabase(db);
    return res.json({
      success: true,
      autoAccepted: true,
      message: `🤝 ${target.fullName} ने भी आपको रिक्वेस्ट भेजी थी — अब आप दोनों दोस्त हैं!`,
      user: sender,
    });
  }

  const existing = db.friendRequests.find(
    r => r.status === 'pending' && r.fromUserId === sender.userId && r.toUserId === target.userId
  );
  if (existing) {
    return res.json({ success: true, alreadyPending: true, message: `${target.fullName} को रिक्वेस्ट पहले ही भेजी जा चुकी है।` });
  }

  const newReq: FriendRequestRecord = {
    id: `freq-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    fromUserId: sender.userId,
    toUserId: target.userId,
    status: 'pending',
    createdAt: new Date().toISOString(),
  };
  db.friendRequests.unshift(newReq);
  db.notifications.unshift({
    id: `notif-freq-${Date.now()}`,
    userId: target.userId,
    title: `🤝 ${sender.fullName} ने Friend Request भेजी!`,
    message: `${sender.fullName} (${sender.username ? `@${sender.username}` : sender.userId}) आपसे दोस्त बनना चाहते हैं। Friends → Add Friend में Accept करें।`,
    type: 'system',
    date: new Date().toLocaleDateString('hi-IN'),
    read: false,
  });
  saveDatabase(db);
  res.json({
    success: true,
    request: newReq,
    message: `✅ ${target.fullName} को Friend Request भेज दी गई!`,
  });
});

app.post('/api/friends/respond', (req, res) => {
  const { userId, requestId, action } = req.body || {};
  const user = db.users.find(u => u.userId.toLowerCase() === String(userId || '').toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) {
    return;
  }
  if (!Array.isArray(db.friendRequests)) db.friendRequests = [];

  const reqRec = db.friendRequests.find(r => r.id === requestId && r.toUserId === user.userId);
  if (!reqRec) {
    return res.status(404).json({ success: false, message: 'Friend request not found' });
  }
  const fromUser = db.users.find(u => u.userId === reqRec.fromUserId);
  reqRec.status = action === 'accept' ? 'accepted' : 'rejected';
  reqRec.respondedAt = new Date().toISOString();

  if (action === 'accept' && fromUser) {
    if (!Array.isArray(user.friendsList)) user.friendsList = [];
    if (!Array.isArray(fromUser.friendsList)) fromUser.friendsList = [];
    if (!user.friendsList.includes(fromUser.userId)) user.friendsList.push(fromUser.userId);
    if (!fromUser.friendsList.includes(user.userId)) fromUser.friendsList.push(user.userId);
    user.friendsCount = user.friendsList.length;
    fromUser.friendsCount = fromUser.friendsList.length;
    incrementUserTaskProgress(user, 'profile_completed', 1);
    db.notifications.unshift({
      id: `notif-facc-${Date.now()}`,
      userId: fromUser.userId,
      title: `🎉 ${user.fullName} ने आपकी Friend Request Accept की!`,
      message: `अब आप दोनों Online Friends और Group Chat में साथ खेल सकते हैं।`,
      type: 'system',
      date: new Date().toLocaleDateString('hi-IN'),
      read: false,
    });
  }
  saveDatabase(db);
  res.json({
    success: true,
    action,
    message:
      action === 'accept'
        ? `🎉 ${fromUser?.fullName || 'Friend'} अब आपकी फ्रेंड लिस्ट में जुड़ गए!`
        : 'Friend request अस्वीकार कर दी गई।',
    user: sanitizeUserForRequest(user, req),
  });
});

app.post('/api/friends/groups/create', (req, res) => {
  const { userId, name, description, memberIds } = req.body || {};
  const creator = db.users.find(u => u.userId.toLowerCase() === String(userId || '').toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, creator)) {
    return;
  }
  if (!name || !String(name).trim()) {
    return res.status(400).json({ success: false, message: 'कृपया ग्रुप का नाम लिखें।' });
  }

  const validMemberIds = Array.from(
    new Set([
      creator.userId,
      ...(Array.isArray(memberIds) ? memberIds : []).filter(id =>
        db.users.some(u => u.userId === id)
      ),
    ])
  );

  const newGroup: ChatRoom = {
    id: `fgrp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    name: String(name).trim(),
    hindiName: String(name).trim(),
    description: String(description || `${creator.fullName}'s Friends Group`).trim(),
    category: 'group',
    createdById: creator.userId,
    membersCount: validMemberIds.length,
    memberIds: validMemberIds,
    isFriendGroup: true,
    lastMessage: `${creator.fullName} ने ग्रुप बनाया (${validMemberIds.length} मेंबर्स)`,
    lastMessageTime: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  };

  if (!Array.isArray(db.chatRooms)) db.chatRooms = [];
  db.chatRooms.unshift(newGroup);

  if (!Array.isArray(db.chatMessages)) db.chatMessages = [];
  db.chatMessages.push({
    id: `msg-grp-${Date.now()}`,
    roomId: newGroup.id,
    senderId: creator.userId,
    senderName: creator.fullName,
    senderRollNumber: creator.userId,
    senderAvatar: creator.avatar || '',
    text: `🎉 "${newGroup.name}" ग्रुप चैट में सभी दोस्तों का स्वागत है!`,
    createdAt: new Date().toISOString(),
    likes: 0,
  });

  validMemberIds
    .filter(id => id !== creator.userId)
    .forEach(fid => {
      db.notifications.unshift({
        id: `notif-grp-${Date.now()}-${fid}`,
        userId: fid,
        title: `👥 ${creator.fullName} ने आपको ग्रुप "${newGroup.name}" में जोड़ा!`,
        message: 'Friends → Group Chat में जाकर अपने दोस्तों के साथ लाइव चैट करें।',
        type: 'system',
        date: new Date().toLocaleDateString('hi-IN'),
        read: false,
      });
    });

  saveDatabase(db);
  res.json({
    success: true,
    room: newGroup,
    message: `✅ ग्रुप "${newGroup.name}" सफलतापूर्वक बन गया!`,
  });
});

app.post('/api/friends/groups/:roomId/invite', (req, res) => {
  const { roomId } = req.params;
  const { memberIds } = req.body || {};
  const caller = findAuthenticatedCaller(req, db);
  if (!caller) {
    return res.status(401).json({ success: false, code: 'SESSION_REQUIRED', message: 'ग्रुप में मेंबर जोड़ने के लिए कृपया लॉगिन करें।' });
  }
  if (!Array.isArray(db.chatRooms)) db.chatRooms = [];
  const room = db.chatRooms.find(r => r.id === roomId);
  if (!room) return res.status(404).json({ success: false, message: 'Group not found' });
  if (
    !caller.isAdmin &&
    caller.user &&
    room.createdById !== caller.user.userId &&
    (!Array.isArray(room.memberIds) || !room.memberIds.includes(caller.user.userId))
  ) {
    return res.status(403).json({ success: false, message: 'केवल ग्रुप के सदस्य ही नए दोस्तों को आमंत्रित कर सकते हैं।' });
  }

  const merged = Array.from(
    new Set([
      ...(room.memberIds || []),
      ...(Array.isArray(memberIds) ? memberIds : []).filter(id =>
        db.users.some(u => u.userId === id)
      ),
    ])
  );
  room.memberIds = merged;
  room.membersCount = merged.length;
  room.isFriendGroup = true;
  saveDatabase(db);
  res.json({
    success: true,
    room,
    message: `✅ ग्रुप में मेंबर्स अपडेट हो गए (${merged.length})!`,
  });
});

app.get('/api/community/player-profile/:userId', (req, res) => {
  const { userId } = req.params;
  const cleanHandle = normalizeUsername(userId);
  const viewerId = String(req.query.viewerId || '').trim();
  const u = db.users.find(
    user =>
      user.userId === userId ||
      user.id === userId ||
      (cleanHandle && normalizeUsername(user.username) === cleanHandle)
  );
  if (!u) {
    return res.status(404).json({ success: false, message: 'Player not found' });
  }

  const viewer = viewerId ? db.users.find(v => v.userId === viewerId || v.id === viewerId) : undefined;
  const isFriend = Boolean(viewer && Array.isArray(viewer.friendsList) && viewer.friendsList.includes(u.userId));

  const userMoments = (db.moments || [])
    .filter(m => {
      const mUid = (m.userId || '').toLowerCase();
      const mRoll = (m.userRollNumber || '').toLowerCase();
      const targetUid = u.userId.toLowerCase();
      const targetInternalId = (u.id || '').toLowerCase();
      return (
        (mUid && (mUid === targetUid || (targetInternalId && mUid === targetInternalId))) ||
        (mRoll && mRoll === targetUid)
      );
    })
    .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const giftEntries = Object.values(u.receivedGifts || {});
  const totalGiftsLit = giftEntries.reduce((sum, g) => sum + (Number(g.count) || 0), 0);

  const profile = {
    userId: u.userId,
    gamingId: u.gamingId || `GAME-${u.userId}`,
    username: u.username || '',
    fullName: u.fullName,
    chosenServiceName: u.chosenServiceName || u.chosenServiceCode,
    chosenServiceCode: u.chosenServiceCode,
    joiningDate: u.joiningDate,
    status: u.status,
    coins: u.coins || 0,
    charms: u.charms || 0,
    gameLevel: u.gameLevel || 1,
    gameXp: u.gameXp || 0,
    vipTier: u.vipTier || 'none',
    vipTitle: u.vipTitle || '',
    frameType: u.frameType || 'standard',
    unlockedFrames: u.unlockedFrames || ['standard'],
    roomAddress: ensureUserRoomAddress(db, u),
    isVipRoom: Boolean(u.isVipRoom || isVipFancyRoomNumber(u.roomAddress)),
    vipRoomLabel: u.vipRoomLabel || '',
    houseName: u.houseName || `${u.fullName} Gaming House`,
    clanName: u.clanName || 'Royal Warriors ESP',
    clanRole: u.clanRole || 'Member',
    sponsorId: u.sponsorId,
    sponsorName: u.sponsorName,
    loginStreak: u.loginStreak || 0,
    avatar: u.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${u.userId}`,
    coverPhoto: u.coverPhoto || '',
    bio: u.bio || '',
    gender: u.gender || 'male',
    location: u.location || 'India',
    accountType: u.accountType || 'business',
    friendsCount: (u.friendsList || []).length,
    friendsList: u.friendsList || [],
    isFriend,
    moments: userMoments,
    momentsCount: userMoments.length,
    giftWall: giftEntries,
    totalGiftsLit,
    verifiedAt: u.verifiedAt,
    role: u.role,
    isOnline: Boolean(u.isOnline),
    liveMood: u.liveMood || undefined,
    activeRelationships: (u.activeRelationships || []).filter(b => b.status === 'accepted'),
    ownedRelationshipTokens: u.ownedRelationshipTokens || [],
    familyId: u.familyId || '',
    familyRole: u.familyRole || 'Member',
    familyCoinsContributed: u.familyCoinsContributed || 0,
    familySummary: u.familyId
      ? (() => {
          const f = (db.families || []).find(fm => fm.id === u.familyId);
          return f
            ? { id: f.id, name: f.name, emblem: f.emblem, familyCode: f.familyCode, level: f.level, familyCoins: f.familyCoins }
            : null;
        })()
      : null,
    unlockedRoomTiers: u.unlockedRoomTiers || ['normal'],
    giftHistoryCount: (db.giftHistory || []).filter(
      g => g.senderId === u.userId || g.recipientId === u.userId
    ).length,
  };

  res.json({ success: true, profile });
});

// ======================== ADMIN VIP NUMERIC ROOM ID SETUP SYSTEM ========================

app.post('/api/admin/vip-rooms/check', (req, res) => {
  const { roomNumber, excludeUserId } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized admin request' });
  }
  const rooms = getOrCreateRooms(db);
  const raw = String(roomNumber || '').trim();
  if (!raw) {
    return res.json({
      success: true,
      valid: false,
      available: false,
      normalized: '',
      isFancyVip: false,
      message: 'कृपया 3 से 10 अंकों का Room नंबर दर्ज करें (जैसे 1111, 2222, 1234)',
    });
  }
  if (!/^\d{3,10}$/.test(raw)) {
    return res.json({
      success: true,
      valid: false,
      available: false,
      normalized: raw.replace(/\D/g, ''),
      isFancyVip: false,
      message: 'केवल संख्यात्मक अंक (0-9, न्यूनतम 3 व अधिकतम 10 अंक) दर्ज करें — कोई अक्षर या Symbol नहीं!',
    });
  }
  const conflict = findRoomConflictOwner(raw, db.users, rooms, excludeUserId);
  const isFancy = isVipFancyRoomNumber(raw);
  return res.json({
    success: true,
    valid: true,
    available: !conflict.conflict,
    normalized: raw,
    isFancyVip: isFancy,
    conflictOwner: conflict.conflict ? `${conflict.ownerName || 'User'} (${conflict.ownerId || ''})` : null,
    message: conflict.conflict
      ? `❌ Room ID ${raw} पहले से ${conflict.ownerName || conflict.ownerId} को अलॉट है!`
      : `✓ Room ID ${raw} खाली है${isFancy ? ' (👑 VIP Fancy Number)' : ''}!`,
  });
});

app.post('/api/admin/vip-rooms/assign', (req, res) => {
  const { targetUserId, roomNumber, isVipRoom = true, vipRoomLabel = '' } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized admin request' });
  }
  const user = db.users.find(
    u =>
      u.userId.toLowerCase() === String(targetUserId || '').toLowerCase() ||
      u.id === targetUserId
  );
  if (!user) {
    return res.status(404).json({ success: false, message: 'चयनित यूजर नहीं मिला।' });
  }
  const cleanNumber = String(roomNumber || '').trim();
  if (!/^\d{3,10}$/.test(cleanNumber)) {
    return res.status(400).json({
      success: false,
      message: 'अमान्य Room नंबर! केवल 3 से 10 अंकों की संख्या दर्ज करें (जैसे 1111, 2222, 1234)।',
    });
  }

  // Personal Room ID is permanently immutable once assigned — reject altering the numeric Room ID
  const existingRoomId = String(user.roomAddress || user.personalRoomId || '').trim();
  if (isNumericRoomId(existingRoomId) && cleanNumber !== existingRoomId) {
    return res.status(403).json({
      success: false,
      code: 'IMMUTABLE_IDENTITY_LOCKED',
      message: `⚠️ ${user.fullName} की Personal Room ID (#${existingRoomId}) स्थायी रूप से लॉक है और इसे बदला या डुप्लिकेट नहीं किया जा सकता। आप केवल इसी रूम पर VIP Badge लेबल अपडेट कर सकते हैं।`,
    });
  }

  const rooms = getOrCreateRooms(db);
  const conflict = findRoomConflictOwner(cleanNumber, db.users, rooms, user.userId);
  if (conflict.conflict) {
    return res.status(409).json({
      success: false,
      message: `Room ID ${cleanNumber} पहले से ${conflict.ownerName || conflict.ownerId} के पास है। कोई अन्य नंबर चुनें!`,
    });
  }

  const prevRoomId = existingRoomId;
  const vipFlag = Boolean(isVipRoom || isVipFancyRoomNumber(cleanNumber));
  const cleanLabel = String(vipRoomLabel || (vipFlag ? 'VIP Room' : '')).trim();

  user.roomAddress = cleanNumber;
  user.personalRoomId = cleanNumber;
  user.isVipRoom = vipFlag;
  user.vipRoomLabel = cleanLabel;
  user.vipRoomAssignedAt = new Date().toISOString();
  user.vipRoomAssignedBy = 'Admin';

  const personalRoom = ensurePersonalRoomForUser(db, user);
  personalRoom.roomAddress = cleanNumber;
  personalRoom.roomNumber = cleanNumber;
  personalRoom.isVipRoom = vipFlag;
  personalRoom.vipRoomLabel = cleanLabel;

  if (!Array.isArray(user.editHistory)) user.editHistory = [];
  user.editHistory.unshift({
    date: new Date().toISOString(),
    field: 'VIP Room Badge',
    oldValue: prevRoomId || '-',
    newValue: `${cleanNumber}${cleanLabel ? ` (${cleanLabel})` : ''}`,
  });

  saveDatabase(db);
  return res.json({
    success: true,
    message: `✅ ${user.fullName} के लॉक Room ID "#${cleanNumber}" पर VIP Badge अपडेट हो गया!`,
    user: sanitizeUserForRequest(user, req),
    room: buildRoomSummary(personalRoom, user.userId),
  });
});

app.post('/api/admin/vip-rooms/reset', (req, res) => {
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized admin request' });
  }
  return res.status(403).json({
    success: false,
    code: 'IMMUTABLE_IDENTITY_LOCKED',
    message: 'Personal Room ID स्थायी रूप से लॉक है! किसी भी यूजर की Room ID बदली या रीसेट नहीं की जा सकती।',
  });
});

// ======================== ROCK-SOLID COMPLAINTS & SUPPORT SYSTEM ========================

app.post('/api/complaints', (req, res) => {
  const { userId, category, subject, description, proofScreenshot } = req.body;
  if (!userId || !subject || !description) {
    return res.status(400).json({ success: false, message: 'UserId, subject, and description are required' });
  }

  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const complaintId = `CMP-${Date.now().toString().slice(-6)}`;

  const categoryLabels: Record<string, string> = {
    payment_upi: 'UPI / पेमेंट निकासी संबंधी',
    game_coins: 'गेम्स व कॉइन्स विवाद',
    account: 'अकाउंट व रोल नंबर समस्या',
    sponsor_team: 'स्पॉन्सर व टीम अर्निंग',
    technical: 'तकनीकी बग या एरर',
    other: 'अन्य सहायता',
  };

  const newComplaint: UserComplaint = {
    id: complaintId,
    userId: user.userId,
    userName: user.fullName,
    userPhone: user.phone,
    userRoll: user.userId,
    category: category || 'other',
    categoryLabel: categoryLabels[category] || 'अन्य सहायता',
    subject: String(subject).slice(0, 150),
    description: String(description).slice(0, 2000),
    proofScreenshot: proofScreenshot || undefined,
    status: 'open',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  if (!Array.isArray(db.complaints)) db.complaints = [];
  db.complaints.unshift(newComplaint);

  if (!Array.isArray(db.notifications)) db.notifications = [];
  db.notifications.push({
    id: `notif-${Date.now()}`,
    userId: newComplaint.userId,
    title: `शिकायत #${complaintId} दर्ज हुई`,
    message: `आपकी शिकायत '${newComplaint.subject}' दर्ज कर ली गई है। 24 घंटे में एडमिन समाधान प्रदान करेगा।`,
    type: 'system',
    date: new Date().toLocaleDateString('hi-IN'),
    read: false,
  });

  saveDatabase(db);
  res.json({ success: true, message: 'शिकायत सफलतापूर्वक दर्ज कर ली गई है!', complaint: newComplaint });
});

app.get('/api/complaints/user/:userId', (req, res) => {
  const { userId } = req.params;
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const list = (db.complaints || []).filter(c =>
    c.userId.toLowerCase() === user.userId.toLowerCase() ||
    (c.userRoll && c.userRoll.toLowerCase() === user.userId.toLowerCase())
  );
  res.json({ success: true, complaints: list });
});

app.get('/api/admin/complaints', (req, res) => {
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }
  const statusFilter = req.query.status as string;
  let list = db.complaints || [];
  if (statusFilter && statusFilter !== 'all') {
    list = list.filter(c => c.status === statusFilter);
  }
  res.json({ success: true, complaints: list });
});

app.post('/api/admin/complaints/:id/respond', (req, res) => {
  const { id } = req.params;
  const { response, status, refundCoins } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  const complaint = (db.complaints || []).find(c => c.id === id);
  if (!complaint) {
    return res.status(404).json({ success: false, message: 'Complaint not found' });
  }

  complaint.adminResponse = response || 'आपकी शिकायत का समाधान कर दिया गया है।';
  complaint.status = status || 'resolved';
  complaint.resolvedAt = new Date().toISOString();
  complaint.updatedAt = new Date().toISOString();
  complaint.adminResolvedBy = 'Santosh Kumar (Admin)';

  const refundAmt = Number(refundCoins);
  if (!isNaN(refundAmt) && refundAmt > 0) {
    const user = db.users.find(u => u.userId.toLowerCase() === complaint.userId.toLowerCase());
    if (user) {
      const balanceBefore = user.coins || 0;
      user.coins = balanceBefore + refundAmt;
      logCoinTransaction(db, user, {
        type: 'credit',
        category: 'admin_adjustment',
        categoryLabel: 'शिकायत समाधान रिफंड',
        amount: refundAmt,
        balanceBefore,
        balanceAfter: user.coins,
        description: `शिकायत #${complaint.id} समाधान: +${refundAmt} कॉइन्स रिफंड क्रेडिट`,
      });
    }
  }

  if (!Array.isArray(db.notifications)) db.notifications = [];
  db.notifications.push({
    id: `notif-${Date.now()}`,
    userId: complaint.userId,
    title: `शिकायत #${complaint.id} पर एडमिन समाधान`,
    message: complaint.adminResponse || 'आपकी शिकायत का समाधान कर दिया गया है।',
    type: 'system',
    date: new Date().toLocaleDateString('hi-IN'),
    read: false,
  });

  saveDatabase(db);
  res.json({ success: true, message: 'शिकायत का समाधान सफलतापूर्वक अपडेट किया गया!', complaint });
});

// ======================== GAME PLAY HISTORY & COIN LEDGER ========================

// Record Game Play Stats (Never mints free coins; logs completed gameplay & tracks real game_played task)
app.post('/api/game/record-play', (req, res) => {
  const { userId, gameId, gameName, betCoins, durationSeconds, details } = req.body;
  if (!userId || !gameName) {
    return res.status(400).json({ success: false, message: 'UserId and gameName are required' });
  }

  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) {
    return;
  }

  const today = getTodayDateString();
  if (!Array.isArray(user.daysPlayed)) user.daysPlayed = [];
  if (!user.daysPlayed.includes(today)) {
    user.daysPlayed.push(today);
  }
  user.totalDaysPlayed = user.daysPlayed.length;
  user.totalGamesPlayed = (user.totalGamesPlayed || 0) + 1;
  incrementUserTaskProgress(user, 'game_played', 1);

  if (!Array.isArray(db.gamePlayHistory)) db.gamePlayHistory = [];
  const playRecord: GamePlayRecord = {
    id: `GP-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    userId: user.userId,
    userName: user.fullName,
    gameId: gameId || 'game',
    gameName,
    betCoins: Math.max(0, Number(betCoins) || 0),
    wonCoins: 0,
    netChange: 0,
    result: 'draw',
    durationSeconds: Number(durationSeconds) || 45,
    playedAt: new Date().toISOString(),
    details: details || undefined,
  };
  db.gamePlayHistory.unshift(playRecord);
  if (db.gamePlayHistory.length > 5000) db.gamePlayHistory = db.gamePlayHistory.slice(0, 5000);

  saveDatabase(db);
  res.json({ success: true, user: sanitizeUserForRequest(user, req), record: playRecord });
});

app.get('/api/game/history/:userId', (req, res) => {
  const { userId } = req.params;
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id.toLowerCase() === userId.toLowerCase());
  if (!requireUserSession(req, res, user)) return;
  const list = (db.gamePlayHistory || [])
    .filter(g => g.userId.toLowerCase() === user.userId.toLowerCase())
    .slice(0, 150);
  const gamingSummary = buildUserGamingSummary(user, list);
  res.json({ success: true, history: list, gamingSummary });
});

app.get('/api/game/coin-history/:userId', (req, res) => {
  const { userId } = req.params;
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id.toLowerCase() === userId.toLowerCase());
  if (!requireUserSession(req, res, user)) return;
  const list = (db.coinTransactions || [])
    .filter(c => c.userId.toLowerCase() === user.userId.toLowerCase())
    .slice(0, 150);
  res.json({ success: true, transactions: list });
});

app.get('/api/user/:userId/complete-profile-bundle', (req, res) => {
  const { userId } = req.params;
  const caller = findAuthenticatedCaller(req, db);
  if (!caller) {
    return res.status(401).json({
      success: false,
      code: 'SESSION_REQUIRED',
      message: 'सुरक्षित प्रोफाइल डेटा हेतु सक्रिय लॉगिन सेशन आवश्यक है।',
    });
  }
  const user = db.users.find(
    u =>
      u.userId.toLowerCase() === userId.toLowerCase() ||
      u.id.toLowerCase() === userId.toLowerCase() ||
      (normalizeUsername(userId) && normalizeUsername(u.username) === normalizeUsername(userId))
  );
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }
  const bundle = buildUserCompleteBundle(db, user);
  const isOwnerOrSelf =
    caller.isAdmin ||
    (caller.user && caller.user.userId.toLowerCase() === user.userId.toLowerCase());
  if (isOwnerOrSelf) {
    return res.json({
      success: true,
      ...bundle,
      user: sanitizeUserForClient(bundle.user, caller.sessionToken),
    });
  }
  return res.json({
    success: true,
    user: buildPublicPlayerSnapshot(bundle.user),
    coinTransactions: [],
    giftHistory: bundle.giftHistory,
    gamePlayHistory: bundle.gamePlayHistory,
    joinedRooms: [],
    gamingSummary: bundle.gamingSummary,
  });
});

// ======================== PROFILE HISTORY & AUDIT TRAIL ========================

app.get('/api/user/:userId/profile-history', (req, res) => {
  const { userId } = req.params;
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id.toLowerCase() === userId.toLowerCase());
  if (!requireUserSession(req, res, user)) return;
  const history = (db.profileHistory || [])
    .filter(p => p.userId.toLowerCase() === user.userId.toLowerCase())
    .slice(0, 100);
  res.json({ success: true, history });
});

// ======================== ONLINE PRESENCE & SESSION HEARTBEAT ========================

app.post('/api/user/heartbeat', (req, res) => {
  const { userId, sessionId, deviceType, deviceName, browser, os } = req.body;
  if (!userId) {
    return res.status(400).json({ success: false, message: 'UserId is required' });
  }

  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }

  const now = new Date();
  const nowIso = now.toISOString();

  if (!Array.isArray(db.activitySessions)) db.activitySessions = [];

  let session = db.activitySessions.find(s =>
    s.userId.toLowerCase() === user.userId.toLowerCase() &&
    s.status === 'online' &&
    (sessionId ? s.id === sessionId : true)
  );

  if (session) {
    const lastHbTime = new Date(session.lastHeartbeat).getTime();
    if (now.getTime() - lastHbTime > 5 * 60 * 1000) {
      session.status = 'offline';
      session.sessionEnd = new Date(lastHbTime).toISOString();
      session.durationMinutes = Math.max(1, Math.round((lastHbTime - new Date(session.sessionStart).getTime()) / 60000));
      session = undefined;
    } else {
      session.lastHeartbeat = nowIso;
      session.durationMinutes = Math.max(1, Math.round((now.getTime() - new Date(session.sessionStart).getTime()) / 60000));
    }
  }

  if (!session) {
    const newSessionId = sessionId || `SES-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
    session = {
      id: newSessionId,
      userId: user.userId,
      userName: user.fullName,
      sessionStart: nowIso,
      lastHeartbeat: nowIso,
      durationMinutes: 1,
      deviceType: deviceType || 'mobile',
      deviceName: deviceName || 'Mobile Device',
      browser: browser || 'Browser',
      os: os || 'Device OS',
      status: 'online',
    };
    db.activitySessions.unshift(session);
    user.lastSessionStart = nowIso;
  }

  user.isOnline = true;
  user.lastActiveTime = nowIso;
  user.totalOnlineMinutes = (user.totalOnlineMinutes || 0) + 1;

  if (db.activitySessions.length > 5000) {
    db.activitySessions = db.activitySessions.slice(0, 5000);
  }

  saveDatabase(db);
  res.json({
    success: true,
    sessionId: session.id,
    durationMinutes: session.durationMinutes,
    totalOnlineMinutes: user.totalOnlineMinutes,
    totalDaysPlayed: user.totalDaysPlayed || (user.daysPlayed?.length || 0),
  });
});

app.post('/api/user/session-end', (req, res) => {
  const { userId, sessionId } = req.body;
  if (!userId) return res.json({ success: true });

  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  const nowIso = new Date().toISOString();

  if (Array.isArray(db.activitySessions)) {
    const session = db.activitySessions.find(s =>
      s.userId.toLowerCase() === String(userId).toLowerCase() &&
      s.status === 'online' &&
      (sessionId ? s.id === sessionId : true)
    );
    if (session) {
      session.status = 'offline';
      session.sessionEnd = nowIso;
      session.durationMinutes = Math.max(1, Math.round((new Date(nowIso).getTime() - new Date(session.sessionStart).getTime()) / 60000));
    }
  }

  if (user) {
    user.isOnline = false;
    user.lastActiveTime = nowIso;
  }

  saveDatabase(db);
  res.json({ success: true, message: 'Session closed' });
});

app.get('/api/user/:userId/session-history', (req, res) => {
  const { userId } = req.params;
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id.toLowerCase() === userId.toLowerCase());
  if (!requireUserSession(req, res, user)) return;
  const sessions = (db.activitySessions || [])
    .filter(s => s.userId.toLowerCase() === user.userId.toLowerCase())
    .slice(0, 100);
  res.json({ success: true, sessions });
});

app.get('/api/admin/users/activity-overview', (req, res) => {
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  const onlineUsers = (db.users || []).filter(u => u.isOnline);
  const recentSessions = (db.activitySessions || []).slice(0, 150);

  res.json({
    success: true,
    totalUsers: db.users.length,
    onlineCount: onlineUsers.length,
    onlineUsers: onlineUsers.map(u => ({
      userId: u.userId,
      fullName: u.fullName,
      totalDaysPlayed: u.totalDaysPlayed || (u.daysPlayed?.length || 0),
      totalGamesPlayed: u.totalGamesPlayed || 0,
      totalOnlineMinutes: u.totalOnlineMinutes || 0,
      coins: u.coins || 0,
      lastActiveTime: u.lastActiveTime,
    })),
    recentSessions,
  });
});

// Restricted Server-Side UI State Persistence (Only Voice Effect & Already-Unlocked Room Theme)
app.post('/api/user/:userId/server-state', (req, res) => {
  const { userId } = req.params;
  const { roomTheme, voiceEffect } = req.body;

  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) {
    return;
  }

  if (roomTheme) {
    const owned = Array.isArray(user.unlockedRooms) ? user.unlockedRooms : ['default_dark'];
    if (roomTheme === 'default_dark' || owned.includes(roomTheme)) {
      user.roomTheme = roomTheme;
    }
  }
  if (voiceEffect) user.voiceEffect = voiceEffect;

  saveDatabase(db);
  res.json({ success: true, user: sanitizeUserForRequest(user, req) });
});

// ======================== HOME PAGE 7-PHOTO POPUP SLIDER SYSTEM ========================

app.get('/api/home-slider-photos', (_req, res) => {
  const photos = (db.homeSliderPhotos || []).filter(p => p.active);
  res.json({ success: true, photos });
});

app.post('/api/admin/home-slider-photos', (req, res) => {
  const { photos } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  if (!Array.isArray(photos)) {
    return res.status(400).json({ success: false, message: 'Photos array is required' });
  }

  const sanitizedPhotos: HomeSliderPhoto[] = photos.slice(0, 7).map((p, idx) => ({
    id: p.id || `SLIDE-${Date.now()}-${idx}`,
    imageUrl: p.imageUrl,
    title: p.title || '',
    subtitle: p.subtitle || '',
    linkUrl: p.linkUrl || '',
    active: p.active !== false,
    order: idx + 1,
    createdAt: p.createdAt || new Date().toISOString(),
  }));

  db.homeSliderPhotos = sanitizedPhotos;
  if (!db.settings) db.settings = DEFAULT_SETTINGS;
  db.settings.homeSliderPhotos = sanitizedPhotos;
  saveDatabase(db);

  res.json({ success: true, message: '7-फोटो स्लाइडर सफलतापूर्वक अपडेट हो गया!', photos: sanitizedPhotos });
});

// ======================== CONTACT US & TELEGRAM INQUIRIES SYSTEM ========================

app.post('/api/contact/messages', (req, res) => {
  const { name, email, phone, telegramUsername, subject, message } = req.body;
  if (!name || !email || !message) {
    return res.status(400).json({ success: false, message: 'नाम, ईमेल और संदेश आवश्यक हैं' });
  }

  if (!Array.isArray(db.contactMessages)) db.contactMessages = [];

  const newMsg: ContactMessage = {
    id: `CNT-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    name: String(name).slice(0, 100).trim(),
    email: String(email).slice(0, 100).trim().toLowerCase(),
    phone: phone ? String(phone).slice(0, 20).trim() : undefined,
    telegramUsername: telegramUsername ? String(telegramUsername).slice(0, 50).trim() : undefined,
    subject: subject ? String(subject).slice(0, 150).trim() : 'सामान्य संपर्क / सहायता',
    message: String(message).slice(0, 2000).trim(),
    createdAt: new Date().toISOString(),
    status: 'unread',
  };

  db.contactMessages.unshift(newMsg);
  saveDatabase(db);

  res.json({ success: true, message: 'आपका संदेश सफलतापूर्वक प्राप्त हुआ! हम 24 घंटे में संपर्क करेंगे।', contactMessage: newMsg });
});

app.get('/api/admin/contact-messages', (req, res) => {
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }
  res.json({ success: true, messages: db.contactMessages || [] });
});

app.post('/api/admin/contact-messages/:id/reply', (req, res) => {
  const { id } = req.params;
  const { adminReply, status } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  const msg = (db.contactMessages || []).find(m => m.id === id);
  if (!msg) {
    return res.status(404).json({ success: false, message: 'Message not found' });
  }

  if (adminReply) msg.adminReply = adminReply;
  msg.status = (status as any) || 'replied';
  saveDatabase(db);

  res.json({ success: true, message: 'संदेश का समाधान अपडेट हो गया', contactMessage: msg });
});

// ======================== ADMIN PROFILE EDIT & USER AVATAR UPLOAD ========================

app.put('/api/admin/user/:userId/edit-details', (req, res) => {
  const { userId } = req.params;
  const {
    adminPassword,
    fullName,
    username,
    password,
    avatar,
    phone,
    email,
    coins,
    charms,
    gameLevel,
    gameXp,
    vipTier,
    frameType,
    status,
    houseName,
    clanName,
    bio,
    accountType,
    fullAddress,
    paymentAddress,
    payoutUpiId,
    balance,
    chosenServiceCode,
    chosenServiceName,
    joiningFee,
  } = req.body;
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id === userId);
  if (!user) {
    return res.status(404).json({ success: false, message: 'User not found' });
  }

  // Strictly block changing immutable User ID, Room ID, or Sponsor ID even by Admin
  const rawBody = req.body || {};
  const attemptingImmutableMutation =
    (rawBody.userId !== undefined && String(rawBody.userId).trim() !== user.userId) ||
    (rawBody.gamingId !== undefined && String(rawBody.gamingId).trim() !== (user.gamingId || '')) ||
    (rawBody.personalRoomId !== undefined && String(rawBody.personalRoomId).trim() !== (user.personalRoomId || user.roomAddress || '')) ||
    (rawBody.roomAddress !== undefined && String(rawBody.roomAddress).trim() !== (user.roomAddress || '')) ||
    (rawBody.sponsorId !== undefined && String(rawBody.sponsorId).trim() !== user.sponsorId) ||
    (rawBody.sponsorName !== undefined && String(rawBody.sponsorName).trim() !== user.sponsorName);

  if (attemptingImmutableMutation) {
    return res.status(403).json({
      success: false,
      code: 'IMMUTABLE_IDENTITY_LOCKED',
      message: 'Personal User ID, Personal Room ID और Sponsor ID लॉक हैं — इन्हें Admin द्वारा भी बदला या डुप्लिकेट नहीं किया जा सकता।',
    });
  }

  if (username !== undefined) {
    const normalizedUname = normalizeUsername(username);
    if (normalizedUname) {
      if (!isValidUsernameFormat(normalizedUname)) {
        return res.status(400).json({ success: false, message: 'Username में केवल a-z व 0-9 (3-24 अक्षर) लिखें।' });
      }
      if (isUsernameTaken(db.users, normalizedUname, user.userId)) {
        return res.status(409).json({ success: false, message: `@${normalizedUname} किसी दूसरे प्लेयर के पास है।` });
      }
      user.username = normalizedUname;
    }
  }

  const now = new Date().toISOString();
  if (!Array.isArray(db.profileHistory)) db.profileHistory = [];

  if (fullName && fullName.trim() && fullName !== user.fullName) {
    db.profileHistory.unshift({
      id: `PH-${Date.now()}`,
      userId: user.userId,
      userName: user.fullName,
      changedBy: 'admin',
      changedByName: 'Admin',
      changeType: 'profile_update',
      field: 'fullName',
      oldValue: user.fullName,
      newValue: fullName.trim(),
      timestamp: now,
    });
    user.fullName = fullName.trim();
  }

  if (avatar !== undefined && avatar !== user.avatar) {
    db.profileHistory.unshift({
      id: `PH-${Date.now()}`,
      userId: user.userId,
      userName: user.fullName,
      changedBy: 'admin',
      changedByName: 'Admin',
      changeType: 'avatar_change',
      field: 'avatar',
      oldValue: user.avatar ? 'Previous Avatar' : 'None',
      newValue: 'Admin Updated Avatar',
      timestamp: now,
    });
    user.avatar = avatar;
  }

  if (phone !== undefined && String(phone).trim()) {
    const cleanPhone = normalizePhoneDigits(String(phone)) || String(phone).trim();
    const conflict = db.users.find(
      u => u.userId !== user.userId && normalizePhoneDigits(u.phone || '') === cleanPhone && cleanPhone.length >= 10
    );
    if (conflict) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_PHONE',
        message: 'यह मोबाइल नंबर पहले से किसी दूसरे यूजर के खाते में पंजीकृत है।',
      });
    }
    user.phone = cleanPhone;
  }
  if (email !== undefined && String(email).trim()) {
    const cleanEmail = String(email).trim().toLowerCase();
    const conflict = db.users.find(
      u => u.userId !== user.userId && (u.email || '').trim().toLowerCase() === cleanEmail
    );
    if (conflict) {
      return res.status(409).json({
        success: false,
        code: 'DUPLICATE_EMAIL',
        message: 'यह ईमेल पता पहले से किसी दूसरे यूजर के खाते में जुड़ा है।',
      });
    }
    user.email = cleanEmail;
  }
  if (fullAddress !== undefined) user.fullAddress = String(fullAddress).trim();
  if (paymentAddress !== undefined) {
    user.paymentAddress = String(paymentAddress).trim();
    user.payoutUpiId = String(payoutUpiId !== undefined ? payoutUpiId : paymentAddress).trim();
  } else if (payoutUpiId !== undefined) {
    user.payoutUpiId = String(payoutUpiId).trim();
  }
  const rawNewAdminSetPass = password && String(password).trim().length >= 3 ? String(password).trim() : '';
  if (rawNewAdminSetPass) {
    user.password = hashPassword(rawNewAdminSetPass);
  }
  if (balance !== undefined && !isNaN(Number(balance))) user.balance = Math.max(0, Number(balance));
  let createdCoinTx: CoinTransactionRecord | null = null;
  if (coins !== undefined && !isNaN(Number(coins))) {
    const prevCoins = Number(user.coins || 0);
    const nextCoins = Math.max(0, Math.round(Number(coins)));
    user.coins = nextCoins;
    const coinDiff = nextCoins - prevCoins;
    if (coinDiff !== 0) {
      createdCoinTx = logCoinTransaction(db, user, {
        type: coinDiff > 0 ? 'credit' : 'debit',
        category: 'admin_adjustment',
        categoryLabel: coinDiff > 0 ? 'Admin Balance Credit' : 'Admin Balance Debit',
        amount: Math.abs(coinDiff),
        balanceBefore: prevCoins,
        balanceAfter: nextCoins,
        description: `Admin Panel प्रोफ़ाइल संपादन से बैलेंस अपडेट (${coinDiff > 0 ? '+' : '-'}${Math.abs(coinDiff)} कॉइन्स)`,
      });
    }
  }
  if (req.body.isFrozen !== undefined) {
    const nextFrozen = Boolean(req.body.isFrozen);
    user.isFrozen = nextFrozen;
    if (nextFrozen) {
      user.frozenReason = String(req.body.frozenReason || 'Admin Security / Policy Review Hold').trim();
      user.frozenAt = now;
    } else {
      user.frozenReason = '';
      user.frozenAt = '';
    }
  } else if (req.body.frozenReason !== undefined && user.isFrozen) {
    user.frozenReason = String(req.body.frozenReason || '').trim();
  }
  if (charms !== undefined && !isNaN(Number(charms))) user.charms = Math.max(0, Number(charms));
  if (gameLevel !== undefined && !isNaN(Number(gameLevel))) {
    user.gameLevel = Math.max(1, Number(gameLevel));
    if (gameXp === undefined) {
      user.gameXp = Math.max(user.gameXp || 0, (user.gameLevel - 1) * 150);
    }
  }
  if (gameXp !== undefined && !isNaN(Number(gameXp))) user.gameXp = Math.max(0, Number(gameXp));
  if (vipTier && ['none', 'silver', 'gold', 'diamond'].includes(vipTier)) {
    user.vipTier = vipTier;
    user.vipTitle = vipTier === 'diamond' ? 'Diamond VIP' : vipTier === 'gold' ? 'Gold VIP' : vipTier === 'silver' ? 'Silver VIP' : '';
  }
  if (frameType) {
    user.frameType = frameType;
    if (!Array.isArray(user.unlockedFrames)) user.unlockedFrames = ['standard'];
    if (!user.unlockedFrames.includes(frameType)) user.unlockedFrames.push(frameType);
  }
  if (status && ['active', 'pending', 'rejected'].includes(status)) user.status = status;
  if (accountType && ['business', 'gamer'].includes(accountType)) {
    user.accountType = accountType;
  }
  if (chosenServiceCode !== undefined && String(chosenServiceCode).trim()) {
    user.chosenServiceCode = String(chosenServiceCode).trim();
    const matchedSrv = db.services.find(s => s.code === user.chosenServiceCode);
    if (chosenServiceName !== undefined && String(chosenServiceName).trim()) {
      user.chosenServiceName = String(chosenServiceName).trim();
    } else if (matchedSrv) {
      user.chosenServiceName = matchedSrv.name;
    } else if (user.chosenServiceCode === 'GAME') {
      user.chosenServiceName = 'ESP GAMING & VOICE CLUB';
    }
  } else if (chosenServiceName !== undefined && String(chosenServiceName).trim()) {
    user.chosenServiceName = String(chosenServiceName).trim();
  }
  if (joiningFee !== undefined && !isNaN(Number(joiningFee))) {
    user.joiningFee = Math.max(0, Number(joiningFee));
  }
  if (houseName) user.houseName = houseName.trim();
  if (clanName) user.clanName = clanName.trim();
  if (bio !== undefined) user.bio = String(bio).trim();
  (user as any).updatedAt = now;

  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId, rawNewAdminSetPass || undefined);
  res.json({
    success: true,
    message: 'यूजर प्रोफाइल व कंट्रोल विवरण सफलतापूर्वक अपडेट हो गए!',
    user: sanitizeUserForClient(user),
    coinTransaction: createdCoinTx,
  });
});

app.post('/api/user/:userId/avatar', (req, res) => {
  const { userId } = req.params;
  const { avatar } = req.body;
  if (!avatar) {
    return res.status(400).json({ success: false, message: 'Avatar image data is required' });
  }

  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) {
    return;
  }

  const oldValue = user.avatar ? 'Old Photo' : 'Default';
  user.avatar = avatar;
  incrementUserTaskProgress(user, 'profile_completed', 1);

  if (!Array.isArray(db.profileHistory)) db.profileHistory = [];
  db.profileHistory.unshift({
    id: `PH-${Date.now()}`,
    userId: user.userId,
    userName: user.fullName,
    changedBy: 'user',
    changedByName: user.fullName,
    changeType: 'avatar_change',
    field: 'avatar',
    oldValue,
    newValue: 'Custom Uploaded Photo',
    timestamp: new Date().toISOString(),
  });

  saveDatabase(db);
  scheduleUserFirestoreSync(db, user.userId);
  res.json({ success: true, message: 'प्रोफाइल फोटो सफलतापूर्वक अपडेट हो गई!', avatar: user.avatar, user: sanitizeUserForRequest(user, req) });
});

// ======================== AUTHENTIC REAL PLAYER ONLINE COUNTER ========================
app.get('/api/community/real-online-count', (_req, res) => {
  const now = Date.now();
  const activeSessions = (db.activitySessions || []).filter(s => {
    if (s.status !== 'online') return false;
    const hbTime = new Date(s.lastHeartbeat).getTime();
    return (now - hbTime) < 3 * 60 * 1000;
  });

  const activeUserIds = new Set<string>();
  activeSessions.forEach(s => activeUserIds.add(s.userId.toLowerCase()));

  (db.users || []).forEach(u => {
    if (u.isOnline && u.lastActiveTime) {
      const diff = now - new Date(u.lastActiveTime).getTime();
      if (diff < 3 * 60 * 1000) {
        activeUserIds.add(u.userId.toLowerCase());
      }
    }
  });

  const onlineList = (db.users || []).filter(u => activeUserIds.has(u.userId.toLowerCase()));
  const realCount = onlineList.length;

  res.json({
    success: true,
    realCount,
    onlinePlayers: onlineList.slice(0, 30).map(u => ({
      userId: u.userId,
      fullName: u.fullName,
      avatar: u.avatar || '',
      gameLevel: u.gameLevel || 1,
      clanName: u.clanName || 'Royal Warriors ESP',
      lastActive: u.lastActiveTime,
    })),
  });
});

// ======================== REAL GIFT CARDS (ADMIN FULFILLMENT QUEUE - ZERO FAKE CODES) ========================
app.get('/api/gift-cards', (_req, res) => {
  res.json({
    success: true,
    catalog: GIFT_CARD_CATALOG,
    vouchers: GIFT_CARD_CATALOG.map(c => ({ ...c, status: 'available' as const })),
  });
});

app.post('/api/gift-cards/redeem', (req, res) => {
  const { userId, voucherId, catalogId } = req.body;
  const targetId = catalogId || voucherId;
  if (!userId || !targetId) {
    return res.status(400).json({ success: false, message: 'UserId and voucherId are required' });
  }

  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) {
    return;
  }

  const catalogItem = GIFT_CARD_CATALOG.find(v => v.id === targetId);
  if (!catalogItem) {
    return res.status(404).json({ success: false, message: 'Gift card package not found' });
  }

  const balanceBefore = user.coins || 0;
  if (balanceBefore < catalogItem.coinsRequired) {
    return res.status(400).json({
      success: false,
      code: 'INSUFFICIENT_COINS',
      requiredCoins: catalogItem.coinsRequired,
      currentCoins: balanceBefore,
      message: `अपर्याप्त कॉइन्स! इस वाउचर के लिए ${catalogItem.coinsRequired} कॉइन्स चाहिए, आपके पास ${balanceBefore} हैं।`,
    });
  }

  user.coins = balanceBefore - catalogItem.coinsRequired;
  user.totalCoinsSpent = (user.totalCoinsSpent || 0) + catalogItem.coinsRequired;

  if (!Array.isArray(db.giftCardRedemptions)) db.giftCardRedemptions = [];
  const redemption: GiftCardRedemption = {
    id: `GCR-${Date.now().toString().slice(-6)}`,
    catalogId: catalogItem.id,
    brand: catalogItem.brand,
    title: catalogItem.title,
    denomination: catalogItem.denomination,
    coinsSpent: catalogItem.coinsRequired,
    userId: user.userId,
    userName: user.fullName,
    userPhone: user.phone,
    status: 'pending_fulfillment',
    requestedAt: new Date().toISOString(),
  };
  db.giftCardRedemptions.unshift(redemption);

  logCoinTransaction(db, user, {
    type: 'debit',
    category: 'gift_card_redeem',
    categoryLabel: 'गिफ्ट कार्ड अनुरोध',
    amount: catalogItem.coinsRequired,
    balanceBefore,
    balanceAfter: user.coins,
    description: `${catalogItem.title} रिडीम अनुरोध (${redemption.id}): एडमिन द्वारा असली वाउचर कोड जारी होना शेष`,
  });

  if (!Array.isArray(db.notifications)) db.notifications = [];
  db.notifications.unshift({
    id: `notif-gc-${Date.now()}`,
    userId: user.userId,
    title: `🎁 ${catalogItem.title} अनुरोध प्राप्त!`,
    message: `आपका ${catalogItem.coinsRequired} कॉइन्स का रिडीम अनुरोध (${redemption.id}) एडमिन के पास भेजा गया है। सत्यापन के बाद असली वाउचर कोड यहीं दिखेगा।`,
    type: 'system',
    date: new Date().toLocaleDateString('hi-IN'),
    read: false,
  });

  saveDatabase(db);
  res.json({
    success: true,
    message: `अनुरोध (${redemption.id}) सबमिट हो गया! एडमिन द्वारा असली वाउचर कोड जारी होते ही आपको नोटिफिकेशन मिलेगा।`,
    redemption,
    newBalance: user.coins,
    user: sanitizeUserForRequest(user, req),
  });
});

app.get('/api/gift-cards/redemptions', (req, res) => {
  const userId = req.query.userId as string | undefined;

  if (isAdminRequestAuthorized(req)) {
    return res.json({ success: true, redemptions: db.giftCardRedemptions || [] });
  }
  if (!userId) {
    return res.status(401).json({ success: false, message: 'Unauthorized: userId and session required' });
  }
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;

  const list = (db.giftCardRedemptions || []).filter(r => r.userId.toLowerCase() === user.userId.toLowerCase());
  res.json({ success: true, redemptions: list });
});

app.post('/api/admin/gift-cards/:id/fulfill', (req, res) => {
  const { id } = req.params;
  const { status, voucherCode, voucherPin, rejectionReason } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized' });
  }

  if (!Array.isArray(db.giftCardRedemptions)) db.giftCardRedemptions = [];
  const redemption = db.giftCardRedemptions.find(r => r.id === id);
  if (!redemption) {
    return res.status(404).json({ success: false, message: 'Redemption request not found' });
  }
  if (redemption.status !== 'pending_fulfillment') {
    return res.status(400).json({ success: false, message: 'This redemption request is already processed' });
  }

  const user = db.users.find(u => u.userId.toLowerCase() === redemption.userId.toLowerCase());

  if (status === 'rejected') {
    redemption.status = 'rejected';
    redemption.rejectionReason = rejectionReason || 'एडमिन द्वारा अस्वीकृत — कॉइन्स वापस किए गए';
    redemption.fulfilledAt = new Date().toISOString();

    if (user) {
      const before = user.coins || 0;
      user.coins = before + redemption.coinsSpent;
      logCoinTransaction(db, user, {
        type: 'credit',
        category: 'admin_adjustment',
        categoryLabel: 'गिफ्ट कार्ड रिफंड',
        amount: redemption.coinsSpent,
        balanceBefore: before,
        balanceAfter: user.coins,
        description: `गिफ्ट कार्ड ${redemption.id} रद्द होने पर +${redemption.coinsSpent} कॉइन्स वापस`,
      });
      db.notifications.unshift({
        id: `notif-gc-rej-${Date.now()}`,
        userId: user.userId,
        title: `❌ गिफ्ट कार्ड अनुरोध रद्द (${redemption.id})`,
        message: `${redemption.title} रद्द किया गया (${redemption.rejectionReason})। आपके ${redemption.coinsSpent} कॉइन्स वापस क्रेडिट हो गए हैं।`,
        type: 'system',
        date: new Date().toLocaleDateString('hi-IN'),
        read: false,
      });
    }
    saveDatabase(db);
    return res.json({ success: true, message: 'अनुरोध रद्द कर कॉइन्स वापस किए गए', redemption });
  }

  if (!voucherCode || String(voucherCode).trim().length < 4) {
    return res.status(400).json({ success: false, message: 'कृपया जारी करने के लिए असली वाउचर कोड दर्ज करें।' });
  }

  redemption.status = 'fulfilled';
  redemption.voucherCode = String(voucherCode).trim();
  redemption.voucherPin = voucherPin ? String(voucherPin).trim() : '';
  redemption.fulfilledAt = new Date().toISOString();

  if (user) {
    db.notifications.unshift({
      id: `notif-gc-ok-${Date.now()}`,
      userId: user.userId,
      title: `🎁 ${redemption.title} वाउचर जारी!`,
      message: `आपका असली वाउचर कोड: ${redemption.voucherCode}${redemption.voucherPin ? ` | PIN: ${redemption.voucherPin}` : ''}`,
      type: 'system',
      date: new Date().toLocaleDateString('hi-IN'),
      read: false,
    });
  }

  saveDatabase(db);
  res.json({ success: true, message: 'असली वाउचर कोड सफलतापूर्वक जारी कर दिया गया!', redemption });
});

// ======================== 21. NWI (NON-WORKING INCOME) REAL 3-LEVEL DOWNLINE TREE ========================

function buildRealNwiTree(database: Database, user: UserProfile): NwiTreeRecord {
  const tierFee = user.joiningFee && user.joiningFee >= 50 ? user.joiningFee : 200;
  const targetId = (user.userId || '').toLowerCase();
  const claimedSet = new Set((user.nwiClaimedMemberIds || []).map(id => (id || '').toLowerCase()));

  // Level 1: Real active users directly sponsored by this user
  const l1Users = database.users.filter(
    u =>
      u.status === 'active' &&
      (u.userId || '').toLowerCase() !== targetId &&
      (u.sponsorId || '').toLowerCase() === targetId
  );

  const l1Ids = new Set(l1Users.map(u => (u.userId || '').toLowerCase()));

  // Level 2: Real active users sponsored by Level 1 members
  const l2Users = database.users.filter(
    u =>
      u.status === 'active' &&
      (u.userId || '').toLowerCase() !== targetId &&
      !l1Ids.has((u.userId || '').toLowerCase()) &&
      l1Ids.has((u.sponsorId || '').toLowerCase())
  );

  const l2Ids = new Set(l2Users.map(u => (u.userId || '').toLowerCase()));

  // Level 3: Real active users sponsored by Level 2 members
  const l3Users = database.users.filter(
    u =>
      u.status === 'active' &&
      (u.userId || '').toLowerCase() !== targetId &&
      !l1Ids.has((u.userId || '').toLowerCase()) &&
      !l2Ids.has((u.userId || '').toLowerCase()) &&
      l2Ids.has((u.sponsorId || '').toLowerCase())
  );

  const mapNode = (m: UserProfile, level: 1 | 2 | 3, rate: number): NwiMemberNode => {
    const planFee = m.joiningFee && m.joiningFee > 0 ? m.joiningFee : tierFee;
    return {
      userId: m.userId,
      fullName: m.fullName,
      avatar: m.avatar || '',
      joiningDate: m.joiningDate || (m.createdAt ? m.createdAt.slice(0, 10) : ''),
      planFee,
      level,
      spilloverFrom:
        level === 1
          ? `डायरेक्ट टीम सदस्य (Sponsor: ${m.sponsorId})`
          : `लेवल ${level - 1} टीम सदस्य (${m.sponsorId}) द्वारा जुड़ा`,
      rewardEarned: Math.round(planFee * rate),
      status: 'active',
    };
  };

  const level1Members = l1Users.map(m => mapNode(m, 1, 0.10));
  const level2Members = l2Users.map(m => mapNode(m, 2, 0.15));
  const level3Members = l3Users.map(m => mapNode(m, 3, 0.25));

  const level1Income = level1Members.reduce((acc, m) => acc + m.rewardEarned, 0);
  const level2Income = level2Members.reduce((acc, m) => acc + m.rewardEarned, 0);
  const level3Income = level3Members.reduce((acc, m) => acc + m.rewardEarned, 0);
  const totalPassiveEarned = level1Income + level2Income + level3Income;

  const allNodes = [...level1Members, ...level2Members, ...level3Members];
  const totalPassiveClaimed = allNodes
    .filter(m => claimedSet.has(m.userId.toLowerCase()))
    .reduce((acc, m) => acc + m.rewardEarned, 0);
  const pendingToClaim = Math.max(0, totalPassiveEarned - totalPassiveClaimed);

  return {
    userId: user.userId,
    userName: user.fullName,
    isActive: user.status === 'active',
    activatedAt: user.joiningDate || new Date().toISOString().slice(0, 10),
    tierFee,
    level1Members,
    level2Members,
    level3Members,
    level1Income,
    level2Income,
    level3Income,
    totalPassiveEarned,
    totalPassiveClaimed,
    pendingToClaim,
    queuePosition: 1,
  };
}

// 1. Get NWI Real 3-Level Downline Tree for User
app.get('/api/nwi/tree/:userId', (req, res) => {
  const { userId } = req.params;
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;

  const tree = buildRealNwiTree(db, user);
  res.json({ success: true, tree });
});

// 2. Claim NWI Real 3-Level Passive Income to Main Wallet
app.post('/api/nwi/claim-level-reward', (req, res) => {
  const { userId } = req.body;
  if (!userId) {
    return res.status(400).json({ success: false, message: 'UserId is required' });
  }

  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;

  const tree = buildRealNwiTree(db, user);
  const claimedSet = new Set((user.nwiClaimedMemberIds || []).map(id => id.toLowerCase()));
  const unclaimedNodes = [
    ...tree.level1Members,
    ...tree.level2Members,
    ...tree.level3Members,
  ].filter(m => !claimedSet.has(m.userId.toLowerCase()));

  const pending = unclaimedNodes.reduce((acc, m) => acc + m.rewardEarned, 0);

  if (pending <= 0) {
    return res.status(400).json({
      success: false,
      message: 'अभी कोई नया NWI 3-लेवल क्लेम पेंडिंग नहीं है। जब आपके नीचे लेवल 1, 2 या 3 में असली सदस्य जुड़ेंगे, तब यहाँ पैसिव इनकम खुलेगी।',
      tree,
    });
  }

  user.nwiClaimedMemberIds = Array.from(
    new Set([
      ...(user.nwiClaimedMemberIds || []),
      ...unclaimedNodes.map(m => m.userId),
    ])
  );
  user.balance = (user.balance || 0) + pending;
  user.totalEarnings = (user.totalEarnings || 0) + pending;

  if (!Array.isArray(db.transactions)) db.transactions = [];
  db.transactions.unshift({
    id: `TXN-NWI-${Date.now().toString().slice(-6)}`,
    userId: user.userId,
    amount: pending,
    type: 'level_income',
    description: `👑 NWI 3-Level रियल टीम पैसिव इनकम (${unclaimedNodes.length} डाउनलाइन मेंबर्स)`,
    date: new Date().toISOString().slice(0, 16).replace('T', ' '),
    status: 'completed',
    referenceId: `NWI-REAL-REF-${Date.now().toString().slice(-8)}`,
  });

  if (!Array.isArray(db.notifications)) db.notifications = [];
  db.notifications.unshift({
    id: `notif-nwi-${Date.now()}`,
    userId: user.userId,
    title: `👑 NWI 3-Level टीम इनकम प्राप्त हुई!`,
    message: `आपके नीचे बने असली 3-लेवल नेटवर्क (${unclaimedNodes.length} नए मेंबर्स) से ₹${pending} सफलतापूर्वक आपके वॉलेट में क्रेडिट कर दिए गए हैं।`,
    type: 'system',
    date: new Date().toLocaleDateString('hi-IN'),
    read: false,
  });

  const updatedTree = buildRealNwiTree(db, user);
  const sessionToken = String(req.headers['x-session-token'] || req.body?.sessionToken || '').trim();
  saveDatabase(db);
  res.json({
    success: true,
    message: `बधाई हो! ₹${pending} की NWI 3-लेवल टीम पैसिव इनकम आपके वॉलेट में सफलतापूर्वक ट्रांसफर हो गई है!`,
    claimedAmount: pending,
    newBalance: user.balance,
    user: sanitizeUserForClient(user, sessionToken),
    tree: updatedTree,
  });
});

// 3. Activate or Switch NWI Plan Tier
app.post('/api/nwi/activate', (req, res) => {
  const { userId, tierFee } = req.body;
  if (!userId) {
    return res.status(400).json({ success: false, message: 'UserId is required' });
  }

  const user = db.users.find(u => u.userId.toLowerCase() === String(userId).toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const sessionToken = String(req.headers['x-session-token'] || req.body?.sessionToken || '').trim();

  const chosenFee = Number(tierFee) || 200;
  user.chosenServiceName = 'NON WORKING INCOME (NWI)';
  user.chosenServiceCode = 'NWI';
  user.joiningFee = chosenFee;

  const tree = buildRealNwiTree(db, user);
  saveDatabase(db);

  res.json({
    success: true,
    message: `NWI ₹${chosenFee} 3-Level टीम प्लान सफलतापूर्वक सक्रिय हुआ!`,
    tree,
    user: sanitizeUserForClient(user, sessionToken),
  });
});

// ==============================================================
// ESP PLAY SOCIAL ECOSYSTEM: RELATIONSHIPS/CP, FAMILIES, PK BATTLE,
// ADVANCE ROOM TIERS, EVENTS CENTER & ADMIN USER COIN GRANT
// ==============================================================

// A. Advance / Premium Voice Room Tier Upgrade & PK Battle Arena
app.post('/api/game/voice-rooms/:roomId/upgrade-tier', (req, res) => {
  const { roomId } = req.params;
  const { userId, tierId } = req.body || {};
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId || String(r.roomAddress) === String(roomId));
  if (!user || !room) {
    return res.status(404).json({ success: false, message: 'User or Voice Room not found' });
  }
  if (!requireUserSession(req, res, user)) return;
  if (room.hostUserId !== user.userId && user.role !== 'admin') {
    return res.status(403).json({ success: false, message: 'केवल रूम होस्ट ही प्रीमियम टियर अपग्रेड कर सकते हैं।' });
  }
  const spec = getVoiceRoomTierSpec(tierId);
  if (!Array.isArray(user.unlockedRoomTiers)) user.unlockedRoomTiers = ['normal'];
  const alreadyUnlocked = spec.coinPrice === 0 || user.unlockedRoomTiers.includes(spec.id);
  if (!alreadyUnlocked) {
    const before = user.coins || 0;
    if (before < spec.coinPrice) {
      return res.status(400).json({
        success: false,
        code: 'INSUFFICIENT_COINS',
        requiredCoins: spec.coinPrice,
        currentCoins: before,
        message: `${spec.hindiName} के लिए ${spec.coinPrice} Coins चाहिए (आपके पास: ${before} Coins)।`,
      });
    }
    user.coins = before - spec.coinPrice;
    user.totalCoinsSpent = (user.totalCoinsSpent || 0) + spec.coinPrice;
    user.unlockedRoomTiers.push(spec.id);
    logCoinTransaction(db, user, {
      type: 'debit',
      category: 'room_purchase',
      categoryLabel: 'रूम प्रीमियम अपग्रेड',
      amount: spec.coinPrice,
      balanceBefore: before,
      balanceAfter: user.coins,
      description: `Room #${room.roomAddress} को ${spec.name} में अपग्रेड किया (-${spec.coinPrice} कॉइन्स)`,
    });
  }
  room.roomTier = spec.id;
  room.isPremiumRoom = spec.id !== 'normal';
  if (!Array.isArray(room.chatMessages)) room.chatMessages = [];
  room.chatMessages.push({
    id: `tier-${Date.now()}`,
    senderId: 'SYSTEM',
    sender: 'System',
    senderRoll: 'STAGE',
    text: `${spec.badgeIcon} Room upgraded to ${spec.name} (${spec.pkBoostMultiplier}x Charms PK Boost)!`,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  });
  saveDatabase(db);
  res.json({
    success: true,
    message: `${spec.badgeIcon} आपका रूम अब ${spec.name} बन गया है!`,
    roomPayload: buildRoomDetailPayload(room, user.userId),
    user: sanitizeUserForRequest(user, req),
  });
});

app.post('/api/game/voice-rooms/:roomId/pk/start', (req, res) => {
  const { roomId } = req.params;
  const { userId, title, durationSeconds, redLabel, blueLabel } = req.body || {};
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId || String(r.roomAddress) === String(roomId));
  if (!room) return res.status(404).json({ success: false, message: 'Room not found' });
  const caller = findAuthenticatedCaller(req, db);
  const actor = (userId ? db.users.find(u => u.userId === userId || u.id === userId) : undefined) || caller?.user;
  if (!isAdminRequestAuthorized(req) && !requireUserSession(req, res, actor)) return;
  const dur = Math.min(900, Math.max(60, Number(durationSeconds) || 180));
  const now = Date.now();
  const pkBattle = {
    active: true,
    title: String(title || 'ESP PLAY Live PK Battle').trim(),
    redLabel: String(redLabel || `${room.hostName} Red`).trim(),
    blueLabel: String(blueLabel || 'Challenger Blue').trim(),
    redScore: 0,
    blueScore: 0,
    startedAt: new Date(now).toISOString(),
    endsAt: new Date(now + dur * 1000).toISOString(),
    startedBy: userId || room.hostUserId,
  };
  room.pkBattle = pkBattle;
  if (!Array.isArray(room.chatMessages)) room.chatMessages = [];
  room.chatMessages.push({
    id: `pk-start-${now}`,
    senderId: 'SYSTEM',
    sender: 'PK Referee',
    senderRoll: 'PK',
    text: `⚔️ PK BATTLE LIVE! "${pkBattle.title}" — ${pkBattle.redLabel} VS ${pkBattle.blueLabel}! गिफ्ट या PK वोट से अपनी टीम जिताएं!`,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  });
  saveDatabase(db);
  res.json({ success: true, message: '⚔️ PK बैटल शुरू हो गया!', roomPayload: buildRoomDetailPayload(room, userId) });
});

app.post('/api/game/voice-rooms/:roomId/pk/vote', (req, res) => {
  const { roomId } = req.params;
  const { userId, side, coinsToSpend } = req.body || {};
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId || String(r.roomAddress) === String(roomId));
  if (!user || !room) return res.status(404).json({ success: false, message: 'User or room not found' });
  if (!requireUserSession(req, res, user)) return;
  if (!room.pkBattle?.active) return res.status(400).json({ success: false, message: 'कोई सक्रिय PK बैटल नहीं चल रहा।' });

  const spend = Math.max(0, Math.round(Number(coinsToSpend) || 0));
  if (spend > 0) {
    const before = user.coins || 0;
    if (before < spend) {
      return res.status(400).json({ success: false, code: 'INSUFFICIENT_COINS', message: `PK पावर बूस्ट के लिए ${spend} Coins चाहिए।` });
    }
    user.coins = before - spend;
    user.totalCoinsSpent = (user.totalCoinsSpent || 0) + spend;
    logCoinTransaction(db, user, {
      type: 'debit',
      category: 'gift_sent',
      categoryLabel: 'PK बैटल पावर वोट',
      amount: spend,
      balanceBefore: before,
      balanceAfter: user.coins,
      description: `Room #${room.roomAddress} PK (${side === 'blue' ? 'Blue' : 'Red'}) में +${spend} कॉइन्स बूस्ट`,
    });
  }
  const tierSpec = getVoiceRoomTierSpec(room.roomTier);
  const pts = Math.round((spend > 0 ? spend * 2 : 10) * (tierSpec.pkBoostMultiplier || 1));
  if (side === 'blue') room.pkBattle.blueScore = (room.pkBattle.blueScore || 0) + pts;
  else room.pkBattle.redScore = (room.pkBattle.redScore || 0) + pts;
  saveDatabase(db);
  res.json({
    success: true,
    message: `⚡ ${side === 'blue' ? room.pkBattle.blueLabel : room.pkBattle.redLabel} को +${pts} PK पॉइंट्स मिले!`,
    roomPayload: buildRoomDetailPayload(room, user.userId),
    user: sanitizeUserForRequest(user, req),
  });
});

app.post('/api/game/voice-rooms/:roomId/pk/end', (req, res) => {
  const { roomId } = req.params;
  const { userId } = req.body || {};
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(r => r.id === roomId || String(r.roomAddress) === String(roomId));
  if (!room || !room.pkBattle) return res.status(404).json({ success: false, message: 'Room or PK not found' });
  const caller = findAuthenticatedCaller(req, db);
  const actor = (userId ? db.users.find(u => u.userId === userId || u.id === userId) : undefined) || caller?.user;
  if (!isAdminRequestAuthorized(req) && !requireUserSession(req, res, actor)) return;
  const red = room.pkBattle.redScore || 0;
  const blue = room.pkBattle.blueScore || 0;
  const winnerLabel = red === blue ? 'Draw (बराबरी)' : red > blue ? room.pkBattle.redLabel : room.pkBattle.blueLabel;
  room.pkBattle.active = false;
  room.pkBattle.winnerSide = red === blue ? 'draw' : red > blue ? 'red' : 'blue';
  if (!Array.isArray(room.chatMessages)) room.chatMessages = [];
  room.chatMessages.push({
    id: `pk-end-${Date.now()}`,
    senderId: 'SYSTEM',
    sender: 'PK Referee',
    senderRoll: 'PK',
    text: `🏆 PK RESULT: ${winnerLabel} जीता! (Red ${red} - Blue ${blue})`,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  });
  saveDatabase(db);
  res.json({ success: true, message: `🏆 PK समाप्त! विजेता: ${winnerLabel}`, roomPayload: buildRoomDetailPayload(room, userId) });
});

// B. Relationship Tokens Store & Two-Player Bonds / CP System
app.post('/api/social/relationships/buy-token', (req, res) => {
  const { userId, tokenId } = req.body || {};
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const spec = RELATIONSHIP_TOKENS.find(t => t.id === tokenId);
  if (!spec) return res.status(404).json({ success: false, message: 'Relationship token not found' });

  const before = user.coins || 0;
  if (before < spec.coinPrice) {
    return res.status(400).json({
      success: false,
      code: 'INSUFFICIENT_COINS',
      requiredCoins: spec.coinPrice,
      currentCoins: before,
      message: `${spec.hindiName} टोकन खरीदने के लिए ${spec.coinPrice} Coins चाहिए (आपके पास: ${before} Coins)।`,
    });
  }
  user.coins = before - spec.coinPrice;
  user.totalCoinsSpent = (user.totalCoinsSpent || 0) + spec.coinPrice;
  if (!Array.isArray(user.ownedRelationshipTokens)) user.ownedRelationshipTokens = [];
  user.ownedRelationshipTokens.push(spec.id);

  logCoinTransaction(db, user, {
    type: 'debit',
    category: 'room_purchase',
    categoryLabel: 'रिलेशनशिप टोकन खरीद',
    amount: spec.coinPrice,
    balanceBefore: before,
    balanceAfter: user.coins,
    description: `${spec.badgeIcon} ${spec.tagName} टोकन खरीदा (-${spec.coinPrice} कॉइन्स)`,
  });

  saveDatabase(db);
  res.json({
    success: true,
    message: `${spec.badgeIcon} ${spec.hindiName} टोकन आपके बैग में आ गया! अब इसे किसी भी प्लेयर पर लगाएं।`,
    user: sanitizeUserForRequest(user, req),
  });
});

app.post('/api/social/relationships/request', (req, res) => {
  const { userId, targetIdentifier, tokenId } = req.body || {};
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const cleanTarget = String(targetIdentifier || '').trim().replace(/^@+/, '').toLowerCase();
  const target = db.users.find(
    u =>
      u.userId.toLowerCase() === String(targetIdentifier || '').trim().toLowerCase() ||
      u.id === targetIdentifier ||
      (cleanTarget && normalizeUsername(u.username) === cleanTarget)
  );
  if (!target) return res.status(404).json({ success: false, message: 'टारगेट प्लेयर नहीं मिला (सही User ID या @username लिखें)।' });
  if (user.userId === target.userId) return res.status(400).json({ success: false, message: 'आप खुद के साथ रिलेशनशिप टैग नहीं जोड़ सकते।' });

  const spec = RELATIONSHIP_TOKENS.find(t => t.id === tokenId);
  if (!spec) return res.status(404).json({ success: false, message: 'Invalid relationship token' });

  if (!Array.isArray(user.ownedRelationshipTokens)) user.ownedRelationshipTokens = [];
  const tokenIdx = user.ownedRelationshipTokens.indexOf(spec.id);
  if (tokenIdx >= 0) {
    user.ownedRelationshipTokens.splice(tokenIdx, 1);
  } else {
    const before = user.coins || 0;
    if (before < spec.coinPrice) {
      return res.status(400).json({
        success: false,
        code: 'INSUFFICIENT_COINS',
        requiredCoins: spec.coinPrice,
        currentCoins: before,
        message: `${spec.hindiName} टैग लगाने के लिए ${spec.coinPrice} Coins चाहिए (आपके पास: ${before} Coins)।`,
      });
    }
    user.coins = before - spec.coinPrice;
    user.totalCoinsSpent = (user.totalCoinsSpent || 0) + spec.coinPrice;
    logCoinTransaction(db, user, {
      type: 'debit',
      category: 'room_purchase',
      categoryLabel: 'रिलेशनशिप / CP टैग सक्रिय',
      amount: spec.coinPrice,
      balanceBefore: before,
      balanceAfter: user.coins,
      description: `${target.fullName} के साथ ${spec.tagName} टैग रिक्वेस्ट (-${spec.coinPrice} कॉइन्स)`,
    });
  }

  const bondId = `BOND-${Date.now()}-${Math.floor(Math.random() * 1000)}`;
  const nowIso = new Date().toISOString();
  if (!Array.isArray(user.activeRelationships)) user.activeRelationships = [];
  if (!Array.isArray(target.activeRelationships)) target.activeRelationships = [];

  // Remove any pending/existing bond of same token type with same partner
  user.activeRelationships = user.activeRelationships.filter(b => b.partnerUserId !== target.userId);
  target.activeRelationships = target.activeRelationships.filter(b => b.partnerUserId !== user.userId);

  const senderBond: RelationshipBond = {
    id: bondId,
    tokenId: spec.id,
    tagName: spec.tagName,
    badgeIcon: spec.badgeIcon,
    partnerUserId: target.userId,
    partnerName: target.fullName,
    partnerUsername: target.username || '',
    partnerAvatar: target.avatar,
    intimacyPoints: spec.coinPrice,
    status: 'pending_outgoing',
    createdAt: nowIso,
  };
  const receiverBond: RelationshipBond = {
    id: bondId,
    tokenId: spec.id,
    tagName: spec.tagName,
    badgeIcon: spec.badgeIcon,
    partnerUserId: user.userId,
    partnerName: user.fullName,
    partnerUsername: user.username || '',
    partnerAvatar: user.avatar,
    intimacyPoints: spec.coinPrice,
    status: 'pending_incoming',
    createdAt: nowIso,
  };

  user.activeRelationships.unshift(senderBond);
  target.activeRelationships.unshift(receiverBond);

  db.notifications.unshift({
    id: `notif-rel-${Date.now()}`,
    userId: target.userId,
    title: `${spec.badgeIcon} नया ${spec.tagName} रिलेशनशिप प्रस्ताव!`,
    message: `${user.fullName} (@${user.username || user.userId}) ने आपके साथ "${spec.hindiName}" टैग जोड़ने का प्रस्ताव भेजा है। Bonds & CP हब में जाकर Accept करें!`,
    type: 'system',
    date: new Date().toLocaleDateString('hi-IN'),
    read: false,
  });

  saveDatabase(db);
  res.json({
    success: true,
    message: `${spec.badgeIcon} ${target.fullName} को ${spec.tagName} प्रस्ताव भेज दिया गया! उनके स्वीकार करते ही दोनों की प्रोफाइल पर टैग चमकने लगेगा।`,
    user: sanitizeUserForRequest(user, req),
  });
});

app.post('/api/social/relationships/respond', (req, res) => {
  const { userId, bondId, action } = req.body || {};
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const myBond = (user.activeRelationships || []).find(b => b.id === bondId);
  if (!myBond) return res.status(404).json({ success: false, message: 'Relationship proposal not found' });
  const partner = db.users.find(u => u.userId === myBond.partnerUserId);

  if (action === 'accept') {
    myBond.status = 'accepted';
    if (partner && Array.isArray(partner.activeRelationships)) {
      const pBond = partner.activeRelationships.find(b => b.id === bondId);
      if (pBond) pBond.status = 'accepted';
      db.notifications.unshift({
        id: `notif-rel-ok-${Date.now()}`,
        userId: partner.userId,
        title: `${myBond.badgeIcon} ${myBond.tagName} जोड़ी जुड़ गई!`,
        message: `${user.fullName} ने आपका ${myBond.tagName} प्रस्ताव स्वीकार कर लिया है!`,
        type: 'system',
        date: new Date().toLocaleDateString('hi-IN'),
        read: false,
      });
    }
    saveDatabase(db);
    return res.json({ success: true, message: `${myBond.badgeIcon} बधाई हो! ${myBond.partnerName} के साथ ${myBond.tagName} टैग सक्रिय हो गया!`, user: sanitizeUserForRequest(user, req) });
  } else {
    user.activeRelationships = (user.activeRelationships || []).filter(b => b.id !== bondId);
    if (partner && Array.isArray(partner.activeRelationships)) {
      partner.activeRelationships = partner.activeRelationships.filter(b => b.id !== bondId);
      // Refund token to proposer bag when declined
      if (!Array.isArray(partner.ownedRelationshipTokens)) partner.ownedRelationshipTokens = [];
      partner.ownedRelationshipTokens.push(myBond.tokenId);
    }
    saveDatabase(db);
    return res.json({ success: true, message: 'प्रस्ताव अस्वीकार कर दिया गया (टोकन वापस कर दिया गया)।', user: sanitizeUserForRequest(user, req) });
  }
});

app.post('/api/social/relationships/remove', (req, res) => {
  const { userId, bondId } = req.body || {};
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const myBond = (user.activeRelationships || []).find(b => b.id === bondId);
  user.activeRelationships = (user.activeRelationships || []).filter(b => b.id !== bondId);
  if (myBond) {
    const partner = db.users.find(u => u.userId === myBond.partnerUserId);
    if (partner && Array.isArray(partner.activeRelationships)) {
      partner.activeRelationships = partner.activeRelationships.filter(b => b.id !== bondId);
    }
  }
  saveDatabase(db);
  res.json({ success: true, message: 'रिलेशनशिप टैग हटा दिया गया।', user: sanitizeUserForRequest(user, req) });
});

// C. ESP Family System (Create, Join, Invite, Family Coins Donate, Live Family Chat + Gift Effects)
function getFamilyLevel(coins: number): number {
  return Math.max(1, Math.floor(coins / 500) + 1);
}

app.get('/api/families', (_req, res) => {
  if (!Array.isArray(db.families)) db.families = [];
  const sorted = [...db.families].sort((a, b) => (b.familyCoins + b.familyCharms) - (a.familyCoins + a.familyCharms));
  res.json({ success: true, families: sorted });
});

app.get('/api/families/:familyId', (req, res) => {
  const { familyId } = req.params;
  const fam = (db.families || []).find(
    f => f.id === familyId || f.familyCode.toLowerCase() === familyId.toLowerCase()
  );
  if (!fam) return res.status(404).json({ success: false, message: 'Family not found' });
  res.json({ success: true, family: fam });
});

app.post('/api/families/create', (req, res) => {
  const { userId, name, emblem, motto, isOpenJoin } = req.body || {};
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  if (user.familyId) return res.status(400).json({ success: false, message: 'नई फैमिली बनाने से पहले अपनी वर्तमान फैमिली छोड़ें।' });
  const cleanName = String(name || '').trim();
  if (cleanName.length < 3) return res.status(400).json({ success: false, message: 'फैमिली का नाम कम से कम 3 अक्षरों का रखें।' });

  if (!Array.isArray(db.families)) db.families = [];
  if (db.families.some(f => f.name.toLowerCase() === cleanName.toLowerCase())) {
    return res.status(400).json({ success: false, message: 'इस नाम की ESP Family पहले से मौजूद है!' });
  }

  const CREATE_FEE = 200;
  const before = user.coins || 0;
  if (before < CREATE_FEE) {
    return res.status(400).json({
      success: false,
      code: 'INSUFFICIENT_COINS',
      requiredCoins: CREATE_FEE,
      currentCoins: before,
      message: `नई ESP Family बनाने के लिए ${CREATE_FEE} Coins चार्टर शुल्क चाहिए (आपके पास: ${before} Coins)।`,
    });
  }

  user.coins = before - CREATE_FEE;
  user.totalCoinsSpent = (user.totalCoinsSpent || 0) + CREATE_FEE;
  const famId = `FAM-${Date.now()}`;
  const famCode = String(100000 + db.families.length + Math.floor(Math.random() * 800)).slice(0, 6);
  const nowIso = new Date().toISOString();

  const newFam: EspFamily = {
    id: famId,
    familyCode: famCode,
    name: cleanName,
    emblem: FAMILY_EMBLEMS.includes(emblem) ? emblem : '👑',
    motto: String(motto || 'एक साथ खेलें, एक साथ जीतें — ESP PLAY Family!').trim(),
    founderUserId: user.userId,
    founderName: user.fullName,
    familyCoins: 200,
    familyCharms: user.charms || 0,
    familyLevel: 1,
    level: 1,
    maxMembers: 50,
    isOpenJoin: isOpenJoin !== false,
    members: [
      {
        userId: user.userId,
        fullName: user.fullName,
        username: user.username || '',
        avatar: user.avatar,
        role: 'Founder',
        contributedCoins: 200,
        joinedAt: nowIso,
      },
    ],
    chatMessages: [
      {
        id: `fmsg-init-${Date.now()}`,
        familyId: famId,
        senderId: 'SYSTEM',
        senderName: 'ESP PLAY Family',
        text: `🏰 बधाई हो! ${user.fullName} ने "${cleanName}" (Family ID: ${famCode}) की स्थापना की और 200 Family Coins जमा किए!`,
        createdAt: nowIso,
      },
    ],
    createdAt: nowIso,
  };

  db.families.unshift(newFam);
  user.familyId = famId;
  user.familyRole = 'Founder';
  user.clanName = cleanName;
  user.clanRole = 'Leader';
  user.familyCoinsContributed = (user.familyCoinsContributed || 0) + 200;

  logCoinTransaction(db, user, {
    type: 'debit',
    category: 'room_purchase',
    categoryLabel: 'ESP Family निर्माण',
    amount: CREATE_FEE,
    balanceBefore: before,
    balanceAfter: user.coins,
    description: `"${cleanName}" ESP Family बनाई (-${CREATE_FEE} कॉइन्स)`,
  });

  saveDatabase(db);
  res.json({ success: true, message: `🏰 "${cleanName}" फैमिली तैयार हो गई! (ID: ${famCode})`, family: newFam, user: sanitizeUserForRequest(user, req) });
});

app.post('/api/families/:familyId/join', (req, res) => {
  const { familyId } = req.params;
  const { userId } = req.body || {};
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const fam = (db.families || []).find(f => f.id === familyId || f.familyCode === familyId);
  if (!fam) return res.status(404).json({ success: false, message: 'Family not found' });
  if (user.familyId && user.familyId !== fam.id) {
    return res.status(400).json({ success: false, message: 'नई फैमिली जॉइन करने के लिए पहले पुरानी फैमिली छोड़ें।' });
  }
  if (!fam.members.some(m => m.userId === user.userId)) {
    fam.members.push({
      userId: user.userId,
      fullName: user.fullName,
      username: user.username || '',
      avatar: user.avatar,
      role: 'Member',
      contributedCoins: 0,
      joinedAt: new Date().toISOString(),
    });
    fam.chatMessages.push({
      id: `fjoin-${Date.now()}`,
      familyId: fam.id,
      senderId: 'SYSTEM',
      senderName: 'System',
      text: `🎉 ${user.fullName} हमारी ${fam.emblem} ${fam.name} फैमिली में शामिल हुए! स्वागत करें!`,
      createdAt: new Date().toISOString(),
    });
  }
  user.familyId = fam.id;
  user.familyRole = fam.members.find(m => m.userId === user.userId)?.role || 'Member';
  user.clanName = fam.name;
  saveDatabase(db);
  res.json({ success: true, message: `${fam.emblem} आप "${fam.name}" फैमिली में शामिल हो गए!`, family: fam, user: sanitizeUserForRequest(user, req) });
});

app.post('/api/families/:familyId/leave', (req, res) => {
  const { familyId } = req.params;
  const { userId } = req.body || {};
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const fam = (db.families || []).find(f => f.id === familyId);
  if (!fam) return res.status(404).json({ success: false, message: 'Family not found' });
  fam.members = fam.members.filter(m => m.userId !== user.userId);
  if (fam.members.length === 0) {
    db.families = (db.families || []).filter(f => f.id !== fam.id);
  } else if (fam.founderUserId === user.userId) {
    fam.founderUserId = fam.members[0].userId;
    fam.founderName = fam.members[0].fullName;
    fam.members[0].role = 'Founder';
  }
  user.familyId = '';
  user.familyRole = 'Member';
  user.clanName = 'Royal Warriors ESP';
  user.clanRole = 'Member';
  saveDatabase(db);
  res.json({ success: true, message: 'आपने फैमिली छोड़ दी है।', user: sanitizeUserForRequest(user, req) });
});

app.post('/api/families/:familyId/donate', (req, res) => {
  const { familyId } = req.params;
  const { userId, amount } = req.body || {};
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const fam = (db.families || []).find(f => f.id === familyId);
  if (!fam) return res.status(404).json({ success: false, message: 'Family not found' });
  const donateCoins = Math.max(10, Math.round(Number(amount) || 50));
  const before = user.coins || 0;
  if (before < donateCoins) {
    return res.status(400).json({ success: false, code: 'INSUFFICIENT_COINS', message: `दान करने के लिए ${donateCoins} Coins चाहिए!` });
  }
  user.coins = before - donateCoins;
  user.totalCoinsSpent = (user.totalCoinsSpent || 0) + donateCoins;
  user.familyCoinsContributed = (user.familyCoinsContributed || 0) + donateCoins;
  user.gameXp = (user.gameXp || 0) + Math.round(donateCoins * 0.5);
  user.gameLevel = calculateLevelFromXp(user.gameXp);
  fam.familyCoins = (fam.familyCoins || 0) + donateCoins;
  fam.level = getFamilyLevel(fam.familyCoins);

  const memberRow = fam.members.find(m => m.userId === user.userId);
  if (memberRow) memberRow.contributedCoins = (memberRow.contributedCoins || 0) + donateCoins;

  fam.chatMessages.push({
    id: `fdon-${Date.now()}`,
    familyId: fam.id,
    senderId: user.userId,
    senderName: user.fullName,
    senderAvatar: user.avatar,
    text: `🪙 ${user.fullName} ने Family Coins खजाने में +${donateCoins} Coins दान किए! (Total: ${fam.familyCoins} 🪙)`,
    createdAt: new Date().toISOString(),
  });

  logCoinTransaction(db, user, {
    type: 'debit',
    category: 'gift_sent',
    categoryLabel: 'Family Coins दान',
    amount: donateCoins,
    balanceBefore: before,
    balanceAfter: user.coins,
    description: `${fam.name} Family Coins खजाने में दान (-${donateCoins} कॉइन्स)`,
  });

  saveDatabase(db);
  res.json({ success: true, message: `🪙 +${donateCoins} Family Coins दान किए गए!`, family: fam, user: sanitizeUserForRequest(user, req) });
});

app.post('/api/families/:familyId/invite', (req, res) => {
  const { familyId } = req.params;
  const { userId, targetIdentifier } = req.body || {};
  const sender = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, sender)) return;
  const fam = (db.families || []).find(f => f.id === familyId);
  const cleanTarget = String(targetIdentifier || '').trim().replace(/^@+/, '').toLowerCase();
  const target = db.users.find(
    u =>
      u.userId.toLowerCase() === String(targetIdentifier || '').trim().toLowerCase() ||
      (cleanTarget && normalizeUsername(u.username) === cleanTarget)
  );
  if (!fam || !target) {
    return res.status(404).json({ success: false, message: 'प्लेयर नहीं मिला (सही User ID या @username डालें)।' });
  }
  db.notifications.unshift({
    id: `notif-faminv-${Date.now()}`,
    userId: target.userId,
    title: `${fam.emblem} "${fam.name}" Family निमंत्रण!`,
    message: `${sender.fullName} ने आपको ESP Family "${fam.name}" (Code: ${fam.familyCode}) जॉइन करने के लिए आमंत्रित किया है!`,
    type: 'system',
    date: new Date().toLocaleDateString('hi-IN'),
    read: false,
  });
  saveDatabase(db);
  res.json({ success: true, message: `📨 ${target.fullName} को Family जॉइन करने का निमंत्रण भेज दिया गया!` });
});

app.post('/api/families/:familyId/chat', (req, res) => {
  const { familyId } = req.params;
  const { userId, text } = req.body || {};
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const fam = (db.families || []).find(f => f.id === familyId);
  if (!fam) return res.status(404).json({ success: false, message: 'Family not found' });
  const cleanText = String(text || '').trim();
  if (!cleanText) return res.status(400).json({ success: false, message: 'Message cannot be empty' });

  incrementUserTaskProgress(user, 'chat_sent', 1);
  const memberRole = fam.members.find(m => m.userId === user.userId)?.role || 'Member';
  fam.chatMessages.push({
    id: `fc-${Date.now()}`,
    familyId: fam.id,
    senderId: user.userId,
    senderName: user.fullName,
    senderAvatar: user.avatar,
    senderRole: memberRole,
    text: cleanText,
    createdAt: new Date().toISOString(),
  });
  if (fam.chatMessages.length > 200) fam.chatMessages = fam.chatMessages.slice(-200);
  saveDatabase(db);
  res.json({ success: true, family: fam, user: sanitizeUserForRequest(user, req) });
});

// D. Events Center Endpoints
app.get('/api/events/:userId', (req, res) => {
  const { userId } = req.params;
  const user = db.users.find(u => u.userId.toLowerCase() === userId.toLowerCase() || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const sessionToken = String(req.headers['x-session-token'] || req.query?.token || '').trim();

  const claimed = new Set(user.claimedEventIds || []);
  const events = ESP_EVENTS_CATALOG.map(ev => {
    let progress = 0;
    if (ev.metricKey === 'totalCoinsSpent') progress = user.totalCoinsSpent || 0;
    else if (ev.metricKey === 'totalGamesWon') progress = user.totalGamesWon || 0;
    else if (ev.metricKey === 'relationshipsCount') {
      progress = (user.activeRelationships || []).filter(b => b.status === 'accepted').length;
    } else if (ev.metricKey === 'familyCoinsContributed') {
      progress = user.familyCoinsContributed || 0;
    }
    return {
      ...ev,
      currentProgress: Math.min(progress, ev.targetValue),
      isCompleted: progress >= ev.targetValue,
      isClaimed: claimed.has(ev.id),
    };
  });
  res.json({ success: true, events, user: sanitizeUserForClient(user, sessionToken) });
});

app.post('/api/events/claim', (req, res) => {
  const { userId, eventId } = req.body || {};
  const user = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, user)) return;
  const sessionToken = String(req.headers['x-session-token'] || req.body?.sessionToken || '').trim();
  const ev = ESP_EVENTS_CATALOG.find(e => e.id === eventId);
  if (!ev) return res.status(404).json({ success: false, message: 'Event not found' });
  if (!Array.isArray(user.claimedEventIds)) user.claimedEventIds = [];
  if (user.claimedEventIds.includes(ev.id)) {
    return res.status(400).json({ success: false, message: 'यह इवेंट रिवॉर्ड पहले ही क्लेम किया जा चुका है!' });
  }
  let progress = 0;
  if (ev.metricKey === 'totalCoinsSpent') progress = user.totalCoinsSpent || 0;
  else if (ev.metricKey === 'totalGamesWon') progress = user.totalGamesWon || 0;
  else if (ev.metricKey === 'relationshipsCount') progress = (user.activeRelationships || []).filter(b => b.status === 'accepted').length;
  else if (ev.metricKey === 'familyCoinsContributed') progress = user.familyCoinsContributed || 0;

  if (progress < ev.targetValue) {
    return res.status(400).json({ success: false, message: `अभी टारगेट अधूरा है (${progress}/${ev.targetValue})।` });
  }

  const before = user.coins || 0;
  user.coins = before + ev.coinReward;
  user.gameXp = (user.gameXp || 0) + ev.xpReward;
  user.gameLevel = calculateLevelFromXp(user.gameXp);
  user.claimedEventIds.push(ev.id);

  logCoinTransaction(db, user, {
    type: 'credit',
    category: 'daily_task',
    categoryLabel: 'ESP Event इनाम',
    amount: ev.coinReward,
    balanceBefore: before,
    balanceAfter: user.coins,
    description: `${ev.badgeIcon} ${ev.title} पूरा करने पर +${ev.coinReward} कॉइन्स बोनस`,
  });

  saveDatabase(db);
  res.json({
    success: true,
    message: `🎉 ${ev.title} का +${ev.coinReward} Coins & +${ev.xpReward} EXP इनाम मिल गया!`,
    user: sanitizeUserForClient(user, sessionToken),
  });
});

// E. Admin Panel Direct User Coin Grant / Adjust by User ID or @username
app.post('/api/admin/users/adjust-coins', (req, res) => {
  const { userIdentifier, amount, mode, reason } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized admin request' });
  }
  const rawId = String(userIdentifier || '').trim();
  const cleanHandle = normalizeUsername(rawId);
  const target = db.users.find(
    u =>
      u.userId.toLowerCase() === rawId.toLowerCase() ||
      u.id.toLowerCase() === rawId.toLowerCase() ||
      (cleanHandle && normalizeUsername(u.username) === cleanHandle)
  );
  if (!target) {
    return res.status(404).json({ success: false, message: `User "${rawId}" नहीं मिला। सही User ID या @username दर्ज करें।` });
  }
  const coinDelta = Math.max(1, Math.round(Number(amount) || 0));
  if (!coinDelta) {
    return res.status(400).json({ success: false, message: 'कृपया वैध Coin संख्या दर्ज करें (> 0)।' });
  }
  const actionMode: 'credit' | 'debit' = mode === 'debit' ? 'debit' : 'credit';
  const before = target.coins || 0;
  const after = actionMode === 'credit' ? before + coinDelta : Math.max(0, before - coinDelta);
  target.coins = after;

  const cleanReason = String(reason || (actionMode === 'credit' ? 'Admin Direct Coin Grant' : 'Admin Coin Adjustment')).trim();

  const createdTx = logCoinTransaction(db, target, {
    type: actionMode,
    category: 'admin_adjustment',
    categoryLabel: actionMode === 'credit' ? 'Admin Coin Grant' : 'Admin Coin Debit',
    amount: coinDelta,
    balanceBefore: before,
    balanceAfter: after,
    description: `${cleanReason} (${actionMode === 'credit' ? '+' : '-'}${coinDelta} कॉइन्स)`,
  });

  db.notifications.unshift({
    id: `notif-adm-coin-${Date.now()}`,
    userId: target.userId,
    title: actionMode === 'credit' ? `🪙 Admin से +${coinDelta} Coins प्राप्त हुए!` : `🪙 Admin द्वारा ${coinDelta} Coins समायोजित`,
    message: `${cleanReason} — नया बैलेंस: ${after} Coins`,
    type: 'system',
    date: new Date().toLocaleDateString('hi-IN'),
    read: false,
  });

  saveDatabase(db);
  scheduleUserFirestoreSync(db, target.userId);
  res.json({
    success: true,
    message: `✅ ${target.fullName} (${target.userId}) को ${actionMode === 'credit' ? '+' : '-'}${coinDelta} Coins अपडेट! नया बैलेंस: ${after} 🪙`,
    user: target,
    transaction: createdTx,
    balanceBefore: before,
    balanceAfter: after,
  });
});

// E2. Admin Live 12 AM IST Clock & Weekly Rewards Monitor
app.get('/api/admin/time-weekly-stats', (req, res) => {
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized admin request' });
  }
  const today = getTodayDateString();
  const timeMeta = getVerifiedLiveIstTimeMeta();
  const claimedTodayUsers = db.users
    .filter(u => u.lastDailyCheckInDate === today)
    .map(u => ({
      userId: u.userId,
      fullName: u.fullName,
      username: u.username,
      loginStreak: Number(u.loginStreak || 0),
      lastDailyCheckInDate: u.lastDailyCheckInDate || '',
      coins: Number(u.coins || 0),
    }));
  const activeStreaksCount = db.users.filter(u => Number(u.loginStreak || 0) > 0).length;
  res.json({
    success: true,
    today,
    timeMeta,
    schedule: SEVEN_DAY_CHECKIN_REWARDS,
    claimedTodayCount: claimedTodayUsers.length,
    activeStreaksCount,
    claimedTodayUsers: claimedTodayUsers.slice(0, 30),
  });
});

app.post('/api/admin/resync-time', async (req, res) => {
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized admin request' });
  }
  await syncAuthoritativeTimeOffset();
  const timeMeta = getVerifiedLiveIstTimeMeta();
  res.json({
    success: true,
    message: `Live API Clock Synced (${timeMeta.istTimeLabel} · ${timeMeta.syncSource})`,
    timeMeta,
  });
});

app.post('/api/admin/reset-user-daily-claim', (req, res) => {
  const { userIdentifier, preserveStreak } = req.body || {};
  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized admin request' });
  }
  const rawId = String(userIdentifier || '').trim();
  const cleanHandle = normalizeUsername(rawId);
  const target = db.users.find(
    u =>
      u.userId.toLowerCase() === rawId.toLowerCase() ||
      u.id.toLowerCase() === rawId.toLowerCase() ||
      (cleanHandle && normalizeUsername(u.username) === cleanHandle)
  );
  if (!target) {
    return res.status(404).json({ success: false, message: `User "${rawId}" नहीं मिला।` });
  }
  const today = getTodayDateString();
  if (preserveStreak && Number(target.loginStreak || 0) > 0) {
    target.lastDailyCheckInDate = getYesterdayDateString(today);
  } else {
    target.lastDailyCheckInDate = '';
    target.loginStreak = 0;
  }
  saveDatabase(db);
  res.json({
    success: true,
    message: `✅ ${target.fullName} (${target.userId}) का Weekly Claim लॉक रीसेट हो गया — अब नया Claim Pop-up अनलॉक होगा।`,
    user: target,
  });
});

// F. Admin Panel Create Real Player Account (Individual Password, Username, Level, VIP Effect, Coins, Room ID)
app.post('/api/admin/users/create', (req, res) => {
  const {
    adminPassword,
    fullName,
    username,
    phone,
    email,
    password,
    coins = 0,
    charms = 0,
    gameLevel = 1,
    vipTier = 'none',
    frameType = 'standard',
    avatar,
    bio,
    clanName,
    roomNumber,
    vipRoomLabel,
  } = req.body || {};

  if (!isAdminRequestAuthorized(req)) {
    return res.status(401).json({ success: false, message: 'Unauthorized admin request' });
  }

  const cleanFullName = String(fullName || '').trim().replace(/\s+/g, ' ');
  const cleanPhone = normalizePhoneDigits(phone || '') || String(phone || '').trim();
  const cleanPassword = String(password || '').trim();

  if (!cleanFullName || !cleanPhone || cleanPassword.length < 3) {
    return res.status(400).json({
      success: false,
      message: 'प्लेयर का नाम, मोबाइल नंबर और कम से कम 3 अक्षर का पासवर्ड अनिवार्य है।',
    });
  }

  const normalizedInputUsername = username ? normalizeUsername(username) : '';
  if (normalizedInputUsername) {
    if (!isValidUsernameFormat(normalizedInputUsername)) {
      return res.status(400).json({
        success: false,
        message: 'Username में केवल a-z और 0-9 (3-24 अक्षर, बिना symbol) लिखें।',
      });
    }
    if (isUsernameTaken(db.users, normalizedInputUsername)) {
      return res.status(409).json({
        success: false,
        message: `@${normalizedInputUsername} पहले से किसी अन्य खिलाड़ी के पास है।`,
      });
    }
  }

  const cleanEmail = email ? String(email).trim().toLowerCase() : `${cleanPhone}@espgaming.club`;
  const existingPhoneOrEmail = db.users.find(
    u =>
      normalizePhoneDigits(u.phone) === cleanPhone ||
      (cleanEmail && (u.email || '').trim().toLowerCase() === cleanEmail)
  );
  if (existingPhoneOrEmail) {
    return res.status(409).json({
      success: false,
      message: `मोबाइल (${cleanPhone}) या ईमेल पहले से पंजीकृत है (${existingPhoneOrEmail.userId})।`,
    });
  }

  const newUserId = generateUniqueGamerUserId(cleanFullName);
  const newGamingId = newUserId;
  const finalUsername =
    normalizedInputUsername || generateUniqueDefaultUsername(cleanFullName, newUserId, newGamingId);

  let assignedRoomAddress = generateUniqueRoomId(cleanFullName, db.users, db.customVoiceRooms || []);
  let assignedVipRoom = false;
  if (roomNumber) {
    const cleanDigits = String(roomNumber).replace(/\D/g, '');
    if (cleanDigits.length >= 3 && cleanDigits.length <= 10) {
      const conflict = db.users.find(u => String(u.roomAddress || '').replace(/\D/g, '') === cleanDigits);
      if (conflict) {
        return res.status(409).json({
          success: false,
          message: `Room ID #${cleanDigits} पहले से ${conflict.fullName} के पास है।`,
        });
      }
      assignedRoomAddress = cleanDigits;
      assignedVipRoom = isVipFancyRoomNumber(cleanDigits);
    }
  }

  const levelNum = Math.max(1, Math.min(99, Math.round(Number(gameLevel) || 1)));
  const xpNum = Math.max(0, (levelNum - 1) * 150);
  const validVip: 'none' | 'silver' | 'gold' | 'diamond' = ['silver', 'gold', 'diamond'].includes(vipTier)
    ? vipTier
    : 'none';
  const resolvedFrame = String(frameType || (validVip === 'diamond' ? 'royal-dragon-crown' : validVip === 'gold' ? 'vip-gold' : 'standard'));
  const unlockedFrames = Array.from(new Set(['standard', resolvedFrame]));
  const initCoins = Math.max(0, Math.round(Number(coins) || 0));
  const initCharms = Math.max(0, Math.round(Number(charms) || 0));

  const newUser: UserProfile = normalizeUserRecord({
    id: `usr-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    userId: newUserId,
    gamingId: newGamingId,
    username: finalUsername,
    fullName: cleanFullName,
    phone: cleanPhone,
    email: cleanEmail,
    fullAddress: 'ESP PLAY Arena',
    paymentAddress: '',
    payoutUpiId: '',
    password: hashPassword(cleanPassword),
    profileSetupCompleted: false,
    sponsorId: db.settings.ownerSponsorId,
    sponsorName: db.settings.ownerName,
    chosenServiceCode: 'GAME',
    chosenServiceName: 'ESP GAMING & VOICE CLUB',
    joiningFee: 0,
    joiningDate: new Date().toISOString().split('T')[0],
    paymentUtr: 'ADMIN_CREATED_PLAYER',
    status: 'active',
    accountType: 'gamer',
    balance: 0,
    totalEarnings: 0,
    referralEarnings: 0,
    promoEarnings: 0,
    totalWithdrawn: 0,
    coins: initCoins,
    charms: initCharms,
    gameLevel: levelNum,
    gameXp: xpNum,
    vipTier: validVip,
    vipTitle: validVip === 'diamond' ? 'Diamond VIP' : validVip === 'gold' ? 'Gold VIP' : validVip === 'silver' ? 'Silver VIP' : '',
    unlockedFrames,
    frameType: resolvedFrame,
    unlockedRooms: ['default_dark'],
    roomTheme: 'default_dark',
    roomAddress: assignedRoomAddress,
    personalRoomId: assignedRoomAddress,
    isVipRoom: assignedVipRoom,
    vipRoomLabel: assignedVipRoom ? vipRoomLabel || 'VIP Royal' : '',
    followedRooms: [],
    houseName: `House of ${cleanFullName.split(' ')[0]}`,
    clanName: clanName ? String(clanName).trim() : 'Royal Warriors ESP',
    clanRole: 'Member',
    avatar: avatar || `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(finalUsername)}`,
    bio: bio ? String(bio).trim() : `Lv.${levelNum} ESP PLAY Challenger`,
    loginStreak: 1,
    claimedDays: [],
    friendsCount: 0,
    visitorCount: 0,
    role: 'member',
    createdAt: new Date().toISOString(),
    lastLogin: new Date().toISOString(),
  });

  db.users.push(newUser);
  ensurePersonalRoomForUser(db, newUser);
  saveDatabase(db);
  scheduleUserFirestoreSync(db, newUser.userId, cleanPassword);

  res.json({
    success: true,
    user: sanitizeUserForClient(newUser),
    message: `✅ नया खिलाड़ी "${newUser.fullName}" (@${newUser.username} | ID: ${newUser.userId} | Lv.${levelNum}) बन गया!`,
  });
});

// G. Voice Room Red Packet & Blue Packet Rain + Room Atmosphere Effect
app.post('/api/game/voice-rooms/:roomId/set-effect', (req, res) => {
  const { roomId } = req.params;
  const { userId, effect } = req.body || {};
  const caller = findAuthenticatedCaller(req, db);
  const actor = (userId ? db.users.find(u => u.userId === userId || u.id === userId) : undefined) || caller?.user;
  if (!isAdminRequestAuthorized(req) && !requireUserSession(req, res, actor)) return;
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(
    r => r.id.toLowerCase() === roomId.toLowerCase() || String(r.roomAddress || '').toLowerCase() === roomId.toLowerCase()
  );
  if (!room) return res.status(404).json({ success: false, message: 'Room not found' });

  const allowedEffects = ['none', 'sparkles', 'petals', 'fireflies', 'snow', 'neon_lasers'];
  const chosen = allowedEffects.includes(effect) ? effect : 'none';
  room.roomEffect = chosen as any;
  if (!room.chatMessages) room.chatMessages = [];
  room.chatMessages.push({
    id: `fx-${Date.now()}`,
    senderId: 'SYSTEM',
    sender: 'System',
    senderRoll: 'FX',
    text: `✨ Room atmosphere effect updated to: ${chosen.toUpperCase()}`,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  });
  if (room.chatMessages.length > 80) room.chatMessages = room.chatMessages.slice(-80);

  saveDatabase(db);
  res.json({
    success: true,
    roomEffect: room.roomEffect,
    roomPayload: buildRoomDetailPayload(room, userId),
  });
});

app.post('/api/game/voice-rooms/:roomId/drop-packet', (req, res) => {
  const { roomId } = req.params;
  const { userId, packetType = 'red', totalCoins = 100, maxClaims = 5, message = '' } = req.body || {};
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(
    r => r.id.toLowerCase() === roomId.toLowerCase() || String(r.roomAddress || '').toLowerCase() === roomId.toLowerCase()
  );
  const user = db.users.find(
    u =>
      (u.userId && userId && u.userId.toLowerCase() === String(userId).toLowerCase()) ||
      (u.id && userId && u.id.toLowerCase() === String(userId).toLowerCase())
  );
  if (!room) {
    return res.status(404).json({ success: false, message: 'Room or user not found' });
  }
  if (!requireUserSession(req, res, user)) {
    return;
  }

  const pType: 'red' | 'blue' = packetType === 'blue' ? 'blue' : 'red';
  const claimsCap = Math.max(2, Math.min(30, Math.round(Number(maxClaims) || 5)));
  const poolCoins = Math.max(claimsCap, Math.round(Number(totalCoins) || 50));

  if ((user.coins || 0) < poolCoins) {
    return res.status(400).json({
      success: false,
      code: 'INSUFFICIENT_COINS',
      message: `${pType === 'red' ? 'Red Packet' : 'Blue Packet'} बारिश के लिए ${poolCoins} Coins चाहिए (आपके पास ${user.coins || 0} Coins हैं)।`,
    });
  }

  const before = user.coins || 0;
  user.coins = before - poolCoins;
  user.totalCoinsSpent = (user.totalCoinsSpent || 0) + poolCoins;

  logCoinTransaction(db, user, {
    type: 'debit',
    category: 'packet_drop',
    categoryLabel: pType === 'red' ? 'Red Packet Rain' : 'Blue Packet Rain',
    amount: poolCoins,
    balanceBefore: before,
    balanceAfter: user.coins,
    description: `${pType === 'red' ? '🧧 लाल पैकेट' : '💠 नीला पैकेट'} बारिश रूम #${room.roomAddress} (${claimsCap} लोगों के लिए)`,
  });

  if (!Array.isArray(room.activePackets)) room.activePackets = [];
  const now = Date.now();
  room.activePackets = room.activePackets.filter(
    p => p.remainingCoins > 0 && p.claimedBy.length < p.maxClaims && new Date(p.expiresAt).getTime() > now
  );

  const packet = {
    id: `pkt-${now}-${Math.random().toString(36).substring(2, 6)}`,
    roomId: room.id,
    packetType: pType,
    senderUserId: user.userId,
    senderName: user.fullName,
    senderAvatar: user.avatar,
    totalCoins: poolCoins,
    remainingCoins: poolCoins,
    maxClaims: claimsCap,
    claimedBy: [],
    message: String(message || (pType === 'red' ? '🧧 सबके लिए लकी लाल पैकेट बारिश!' : '💠 नीला VIP + EXP पैकेट बारिश!')).trim(),
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 10 * 60 * 1000).toISOString(),
  };
  room.activePackets.unshift(packet);

  if (!room.chatMessages) room.chatMessages = [];
  room.chatMessages.push({
    id: `pktmsg-${now}`,
    senderId: user.userId,
    sender: pType === 'red' ? '🧧 RED PACKET RAIN' : '💠 BLUE PACKET RAIN',
    senderRoll: user.userId,
    isGift: true,
    text: `${pType === 'red' ? '🧧' : '💠'} ${user.fullName} ने रूम में ${poolCoins} Coins (${claimsCap} पैकेट्स) की बारिश की! तुरंत टैप करके लूटें!`,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  });
  if (room.chatMessages.length > 80) room.chatMessages = room.chatMessages.slice(-80);

  incrementUserTaskProgress(user, 'gift_sent', 1);
  saveDatabase(db);

  res.json({
    success: true,
    packet,
    user: sanitizeUserForRequest(user, req),
    roomPayload: buildRoomDetailPayload(room, user.userId),
    message: `${pType === 'red' ? '🧧 लाल पैकेट' : '💠 नीला पैकेट'} बारिश शुरू हो गई!`,
  });
});

app.post('/api/game/voice-rooms/:roomId/claim-packet', (req, res) => {
  const { roomId } = req.params;
  const { userId, packetId } = req.body || {};
  const rooms = getOrCreateRooms(db);
  const room = rooms.find(
    r => r.id.toLowerCase() === roomId.toLowerCase() || String(r.roomAddress || '').toLowerCase() === roomId.toLowerCase()
  );
  const user = db.users.find(
    u =>
      (u.userId && userId && u.userId.toLowerCase() === String(userId).toLowerCase()) ||
      (u.id && userId && u.id.toLowerCase() === String(userId).toLowerCase())
  );
  if (!room) {
    return res.status(404).json({ success: false, message: 'Room or user not found' });
  }
  if (!requireUserSession(req, res, user)) {
    return;
  }

  const packets = Array.isArray(room.activePackets) ? room.activePackets : [];
  const packet = packets.find(p => p.id === packetId);
  if (!packet) {
    return res.status(404).json({ success: false, message: 'पैकेट समाप्त हो गया है या उपलब्ध नहीं है।' });
  }
  if (packet.claimedBy.some(c => c.userId === user.userId)) {
    return res.status(400).json({ success: false, message: 'आप इस पैकेट से कॉइन्स पहले ही प्राप्त कर चुके हैं!' });
  }
  if (packet.remainingCoins <= 0 || packet.claimedBy.length >= packet.maxClaims) {
    return res.status(400).json({ success: false, message: 'यह पैकेट पूरी तरह लूटा जा चुका है!' });
  }

  const remainingSlots = Math.max(1, packet.maxClaims - packet.claimedBy.length);
  let coinsWon = 1;
  if (remainingSlots === 1) {
    coinsWon = packet.remainingCoins;
  } else {
    const maxAllowed = Math.max(1, packet.remainingCoins - (remainingSlots - 1));
    const avgShare = Math.max(1, Math.floor((packet.remainingCoins / remainingSlots) * 1.7));
    coinsWon = Math.min(maxAllowed, Math.max(1, Math.floor(Math.random() * avgShare) + 1));
  }
  const xpWon = packet.packetType === 'blue' ? 12 : 4;

  packet.remainingCoins = Math.max(0, packet.remainingCoins - coinsWon);
  packet.claimedBy.push({
    userId: user.userId,
    fullName: user.fullName,
    coinsWon,
    xpWon,
    claimedAt: new Date().toISOString(),
  });

  const before = user.coins || 0;
  user.coins = before + coinsWon;
  user.gameXp = (user.gameXp || 0) + xpWon;
  user.gameLevel = Math.max(user.gameLevel || 1, 1 + Math.floor(user.gameXp / 150));

  logCoinTransaction(db, user, {
    type: 'credit',
    category: 'packet_claim',
    categoryLabel: packet.packetType === 'red' ? 'Red Packet Won' : 'Blue Packet Won',
    amount: coinsWon,
    balanceBefore: before,
    balanceAfter: user.coins,
    description: `${packet.packetType === 'red' ? '🧧' : '💠'} ${packet.senderName} के पैकेट से +${coinsWon} Coins व +${xpWon} EXP मिले!`,
  });

  if (!room.chatMessages) room.chatMessages = [];
  room.chatMessages.push({
    id: `pktclaim-${Date.now()}`,
    senderId: 'SYSTEM',
    sender: 'System',
    senderRoll: 'PACKET',
    text: `${packet.packetType === 'red' ? '🧧' : '💠'} ${user.fullName} ने पैकेट से +${coinsWon} 🪙${xpWon > 5 ? ` (+${xpWon} EXP)` : ''} जीते!`,
    time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  });
  if (room.chatMessages.length > 80) room.chatMessages = room.chatMessages.slice(-80);

  saveDatabase(db);
  res.json({
    success: true,
    coinsWon,
    xpWon,
    packetType: packet.packetType,
    packet,
    user: sanitizeUserForRequest(user, req),
    roomPayload: buildRoomDetailPayload(room, user.userId),
    message: `🎉 बधाई हो! +${coinsWon} Coins${packet.packetType === 'blue' ? ` व +${xpWon} EXP` : ''} मिले!`,
  });
});

// H. Server-Synced 1-on-1 DM Messages, Game Invites & Personal Locked Room Invites
app.get('/api/dm/thread', (req, res) => {
  const userId = String(req.query.userId || '').trim();
  const peerId = String(req.query.peerId || '').trim();
  if (!userId) {
    return res.status(400).json({ success: false, message: 'userId required' });
  }
  const viewer = db.users.find(u => u.userId === userId || u.id === userId);
  if (!requireUserSession(req, res, viewer)) {
    return;
  }
  const all = Array.isArray(db.directMessages) ? db.directMessages : [];
  if (!peerId) {
    const mine = all.filter(m => m.fromUserId === viewer.userId || m.toUserId === viewer.userId);
    return res.json({ success: true, messages: mine.slice(-150) });
  }
  const thread = all.filter(
    m =>
      (m.fromUserId === viewer.userId && m.toUserId === peerId) ||
      (m.fromUserId === peerId && m.toUserId === viewer.userId)
  );
  res.json({ success: true, messages: thread.slice(-120) });
});

app.post('/api/dm/send', (req, res) => {
  const {
    fromUserId,
    toUserId,
    text,
    inviteType,
    gameKey,
    gameName,
    roomAddress,
    roomTitle,
    passcode,
  } = req.body || {};

  const sender = db.users.find(u => u.userId === fromUserId || u.id === fromUserId);
  if (!requireUserSession(req, res, sender)) {
    return;
  }
  const recipient = db.users.find(u => u.userId === toUserId || u.id === toUserId);
  if (!recipient) {
    return res.status(404).json({ success: false, message: 'Sender or recipient not found' });
  }
  const cleanText = String(text || '').trim();
  if (!cleanText && !inviteType) {
    return res.status(400).json({ success: false, message: 'Message text required' });
  }

  if (!Array.isArray(db.directMessages)) db.directMessages = [];
  const msgRecord = {
    id: `dm-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
    fromUserId: sender.userId,
    fromName: sender.fullName,
    fromAvatar: sender.avatar,
    toUserId: recipient.userId,
    text:
      cleanText ||
      (inviteType === 'game'
        ? `🎮 ${sender.fullName} ने आपको "${gameName || gameKey}" खेलने के लिए आमंत्रित किया है!`
        : `🔒 ${sender.fullName} ने आपको पर्सनल लॉक रूम #${roomAddress} में आमंत्रित किया है!`),
    inviteType: inviteType === 'game' || inviteType === 'locked_room' ? inviteType : undefined,
    gameKey: gameKey ? String(gameKey) : undefined,
    gameName: gameName ? String(gameName) : undefined,
    roomAddress: roomAddress ? String(roomAddress) : undefined,
    roomTitle: roomTitle ? String(roomTitle) : undefined,
    passcode: passcode ? String(passcode) : undefined,
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    createdAt: new Date().toISOString(),
  };
  db.directMessages.push(msgRecord);
  if (db.directMessages.length > 2000) {
    db.directMessages = db.directMessages.slice(-2000);
  }

  incrementUserTaskProgress(sender, 'chat_sent', 1);

  if (inviteType) {
    db.notifications.unshift({
      id: `notif-dm-${Date.now()}`,
      userId: recipient.userId,
      title:
        inviteType === 'game'
          ? `🎮 ${sender.fullName} ने गेम इनवाइट भेजा!`
          : `🔒 ${sender.fullName} ने लॉक रूम इनवाइट भेजा!`,
      message: msgRecord.text,
      type: 'system',
      date: new Date().toLocaleDateString('hi-IN'),
      read: false,
    });
  }

  saveDatabase(db);
  const thread = db.directMessages.filter(
    m =>
      (m.fromUserId === sender.userId && m.toUserId === recipient.userId) ||
      (m.fromUserId === recipient.userId && m.toUserId === sender.userId)
  );
  res.json({ success: true, message: msgRecord, thread: thread.slice(-120), user: sanitizeUserForRequest(sender, req) });
});

async function startServer() {
  try {
    const restoreRes = await restoreDatabaseFromFirestore(db);
    if (restoreRes.restored) {
      console.log(`☁️ [FirestoreAutoRestore] Merged/restored ${restoreRes.restoredUsers} users (total: ${restoreRes.totalUsers}).`);
    }
    await ensureServerIntakeRsaKeys(db);
    const sealedPull = await pullSealedRegistrationsIntoDb(db);
    if (sealedPull.imported > 0) {
      console.log(`📥 [SealedIntake] Imported ${sealedPull.imported} GitHub Pages / cross-origin registrations.`);
    }
  } catch (err: any) {
    console.warn('[FirestoreAutoRestore] Startup restore skipped:', err?.message || err);
  }
  const migratedCount = migratePlaintextPasswords(db);
  ensureUniqueIdentityIntegrity(db);
  if (migratedCount > 0) {
    console.log(`🔐 [SecurityMigration] Migrated ${migratedCount} plaintext credentials/flags to $scrypt$ hashes.`);
  }
  saveDatabase(db);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  const httpServer = http.createServer(app);

  attachLiveRealtimeEngine(httpServer, {
    getUsers: () => db.users,
    saveDatabase: () => saveDatabase(db),
    logCoinTransaction: (user, params) => logCoinTransaction(db, user, params),
    calculateLevelFromXp,
    getPublicChatHistory: () => {
      if (!Array.isArray(db.publicLoungeChat)) db.publicLoungeChat = [];
      return db.publicLoungeChat;
    },
    pushPublicChatMessage: (msg) => {
      if (!Array.isArray(db.publicLoungeChat)) db.publicLoungeChat = [];
      db.publicLoungeChat.push(msg);
      if (db.publicLoungeChat.length > 100) {
        db.publicLoungeChat = db.publicLoungeChat.slice(-100);
      }
    },
    onVoiceRoomChatFromWs: (roomId, sender, text) => {
      const rooms = getOrCreateRooms(db);
      const room = rooms.find(
        r => r.id.toLowerCase() === roomId.toLowerCase() || String(r.roomAddress || '').toLowerCase() === roomId.toLowerCase()
      );
      if (!room) return;
      if (!Array.isArray(room.chatMessages)) room.chatMessages = [];
      room.chatMessages.push({
        id: `vws-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        senderId: sender.userId,
        sender: sender.fullName,
        senderRoll: sender.userId,
        senderAvatar: sender.avatar,
        text,
        time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      });
      if (room.chatMessages.length > 80) {
        room.chatMessages = room.chatMessages.slice(-80);
      }
      saveDatabase(db);
    },
    verifyUserSessionToken: (user, token) => {
      if (!token) return false;
      if (Array.isArray(user.terminatedTokens) && user.terminatedTokens.includes(token)) {
        return false;
      }
      const sess = Array.isArray(user.activeSessions)
        ? user.activeSessions.find(s => s.token === token)
        : undefined;
      if (!sess) return false;
      sess.lastActive = new Date().toISOString();
      return true;
    },
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 ESP Server + Live WebSocket Engine running on http://0.0.0.0:${PORT}`);
    setTimeout(() => {
      void syncAllDatabaseToFirestore(db).catch((err) => {
        console.warn('[FirestoreAutoSync] Startup sync warning:', err?.message || err);
      });
    }, 1500);
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err);
});
