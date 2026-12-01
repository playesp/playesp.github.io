import React, { useState, useEffect, useCallback } from 'react';
import confetti from 'canvas-confetti';
import {
  DoorOpen,
  Sparkles,
  Shield,
  Zap,
  Trophy,
  CheckCircle2,
  Briefcase,
  Layers,
  X,
  CreditCard,
  Crown,
  Gift,
  UserCheck,
  ChevronRight,
  BookOpen,
  Lightbulb,
  Heart,
  Home,
  LogOut,
  ShieldAlert,
  Gamepad2,
  LayoutGrid,
} from 'lucide-react';
import type { UserProfile, DailyGameHubData } from '../../types/index.ts';
import { sound8D } from '../../services/sound8d.ts';
import { api } from '../../services/api.ts';
import { getFrameByVariant, getVipConfig } from '../../config/economy.ts';
import { COIN_UTILITY_BOOSTERS } from '../../config/dailyGameIntel.ts';
import type { GameKey } from './InteractiveGameArenaModal.tsx';

// Static asset imports for Vite / GitHub Pages bundle parity
import spyBannerArt from '../../assets/images/game_spy_banner_1796116442361.jpg';
import liarsBannerArt from '../../assets/images/game_liars_banner_1796116443036.jpg';
import alpacaMascotArt from '../../assets/images/game_alpaca_mascot_1796116442644.jpg';
import werewolfSpaceArt from '../../assets/images/game_werewolf_space_1796116444180.jpg';
import bingoBoardArt from '../../assets/images/game_bingo_board_1796116443384.jpg';
import micGrabArt from '../../assets/images/game_mic_grab_1796116444427.jpg';

interface WePlayHomeLobbyProps {
  user: UserProfile;
  onUpdateUser?: (updatedUser: UserProfile) => void;
  onOpenRanking: () => void;
  onOpenTasks: () => void;
  onOpenFriends: () => void;
  onOpenVoiceRoom: () => void;
  onOpenGame: (gameKey: GameKey) => void;
  onOpenWeeklyRewards?: () => void;
  onOpenRecharge: () => void;
  onOpenProfile?: () => void;
  onOpenChats?: () => void;
  onOpenAvatarCustomizer?: () => void;
  onOpenDailyMissions?: () => void;
  onOpenDailySpin?: () => void;
  onOpenGiftCards?: () => void;
  onOpenEarningSetup?: () => void;
  onOpenServicesSetup?: () => void;
  onOpenIncomeUpgrade?: () => void;
  onOpenClans?: () => void;
  onOpenRelationships?: () => void;
  onOpenFamily?: () => void;
  onOpenMyHome?: () => void;
  onOpenEvents?: () => void;
  onOpenGiftWall?: () => void;
  onLogout?: () => void;
  isAdmin?: boolean;
  onOpenAdmin?: () => void;
  onOpenTypingAcademy?: () => void;
  onOpenLiveLounge?: () => void;
  onOpen3DStudio?: () => void;
  onOpenShop?: () => void;
}

const ArtGameCard: React.FC<{
  title: string;
  bgStyle: string;
  artSrc?: string;
  customVisual?: React.ReactNode;
  onClick: () => void;
  isFullWidth?: boolean;
  cornerTag?: React.ReactNode;
  cornerTagClass?: string;
  timerChip?: string;
}> = ({
  title,
  bgStyle,
  artSrc,
  customVisual,
  onClick,
  isFullWidth = false,
  cornerTag,
  cornerTagClass = 'bg-[#ffe44d] text-[#6d4500]',
  timerChip,
}) => {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <button
      type="button"
      onClick={() => {
        sound8D.play8DChime(520, 'click');
        onClick();
      }}
      style={{ background: bgStyle }}
      className="relative w-full h-full min-h-0 rounded-2xl shadow-[0_2px_10px_rgba(15,23,42,0.06)] hover:shadow-md active:scale-[0.985] transition-all duration-150 overflow-hidden flex items-center text-left cursor-pointer group select-none"
    >
      {/* Background illustration positioned seamlessly on the right */}
      {artSrc && !imgFailed ? (
        <img
          src={artSrc}
          alt={title}
          referrerPolicy="no-referrer"
          onError={() => setImgFailed(true)}
          className={`absolute inset-y-0 right-0 h-full object-cover pointer-events-none transition-transform duration-300 group-hover:scale-105 ${
            isFullWidth ? 'w-[66%] sm:w-[58%] object-right' : 'w-[68%] object-right'
          }`}
          style={{
            WebkitMaskImage:
              'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.45) 18%, black 38%, black 100%)',
            maskImage:
              'linear-gradient(to right, transparent 0%, rgba(0,0,0,0.45) 18%, black 38%, black 100%)',
          }}
        />
      ) : (
        customVisual && (
          <div className="absolute right-2 sm:right-3 inset-y-0 flex items-center justify-end pointer-events-none transition-transform duration-300 group-hover:scale-105">
            {customVisual}
          </div>
        )
      )}

      {/* Subtle glossy top edge */}
      <div className="absolute inset-x-0 top-0 h-[35%] bg-gradient-to-b from-white/14 to-transparent pointer-events-none" />

      {/* Top-left corner tag (Popular / New) */}
      {cornerTag && (
        <span
          className={`absolute top-0 left-0 px-2 sm:px-2.5 py-[1px] sm:py-0.5 rounded-br-xl rounded-tl-2xl text-[9px] sm:text-[10px] font-black tracking-wide z-20 flex items-center gap-0.5 shadow-2xs ${cornerTagClass}`}
        >
          {cornerTag}
        </span>
      )}

      {/* Card Title with fluid viewport clamp */}
      <div
        className={`relative z-10 flex flex-col justify-center ${
          isFullWidth ? 'pl-3.5 sm:pl-6 max-w-[55%]' : 'pl-2.5 sm:pl-4 max-w-[60%]'
        } ${cornerTag ? 'pt-2.5 sm:pt-3' : ''}`}
      >
        <h3
          className={`font-black text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.28)] leading-[1.12] tracking-tight ${
            isFullWidth
              ? 'text-[clamp(0.95rem,2.6dvh,1.35rem)]'
              : 'text-[clamp(0.8rem,2.1dvh,1.1rem)]'
          }`}
        >
          {title}
        </h3>
      </div>

      {/* Bottom-right live timer chip (Mic Grab) */}
      {timerChip && (
        <span className="absolute bottom-1 right-1.5 sm:bottom-1.5 sm:right-2 z-20 px-1.5 sm:px-2 py-0.5 rounded-full bg-slate-950/65 backdrop-blur-xs text-white text-[9px] sm:text-[10px] font-bold tabular-nums tracking-tight">
          {timerChip}
        </span>
      )}
    </button>
  );
};

