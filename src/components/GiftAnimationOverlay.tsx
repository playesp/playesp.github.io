import React, { useEffect, useRef } from 'react';
import type { RoomPacketDrop } from '../types/index.ts';
import { sound8D } from '../services/sound8d.ts';

export interface ActiveGiftAnimation {
  id: string;
  senderName: string;
  senderAvatar?: string;
  recipientName: string;
  giftId?: string;
  giftIcon: string;
  giftName: string;
  quantity: number;
  coinCost: number;
  comboCount?: number;
  contextLabel?: string;
  soundEnabled?: boolean;
}

interface GiftAnimationOverlayProps {
  animation: ActiveGiftAnimation | null;
  onComplete: () => void;
}

export const GiftAnimationOverlay: React.FC<GiftAnimationOverlayProps> = ({ animation, onComplete }) => {
  const lastSoundIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!animation) return;

    if (animation.soundEnabled !== false && lastSoundIdRef.current !== animation.id) {
      lastSoundIdRef.current = animation.id;
      sound8D.playGiftSound(
        animation.giftId || animation.giftName,
        Math.min(8, animation.comboCount || 1)
      );
    }

    const flightDurationMs = animation.quantity >= 5 ? 2150 : 1850;
    const timer = setTimeout(() => {
      onComplete();
    }, flightDurationMs);
    return () => clearTimeout(timer);
  }, [animation, onComplete]);

  if (!animation) return null;

  const trailCount = Math.min(4, Math.max(1, animation.quantity > 1 ? 3 : 1));
  const combo = animation.comboCount || 1;

  return (
    <div
      className="fixed inset-0 z-[95] pointer-events-none overflow-hidden"
      aria-live="polite"
    >
      <style>{`
        @keyframes espGiftFlyArc {
          0% {
            transform: translate3d(10vw, 74vh, 0) scale(0.55) rotate(-18deg);
            opacity: 0;
          }
          12% {
            opacity: 1;
          }
          48% {
            transform: translate3d(48vw, 34vh, 0) scale(1.28) rotate(8deg);
            opacity: 1;
          }
          84% {
            transform: translate3d(78vw, 20vh, 0) scale(1.0) rotate(-4deg);
            opacity: 0.95;
          }
          100% {
            transform: translate3d(88vw, 15vh, 0) scale(0.7) rotate(6deg);
            opacity: 0;
          }
        }
        @keyframes espGiftTrailWave {
          0%, 100% { transform: scaleX(0.85); opacity: 0.4; }
          50% { transform: scaleX(1.15); opacity: 0.85; }
        }
      `}</style>

      {Array.from({ length: trailCount }).map((_, idx) => {
        const delayMs = idx * 140;
        const yOffsetPx = idx === 0 ? 0 : idx === 1 ? 26 : -24;
        const isLead = idx === 0;
        return (
          <div
            key={`${animation.id}-fly-${idx}`}
            style={{
              top: `${yOffsetPx}px`,
              animation: `espGiftFlyArc ${animation.quantity >= 5 ? 1950 : 1750}ms cubic-bezier(0.22, 0.8, 0.32, 1) ${delayMs}ms forwards`,
              opacity: 0,
            }}
            className="absolute left-0 top-0 flex items-center gap-2 will-change-transform"
          >
            {/* Subtle Wind / Motion Trail behind the flying gift */}
            <div
              style={{ animation: 'espGiftTrailWave 0.6s ease-in-out infinite' }}
              className="w-14 sm:w-20 h-1 rounded-full bg-gradient-to-r from-transparent via-amber-300/75 to-white/90 blur-[1px] -mr-3"
            />

            <div className="relative flex flex-col items-center">
              <span
                className={`select-none leading-none drop-shadow-[0_10px_22px_rgba(251,191,36,0.65)] ${
                  isLead ? 'text-6xl sm:text-7xl' : 'text-4xl sm:text-5xl opacity-90'
                }`}
              >
                {animation.giftIcon}
              </span>

              {isLead && (
                <div className="mt-1.5 px-3 py-1 rounded-full bg-slate-950/80 border border-amber-300/50 shadow-lg backdrop-blur-xs flex items-center gap-1.5 text-[11px] sm:text-xs font-bold text-white whitespace-nowrap">
                  <span className="text-amber-300">{animation.senderName.split(' ')[0]}</span>
                  <span className="text-white/60">➔</span>
                  <span className="text-cyan-300">{animation.recipientName.split(' ')[0]}</span>
                  {animation.quantity > 1 && (
                    <span className="ml-0.5 px-1.5 py-0.2 rounded-full bg-amber-500 text-slate-950 font-black text-[10px]">
                      ×{animation.quantity}
                    </span>
                  )}
                  {combo >= 2 && (
                    <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white font-black text-[10px]">
                      x{combo}
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};

interface PacketRainOverlayProps {
  packets: RoomPacketDrop[];
  currentUserId: string;
  onClaimPacket: (packet: RoomPacketDrop) => void;
}

const FALL_COLUMNS = [8, 20, 34, 48, 62, 76, 88];

export const PacketRainOverlay: React.FC<PacketRainOverlayProps> = ({
  packets,
  currentUserId,
  onClaimPacket,
}) => {
  const claimablePackets = (packets || []).filter(
    (p) =>
      p.remainingCoins > 0 &&
      p.claimedBy.length < p.maxClaims &&
      !p.claimedBy.some((c) => c.userId === currentUserId)
  );

  if (claimablePackets.length === 0) return null;

  return (
    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
      <style>{`
        @keyframes espPacketFall {
          0% { transform: translateY(-48px) rotate(-6deg); opacity: 0; }
          12% { opacity: 1; }
          50% { transform: translateY(150px) rotate(6deg); }
          88% { opacity: 1; }
          100% { transform: translateY(340px) rotate(-5deg); opacity: 0; }
        }
      `}</style>

      {/* Top Quick Tap Loot Banners */}
      <div className="pointer-events-auto absolute top-14 left-1/2 -translate-x-1/2 z-30 flex flex-wrap justify-center gap-1.5 max-w-[95%]">
        {claimablePackets.slice(0, 2).map((pkt) => {
          const isBlue = pkt.packetType === 'blue';
          return (
            <button
              key={`bar-${pkt.id}`}
              type="button"
              onClick={() => onClaimPacket(pkt)}
              className={`px-3 py-1.5 rounded-full text-[11px] font-black text-white shadow-xl border flex items-center gap-1.5 cursor-pointer animate-bounce transition ${
                isBlue
                  ? 'bg-gradient-to-r from-cyan-500 via-blue-600 to-indigo-600 border-cyan-200 shadow-cyan-500/40'
                  : 'bg-gradient-to-r from-rose-600 via-red-600 to-amber-500 border-yellow-300 shadow-rose-500/40'
              }`}
            >
              <span className="text-sm">{isBlue ? '💠' : '🧧'}</span>
              <span>
                {pkt.senderName.split(' ')[0]}: {pkt.remainingCoins} 🪙 लूटें! ({pkt.maxClaims - pkt.claimedBy.length} left)
              </span>
            </button>
          );
        })}
      </div>

      {/* Animated Falling Clickable Packets across the Stage */}
      {claimablePackets.slice(0, 2).flatMap((pkt, pIdx) => {
        const isBlue = pkt.packetType === 'blue';
        return FALL_COLUMNS.map((leftPct, colIdx) => (
          <button
            key={`${pkt.id}-${colIdx}`}
            type="button"
            onClick={() => onClaimPacket(pkt)}
            title={`टैप करके ${isBlue ? 'नीला VIP पैकेट' : 'लाल पैकेट'} लूटें!`}
            style={{
              left: `${(leftPct + pIdx * 5) % 92}%`,
              top: '18px',
              animation: `espPacketFall ${3.2 + (colIdx % 3) * 0.75}s linear ${(colIdx * 0.45) + pIdx * 0.3}s infinite`,
            }}
            className={`pointer-events-auto absolute w-10 h-12 rounded-lg flex flex-col items-center justify-center shadow-lg border cursor-pointer hover:scale-110 transition ${
              isBlue
                ? 'bg-gradient-to-b from-cyan-400 to-blue-700 border-cyan-200 text-white'
                : 'bg-gradient-to-b from-rose-500 to-red-700 border-yellow-300 text-yellow-200'
            }`}
          >
            <span className="text-lg leading-none">{isBlue ? '💠' : '🧧'}</span>
            <span className="text-[8px] font-black tracking-tight mt-0.5">OPEN</span>
          </button>
        ));
      })}
    </div>
  );
};
