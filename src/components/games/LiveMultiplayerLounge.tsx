import React, { useState, useEffect, useRef } from 'react';
import confetti from 'canvas-confetti';
import {
  Mic,
  MicOff,
  Volume2,
  VolumeX,
  Users,
  Send,
  Play,
  LogOut,
  CheckCircle2,
  Crown,
  Dices,
  Sparkles,
  Copy,
  Check,
  MessageCircle,
  Globe,
  UserPlus,
  RotateCcw,
  Radio,
  Smile,
} from 'lucide-react';
import type {
  UserProfile,
  LiveMultiplayerGameType,
  LiveOnlinePlayer,
  LiveTablePlayer,
} from '../../types/index.ts';
import { AvatarFrame } from '../AvatarFrame.tsx';
import { sound8D } from '../../services/sound8d.ts';
import { useLiveLounge } from '../../hooks/useLiveLounge.ts';

interface LiveMultiplayerLoungeProps {
  user: UserProfile;
  onUpdateUser: (updated: UserProfile) => void;
  onOpenPlayerProfile: (player: {
    userId: string;
    fullName: string;
    username?: string;
    avatar?: string;
    frameType?: string;
    vipTier?: string;
    gameLevel?: number;
    charms?: number;
    roomAddress?: string;
  }) => void;
  onOpenFriendsInvite?: () => void;
  onOpenBuyCoins?: () => void;
  initialGameType?: LiveMultiplayerGameType;
}

const GAME_CATALOG: Array<{
  type: LiveMultiplayerGameType;
  title: string;
  subtitle: string;
  icon: string;
  maxPlayers: number;
  gradient: string;
}> = [
  {
    type: 'ludo_duel',
    title: 'Ludo Crown',
    subtitle: '2-4 Players · Safe Tiles & Captures',
    icon: '👑',
    maxPlayers: 4,
    gradient: 'from-violet-600 to-indigo-700',
  },
  {
    type: 'dice_duel',
    title: 'Royal Dice Race',
    subtitle: '2-4 Players · Ladders & Bonus 6s',
    icon: '🎲',
    maxPlayers: 4,
    gradient: 'from-amber-500 to-orange-600',
  },
  {
    type: 'card_duel',
    title: 'Card Clash',
    subtitle: '2-4 Players · 3-Round High Card',
    icon: '🃏',
    maxPlayers: 4,
    gradient: 'from-emerald-600 to-teal-700',
  },
  {
    type: 'tic_tac_toe',
    title: 'Neon X-O Duel',
    subtitle: '2 Players · Classic Strategy',
    icon: '⭕',
    maxPlayers: 2,
    gradient: 'from-sky-600 to-blue-700',
  },
];

const QUICK_EMOTES = [
  { emoji: '👋', label: 'Hi' },
  { emoji: '😂', label: 'Haha' },
  { emoji: '🔥', label: 'Fire' },
  { emoji: '❤️', label: 'Love' },
  { emoji: '👏', label: 'Clap' },
  { emoji: '😎', label: 'Cool' },
  { emoji: '🎲', label: 'Luck' },
  { emoji: '🥳', label: 'GG' },
];

const MOOD_PRESETS = [
  { emoji: '😊', label: 'Chilling' },
  { emoji: '🎲', label: 'Ready to Play' },
  { emoji: '🎙️', label: 'Voice Hangout' },
  { emoji: '🔥', label: 'On Fire' },
  { emoji: '☕', label: 'Vibing' },
];

const SEAT_COLORS = [
  { bg: 'bg-rose-500', ring: 'border-rose-400', text: 'text-rose-600', light: 'bg-rose-50' },
  { bg: 'bg-sky-500', ring: 'border-sky-400', text: 'text-sky-600', light: 'bg-sky-50' },
  { bg: 'bg-emerald-500', ring: 'border-emerald-400', text: 'text-emerald-600', light: 'bg-emerald-50' },
  { bg: 'bg-amber-500', ring: 'border-amber-400', text: 'text-amber-600', light: 'bg-amber-50' },
];