const ALL_GAMES_DIRECTORY: Array<{
  key: GameKey;
  title: string;
  subtitle: string;
  emoji: string;
  gradient: string;
  tag?: string;
}> = [
  { key: 'spy', title: "Who's the Spy", subtitle: 'Deduction Party', emoji: '🕵️‍♂️', gradient: 'from-[#1d64ff] to-[#1698ff]', tag: 'Hot' },
  { key: 'liars_party', title: "Liar's Party", subtitle: 'Bluff & Cards', emoji: '🎭', gradient: 'from-[#6b2416] to-[#9b4832]', tag: 'Hot' },
  { key: 'crazy_alpaca', title: 'Crazy Alpaca', subtitle: 'Fast Arcade', emoji: '🦙', gradient: 'from-[#8fd400] to-[#68b300]', tag: 'Popular' },
  { key: 'werewolf', title: 'Space Werewolf', subtitle: 'Night & Vote', emoji: '🐺', gradient: 'from-[#4daeff] to-[#2574f0]' },
  { key: 'bingo', title: 'Bingo Live', subtitle: 'Tambola Hall', emoji: '🎱', gradient: 'from-[#7b61ff] to-[#5b43e4]', tag: 'New' },
  { key: 'mic_grab', title: 'Mic Grab', subtitle: 'Live Stage Mic', emoji: '🎙️', gradient: 'from-[#ff88b2] to-[#ff5d94]' },
  { key: 'pool', title: '8-Ball Pool', subtitle: 'Cue Billiards', emoji: '🎱', gradient: 'from-[#8f7866] to-[#685342]' },
  { key: 'spin', title: 'Lucky Spin', subtitle: 'Spin & Win', emoji: '🎡', gradient: 'from-[#e4bc79] to-[#c49245]' },
  { key: 'ludo', title: 'Ludo 3D', subtitle: '4-Player Race', emoji: '🎲', gradient: 'from-[#9333ea] to-[#6d28d9]' },
  { key: 'cards', title: 'Oh My Card', subtitle: 'Card Duel PK', emoji: '🃏', gradient: 'from-[#22c55e] to-[#15803d]' },
  { key: 'snake', title: 'Snake Rush', subtitle: 'Live Arena', emoji: '🐍', gradient: 'from-[#10b981] to-[#047857]' },
  { key: 'drawing', title: 'Guess Drawing', subtitle: 'Sketch & Guess', emoji: '✏️', gradient: 'from-[#06b6d4] to-[#0284c7]' },
  { key: 'hide_seek', title: 'Hide & Seek', subtitle: 'Stealth Hunt', emoji: '👀', gradient: 'from-[#38bdf8] to-[#0369a1]' },
  { key: 'trickster', title: "Trickster's Cafe", subtitle: 'Cafe Bluff', emoji: '🐊', gradient: 'from-[#b91c1c] to-[#7f1d1d]' },
  { key: 'word_bomb', title: 'Word Bomb', subtitle: 'Speed Syllables', emoji: '💣', gradient: 'from-[#e11d48] to-[#9f1239]', tag: 'Fast' },
  { key: 'liars_dice', title: "Liar's Dice", subtitle: 'Dice Bluff', emoji: '🎲', gradient: 'from-[#d97706] to-[#92400e]', tag: 'New' },
];

