import React, { useState, useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import {
  Clock,
  Coins,
  FileText,
  RotateCw,
  Sparkles,
  X,
} from 'lucide-react';
import type { UserProfile } from '../../types/index.ts';
import { api } from '../../services/api.ts';

export interface SpinRewardSector {
  id: number;
  title: string;
  hindiTitle: string;
  label: string;
  icon: string;
  type: 'coins';
  coins: number;
  charms: number;
  xp: number;
  color: string;
  textColor: string;
  borderColor: string;
  badge: string;
}

export const LUCKY_SPIN_SECTORS: SpinRewardSector[] = [
  {
    id: 0,
    title: '10 Coins',
    hindiTitle: '10 कॉइन्स रिवॉर्ड',
    label: '🪙 +10 Coins',
    icon: '🪙',
    type: 'coins',
    coins: 10,
    charms: 5,
    xp: 15,
    color: '#059669',
    textColor: '#ecfdf5',
    borderColor: '#34d399',
    badge: 'STARTER WIN',
  },
  {
    id: 1,
    title: '25 Coins',
    hindiTitle: '25 कॉइन्स रिवॉर्ड',
    label: '💰 +25 Coins',
    icon: '💰',
    type: 'coins',
    coins: 25,
    charms: 10,
    xp: 20,
    color: '#be185d',
    textColor: '#fdf2f8',
    borderColor: '#f472b6',
    badge: 'LUCKY HIT',
  },
  {
    id: 2,
    title: '50 Coins',
    hindiTitle: '50 कॉइन्स रिवॉर्ड',
    label: '✨ +50 Coins',
    icon: '✨',
    type: 'coins',
    coins: 50,
    charms: 15,
    xp: 30,
    color: '#0284c7',
    textColor: '#f0f9ff',
    borderColor: '#38bdf8',
    badge: 'SILVER PRIZE',
  },
  {
    id: 3,
    title: '100 Coins',
    hindiTitle: '100 कॉइन्स मेगा रिवॉर्ड',
    label: '👑 +100 Coins',
    icon: '👑',
    type: 'coins',
    coins: 100,
    charms: 30,
    xp: 50,
    color: '#d97706',
    textColor: '#fffbeb',
    borderColor: '#fbbf24',
    badge: 'MEGA WIN',
  },
  {
    id: 4,
    title: '15 Coins',
    hindiTitle: '15 कॉइन्स बोनस',
    label: '💎 +15 Coins',
    icon: '💎',
    type: 'coins',
    coins: 15,
    charms: 8,
    xp: 20,
    color: '#7c3aed',
    textColor: '#f5f3ff',
    borderColor: '#a78bfa',
    badge: 'BONUS COIN',
  },
  {
    id: 5,
    title: '40 Coins',
    hindiTitle: '40 कॉइन्स पावर विन',
    label: '⚡ +40 Coins',
    icon: '⚡',
    type: 'coins',
    coins: 40,
    charms: 15,
    xp: 25,
    color: '#2563eb',
    textColor: '#eff6ff',
    borderColor: '#60a5fa',
    badge: 'POWER WIN',
  },
  {
    id: 6,
    title: '200 Jackpot',
    hindiTitle: '200 कॉइन्स जैकपॉट!',
    label: '🌟 +200 Coins',
    icon: '🌟',
    type: 'coins',
    coins: 200,
    charms: 50,
    xp: 100,
    color: '#b45309',
    textColor: '#fef9c3',
    borderColor: '#facc15',
    badge: 'JACKPOT',
  },
  {
    id: 7,
    title: '75 Coins',
    hindiTitle: '75 कॉइन्स मिस्ट्री विन',
    label: '🎁 +75 Coins',
    icon: '🎁',
    type: 'coins',
    coins: 75,
    charms: 20,
    xp: 40,
    color: '#9333ea',
    textColor: '#faf5ff',
    borderColor: '#c084fc',
    badge: 'MYSTERY WIN',
  },
];

const COOLDOWN_HOURS = 24;
const COOLDOWN_MS = COOLDOWN_HOURS * 60 * 60 * 1000;

interface DailyLuckySpinProps {
  user: UserProfile;
  onUpdateUser: (updatedUser: UserProfile) => void;
  onClose?: () => void;
  isModal?: boolean;
  onOpenBuyCoins?: () => void;
  onViewCoinLedger?: () => void;
  onSpinComplete?: (result: { coinsWon: number; user: UserProfile }) => void;
}

export const DailyLuckySpin: React.FC<DailyLuckySpinProps> = ({
  user,
  onUpdateUser,
  onClose,
  isModal = false,
  onViewCoinLedger,
  onSpinComplete,
}) => {
  const [isSpinning, setIsSpinning] = useState(false);
  const [rotationAngle, setRotationAngle] = useState(0);
  const [lastSpinDate, setLastSpinDate] = useState<number | null>(() => {
    try {
      const userPropTime = user.lastDailySpin ? new Date(user.lastDailySpin).getTime() : null;
      return userPropTime && !Number.isNaN(userPropTime) ? userPropTime : null;
    } catch {
      return null;
    }
  });

  const [remainingTimeSec, setRemainingTimeSec] = useState<number>(0);
  const [winningSector, setWinningSector] = useState<SpinRewardSector | null>(null);
  const [showWinModal, setShowWinModal] = useState(false);
  const [statusFeedback, setStatusFeedback] = useState<string | null>(null);
  const [lastWonAmount, setLastWonAmount] = useState<number | null>(null);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const currentAngleRef = useRef<number>(0);
  const spinTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (user.lastDailySpin) {
      const parsed = new Date(user.lastDailySpin).getTime();
      if (!Number.isNaN(parsed)) {
        setLastSpinDate(parsed);
      }
    } else {
      setLastSpinDate(null);
    }
  }, [user.lastDailySpin]);

  useEffect(() => {
    return () => {
      if (spinTimeoutRef.current) clearTimeout(spinTimeoutRef.current);
      if (tickIntervalRef.current) clearInterval(tickIntervalRef.current);
    };
  }, []);

  const playSound = (type: 'tick' | 'win' | 'click' | 'deny') => {
    try {
      const AudioClass = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioClass) return;
      if (!audioCtxRef.current) audioCtxRef.current = new AudioClass();
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') ctx.resume().catch(() => {});

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      if (type === 'tick') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(420, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(160, ctx.currentTime + 0.045);
        gain.gain.setValueAtTime(0.11, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.045);
        osc.start();
        osc.stop(ctx.currentTime + 0.045);
      } else if (type === 'win') {
        const now = ctx.currentTime;
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.exponentialRampToValueAtTime(659.25, now + 0.15);
        osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.3);
        osc.frequency.exponentialRampToValueAtTime(1046.5, now + 0.5);
        gain.gain.setValueAtTime(0.3, now);
        gain.gain.exponentialRampToValueAtTime(0.01, now + 0.7);
        osc.start();
        osc.stop(now + 0.7);
      } else if (type === 'deny') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(200, ctx.currentTime);
        osc.frequency.linearRampToValueAtTime(100, ctx.currentTime + 0.2);
        gain.gain.setValueAtTime(0.14, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);
        osc.start();
        osc.stop(ctx.currentTime + 0.2);
      } else {
        osc.frequency.setValueAtTime(620, ctx.currentTime);
        gain.gain.setValueAtTime(0.09, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.08);
        osc.start();
        osc.stop(ctx.currentTime + 0.08);
      }
    } catch {
      // Ignore WebAudio fallback errors in restricted environments
    }
  };

  useEffect(() => {
    const updateCooldown = () => {
      if (!lastSpinDate) {
        setRemainingTimeSec(0);
        return;
      }
      const leftMs = COOLDOWN_MS - (Date.now() - lastSpinDate);
      setRemainingTimeSec(leftMs > 0 ? Math.ceil(leftMs / 1000) : 0);
    };

    updateCooldown();
    const interval = setInterval(updateCooldown, 1000);
    return () => clearInterval(interval);
  }, [lastSpinDate]);

  const formatCountdown = (totalSec: number) => {
    const hours = Math.floor(totalSec / 3600);
    const minutes = Math.floor((totalSec % 3600) / 60);
    const seconds = totalSec % 60;
    return `${hours.toString().padStart(2, '0')}h : ${minutes.toString().padStart(2, '0')}m : ${seconds.toString().padStart(2, '0')}s`;
  };

  const isCooldownActive = remainingTimeSec > 0;
  const userCoins = Number(user.coins || 0);

  const handleSpinWheel = async () => {
    if (isSpinning) return;

    if (isCooldownActive) {
      playSound('deny');
      setStatusFeedback(`⏳ 24 घंटे का कूलडाउन सक्रिय है! अगला स्पिन ${formatCountdown(remainingTimeSec)} बाद उपलब्ध होगा।`);
      return;
    }

    playSound('click');
    setIsSpinning(true);
    setStatusFeedback(null);
    setWinningSector(null);
    setLastWonAmount(null);

    let serverRes: any = null;
    try {
      serverRes = await api.dailyLuckySpin(user.userId);
    } catch (err: any) {
      setIsSpinning(false);
      playSound('deny');
      setStatusFeedback(`⏳ ${err?.message || 'स्पिन अभी उपलब्ध नहीं है।'}`);
      return;
    }

    const targetIndex =
      typeof serverRes?.sectorIndex === 'number' &&
      serverRes.sectorIndex >= 0 &&
      serverRes.sectorIndex < LUCKY_SPIN_SECTORS.length
        ? serverRes.sectorIndex
        : 0;

    const chosenSector = LUCKY_SPIN_SECTORS[targetIndex];
    const coinsAwarded = Number(serverRes?.coinsWon ?? chosenSector.coins ?? 10);
    const sectorAngle = 360 / LUCKY_SPIN_SECTORS.length;
    const targetOffset = 360 - targetIndex * sectorAngle - sectorAngle / 2;
    const fullRotations = 360 * 6;
    const currentRot = currentAngleRef.current;
    const nextRotation =
      currentRot + fullRotations + ((targetOffset - (currentRot % 360) + 360) % 360);

    currentAngleRef.current = nextRotation;
    setRotationAngle(nextRotation);

    let tickCount = 0;
    if (tickIntervalRef.current) clearInterval(tickIntervalRef.current);
    tickIntervalRef.current = setInterval(() => {
      playSound('tick');
      tickCount++;
      if (tickCount >= 34 && tickIntervalRef.current) {
        clearInterval(tickIntervalRef.current);
        tickIntervalRef.current = null;
      }
    }, 75);

    if (spinTimeoutRef.current) clearTimeout(spinTimeoutRef.current);
    spinTimeoutRef.current = setTimeout(() => {
      if (tickIntervalRef.current) {
        clearInterval(tickIntervalRef.current);
        tickIntervalRef.current = null;
      }
      setIsSpinning(false);
      setWinningSector(chosenSector);
      setLastWonAmount(coinsAwarded);
      playSound('win');
      try {
        confetti({ particleCount: 100, spread: 80, origin: { y: 0.6 } });
      } catch {
        // Ignore confetti failures
      }

      const spinTimestamp = serverRes?.lastDailySpin ? new Date(serverRes.lastDailySpin).getTime() : Date.now();
      setLastSpinDate(!Number.isNaN(spinTimestamp) ? spinTimestamp : Date.now());

      if (serverRes?.user) {
        onUpdateUser(serverRes.user);
        onSpinComplete?.({ coinsWon: coinsAwarded, user: serverRes.user });
      }
      setStatusFeedback(`🎉 बधाई हो! +${coinsAwarded} Coins आपके वॉलेट और Coins Ledger में जोड़ दिए गए हैं।`);
      setShowWinModal(true);
    }, 4200);
  };

  const content = (
    <div
      className={`bg-white border border-slate-200 rounded-md w-full relative overflow-hidden text-[#212121] animate-fadeIn ${
        isModal ? 'max-w-lg mx-auto shadow-2xl' : 'shadow-2xs'
      }`}
    >
      {/* Header */}
      <div className="bg-[#2874f0] px-4 sm:px-5 py-3.5 flex items-center justify-between text-white">
        <div className="flex items-center space-x-2.5">
          <div className="w-10 h-10 rounded-sm bg-white/15 flex items-center justify-center text-xl shrink-0">
            🎡
          </div>
          <div>
            <div className="flex items-center flex-wrap gap-2">
              <h3 className="font-black text-sm sm:text-base text-white tracking-wide">
                Daily Lucky Spin (डेली लकी स्पिन)
              </h3>
              <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-sm bg-[#ffe500] text-[#212121]">
                FREE • 1x / 24H
              </span>
            </div>
            <p className="text-[11px] text-blue-100">
              हर 24 घंटे में 1 बार मुफ्त व्हील घुमाएं और रैंडम कॉइन्स जीतें — सीधा Coins Ledger में क्रेडिट!
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {!isModal && onViewCoinLedger && (
            <button
              type="button"
              onClick={onViewCoinLedger}
              className="hidden sm:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-sm bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold transition cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Coins Ledger</span>
            </button>
          )}
          {isModal && onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-white/80 hover:text-white rounded-sm bg-white/15 hover:bg-white/25 transition cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      </div>

      <div className="p-4 sm:p-5">
        {/* Top Metrics Strip */}
        <div className="grid grid-cols-3 gap-2">
          <div className="bg-[#f9fafb] p-2.5 rounded-sm border border-slate-200 text-center">
            <span className="text-[10px] text-[#878787] block font-semibold">कॉइन बैलेंस</span>
            <span className="text-xs sm:text-sm font-black text-amber-600 flex items-center justify-center gap-1 mt-0.5">
              <span>🪙</span>
              <span>{userCoins.toLocaleString()}</span>
            </span>
          </div>

          <div className="bg-[#f9fafb] p-2.5 rounded-sm border border-slate-200 text-center">
            <span className="text-[10px] text-[#878787] block font-semibold">स्पिन शुल्क</span>
            <span className="text-xs sm:text-sm font-black text-[#388e3c] flex items-center justify-center gap-1 mt-0.5">
              <Sparkles className="w-3.5 h-3.5" />
              <span>FREE (0 Coins)</span>
            </span>
          </div>

          <div className="bg-[#f9fafb] p-2.5 rounded-sm border border-slate-200 text-center">
            <span className="text-[10px] text-[#878787] block font-semibold">उपलब्धता</span>
            <span
              className={`text-[10px] sm:text-xs font-black flex items-center justify-center gap-1 mt-1 ${
                isCooldownActive ? 'text-rose-600' : 'text-[#388e3c]'
              }`}
            >
              <Clock className="w-3 h-3" />
              <span>{isCooldownActive ? '24h कूलडाउन' : 'स्पिन तैयार'}</span>
            </span>
          </div>
        </div>

        {statusFeedback && (
          <div className="mt-3 p-2.5 rounded-sm bg-emerald-50 text-emerald-900 border border-emerald-200 text-xs font-bold text-center animate-fadeIn">
            {statusFeedback}
          </div>
        )}

        {/* Responsive Layout: Wheel + Controls */}
        <div className={`mt-4 ${isModal ? 'space-y-4' : 'grid grid-cols-1 md:grid-cols-12 gap-5 items-center'}`}>
          {/* WHEEL CONTAINER */}
          <div
            className={`${
              isModal ? '' : 'md:col-span-6'
            } flex flex-col items-center justify-center relative bg-[#f5f8ff] rounded-md border border-blue-100 py-5 px-3`}
          >
            {/* Top Indicator Arrow */}
            <div className="relative z-30 -mb-3.5 flex flex-col items-center">
              <div className="w-0 h-0 border-l-[14px] border-l-transparent border-r-[14px] border-r-transparent border-t-[24px] border-t-[#fb641b] filter drop-shadow-md" />
              <div className="w-2.5 h-2.5 rounded-full bg-white border border-slate-300 shadow -mt-4" />
            </div>

            <div className="relative w-60 h-60 sm:w-64 sm:h-64 rounded-full p-2 bg-gradient-to-tr from-amber-400 via-yellow-500 to-amber-600 shadow-lg border-4 border-amber-200">
              <div
                className="w-full h-full rounded-full overflow-hidden relative shadow-inner"
                style={{
                  transform: `rotate(${rotationAngle}deg)`,
                  transition: isSpinning
                    ? 'transform 4.2s cubic-bezier(0.12, 0.8, 0.22, 1.0)'
                    : 'none',
                }}
              >
                <svg viewBox="0 0 300 300" className="w-full h-full">
                  <defs>
                    {LUCKY_SPIN_SECTORS.map((sector) => (
                      <linearGradient
                        key={`grad-${sector.id}`}
                        id={`grad-${sector.id}`}
                        x1="0%"
                        y1="0%"
                        x2="100%"
                        y2="100%"
                      >
                        <stop offset="0%" stopColor={sector.color} />
                        <stop offset="100%" stopColor="#0f172a" />
                      </linearGradient>
                    ))}
                  </defs>

                  {LUCKY_SPIN_SECTORS.map((sector, idx) => {
                    const angle = 45;
                    const startAngle = idx * angle;
                    const endAngle = startAngle + angle;
                    const radStart = (Math.PI / 180) * (startAngle - 90);
                    const radEnd = (Math.PI / 180) * (endAngle - 90);
                    const x1 = 150 + 150 * Math.cos(radStart);
                    const y1 = 150 + 150 * Math.sin(radStart);
                    const x2 = 150 + 150 * Math.cos(radEnd);
                    const y2 = 150 + 150 * Math.sin(radEnd);
                    const d = `M 150 150 L ${x1} ${y1} A 150 150 0 0 1 ${x2} ${y2} Z`;

                    return (
                      <g key={sector.id}>
                        <path
                          d={d}
                          fill={`url(#grad-${sector.id})`}
                          stroke={sector.borderColor}
                          strokeWidth="1.5"
                        />
                        <g transform={`rotate(${startAngle + 22.5}, 150, 150)`}>
                          <text
                            x="150"
                            y="55"
                            fill={sector.textColor}
                            fontSize="12"
                            fontWeight="900"
                            textAnchor="middle"
                          >
                            {sector.icon} {sector.title}
                          </text>
                          <text
                            x="150"
                            y="72"
                            fill="#fef08a"
                            fontSize="8.5"
                            fontWeight="700"
                            textAnchor="middle"
                          >
                            {sector.badge}
                          </text>
                        </g>
                      </g>
                    );
                  })}
                </svg>

                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="w-16 h-16 rounded-full bg-[#ffe500] shadow-lg border-2 border-white flex flex-col items-center justify-center text-center">
                    <span className="text-sm font-black text-[#212121] leading-none">ESP</span>
                    <span className="text-[8px] font-black uppercase text-[#2874f0] tracking-tighter mt-0.5">
                      SPIN
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* ACTION & PRIZES COLUMN */}
          <div className={`${isModal ? '' : 'md:col-span-6'} space-y-3`}>
            {isCooldownActive ? (
              <div className="bg-rose-50 p-4 rounded-sm border border-rose-200 text-center space-y-1.5">
                <div className="flex items-center justify-center space-x-1.5 text-xs font-black text-rose-700">
                  <Clock className="w-4 h-4 text-rose-600" />
                  <span>24 घंटे का कूलडाउन सक्रिय</span>
                </div>
                <div className="text-xl sm:text-2xl font-mono font-black text-[#212121]">
                  {formatCountdown(remainingTimeSec)}
                </div>
                <p className="text-[11px] text-[#666666]">
                  आप आज का फ्री लकी स्पिन इस्तेमाल कर चुके हैं। अगला स्पिन टाइमर समाप्त होने पर खुलेगा।
                </p>
                {lastWonAmount !== null && (
                  <div className="inline-flex items-center gap-1 px-2.5 py-1 rounded-sm bg-emerald-100 text-[#388e3c] text-[11px] font-black">
                    <Coins className="w-3.5 h-3.5" />
                    <span>आखिरी जीत: +{lastWonAmount} Coins</span>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <button
                  type="button"
                  onClick={handleSpinWheel}
                  disabled={isSpinning}
                  className={`w-full py-3.5 px-4 rounded-sm font-black text-sm sm:text-base flex items-center justify-center space-x-2 transition-all shadow-sm ${
                    isSpinning
                      ? 'bg-amber-400 text-[#212121] animate-pulse cursor-wait'
                      : 'bg-[#fb641b] hover:bg-[#e8550f] text-white cursor-pointer'
                  }`}
                >
                  <RotateCw className={`w-5 h-5 ${isSpinning ? 'animate-spin' : ''}`} />
                  <span>
                    {isSpinning
                      ? 'व्हील घूम रहा है...'
                      : '🎡 फ्री स्पिन घुमाएं (SPIN & WIN COINS)'}
                  </span>
                </button>
                <p className="text-[11px] text-slate-600 text-center font-medium">
                  100% रैंडम कॉइन रिवॉर्ड (10 से 200 कॉइन्स) • हर 24 घंटे में 1 बार
                </p>
              </div>
            )}

            <div className="pt-3 border-t border-slate-200">
              <div className="text-[10px] text-[#878787] font-bold mb-2 flex items-center justify-between">
                <span>व्हील कॉइन पुरस्कार (100% WIN):</span>
                <span className="text-[#388e3c] font-mono">LEDGER VERIFIED</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-2 gap-1.5">
                {LUCKY_SPIN_SECTORS.map((s) => (
                  <div
                    key={s.id}
                    className="bg-[#f9fafb] p-1.5 rounded-sm border border-slate-200 flex items-center space-x-1.5"
                  >
                    <span className="text-sm shrink-0">{s.icon}</span>
                    <div className="text-left overflow-hidden">
                      <div className="text-[10px] font-bold text-[#212121] truncate">{s.title}</div>
                      <div className="text-[8px] text-[#2874f0] font-mono truncate">{s.badge}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {onViewCoinLedger && (
              <button
                type="button"
                onClick={onViewCoinLedger}
                className="w-full py-2 px-3 rounded-sm bg-blue-50 hover:bg-blue-100 text-[#2874f0] border border-blue-200 text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer"
              >
                <Coins className="w-3.5 h-3.5" />
                <span>Coins Ledger में एंट्री देखें ➔</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {showWinModal && winningSector && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/60 backdrop-blur-xs animate-fadeIn">
          <div className="bg-white border border-slate-200 rounded-md p-6 max-w-sm w-full text-center shadow-2xl text-[#212121]">
            <div className="w-16 h-16 rounded-full bg-[#ffe500] mx-auto flex items-center justify-center text-3xl shadow-md mb-3">
              🎉
            </div>
            <div className="text-xs font-black uppercase tracking-widest text-[#388e3c]">
              बधाई हो! कॉइन्स क्रेडिट हुए
            </div>
            <h2 className="text-xl font-black text-[#212121] mt-1">
              +{lastWonAmount ?? winningSector.coins} Coins
            </h2>
            <p className="text-xs text-[#2874f0] font-bold mt-0.5">{winningSector.hindiTitle}</p>

            <div className="my-4 p-3 bg-[#f9fafb] rounded-sm border border-slate-200 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-bold text-amber-700">
                <span>🪙 कॉइन्स क्रेडिट:</span>
                <span className="text-sm font-black">+{lastWonAmount ?? winningSector.coins} Coins</span>
              </div>
              {winningSector.charms > 0 && (
                <div className="flex items-center justify-between text-xs font-bold text-pink-700">
                  <span>✨ चार्म्स बोनस:</span>
                  <span className="text-sm font-black">+{winningSector.charms} Charms</span>
                </div>
              )}
              {winningSector.xp > 0 && (
                <div className="flex items-center justify-between text-xs font-bold text-[#2874f0]">
                  <span>⚡ EXP बूस्ट:</span>
                  <span className="text-sm font-black">+{winningSector.xp} XP</span>
                </div>
              )}
              <div className="pt-1 border-t border-slate-200 flex items-center justify-between text-[11px] font-bold text-[#388e3c]">
                <span>📒 Coins Ledger स्टेटस:</span>
                <span>रिकॉर्ड सेव हो गया ✓</span>
              </div>
            </div>

            <div className="space-y-2">
              {onViewCoinLedger && (
                <button
                  type="button"
                  onClick={() => {
                    setShowWinModal(false);
                    onViewCoinLedger();
                  }}
                  className="w-full py-2.5 rounded-sm bg-[#2874f0] hover:bg-[#1c62d6] text-white font-black text-xs shadow-sm transition cursor-pointer"
                >
                  📒 Coins Ledger देखें
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowWinModal(false)}
                className="w-full py-3 rounded-sm bg-[#388e3c] hover:bg-[#2e7d32] text-white font-black text-xs shadow-sm transition cursor-pointer"
              >
                जारी रखें ➔
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );

  if (isModal) {
    return (
      <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto animate-fadeIn">
        {content}
      </div>
    );
  }

  return content;
};
