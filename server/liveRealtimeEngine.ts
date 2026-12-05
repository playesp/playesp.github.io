import { randomInt } from 'crypto';
import type { IncomingMessage, Server as HttpServer } from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import type {
  UserProfile,
  LiveMultiplayerGameType,
  LiveOnlinePlayer,
  LiveTablePlayer,
  LiveGameTable,
  LiveChannelChatMessage,
  LiveEmoteEvent,
  LiveMoodStatus,
} from '../src/types/index.ts';

export interface RealtimeEngineDeps {
  getUsers: () => UserProfile[];
  saveDatabase: () => void;
  logCoinTransaction: (
    user: UserProfile,
    params: {
      type: 'credit' | 'debit';
      category: 'game_bet' | 'game_win' | 'admin_adjustment' | 'daily_task';
      categoryLabel: string;
      amount: number;
      balanceBefore: number;
      balanceAfter: number;
      description: string;
    }
  ) => void;
  calculateLevelFromXp: (xp: number) => number;
  getPublicChatHistory: () => LiveChannelChatMessage[];
  pushPublicChatMessage: (msg: LiveChannelChatMessage) => void;
  onVoiceRoomChatFromWs?: (roomId: string, user: UserProfile, text: string) => void;
  verifyUserSessionToken?: (user: UserProfile, token: string) => boolean;
}

interface ClientSession {
  ws: WebSocket;
  userId: string;
  activity: 'lounge' | 'at_table' | 'in_voice_room';
  tableId?: string;
  voiceRoomId?: string;
  inVoice: boolean;
  isMuted: boolean;
  isSpeaking: boolean;
  lastHeartbeat: number;
}

const MAX_PUBLIC_CHAT = 100;
const MAX_TABLE_CHAT = 80;
const DICE_LADDERS: Record<number, number> = { 6: 12, 15: 22, 24: 28 };
const LUDO_SAFE_TILES = new Set([0, 7, 14, 21]);
const CARD_SUITS = ['♠', '♥', '♦', '♣'] as const;
const CARD_RANKS = [
  { label: '2', power: 2 },
  { label: '3', power: 3 },
  { label: '4', power: 4 },
  { label: '5', power: 5 },
  { label: '6', power: 6 },
  { label: '7', power: 7 },
  { label: '8', power: 8 },
  { label: '9', power: 9 },
  { label: '10', power: 10 },
  { label: 'J', power: 11 },
  { label: 'Q', power: 12 },
  { label: 'K', power: 13 },
  { label: 'A', power: 14 },
];

