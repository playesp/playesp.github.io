import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Users,
  UserPlus,
  MessageSquare,
  Search,
  X,
  Check,
  UserCheck,
  UserMinus,
  ChevronLeft,
  Send,
  Plus,
  RefreshCw,
  DoorOpen,
  MessageCircle,
  Clock,
  Sparkles,
} from 'lucide-react';
import type {
  UserProfile,
  FriendSummary,
  FriendsHubPayload,
  ClubChatMessage,
} from '../types/index.ts';
import { api } from '../services/api.ts';
import { sound8D } from '../services/sound8d.ts';
import { showToast } from '../services/toast.ts';

export type FriendsHubTab = 'online' | 'all' | 'add' | 'group';

interface EspFriendsHubModalProps {
  currentUser: UserProfile;
  isOpen: boolean;
  initialTab?: FriendsHubTab;
  onClose: () => void;
  onUpdateUser?: (u: UserProfile) => void;
  onOpenDirectChat?: (friend: FriendSummary) => void;
  onJoinFriendRoom?: (roomAddress: string) => void;
  onViewPlayerProfile?: (userId: string) => void;
}

export const EspFriendsHubModal: React.FC<EspFriendsHubModalProps> = ({
  currentUser,
  isOpen,
  initialTab = 'online',
  onClose,
  onUpdateUser,
  onOpenDirectChat,
  onJoinFriendRoom,
  onViewPlayerProfile,
}) => {
  const [activeTab, setActiveTab] = useState<FriendsHubTab>(initialTab);
  const [hub, setHub] = useState<FriendsHubPayload | null>(null);
  const [loading, setLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [busyActionId, setBusyActionId] = useState<string | null>(null);

  // Group Chat state
  const [activeGroupId, setActiveGroupId] = useState<string | null>(null);
  const [groupMessages, setGroupMessages] = useState<ClubChatMessage[]>([]);
  const [groupInput, setGroupInput] = useState('');
  const [sendingGroupMsg, setSendingGroupMsg] = useState(false);
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [newGroupDesc, setNewGroupDesc] = useState('');
  const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>([]);
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteMemberIds, setInviteMemberIds] = useState<string[]>([]);
  const msgEndRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
    }
  }, [isOpen, initialTab]);

  const loadHub = useCallback(
    async (q = '') => {
      if (!currentUser?.userId) return;
      setLoading(true);
      try {
        const res = await api.getFriendsHub(currentUser.userId, q);
        if (res?.success) {
          setHub(res);
        }
      } catch {
        // silent
      } finally {
        setLoading(false);
      }
    },
    [currentUser?.userId]
  );

  useEffect(() => {
    if (!isOpen) return;
    loadHub(activeTab === 'add' ? searchQuery : '');
    const interval = setInterval(() => {
      loadHub(activeTab === 'add' ? searchQuery : '');
    }, 8000);
    return () => clearInterval(interval);
  }, [isOpen, activeTab, searchQuery, loadHub]);

  const activeGroup = hub?.groupChats?.find((g) => g.id === activeGroupId) || null;

  const loadGroupMessages = useCallback(async (roomId: string) => {
    try {
      const msgs = await api.getChatMessages(roomId);
      setGroupMessages(Array.isArray(msgs) ? msgs : []);
    } catch {
      // silent
    }
  }, []);

  useEffect(() => {
    if (!isOpen || activeTab !== 'group' || !activeGroupId) return;
    loadGroupMessages(activeGroupId);
    const poll = setInterval(() => loadGroupMessages(activeGroupId), 2500);
    return () => clearInterval(poll);
  }, [isOpen, activeTab, activeGroupId, loadGroupMessages]);

  useEffect(() => {
    if (msgEndRef.current) {
      msgEndRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [groupMessages.length, activeGroupId]);

  if (!isOpen) return null;

  const onlineFriends = hub?.onlineFriends || [];
  const allFriends = hub?.allFriends || [];
  const incomingRequests = hub?.incomingRequests || [];
  const outgoingRequests = hub?.outgoingRequests || [];
  const suggestedUsers = hub?.suggestedUsers || [];
  const groupChats = hub?.groupChats || [];

  const qLower = searchQuery.trim().toLowerCase().replace(/^@+/, '');
  const filterByQuery = (list: FriendSummary[]) =>
    !qLower
      ? list
      : list.filter(
          (f) =>
            f.fullName.toLowerCase().includes(qLower) ||
            f.userId.toLowerCase().includes(qLower) ||
            (f.username || '').toLowerCase().includes(qLower) ||
            (f.gamingId || '').toLowerCase().includes(qLower)
        );

  const visibleOnline = filterByQuery(onlineFriends);
  const visibleAll = filterByQuery(allFriends);

  const handleSendFriendRequest = async (target: FriendSummary) => {
    setBusyActionId(target.userId);
    try {
      sound8D.play8DChime(540, 'click');
      const res = await api.sendFriendRequest(currentUser.userId, target.userId);
      if (res?.user && onUpdateUser) onUpdateUser(res.user);
      showToast(res?.message || 'Friend request sent!', 'success');
      await loadHub(searchQuery);
    } catch (err: any) {
      showToast(err?.message || 'Request failed', 'error');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleRespondRequest = async (requestId: string, action: 'accept' | 'reject') => {
    setBusyActionId(requestId);
    try {
      sound8D.play8DChime(action === 'accept' ? 660 : 400, action === 'accept' ? 'win' : 'click');
      const res = await api.respondFriendRequest(currentUser.userId, requestId, action);
      if (res?.user && onUpdateUser) onUpdateUser(res.user);
      showToast(res?.message || (action === 'accept' ? 'Friend added!' : 'Declined'), 'success');
      await loadHub(searchQuery);
    } catch (err: any) {
      showToast(err?.message || 'Action failed', 'error');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleUnfriend = async (friend: FriendSummary) => {
    setBusyActionId(friend.userId);
    try {
      const res = await api.toggleFriend(currentUser.userId, friend.userId);
      if (res?.user && onUpdateUser) onUpdateUser(res.user);
      showToast(res?.message || `${friend.fullName} removed`, 'success');
      await loadHub(searchQuery);
    } catch {
      showToast('Failed to update friend list', 'error');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleCreateGroup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newGroupName.trim()) {
      showToast('कृपया ग्रुप का नाम दर्ज करें', 'error');
      return;
    }
    setBusyActionId('create_group');
    try {
      sound8D.play8DChime(620, 'win');
      const res = await api.createFriendGroup({
        userId: currentUser.userId,
        name: newGroupName.trim(),
        description: newGroupDesc.trim(),
        memberIds: selectedMemberIds,
      });
      if (res?.success && res?.room) {
        showToast(res.message || 'Group created!', 'success');
        setShowCreateGroup(false);
        setNewGroupName('');
        setNewGroupDesc('');
        setSelectedMemberIds([]);
        await loadHub();
        setActiveGroupId(res.room.id);
      }
    } catch (err: any) {
      showToast(err?.message || 'Failed to create group', 'error');
    } finally {
      setBusyActionId(null);
    }
  };

  const handleSendGroupMessage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupInput.trim() || !activeGroupId || sendingGroupMsg) return;
    const text = groupInput.trim();
    setGroupInput('');
    setSendingGroupMsg(true);
    try {
      sound8D.play8DChime(520, 'click');
      await api.sendChatMessage({
        roomId: activeGroupId,
        senderId: currentUser.userId,
        senderName: currentUser.fullName,
        senderRollNumber: currentUser.userId,
        senderAvatar: currentUser.avatar || '',
        text,
      });
      await loadGroupMessages(activeGroupId);
      await loadHub();
    } catch {
      showToast('Message send failed', 'error');
    } finally {
      setSendingGroupMsg(false);
    }
  };

  const handleInviteFriendsToGroup = async () => {
    if (!activeGroupId || inviteMemberIds.length === 0) return;
    setBusyActionId('invite_group');
    try {
      const res = await api.inviteToFriendGroup(activeGroupId, inviteMemberIds);
      if (res?.success) {
        showToast(res.message || 'Friends added to group!', 'success');
        setShowInviteModal(false);
        setInviteMemberIds([]);
        await loadHub();
      }
    } catch {
      showToast('Failed to add members', 'error');
    } finally {
      setBusyActionId(null);
    }
  };

  const renderFriendRow = (f: FriendSummary, mode: 'online' | 'all') => (
    <div
      key={f.userId}
      className="flex items-center justify-between gap-2.5 p-3 bg-white hover:bg-slate-50/90 transition"
    >
      <button
        type="button"
        onClick={() => onViewPlayerProfile?.(f.userId)}
        className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer"
      >
        <div className="relative shrink-0">
          <img
            src={f.avatar}
            alt={f.fullName}
            referrerPolicy="no-referrer"
            className="w-11 h-11 rounded-full object-cover border border-slate-200"
          />
          <span
            className={`absolute bottom-0 right-0 w-3 h-3 rounded-full border-2 border-white ${
              f.isOnline ? 'bg-emerald-500' : 'bg-slate-300'
            }`}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="font-bold text-sm text-slate-900 truncate">{f.fullName}</span>
            <span className="text-[10px] font-bold text-[#2874f0] bg-blue-50 px-1.5 py-0.5 rounded tabular-nums shrink-0">
              Lv.{f.gameLevel}
            </span>
          </div>
          <div className="text-[11px] text-slate-500 truncate flex items-center gap-1.5">
            <span className={f.isOnline ? 'text-emerald-600 font-semibold' : 'text-slate-400'}>
              {f.isOnline ? 'Online' : 'Offline'}
            </span>
            <span>·</span>
            <span className="truncate">{f.username ? `@${f.username}` : f.userId}</span>
            {f.roomAddress && (
              <>
                <span>·</span>
                <span className="font-mono text-slate-600">#{f.roomAddress}</span>
              </>
            )}
          </div>
        </div>
      </button>

      <div className="flex items-center gap-1.5 shrink-0">
        {mode === 'online' && f.roomAddress && onJoinFriendRoom && (
          <button
            type="button"
            onClick={() => {
              onClose();
              onJoinFriendRoom(f.roomAddress!);
            }}
            className="px-2.5 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
            title="Join Friend's Room"
          >
            <DoorOpen className="w-3.5 h-3.5" />
            <span>Room</span>
          </button>
        )}

        {onOpenDirectChat && (
          <button
            type="button"
            onClick={() => onOpenDirectChat(f)}
            className="px-2.5 py-1.5 rounded-lg bg-[#2874f0] hover:bg-blue-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>Chat</span>
          </button>
        )}

        {mode === 'all' && (
          <button
            type="button"
            disabled={busyActionId === f.userId}
            onClick={() => handleUnfriend(f)}
            className="p-1.5 rounded-lg bg-slate-100 hover:bg-rose-50 text-slate-500 hover:text-rose-600 transition cursor-pointer"
            title="Remove Friend"
          >
            <UserMinus className="w-3.5 h-3.5" />
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-slate-900/55 backdrop-blur-xs animate-fadeIn">
      <div className="relative w-full max-w-2xl bg-white rounded-2xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col h-[88dvh] max-h-[760px] text-slate-900">
        {/* Top Bar */}
        <div className="px-4 py-3 border-b border-slate-100 bg-white flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            {activeTab === 'group' && activeGroup && (
              <button
                type="button"
                onClick={() => setActiveGroupId(null)}
                className="p-1.5 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
            )}
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-500 to-blue-600 text-white flex items-center justify-center shadow-xs shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-black text-slate-900 truncate">
                {activeTab === 'group' && activeGroup ? activeGroup.name : 'Friends & Group Chat'}
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                {activeTab === 'group' && activeGroup
                  ? `${activeGroup.membersCount} Members · Live Group Chat`
                  : `${onlineFriends.length} Online · ${allFriends.length} All Friends · ${groupChats.length} Groups`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => loadHub(activeTab === 'add' ? searchQuery : '')}
              className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
              title="Refresh"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 4 Dedicated Friend Navigation Tabs */}
        {!activeGroup && (
          <div className="grid grid-cols-4 bg-slate-50 border-b border-slate-200 p-1 gap-1 shrink-0">
            <button
              type="button"
              onClick={() => setActiveTab('online')}
              className={`py-2 px-1 rounded-lg text-[11px] sm:text-xs font-bold transition flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer ${
                activeTab === 'online'
                  ? 'bg-white text-emerald-700 shadow-xs border border-emerald-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
              <span>Online ({onlineFriends.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('all')}
              className={`py-2 px-1 rounded-lg text-[11px] sm:text-xs font-bold transition flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer ${
                activeTab === 'all'
                  ? 'bg-white text-[#2874f0] shadow-xs border border-blue-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Users className="w-3.5 h-3.5 shrink-0" />
              <span>All ({allFriends.length})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('add')}
              className={`relative py-2 px-1 rounded-lg text-[11px] sm:text-xs font-bold transition flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer ${
                activeTab === 'add'
                  ? 'bg-white text-amber-700 shadow-xs border border-amber-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <UserPlus className="w-3.5 h-3.5 shrink-0" />
              <span>Add Friend</span>
              {incomingRequests.length > 0 && (
                <span className="px-1.5 py-0.2 rounded-full bg-rose-500 text-white text-[9px] font-black tabular-nums">
                  {incomingRequests.length}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('group')}
              className={`py-2 px-1 rounded-lg text-[11px] sm:text-xs font-bold transition flex items-center justify-center gap-1 whitespace-nowrap cursor-pointer ${
                activeTab === 'group'
                  ? 'bg-white text-indigo-700 shadow-xs border border-indigo-200'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <MessageSquare className="w-3.5 h-3.5 shrink-0" />
              <span>Group Chat</span>
            </button>
          </div>
        )}

        {/* Search Bar for Online / All / Add tabs */}
        {activeTab !== 'group' && (
          <div className="px-3 py-2.5 bg-white border-b border-slate-100 shrink-0">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={
                  activeTab === 'add'
                    ? 'नाम, @username या Player ID से नया दोस्त खोजें...'
                    : 'दोस्तों में खोजें (Name / @username / ID)...'
                }
                className="w-full bg-slate-50 border border-slate-200 focus:border-[#2874f0] rounded-xl pl-9 pr-3 py-2 text-xs text-slate-900 placeholder-slate-400 focus:outline-none"
              />
            </div>
          </div>
        )}

        {/* TAB 1: ONLINE FRIENDS */}
        {activeTab === 'online' && (
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 bg-white">
            {visibleOnline.length === 0 ? (
              <div className="py-16 px-6 text-center space-y-3">
                <div className="text-4xl">🟢</div>
                <div className="text-sm font-bold text-slate-800">अभी कोई दोस्त ऑनलाइन नहीं है</div>
                <p className="text-xs text-slate-500 max-w-xs mx-auto">
                  नए सक्रिय खिलाड़ियों को जोड़ने के लिए Add Friend टैब में जाएं या All Friends लिस्ट देखें।
                </p>
                <div className="flex items-center justify-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setActiveTab('all')}
                    className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    All Friends देखें
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('add')}
                    className="px-3.5 py-2 rounded-xl bg-[#2874f0] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                  >
                    + Add Friend
                  </button>
                </div>
              </div>
            ) : (
              visibleOnline.map((f) => renderFriendRow(f, 'online'))
            )}
          </div>
        )}

        {/* TAB 2: ALL FRIENDS */}
        {activeTab === 'all' && (
          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 bg-white">
            {visibleAll.length === 0 ? (
              <div className="py-16 px-6 text-center space-y-3">
                <div className="text-4xl">👥</div>
                <div className="text-sm font-bold text-slate-800">आपकी फ्रेंड लिस्ट अभी खाली है</div>
                <p className="text-xs text-slate-500 max-w-xs mx-auto">
                  Add Friend टैब से अपने दोस्तों को @username या ID से रिक्वेस्ट भेजकर जोड़ें।
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('add')}
                  className="px-4 py-2 rounded-xl bg-[#2874f0] hover:bg-blue-700 text-white text-xs font-bold cursor-pointer"
                >
                  + Add Friend
                </button>
              </div>
            ) : (
              visibleAll.map((f) => renderFriendRow(f, 'all'))
            )}
          </div>
        )}

        {/* TAB 3: ADD FRIEND (Requests + Live Player Directory) */}
        {activeTab === 'add' && (
          <div className="flex-1 overflow-y-auto bg-slate-50/50 p-3 space-y-4">
            {/* Incoming Friend Requests */}
            {incomingRequests.length > 0 && (
              <div className="bg-white rounded-xl border border-amber-200 overflow-hidden shadow-2xs">
                <div className="px-3.5 py-2 bg-amber-50 border-b border-amber-100 text-xs font-black text-amber-900 flex items-center justify-between">
                  <span>Friend Requests ({incomingRequests.length})</span>
                  <span className="text-[10px] font-semibold text-amber-700">Accept to add</span>
                </div>
                <div className="divide-y divide-slate-100">
                  {incomingRequests.map((req) => (
                    <div key={req.id} className="p-3 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={req.fromUser.avatar}
                          alt={req.fromUser.fullName}
                          referrerPolicy="no-referrer"
                          className="w-10 h-10 rounded-full object-cover border border-slate-200 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">
                            {req.fromUser.fullName}
                          </div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {req.fromUser.username ? `@${req.fromUser.username}` : req.fromUser.userId} · Lv.{req.fromUser.gameLevel}
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={busyActionId === req.id}
                          onClick={() => handleRespondRequest(req.id, 'accept')}
                          className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>Accept</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyActionId === req.id}
                          onClick={() => handleRespondRequest(req.id, 'reject')}
                          className="px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px] font-bold cursor-pointer"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Outgoing Pending */}
            {outgoingRequests.length > 0 && (
              <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
                <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-100 text-[11px] font-bold text-slate-600 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5" />
                  <span>Sent Requests ({outgoingRequests.length})</span>
                </div>
                <div className="divide-y divide-slate-100">
                  {outgoingRequests.map((req) => (
                    <div key={req.id} className="p-2.5 px-3 flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <img
                          src={req.toUser.avatar}
                          alt={req.toUser.fullName}
                          referrerPolicy="no-referrer"
                          className="w-9 h-9 rounded-full object-cover border border-slate-200 shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-slate-900 truncate">{req.toUser.fullName}</div>
                          <div className="text-[10px] text-slate-500 truncate">
                            {req.toUser.username ? `@${req.toUser.username}` : req.toUser.userId}
                          </div>
                        </div>
                      </div>
                      <span className="px-2.5 py-1 rounded-lg bg-slate-100 text-slate-500 text-[10px] font-bold shrink-0">
                        Pending
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Suggested / Search Players */}
            <div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
              <div className="px-3.5 py-2 bg-slate-50 border-b border-slate-100 text-xs font-black text-slate-800 flex items-center justify-between">
                <span>Discover Players ({suggestedUsers.length})</span>
                <span className="text-[10px] font-medium text-slate-500">Registered Players</span>
              </div>
              {suggestedUsers.length === 0 ? (
                <div className="py-10 text-center text-xs text-slate-500">
                  कोई नया खिलाड़ी नहीं मिला। दूसरा नाम या ID खोजें।
                </div>
              ) : (
                <div className="divide-y divide-slate-100">
                  {suggestedUsers.map((u) => (
                    <div key={u.userId} className="p-3 flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onViewPlayerProfile?.(u.userId)}
                        className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
                      >
                        <div className="relative shrink-0">
                          <img
                            src={u.avatar}
                            alt={u.fullName}
                            referrerPolicy="no-referrer"
                            className="w-10 h-10 rounded-full object-cover border border-slate-200"
                          />
                          {u.isOnline && (
                            <span className="absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <span className="text-xs font-bold text-slate-900 truncate">{u.fullName}</span>
                            <span className="text-[10px] font-bold text-[#2874f0] bg-blue-50 px-1.5 rounded tabular-nums">
                              Lv.{u.gameLevel}
                            </span>
                          </div>
                          <div className="text-[10.5px] text-slate-500 truncate">
                            {u.username ? `@${u.username}` : u.userId} · {u.bio}
                          </div>
                        </div>
                      </button>

                      {u.requestStatus === 'outgoing_pending' ? (
                        <span className="px-2.5 py-1.5 rounded-lg bg-slate-100 text-slate-500 text-[11px] font-bold shrink-0">
                          Requested
                        </span>
                      ) : u.requestStatus === 'incoming_pending' && u.requestId ? (
                        <button
                          type="button"
                          disabled={busyActionId === u.requestId}
                          onClick={() => handleRespondRequest(u.requestId!, 'accept')}
                          className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <UserCheck className="w-3.5 h-3.5" />
                          <span>Accept</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busyActionId === u.userId}
                          onClick={() => handleSendFriendRequest(u)}
                          className="px-3 py-1.5 rounded-lg bg-[#2874f0] hover:bg-blue-700 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                        >
                          <UserPlus className="w-3.5 h-3.5" />
                          <span>Add</span>
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 4: GROUP CHAT (List + Create Group + Real Live Group Chat) */}
        {activeTab === 'group' && !activeGroup && (
          <div className="flex-1 overflow-y-auto bg-slate-50/50 p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-black text-slate-800">
                Your Friend Groups &amp; Rooms ({groupChats.length})
              </div>
              <button
                type="button"
                onClick={() => setShowCreateGroup((v) => !v)}
                className="px-3 py-1.5 rounded-xl bg-[#2874f0] hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create Group</span>
              </button>
            </div>

            {showCreateGroup && (
              <form
                onSubmit={handleCreateGroup}
                className="bg-white rounded-xl border border-blue-200 p-3.5 space-y-3 shadow-xs animate-fadeIn"
              >
                <div className="text-xs font-black text-slate-900">Create New Friend Group</div>
                <input
                  type="text"
                  value={newGroupName}
                  onChange={(e) => setNewGroupName(e.target.value)}
                  placeholder="Group Name (e.g., Squad Legends, Spy Party)"
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-[#2874f0]"
                />
                <input
                  type="text"
                  value={newGroupDesc}
                  onChange={(e) => setNewGroupDesc(e.target.value)}
                  placeholder="Group Description (Optional)"
                  className="w-full border border-slate-200 rounded-lg px-3 py-2 text-xs focus:outline-none focus:border-[#2874f0]"
                />
                {allFriends.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="text-[11px] font-bold text-slate-600">
                      Select Friends ({selectedMemberIds.length} selected)
                    </div>
                    <div className="max-h-32 overflow-y-auto grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                      {allFriends.map((f) => {
                        const checked = selectedMemberIds.includes(f.userId);
                        return (
                          <button
                            key={f.userId}
                            type="button"
                            onClick={() =>
                              setSelectedMemberIds((prev) =>
                                checked ? prev.filter((id) => id !== f.userId) : [...prev, f.userId]
                              )
                            }
                            className={`flex items-center gap-2 p-2 rounded-lg border text-left text-xs cursor-pointer ${
                              checked
                                ? 'bg-blue-50 border-[#2874f0] text-[#2874f0] font-bold'
                                : 'bg-slate-50 border-slate-200 text-slate-700'
                            }`}
                          >
                            <img
                              src={f.avatar}
                              alt={f.fullName}
                              referrerPolicy="no-referrer"
                              className="w-6 h-6 rounded-full object-cover shrink-0"
                            />
                            <span className="truncate flex-1">{f.fullName}</span>
                            {checked && <Check className="w-3.5 h-3.5 shrink-0" />}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCreateGroup(false)}
                    className="px-3 py-1.5 rounded-lg bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busyActionId === 'create_group'}
                    className="px-4 py-1.5 rounded-lg bg-[#2874f0] text-white text-xs font-bold cursor-pointer"
                  >
                    Create Group
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-2">
              {groupChats.map((grp) => (
                <button
                  key={grp.id}
                  type="button"
                  onClick={() => setActiveGroupId(grp.id)}
                  className="w-full p-3 bg-white hover:bg-blue-50/50 rounded-xl border border-slate-200 hover:border-blue-200 flex items-center justify-between gap-3 text-left transition cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-indigo-500 to-blue-600 text-white flex items-center justify-center font-black text-base shrink-0">
                      {grp.isFriendGroup ? '👥' : '💬'}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-sm text-slate-900 truncate">{grp.name}</span>
                        {grp.isFriendGroup && (
                          <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[9px] font-bold shrink-0">
                            Friend Group
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 truncate mt-0.5">{grp.lastMessage}</p>
                    </div>
                  </div>

                  <div className="text-right shrink-0 space-y-1">
                    <div className="text-[10px] font-bold text-slate-400 tabular-nums">
                      {grp.lastMessageTime || 'Live'}
                    </div>
                    <div className="flex items-center justify-end -space-x-1.5">
                      {(grp.memberPreviews || []).slice(0, 3).map((m) => (
                        <img
                          key={m.userId}
                          src={m.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${m.userId}`}
                          alt={m.fullName}
                          referrerPolicy="no-referrer"
                          className="w-5 h-5 rounded-full border border-white object-cover"
                        />
                      ))}
                      <span className="pl-2 text-[10px] font-bold text-[#2874f0] tabular-nums">
                        {grp.membersCount}
                      </span>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* TAB 4B: ACTIVE GROUP CHAT ROOM */}
        {activeTab === 'group' && activeGroup && (
          <div className="flex-1 flex flex-col overflow-hidden bg-slate-50">
            <div className="bg-white px-3.5 py-2 border-b border-slate-100 flex items-center justify-between gap-2 shrink-0">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
                {(activeGroup.memberPreviews || []).map((m) => (
                  <div
                    key={m.userId}
                    className="flex items-center gap-1 px-2 py-1 rounded-full bg-slate-100 text-[10px] font-semibold text-slate-700 shrink-0"
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${
                        m.isOnline ? 'bg-emerald-500' : 'bg-slate-400'
                      }`}
                    />
                    <span>{m.fullName.split(' ')[0]}</span>
                  </div>
                ))}
              </div>
              {allFriends.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowInviteModal((v) => !v)}
                  className="px-2.5 py-1 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#2874f0] text-[11px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <UserPlus className="w-3 h-3" />
                  <span>Add Friends</span>
                </button>
              )}
            </div>

            {showInviteModal && (
              <div className="bg-blue-50 border-b border-blue-200 p-3 space-y-2 shrink-0">
                <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                  <span>Add Friends to "{activeGroup.name}"</span>
                  <button
                    type="button"
                    onClick={() => setShowInviteModal(false)}
                    className="text-slate-500 cursor-pointer"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {allFriends.map((f) => {
                    const selected = inviteMemberIds.includes(f.userId);
                    return (
                      <button
                        key={f.userId}
                        type="button"
                        onClick={() =>
                          setInviteMemberIds((prev) =>
                            selected ? prev.filter((id) => id !== f.userId) : [...prev, f.userId]
                          )
                        }
                        className={`px-2.5 py-1 rounded-full text-[11px] font-bold cursor-pointer border ${
                          selected
                            ? 'bg-[#2874f0] text-white border-[#2874f0]'
                            : 'bg-white text-slate-700 border-slate-200'
                        }`}
                      >
                        {f.fullName}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  disabled={inviteMemberIds.length === 0 || busyActionId === 'invite_group'}
                  onClick={handleInviteFriendsToGroup}
                  className="px-3 py-1.5 rounded-lg bg-[#2874f0] text-white text-xs font-bold disabled:opacity-40 cursor-pointer"
                >
                  Confirm Add ({inviteMemberIds.length})
                </button>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
              {groupMessages.length === 0 ? (
                <div className="py-12 text-center text-xs text-slate-500 space-y-1">
                  <Sparkles className="w-6 h-6 text-slate-300 mx-auto" />
                  <div>ग्रुप चैट में पहला मैसेज भेजें!</div>
                </div>
              ) : (
                groupMessages.map((msg) => {
                  const isMe = msg.senderId === currentUser.userId;
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isMe ? 'items-end' : 'items-start'}`}
                    >
                      {!isMe && (
                        <span className="text-[10px] font-bold text-slate-500 ml-1 mb-0.5">
                          {msg.senderName}
                        </span>
                      )}
                      <div
                        className={`max-w-[80%] rounded-2xl px-3.5 py-2 text-xs sm:text-sm shadow-2xs ${
                          isMe
                            ? 'bg-[#2874f0] text-white rounded-br-xs'
                            : 'bg-white border border-slate-200 text-slate-800 rounded-bl-xs'
                        }`}
                      >
                        <p className="break-words leading-relaxed">{msg.text}</p>
                        <div
                          className={`text-[9px] text-right mt-1 ${
                            isMe ? 'text-blue-100' : 'text-slate-400'
                          }`}
                        >
                          {new Date(msg.createdAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={msgEndRef} />
            </div>

            <form
              onSubmit={handleSendGroupMessage}
              className="bg-white p-2.5 border-t border-slate-200 flex items-center gap-2 shrink-0"
            >
              <input
                type="text"
                value={groupInput}
                onChange={(e) => setGroupInput(e.target.value)}
                placeholder={`"${activeGroup.name}" में मैसेज लिखें...`}
                className="flex-1 bg-slate-50 border border-slate-200 focus:border-[#2874f0] rounded-xl px-3.5 py-2 text-xs sm:text-sm focus:outline-none"
              />
              <button
                type="submit"
                disabled={!groupInput.trim() || sendingGroupMsg}
                className="px-4 py-2 rounded-xl bg-[#2874f0] hover:bg-blue-700 text-white text-xs font-bold flex items-center gap-1 disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Send className="w-4 h-4" />
                <span>Send</span>
              </button>
            </form>
          </div>
        )}
      </div>
    </div>
  );
};
