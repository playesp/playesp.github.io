import { useState, useEffect, useRef, useCallback } from 'react';
import type {
  UserProfile,
  LiveOnlinePlayer,
  LiveGameTable,
  LiveChannelChatMessage,
  LiveEmoteEvent,
  LiveMultiplayerGameType,
} from '../types/index.ts';
import { api, resolveWsBaseUrl } from '../services/api.ts';

interface UseLiveLoungeOptions {
  user: UserProfile;
  onSyncEconomy?: (patch: { coins: number; gameXp: number; gameLevel: number }) => void;
}

interface VoicePeerSummary {
  userId: string;
  fullName: string;
  avatar: string;
  isMuted: boolean;
  isSpeaking: boolean;
}

const RTC_CONFIG: RTCConfiguration = {
  iceCandidatePoolSize: 4,
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun3.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

export function useLiveLounge({ user, onSyncEconomy }: UseLiveLoungeOptions) {
  const [connected, setConnected] = useState(false);
  const [onlinePlayers, setOnlinePlayers] = useState<LiveOnlinePlayer[]>([]);
  const [tables, setTables] = useState<LiveGameTable[]>([]);
  const [activeTable, setActiveTable] = useState<LiveGameTable | null>(null);
  const [tableChat, setTableChat] = useState<LiveChannelChatMessage[]>([]);
  const [publicChat, setPublicChat] = useState<LiveChannelChatMessage[]>([]);
  const [emoteBursts, setEmoteBursts] = useState<LiveEmoteEvent[]>([]);
  const [lastError, setLastError] = useState<string | null>(null);

  // Voice & WebRTC State
  const [inVoice, setInVoice] = useState(false);
  const [isMicMuted, setIsMicMuted] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [micPermission, setMicPermission] = useState<'idle' | 'requesting' | 'granted' | 'denied'>('idle');
  const [micLevel, setMicLevel] = useState(0);
  const [isSpeakingSelf, setIsSpeakingSelf] = useState(false);
  const [voicePeers, setVoicePeers] = useState<VoicePeerSummary[]>([]);
  const [connectedVoicePeerIds, setConnectedVoicePeerIds] = useState<string[]>([]);
  const [mutedPeerIds, setMutedPeerIds] = useState<Record<string, boolean>>({});
  const [voiceScope, setVoiceScope] = useState<{ scope: 'table' | 'voice_room'; channelId: string } | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const heartbeatTimerRef = useRef<number | null>(null);
  const activeTableIdRef = useRef<string | null>(null);
  const voiceScopeRef = useRef<{ scope: 'table' | 'voice_room'; channelId: string } | null>(null);
  const inVoiceRef = useRef(false);
  const isMicMutedRef = useRef(false);
  const isSpeakingRef = useRef(false);
  const speakerMutedRef = useRef(false);
  const mutedPeerIdsRef = useRef<Record<string, boolean>>({});

  // WebRTC Refs
  const localStreamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const micRafRef = useRef<number | null>(null);
  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const remoteAudiosRef = useRef<Map<string, HTMLAudioElement>>(new Map());
  const onSyncEconomyRef = useRef(onSyncEconomy);
  onSyncEconomyRef.current = onSyncEconomy;

  useEffect(() => {
    speakerMutedRef.current = speakerMuted;
    remoteAudiosRef.current.forEach((audioEl, peerId) => {
      audioEl.muted = speakerMuted || Boolean(mutedPeerIdsRef.current[peerId]);
    });
  }, [speakerMuted]);

  useEffect(() => {
    mutedPeerIdsRef.current = mutedPeerIds;
    remoteAudiosRef.current.forEach((audioEl, peerId) => {
      audioEl.muted = speakerMutedRef.current || Boolean(mutedPeerIds[peerId]);
    });
  }, [mutedPeerIds]);

  const sendWs = useCallback((event: string, data: Record<string, any> = {}) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ event, data }));
      return true;
    }
    return false;
  }, []);

  const refreshConnectedPeerIds = useCallback(() => {
    const ids: string[] = [];
    pcsRef.current.forEach((pc, peerId) => {
      if (pc.connectionState === 'connected' || pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        ids.push(peerId);
      }
    });
    setConnectedVoicePeerIds(ids);
  }, []);

  const closePeerConnection = useCallback((peerId: string) => {
    const pc = pcsRef.current.get(peerId);
    if (pc) {
      try {
        pc.onicecandidate = null;
        pc.ontrack = null;
        pc.onconnectionstatechange = null;
        pc.close();
      } catch {}
      pcsRef.current.delete(peerId);
    }
    pendingIceRef.current.delete(peerId);
    const audioEl = remoteAudiosRef.current.get(peerId);
    if (audioEl) {
      try {
        audioEl.pause();
        audioEl.srcObject = null;
        audioEl.remove();
      } catch {}
      remoteAudiosRef.current.delete(peerId);
    }
    refreshConnectedPeerIds();
  }, [refreshConnectedPeerIds]);

  const closeAllPeerConnections = useCallback(() => {
    Array.from(pcsRef.current.keys()).forEach(closePeerConnection);
    setConnectedVoicePeerIds([]);
  }, [closePeerConnection]);

  const getOrCreatePeerConnection = useCallback(
    (peerId: string, scope: 'table' | 'voice_room', channelId: string): RTCPeerConnection => {
      const existing = pcsRef.current.get(peerId);
      if (existing) return existing;

      const pc = new RTCPeerConnection(RTC_CONFIG);
      pcsRef.current.set(peerId, pc);

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach(track => {
          pc.addTrack(track, localStreamRef.current!);
        });
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          sendWs('rtc:signal', {
            targetUserId: peerId,
            scope,
            channelId,
            signalType: 'ice',
            payload: ev.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (ev) => {
        const stream = ev.streams[0];
        if (!stream) return;
        let audioEl = remoteAudiosRef.current.get(peerId);
        if (!audioEl) {
          audioEl = document.createElement('audio');
          audioEl.autoplay = true;
          audioEl.setAttribute('playsinline', 'true');
          audioEl.style.display = 'none';
          document.body.appendChild(audioEl);
          remoteAudiosRef.current.set(peerId, audioEl);
        }
        audioEl.srcObject = stream;
        audioEl.muted = speakerMutedRef.current || Boolean(mutedPeerIdsRef.current[peerId]);
        audioEl.play().catch(() => {});
      };

      pc.onconnectionstatechange = () => {
        refreshConnectedPeerIds();
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          closePeerConnection(peerId);
        }
      };

      pc.oniceconnectionstatechange = () => {
        refreshConnectedPeerIds();
      };

      return pc;
    },
    [closePeerConnection, refreshConnectedPeerIds, sendWs]
  );

  const syncPeersMesh = useCallback(
    async (peers: VoicePeerSummary[], scope: 'table' | 'voice_room', channelId: string) => {
      const otherPeerIds = new Set(
        peers.filter(p => p.userId !== user.userId).map(p => p.userId)
      );

      // Clean up departed peers
      Array.from(pcsRef.current.keys()).forEach(existingId => {
        if (!otherPeerIds.has(existingId)) {
          closePeerConnection(existingId);
        }
      });

      if (!inVoiceRef.current) return;

      for (const peerId of otherPeerIds) {
        const already = pcsRef.current.has(peerId);
        const pc = getOrCreatePeerConnection(peerId, scope, channelId);
        // Polite-initiator rule: lexicographically smaller userId sends the initial offer
        if (!already && user.userId < peerId) {
          try {
            const offer = await pc.createOffer({ offerToReceiveAudio: true });
            await pc.setLocalDescription(offer);
            sendWs('rtc:signal', {
              targetUserId: peerId,
              scope,
              channelId,
              signalType: 'offer',
              payload: offer,
            });
          } catch {}
        }
      }
    },
    [closePeerConnection, getOrCreatePeerConnection, sendWs, user.userId]
  );

  const handleIncomingRtcSignal = useCallback(
    async (data: {
      fromUserId: string;
      scope: 'table' | 'voice_room';
      channelId: string;
      signalType: 'offer' | 'answer' | 'ice';
      payload: any;
    }) => {
      const { fromUserId, scope, channelId, signalType, payload } = data;
      if (!fromUserId || fromUserId === user.userId) return;
      if (speakerMutedRef.current) return;

      const pc = getOrCreatePeerConnection(fromUserId, scope, channelId);
      try {
        if (signalType === 'offer') {
          const polite = user.userId >= fromUserId;
          if (pc.signalingState !== 'stable') {
            if (!polite) return;
            await pc.setLocalDescription({ type: 'rollback' });
          }
          await pc.setRemoteDescription(new RTCSessionDescription(payload));
          const queued = pendingIceRef.current.get(fromUserId) || [];
          pendingIceRef.current.delete(fromUserId);
          for (const cand of queued) {
            await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          }
          const answer = await pc.createAnswer();
          await pc.setLocalDescription(answer);
          sendWs('rtc:signal', {
            targetUserId: fromUserId,
            scope,
            channelId,
            signalType: 'answer',
            payload: answer,
          });
        } else if (signalType === 'answer') {
          if (pc.signalingState === 'have-local-offer') {
            await pc.setRemoteDescription(new RTCSessionDescription(payload));
            const queued = pendingIceRef.current.get(fromUserId) || [];
            pendingIceRef.current.delete(fromUserId);
            for (const cand of queued) {
              await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
            }
          }
        } else if (signalType === 'ice' && payload) {
          if (pc.remoteDescription) {
            await pc.addIceCandidate(new RTCIceCandidate(payload)).catch(() => {});
          } else {
            const q = pendingIceRef.current.get(fromUserId) || [];
            q.push(payload);
            pendingIceRef.current.set(fromUserId, q);
          }
        }
      } catch {}
    },
    [getOrCreatePeerConnection, sendWs, user.userId]
  );

  // Connect WebSocket
  useEffect(() => {
    if (!user?.userId) return;
    let cancelled = false;
    let attempt = 0;

    const connect = () => {
      if (cancelled) return;
      const wsBase = resolveWsBaseUrl();
      const sessionToken = api.getStoredSessionToken();
      const tokenQuery = sessionToken ? `&token=${encodeURIComponent(sessionToken)}` : '';
      const wsUrl = `${wsBase}/ws/live?userId=${encodeURIComponent(user.userId)}${tokenQuery}`;
      const ws = new WebSocket(wsUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        attempt = 0;
        setConnected(true);
        setLastError(null);
        // Resync active table / voice state after reconnect
        if (activeTableIdRef.current) {
          ws.send(JSON.stringify({ event: 'table:join', data: { tableId: activeTableIdRef.current } }));
        }
        if (voiceScopeRef.current?.scope === 'voice_room') {
          ws.send(JSON.stringify({ event: 'voice_room:enter', data: { roomId: voiceScopeRef.current.channelId } }));
        }
        if (inVoiceRef.current) {
          ws.send(
            JSON.stringify({
              event: 'voice:state',
              data: {
                inVoice: true,
                isMuted: isMicMutedRef.current,
                isSpeaking: isSpeakingRef.current,
              },
            })
          );
        }
        if (heartbeatTimerRef.current) window.clearInterval(heartbeatTimerRef.current);
        heartbeatTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ event: 'ping', data: {} }));
          }
        }, 20000);
      };

      ws.onmessage = (evt) => {
        let parsed: { event?: string; data?: any } = {};
        try {
          parsed = JSON.parse(String(evt.data));
        } catch {
          return;
        }
        const { event, data } = parsed;
        switch (event) {
          case 'bootstrap': {
            if (Array.isArray(data?.players)) setOnlinePlayers(data.players);
            if (Array.isArray(data?.tables)) setTables(data.tables);
            if (Array.isArray(data?.publicChat)) setPublicChat(data.publicChat);
            break;
          }
          case 'presence:list': {
            if (Array.isArray(data?.players)) setOnlinePlayers(data.players);
            break;
          }
          case 'table:list': {
            if (Array.isArray(data?.tables)) setTables(data.tables);
            break;
          }
          case 'table:joined':
          case 'table:update': {
            if (data?.table) {
              activeTableIdRef.current = data.table.id;
              setActiveTable(data.table);
              setVoiceScope({ scope: 'table', channelId: data.table.id });
              voiceScopeRef.current = { scope: 'table', channelId: data.table.id };
            }
            if (Array.isArray(data?.chat)) {
              setTableChat(data.chat);
            }
            break;
          }
          case 'table:left': {
            activeTableIdRef.current = null;
            setActiveTable(null);
            setTableChat([]);
            if (voiceScopeRef.current?.scope === 'table') {
              voiceScopeRef.current = null;
              setVoiceScope(null);
              closeAllPeerConnections();
            }
            break;
          }
          case 'table:error': {
            if (data?.message) {
              setLastError(data.message);
              window.setTimeout(() => {
                setLastError(prev => (prev === data.message ? null : prev));
              }, 4500);
            }
            break;
          }
          case 'chat:message': {
            if (!data) break;
            if (data.channel === 'table') {
              if (data.tableId && data.tableId === activeTableIdRef.current) {
                setTableChat(prev => (prev.some(m => m.id === data.id) ? prev : [...prev.slice(-79), data]));
              }
            } else if (data.channel === 'public') {
              setPublicChat(prev => (prev.some(m => m.id === data.id) ? prev : [...prev.slice(-99), data]));
            }
            break;
          }
          case 'emote:burst': {
            if (!data?.id) break;
            setEmoteBursts(prev => [...prev.slice(-14), data]);
            window.setTimeout(() => {
              setEmoteBursts(prev => prev.filter(e => e.id !== data.id));
            }, 3200);
            break;
          }
          case 'voice:peers': {
            if (Array.isArray(data?.peers)) {
              setVoicePeers(data.peers);
              if (data.scope && data.channelId) {
                void syncPeersMesh(data.peers, data.scope, data.channelId);
              }
            }
            break;
          }
          case 'voice:speaking_update': {
            if (!data?.userId) break;
            setOnlinePlayers(prev =>
              prev.map(p =>
                p.userId === data.userId
                  ? { ...p, isSpeaking: data.isSpeaking, isMuted: data.isMuted, inVoice: data.inVoice }
                  : p
              )
            );
            setActiveTable(prev =>
              prev
                ? {
                    ...prev,
                    players: prev.players.map(p =>
                      p.userId === data.userId
                        ? { ...p, isSpeaking: data.isSpeaking, isMuted: data.isMuted, inVoice: data.inVoice }
                        : p
                    ),
                  }
                : null
            );
            break;
          }
          case 'rtc:signal': {
            if (data) void handleIncomingRtcSignal(data);
            break;
          }
          case 'user:coins_sync': {
            if (data && onSyncEconomyRef.current) {
              onSyncEconomyRef.current({
                coins: Number(data.coins ?? 0),
                gameXp: Number(data.gameXp ?? 0),
                gameLevel: Number(data.gameLevel ?? 1),
              });
            }
            break;
          }
        }
      };

      ws.onclose = () => {
        setConnected(false);
        if (heartbeatTimerRef.current) {
          window.clearInterval(heartbeatTimerRef.current);
          heartbeatTimerRef.current = null;
        }
        if (!cancelled) {
          const delay = Math.min(8000, 1000 * Math.pow(2, attempt++));
          reconnectTimerRef.current = window.setTimeout(connect, delay);
        }
      };
    };

    connect();

    return () => {
      cancelled = true;
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current);
      if (heartbeatTimerRef.current) window.clearInterval(heartbeatTimerRef.current);
      try {
        wsRef.current?.close();
      } catch {}
      wsRef.current = null;
      closeAllPeerConnections();
    };
  }, [user.userId, closeAllPeerConnections, handleIncomingRtcSignal, syncPeersMesh]);

  // Real physical microphone capture + WebRTC track attachment + AnalyserNode speaking energy
  const enableVoice = useCallback(
    async (scopeOverride?: { scope: 'table' | 'voice_room'; channelId: string }) => {
      const targetScope = scopeOverride || voiceScopeRef.current;
      if (targetScope) {
        voiceScopeRef.current = targetScope;
        setVoiceScope(targetScope);
      }

      if (localStreamRef.current && micPermission === 'granted') {
        inVoiceRef.current = true;
        setInVoice(true);
        sendWs('voice:state', {
          inVoice: true,
          isMuted: isMicMutedRef.current,
          isSpeaking: false,
        });
        return true;
      }

      setMicPermission('requesting');
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        localStreamRef.current = stream;
        setMicPermission('granted');
        inVoiceRef.current = true;
        isMicMutedRef.current = false;
        setInVoice(true);
        setIsMicMuted(false);

        const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioCtx) {
          const ctx = new AudioCtx();
          if (ctx.state === 'suspended') await ctx.resume();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          analyserRef.current = analyser;

          const bins = new Uint8Array(analyser.frequencyBinCount);
          const loop = () => {
            if (!analyserRef.current || !inVoiceRef.current) return;
            analyserRef.current.getByteFrequencyData(bins);
            let sum = 0;
            for (let i = 0; i < bins.length; i++) sum += bins[i];
            const vol = Math.min(100, Math.round((sum / bins.length / 110) * 100));
            setMicLevel(vol);
            const speakingNow = vol > 14 && !isMicMutedRef.current;
            if (speakingNow !== isSpeakingRef.current) {
              isSpeakingRef.current = speakingNow;
              setIsSpeakingSelf(speakingNow);
              sendWs('voice:speaking', { isSpeaking: speakingNow });
            }
            micRafRef.current = requestAnimationFrame(loop);
          };
          micRafRef.current = requestAnimationFrame(loop);
        }

        // Attach audio tracks to any open peer connections
        pcsRef.current.forEach(pc => {
          const senders = pc.getSenders();
          stream.getTracks().forEach(track => {
            if (!senders.some(s => s.track === track)) {
              pc.addTrack(track, stream);
            }
          });
        });

        sendWs('voice:state', {
          inVoice: true,
          isMuted: false,
          isSpeaking: false,
        });
        return true;
      } catch {
        setMicPermission('denied');
        setLastError('माइक्रोफ़ोन अनुमति नहीं मिली — आप फिर भी बाकी खिलाड़ियों की आवाज़ सुन सकते हैं और चैट कर सकते हैं।');
        return false;
      }
    },
    [micPermission, sendWs]
  );

  const disableVoice = useCallback(() => {
    inVoiceRef.current = false;
    isSpeakingRef.current = false;
    setInVoice(false);
    setIsSpeakingSelf(false);
    setMicLevel(0);
    if (micRafRef.current) {
      cancelAnimationFrame(micRafRef.current);
      micRafRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach(t => t.stop());
      localStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => {});
      audioCtxRef.current = null;
    }
    analyserRef.current = null;
    setMicPermission('idle');
    closeAllPeerConnections();
    sendWs('voice:state', { inVoice: false, isMuted: true, isSpeaking: false });
  }, [closeAllPeerConnections, sendWs]);

  const toggleMicMute = useCallback(() => {
    const next = !isMicMutedRef.current;
    isMicMutedRef.current = next;
    setIsMicMuted(next);
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach(t => {
        t.enabled = !next;
      });
    }
    if (next && isSpeakingRef.current) {
      isSpeakingRef.current = false;
      setIsSpeakingSelf(false);
    }
    sendWs('voice:state', {
      inVoice: inVoiceRef.current,
      isMuted: next,
      isSpeaking: false,
    });
  }, [sendWs]);

  useEffect(() => {
    return () => {
      if (micRafRef.current) cancelAnimationFrame(micRafRef.current);
      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach(t => t.stop());
      }
      if (audioCtxRef.current) {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  const createTable = useCallback(
    (gameType: LiveMultiplayerGameType, minBet: number, title?: string, maxPlayers?: number) => {
      sendWs('table:create', { gameType, minBet, title, maxPlayers });
    },
    [sendWs]
  );

  const joinTable = useCallback(
    (tableId: string) => {
      sendWs('table:join', { tableId });
    },
    [sendWs]
  );

  const leaveTable = useCallback(() => {
    sendWs('table:leave', {});
  }, [sendWs]);

  const toggleReady = useCallback(() => {
    sendWs('table:ready', {});
  }, [sendWs]);

  const startTableMatch = useCallback(() => {
    sendWs('table:start', {});
  }, [sendWs]);

  const rematchTable = useCallback(() => {
    sendWs('table:rematch', {});
  }, [sendWs]);

  const sendGameAction = useCallback(
    (action: string, payload: Record<string, any> = {}) => {
      sendWs('table:action', { action, ...payload });
    },
    [sendWs]
  );

  const sendChatMessage = useCallback(
    (channel: 'public' | 'table' | 'voice_room', text: string, extra?: { roomId?: string; emote?: string }) => {
      const clean = text.trim();
      if (!clean) return;
      sendWs('chat:send', { channel, text: clean, ...extra });
    },
    [sendWs]
  );

  const sendEmote = useCallback(
    (emoji: string, label: string, scope: 'table' | 'voice_room' | 'public', toUserId?: string) => {
      sendWs('emote:send', { emoji, label, scope, toUserId });
    },
    [sendWs]
  );

  const updateLiveMood = useCallback(
    (emoji: string, label: string) => {
      sendWs('profile:mood', { emoji, label });
    },
    [sendWs]
  );

  const enterVoiceRoomChannel = useCallback(
    (roomId: string) => {
      if (!roomId) return;
      voiceScopeRef.current = { scope: 'voice_room', channelId: roomId };
      setVoiceScope({ scope: 'voice_room', channelId: roomId });
      sendWs('voice_room:enter', { roomId });
    },
    [sendWs]
  );

  const leaveVoiceRoomChannel = useCallback(() => {
    if (voiceScopeRef.current?.scope === 'voice_room') {
      voiceScopeRef.current = null;
      setVoiceScope(null);
      closeAllPeerConnections();
    }
    sendWs('voice_room:leave', {});
  }, [closeAllPeerConnections, sendWs]);

  const togglePeerMute = useCallback((peerUserId: string) => {
    setMutedPeerIds(prev => ({ ...prev, [peerUserId]: !prev[peerUserId] }));
  }, []);

  return {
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
    voiceScope,
    enableVoice,
    disableVoice,
    toggleMicMute,
    toggleSpeakerMute: () => setSpeakerMuted(prev => !prev),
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
    enterVoiceRoomChannel,
    leaveVoiceRoomChannel,
  };
}