export function attachLiveRealtimeEngine(httpServer: HttpServer, deps: RealtimeEngineDeps) {
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Map<WebSocket, ClientSession>();
  const userSockets = new Map<string, Set<WebSocket>>();
  const tables = new Map<string, LiveGameTable>();
  const tableChats = new Map<string, LiveChannelChatMessage[]>();

  const findUser = (userId: string): UserProfile | undefined => {
    const clean = String(userId || '').trim().toLowerCase();
    if (!clean) return undefined;
    return deps.getUsers().find(
      u => u.userId.toLowerCase() === clean || u.id.toLowerCase() === clean
    );
  };

  const sendToSocket = (ws: WebSocket, event: string, data: any) => {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ event, data }));
    }
  };

  const sendToUser = (userId: string, event: string, data: any) => {
    const set = userSockets.get(userId);
    if (!set) return;
    for (const ws of set) {
      sendToSocket(ws, event, data);
    }
  };

  const broadcastAll = (event: string, data: any) => {
    const payload = JSON.stringify({ event, data });
    for (const ws of clients.keys()) {
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  };

  const broadcastToTable = (tableId: string, event: string, data: any) => {
    const payload = JSON.stringify({ event, data });
    for (const [ws, sess] of clients.entries()) {
      if (sess.tableId === tableId && ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  };

  const broadcastToVoiceRoom = (roomId: string, event: string, data: any) => {
    const payload = JSON.stringify({ event, data });
    for (const [ws, sess] of clients.entries()) {
      if (sess.voiceRoomId === roomId && ws.readyState === WebSocket.OPEN) {
        ws.send(payload);
      }
    }
  };

  const buildOnlinePlayers = (): LiveOnlinePlayer[] => {
    const map = new Map<string, LiveOnlinePlayer>();
    for (const sess of clients.values()) {
      const u = findUser(sess.userId);
      if (!u) continue;
      const existing = map.get(u.userId);
      const next: LiveOnlinePlayer = {
        userId: u.userId,
        fullName: u.fullName,
        username: u.username,
        avatar: u.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${u.userId}`,
        frameType: u.frameType || 'standard',
        vipTier: u.vipTier || 'none',
        gameLevel: u.gameLevel || 1,
        charms: u.charms || 0,
        roomAddress: u.roomAddress || u.personalRoomId,
        activity: sess.tableId ? 'at_table' : sess.voiceRoomId ? 'in_voice_room' : 'lounge',
        tableId: sess.tableId || existing?.tableId,
        voiceRoomId: sess.voiceRoomId || existing?.voiceRoomId,
        inVoice: Boolean(sess.inVoice || existing?.inVoice),
        isMuted: existing ? existing.isMuted && sess.isMuted : sess.isMuted,
        isSpeaking: Boolean(sess.isSpeaking || existing?.isSpeaking),
        liveMood: u.liveMood,
      };
      map.set(u.userId, next);
    }
    return Array.from(map.values());
  };

  const broadcastPresence = () => {
    broadcastAll('presence:list', { players: buildOnlinePlayers() });
  };

  const buildPublicTablesList = (): LiveGameTable[] => {
    return Array.from(tables.values()).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  };

  const broadcastTablesList = () => {
    broadcastAll('table:list', { tables: buildPublicTablesList() });
  };

  const syncTablePlayerVoiceState = (userId: string, inVoice: boolean, isMuted: boolean, isSpeaking: boolean) => {
    for (const table of tables.values()) {
      const tp = table.players.find(p => p.userId === userId);
      if (tp) {
        tp.inVoice = inVoice;
        tp.isMuted = isMuted;
        tp.isSpeaking = isSpeaking && !isMuted && inVoice;
        broadcastToTable(table.id, 'table:update', {
          table,
          chat: tableChats.get(table.id) || [],
        });
      }
    }
  };

  const broadcastVoicePeers = (scope: 'table' | 'voice_room', channelId: string) => {
    if (!channelId) return;
    const peerMap = new Map<string, { userId: string; fullName: string; avatar: string; isMuted: boolean; isSpeaking: boolean }>();
    for (const sess of clients.values()) {
      const match =
        (scope === 'table' && sess.tableId === channelId && sess.inVoice) ||
        (scope === 'voice_room' && sess.voiceRoomId === channelId && sess.inVoice);
      if (!match) continue;
      const u = findUser(sess.userId);
      if (!u) continue;
      peerMap.set(u.userId, {
        userId: u.userId,
        fullName: u.fullName,
        avatar: u.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${u.userId}`,
        isMuted: sess.isMuted,
        isSpeaking: sess.isSpeaking && !sess.isMuted,
      });
    }
    const payload = { scope, channelId, peers: Array.from(peerMap.values()) };
    if (scope === 'table') {
      broadcastToTable(channelId, 'voice:peers', payload);
    } else {
      broadcastToVoiceRoom(channelId, 'voice:peers', payload);
    }
  };

  const makeTablePlayer = (u: UserProfile, seatIndex: number, sess?: ClientSession): LiveTablePlayer => ({
    userId: u.userId,
    fullName: u.fullName,
    username: u.username,
    avatar: u.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${u.userId}`,
    frameType: u.frameType || 'standard',
    vipTier: u.vipTier || 'none',
    gameLevel: u.gameLevel || 1,
    charms: u.charms || 0,
    roomAddress: u.roomAddress || u.personalRoomId,
    seatIndex,
    ready: false,
    inVoice: Boolean(sess?.inVoice),
    isMuted: sess ? sess.isMuted : true,
    isSpeaking: Boolean(sess?.isSpeaking && !sess?.isMuted),
    liveMood: u.liveMood,
  });

  const appendTableSystemMsg = (tableId: string, text: string) => {
    const list = tableChats.get(tableId) || [];
    const now = new Date();
    const msg: LiveChannelChatMessage = {
      id: `tmsg-${Date.now()}-${randomInt(100, 999)}`,
      channel: 'table',
      tableId,
      senderId: 'SYSTEM',
      senderName: 'Table Host',
      senderLevel: 1,
      text,
      isSystem: true,
      time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      createdAt: now.toISOString(),
    };
    list.push(msg);
    if (list.length > MAX_TABLE_CHAT) list.splice(0, list.length - MAX_TABLE_CHAT);
    tableChats.set(tableId, list);
    broadcastToTable(tableId, 'chat:message', msg);
  };

  const initGameState = (gameType: LiveMultiplayerGameType, players: LiveTablePlayer[]): Record<string, any> => {
    if (gameType === 'dice_duel') {
      const positions: Record<string, number> = {};
      players.forEach(p => {
        positions[p.userId] = 0;
      });
      return {
        target: 30,
        positions,
        lastRoll: null,
        round: 1,
      };
    }
    if (gameType === 'ludo_duel') {
      const tokens: Record<string, [number, number]> = {};
      players.forEach(p => {
        tokens[p.userId] = [-1, -1];
      });
      return {
        trackLength: 28,
        tokens,
        lastRoll: null,
        awaitingTokenChoice: false,
      };
    }
    if (gameType === 'card_duel') {
      const deck: Array<{ id: string; suit: string; rank: string; power: number }> = [];
      for (const s of CARD_SUITS) {
        for (const r of CARD_RANKS) {
          deck.push({ id: `${r.label}${s}`, suit: s, rank: r.label, power: r.power });
        }
      }
      for (let i = deck.length - 1; i > 0; i--) {
        const j = randomInt(0, i + 1);
        [deck[i], deck[j]] = [deck[j], deck[i]];
      }
      const hands: Record<string, typeof deck> = {};
      const scores: Record<string, number> = {};
      players.forEach(p => {
        hands[p.userId] = deck.splice(0, 3);
        scores[p.userId] = 0;
      });
      return {
        round: 1,
        maxRounds: 3,
        hands,
        scores,
        tableCards: [] as Array<{ userId: string; fullName: string; card: { id: string; suit: string; rank: string; power: number } }>,
        lastRoundWinner: null as string | null,
      };
    }
    // tic_tac_toe
    const symbols: Record<string, 'X' | 'O'> = {};
    if (players[0]) symbols[players[0].userId] = 'X';
    if (players[1]) symbols[players[1].userId] = 'O';
    return {
      board: Array(9).fill(null) as Array<'X' | 'O' | null>,
      symbols,
      winLine: null as number[] | null,
    };
  };

  const settleTableMatch = (
    table: LiveGameTable,
    winnerUserIds: string[],
    summaryLog: string
  ) => {
    table.status = 'finished';
    table.lastLog = summaryLog;
    table.turnUserId = undefined;

    const primaryWinner = winnerUserIds.length === 1 ? findUser(winnerUserIds[0]) : undefined;
    table.winnerUserId = primaryWinner ? primaryWinner.userId : winnerUserIds.length > 1 ? 'DRAW' : undefined;
    table.winnerName = primaryWinner ? primaryWinner.fullName : winnerUserIds.length > 1 ? 'Draw Split' : undefined;

    const splitCount = Math.max(1, winnerUserIds.length);
    const sharePot = table.potCoins > 0 ? Math.floor(table.potCoins / splitCount) : 0;

    table.players.forEach(tp => {
      const u = findUser(tp.userId);
      if (!u) return;
      u.totalGamesPlayed = (u.totalGamesPlayed || 0) + 1;
      const isWinner = winnerUserIds.includes(u.userId);
      if (isWinner) {
        u.totalGamesWon = (u.totalGamesWon || 0) + 1;
      }
      const xpGain = isWinner ? 25 : 10;
      u.gameXp = (u.gameXp || 0) + xpGain;
      u.gameLevel = Math.max(u.gameLevel || 1, deps.calculateLevelFromXp(u.gameXp));

      if (isWinner && sharePot > 0) {
        const before = u.coins || 0;
        u.coins = before + sharePot;
        u.totalCoinsWon = (u.totalCoinsWon || 0) + sharePot;
        deps.logCoinTransaction(u, {
          type: 'credit',
          category: 'game_win',
          categoryLabel: `${table.gameType.toUpperCase()} Live Win`,
          amount: sharePot,
          balanceBefore: before,
          balanceAfter: u.coins,
          description: `🏆 लाइव मल्टीप्लेयर टेबल "${table.title}" जीतकर +${sharePot} Coins प्राप्त!`,
        });
      }

      sendToUser(u.userId, 'user:coins_sync', {
        coins: u.coins || 0,
        gameXp: u.gameXp || 0,
        gameLevel: u.gameLevel || 1,
      });
    });

    deps.saveDatabase();
    appendTableSystemMsg(table.id, summaryLog);
    broadcastToTable(table.id, 'table:update', {
      table,
      chat: tableChats.get(table.id) || [],
    });
    broadcastTablesList();
  };

  const leaveTableForSocket = (sess: ClientSession, reason?: string) => {
    const tableId = sess.tableId;
    if (!tableId) return;
    sess.tableId = undefined;
    sess.activity = sess.voiceRoomId ? 'in_voice_room' : 'lounge';

    // Check if this user still has another open socket at the same table
    const mySockets = userSockets.get(sess.userId);
    const stillAtTable = mySockets
      ? Array.from(mySockets).some(s => {
          const other = clients.get(s);
          return other && other !== sess && other.tableId === tableId;
        })
      : false;
    if (stillAtTable) return;

    const table = tables.get(tableId);
    if (!table) return;

    const leavingPlayer = table.players.find(p => p.userId === sess.userId);
    table.players = table.players.filter(p => p.userId !== sess.userId);

    if (table.players.length === 0) {
      tables.delete(tableId);
      tableChats.delete(tableId);
      broadcastTablesList();
      broadcastPresence();
      return;
    }

    if (table.hostUserId === sess.userId) {
      table.hostUserId = table.players[0].userId;
      table.hostName = table.players[0].fullName;
    }

    table.players.forEach((p, idx) => {
      p.seatIndex = idx;
    });

    if (table.status === 'playing' && table.players.length === 1) {
      const survivor = table.players[0];
      settleTableMatch(
        table,
        [survivor.userId],
        `🏆 ${leavingPlayer?.fullName || 'Opponent'} के जाने से ${survivor.fullName} टेबल के विजेता घोषित हुए!`
      );
    } else {
      if (table.status === 'playing' && table.turnUserId === sess.userId) {
        table.turnUserId = table.players[0]?.userId;
      }
      if (reason) {
        appendTableSystemMsg(tableId, `${leavingPlayer?.fullName || 'Player'} ने टेबल छोड़ा (${reason})`);
      } else {
        appendTableSystemMsg(tableId, `👋 ${leavingPlayer?.fullName || 'Player'} ने टेबल छोड़ा`);
      }
      broadcastToTable(tableId, 'table:update', {
        table,
        chat: tableChats.get(tableId) || [],
      });
      broadcastTablesList();
    }

    broadcastVoicePeers('table', tableId);
    broadcastPresence();
  };

  httpServer.on('upgrade', (req: IncomingMessage, socket, head) => {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (url.pathname !== '/ws/live') return;

      const userId = String(url.searchParams.get('userId') || '').trim();
      const token = String(url.searchParams.get('token') || '').trim();
      const user = findUser(userId);
      if (!user || (deps.verifyUserSessionToken && !deps.verifyUserSessionToken(user, token))) {
        socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
        socket.destroy();
        return;
      }

      wss.handleUpgrade(req, socket, head, ws => {
        wss.emit('connection', ws, req, user);
      });
    } catch {
      socket.destroy();
    }
  });

  wss.on('connection', (ws: WebSocket, _req: IncomingMessage, user: UserProfile) => {
    const sess: ClientSession = {
      ws,
      userId: user.userId,
      activity: 'lounge',
      inVoice: false,
      isMuted: true,
      isSpeaking: false,
      lastHeartbeat: Date.now(),
    };
    clients.set(ws, sess);
    if (!userSockets.has(user.userId)) userSockets.set(user.userId, new Set());
    userSockets.get(user.userId)!.add(ws);

    user.isOnline = true;
    user.lastActiveTime = new Date().toISOString();

    sendToSocket(ws, 'bootstrap', {
      selfUserId: user.userId,
      players: buildOnlinePlayers(),
      tables: buildPublicTablesList(),
      publicChat: deps.getPublicChatHistory().slice(-MAX_PUBLIC_CHAT),
    });
    broadcastPresence();

    ws.on('message', raw => {
      let msg: { event?: string; data?: any } = {};
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      const event = String(msg.event || '');
      const data = msg.data || {};
      sess.lastHeartbeat = Date.now();
      const currentUser = findUser(sess.userId);
      if (!currentUser) return;

      switch (event) {
        case 'ping': {
          sendToSocket(ws, 'pong', { ts: Date.now() });
          break;
        }

        case 'profile:mood': {
          const emoji = String(data.emoji || '😊').slice(0, 8);
          const label = String(data.label || 'Chilling').slice(0, 24);
          const mood: LiveMoodStatus = {
            emoji,
            label,
            updatedAt: new Date().toISOString(),
          };
          currentUser.liveMood = mood;
          deps.saveDatabase();
          for (const table of tables.values()) {
            const p = table.players.find(tp => tp.userId === currentUser.userId);
            if (p) {
              p.liveMood = mood;
              broadcastToTable(table.id, 'table:update', {
                table,
                chat: tableChats.get(table.id) || [],
              });
            }
          }
          broadcastPresence();
          break;
        }

        case 'emote:send': {
          const emoji = String(data.emoji || '👋').slice(0, 8);
          const label = String(data.label || 'Wave').slice(0, 24);
          const scope: 'table' | 'voice_room' | 'public' =
            data.scope === 'table' || data.scope === 'voice_room' ? data.scope : 'public';
          const ev: LiveEmoteEvent = {
            id: `em-${Date.now()}-${randomInt(100, 999)}`,
            emoji,
            label,
            fromUserId: currentUser.userId,
            fromName: currentUser.fullName,
            toUserId: data.toUserId ? String(data.toUserId) : undefined,
            tableId: scope === 'table' ? sess.tableId : undefined,
            roomId: scope === 'voice_room' ? sess.voiceRoomId : undefined,
            createdAt: new Date().toISOString(),
          };
          if (scope === 'table' && sess.tableId) {
            broadcastToTable(sess.tableId, 'emote:burst', ev);
          } else if (scope === 'voice_room' && sess.voiceRoomId) {
            broadcastToVoiceRoom(sess.voiceRoomId, 'emote:burst', ev);
          } else {
            broadcastAll('emote:burst', ev);
          }
          break;
        }

        case 'chat:send': {
          const text = String(data.text || '').trim().slice(0, 320);
          if (!text) return;
          const channel: 'public' | 'table' | 'voice_room' =
            data.channel === 'table' || data.channel === 'voice_room' ? data.channel : 'public';
          const now = new Date();
          const chatMsg: LiveChannelChatMessage = {
            id: `lmsg-${Date.now()}-${randomInt(100, 999)}`,
            channel,
            tableId: channel === 'table' ? sess.tableId : undefined,
            roomId: channel === 'voice_room' ? String(data.roomId || sess.voiceRoomId || '') : undefined,
            senderId: currentUser.userId,
            senderName: currentUser.fullName,
            senderUsername: currentUser.username,
            senderAvatar: currentUser.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${currentUser.userId}`,
            senderFrame: currentUser.frameType || 'standard',
            senderLevel: currentUser.gameLevel || 1,
            text,
            emote: data.emote ? String(data.emote).slice(0, 8) : undefined,
            time: now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            createdAt: now.toISOString(),
          };

          if (channel === 'table') {
            if (!sess.tableId) return;
            const table = tables.get(sess.tableId);
            if (!table || !table.players.some(p => p.userId === currentUser.userId)) return;
            const list = tableChats.get(sess.tableId) || [];
            list.push(chatMsg);
            if (list.length > MAX_TABLE_CHAT) list.splice(0, list.length - MAX_TABLE_CHAT);
            tableChats.set(sess.tableId, list);
            broadcastToTable(sess.tableId, 'chat:message', chatMsg);
          } else if (channel === 'voice_room' && chatMsg.roomId) {
            deps.onVoiceRoomChatFromWs?.(chatMsg.roomId, currentUser, text);
            broadcastToVoiceRoom(chatMsg.roomId, 'chat:message', chatMsg);
          } else {
            deps.pushPublicChatMessage(chatMsg);
            deps.saveDatabase();
            broadcastAll('chat:message', chatMsg);
          }
          break;
        }

        case 'voice_room:enter': {
          const roomId = String(data.roomId || '').trim();
          if (!roomId) return;
          const prevRoom = sess.voiceRoomId;
          sess.voiceRoomId = roomId;
          if (!sess.tableId) sess.activity = 'in_voice_room';
          if (prevRoom && prevRoom !== roomId) broadcastVoicePeers('voice_room', prevRoom);
          broadcastVoicePeers('voice_room', roomId);
          broadcastPresence();
          break;
        }

        case 'voice_room:leave': {
          const prevRoom = sess.voiceRoomId;
          sess.voiceRoomId = undefined;
          if (!sess.tableId) sess.activity = 'lounge';
          if (prevRoom) broadcastVoicePeers('voice_room', prevRoom);
          broadcastPresence();
          break;
        }

        case 'voice:state': {
          const inVoice = Boolean(data.inVoice);
          const isMuted = Boolean(data.isMuted);
          const isSpeaking = Boolean(data.isSpeaking) && !isMuted && inVoice;
          sess.inVoice = inVoice;
          sess.isMuted = isMuted;
          sess.isSpeaking = isSpeaking;

          syncTablePlayerVoiceState(currentUser.userId, inVoice, isMuted, isSpeaking);
          if (sess.tableId) broadcastVoicePeers('table', sess.tableId);
          if (sess.voiceRoomId) broadcastVoicePeers('voice_room', sess.voiceRoomId);
          broadcastPresence();
          break;
        }

        case 'voice:speaking': {
          const isSpeaking = Boolean(data.isSpeaking) && !sess.isMuted && sess.inVoice;
          if (sess.isSpeaking !== isSpeaking) {
            sess.isSpeaking = isSpeaking;
            syncTablePlayerVoiceState(currentUser.userId, sess.inVoice, sess.isMuted, isSpeaking);
            broadcastAll('voice:speaking_update', {
              userId: currentUser.userId,
              isSpeaking,
              isMuted: sess.isMuted,
              inVoice: sess.inVoice,
            });
          }
          break;
        }

        case 'rtc:signal': {
          const targetUserId = String(data.targetUserId || '').trim();
          const scope: 'table' | 'voice_room' = data.scope === 'voice_room' ? 'voice_room' : 'table';
          const channelId = String(data.channelId || '').trim();
          const signalType = String(data.signalType || '');
          if (!targetUserId || !channelId || !['offer', 'answer', 'ice'].includes(signalType)) return;

          // Validate both users share the room or table
          if (scope === 'table' && sess.tableId !== channelId) return;
          if (scope === 'voice_room' && sess.voiceRoomId !== channelId) return;

          const targetSet = userSockets.get(targetUserId);
          if (!targetSet) return;
          for (const targetWs of targetSet) {
            const targetSess = clients.get(targetWs);
            if (!targetSess) continue;
            const sameChannel =
              (scope === 'table' && targetSess.tableId === channelId) ||
              (scope === 'voice_room' && targetSess.voiceRoomId === channelId);
            if (sameChannel) {
              sendToSocket(targetWs, 'rtc:signal', {
                fromUserId: currentUser.userId,
                fromName: currentUser.fullName,
                scope,
                channelId,
                signalType,
                payload: data.payload,
              });
            }
          }
          break;
        }

        case 'table:create': {
          leaveTableForSocket(sess);
          const allowedGames: LiveMultiplayerGameType[] = ['dice_duel', 'ludo_duel', 'card_duel', 'tic_tac_toe'];
          const gameType: LiveMultiplayerGameType = allowedGames.includes(data.gameType)
            ? data.gameType
            : 'dice_duel';
          const minBet = [0, 10, 25, 50].includes(Number(data.minBet)) ? Number(data.minBet) : 0;
          if (minBet > 0 && (currentUser.coins || 0) < minBet) {
            sendToSocket(ws, 'table:error', {
              message: `इस टेबल के लिए ${minBet} Coins चाहिए (आपके पास ${currentUser.coins || 0} Coins हैं)।`,
            });
            return;
          }

          const maxPlayers =
            gameType === 'tic_tac_toe'
              ? 2
              : Math.max(2, Math.min(4, Number(data.maxPlayers) || 4));
          const gameTitleMap: Record<LiveMultiplayerGameType, string> = {
            dice_duel: 'Royal Dice Race',
            ludo_duel: 'Ludo Crown Sprint',
            card_duel: 'Card Clash Arena',
            tic_tac_toe: 'Neon X-O Duel',
          };
          const cleanTitle = String(data.title || `${currentUser.fullName.split(' ')[0]}'s ${gameTitleMap[gameType]}`)
            .trim()
            .slice(0, 48);

          const tableId = `TBL-${Date.now().toString(36).toUpperCase()}-${randomInt(10, 99)}`;
          const hostPlayer = makeTablePlayer(currentUser, 0, sess);
          hostPlayer.ready = true;

          const newTable: LiveGameTable = {
            id: tableId,
            title: cleanTitle,
            gameType,
            hostUserId: currentUser.userId,
            hostName: currentUser.fullName,
            maxPlayers,
            minBet,
            potCoins: 0,
            status: 'waiting',
            players: [hostPlayer],
            lastLog: `${currentUser.fullName} ने टेबल बनाया — दोस्तों के जुड़ने का इंतज़ार...`,
            gameState: initGameState(gameType, [hostPlayer]),
            createdAt: new Date().toISOString(),
          };
          tables.set(tableId, newTable);
          tableChats.set(tableId, []);
          sess.tableId = tableId;
          sess.activity = 'at_table';

          appendTableSystemMsg(tableId, `🎲 ${currentUser.fullName} ने "${cleanTitle}" टेबल शुरू किया!`);
          sendToSocket(ws, 'table:joined', {
            table: newTable,
            chat: tableChats.get(tableId) || [],
          });
          broadcastVoicePeers('table', tableId);
          broadcastTablesList();
          broadcastPresence();
          break;
        }

        case 'table:join': {
          const tableId = String(data.tableId || '').trim();
          const table = tables.get(tableId);
          if (!table) {
            sendToSocket(ws, 'table:error', { message: 'यह टेबल उपलब्ध नहीं है या बंद हो चुकी है।' });
            return;
          }

          const alreadySeated = table.players.find(p => p.userId === currentUser.userId);
          if (!alreadySeated) {
            if (table.status !== 'waiting') {
              sendToSocket(ws, 'table:error', { message: 'इस टेबल में मैच अभी चल रहा है।' });
              return;
            }
            if (table.players.length >= table.maxPlayers) {
              sendToSocket(ws, 'table:error', { message: 'टेबल की सभी सीटें भरी हुई हैं।' });
              return;
            }
            if (table.minBet > 0 && (currentUser.coins || 0) < table.minBet) {
              sendToSocket(ws, 'table:error', {
                message: `इस टेबल में जुड़ने के लिए ${table.minBet} Coins चाहिए।`,
              });
              return;
            }
            leaveTableForSocket(sess);
            const player = makeTablePlayer(currentUser, table.players.length, sess);
            table.players.push(player);
            table.lastLog = `🪑 ${currentUser.fullName} सीट #${player.seatIndex + 1} पर बैठे!`;
            appendTableSystemMsg(tableId, `🪑 ${currentUser.fullName} टेबल में शामिल हुए!`);
          } else if (sess.tableId && sess.tableId !== tableId) {
            leaveTableForSocket(sess);
          }

          sess.tableId = tableId;
          sess.activity = 'at_table';
          sendToSocket(ws, 'table:joined', {
            table,
            chat: tableChats.get(tableId) || [],
          });
          broadcastToTable(tableId, 'table:update', {
            table,
            chat: tableChats.get(tableId) || [],
          });
          broadcastVoicePeers('table', tableId);
          broadcastTablesList();
          broadcastPresence();
          break;
        }

        case 'table:leave': {
          leaveTableForSocket(sess);
          sendToSocket(ws, 'table:left', { ok: true });
          break;
        }

        case 'table:ready': {
          const tableId = sess.tableId;
          if (!tableId) return;
          const table = tables.get(tableId);
          if (!table || table.status !== 'waiting') return;
          const p = table.players.find(tp => tp.userId === currentUser.userId);
          if (!p) return;
          p.ready = !p.ready;
          broadcastToTable(tableId, 'table:update', {
            table,
            chat: tableChats.get(tableId) || [],
          });
          broadcastTablesList();
          break;
        }

        case 'table:start': {
          const tableId = sess.tableId;
          if (!tableId) return;
          const table = tables.get(tableId);
          if (!table) return;
          if (table.hostUserId !== currentUser.userId) {
            sendToSocket(ws, 'table:error', { message: 'केवल टेबल होस्ट मैच शुरू कर सकते हैं।' });
            return;
          }
          if (table.players.length < 2) {
            sendToSocket(ws, 'table:error', {
              message: 'मैच शुरू करने के लिए कम से कम 2 असली खिलाड़ियों का सीट पर होना ज़रूरी है!',
            });
            return;
          }
          if (table.minBet > 0) {
            for (const tp of table.players) {
              const u = findUser(tp.userId);
              if (!u || (u.coins || 0) < table.minBet) {
                sendToSocket(ws, 'table:error', {
                  message: `${tp.fullName} के पास ${table.minBet} Coins नहीं हैं!`,
                });
                return;
              }
            }
            let pot = 0;
            for (const tp of table.players) {
              const u = findUser(tp.userId)!;
              const before = u.coins || 0;
              u.coins = before - table.minBet;
              u.totalCoinsSpent = (u.totalCoinsSpent || 0) + table.minBet;
              pot += table.minBet;
              deps.logCoinTransaction(u, {
                type: 'debit',
                category: 'game_bet',
                categoryLabel: `${table.gameType.toUpperCase()} Table Entry`,
                amount: table.minBet,
                balanceBefore: before,
                balanceAfter: u.coins,
                description: `🎲 लाइव मल्टीप्लेयर "${table.title}" एंट्री (-${table.minBet} Coins)`,
              });
              sendToUser(u.userId, 'user:coins_sync', {
                coins: u.coins,
                gameXp: u.gameXp || 0,
                gameLevel: u.gameLevel || 1,
              });
            }
            table.potCoins = pot;
            deps.saveDatabase();
          } else {
            table.potCoins = 0;
          }

          table.status = 'playing';
          table.winnerUserId = undefined;
          table.winnerName = undefined;
          table.gameState = initGameState(table.gameType, table.players);
          table.turnUserId = table.players[0].userId;
          table.lastLog = `🚀 मैच शुरू! ${table.players[0].fullName} की पहली बारी है!`;
          appendTableSystemMsg(tableId, table.lastLog);
          broadcastToTable(tableId, 'table:update', {
            table,
            chat: tableChats.get(tableId) || [],
          });
          broadcastTablesList();
          break;
        }

        case 'table:rematch': {
          const tableId = sess.tableId;
          if (!tableId) return;
          const table = tables.get(tableId);
          if (!table || table.status !== 'finished') return;
          if (!table.players.some(p => p.userId === currentUser.userId)) return;
          table.status = 'waiting';
          table.winnerUserId = undefined;
          table.winnerName = undefined;
          table.potCoins = 0;
          table.turnUserId = undefined;
          table.players.forEach(p => {
            p.ready = p.userId === table.hostUserId;
          });
          table.gameState = initGameState(table.gameType, table.players);
          table.lastLog = `🔄 रीमैच लॉबी तैयार! होस्ट दोबारा स्टार्ट कर सकते हैं।`;
          appendTableSystemMsg(tableId, table.lastLog);
          broadcastToTable(tableId, 'table:update', {
            table,
            chat: tableChats.get(tableId) || [],
          });
          broadcastTablesList();
          break;
        }

        case 'table:action': {
          const tableId = sess.tableId;
          if (!tableId) return;
          const table = tables.get(tableId);
          if (!table || table.status !== 'playing') return;
          if (table.turnUserId !== currentUser.userId) {
            sendToSocket(ws, 'table:error', { message: 'अभी आपकी बारी नहीं है!' });
            return;
          }
          const currentIdx = table.players.findIndex(p => p.userId === currentUser.userId);
          if (currentIdx === -1) return;
          const nextPlayer = table.players[(currentIdx + 1) % table.players.length];

          if (table.gameType === 'dice_duel') {
            if (data.action !== 'roll') return;
            const roll = randomInt(1, 7);
            const curPos = Number(table.gameState.positions[currentUser.userId] || 0);
            let nextPos = Math.min(30, curPos + roll);
            let ladderMsg = '';
            if (DICE_LADDERS[nextPos]) {
              const boosted = DICE_LADDERS[nextPos];
              ladderMsg = ` 🪜 लैडर बूस्ट (${nextPos} → ${boosted})!`;
              nextPos = boosted;
            }
            table.gameState.positions[currentUser.userId] = nextPos;
            table.gameState.lastRoll = { userId: currentUser.userId, fullName: currentUser.fullName, roll };
            table.gameState.round = (table.gameState.round || 1) + 1;

            if (nextPos >= 30) {
              settleTableMatch(
                table,
                [currentUser.userId],
                `🏆 ${currentUser.fullName} ने 🎲 ${roll} फेंककर 30/30 फिनिश लाइन पार की और जीत हासिल की!`
              );
              return;
            }

            if (roll === 6) {
              table.turnUserId = currentUser.userId;
              table.lastLog = `🎲 ${currentUser.fullName} ने 6 फेंका (पोजीशन ${nextPos}/30)${ladderMsg} — बोनस टर्न!`;
            } else {
              table.turnUserId = nextPlayer.userId;
              table.lastLog = `🎲 ${currentUser.fullName} → ${roll} (${nextPos}/30)${ladderMsg} · अब ${nextPlayer.fullName} की बारी`;
            }
          } else if (table.gameType === 'ludo_duel') {
            const tokens = table.gameState.tokens as Record<string, [number, number]>;
            const myTokens = tokens[currentUser.userId] || [-1, -1];
            const trackLen = Number(table.gameState.trackLength || 28);

            if (data.action === 'roll') {
              if (table.gameState.awaitingTokenChoice) return;
              const roll = randomInt(1, 7);
              table.gameState.lastRoll = { userId: currentUser.userId, fullName: currentUser.fullName, roll };

              const movableIndices = [0, 1].filter(idx => {
                const pos = myTokens[idx];
                if (pos === -1) return roll === 6;
                return pos < trackLen - 1;
              });

              if (movableIndices.length === 0) {
                table.gameState.awaitingTokenChoice = false;
                table.turnUserId = nextPlayer.userId;
                table.lastLog = `🎲 ${currentUser.fullName} ने ${roll} फेंका — कोई वैध चाल नहीं, अब ${nextPlayer.fullName} की बारी`;
              } else if (movableIndices.length === 1) {
                const chosenIdx = movableIndices[0];
                const result = applyLudoMove(table, currentUser, chosenIdx, roll, trackLen, nextPlayer);
                if (result.won) {
                  settleTableMatch(table, [currentUser.userId], result.log);
                  return;
                }
              } else {
                table.gameState.awaitingTokenChoice = true;
                table.lastLog = `🎲 ${currentUser.fullName} ने ${roll} फेंका — गोट #1 या गोट #2 चुनें!`;
              }
            } else if (data.action === 'move_token') {
              if (!table.gameState.awaitingTokenChoice || !table.gameState.lastRoll) return;
              const roll = Number(table.gameState.lastRoll.roll || 0);
              const chosenIdx = Number(data.tokenIndex);
              if (chosenIdx !== 0 && chosenIdx !== 1) return;
              const pos = myTokens[chosenIdx];
              if (pos === -1 && roll !== 6) return;
              if (pos >= trackLen - 1) return;

              table.gameState.awaitingTokenChoice = false;
              const result = applyLudoMove(table, currentUser, chosenIdx, roll, trackLen, nextPlayer);
              if (result.won) {
                settleTableMatch(table, [currentUser.userId], result.log);
                return;
              }
            }
          } else if (table.gameType === 'card_duel') {
            if (data.action !== 'play_card') return;
            const hand: Array<{ id: string; suit: string; rank: string; power: number }> =
              table.gameState.hands[currentUser.userId] || [];
            const cardId = String(data.cardId || '');
            const cardIdx = hand.findIndex(c => c.id === cardId);
            if (cardIdx === -1) return;
            if (table.gameState.tableCards.some((tc: any) => tc.userId === currentUser.userId)) return;

            const [played] = hand.splice(cardIdx, 1);
            table.gameState.tableCards.push({
              userId: currentUser.userId,
              fullName: currentUser.fullName,
              card: played,
            });

            if (table.gameState.tableCards.length < table.players.length) {
              table.turnUserId = nextPlayer.userId;
              table.lastLog = `🃏 ${currentUser.fullName} ने ${played.rank}${played.suit} चला · अब ${nextPlayer.fullName} की बारी`;
            } else {
              // Resolve round
              const playedCards = table.gameState.tableCards as Array<{
                userId: string;
                fullName: string;
                card: { id: string; suit: string; rank: string; power: number };
              }>;
              const bestPower = Math.max(...playedCards.map(c => c.card.power));
              const roundWinners = playedCards.filter(c => c.card.power === bestPower);
              roundWinners.forEach(w => {
                table.gameState.scores[w.userId] = (table.gameState.scores[w.userId] || 0) + 1;
              });
              const rWinnerText = roundWinners.map(w => w.fullName).join(' & ');
              table.gameState.lastRoundWinner = rWinnerText;

              if (table.gameState.round >= table.gameState.maxRounds) {
                const maxScore = Math.max(
                  ...table.players.map(p => Number(table.gameState.scores[p.userId] || 0))
                );
                const matchWinners = table.players
                  .filter(p => Number(table.gameState.scores[p.userId] || 0) === maxScore)
                  .map(p => p.userId);
                const winnerNames = table.players
                  .filter(p => matchWinners.includes(p.userId))
                  .map(p => p.fullName)
                  .join(' & ');
                settleTableMatch(
                  table,
                  matchWinners,
                  `🏆 कार्ड क्लैश समाप्त! राउंड ${table.gameState.round}: ${rWinnerText} · विजेता: ${winnerNames}!`
                );
                return;
              } else {
                table.gameState.round += 1;
                table.gameState.tableCards = [];
                table.turnUserId = table.players[0].userId;
                table.lastLog = `✨ राउंड विजेता: ${rWinnerText}! अब राउंड ${table.gameState.round}/${table.gameState.maxRounds} शुरू!`;
              }
            }
          } else if (table.gameType === 'tic_tac_toe') {
            if (data.action !== 'place') return;
            const cellIndex = Number(data.cellIndex);
            if (!Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex > 8) return;
            const board = table.gameState.board as Array<'X' | 'O' | null>;
            if (board[cellIndex] !== null) return;
            const symbol = table.gameState.symbols[currentUser.userId] || 'X';
            board[cellIndex] = symbol;

            const lines = [
              [0, 1, 2], [3, 4, 5], [6, 7, 8],
              [0, 3, 6], [1, 4, 7], [2, 5, 8],
              [0, 4, 8], [2, 4, 6],
            ];
            const winningLine = lines.find(
              ([a, b, c]) => board[a] && board[a] === board[b] && board[a] === board[c]
            );
            if (winningLine) {
              table.gameState.winLine = winningLine;
              settleTableMatch(
                table,
                [currentUser.userId],
                `🏆 ${currentUser.fullName} (${symbol}) ने 3-in-a-row बनाकर Neon X-O Duel जीत लिया!`
              );
              return;
            }
            if (board.every(cell => cell !== null)) {
              settleTableMatch(
                table,
                table.players.map(p => p.userId),
                `🤝 शानदार मुकाबला ड्रॉ रहा! दोनों खिलाड़ियों को बराबर पॉट वापस मिला!`
              );
              return;
            }
            table.turnUserId = nextPlayer.userId;
            table.lastLog = `${symbol} ${currentUser.fullName} ने चाल चली · अब ${nextPlayer.fullName} की बारी`;
          }

          broadcastToTable(tableId, 'table:update', {
            table,
            chat: tableChats.get(tableId) || [],
          });
          break;
        }
      }
    });

    ws.on('close', () => {
      const prevVoiceRoom = sess.voiceRoomId;
      leaveTableForSocket(sess, 'Disconnected');
      clients.delete(ws);

      const set = userSockets.get(user.userId);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          userSockets.delete(user.userId);
          const u = findUser(user.userId);
          if (u) {
            u.isOnline = false;
            u.lastActiveTime = new Date().toISOString();
          }
        }
      }

      if (prevVoiceRoom) broadcastVoicePeers('voice_room', prevVoiceRoom);
      broadcastPresence();
    });
  });

  function applyLudoMove(
    table: LiveGameTable,
    currentUser: UserProfile,
    tokenIdx: number,
    roll: number,
    trackLen: number,
    nextPlayer: LiveTablePlayer
  ): { won: boolean; log: string } {
    const tokens = table.gameState.tokens as Record<string, [number, number]>;
    const myTokens = tokens[currentUser.userId];
    const oldPos = myTokens[tokenIdx];
    const nextPos = oldPos === -1 ? 0 : Math.min(trackLen - 1, oldPos + roll);
    myTokens[tokenIdx] = nextPos;

    let captureNote = '';
    if (!LUDO_SAFE_TILES.has(nextPos) && nextPos < trackLen - 1) {
      const mySeat = table.players.findIndex(p => p.userId === currentUser.userId);
      const myGlobalTile = (nextPos + mySeat * 7) % 28;
      for (const rival of table.players) {
        if (rival.userId === currentUser.userId) continue;
        const rivalSeat = table.players.findIndex(p => p.userId === rival.userId);
        const rivalTokens = tokens[rival.userId];
        if (!rivalTokens) continue;
        [0, 1].forEach(rIdx => {
          const rPos = rivalTokens[rIdx];
          if (rPos >= 0 && rPos < trackLen - 1 && !LUDO_SAFE_TILES.has(rPos)) {
            const rivalGlobalTile = (rPos + rivalSeat * 7) % 28;
            if (rivalGlobalTile === myGlobalTile) {
              rivalTokens[rIdx] = -1;
              captureNote = ` 💥 ${rival.fullName} की गोट #${rIdx + 1} कट गई!`;
            }
          }
        });
      }
    }

    if (myTokens[0] >= trackLen - 1 && myTokens[1] >= trackLen - 1) {
      return {
        won: true,
        log: `👑 ${currentUser.fullName} ने दोनों गोटियाँ होम पहुँचाकर Ludo Crown जीत लिया!`,
      };
    }

    if (roll === 6 || captureNote) {
      table.turnUserId = currentUser.userId;
      table.lastLog = `🎲 ${currentUser.fullName} की गोट #${tokenIdx + 1} → ${nextPos}/${trackLen - 1}${captureNote} · बोनस टर्न!`;
    } else {
      table.turnUserId = nextPlayer.userId;
      table.lastLog = `🎲 ${currentUser.fullName} की गोट #${tokenIdx + 1} → ${nextPos}/${trackLen - 1} · अब ${nextPlayer.fullName} की बारी`;
    }
    return { won: false, log: table.lastLog };
  }

  return {
    broadcastVoiceRoomUpdate(roomId: string, payload: any) {
      broadcastToVoiceRoom(roomId, 'voice_room:state', payload);
    },
    broadcastPublicChat(msg: LiveChannelChatMessage) {
      broadcastAll('chat:message', msg);
    },
    getOnlineCount() {
      return userSockets.size;
    },
  };
}
