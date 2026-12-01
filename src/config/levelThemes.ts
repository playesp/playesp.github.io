export interface LevelVisualTheme {
  tierId: 'rookie' | 'challenger' | 'contender' | 'tactician' | 'sovereign' | 'mythic';
  tierName: string;
  hindiTitle: string;
  badgeLabel: string;
  minLevel: number;
  maxLevel: number | null;
  icon: string;
  headerGradient: string;
  coverGradient: string;
  ringGradient: string;
  accentBg: string;
  accentText: string;
  accentBorder: string;
  progressGradient: string;
  cardBorder: string;
  perks: string[];
  nextTierHint: string;
}

const LEVEL_THEMES: LevelVisualTheme[] = [
  {
    tierId: 'rookie',
    tierName: 'Rookie Starter',
    hindiTitle: 'रूकी स्टार्टर प्रोफाइल',
    badgeLabel: 'TIER I · ROOKIE',
    minLevel: 1,
    maxLevel: 4,
    icon: '🌱',
    headerGradient: 'from-sky-100 via-blue-50 to-white',
    coverGradient: 'from-slate-800 via-sky-900 to-blue-950',
    ringGradient: 'from-sky-400 to-blue-600',
    accentBg: 'bg-sky-50',
    accentText: 'text-sky-800',
    accentBorder: 'border-sky-200',
    progressGradient: 'from-sky-500 to-blue-600',
    cardBorder: 'border-sky-200/80',
    perks: ['Starter Voice Seat Access', 'Daily Check-In +EXP', 'Basic Profile Card'],
    nextTierHint: 'Lv.5 पर Rising Challenger प्रोफाइल अनलॉक होगी',
  },
  {
    tierId: 'challenger',
    tierName: 'Rising Challenger',
    hindiTitle: 'राइजिंग चैलेंजर प्रोफाइल',
    badgeLabel: 'TIER II · CHALLENGER',
    minLevel: 5,
    maxLevel: 9,
    icon: '⚡',
    headerGradient: 'from-emerald-100 via-teal-50 to-white',
    coverGradient: 'from-emerald-950 via-teal-900 to-slate-900',
    ringGradient: 'from-emerald-400 to-teal-600',
    accentBg: 'bg-emerald-50',
    accentText: 'text-emerald-800',
    accentBorder: 'border-emerald-200',
    progressGradient: 'from-emerald-500 to-teal-600',
    cardBorder: 'border-emerald-200/80',
    perks: ['Emerald Crest Banner', 'PK Challenge Priority', 'Custom Room Bio Tag'],
    nextTierHint: 'Lv.10 पर Elite Contender प्रोफाइल अनलॉक होगी',
  },
  {
    tierId: 'contender',
    tierName: 'Elite Contender',
    hindiTitle: 'एलीट कंटेंडर प्रोफाइल',
    badgeLabel: 'TIER III · CONTENDER',
    minLevel: 10,
    maxLevel: 19,
    icon: '🛡️',
    headerGradient: 'from-blue-100 via-indigo-50 to-white',
    coverGradient: 'from-blue-950 via-indigo-900 to-slate-950',
    ringGradient: 'from-blue-500 to-indigo-600',
    accentBg: 'bg-indigo-50',
    accentText: 'text-indigo-800',
    accentBorder: 'border-indigo-200',
    progressGradient: 'from-blue-600 to-indigo-600',
    cardBorder: 'border-indigo-200/80',
    perks: ['Cobalt Armor Header', 'Clan Officer Spotlight', 'Arena Rank Emblem'],
    nextTierHint: 'Lv.20 पर Master Tactician प्रोफाइल अनलॉक होगी',
  },
  {
    tierId: 'tactician',
    tierName: 'Master Tactician',
    hindiTitle: 'मास्टर टैक्टिशियन प्रोफाइल',
    badgeLabel: 'TIER IV · MASTER',
    minLevel: 20,
    maxLevel: 34,
    icon: '🔮',
    headerGradient: 'from-violet-100 via-purple-50 to-white',
    coverGradient: 'from-purple-950 via-violet-900 to-indigo-950',
    ringGradient: 'from-violet-500 to-purple-700',
    accentBg: 'bg-purple-50',
    accentText: 'text-purple-800',
    accentBorder: 'border-purple-200',
    progressGradient: 'from-violet-500 to-purple-600',
    cardBorder: 'border-purple-200/80',
    perks: ['Amethyst Aura Card', 'Priority Voice Stage Tag', 'Master Arena Crest'],
    nextTierHint: 'Lv.35 पर Grandmaster Sovereign प्रोफाइल अनलॉक होगी',
  },
  {
    tierId: 'sovereign',
    tierName: 'Grandmaster Sovereign',
    hindiTitle: 'ग्रैंडमास्टर सॉवरेन प्रोफाइल',
    badgeLabel: 'TIER V · SOVEREIGN',
    minLevel: 35,
    maxLevel: 49,
    icon: '👑',
    headerGradient: 'from-amber-100 via-yellow-50 to-white',
    coverGradient: 'from-amber-950 via-yellow-900 to-stone-950',
    ringGradient: 'from-amber-400 via-yellow-500 to-orange-600',
    accentBg: 'bg-amber-50',
    accentText: 'text-amber-900',
    accentBorder: 'border-amber-300',
    progressGradient: 'from-amber-500 to-orange-600',
    cardBorder: 'border-amber-300/80',
    perks: ['24K Sovereign Header', 'Royal Room Host Emblem', 'Hall of Fame Aura'],
    nextTierHint: 'Lv.50 पर Mythic Emperor सर्वोच्च प्रोफाइल अनलॉक होगी',
  },
  {
    tierId: 'mythic',
    tierName: 'Mythic Emperor',
    hindiTitle: 'मिथिक एम्परर सर्वोच्च प्रोफाइल',
    badgeLabel: 'TIER VI · MYTHIC',
    minLevel: 50,
    maxLevel: null,
    icon: '🐉',
    headerGradient: 'from-rose-100 via-amber-50 to-white',
    coverGradient: 'from-rose-950 via-red-900 to-amber-950',
    ringGradient: 'from-rose-500 via-amber-400 to-yellow-500',
    accentBg: 'bg-rose-50',
    accentText: 'text-rose-800',
    accentBorder: 'border-rose-300',
    progressGradient: 'from-rose-600 via-orange-500 to-amber-500',
    cardBorder: 'border-rose-300/80',
    perks: ['Dragon Imperial Crest', 'Mythic Sovereign Aura', 'Legend Hall Recognition'],
    nextTierHint: 'सर्वोच्च Mythic Emperor स्तर सक्रिय है',
  },
];

export function getLevelVisualTheme(rawLevel?: number): LevelVisualTheme {
  const level = Math.max(1, Math.floor(Number(rawLevel) || 1));
  for (const theme of LEVEL_THEMES) {
    if (level >= theme.minLevel && (theme.maxLevel === null || level <= theme.maxLevel)) {
      return theme;
    }
  }
  return LEVEL_THEMES[0];
}