export const WePlayHomeLobby: React.FC<WePlayHomeLobbyProps> = ({
  user,
  onUpdateUser,
  onOpenRanking,
  onOpenTasks,
  onOpenFriends,
  onOpenVoiceRoom,
  onOpenGame,
  onOpenWeeklyRewards,
  onOpenRecharge,
  onOpenProfile,
  onOpenAvatarCustomizer,
  onOpenGiftCards,
  onOpenEarningSetup,
  onOpenServicesSetup,
  onOpenIncomeUpgrade,
  onOpenClans,
  onOpenRelationships,
  onOpenFamily,
  onOpenMyHome,
  onOpenEvents,
  onOpenGiftWall,
  onLogout,
  isAdmin,
  onOpenAdmin,
  onOpenTypingAcademy,
  onOpenLiveLounge,
  onOpen3DStudio,
  onOpenShop,
}) => {
  const frameItem = getFrameByVariant(user.frameType || 'standard');
  const vipCfg = getVipConfig(user.vipTier);

  const [hub, setHub] = useState<DailyGameHubData | null>(null);
  const [hasPendingTasks, setHasPendingTasks] = useState(false);
  const [showMoreGamesModal, setShowMoreGamesModal] = useState(false);
  const [showMeMenuModal, setShowMeMenuModal] = useState(false);
  const [showDailyIntelModal, setShowDailyIntelModal] = useState(false);
  const [submittingQuiz, setSubmittingQuiz] = useState(false);
  const [quizFeedback, setQuizFeedback] = useState<{
    selectedIndex: number;
    correctIndex: number;
    isCorrect: boolean;
    explanation: string;
    message: string;
  } | null>(null);
  const [buyingBoosterId, setBuyingBoosterId] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const loadDailyState = useCallback(async () => {
    if (!user?.userId) return;
    try {
      const [hubData, tasksData] = await Promise.all([
        api.getDailyGameHub(user.userId).catch(() => null),
        api.getTasksStatus(user.userId).catch(() => null),
      ]);
      if (hubData) setHub(hubData);
      const canClaimCheckIn = Boolean(hubData?.checkIn?.canClaimToday);
      const claimableTask = Boolean(
        tasksData?.tasks?.some((t: any) => t.isCompleted && !t.isClaimed)
      );
      const claimableActChest = Boolean(
        tasksData?.activenessChests?.some((c: any) => c.isUnlocked && !c.isClaimed)
      );
      const claimableGrowth = Boolean(
        tasksData?.growthTasks?.some((g: any) => g.isCompleted && !g.isClaimed)
      );
      const claimableFamily = Boolean(
        tasksData?.familyTasks?.some((f: any) => f.isCompleted && !f.isClaimed)
      );
      setHasPendingTasks(
        canClaimCheckIn || claimableTask || claimableActChest || claimableGrowth || claimableFamily
      );
    } catch {
      // keep silent
    }
  }, [user?.userId]);

  useEffect(() => {
    loadDailyState();
  }, [loadDailyState, user.coins, user.totalGamesPlayed, user.lastDailyCheckInDate, user.dailyQuizDate]);

  useEffect(() => {
    const handleOpenMe = () => setShowMeMenuModal(true);
    window.addEventListener('esp-open-me-menu', handleOpenMe);
    return () => window.removeEventListener('esp-open-me-menu', handleOpenMe);
  }, []);

  const showTimedBanner = (type: 'success' | 'error', text: string) => {
    setActionBanner({ type, text });
    setTimeout(() => {
      setActionBanner((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  };

  const handleAnswerQuiz = async (idx: number) => {
    if (submittingQuiz || hub?.quiz.alreadyAnswered) return;
    setSubmittingQuiz(true);
    try {
      const res = await api.answerDailyQuiz(user.userId, idx);
      if (res.hub) setHub(res.hub);
      if (res.user && onUpdateUser) onUpdateUser(res.user);
      setQuizFeedback({
        selectedIndex: idx,
        correctIndex: res.correctIndex,
        isCorrect: res.isCorrect,
        explanation: res.explanation,
        message: res.message,
      });
      if (res.isCorrect) {
        sound8D.play8DChime(660, 'win');
        confetti({ particleCount: 60, spread: 55, origin: { y: 0.6 } });
      } else {
        sound8D.play8DChime(400, 'click');
      }
      showTimedBanner('success', res.message);
    } catch (err: any) {
      showTimedBanner('error', err?.message || 'क्विज़ सबमिट नहीं हो सका');
    } finally {
      setSubmittingQuiz(false);
    }
  };

  const handleBuyBooster = async (boosterId: 'booster_2x_24h' | 'streak_shield') => {
    if (buyingBoosterId) return;
    setBuyingBoosterId(boosterId);
    try {
      const res = await api.buyCoinBooster(user.userId, boosterId);
      if (res.hub) setHub(res.hub);
      if (res.user && onUpdateUser) onUpdateUser(res.user);
      sound8D.play8DChime(600, 'win');
      confetti({ particleCount: 55, spread: 50, origin: { y: 0.7 } });
      showTimedBanner('success', res.message);
    } catch (err: any) {
      showTimedBanner('error', err?.message || 'कॉइन बूस्टर खरीदने में समस्या');
    } finally {
      setBuyingBoosterId(null);
    }
  };

  const coinBoosterActive = Boolean(
    hub?.freePlay.coinBoosterActive ||
      (user.coinBoosterUntil && new Date(user.coinBoosterUntil).getTime() > Date.now())
  );
  const streakShieldsCount = hub?.checkIn.streakShields ?? user.streakShields ?? 0;

  return (
    <div className="w-full h-[calc(100dvh-56px)] sm:h-[calc(100dvh-62px)] overflow-hidden bg-white text-slate-900 px-3 sm:px-5 pt-[clamp(4px,0.9dvh,10px)] pb-[clamp(4px,0.9dvh,10px)] max-w-[460px] sm:max-w-[580px] md:max-w-[700px] lg:max-w-[780px] mx-auto select-none font-sans flex flex-col justify-between md:border-x md:border-slate-100">
      {/* 1. AUTO-ADJUST TOP HEADER BAR (Matches Screenshot + Quick Menu/Options) */}
      <header className="shrink-0 flex items-center justify-between gap-2 pb-[clamp(2px,0.5dvh,6px)]">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onOpenProfile || onOpenAvatarCustomizer}
            className="relative cursor-pointer transition hover:scale-105 shrink-0"
            title={user.username ? `@${user.username}` : user.fullName}
          >
            <div
              className={`w-[clamp(34px,4.8dvh,44px)] h-[clamp(34px,4.8dvh,44px)] rounded-full p-[1.5px] bg-gradient-to-tr ${frameItem.glowColor} shadow-xs flex items-center justify-center`}
            >
              <div className="w-full h-full rounded-full overflow-hidden bg-slate-100 border border-white">
                <img
                  src={user.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${user.userId}`}
                  alt={user.fullName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
            </div>
            {vipCfg && (
              <span className="absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full bg-white border border-slate-200 flex items-center justify-center text-[8px] shadow-2xs">
                {vipCfg.icon}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onOpenRecharge}
            className="flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-0.5 rounded-full hover:bg-amber-50 transition cursor-pointer group shrink-0"
            title="Coins & Recharge"
          >
            <span className="w-4 h-4 sm:w-5 sm:h-5 rounded-full bg-gradient-to-br from-[#ffe066] via-[#fbbf24] to-[#d97706] shadow-2xs border border-amber-300 flex items-center justify-center">
              <span className="w-2 h-2 sm:w-2.5 sm:h-2.5 rounded-sm bg-amber-100/80 border border-amber-500/40 block" />
            </span>
            <span className="font-bold text-[clamp(0.82rem,2dvh,0.98rem)] text-slate-800 tabular-nums tracking-tight">
              {(user.coins ?? 0).toLocaleString()}
            </span>
            <span className="text-[#e6a23c] font-black text-sm sm:text-base leading-none group-hover:scale-125 transition">
              +
            </span>
          </button>
        </div>

        {/* Right Quick Buttons: Duelo + Events + All Options */}
        <div className="flex items-center gap-2.5 sm:gap-3.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              sound8D.play8DChime(560, 'click');
              onOpenGame('cards');
            }}
            className="flex flex-col items-center cursor-pointer transition hover:scale-105 relative"
            title="Duelo Challenge"
          >
            <div className="w-7 h-6 sm:w-8 sm:h-7 rounded-lg bg-gradient-to-br from-sky-500 via-indigo-600 to-amber-500 border border-amber-200 shadow-xs flex items-center justify-center overflow-hidden">
              <svg viewBox="0 0 36 28" className="w-full h-full">
                <defs>
                  <linearGradient id="duelBg" x1="0" y1="0" x2="1" y2="1">
                    <stop offset="0%" stopColor="#1e3a8a" />
                    <stop offset="50%" stopColor="#0284c7" />
                    <stop offset="100%" stopColor="#f59e0b" />
                  </linearGradient>
                </defs>
                <rect width="36" height="28" rx="6" fill="url(#duelBg)" />
                <path d="M9 21L21 7l3 2.5L12 23z" fill="#e0f2fe" />
                <path d="M27 21L15 7l-3 2.5L24 23z" fill="#fde68a" />
                <circle cx="18" cy="14" r="3.5" fill="#ffffff" opacity="0.9" />
              </svg>
            </div>
            <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-[#ff4d4f] border border-white" />
            <span className="text-[10px] sm:text-[11px] font-medium text-slate-600 mt-0.5 leading-none whitespace-nowrap">
              Duelo
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              sound8D.play8DChime(560, 'click');
              (onOpenEvents || onOpenWeeklyRewards)?.();
            }}
            className="flex flex-col items-center cursor-pointer transition hover:scale-105"
            title="ESP Events Center"
          >
            <div className="w-7 h-6 sm:w-8 sm:h-7 flex items-center justify-center">
              <svg viewBox="0 0 32 32" className="w-6 h-6 sm:w-7 sm:h-7 drop-shadow-2xs">
                <path
                  d="M16 2.5l3.9 7.8 8.6 1.3-6.2 6.1 1.5 8.6L16 22.3l-7.8 4 1.5-8.6-6.2-6.1 8.6-1.3z"
                  fill="#44d07b"
                  stroke="#31ba67"
                  strokeWidth="1.2"
                  strokeLinejoin="round"
                />
                <path
                  d="M12.5 14.5l1.5 1.5M18 14.5l1.5 1.5M13.5 19c1.5 1.2 3.5 1.2 5 0"
                  stroke="#135d31"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  fill="none"
                />
              </svg>
            </div>
            <span className="text-[10px] sm:text-[11px] font-medium text-slate-600 mt-0.5 leading-none whitespace-nowrap">
              Events
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              sound8D.play8DChime(560, 'click');
              setShowMeMenuModal(true);
            }}
            className="flex flex-col items-center cursor-pointer transition hover:scale-105"
            title="All Options, Shop & Earning Dashboard"
          >
            <div className="w-7 h-6 sm:w-8 sm:h-7 rounded-lg bg-slate-100 hover:bg-blue-50 border border-slate-200 flex items-center justify-center text-[#2874f0]">
              <LayoutGrid className="w-4 h-4" />
            </div>
            <span className="text-[10px] sm:text-[11px] font-medium text-slate-600 mt-0.5 leading-none whitespace-nowrap">
              Options
            </span>
          </button>
        </div>
      </header>

      {/* 2. THREE QUICK SHORTCUT ICONS: Ranking | Tasks | Friends */}
      <section className="shrink-0 grid grid-cols-3 gap-2 py-[clamp(2px,0.6dvh,8px)] text-center">
        <button
          type="button"
          onClick={() => {
            sound8D.play8DChime(540, 'click');
            onOpenRanking();
          }}
          className="flex flex-col items-center cursor-pointer group"
        >
          <div className="relative w-[clamp(38px,5.6dvh,52px)] h-[clamp(38px,5.6dvh,52px)] rounded-full bg-gradient-to-b from-slate-800 to-black border-2 border-amber-300 shadow-sm group-hover:scale-105 transition flex items-center justify-center">
            <svg viewBox="0 0 40 40" className="w-[65%] h-[65%]">
              <defs>
                <linearGradient id="rankCrown" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#fde047" />
                  <stop offset="100%" stopColor="#d97706" />
                </linearGradient>
              </defs>
              <path
                d="M10 27h20l2-13-7 5-5-8-5 8-7-5z"
                fill="url(#rankCrown)"
                stroke="#fef08a"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
              <rect x="10" y="29" width="20" height="3.2" rx="1.6" fill="#fbbf24" />
            </svg>
            <span className="absolute -top-1 -left-1 text-[10px] sm:text-xs">👑</span>
          </div>
          <span className="text-[clamp(0.65rem,1.5dvh,0.75rem)] font-medium text-slate-600 mt-1 whitespace-nowrap">
            Ranking
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            sound8D.play8DChime(540, 'click');
            onOpenTasks();
          }}
          aria-label="Open Daily Tasks"
          className="flex flex-col items-center cursor-pointer group"
        >
          <div className="relative w-[clamp(38px,5.6dvh,52px)] h-[clamp(38px,5.6dvh,52px)] rounded-full flex items-center justify-center group-hover:scale-105 transition">
            <svg viewBox="0 0 48 48" className="w-full h-full drop-shadow-xs">
              <defs>
                <linearGradient id="taskCardGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#f472b6" />
                  <stop offset="100%" stopColor="#ec4899" />
                </linearGradient>
              </defs>
              <rect x="11" y="9" width="26" height="30" rx="6" fill="url(#taskCardGrad)" />
              <rect x="9" y="7" width="30" height="7" rx="3.5" fill="#c084fc" />
              <path
                d="M18 24l4.2 4.2L30 20"
                stroke="#ffffff"
                strokeWidth="3.2"
                strokeLinecap="round"
                strokeLinejoin="round"
                fill="none"
              />
            </svg>
            {hasPendingTasks && (
              <span className="absolute top-0.5 right-0.5 w-2.5 h-2.5 rounded-full bg-[#ff4d4f] border-2 border-white" />
            )}
          </div>
          <span className="text-[clamp(0.65rem,1.5dvh,0.75rem)] font-medium text-slate-600 mt-1 whitespace-nowrap">
            Tasks
          </span>
        </button>

        <button
          type="button"
          onClick={() => {
            sound8D.play8DChime(540, 'click');
            onOpenFriends();
          }}
          className="flex flex-col items-center cursor-pointer group"
        >
          <div className="relative w-[clamp(38px,5.6dvh,52px)] h-[clamp(38px,5.6dvh,52px)] rounded-full bg-gradient-to-b from-[#fed7aa] to-[#fdba74] shadow-sm group-hover:scale-105 transition flex items-center justify-center overflow-hidden border border-amber-200">
            <svg viewBox="0 0 48 48" className="w-full h-full">
              <circle cx="24" cy="26" r="17" fill="#fde68a" />
              <path d="M9 21c2-9 28-9 30 0-3-4-27-4-30 0z" fill="#60a5fa" />
              <circle cx="19" cy="25" r="2.2" fill="#475569" />
              <circle cx="29" cy="25" r="2.2" fill="#475569" />
              <path
                d="M21 31c2 1.8 4 1.8 6 0"
                stroke="#c2410c"
                strokeWidth="2"
                strokeLinecap="round"
                fill="none"
              />
            </svg>
          </div>
          <span className="text-[clamp(0.65rem,1.5dvh,0.75rem)] font-medium text-slate-600 mt-1 whitespace-nowrap">
            Friends
          </span>
        </button>
      </section>

      {/* 3. GAMES SECTION HEADER: "Games" + "More Games" + "Game Rooms" */}
      <div className="shrink-0 flex items-center justify-between gap-2 py-[clamp(2px,0.6dvh,8px)]">
        <h2 className="text-[clamp(1.1rem,2.6dvh,1.4rem)] font-black text-slate-900 tracking-tight leading-none">
          Games
        </h2>

        <div className="flex items-center gap-1.5 sm:gap-2">
          <button
            type="button"
            onClick={() => {
              sound8D.play8DChime(560, 'click');
              setShowMoreGamesModal(true);
            }}
            className="flex items-center gap-1 text-[11px] sm:text-xs font-bold text-[#2874f0] bg-blue-50 hover:bg-blue-100 border border-blue-200/80 transition cursor-pointer whitespace-nowrap py-1 px-2 sm:px-2.5 rounded-lg"
          >
            <Gamepad2 className="w-3.5 h-3.5 shrink-0" />
            <span>More Games ({ALL_GAMES_DIRECTORY.length}+)</span>
          </button>

          <button
            type="button"
            onClick={() => {
              sound8D.play8DChime(560, 'click');
              onOpenVoiceRoom();
            }}
            className="flex items-center gap-1 text-[11px] sm:text-xs font-semibold text-slate-700 hover:text-[#2874f0] transition cursor-pointer whitespace-nowrap py-1 px-1.5 sm:px-2 rounded-lg hover:bg-slate-100 border border-slate-200"
          >
            <DoorOpen className="w-3.5 h-3.5 text-slate-600 shrink-0" />
            <span>Game Rooms</span>
          </button>
        </div>
      </div>

      {/* 4. ZERO-SCROLL FLUID BENTO GAME CARDS GRID (Auto-scales smoothly across every viewport) */}
      <div className="flex-1 min-h-0 grid grid-rows-[1.06fr_1.06fr_1fr_1fr_1fr] gap-[clamp(6px,1dvh,11px)] pt-0.5">
        {/* Banner 1: Who's the Spy */}
        <ArtGameCard
          title="Who's the Spy"
          bgStyle="linear-gradient(90deg, #1d64ff 0%, #2b83ff 55%, #1698ff 100%)"
          artSrc={spyBannerArt}
          isFullWidth={true}
          onClick={() => onOpenGame('spy')}
        />

        {/* Banner 2: Liar's Party */}
        <ArtGameCard
          title="Liar's Party"
          bgStyle="linear-gradient(90deg, #6b2416 0%, #833422 55%, #9b4832 100%)"
          artSrc={liarsBannerArt}
          isFullWidth={true}
          onClick={() => onOpenGame('liars_party')}
        />

        {/* Row 3: Crazy Alpaca (Popular) | Space Werewolf */}
        <div className="grid grid-cols-2 gap-[clamp(6px,1dvh,11px)] min-h-0">
          <ArtGameCard
            title="Crazy Alpaca"
            bgStyle="linear-gradient(125deg, #9ce000 0%, #72c400 100%)"
            artSrc={alpacaMascotArt}
            cornerTag="🔥 Popular"
            cornerTagClass="bg-[#ffe44d] text-[#6d4500]"
            onClick={() => onOpenGame('crazy_alpaca')}
          />
          <ArtGameCard
            title="Space Werewolf"
            bgStyle="linear-gradient(125deg, #5eb9ff 0%, #2a91ff 100%)"
            artSrc={werewolfSpaceArt}
            onClick={() => onOpenGame('werewolf')}
          />
        </div>

        {/* Row 4: Bingo (New) | Mic Grab */}
        <div className="grid grid-cols-2 gap-[clamp(6px,1dvh,11px)] min-h-0">
          <ArtGameCard
            title="Bingo"
            bgStyle="linear-gradient(125deg, #7f66ff 0%, #5b43e4 100%)"
            artSrc={bingoBoardArt}
            cornerTag="New"
            cornerTagClass="bg-[#ffd43b] text-[#5e3a00]"
            onClick={() => onOpenGame('bingo')}
          />
          <ArtGameCard
            title="Mic Grab"
            bgStyle="linear-gradient(125deg, #ff96bc 0%, #ff6398 100%)"
            artSrc={micGrabArt}
            timerChip="1d : 20h"
            onClick={() => onOpenGame('mic_grab')}
          />
        </div>

        {/* Row 5: Pool | Spin (Crisp Custom SVG Artwork) */}
        <div className="grid grid-cols-2 gap-[clamp(6px,1dvh,11px)] min-h-0">
          <ArtGameCard
            title="Pool"
            bgStyle="linear-gradient(125deg, #98816f 0%, #6f5a49 100%)"
            onClick={() => onOpenGame('pool')}
            customVisual={
              <svg viewBox="0 0 96 76" className="w-16 h-14 sm:w-22 sm:h-18">
                <circle cx="32" cy="24" r="10" fill="#18181b" />
                <circle cx="32" cy="24" r="4" fill="#ffffff" />
                <text x="32" y="26.5" textAnchor="middle" fontSize="6" fontWeight="bold" fill="#18181b">
                  8
                </text>
                <circle cx="64" cy="40" r="14" fill="#dc2626" />
                <ellipse cx="64" cy="40" rx="13.5" ry="6" fill="#fef2f2" opacity="0.92" />
                <circle cx="64" cy="40" r="5" fill="#ffffff" />
                <text x="64" y="42.5" textAnchor="middle" fontSize="6.5" fontWeight="bold" fill="#18181b">
                  11
                </text>
                <circle cx="42" cy="64" r="15" fill="#f8fafc" />
                <ellipse cx="38" cy="59" rx="5" ry="3" fill="#ffffff" opacity="0.9" />
              </svg>
            }
          />

          <ArtGameCard
            title="Spin"
            bgStyle="linear-gradient(125deg, #ecc987 0%, #cb9c52 100%)"
            onClick={() => onOpenGame('spin')}
            customVisual={
              <svg viewBox="0 0 96 76" className="w-16 h-14 sm:w-22 sm:h-18">
                <ellipse cx="56" cy="52" rx="28" ry="18" fill="#d97706" opacity="0.55" />
                <ellipse cx="56" cy="49" rx="24" ry="15" fill="#fbbf24" stroke="#fef08a" strokeWidth="2" />
                <g transform="translate(56,42) rotate(-28)">
                  <rect x="-7" y="-20" width="14" height="30" rx="4" fill="#65a30d" />
                  <rect x="-3.5" y="-30" width="7" height="12" rx="2" fill="#84cc16" />
                  <rect x="-4" y="-32" width="8" height="4" rx="1.5" fill="#facc15" />
                  <rect x="-5.5" y="-11" width="11" height="11" rx="1.5" fill="#fef3c7" />
                </g>
              </svg>
            }
          />
        </div>
      </div>

      {/* 5. ALL GAMES & STUDIO DIRECTORY MODAL ("More Games") */}
      {showMoreGamesModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fadeIn">
          <div className="w-full max-w-2xl bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[88dvh] flex flex-col">
            <div className="px-4 py-3.5 border-b border-slate-100 flex items-center justify-between bg-white shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#2874f0] to-indigo-600 text-white flex items-center justify-center">
                  <Gamepad2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-slate-900">All Games &amp; Studios</h3>
                  <p className="text-[11px] text-slate-500">
                    सभी {ALL_GAMES_DIRECTORY.length} मल्टीप्लेयर गेम्स, लाइव स्टूडियो व टाइपिंग एकेडमी
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMoreGamesModal(false)}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 sm:p-4 overflow-y-auto space-y-4 bg-slate-50/50">
              {/* Studios & Skill Academy */}
              {(onOpenLiveLounge || onOpen3DStudio || onOpenTypingAcademy || onOpenShop) && (
                <div className="space-y-2">
                  <div className="text-[11px] font-black uppercase tracking-wider text-slate-400 px-1">
                    Live Studios, Shop &amp; Skills
                  </div>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    {onOpenLiveLounge && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMoreGamesModal(false);
                          onOpenLiveLounge();
                        }}
                        className="p-3 rounded-xl bg-gradient-to-br from-slate-900 to-blue-800 text-white text-left cursor-pointer hover:scale-[1.02] transition"
                      >
                        <div className="text-xl mb-1">🎙️</div>
                        <div className="text-xs font-black">Live WebRTC</div>
                        <div className="text-[10px] text-blue-200">Voice Lounge</div>
                      </button>
                    )}
                    {onOpen3DStudio && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMoreGamesModal(false);
                          onOpen3DStudio();
                        }}
                        className="p-3 rounded-xl bg-gradient-to-br from-rose-600 to-purple-700 text-white text-left cursor-pointer hover:scale-[1.02] transition"
                      >
                        <div className="text-xl mb-1">🎭</div>
                        <div className="text-xs font-black">3D Body Studio</div>
                        <div className="text-[10px] text-rose-100">4K HD Emotes</div>
                      </button>
                    )}
                    {onOpenTypingAcademy && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMoreGamesModal(false);
                          onOpenTypingAcademy();
                        }}
                        className="p-3 rounded-xl bg-gradient-to-br from-[#2874f0] to-indigo-800 text-white text-left cursor-pointer hover:scale-[1.02] transition"
                      >
                        <div className="text-xl mb-1">⌨️</div>
                        <div className="text-xs font-black">Typing Academy</div>
                        <div className="text-[10px] text-blue-100">15 Lessons · WPM</div>
                      </button>
                    )}
                    {onOpenShop && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMoreGamesModal(false);
                          onOpenShop();
                        }}
                        className="p-3 rounded-xl bg-gradient-to-br from-amber-500 to-rose-500 text-white text-left cursor-pointer hover:scale-[1.02] transition"
                      >
                        <div className="text-xl mb-1">💍</div>
                        <div className="text-xs font-black">ESP Shop</div>
                        <div className="text-[10px] text-amber-100">Rings &amp; Themes</div>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* All 16 Playable Games */}
              <div className="space-y-2">
                <div className="text-[11px] font-black uppercase tracking-wider text-slate-400 px-1">
                  All {ALL_GAMES_DIRECTORY.length} Multiplayer Games
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {ALL_GAMES_DIRECTORY.map((g) => (
                    <button
                      key={g.key}
                      type="button"
                      onClick={() => {
                        sound8D.play8DChime(540, 'click');
                        setShowMoreGamesModal(false);
                        onOpenGame(g.key);
                      }}
                      className={`relative p-3 rounded-2xl bg-gradient-to-br ${g.gradient} text-white text-left shadow-xs hover:shadow-md active:scale-[0.98] transition cursor-pointer flex items-center justify-between gap-2 overflow-hidden`}
                    >
                      {g.tag && (
                        <span className="absolute top-0 left-0 px-2 py-0.5 rounded-br-lg bg-[#ffe44d] text-[#5e3a00] text-[9px] font-black">
                          {g.tag}
                        </span>
                      )}
                      <div className={`min-w-0 ${g.tag ? 'pt-2.5' : ''}`}>
                        <div className="text-xs sm:text-sm font-black leading-tight truncate">
                          {g.title}
                        </div>
                        <div className="text-[10px] text-white/85 truncate mt-0.5">{g.subtitle}</div>
                      </div>
                      <span className="text-2xl sm:text-3xl shrink-0 drop-shadow">{g.emoji}</span>
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 6. "ME" / OPTIONS DRAWER MODAL (Profile, Shop, Weekly Rewards, Daily Quiz, Earning Setup & Logout) */}
      {showMeMenuModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 animate-fadeIn">
          <div className="w-full max-w-md bg-white rounded-t-3xl sm:rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[90dvh] flex flex-col">
            <div className="bg-gradient-to-r from-slate-900 to-[#1e3a8a] text-white p-4 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <img
                  src={user.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${user.userId}`}
                  alt={user.fullName}
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 rounded-full object-cover border-2 border-amber-400"
                />
                <div>
                  <div className="font-black text-sm">{user.fullName}</div>
                  <div className="text-[11px] text-blue-200 font-semibold">
                    {user.username ? `@${user.username} · ` : ''}
                    {user.userId}
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowMeMenuModal(false)}
                className="p-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3.5 overflow-y-auto">
              {/* Quick Player Stats */}
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200">
                  <div className="text-[10px] font-bold text-amber-800">Coins</div>
                  <div className="text-sm font-black text-amber-950 tabular-nums">
                    🪙 {(user.coins || 0).toLocaleString()}
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200">
                  <div className="text-[10px] font-bold text-blue-800">Level / EXP</div>
                  <div className="text-sm font-black text-blue-950 tabular-nums">
                    Lv.{user.gameLevel || 1} ({user.gameXp || 0})
                  </div>
                </div>
                <div className="p-2.5 rounded-xl bg-rose-50 border border-rose-200">
                  <div className="text-[10px] font-bold text-rose-800">Room ID</div>
                  <div className="text-xs font-black text-rose-950 truncate">
                    {user.roomAddress || user.personalRoomId || 'Auto'}
                  </div>
                </div>
              </div>

              {/* Extra Arcade & Live Modes */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-400 px-1">
                  More Games &amp; Studios
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowMeMenuModal(false);
                      setShowMoreGamesModal(true);
                    }}
                    className="col-span-2 p-2.5 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-xs font-black text-[#2874f0] flex items-center justify-between cursor-pointer"
                  >
                    <span>🎮 Open All {ALL_GAMES_DIRECTORY.length} Games &amp; Studios</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  {onOpenLiveLounge && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMeMenuModal(false);
                        onOpenLiveLounge();
                      }}
                      className="p-2.5 rounded-xl bg-sky-50 hover:bg-sky-100 border border-sky-200 text-xs font-bold text-sky-900 text-left cursor-pointer"
                    >
                      🎙️ Live WebRTC
                    </button>
                  )}
                  {onOpen3DStudio && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMeMenuModal(false);
                        onOpen3DStudio();
                      }}
                      className="p-2.5 rounded-xl bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-xs font-bold text-indigo-900 text-left cursor-pointer"
                    >
                      🎭 3D Body Studio
                    </button>
                  )}
                  {onOpenTypingAcademy && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMeMenuModal(false);
                        onOpenTypingAcademy();
                      }}
                      className="col-span-2 p-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-200 text-xs font-bold text-slate-900 text-left cursor-pointer"
                    >
                      ⌨️ ESP Typing Academy (15 Lessons)
                    </button>
                  )}
                </div>
              </div>

              {/* Weekly Reward Claims */}
              <button
                type="button"
                onClick={() => {
                  setShowMeMenuModal(false);
                  (onOpenWeeklyRewards || onOpenTasks)();
                }}
                className="w-full p-3 rounded-xl bg-gradient-to-r from-amber-50 to-orange-50 hover:from-amber-100 hover:to-orange-100 border border-amber-300 flex items-center justify-between text-left cursor-pointer transition"
              >
                <div className="flex items-center gap-2.5">
                  <Gift className="w-4 h-4 text-[#fb641b]" />
                  <div>
                    <div className="text-xs font-black text-[#212121] flex items-center gap-1.5">
                      <span>Weekly Reward Claims (Day 1–7)</span>
                      {hub?.checkIn?.canClaimToday && (
                        <span className="px-1.5 py-0.5 rounded bg-[#fb641b] text-white text-[9px] font-black">
                          CLAIM DAY {hub.checkIn.nextDayNumber}
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-600">
                      Live Server IST Time · {hub?.timeMeta?.istTimeLabel || '12:00 AM Reset'}
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-amber-600" />
              </button>

              {/* Daily Fresh Knowledge & Coin Power-Ups Trigger */}
              <button
                type="button"
                onClick={() => {
                  setShowMeMenuModal(false);
                  setShowDailyIntelModal(true);
                }}
                className="w-full p-3 rounded-xl bg-gradient-to-r from-indigo-50 to-amber-50 hover:from-indigo-100 hover:to-amber-100 border border-indigo-200 flex items-center justify-between text-left cursor-pointer transition"
              >
                <div className="flex items-center gap-2.5">
                  <BookOpen className="w-4 h-4 text-[#2874f0]" />
                  <div>
                    <div className="text-xs font-black text-[#212121]">
                      Daily Fresh Knowledge, Quiz (+10🪙) &amp; Boosters
                    </div>
                    <div className="text-[10px] text-slate-600">
                      हर दिन नया ज्ञान, डेली क्विज़ और 2x Coin Boosters
                    </div>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-slate-400" />
              </button>

              {/* Game Setup Actions */}
              <div className="space-y-1.5">
                <div className="text-[10px] font-black uppercase tracking-wider text-slate-400 px-1">
                  Account, Rooms &amp; Social
                </div>

                {onOpenProfile && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMeMenuModal(false);
                      onOpenProfile();
                    }}
                    className="w-full p-3 rounded-xl bg-slate-50 hover:bg-blue-50 border border-slate-200 flex items-center justify-between text-left cursor-pointer transition"
                  >
                    <div className="flex items-center gap-2.5">
                      <UserCheck className="w-4 h-4 text-[#2874f0]" />
                      <div>
                        <div className="text-xs font-black text-[#212121]">
                          My Profile, @Username &amp; Cover Crop
                        </div>
                        <div className="text-[10px] text-slate-500">
                          फोटो क्रॉप, यूनिक यूज़रनेम व फ्रेंड्स देखें
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </button>
                )}

                {onOpenAvatarCustomizer && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMeMenuModal(false);
                      onOpenAvatarCustomizer();
                    }}
                    className="w-full p-3 rounded-xl bg-slate-50 hover:bg-amber-50 border border-slate-200 flex items-center justify-between text-left cursor-pointer transition"
                  >
                    <div className="flex items-center gap-2.5">
                      <Crown className="w-4 h-4 text-amber-600" />
                      <div>
                        <div className="text-xs font-black text-[#212121]">Avatar Frames &amp; VIP Pass</div>
                        <div className="text-[10px] text-slate-500">
                          फ्रेम, VIP बैज और 2x EXP बूस्ट अनलॉक करें
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setShowMeMenuModal(false);
                    onOpenRecharge();
                  }}
                  className="w-full p-3 rounded-xl bg-slate-50 hover:bg-emerald-50 border border-slate-200 flex items-center justify-between text-left cursor-pointer transition"
                >
                  <div className="flex items-center gap-2.5">
                    <CreditCard className="w-4 h-4 text-[#388e3c]" />
                    <div>
                      <div className="text-xs font-black text-[#212121]">Buy Coins (UTR + Screenshot)</div>
                      <div className="text-[10px] text-slate-500">
                        यूपीआई पेमेंट व स्क्रीनशॉट से तुरंत कॉइन रिक्वेस्ट
                      </div>
                    </div>
                  </div>
                  <ChevronRight className="w-4 h-4 text-slate-400" />
                </button>

                {onOpenGiftCards && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMeMenuModal(false);
                      onOpenGiftCards();
                    }}
                    className="w-full p-3 rounded-xl bg-slate-50 hover:bg-purple-50 border border-slate-200 flex items-center justify-between text-left cursor-pointer transition"
                  >
                    <div className="flex items-center gap-2.5">
                      <Gift className="w-4 h-4 text-purple-600" />
                      <div>
                        <div className="text-xs font-black text-[#212121]">Digital Gift Card Vouchers</div>
                        <div className="text-[10px] text-slate-500">
                          Coins से Amazon, Flipkart व Play वाउचर पाएं
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </button>
                )}

                {onOpenShop && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMeMenuModal(false);
                      onOpenShop();
                    }}
                    className="w-full p-3 rounded-xl bg-gradient-to-r from-rose-50 to-amber-50 hover:from-rose-100 hover:to-amber-100 border border-rose-200 flex items-center justify-between text-left cursor-pointer transition"
                  >
                    <div className="flex items-center gap-2.5">
                      <span className="text-base">💍</span>
                      <div>
                        <div className="text-xs font-black text-[#212121]">
                          ESP PLAY Shop (Rings, Tokens &amp; Room Themes)
                        </div>
                        <div className="text-[10px] text-slate-500">
                          सिल्वर/गोल्ड/डायमंड रिंग्स, रिलेशनशिप टोकन व थीम्स
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-rose-500" />
                  </button>
                )}

                {onOpenClans && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMeMenuModal(false);
                      onOpenClans();
                    }}
                    className="w-full p-3 rounded-xl bg-slate-50 hover:bg-indigo-50 border border-slate-200 flex items-center justify-between text-left cursor-pointer transition"
                  >
                    <div className="flex items-center gap-2.5">
                      <Trophy className="w-4 h-4 text-indigo-600" />
                      <div>
                        <div className="text-xs font-black text-[#212121]">Clans &amp; Guild Rankings</div>
                        <div className="text-[10px] text-slate-500">
                          क्लैन जॉइन करें व टीम रैंकिंग में ऊपर आएं
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </button>
                )}

                {onOpenRelationships && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMeMenuModal(false);
                      onOpenRelationships();
                    }}
                    className="w-full p-3 rounded-xl bg-rose-50/70 hover:bg-rose-100 border border-rose-200 flex items-center justify-between text-left cursor-pointer transition"
                  >
                    <div className="flex items-center gap-2.5">
                      <Heart className="w-4 h-4 text-rose-600" />
                      <div>
                        <div className="text-xs font-black text-[#212121]">
                          Relationship &amp; CP Tags (199c–1299c)
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Bestie, Bro, Sis, Mentor, Soulmate &amp; CP टोकन
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </button>
                )}

                {onOpenFamily && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMeMenuModal(false);
                      onOpenFamily();
                    }}
                    className="w-full p-3 rounded-xl bg-purple-50/70 hover:bg-purple-100 border border-purple-200 flex items-center justify-between text-left cursor-pointer transition"
                  >
                    <div className="flex items-center gap-2.5">
                      <Shield className="w-4 h-4 text-purple-600" />
                      <div>
                        <div className="text-xs font-black text-[#212121]">
                          ESP Family Hub (Coins, Chat &amp; Gifts)
                        </div>
                        <div className="text-[10px] text-slate-500">
                          फैमिली बनाएं, जॉइन करें व लाइव चैट में गिफ्ट भेजें
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </button>
                )}

                {onOpenMyHome && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMeMenuModal(false);
                      onOpenMyHome();
                    }}
                    className="w-full p-3 rounded-xl bg-amber-50/70 hover:bg-amber-100 border border-amber-200 flex items-center justify-between text-left cursor-pointer transition"
                  >
                    <div className="flex items-center gap-2.5">
                      <Home className="w-4 h-4 text-amber-600" />
                      <div>
                        <div className="text-xs font-black text-[#212121]">My Home &amp; Events Center</div>
                        <div className="text-[10px] text-slate-500">प्रोफाइल शोकेस, बॉन्ड्स, इवेंट माइलस्टोन</div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </button>
                )}

                {onOpenGiftWall && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowMeMenuModal(false);
                      onOpenGiftWall();
                    }}
                    className="w-full p-3 rounded-xl bg-cyan-50/70 hover:bg-cyan-100 border border-cyan-200 flex items-center justify-between text-left cursor-pointer transition"
                  >
                    <div className="flex items-center gap-2.5">
                      <Sparkles className="w-4 h-4 text-cyan-600" />
                      <div>
                        <div className="text-xs font-black text-[#212121]">Gift Wall &amp; Full Gift History</div>
                        <div className="text-[10px] text-slate-500">
                          भेजे और मिले सभी लग्ज़री गिफ्ट्स का पूरा रिकॉर्ड
                        </div>
                      </div>
                    </div>
                    <ChevronRight className="w-4 h-4 text-slate-400" />
                  </button>
                )}
              </div>

              {/* Earning Setup & Same-ID Upgrade Section */}
              {(onOpenIncomeUpgrade || onOpenEarningSetup || onOpenServicesSetup) && (
                <div className="pt-2 border-t border-slate-200 space-y-2">
                  <div className="text-[10px] font-black uppercase tracking-wider text-emerald-700 px-1">
                    💼 Earning Platform (Same ID: {user.userId})
                  </div>
                  {onOpenIncomeUpgrade && user.accountType === 'gamer' && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMeMenuModal(false);
                        onOpenIncomeUpgrade();
                      }}
                      className="btn-3d w-full p-3 rounded-xl bg-gradient-to-r from-[#fb641b] to-amber-500 text-white text-left flex items-center justify-between cursor-pointer"
                    >
                      <div>
                        <div className="text-xs font-black">💰 Know Income &amp; Upgrade Same ID</div>
                        <div className="text-[10px] text-amber-100 font-semibold">
                          कोई नई ID नहीं — इसी ID से ₹10+ में कमाई शुरू करें
                        </div>
                      </div>
                      <ChevronRight className="w-4 h-4 shrink-0" />
                    </button>
                  )}
                  <div className="grid grid-cols-2 gap-2">
                    {onOpenEarningSetup && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMeMenuModal(false);
                          onOpenEarningSetup();
                        }}
                        className="btn-3d p-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-left cursor-pointer"
                      >
                        <Briefcase className="w-4 h-4 text-emerald-700 mb-1" />
                        <div className="text-xs font-black text-emerald-950">Earning Dashboard</div>
                        <div className="text-[10px] text-emerald-700 font-semibold">SWI · NWI · रेफरल</div>
                      </button>
                    )}

                    {onOpenServicesSetup && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMeMenuModal(false);
                          onOpenServicesSetup();
                        }}
                        className="btn-3d p-3 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-left cursor-pointer"
                      >
                        <Layers className="w-4 h-4 text-[#2874f0] mb-1" />
                        <div className="text-xs font-black text-blue-950">10 Earning Plans</div>
                        <div className="text-[10px] text-blue-700 font-semibold">EMO · MMO · NWI</div>
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Admin Panel & Logout */}
              {(isAdmin || onLogout) && (
                <div className="pt-2 border-t border-slate-200 flex items-center gap-2">
                  {isAdmin && onOpenAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMeMenuModal(false);
                        onOpenAdmin();
                      }}
                      className="flex-1 py-2.5 px-3 rounded-xl bg-[#ffe500] hover:bg-yellow-300 text-slate-900 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <ShieldAlert className="w-4 h-4" />
                      <span>Admin Panel</span>
                    </button>
                  )}
                  {onLogout && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowMeMenuModal(false);
                        onLogout();
                      }}
                      className="flex-1 py-2.5 px-3 rounded-xl bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Logout</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 7. DAILY FRESH KNOWLEDGE, QUIZ & COIN BOOSTERS MODAL */}
      {showDailyIntelModal && hub && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-fadeIn">
          <div className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden max-h-[90dvh] flex flex-col">
            <div className="bg-gradient-to-r from-[#2874f0] to-[#1e40af] text-white p-4 flex items-center justify-between">
              <div>
                <h3 className="text-base font-black">आज का नया ज्ञान, क्विज़ &amp; Coin Boosters</h3>
                <p className="text-[11px] text-blue-100">
                  रात 12:00 बजे (IST) हर दिन नया ज्ञान व सवाल अपडेट होता है
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowDailyIntelModal(false)}
                className="p-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4 overflow-y-auto">
              {actionBanner && (
                <div
                  className={`p-2.5 rounded-xl border text-xs font-bold ${
                    actionBanner.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {actionBanner.text}
                </div>
              )}

              {/* Daily Intel Card */}
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-extrabold text-[#2874f0]">{hub.intel.category}</span>
                  <span className="text-slate-400 font-bold tabular-nums">{hub.today}</span>
                </div>
                <h4 className="text-sm font-black text-[#212121]">{hub.intel.title}</h4>
                <p className="text-xs text-slate-600 leading-relaxed">{hub.intel.fact}</p>
                <div className="p-2 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-950 font-semibold flex items-start gap-1.5">
                  <Lightbulb className="w-3.5 h-3.5 text-amber-600 shrink-0 mt-0.5" />
                  <span>{hub.intel.proTip}</span>
                </div>
              </div>

              {/* Daily Quiz */}
              <div className="rounded-xl bg-white border border-slate-200 p-3.5 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-black text-purple-800">✨ डेली क्विज़ · {hub.quiz.topic}</span>
                  <span className="text-[11px] font-black text-emerald-700 tabular-nums">
                    +{coinBoosterActive ? hub.quiz.coinReward * 2 : hub.quiz.coinReward}🪙
                  </span>
                </div>
                <p className="text-xs sm:text-sm font-black text-[#212121]">{hub.quiz.question}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                  {hub.quiz.options.map((opt, idx) => {
                    const isAnswered = hub.quiz.alreadyAnswered || quizFeedback !== null;
                    const isCorrectOpt = quizFeedback?.correctIndex === idx;
                    const isWrong = quizFeedback && quizFeedback.selectedIndex === idx && !quizFeedback.isCorrect;
                    return (
                      <button
                        key={idx}
                        type="button"
                        disabled={submittingQuiz || isAnswered}
                        onClick={() => handleAnswerQuiz(idx)}
                        className={`text-left px-3 py-2 rounded-lg border text-xs font-bold cursor-pointer ${
                          isCorrectOpt
                            ? 'bg-emerald-50 border-emerald-400 text-emerald-900'
                            : isWrong
                            ? 'bg-rose-50 border-rose-300 text-rose-800'
                            : isAnswered
                            ? 'bg-slate-50 border-slate-200 text-slate-400'
                            : 'bg-slate-50 hover:bg-blue-50 border-slate-200 text-[#212121]'
                        }`}
                      >
                        {String.fromCharCode(65 + idx)}. {opt}
                      </button>
                    );
                  })}
                </div>
                {(quizFeedback || hub.quiz.alreadyAnswered) && (
                  <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-[11px] text-emerald-900 font-semibold flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{quizFeedback?.explanation || 'आज का क्विज़ पूरा हो चुका है!'}</span>
                  </div>
                )}
              </div>

              {/* Coin Utility Boosters */}
              <div className="space-y-2">
                <div className="text-xs font-black text-slate-800 flex items-center gap-1.5">
                  <Zap className="w-4 h-4 text-amber-500" />
                  <span>Coin Power-Ups</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {COIN_UTILITY_BOOSTERS.map((booster) => {
                    const isBoosterActive = booster.id === 'booster_2x_24h' && coinBoosterActive;
                    const canAfford = (user.coins || 0) >= booster.coinPrice;
                    return (
                      <div key={booster.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                        <div className="text-xs font-black text-slate-900">{booster.hindiName}</div>
                        <p className="text-[11px] text-slate-600">{booster.description}</p>
                        <div className="flex items-center justify-between pt-1">
                          <span className="text-xs font-black text-amber-700">🪙 {booster.coinPrice}</span>
                          <button
                            type="button"
                            disabled={buyingBoosterId === booster.id || isBoosterActive}
                            onClick={() => handleBuyBooster(booster.id)}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-black cursor-pointer ${
                              isBoosterActive
                                ? 'bg-emerald-100 text-emerald-800'
                                : canAfford
                                ? 'bg-[#2874f0] text-white'
                                : 'bg-slate-200 text-slate-700'
                            }`}
                          >
                            {isBoosterActive
                              ? '⚡ Active'
                              : booster.id === 'streak_shield' && streakShieldsCount > 0
                              ? `x${streakShieldsCount} Owned (+Buy)`
                              : 'Activate'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