export const LiveMultiplayerLounge: React.FC<LiveMultiplayerLoungeProps> = ({
  user,
  onUpdateUser,
  onOpenPlayerProfile,
  onOpenFriendsInvite,
  onOpenBuyCoins,
  initialGameType = 'ludo_duel',
}) => {
  const {
    connected,
    onlinePlayers,
    tables,
    activeTable,
    tableChat,
    publicChat,
    emoteBursts,
    lastError,
    inVoice,
    isMicMuted,
    speakerMuted,
    micPermission,
    micLevel,
    isSpeakingSelf,
    voicePeers,
    connectedVoicePeerIds,
    mutedPeerIds,
    enableVoice,
    disableVoice,
    toggleMicMute,
    toggleSpeakerMute,
    togglePeerMute,
    createTable,
    joinTable,
    leaveTable,
    toggleReady,
    startTableMatch,
    rematchTable,
    sendGameAction,
    sendChatMessage,
    sendEmote,
    updateLiveMood,
  } = useLiveLounge({
    user,
    onSyncEconomy: ({ coins, gameXp, gameLevel }) => {
      onUpdateUser({ ...user, coins, gameXp, gameLevel });
    },
  });

  const [selectedGameType, setSelectedGameType] = useState<LiveMultiplayerGameType>(initialGameType);
  const [selectedBet, setSelectedBet] = useState<number>(0);
  const [customTitle, setCustomTitle] = useState('');
  const [chatChannel, setChatChannel] = useState<'table' | 'public'>('public');
  const [chatInput, setChatInput] = useState('');
  const [showMoodPicker, setShowMoodPicker] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);

  const chatScrollRef = useRef<HTMLDivElement | null>(null);
  const prevWinnerRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    if (activeTable) {
      setChatChannel('table');
    } else {
      setChatChannel('public');
    }
  }, [activeTable?.id]);

  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [tableChat.length, publicChat.length, chatChannel]);

  useEffect(() => {
    if (activeTable?.status === 'finished' && activeTable.winnerUserId && prevWinnerRef.current !== activeTable.winnerUserId) {
      prevWinnerRef.current = activeTable.winnerUserId;
      if (activeTable.winnerUserId === user.userId || activeTable.winnerUserId === 'DRAW') {
        sound8D.play8DChime(660, 'win');
        confetti({ particleCount: 70, spread: 60, origin: { y: 0.6 } });
      }
    } else if (activeTable?.status !== 'finished') {
      prevWinnerRef.current = undefined;
    }
  }, [activeTable?.status, activeTable?.winnerUserId, user.userId]);

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    const target = activeTable && chatChannel === 'table' ? 'table' : 'public';
    sendChatMessage(target, chatInput);
    setChatInput('');
  };

  const handleCopyInviteLink = () => {
    const cleanRoom = (user.roomAddress || user.personalRoomId || '').replace(/\D/g, '');
    const shareUrl = cleanRoom
      ? `${window.location.origin}/?room=${encodeURIComponent(cleanRoom)}&ref=${encodeURIComponent(user.userId)}`
      : `${window.location.origin}/?ref=${encodeURIComponent(user.userId)}`;
    navigator.clipboard
      .writeText(
        `🎮 आओ मेरे साथ ESP Live Table पर बैठकर बात करें और गेम खेलें!\nJoin Link: ${shareUrl}`
      )
      .catch(() => {});
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 2500);
  };

  const openProfileFromPlayer = (p: LiveOnlinePlayer | LiveTablePlayer) => {
    onOpenPlayerProfile({
      userId: p.userId,
      fullName: p.fullName,
      username: p.username,
      avatar: p.avatar,
      frameType: p.frameType,
      vipTier: p.vipTier,
      gameLevel: p.gameLevel,
      charms: p.charms,
      roomAddress: p.roomAddress,
    });
  };

  const visibleMessages = activeTable && chatChannel === 'table' ? tableChat : publicChat;
  const selfOnline = onlinePlayers.find(p => p.userId === user.userId);
  const activeMood = selfOnline?.liveMood || user.liveMood;

  const renderChatPanel = () => (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-xs flex flex-col h-[360px] lg:h-[460px] overflow-hidden">
      {/* Channel Header */}
      <div className="px-3.5 py-2.5 border-b border-slate-200 bg-slate-50 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          {activeTable && (
            <button
              type="button"
              onClick={() => setChatChannel('table')}
              className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition ${
                chatChannel === 'table'
                  ? 'bg-[#2874f0] text-white shadow-xs'
                  : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
              }`}
            >
              <MessageCircle className="w-3.5 h-3.5" />
              <span>Table Chat</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setChatChannel('public')}
            className={`min-h-[36px] px-3 py-1 rounded-lg text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition ${
              chatChannel === 'public' || !activeTable
                ? 'bg-[#fb641b] text-white shadow-xs'
                : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
            }`}
          >
            <Globe className="w-3.5 h-3.5" />
            <span>Public Lounge</span>
          </button>
        </div>
        <span className="text-[11px] font-bold text-slate-500 tabular-nums">
          {onlinePlayers.length} Online
        </span>
      </div>

      {/* Messages Feed */}
      <div ref={chatScrollRef} className="flex-1 overflow-y-auto p-3 space-y-2.5 bg-slate-50/50">
        {visibleMessages.length === 0 ? (
          <div className="h-full flex flex-col items-center justify-center text-center text-xs text-slate-400 px-4">
            <MessageCircle className="w-7 h-7 mb-1.5 opacity-40" />
            <p className="font-semibold text-slate-500">
              {chatChannel === 'table'
                ? 'टेबल पर बैठे दोस्तों को "Hi 👋" बोलकर बातचीत शुरू करें!'
                : 'पब्लिक लाउंज में अभी कोई संदेश नहीं — पहला संदेश भेजें!'}
            </p>
          </div>
        ) : (
          visibleMessages.map(msg => {
            if (msg.isSystem) {
              return (
                <div
                  key={msg.id}
                  className="text-center text-[11px] font-bold text-indigo-700 bg-indigo-50 border border-indigo-100 rounded-lg px-2.5 py-1.5"
                >
                  {msg.text}
                </div>
              );
            }
            const isMe = msg.senderId === user.userId;
            return (
              <div
                key={msg.id}
                className={`flex items-start gap-2 ${isMe ? 'flex-row-reverse text-right' : ''}`}
              >
                <button
                  type="button"
                  onClick={() =>
                    onOpenPlayerProfile({
                      userId: msg.senderId,
                      fullName: msg.senderName,
                      username: msg.senderUsername,
                      avatar: msg.senderAvatar,
                      frameType: msg.senderFrame,
                      gameLevel: msg.senderLevel,
                    })
                  }
                  className="shrink-0 cursor-pointer hover:scale-105 transition"
                  title="प्रोफाइल देखें"
                >
                  <img
                    src={msg.senderAvatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${msg.senderId}`}
                    alt={msg.senderName}
                    className="w-8 h-8 rounded-full object-cover border border-slate-200 bg-white"
                  />
                </button>
                <div className={`max-w-[78%] min-w-0`}>
                  <div className={`flex items-center gap-1.5 text-[10px] mb-0.5 ${isMe ? 'justify-end' : ''}`}>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenPlayerProfile({
                          userId: msg.senderId,
                          fullName: msg.senderName,
                          username: msg.senderUsername,
                          avatar: msg.senderAvatar,
                          frameType: msg.senderFrame,
                          gameLevel: msg.senderLevel,
                        })
                      }
                      className="font-extrabold text-slate-700 hover:text-[#2874f0] truncate cursor-pointer"
                    >
                      {msg.senderName}
                      {msg.senderUsername ? ` (@${msg.senderUsername})` : ''}
                    </button>
                    <span className="text-slate-400 font-mono">{msg.time}</span>
                  </div>
                  <div
                    className={`inline-block rounded-2xl px-3 py-2 text-xs font-medium leading-snug break-words shadow-2xs ${
                      isMe
                        ? 'bg-[#2874f0] text-white rounded-tr-xs'
                        : 'bg-white text-slate-800 border border-slate-200 rounded-tl-xs'
                    }`}
                  >
                    {msg.text}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Chat Input */}
      <form onSubmit={handleSendChat} className="p-2.5 border-t border-slate-200 bg-white flex items-center gap-2">
        <input
          type="text"
          value={chatInput}
          onChange={e => setChatInput(e.target.value)}
          placeholder={
            activeTable && chatChannel === 'table'
              ? 'टेबल के दोस्तों से बात करें...'
              : 'पब्लिक लाउंज में सभी से बात करें...'
          }
          className="flex-1 min-w-0 min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3 text-sm text-slate-900 placeholder-slate-400 outline-none"
        />
        <button
          type="submit"
          aria-label="Send message"
          className="min-w-[44px] min-h-[44px] px-3.5 rounded-xl bg-[#2874f0] hover:bg-[#1c62d6] text-white flex items-center justify-center cursor-pointer transition shrink-0"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );

  const renderGameBoard = () => {
    if (!activeTable) return null;
    const isHost = activeTable.hostUserId === user.userId;
    const mySeat = activeTable.players.find(p => p.userId === user.userId);
    const isMyTurn = activeTable.status === 'playing' && activeTable.turnUserId === user.userId;
    const turnPlayer = activeTable.players.find(p => p.userId === activeTable.turnUserId);

    if (activeTable.status === 'waiting') {
      return (
        <div className="bg-slate-900 text-white rounded-2xl p-5 border border-slate-700/80 text-center space-y-4">
          <div className="space-y-1">
            <p className="text-xs font-bold text-amber-300 uppercase tracking-wider">
              {GAME_CATALOG.find(g => g.type === activeTable.gameType)?.icon}{' '}
              {GAME_CATALOG.find(g => g.type === activeTable.gameType)?.title} · Table Ready
            </p>
            <h4 className="text-lg font-black">
              {activeTable.players.length < 2
                ? 'कम से कम 1 और असली दोस्त के बैठने का इंतज़ार...'
                : 'खिलाड़ी तैयार हैं — अब गेम शुरू करें!'}
            </h4>
            <p className="text-xs text-slate-300">
              जब तक दोस्त आ रहे हैं, ऊपर माइक ऑन करके बात करें और चैट में गपशप करें।
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2.5">
            {mySeat && !isHost && (
              <button
                type="button"
                onClick={toggleReady}
                className={`min-h-[44px] px-5 py-2.5 rounded-xl font-black text-sm flex items-center gap-2 cursor-pointer transition ${
                  mySeat.ready
                    ? 'bg-emerald-500 text-white'
                    : 'bg-white text-slate-900 hover:bg-slate-100'
                }`}
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{mySeat.ready ? 'Ready ✓' : 'Ready हो जाएं'}</span>
              </button>
            )}

            {isHost && (
              <button
                type="button"
                disabled={activeTable.players.length < 2}
                onClick={startTableMatch}
                className="min-h-[44px] px-6 py-2.5 rounded-xl bg-gradient-to-r from-[#fb641b] to-amber-500 hover:brightness-105 disabled:opacity-45 disabled:cursor-not-allowed text-white font-black text-sm flex items-center gap-2 shadow-lg cursor-pointer transition"
              >
                <Play className="w-4 h-4 fill-white" />
                <span>
                  {activeTable.players.length < 2
                    ? '2+ खिलाड़ियों का इंतज़ार'
                    : activeTable.minBet > 0
                    ? `Start Match (${activeTable.minBet}c Each)`
                    : 'Start Free Match'}
                </span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenFriendsInvite || handleCopyInviteLink}
              className="min-h-[44px] px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-white/20 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer transition"
            >
              <UserPlus className="w-4 h-4" />
              <span>{copiedInvite ? 'Link Copied ✓' : 'Invite Friends'}</span>
            </button>
          </div>
        </div>
      );
    }

    // Playing or Finished UI per gameType
    return (
      <div className="bg-slate-900 text-white rounded-2xl p-4 sm:p-5 border border-slate-700/80 space-y-4">
        {/* Status Banner */}
        <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-800/90 rounded-xl px-3.5 py-2.5 border border-slate-700">
          <div className="text-xs font-bold text-slate-100">
            {activeTable.lastLog || 'मैच लाइव चल रहा है'}
          </div>
          {activeTable.status === 'playing' && turnPlayer && (
            <span
              className={`px-2.5 py-1 rounded-lg text-[11px] font-black ${
                isMyTurn ? 'bg-emerald-500 text-white animate-pulse' : 'bg-slate-700 text-slate-200'
              }`}
            >
              {isMyTurn ? '🔥 आपकी बारी!' : `${turnPlayer.fullName.split(' ')[0]} की बारी`}
            </span>
          )}
        </div>

        {/* DICE DUEL */}
        {activeTable.gameType === 'dice_duel' && (
          <div className="space-y-3">
            <div className="space-y-2">
              {activeTable.players.map((p, idx) => {
                const pos = Number(activeTable.gameState?.positions?.[p.userId] || 0);
                const pct = Math.min(100, Math.round((pos / 30) * 100));
                const color = SEAT_COLORS[idx % SEAT_COLORS.length];
                return (
                  <div key={p.userId} className="bg-slate-800/70 rounded-xl p-2.5 border border-slate-700/70">
                    <div className="flex items-center justify-between text-xs mb-1.5">
                      <span className="font-bold flex items-center gap-2">
                        <img src={p.avatar} alt={p.fullName} className="w-5 h-5 rounded-full object-cover" />
                        <span>{p.fullName}</span>
                      </span>
                      <span className="font-mono font-black text-amber-300 tabular-nums">{pos} / 30</span>
                    </div>
                    <div className="w-full h-3 rounded-full bg-slate-950 overflow-hidden">
                      <div
                        className={`h-full ${color.bg} transition-all duration-300 rounded-full`}
                        style={{ width: `${Math.max(4, pct)}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>

            {activeTable.status === 'playing' && (
              <div className="flex items-center justify-between gap-3 pt-1">
                <div className="text-xs text-slate-300">
                  Ladders: <span className="text-emerald-300 font-bold">6→12, 15→22, 24→28</span>
                  {activeTable.gameState?.lastRoll && (
                    <span className="ml-2 text-amber-300 font-black">
                      Last: 🎲 {activeTable.gameState.lastRoll.roll}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={!isMyTurn}
                  onClick={() => {
                    sound8D.play8DChime(540, 'click');
                    sendGameAction('roll');
                  }}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#fb641b] hover:bg-[#e5530d] disabled:bg-slate-700 disabled:text-slate-400 text-white font-black text-sm flex items-center gap-2 cursor-pointer transition shrink-0"
                >
                  <Dices className="w-4 h-4" />
                  <span>{isMyTurn ? 'Roll Dice' : 'Wait Turn'}</span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* LUDO DUEL */}
        {activeTable.gameType === 'ludo_duel' && (
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {activeTable.players.map((p, idx) => {
                const pair: [number, number] = activeTable.gameState?.tokens?.[p.userId] || [-1, -1];
                const color = SEAT_COLORS[idx % SEAT_COLORS.length];
                const awaitingChoice =
                  isMyTurn &&
                  p.userId === user.userId &&
                  Boolean(activeTable.gameState?.awaitingTokenChoice);
                const roll = Number(activeTable.gameState?.lastRoll?.roll || 0);

                return (
                  <div
                    key={p.userId}
                    className={`rounded-xl p-3 bg-slate-800/80 border ${
                      activeTable.turnUserId === p.userId ? 'border-amber-400' : 'border-slate-700'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-xs font-black flex items-center gap-1.5 truncate">
                        <span className={`w-2.5 h-2.5 rounded-full ${color.bg}`} />
                        <span className="truncate">{p.fullName}</span>
                      </span>
                      <span className="text-[11px] text-slate-400 font-mono">
                        Home {pair.filter(t => t >= 27).length}/2
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                      {[0, 1].map(tIdx => {
                        const pos = pair[tIdx];
                        const canMove =
                          awaitingChoice && ((pos === -1 && roll === 6) || (pos >= 0 && pos < 27));
                        return (
                          <button
                            key={tIdx}
                            type="button"
                            disabled={!canMove}
                            onClick={() => sendGameAction('move_token', { tokenIndex: tIdx })}
                            className={`min-h-[44px] rounded-xl px-2.5 py-2 text-xs font-black border transition ${
                              canMove
                                ? 'bg-amber-400 text-slate-950 border-yellow-200 animate-pulse cursor-pointer'
                                : pos >= 27
                                ? 'bg-emerald-900/60 text-emerald-300 border-emerald-600/50'
                                : 'bg-slate-900 text-slate-200 border-slate-700'
                            }`}
                          >
                            <div>Token #{tIdx + 1}</div>
                            <div className="text-[10px] font-mono opacity-80">
                              {pos === -1 ? 'Base (Need 6)' : pos >= 27 ? 'HOME 👑' : `Step ${pos}/27`}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>

            {activeTable.status === 'playing' && (
              <div className="flex items-center justify-between gap-3">
                <div className="text-xs text-slate-300">
                  Safe Steps: <span className="text-sky-300 font-bold">0, 7, 14, 21</span>
                  {activeTable.gameState?.lastRoll && (
                    <span className="ml-2 text-amber-300 font-black">
                      🎲 {activeTable.gameState.lastRoll.roll}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  disabled={!isMyTurn || Boolean(activeTable.gameState?.awaitingTokenChoice)}
                  onClick={() => {
                    sound8D.play8DChime(520, 'click');
                    sendGameAction('roll');
                  }}
                  className="min-h-[44px] px-5 py-2.5 rounded-xl bg-[#fb641b] hover:bg-[#e5530d] disabled:bg-slate-700 disabled:text-slate-400 text-white font-black text-sm flex items-center gap-2 cursor-pointer transition"
                >
                  <Dices className="w-4 h-4" />
                  <span>
                    {activeTable.gameState?.awaitingTokenChoice && isMyTurn
                      ? 'Select Token Above'
                      : isMyTurn
                      ? 'Roll Ludo Dice'
                      : 'Wait Turn'}
                  </span>
                </button>
              </div>
            )}
          </div>
        )}

        {/* CARD DUEL */}
        {activeTable.gameType === 'card_duel' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between text-xs text-slate-300">
              <span>
                Round <strong className="text-white">{activeTable.gameState?.round || 1}</strong> /{' '}
                {activeTable.gameState?.maxRounds || 3}
              </span>
              <div className="flex flex-wrap gap-2">
                {activeTable.players.map(p => (
                  <span key={p.userId} className="px-2 py-0.5 rounded bg-slate-800 border border-slate-700 font-bold">
                    {p.fullName.split(' ')[0]}: {activeTable.gameState?.scores?.[p.userId] || 0} pts
                  </span>
                ))}
              </div>
            </div>

            {/* Center Table Cards */}
            <div className="min-h-[84px] rounded-xl bg-emerald-950/60 border border-emerald-700/50 p-3 flex flex-wrap items-center justify-center gap-3">
              {(activeTable.gameState?.tableCards || []).length === 0 ? (
                <span className="text-xs text-emerald-200/80 font-semibold">
                  इस राउंड का पहला पत्ता चलने का इंतज़ार...
                </span>
              ) : (
                (activeTable.gameState.tableCards as Array<any>).map(tc => (
                  <div key={tc.userId} className="flex flex-col items-center gap-1">
                    <div
                      className={`w-12 h-16 rounded-xl bg-white flex flex-col items-center justify-center font-black text-base shadow ${
                        tc.card.suit === '♥' || tc.card.suit === '♦' ? 'text-rose-600' : 'text-slate-900'
                      }`}
                    >
                      <span>{tc.card.rank}</span>
                      <span className="text-xs leading-none">{tc.card.suit}</span>
                    </div>
                    <span className="text-[10px] text-emerald-200 font-bold truncate max-w-[64px]">
                      {tc.fullName.split(' ')[0]}
                    </span>
                  </div>
                ))
              )}
            </div>

            {/* My Hand */}
            {activeTable.status === 'playing' && (
              <div>
                <div className="text-[11px] font-bold text-slate-300 mb-1.5">
                  आपके पत्ते ({isMyTurn ? 'चाल चलने के लिए टैप करें' : 'अपनी बारी का इंतज़ार करें'}):
                </div>
                <div className="flex items-center justify-center gap-2.5">
                  {((activeTable.gameState?.hands?.[user.userId] || []) as Array<any>).map(card => (
                    <button
                      key={card.id}
                      type="button"
                      disabled={!isMyTurn}
                      onClick={() => {
                        sound8D.play8DChime(500, 'click');
                        sendGameAction('play_card', { cardId: card.id });
                      }}
                      className={`w-16 h-22 rounded-xl bg-white border-2 flex flex-col items-center justify-center font-black text-lg transition ${
                        isMyTurn
                          ? 'border-amber-400 hover:-translate-y-1.5 cursor-pointer shadow-lg'
                          : 'border-slate-500 opacity-60 cursor-not-allowed'
                      } ${card.suit === '♥' || card.suit === '♦' ? 'text-rose-600' : 'text-slate-900'}`}
                    >
                      <span>{card.rank}</span>
                      <span className="text-sm">{card.suit}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}

        {/* TIC TAC TOE */}
        {activeTable.gameType === 'tic_tac_toe' && (
          <div className="flex flex-col items-center space-y-3">
            <div className="grid grid-cols-3 gap-2 w-56 sm:w-64">
              {((activeTable.gameState?.board || Array(9).fill(null)) as Array<'X' | 'O' | null>).map((cell, idx) => {
                const winLine: number[] = activeTable.gameState?.winLine || [];
                const isWinCell = winLine.includes(idx);
                const canClick = activeTable.status === 'playing' && isMyTurn && cell === null;
                return (
                  <button
                    key={idx}
                    type="button"
                    disabled={!canClick}
                    onClick={() => {
                      sound8D.play8DChime(560, 'click');
                      sendGameAction('place', { cellIndex: idx });
                    }}
                    className={`aspect-square rounded-xl border-2 text-2xl font-black flex items-center justify-center transition ${
                      isWinCell
                        ? 'bg-emerald-500 text-white border-emerald-300 shadow-lg'
                        : cell === 'X'
                        ? 'bg-sky-950 text-sky-400 border-sky-500/60'
                        : cell === 'O'
                        ? 'bg-rose-950 text-rose-400 border-rose-500/60'
                        : canClick
                        ? 'bg-slate-800 hover:bg-slate-700 border-slate-600 cursor-pointer'
                        : 'bg-slate-800/60 border-slate-700/60'
                    }`}
                  >
                    {cell || ''}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Match Finished Footer */}
        {activeTable.status === 'finished' && (
          <div className="pt-2 border-t border-slate-700 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-300 font-black text-sm">
              <Crown className="w-5 h-5" />
              <span>Winner: {activeTable.winnerName || 'Completed'}</span>
            </div>
            <button
              type="button"
              onClick={rematchTable}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer transition"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Play Rematch</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="w-full space-y-4">
      {/* 1. Live Presence + Self Mood Strip */}
      <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span
              className={`w-2.5 h-2.5 rounded-full ${
                connected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400'
              }`}
            />
            <div>
              <h3 className="text-sm sm:text-base font-black text-slate-900">
                Live Hangout &amp; Multiplayer Tables
              </h3>
              <p className="text-[11px] text-slate-500 font-medium">
                असली खिलाड़ियों के साथ बैठें, लाइव आवाज़ में बात करें और साथ में गेम खेलें
              </p>
            </div>
          </div>

          {/* Mood Button */}
          <div className="relative">
            <button
              type="button"
              onClick={() => setShowMoodPicker(prev => !prev)}
              className="min-h-[40px] px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-sky-50 border border-slate-200 text-xs font-bold text-slate-800 flex items-center gap-1.5 cursor-pointer transition"
            >
              <span>{activeMood?.emoji || '😊'}</span>
              <span>{activeMood?.label || 'Set Live Mood'}</span>
              <Smile className="w-3.5 h-3.5 text-[#2874f0]" />
            </button>
            {showMoodPicker && (
              <div className="absolute right-0 mt-1.5 w-52 bg-white rounded-xl border border-slate-200 shadow-xl p-2 z-30 space-y-1">
                {MOOD_PRESETS.map(m => (
                  <button
                    key={m.label}
                    type="button"
                    onClick={() => {
                      updateLiveMood(m.emoji, m.label);
                      setShowMoodPicker(false);
                    }}
                    className="w-full px-2.5 py-2 rounded-lg hover:bg-sky-50 text-left text-xs font-bold text-slate-800 flex items-center gap-2 cursor-pointer"
                  >
                    <span className="text-base">{m.emoji}</span>
                    <span>{m.label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Online Players Row (Real Profiles Tap-to-Open) */}
        <div className="flex items-center gap-3 overflow-x-auto pb-1">
          {onlinePlayers.length === 0 ? (
            <div className="text-xs text-slate-400 font-medium py-1">
              कनेक्ट हो रहा है...
            </div>
          ) : (
            onlinePlayers.map(p => (
              <button
                key={p.userId}
                type="button"
                onClick={() => openProfileFromPlayer(p)}
                className="shrink-0 flex flex-col items-center gap-1 group cursor-pointer min-w-[68px]"
                title="प्रोफाइल देखें"
              >
                <div className="relative">
                  <AvatarFrame
                    src={p.avatar}
                    alt={p.fullName}
                    size="sm"
                    frameType={p.frameType}
                    vipTier={p.vipTier}
                    level={p.gameLevel}
                    isSpeaking={p.isSpeaking}
                  />
                  <span className="absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full bg-emerald-500 border-2 border-white" />
                  {p.liveMood && (
                    <span
                      title={p.liveMood.label}
                      className="absolute -top-1.5 -right-2 px-1 rounded-full bg-white border border-slate-200 text-[11px] shadow-2xs"
                    >
                      {p.liveMood.emoji}
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-bold text-slate-700 group-hover:text-[#2874f0] truncate max-w-[72px]">
                  {p.username ? `@${p.username}` : p.fullName.split(' ')[0]}
                </span>
              </button>
            ))
          )}
        </div>
      </div>

      {lastError && (
        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold">
          {lastError}
        </div>
      )}

      {/* 2. ACTIVE SEATED TABLE OR LOBBY GRID */}
      {activeTable ? (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left 7 Cols: Seated Table + Voice Bar + Game Board */}
          <div className="lg:col-span-7 space-y-3.5">
            {/* Table Header + Real-Time Voice Controls */}
            <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-lg">
                      {GAME_CATALOG.find(g => g.type === activeTable.gameType)?.icon}
                    </span>
                    <h4 className="text-sm sm:text-base font-black text-slate-900">
                      {activeTable.title}
                    </h4>
                  </div>
                  <p className="text-[11px] font-semibold text-slate-500">
                    {activeTable.minBet > 0
                      ? `🪙 Pot Entry: ${activeTable.minBet} Coins (${activeTable.potCoins}c Total)`
                      : '🆓 Free Hangout Match'}
                    {' · '}
                    {activeTable.players.length}/{activeTable.maxPlayers} Seated
                  </p>
                </div>

                <button
                  type="button"
                  onClick={leaveTable}
                  className="min-h-[40px] px-3 py-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-extrabold flex items-center gap-1.5 cursor-pointer transition"
                >
                  <LogOut className="w-3.5 h-3.5" />
                  <span>Leave Table</span>
                </button>
              </div>

              {/* Live WebRTC Voice Hangout Controls */}
              <div className="bg-slate-900 text-white rounded-xl p-3 flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2">
                  {!inVoice ? (
                    <button
                      type="button"
                      onClick={() => void enableVoice({ scope: 'table', channelId: activeTable.id })}
                      className="min-h-[44px] px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-black flex items-center gap-2 cursor-pointer transition shadow"
                    >
                      <Mic className="w-4 h-4" />
                      <span>
                        {micPermission === 'requesting' ? 'माइक जुड़ रहा है...' : 'Join Live Voice Mic'}
                      </span>
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={toggleMicMute}
                        className={`min-h-[44px] px-3.5 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer transition ${
                          isMicMuted
                            ? 'bg-rose-600 hover:bg-rose-700 text-white'
                            : 'bg-emerald-500 hover:bg-emerald-600 text-white'
                        }`}
                      >
                        {isMicMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                        <span>{isMicMuted ? 'Mic Muted' : isSpeakingSelf ? 'Speaking...' : 'Mic Live'}</span>
                      </button>

                      {/* Real Audio Energy Meter */}
                      <div className="flex items-end gap-0.5 h-5 px-2 bg-slate-800 rounded-lg border border-slate-700">
                        {[15, 30, 50, 70, 90].map(thresh => (
                          <div
                            key={thresh}
                            className={`w-1 rounded-full transition-all ${
                              !isMicMuted && micLevel >= thresh ? 'bg-emerald-400 h-4' : 'bg-slate-600 h-1.5'
                            }`}
                          />
                        ))}
                      </div>

                      <button
                        type="button"
                        onClick={disableVoice}
                        className="min-h-[44px] px-3 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold cursor-pointer"
                      >
                        Off
                      </button>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-bold text-slate-300 flex items-center gap-1">
                    <Radio className="w-3.5 h-3.5 text-emerald-400" />
                    <span>
                      {voicePeers.length} Mic · {connectedVoicePeerIds.length} Audio Link
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={toggleSpeakerMute}
                    className={`min-w-[40px] min-h-[40px] rounded-xl flex items-center justify-center cursor-pointer border transition ${
                      speakerMuted
                        ? 'bg-rose-600/20 border-rose-500 text-rose-300'
                        : 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700'
                    }`}
                    title={speakerMuted ? 'Unmute Table Audio' : 'Mute Table Audio'}
                  >
                    {speakerMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              {/* Seated Real Player Cards around Table */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {Array.from({ length: activeTable.maxPlayers }).map((_, slotIdx) => {
                  const seatPlayer = activeTable.players[slotIdx];
                  if (!seatPlayer) {
                    return (
                      <div
                        key={slotIdx}
                        className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 flex flex-col items-center justify-center text-center min-h-[118px]"
                      >
                        <Users className="w-5 h-5 text-slate-300 mb-1" />
                        <span className="text-[11px] font-bold text-slate-400">Seat #{slotIdx + 1} Open</span>
                      </div>
                    );
                  }
                  const isTurn = activeTable.turnUserId === seatPlayer.userId && activeTable.status === 'playing';
                  const isSelf = seatPlayer.userId === user.userId;
                  const speakingNow = isSelf ? isSpeakingSelf : seatPlayer.isSpeaking;
                  const recentEmote = [...emoteBursts]
                    .reverse()
                    .find(e => e.fromUserId === seatPlayer.userId || e.toUserId === seatPlayer.userId);
                  const peerMuted = Boolean(mutedPeerIds[seatPlayer.userId]);

                  return (
                    <div
                      key={seatPlayer.userId}
                      className={`relative rounded-xl border p-2.5 flex flex-col items-center text-center transition ${
                        isTurn
                          ? 'bg-amber-50 border-amber-400 shadow-sm'
                          : speakingNow
                          ? 'bg-emerald-50 border-emerald-400'
                          : 'bg-white border-slate-200'
                      }`}
                    >
                      {recentEmote && (
                        <div className="absolute -top-3 left-1/2 -translate-x-1/2 z-20 px-2 py-0.5 rounded-full bg-slate-900 text-white text-xs font-black shadow-lg animate-bounce whitespace-nowrap">
                          {recentEmote.emoji} {recentEmote.label}
                        </div>
                      )}

                      <button
                        type="button"
                        onClick={() => openProfileFromPlayer(seatPlayer)}
                        className="relative cursor-pointer hover:scale-105 transition"
                        title="रियल प्रोफाइल देखें"
                      >
                        <AvatarFrame
                          src={seatPlayer.avatar}
                          alt={seatPlayer.fullName}
                          size="md"
                          frameType={seatPlayer.frameType}
                          vipTier={seatPlayer.vipTier}
                          level={seatPlayer.gameLevel}
                          isSpeaking={speakingNow}
                        />
                        {seatPlayer.liveMood && (
                          <span className="absolute -top-1 -right-1 px-1 rounded-full bg-white border border-slate-200 text-xs shadow-xs">
                            {seatPlayer.liveMood.emoji}
                          </span>
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => openProfileFromPlayer(seatPlayer)}
                        className="mt-1.5 text-xs font-extrabold text-slate-900 hover:text-[#2874f0] truncate max-w-full cursor-pointer"
                      >
                        {seatPlayer.fullName.split(' ')[0]}
                      </button>
                      <span className="text-[10px] font-mono text-slate-500 truncate max-w-full">
                        {seatPlayer.username ? `@${seatPlayer.username}` : `Lv.${seatPlayer.gameLevel}`}
                      </span>

                      <div className="mt-1.5 flex items-center gap-1">
                        {seatPlayer.userId === activeTable.hostUserId && (
                          <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-100 text-amber-900">
                            Host
                          </span>
                        )}
                        {seatPlayer.inVoice && (
                          <span
                            className={`text-[9px] font-bold px-1.5 py-0.5 rounded ${
                              seatPlayer.isMuted
                                ? 'bg-slate-100 text-slate-500'
                                : speakingNow
                                ? 'bg-emerald-500 text-white'
                                : 'bg-emerald-100 text-emerald-800'
                            }`}
                          >
                            {seatPlayer.isMuted ? 'Muted' : 'Mic On'}
                          </span>
                        )}
                        {!isSelf && seatPlayer.inVoice && (
                          <button
                            type="button"
                            onClick={() => togglePeerMute(seatPlayer.userId)}
                            className="p-1 rounded bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
                            title={peerMuted ? 'Unmute Player' : 'Mute Player'}
                          >
                            {peerMuted ? <VolumeX className="w-3 h-3 text-rose-600" /> : <Volume2 className="w-3 h-3" />}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Quick Live Emotes Bar */}
              <div className="flex items-center gap-1.5 overflow-x-auto pt-1">
                <span className="text-[11px] font-bold text-slate-500 shrink-0 mr-1">Emote:</span>
                {QUICK_EMOTES.map(em => (
                  <button
                    key={em.label}
                    type="button"
                    onClick={() => {
                      sound8D.play8DChime(620, 'click');
                      sendEmote(em.emoji, em.label, 'table');
                    }}
                    className="min-h-[38px] px-2.5 py-1 rounded-xl bg-slate-50 hover:bg-sky-50 border border-slate-200 text-xs font-bold text-slate-800 flex items-center gap-1 shrink-0 cursor-pointer transition active:scale-95"
                  >
                    <span>{em.emoji}</span>
                    <span>{em.label}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Interactive Server-Authoritative Game Board */}
            {renderGameBoard()}
          </div>

          {/* Right 5 Cols: Table & Public Chat */}
          <div className="lg:col-span-5">{renderChatPanel()}</div>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* Left 7 Cols: Create Table + Live Open Tables */}
          <div className="lg:col-span-7 space-y-4">
            {/* Create Table Card */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3.5">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-black text-slate-900">
                  1. नया मल्टीप्लेयर टेबल खोलें (Create Table)
                </h4>
                <span className="text-xs font-bold text-amber-700">
                  🪙 {(user.coins || 0).toLocaleString()} Coins
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {GAME_CATALOG.map(g => (
                  <button
                    key={g.type}
                    type="button"
                    onClick={() => setSelectedGameType(g.type)}
                    className={`p-2.5 rounded-xl border text-left transition cursor-pointer min-h-[72px] ${
                      selectedGameType === g.type
                        ? 'border-[#2874f0] bg-sky-50 shadow-2xs'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="text-xl mb-1">{g.icon}</div>
                    <div className="text-xs font-black text-slate-900 leading-tight">{g.title}</div>
                    <div className="text-[10px] text-slate-500 mt-0.5">{g.maxPlayers} Players</div>
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="text"
                  value={customTitle}
                  onChange={e => setCustomTitle(e.target.value)}
                  placeholder="टेबल का नाम (जैसे: Friends Night Ludo)"
                  className="min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3 text-sm text-slate-900 placeholder-slate-400 outline-none"
                />
                <div className="grid grid-cols-4 gap-1.5">
                  {[0, 10, 25, 50].map(bet => (
                    <button
                      key={bet}
                      type="button"
                      onClick={() => setSelectedBet(bet)}
                      className={`min-h-[44px] rounded-xl text-xs font-black border cursor-pointer transition ${
                        selectedBet === bet
                          ? 'bg-[#fb641b] text-white border-[#fb641b]'
                          : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {bet === 0 ? 'Free' : `🪙${bet}`}
                    </button>
                  ))}
                </div>
              </div>

              {selectedBet > 0 && (user.coins || 0) < selectedBet && onOpenBuyCoins && (
                <div className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-900">
                  <span>इस स्टेक के लिए {selectedBet} Coins चाहिए।</span>
                  <button
                    type="button"
                    onClick={onOpenBuyCoins}
                    className="px-3 py-1.5 rounded-lg bg-[#2874f0] text-white font-bold cursor-pointer"
                  >
                    Buy Coins
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  const chosen = GAME_CATALOG.find(g => g.type === selectedGameType);
                  createTable(selectedGameType, selectedBet, customTitle || undefined, chosen?.maxPlayers || 4);
                }}
                className="w-full min-h-[46px] rounded-xl bg-[#2874f0] hover:bg-[#1c62d6] text-white font-black text-sm flex items-center justify-center gap-2 shadow cursor-pointer transition"
              >
                <Sparkles className="w-4 h-4" />
                <span>Create Table &amp; Sit Down</span>
              </button>
            </div>

            {/* Active Open Tables */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between">
                <h4 className="text-sm font-black text-slate-900">
                  2. लाइव चल रही टेबल्स ({tables.length})
                </h4>
                <button
                  type="button"
                  onClick={handleCopyInviteLink}
                  className="text-xs font-bold text-[#2874f0] hover:underline flex items-center gap-1 cursor-pointer"
                >
                  {copiedInvite ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedInvite ? 'Copied' : 'Invite Friends'}</span>
                </button>
              </div>

              {tables.length === 0 ? (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center space-y-1.5">
                  <div className="text-2xl">🪑</div>
                  <p className="text-xs font-bold text-slate-700">अभी कोई टेबल खाली नहीं है</p>
                  <p className="text-[11px] text-slate-500">
                    ऊपर "Create Table &amp; Sit Down" दबाकर अपनी टेबल खोलें — दोस्त तुरंत जुड़ सकते हैं!
                  </p>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {tables.map(tbl => {
                    const meta = GAME_CATALOG.find(g => g.type === tbl.gameType);
                    const canJoin = tbl.status === 'waiting' && tbl.players.length < tbl.maxPlayers;
                    return (
                      <div
                        key={tbl.id}
                        className="rounded-xl border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-3 hover:border-blue-300 transition bg-white"
                      >
                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-center gap-2">
                            <span className="text-xl">{meta?.icon || '🎮'}</span>
                            <div className="min-w-0">
                              <div className="text-sm font-black text-slate-900 truncate">
                                {tbl.title}
                              </div>
                              <div className="text-[11px] text-slate-500 font-semibold">
                                {meta?.title} · {tbl.minBet === 0 ? 'Free' : `🪙 ${tbl.minBet}c`} ·{' '}
                                {tbl.status === 'waiting' ? 'Open Seat' : tbl.status === 'playing' ? 'Live Match' : 'Finished'}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 flex-wrap">
                            {tbl.players.map(p => (
                              <button
                                key={p.userId}
                                type="button"
                                onClick={() => openProfileFromPlayer(p)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-100 hover:bg-sky-50 text-[11px] font-bold text-slate-700 cursor-pointer"
                              >
                                <img src={p.avatar} alt={p.fullName} className="w-4 h-4 rounded-full object-cover" />
                                <span>{p.fullName.split(' ')[0]}</span>
                                {p.inVoice && !p.isMuted && <span className="text-emerald-600">🎙️</span>}
                              </button>
                            ))}
                          </div>
                        </div>

                        <button
                          type="button"
                          disabled={!canJoin}
                          onClick={() => joinTable(tbl.id)}
                          className={`min-h-[44px] px-4 py-2 rounded-xl text-xs font-black cursor-pointer transition shrink-0 ${
                            canJoin
                              ? 'bg-[#fb641b] hover:bg-[#e5530d] text-white shadow-xs'
                              : 'bg-slate-100 text-slate-400 cursor-not-allowed'
                          }`}
                        >
                          {canJoin ? `Join (${tbl.players.length}/${tbl.maxPlayers})` : tbl.status === 'playing' ? 'In Game' : 'Full'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          {/* Right 5 Cols: Public Lounge Chat */}
          <div className="lg:col-span-5">{renderChatPanel()}</div>
        </div>
      )}
    </div>
  );
};
