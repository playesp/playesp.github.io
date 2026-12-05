/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, lazy, Suspense } from 'react';
import type { UserProfile, PlatformSettings, ServiceItem, PublicSponsorPreview } from './types/index.ts';
import { api, type PendingRegistrationSync } from './services/api.ts';
import { syncUserToFirestore, subscribeToPlatformConfig } from './services/firebase.ts';
import { applyStaticCloudConfig } from './services/staticFallback.ts';
import { Navbar } from './components/Navbar.tsx';
import { Footer } from './components/Footer.tsx';
import { LoginModal, LoginPanel } from './components/LoginModal.tsx';
import { AdminLoginModal } from './components/AdminLoginModal.tsx';
import { IdCardModal } from './components/IdCardModal.tsx';
import { LegalComplianceModal } from './components/LegalComplianceModal.tsx';
import { PostLoginProfileModal } from './components/PostLoginProfileModal.tsx';
import {
  KnowIncomeAndUpgradeModal,
  KnowGamingSystemModal,
  JoinSelectionPopupModal,
  NewVisitorSelectionPopupModal,
  WelcomePlatformPopupModal,
} from './components/SystemPopupModals.tsx';
import { EspTypingAcademy } from './components/games/EspTypingAcademy.tsx';
import { HomeView } from './views/HomeView.tsx';
import type { DashboardTabType } from './views/DashboardView.tsx';
import { DailyTasksAndLoginModal } from './components/games/DailyTasksAndLoginModal.tsx';

const ServicesView = lazy(() => import('./views/ServicesView.tsx').then(m => ({ default: m.ServicesView })));
const ServiceDetailView = lazy(() => import('./views/ServiceDetailView.tsx').then(m => ({ default: m.ServiceDetailView })));
const MomentsView = lazy(() => import('./views/MomentsView.tsx').then(m => ({ default: m.MomentsView })));
const ChatClubView = lazy(() => import('./views/ChatClubView.tsx').then(m => ({ default: m.ChatClubView })));
const RegisterView = lazy(() => import('./views/RegisterView.tsx').then(m => ({ default: m.RegisterView })));
const DashboardView = lazy(() => import('./views/DashboardView.tsx').then(m => ({ default: m.DashboardView })));
const AdminView = lazy(() => import('./views/AdminView.tsx').then(m => ({ default: m.AdminView })));
const GamingRoomView = lazy(() => import('./views/GamingRoomView.tsx').then(m => ({ default: m.GamingRoomView })));
const NwiSystemView = lazy(() => import('./views/NwiSystemView.tsx').then(m => ({ default: m.NwiSystemView })));
const MePageView = lazy(() => import('./views/MePageView.tsx').then(m => ({ default: m.MePageView })));
import { LockedFooterNav, type GamingSubTabType } from './components/LockedFooterNav.tsx';
import { 
  Sparkles,
  Gamepad2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Info,
  X,
  ArrowLeft,
  ShieldCheck,
} from 'lucide-react';
import { showToast, type ToastMessage } from './services/toast.ts';


export default function App() {
  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => api.getStoredUser());
  const [isAdmin, setIsAdmin] = useState<boolean>(() => api.getStoredAdmin());
  const [adminPassword, setAdminPassword] = useState<string>(() => api.getStoredAdminPass());
  
  // If user is already logged in, start on dashboard (or voice room if ?room= deep-link is present)
  const [initialRoomCode, setInitialRoomCode] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      return (params.get('room') || '').trim().replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    }
    return '';
  });

  const [currentTab, setCurrentTab] = useState<string>(() => {
    const stored = api.getStoredUser();
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('room') && stored) return 'gaming-room';
    }
    const savedTab = stored?.workspaceState?.lastTab;
    const validUserTabs = new Set(['services', 'service-detail', 'moments', 'chat-club', 'gaming-room', 'nwi', 'dashboard', 'me']);
    if (stored && savedTab && validUserTabs.has(savedTab)) {
      return savedTab;
    }
    return stored ? 'gaming-room' : 'home';
  });
  
  const [settings, setSettings] = useState<PlatformSettings>({
    ownerName: 'SANTOSH KUMAR',
    ownerSponsorId: 'EMO-MOM-MMO',
    adminUpiId: '',
    adminPayeeName: 'ESP PLATFORM',
    adminQrCodeUrl: '',
    contactAddress: 'ESP Headquarters, Bihar, India',
    supportPhone: '',
    supportEmail: '',
    whatsappNumber: '',
    minWithdrawal: 50,
    defaultReferralCommissionRate: 0.40,
    blogReferenceUrl: 'https://emofi100.blogspot.com/2024/03/earning-service-platform-esp.html?m=1',
    joiningFormUrl: '',
    bannerNotice: '🎉 Welcome to Earning System Platform (ESP)! Join starting at ₹10 & receive your Verified Member Digital ID Card!',
  });
  
  const [services, setServices] = useState<ServiceItem[]>([]);
  const [selectedServiceCode, setSelectedServiceCode] = useState<string>('EMO');
  const [initialServiceCode, setInitialServiceCode] = useState<string>('EMO');
  const [initialFee, setInitialFee] = useState<number>(10);
  const [initialSponsorId, setInitialSponsorId] = useState<string>('');

  // Modals & Routing Preferences
  const [loginDestination, setLoginDestination] = useState<'platform' | 'gaming-room'>(() => {
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('room')) {
      return 'gaming-room';
    }
    return 'platform';
  });
  const [gamingInitialSubTab, setGamingInitialSubTab] = useState<
    'overview' | 'ludo' | 'dice_arena' | 'card_luck' | 'gift_store' | 'vip_frames' | 'leaderboard' | 'recharge_convert' | 'voice_room' | 'games' | 'clan_friends' | 'rewards_tasks'
  >(() => {
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('room')) {
      return 'voice_room';
    }
    const saved = api.getStoredUser()?.workspaceState?.lastGamingSubTab;
    return (saved as any) || 'overview';
  });
  const [activeGamingSubTab, setActiveGamingSubTab] = useState<GamingSubTabType>(() => {
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('room')) {
      return 'voice_room';
    }
    const saved = api.getStoredUser()?.workspaceState?.lastGamingSubTab;
    return (saved as GamingSubTabType) || 'games';
  });
  const [dashboardInitialSubTab, setDashboardInitialSubTab] = useState<DashboardTabType>(() => {
    const saved = api.getStoredUser()?.workspaceState?.lastDashboardTab as DashboardTabType | undefined;
    const valid: DashboardTabType[] = [
      'overview', 'idcard', 'poster', 'referrals', 'nwi_tree',
      'wallet', 'transactions', 'coins_ledger', 'complaints', 'profile', 'devices',
    ];
    return saved && valid.includes(saved) ? saved : 'overview';
  });
  const [gamingNavPulse, setGamingNavPulse] = useState(0);
  const [initialRegMode, setInitialRegMode] = useState<'business' | 'gamer'>('business');
  const [referralSponsor, setReferralSponsor] = useState<PublicSponsorPreview | null>(null);
  const [loginModalOpen, setLoginModalOpen] = useState<boolean>(false);
  const [loginInitialIdentifier, setLoginInitialIdentifier] = useState<string>('');
  const [joinSelectionModalOpen, setJoinSelectionModalOpen] = useState<boolean>(false);
  const [newVisitorModalOpen, setNewVisitorModalOpen] = useState<boolean>(false);
  const [welcomePopupOpen, setWelcomePopupOpen] = useState<boolean>(false);
  const [knowIncomeModalOpen, setKnowIncomeModalOpen] = useState<boolean>(false);
  const [knowGamingModalOpen, setKnowGamingModalOpen] = useState<boolean>(false);
  const [typingAcademyModalOpen, setTypingAcademyModalOpen] = useState<boolean>(false);
  const [adminLoginModalOpen, setAdminLoginModalOpen] = useState(false);
  const [idCardModalOpen, setIdCardModalOpen] = useState(false);
  const [legalModalOpen, setLegalModalOpen] = useState(false);
  const [showPostLoginProfileModal, setShowPostLoginProfileModal] = useState(false);
  const [showWeeklyRewardPopup, setShowWeeklyRewardPopup] = useState(false);
  const [weeklyPopupReason, setWeeklyPopupReason] = useState<'login' | 'midnight' | 'manual'>('login');
  const weeklyLiveIstDateRef = React.useRef<string>('');
  const initialRestoreCheckedRef = React.useRef<boolean>(false);
  const [remoteLogoutNotice, setRemoteLogoutNotice] = useState<string | null>(null);
  const [pendingSyncList, setPendingSyncList] = useState<PendingRegistrationSync[]>(() => api.getUnsyncedLocalRegistrations());
  const [retryingSyncId, setRetryingSyncId] = useState<string | null>(null);
  const [rejectedNoticeUser, setRejectedNoticeUser] = useState<UserProfile | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);

  useEffect(() => {
    // Listen to global toast events
    const handleToastEvent = (e: Event) => {
      const custom = e as CustomEvent<ToastMessage>;
      if (custom.detail) {
        const newToast = custom.detail;
        setToasts(prev => [newToast, ...prev.slice(0, 4)]);
        setTimeout(() => {
          setToasts(prev => prev.filter(t => t.id !== newToast.id));
        }, newToast.duration || 3500);
      }
    };
    window.addEventListener('esp-toast', handleToastEvent);

    // Check ?ref=ESPGTRK01 / EMORKESP01 / username in URL query
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      const refParam = params.get('ref');
      if (refParam) {
        const cleanRef = refParam.trim().replace(/^@+/, '');
        setInitialSponsorId(cleanRef);
        // Track unique session referral link click for conversion rate analytics
        const clickGuardKey = `esp_ref_click_tracked_${cleanRef.toLowerCase()}`;
        try {
          if (!sessionStorage.getItem(clickGuardKey)) {
            sessionStorage.setItem(clickGuardKey, '1');
            api.trackReferralClick(cleanRef).catch(() => {});
          }
        } catch {
          api.trackReferralClick(cleanRef).catch(() => {});
        }
        // Fetch live public non-PII sponsor preview so Referral Link Visitor sees a dedicated welcome view
        api.getPublicSponsorPreview(cleanRef).then(preview => {
          if (preview && preview.valid) {
            setReferralSponsor(preview);
          }
        }).catch(() => {});
        if (!api.getStoredUser()) {
          setCurrentTab('home');
        }
      }
    }

    api.getSettings().then(loaded => {
      setSettings(loaded);
      try {
        if (
          !api.getStoredUser() &&
          loaded.welcomePopupEnabled !== false &&
          !sessionStorage.getItem('esp_welcome_seen')
        ) {
          sessionStorage.setItem('esp_welcome_seen', '1');
          setWelcomePopupOpen(true);
        }
      } catch {}
    });
    api.getServices().then(setServices);
    void api.hydratePublicDirectoryFromCloud().catch(() => {});
    api.syncLocalBackupsToCloudBridge().catch(() => {});

    let autoSyncInFlight = false;
    const autoFlushPendingRegistrations = async () => {
      if (autoSyncInFlight) return;
      const pending = api.getUnsyncedLocalRegistrations();
      if (pending.length === 0) return;
      autoSyncInFlight = true;
      try {
        for (const item of pending) {
          const res = await api.retryUnsyncedLocalRegistration(item).catch(() => null);
          if (res?.success && res.user) {
            const cur = api.getStoredUser();
            if (!cur || cur.userId.toLowerCase() === res.user.userId.toLowerCase()) {
              setCurrentUser(res.user);
            }
          }
        }
        setPendingSyncList(api.getUnsyncedLocalRegistrations());
      } finally {
        autoSyncInFlight = false;
      }
    };
    void autoFlushPendingRegistrations();

    const unsubPlatformConfig = subscribeToPlatformConfig(
      cfg => {
        if (cfg.settings && typeof cfg.settings === 'object') {
          setSettings(prev => ({
            ...prev,
            ...cfg.settings,
            adminQrCodeUrl: cfg.settings.adminQrCodeUrl || prev.adminQrCodeUrl || '',
            ...(Array.isArray(cfg.homeSliderPhotos) && cfg.homeSliderPhotos.length > 0
              ? { homeSliderPhotos: cfg.homeSliderPhotos }
              : {}),
          }));
        }
        if (Array.isArray(cfg.services) && cfg.services.length > 0) {
          setServices(cfg.services);
        }
        applyStaticCloudConfig(cfg.settings || null, cfg.services || null, cfg.homeSliderPhotos);
      },
      () => {}
    );

    // Global 3D click enlarge + glow pulse for every button across desktop & mobile
    const handleGlobalButtonPulse = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      const btn = target?.closest('button, [role="button"], .btn-3d') as HTMLElement | null;
      if (!btn || (btn as HTMLButtonElement).disabled || btn.getAttribute('aria-disabled') === 'true') {
        return;
      }
      btn.classList.remove('esp-btn-glow-active');
      void btn.offsetWidth;
      btn.classList.add('esp-btn-glow-active');
      window.setTimeout(() => {
        btn.classList.remove('esp-btn-glow-active');
      }, 300);
    };
    document.addEventListener('pointerdown', handleGlobalButtonPulse, { passive: true });

    // Multi-Device synchronization & explicit incomplete local registration sync check
    const verifyCurrentSession = async () => {
      const unsynced = api.getUnsyncedLocalRegistrations();
      if (unsynced.length > 0) {
        setPendingSyncList(unsynced);
      }
      const stored = api.getStoredUser();
      if (!stored) return;
      if (!initialRestoreCheckedRef.current && stored.status === 'rejected') {
        initialRestoreCheckedRef.current = true;
        setRejectedNoticeUser(stored);
      }
      try {
        const check = await api.verifySession(stored.userId);
        if (check.valid && check.user) {
          setCurrentUser(check.user);
          if (check.user.status === 'rejected' && !initialRestoreCheckedRef.current) {
            initialRestoreCheckedRef.current = true;
            setRejectedNoticeUser(check.user);
          } else if (check.user.status === 'rejected' && stored.status !== 'rejected') {
            setRejectedNoticeUser(check.user);
          }
          // If this stored user was marked pending-sync locally, clear resolved pending entry
          const matchedPending = unsynced.find((u) => {
            const uid = (u.partialUser?.userId || u.formData?.preferredUserId || u.formData?.userId || '').toLowerCase();
            return uid === check.user!.userId.toLowerCase();
          });
          if (matchedPending) {
            api.dismissUnsyncedLocalRegistration(matchedPending.id);
            setPendingSyncList(api.getUnsyncedLocalRegistrations());
          }
        } else if (check.sessionTerminated) {
          setCurrentUser(null);
          api.setStoredUser(null);
          setCurrentTab('home');
          setRemoteLogoutNotice(check.message || 'आपका यह डिवाइस किसी अन्य डिवाइस से रिमोटली लॉगआउट कर दिया गया है।');
        } else {
          // Do NOT silently log out if registration only exists locally or failed server sync; prompt user to retry sync
          const latestUnsynced = api.getUnsyncedLocalRegistrations();
          if (latestUnsynced.length > 0) {
            setPendingSyncList(latestUnsynced);
          } else if (stored?.userId) {
            setPendingSyncList([
              {
                id: `local-session-${stored.userId}`,
                formData: {
                  ...stored,
                  preferredUserId: stored.userId,
                  preferredGamingId: stored.gamingId,
                  preferredRoomAddress: stored.roomAddress,
                },
                partialUser: stored,
                serverSynced: false,
                cloudSynced: false,
                createdAt: stored.createdAt || new Date().toISOString(),
                lastAttemptAt: new Date().toISOString(),
                errorMessage: check.message || 'सर्वर से डेटा सिंक नहीं हो पाया। कृपया पुनः सिंक करें।',
              },
            ]);
          }
        }
      } catch (e) {
        console.warn('Session sync note:', e);
      }
    };

    verifyCurrentSession();

    const handleFocus = () => {
      void api.hydratePublicDirectoryFromCloud().catch(() => {});
      void autoFlushPendingRegistrations();
      verifyCurrentSession();
    };
    const handleOnline = () => {
      void api.hydratePublicDirectoryFromCloud().catch(() => {});
      void api.syncLocalBackupsToCloudBridge().catch(() => {});
      void autoFlushPendingRegistrations();
      verifyCurrentSession();
    };
    window.addEventListener('focus', handleFocus);
    window.addEventListener('online', handleOnline);
    const sessionPoll = setInterval(() => {
      void autoFlushPendingRegistrations();
      verifyCurrentSession();
    }, 20000);
    return () => {
      clearInterval(sessionPoll);
      unsubPlatformConfig();
      document.removeEventListener('pointerdown', handleGlobalButtonPulse);
      window.removeEventListener('focus', handleFocus);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('esp-toast', handleToastEvent);
    };
  }, []);

  // Multi-Device Admin session polling (detects remote admin logout from any other admin device)
  useEffect(() => {
    if (!isAdmin) return;
    const checkAdmin = async () => {
      try {
        const res = await api.verifyAdminSession();
        if (res && res.sessionTerminated) {
          setIsAdmin(false);
          setAdminPassword('');
          api.setStoredAdmin(false);
          setCurrentTab('home');
          setRemoteLogoutNotice(res.message || 'यह Admin डिवाइस किसी अन्य Admin डिवाइस से रिमोटली लॉगआउट कर दिया गया है।');
        }
      } catch {
        // ignore transient errors
      }
    };
    checkAdmin();
    const adminPoll = setInterval(checkAdmin, 25000);
    return () => clearInterval(adminPoll);
  }, [isAdmin]);

  // Persist user's active screen/tab to server so logging in on another device resumes exact workspace
  useEffect(() => {
    if (!currentUser?.userId) return;
    if (currentTab === 'admin' || currentTab === 'register') return;
    const timer = setTimeout(() => {
      const ws = {
        lastTab: currentTab,
        lastGamingSubTab: activeGamingSubTab,
        lastDashboardTab: dashboardInitialSubTab,
        lastRoomAddress: currentUser.roomAddress || currentUser.personalRoomId || '',
        updatedAt: new Date().toISOString(),
      };
      api.saveWorkspaceState(currentUser.userId, ws);
    }, 600);
    return () => clearTimeout(timer);
  }, [currentUser?.userId, currentTab, activeGamingSubTab, dashboardInitialSubTab]);

  // Presence & Online Session Heartbeat ("कब से कब तक ऑन रहा" & "कितना दिन गेम खेला" Tracking)
  useEffect(() => {
    if (!currentUser?.userId) return;

    let activeSessionId = '';
    const dev = api.detectClientDevice ? api.detectClientDevice() : { deviceType: 'mobile', deviceName: 'Mobile Device', browser: 'Browser', os: 'Mobile' };

    const sendHeartbeatPulse = async () => {
      try {
        const res = await api.sendHeartbeat({
          userId: currentUser.userId,
          sessionId: activeSessionId || undefined,
          deviceType: dev.deviceType,
          deviceName: dev.deviceName,
          browser: dev.browser,
          os: dev.os,
        });
        if (res && res.sessionId) {
          activeSessionId = res.sessionId;
        }
      } catch (err) {
        // Silent fail for transient network glitches
      }
    };

    // Initial heartbeat on login/mount
    sendHeartbeatPulse();

    // Pulse every 45 seconds
    const interval = setInterval(sendHeartbeatPulse, 45000);

    const handleBeforeUnload = () => {
      if (currentUser?.userId) {
        api.endSession(currentUser.userId, activeSessionId);
      }
    };
    window.addEventListener('beforeunload', handleBeforeUnload);

    return () => {
      clearInterval(interval);
      window.removeEventListener('beforeunload', handleBeforeUnload);
      if (currentUser?.userId) {
        api.endSession(currentUser.userId, activeSessionId);
      }
    };
  }, [currentUser?.userId]);

  useEffect(() => {
    if (currentUser?.userId) {
      syncUserToFirestore(currentUser, true).catch(() => {});
    }
  }, [currentUser]);

  useEffect(() => {
    if (!currentUser?.userId || loginModalOpen || showPostLoginProfileModal || currentTab === 'admin') {
      return;
    }
    let cancelled = false;
    let midnightTimeout: ReturnType<typeof setTimeout> | null = null;

    const checkLiveWeeklyRewardPopup = async (triggerSource: 'login' | 'midnight') => {
      try {
        const getLocalIstDate = () => {
          try {
            return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
          } catch {
            return new Date().toISOString().slice(0, 10);
          }
        };

        const [liveTimeRes, hubData] = await Promise.all([
          api.getLiveServerTime().catch(() => null),
          api.getDailyGameHub(currentUser.userId).catch(() => null),
        ]);
        if (cancelled) return;
        const meta = liveTimeRes?.timeMeta || hubData?.timeMeta;
        const liveIstDate = meta?.istDate || hubData?.today || getLocalIstDate();
        if (liveIstDate) {
          weeklyLiveIstDateRef.current = liveIstDate;
        }

        const claimedStorageKey = `esp_weekly_claimed_date_${currentUser.userId}`;
        const shownStorageKey = `esp_weekly_shown_date_${currentUser.userId}`;
        const claimedLocallyDate = (() => {
          try {
            return localStorage.getItem(claimedStorageKey) || '';
          } catch {
            return '';
          }
        })();
        const shownOnIstDate = (() => {
          try {
            return localStorage.getItem(shownStorageKey) || '';
          } catch {
            return '';
          }
        })();

        const serverCanClaim = hubData ? Boolean(hubData.checkIn?.canClaimToday) : true;
        const alreadyClaimedUser = Boolean(
          liveIstDate && currentUser.lastDailyCheckInDate === liveIstDate
        );
        const alreadyClaimedLocal = Boolean(
          liveIstDate && claimedLocallyDate === liveIstDate
        );
        const alreadyShownServer = Boolean(
          liveIstDate && currentUser.lastWeeklyPopupDate === liveIstDate
        );

        // Sync local durable lock if server already recorded today's claim
        if (hubData && !serverCanClaim && liveIstDate) {
          try {
            localStorage.setItem(claimedStorageKey, liveIstDate);
          } catch {}
        }

        const canClaimToday =
          serverCanClaim && !alreadyClaimedUser && !alreadyClaimedLocal;

        if (!canClaimToday) {
          setShowWeeklyRewardPopup(false);
        } else if (shownOnIstDate !== liveIstDate && !alreadyShownServer) {
          // Enforce strictly ONCE per IST day even across logout & re-login or devices
          try {
            localStorage.setItem(shownStorageKey, liveIstDate);
          } catch {}
          void api.markWeeklyPopupSeen(currentUser.userId, liveIstDate).then(updated => {
            if (updated && !cancelled) setCurrentUser(updated);
          }).catch(() => {});
          setWeeklyPopupReason(triggerSource);
          setShowWeeklyRewardPopup(true);
          if (triggerSource === 'midnight') {
            showToast(
              `12:00 AM IST Live! Day ${hubData?.checkIn?.nextDayNumber || 1} Weekly Reward अनलॉक हो गया है!`,
              'reward',
              'Weekly Reward Unlocked'
            );
          }
        }

        if (meta?.secondsUntilMidnight && meta.secondsUntilMidnight > 0) {
          if (midnightTimeout) clearTimeout(midnightTimeout);
          const waitMs = Math.min(24 * 60 * 60 * 1000, meta.secondsUntilMidnight * 1000 + 1200);
          midnightTimeout = setTimeout(() => {
            if (!cancelled) {
              checkLiveWeeklyRewardPopup('midnight');
            }
          }, waitMs);
        }
      } catch {
        // silent fail on network hiccup
      }
    };

    checkLiveWeeklyRewardPopup('login');

    // Poll live server IST clock every 30s so crossing 12:00:00 AM IST unlocks cleanly
    const liveClockPoll = setInterval(async () => {
      try {
        const timeRes = await api.getLiveServerTime();
        const latestIstDate = timeRes?.timeMeta?.istDate;
        if (
          !cancelled &&
          latestIstDate &&
          weeklyLiveIstDateRef.current &&
          latestIstDate !== weeklyLiveIstDateRef.current
        ) {
          checkLiveWeeklyRewardPopup('midnight');
        }
      } catch {}
    }, 30000);

    return () => {
      cancelled = true;
      if (midnightTimeout) clearTimeout(midnightTimeout);
      clearInterval(liveClockPoll);
    };
  }, [currentUser?.userId, loginModalOpen, showPostLoginProfileModal, currentTab === 'admin']);

  const handleUserLogin = (user: UserProfile, destination?: 'platform' | 'gaming-room', _promptProfileChoice = false) => {
    api.setStoredUser(user);
    showToast(`नमस्ते ${user.fullName}, ESP पोर्टल में आपका स्वागत है!`, 'success');
    setCurrentUser(user);
    setRemoteLogoutNotice(null);
    setPendingSyncList(api.getUnsyncedLocalRegistrations());
    if (user.status === 'rejected') {
      initialRestoreCheckedRef.current = true;
      setRejectedNoticeUser(user);
    } else {
      setRejectedNoticeUser(null);
    }

    const savedWs = user.workspaceState;
    const validDashboardTabs: DashboardTabType[] = [
      'overview', 'idcard', 'poster', 'referrals', 'nwi_tree',
      'wallet', 'transactions', 'coins_ledger', 'complaints', 'profile', 'devices',
    ];
    if (savedWs?.lastDashboardTab && validDashboardTabs.includes(savedWs.lastDashboardTab as DashboardTabType)) {
      setDashboardInitialSubTab(savedWs.lastDashboardTab as DashboardTabType);
    } else {
      setDashboardInitialSubTab('overview');
    }

    if (initialRoomCode) {
      setGamingInitialSubTab('voice_room');
      setActiveGamingSubTab('voice_room');
      setCurrentTab('gaming-room');
    } else if (destination === 'platform') {
      setCurrentTab('dashboard');
    } else {
      // Land logged-in user directly on the clean zero-scroll Games Hub screen
      setGamingInitialSubTab('games');
      setActiveGamingSubTab('games');
      setCurrentTab('gaming-room');
    }
    if (user.profileSetupCompleted === false) {
      setShowPostLoginProfileModal(true);
    }
    setLoginInitialIdentifier('');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleUserLogout = () => {
    const uid = currentUser?.userId;
    const ws = uid
      ? {
          lastTab: currentTab,
          lastGamingSubTab: activeGamingSubTab,
          lastDashboardTab: dashboardInitialSubTab,
          lastRoomAddress: currentUser?.roomAddress || currentUser?.personalRoomId || '',
        }
      : undefined;
    void api.logout(uid, ws);
    setShowWeeklyRewardPopup(false);
    setCurrentUser(null);
    setCurrentTab('home');
  };

  const handleAdminLogin = (password: string, adminToken?: string, adminId?: string) => {
    setIsAdmin(true);
    setAdminPassword(password);
    api.setStoredAdmin(true, password, adminToken, adminId);
    setCurrentTab('admin');
  };

  const handleAdminLogout = () => {
    void api.adminLogout();
    setIsAdmin(false);
    setAdminPassword('');
    setCurrentTab('home');
  };

  const handleSelectServiceForRegistration = (serviceCode: string, fee: number) => {
    if (currentUser) {
      setCurrentTab('dashboard');
      return;
    }
    setInitialServiceCode(serviceCode);
    setInitialFee(fee);
    setInitialRegMode('business');
    setCurrentTab('register');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenBuyCoins = () => {
    if (!currentUser) {
      showToast('⚠️ कॉइन्स खरीदने के लिए कृपया पहले लॉगिन करें!', 'error', 'लॉगिन आवश्यक');
      setLoginDestination('gaming-room');
      setLoginModalOpen(true);
      return;
    }
    setGamingInitialSubTab('recharge_convert');
    setActiveGamingSubTab('recharge_convert');
    setGamingNavPulse(p => p + 1);
    setCurrentTab('gaming-room');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleOpenMeMenu = () => {
    if (!currentUser) {
      setLoginDestination('gaming-room');
      setLoginModalOpen(true);
      return;
    }
    setCurrentTab('me');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleTabChange = (tab: string) => {
    // बिना लॉगिन किए यूजर गेम में ENTRY नहीं ले सकता
    if (!currentUser && (tab === 'gaming-room' || tab === 'gaming-voice' || tab === 'gaming-tasks')) {
      showToast('⚠️ गेम्स और वॉइस रूम में प्रवेश के लिए कृपया पहले लॉगिन करें!', 'error', 'लॉगिन आवश्यक');
      setLoginDestination('gaming-room');
      setLoginModalOpen(true);
      return;
    }
    if (tab === 'gaming-room') {
      setGamingInitialSubTab('games');
      setActiveGamingSubTab('games');
      setGamingNavPulse(p => p + 1);
    } else if (tab === 'gaming-voice') {
      setGamingInitialSubTab('voice_room');
      setActiveGamingSubTab('voice_room');
      setGamingNavPulse(p => p + 1);
      setCurrentTab('gaming-room');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    } else if (tab === 'gaming-tasks') {
      setGamingInitialSubTab('rewards_tasks');
      setActiveGamingSubTab('rewards_tasks');
      setGamingNavPulse(p => p + 1);
      setCurrentTab('gaming-room');
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    // If logged in, block navigating to 'register'
    if (currentUser && tab === 'register') {
      setCurrentTab(currentUser.accountType === 'gamer' ? 'gaming-room' : 'dashboard');
    } else {
      setCurrentTab(tab);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const isCleanGameLobby = Boolean(
    currentUser &&
      currentTab !== 'admin' &&
      currentTab !== 'home'
  );
  const isZeroScrollGamesHome = Boolean(
    currentUser && currentTab === 'gaming-room' && activeGamingSubTab === 'games'
  );
  const isCleanVisitorHome = !currentUser && (currentTab === 'home' || currentTab === 'login' || currentTab === 'register');

  const getUnifiedAppTitle = () => {
    switch (currentTab) {
      case 'chat-club':
        return 'Chats & Friends';
      case 'moments':
        return 'Moments Feed';
      case 'me':
        return 'My Profile';
      case 'dashboard':
        return 'Earning & Wallet';
      case 'services':
      case 'service-detail':
        return '10 Services Plans';
      case 'nwi':
        return 'NWI Auto Pool';
      default:
        return 'ESP PLAY';
    }
  };

  return (
    <div
      className={
        isZeroScrollGamesHome
          ? 'h-[100dvh] bg-white text-[#212121] flex flex-col font-sans selection:bg-[#2874f0] selection:text-white w-full overflow-hidden'
          : isCleanGameLobby
          ? 'min-h-[100dvh] bg-white text-[#212121] flex flex-col font-sans selection:bg-[#2874f0] selection:text-white w-full overflow-x-hidden'
          : 'min-h-screen bg-[#f1f3f6] text-[#212121] flex flex-col font-sans selection:bg-[#2874f0] selection:text-white w-full overflow-x-hidden'
      }
    >
      {/* Clean Navigation Header (Only for visitors or Admin / Home view) */}
      {!isCleanGameLobby && (
        <Navbar
          currentUser={currentUser}
          isAdmin={isAdmin}
          settings={settings}
          onSelectTab={handleTabChange}
          onSelectServiceCode={code => setSelectedServiceCode(code)}
          onOpenLogin={() => {
            setLoginInitialIdentifier('');
            setLoginDestination('platform');
            setCurrentTab('login');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onOpenJoinPopup={() => setJoinSelectionModalOpen(true)}
          onOpenNewVisitorPopup={() => setNewVisitorModalOpen(true)}
          onOpenAdminLogin={() => setAdminLoginModalOpen(true)}
          onLogout={handleUserLogout}
          onShowIdCard={() => setIdCardModalOpen(true)}
          onOpenLegalModal={() => setLegalModalOpen(true)}
          onOpenKnowIncome={() => setKnowIncomeModalOpen(true)}
          onOpenKnowGaming={() => setKnowGamingModalOpen(true)}
          onOpenTypingAcademy={() => setTypingAcademyModalOpen(true)}
        />
      )}

      {/* Unified Clean White App Top Bar across Me, Chats, Moments, Dashboard, Services, NWI */}
      {isCleanGameLobby && currentUser && currentTab !== 'gaming-room' && (
        <header className="sticky top-0 z-30 w-full bg-white/95 backdrop-blur-xs border-b border-slate-100 shrink-0">
          <div className="max-w-[460px] sm:max-w-[580px] md:max-w-[700px] lg:max-w-[780px] mx-auto px-3 sm:px-5 h-[50px] sm:h-[54px] flex items-center justify-between gap-2 md:border-x md:border-slate-100">
            <button
              type="button"
              onClick={() => handleTabChange('gaming-room')}
              className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 hover:bg-blue-50 text-slate-700 hover:text-[#2874f0] text-xs font-bold transition cursor-pointer shrink-0 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Games</span>
            </button>

            <h1 className="text-[13px] sm:text-sm font-black text-slate-900 tracking-tight truncate text-center">
              {getUnifiedAppTitle()}
            </h1>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={handleOpenBuyCoins}
                className="flex items-center gap-1 px-2 py-1 rounded-full bg-amber-50 hover:bg-amber-100 border border-amber-200 text-slate-800 text-[11px] font-bold transition cursor-pointer whitespace-nowrap"
                title="Coins & Recharge"
              >
                <span>🪙</span>
                <span className="tabular-nums">{(currentUser.coins ?? 0).toLocaleString()}</span>
                <span className="text-amber-600 font-black">+</span>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => setCurrentTab('admin')}
                  className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 transition cursor-pointer shrink-0"
                  title="Admin Panel"
                >
                  <ShieldCheck className="w-4 h-4 text-[#2874f0]" />
                </button>
              )}

              <button
                type="button"
                onClick={handleOpenMeMenu}
                className="w-7 h-7 sm:w-8 sm:h-8 rounded-full overflow-hidden border border-slate-200 shrink-0 cursor-pointer hover:scale-105 transition"
                title={currentUser.fullName}
              >
                <img
                  src={currentUser.avatar || `https://api.dicebear.com/7.x/bottts/svg?seed=${currentUser.userId}`}
                  alt={currentUser.fullName}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </button>
            </div>
          </div>
        </header>
      )}

      {/* Remote Logout Alert Banner */}
      {remoteLogoutNotice && (
        <div className="bg-amber-50 border-b border-amber-300 px-4 py-2.5 text-center text-xs text-amber-950 font-semibold flex items-center justify-center gap-2 shrink-0">
          <span>{remoteLogoutNotice}</span>
          <button
            onClick={() => setRemoteLogoutNotice(null)}
            className="ml-3 font-bold underline text-[#2874f0] cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Frozen Account Warning Banner */}
      {currentUser?.isFrozen && (
        <div className="bg-rose-600 text-white px-4 py-2 text-center text-xs font-bold flex items-center justify-center gap-2 shrink-0">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span>
            खाता फ्रोज़न (Frozen): {currentUser.frozenReason || 'एडमिन द्वारा गेम, गिफ्ट व निकासी अस्थायी रूप से रोकी गई है।'}
          </span>
        </div>
      )}

      {/* Main Content View Container */}
      <main
        className={
          isZeroScrollGamesHome
            ? 'flex-1 min-h-0 w-full overflow-hidden bg-white'
            : isCleanGameLobby
            ? 'flex-1 w-full max-w-[460px] sm:max-w-[580px] md:max-w-[700px] lg:max-w-[780px] mx-auto bg-white md:border-x md:border-slate-100 overflow-x-hidden pb-[72px] sm:pb-[78px]'
            : isCleanVisitorHome
            ? 'flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 overflow-x-hidden pb-6'
            : 'flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 lg:px-8 overflow-x-hidden pb-28'
        }
      >
        <Suspense
          fallback={
            <div className="flex items-center justify-center min-h-[45vh] p-8">
              <div className="flex items-center gap-2.5 text-xs font-bold text-[#2874f0] bg-blue-50 border border-blue-200 px-4 py-2.5 rounded-full shadow-xs">
                <Sparkles className="w-4 h-4 animate-spin" />
                <span>लोड हो रहा है...</span>
              </div>
            </div>
          }
        >
        {currentTab === 'home' && (
          <HomeView
            settings={settings}
            services={services}
            currentUser={currentUser}
            isAdmin={isAdmin}
            referralSponsor={referralSponsor}
            isLoginModalOpen={loginModalOpen}
            onSelectTab={handleTabChange}
            onSelectServiceForRegistration={handleSelectServiceForRegistration}
            onStartRegistrationMode={mode => {
              setInitialRegMode(mode);
              setCurrentTab('register');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onOpenLegalModal={() => setLegalModalOpen(true)}
            onSelectServiceCode={setSelectedServiceCode}
            onOpenLogin={() => {
              setLoginInitialIdentifier('');
              setLoginDestination('platform');
              setCurrentTab('login');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onOpenAdminLogin={() => setAdminLoginModalOpen(true)}
            onOpenJoinPopup={() => setJoinSelectionModalOpen(true)}
            onOpenNewVisitorPopup={() => setNewVisitorModalOpen(true)}
            onOpenKnowIncome={() => setKnowIncomeModalOpen(true)}
            onOpenKnowGaming={() => setKnowGamingModalOpen(true)}
            onOpenTypingAcademy={() => setTypingAcademyModalOpen(true)}
            onOpenWelcomePopup={() => setWelcomePopupOpen(true)}
          />
        )}

        {currentTab === 'services' && (
          <ServicesView
            services={services}
            currentUser={currentUser}
            onSelectServiceForRegistration={handleSelectServiceForRegistration}
            onGoToDashboard={() => setCurrentTab('dashboard')}
            onSelectServiceCode={code => {
              setSelectedServiceCode(code);
              setCurrentTab('service-detail');
            }}
            onSelectTab={handleTabChange}
            onOpenLegalModal={() => setLegalModalOpen(true)}
          />
        )}

        {/* 10 Dedicated Services Detail Page with exact requested titles & referral calc */}
        {currentTab === 'service-detail' && (
          <ServiceDetailView
            selectedServiceCode={selectedServiceCode}
            onSelectServiceCode={code => setSelectedServiceCode(code)}
            onSelectServiceForRegistration={handleSelectServiceForRegistration}
            currentUser={currentUser}
            onGoToDashboard={() => setCurrentTab('dashboard')}
            settings={settings}
            onOpenLegalModal={() => setLegalModalOpen(true)}
          />
        )}

        {/* Moments Feed: Daily Status & Photos with Likes, Comments, WhatsApp Share */}
        {currentTab === 'moments' && (
          <MomentsView
            currentUser={currentUser}
            settings={settings}
            onOpenLogin={() => setLoginModalOpen(true)}
            onSelectTab={handleTabChange}
          />
        )}

        {/* WhatsApp-Style Chatting Club: Channels, Groups, Contacts & Invite */}
        {currentTab === 'chat-club' && (
          <ChatClubView
            currentUser={currentUser}
            settings={settings}
            onOpenLogin={() => setLoginModalOpen(true)}
            onSelectTab={handleTabChange}
          />
        )}

        {currentTab === 'register' && !currentUser && (
          <RegisterView
            settings={settings}
            services={services}
            initialServiceCode={initialServiceCode}
            initialFee={initialFee}
            initialSponsorId={initialSponsorId}
            initialRegistrationType={initialRegMode}
            onSuccessRegistration={(user, accountType) => {
              handleUserLogin(user, accountType === 'gamer' ? 'gaming-room' : 'platform');
            }}
            onOpenLoginWithCredentials={(identifier, dest) => {
              setCurrentUser(null);
              api.setStoredUser(null);
              setLoginInitialIdentifier(identifier);
              setLoginDestination(dest);
              setCurrentTab('login');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
            onSelectTab={handleTabChange}
          />
        )}

        {currentTab === 'login' && !currentUser && (
          <LoginPanel
            variant="page"
            isActive={currentTab === 'login'}
            initialDestination={loginDestination}
            initialIdentifier={loginInitialIdentifier}
            onBackToHome={() => handleTabChange('home')}
            onLoginSuccess={(u, dest) => handleUserLogin(u, dest, true)}
            onSwitchToRegister={mode => {
              setLoginInitialIdentifier('');
              setInitialRegMode(mode);
              setCurrentTab('register');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}

        {currentTab === 'login' && currentUser && (
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg mx-auto my-12 p-8 text-center space-y-4 shadow-xs">
            <h2 className="text-xl font-bold text-[#212121]">You are already logged in</h2>
            <p className="text-xs text-[#666666]">
              Welcome back, {currentUser.fullName} ({currentUser.userId}).
            </p>
            <button
              onClick={() => setCurrentTab(currentUser.accountType === 'gamer' ? 'gaming-room' : 'dashboard')}
              className="px-6 py-2.5 rounded-lg font-semibold text-xs text-white bg-[#2874f0] hover:bg-[#1c62d6] transition cursor-pointer"
            >
              Open My Portal
            </button>
          </div>
        )}

        {currentTab === 'register' && currentUser && (
          <div className="bg-white border border-slate-200 rounded-md max-w-lg mx-auto my-12 p-8 text-center space-y-4 shadow-xs">
            <h2 className="text-xl font-bold text-[#212121]">You are already registered and logged in</h2>
            <p className="text-xs text-[#666666]">
              Welcome back, {currentUser.fullName} ({currentUser.userId}). View your services and referrals in your dashboard.
            </p>
            <button
              onClick={() => setCurrentTab('dashboard')}
              className="px-6 py-2.5 rounded-sm font-semibold text-xs text-white bg-[#2874f0] hover:bg-[#1c62d6] transition cursor-pointer"
            >
              Go to My Dashboard
            </button>
          </div>
        )}

        {/* ESP GAMING ROOM */}
        {currentTab === 'gaming-room' && (
          currentUser ? (
            <GamingRoomView
              user={currentUser}
              settings={settings}
              initialSubTab={gamingInitialSubTab}
              initialRoomId={initialRoomCode || undefined}
              subTabPulse={gamingNavPulse}
              onSubTabChange={setActiveGamingSubTab}
              isAdmin={isAdmin}
              onOpenAdmin={() => setCurrentTab('admin')}
              onLogout={handleUserLogout}
              onUpdateUser={updated => {
                setCurrentUser(updated);
                api.setStoredUser(updated);
              }}
              onOpenCardModal={() => setIdCardModalOpen(true)}
              onOpenWithdrawal={() => setCurrentTab('dashboard')}
              onOpenEarningSetup={() => handleTabChange('dashboard')}
              onOpenServicesSetup={() => handleTabChange('services')}
              onOpenMomentsFeed={() => handleTabChange('moments')}
              onOpenIncomeUpgrade={() => setKnowIncomeModalOpen(true)}
            />
          ) : (
            <div className="bg-white border border-slate-200 max-w-lg mx-auto my-10 p-6 sm:p-8 rounded-md text-center space-y-5 shadow-sm">
              <div className="w-16 h-16 mx-auto rounded-md bg-[#2874f0] text-white flex items-center justify-center text-3xl shadow-xs">
                <Gamepad2 className="w-8 h-8" />
              </div>
              <div className="space-y-1.5">
                <p className="text-xs font-semibold text-[#2874f0] uppercase tracking-wide">
                  ESP Gaming Time · Member Access
                </p>
                <h2 className="text-xl sm:text-2xl font-bold text-[#212121]">
                  गेम्स में प्रवेश के लिए लॉगिन करें
                </h2>
                <p className="text-xs sm:text-sm text-[#555555] leading-relaxed max-w-sm mx-auto">
                  ESP PLAY वॉइस रूम, लूडो, डाइस और कॉइन गेम्स खेलने के लिए अपने रजिस्टर्ड खाते में लॉगिन करें या नया मुफ्त गेमर पास बनाएं।
                </p>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5 pt-2">
                <button
                  onClick={() => setLoginModalOpen(true)}
                  className="flex-1 py-3 px-5 rounded-sm text-xs sm:text-sm font-bold text-white bg-[#2874f0] hover:bg-[#1c62d6] shadow-xs cursor-pointer"
                >
                  Login Now
                </button>
                <button
                  onClick={() => setCurrentTab('register')}
                  className="flex-1 py-3 px-5 rounded-sm text-xs sm:text-sm font-bold text-white bg-[#fb641b] hover:bg-[#e8550f] shadow-xs cursor-pointer"
                >
                  Join Free / ₹10+
                </button>
              </div>

              <button
                onClick={() => setCurrentTab('home')}
                className="text-xs font-semibold text-[#2874f0] hover:underline transition cursor-pointer"
              >
                ← होम पेज पर वापस जाएं
              </button>
            </div>
          )
        )}

        {/* NWI (Non-Working Income) 3-Level Auto Spillover Passive Income View */}
        {currentTab === 'nwi' && (
          <NwiSystemView
            currentUser={currentUser}
            settings={settings}
            onOpenLogin={() => setLoginModalOpen(true)}
            onSelectTab={handleTabChange}
            onSelectServiceForRegistration={handleSelectServiceForRegistration}
            onUpdateUser={updated => {
              setCurrentUser(updated);
              api.setStoredUser(updated);
            }}
          />
        )}

        {currentTab === 'dashboard' && currentUser && (
          <DashboardView
            user={currentUser}
            settings={settings}
            initialSubTab={dashboardInitialSubTab}
            onSubTabChange={setDashboardInitialSubTab}
            onUpdateUser={updated => {
              setCurrentUser(updated);
              api.setStoredUser(updated);
            }}
            onNavigateToTab={tab => handleTabChange(tab)}
            onOpenBuyCoins={handleOpenBuyCoins}
            onOpenKnowIncome={() => setKnowIncomeModalOpen(true)}
            onOpenKnowGaming={() => setKnowGamingModalOpen(true)}
          />
        )}

        {currentTab === 'dashboard' && !currentUser && (
          <div className="bg-white border border-slate-200 rounded-md max-w-md mx-auto my-14 p-8 text-center space-y-4 shadow-xs">
            <h2 className="text-xl font-bold text-[#212121]">Member Login Required</h2>
            <p className="text-xs text-[#666666]">
              Please sign in with your ESP ID or mobile number to access your dashboard.
            </p>
            <button
              onClick={() => setLoginModalOpen(true)}
              className="px-6 py-2.5 rounded-sm font-semibold text-xs text-white bg-[#2874f0] hover:bg-[#1c62d6] transition cursor-pointer"
            >
              Open Login
            </button>
          </div>
        )}

        {currentTab === 'me' && currentUser && (
          <MePageView
            user={currentUser}
            settings={settings}
            isAdmin={isAdmin}
            onUpdateUser={updated => {
              setCurrentUser(updated);
              api.setStoredUser(updated);
            }}
            onSelectTab={handleTabChange}
            onOpenRecharge={handleOpenBuyCoins}
            onOpenWeeklyRewards={() => {
              setWeeklyPopupReason('manual');
              setShowWeeklyRewardPopup(true);
            }}
            onShowIdCard={() => setIdCardModalOpen(true)}
            onOpenAdmin={() => setCurrentTab('admin')}
            onLogout={handleUserLogout}
            onOpenProfileSetup={() => setShowPostLoginProfileModal(true)}
            onOpenVoiceRoom={(roomCode) => {
              const clean = (roomCode || '').trim().replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
              if (clean) setInitialRoomCode(clean);
              setGamingInitialSubTab('voice_room');
              setActiveGamingSubTab('voice_room');
              setGamingNavPulse(p => p + 1);
              setCurrentTab('gaming-room');
              window.scrollTo({ top: 0, behavior: 'smooth' });
            }}
          />
        )}

        {currentTab === 'admin' && isAdmin && (
          <AdminView
            adminPassword={adminPassword}
            settings={settings}
            onUpdateSettings={setSettings}
            onLogoutAdmin={handleAdminLogout}
          />
        )}

        {currentTab === 'admin' && !isAdmin && (
          <div className="bg-white border border-slate-200 rounded-md max-w-md mx-auto my-14 p-8 text-center space-y-4 shadow-xs">
            <h2 className="text-xl font-bold text-[#212121]">Admin Authentication Required</h2>
            <button
              onClick={() => setAdminLoginModalOpen(true)}
              className="px-6 py-2.5 rounded-sm font-semibold text-xs text-white bg-[#2874f0] hover:bg-[#1c62d6] transition cursor-pointer"
            >
              Enter Admin Password
            </button>
          </div>
        )}
        </Suspense>
      </main>

      {/* Global Locked Bottom Navigation Footer (Shown for logged-in members or sub-views, hidden on clean logged-out home) */}
      {!isCleanVisitorHome && (
        <LockedFooterNav
          currentTab={currentTab}
          gamingSubTab={activeGamingSubTab}
          currentUser={currentUser}
          isAdmin={isAdmin}
          onSelectTab={handleTabChange}
          onOpenMeMenu={handleOpenMeMenu}
        />
      )}

      {/* Footer (Hidden on clean game lobby & clean logged-out visitor gateway) */}
      {!isCleanGameLobby && !isCleanVisitorHome && (
        <Footer
          settings={settings}
          currentUser={currentUser}
          onSelectTab={handleTabChange}
          onOpenAdminLogin={() => setAdminLoginModalOpen(true)}
          onOpenLegalModal={() => setLegalModalOpen(true)}
        />
      )}

      {/* Modals */}
      <LoginModal
        isOpen={loginModalOpen}
        onClose={() => {
          setLoginModalOpen(false);
          setLoginInitialIdentifier('');
        }}
        initialDestination={loginDestination}
        initialIdentifier={loginInitialIdentifier}
        onLoginSuccess={(u, dest) => handleUserLogin(u, dest, true)}
        onSwitchToRegister={mode => {
          setLoginModalOpen(false);
          setLoginInitialIdentifier('');
          setInitialRegMode(mode);
          setCurrentTab('register');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />

      <AdminLoginModal
        isOpen={adminLoginModalOpen}
        onClose={() => setAdminLoginModalOpen(false)}
        onAdminLoginSuccess={handleAdminLogin}
      />

      <IdCardModal
        isOpen={idCardModalOpen}
        onClose={() => setIdCardModalOpen(false)}
        user={currentUser}
        settings={settings}
      />

      <LegalComplianceModal
        isOpen={legalModalOpen}
        onClose={() => setLegalModalOpen(false)}
      />

      <PostLoginProfileModal
        isOpen={showPostLoginProfileModal}
        user={currentUser}
        onClose={() => setShowPostLoginProfileModal(false)}
        onUpdated={(updatedUser, goToTab) => {
          setCurrentUser(updatedUser);
          api.setStoredUser(updatedUser);
          setShowPostLoginProfileModal(false);
          if (goToTab) {
            setCurrentTab(goToTab);
          }
        }}
      />

      {showWeeklyRewardPopup && currentUser && (
        <DailyTasksAndLoginModal
          user={currentUser}
          initialTab="login"
          autoTriggeredReason={weeklyPopupReason}
          onUpdateUser={(updatedUser) => {
            setCurrentUser(updatedUser);
            api.setStoredUser(updatedUser);
          }}
          onOpenBuyCoins={handleOpenBuyCoins}
          onNavigateTab={(actionTab) => {
            try {
              const d = weeklyLiveIstDateRef.current || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
              localStorage.setItem(`esp_weekly_shown_date_${currentUser.userId}`, d);
              void api.markWeeklyPopupSeen(currentUser.userId, d).catch(() => {});
            } catch {}
            setShowWeeklyRewardPopup(false);
            if (actionTab === 'voice_room' || actionTab === 'voice-room') {
              handleTabChange('gaming-voice');
            } else {
              handleTabChange('gaming-room');
            }
          }}
          onClose={() => {
            try {
              const d = weeklyLiveIstDateRef.current || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
              localStorage.setItem(`esp_weekly_shown_date_${currentUser.userId}`, d);
              void api.markWeeklyPopupSeen(currentUser.userId, d).catch(() => {});
            } catch {}
            setShowWeeklyRewardPopup(false);
          }}
        />
      )}

      {/* Global Interactive Popups: Same-ID Earning Upgrade & Gaming System Guide */}
      <KnowIncomeAndUpgradeModal
        isOpen={knowIncomeModalOpen}
        onClose={() => setKnowIncomeModalOpen(false)}
        user={currentUser}
        settings={settings}
        services={services}
        onUpgradeSubmitted={(msg) => {
          showToast(msg || 'Same-ID अपग्रेड अनुरोध एडमिन वेरिफिकेशन के लिए भेज दिया गया है!', 'success');
          if (currentUser?.userId) {
            api.verifySession(currentUser.userId).then(check => {
              if (check.valid && check.user) {
                setCurrentUser(check.user);
              }
            }).catch(() => {});
          }
        }}
        onVisitorJoinPlan={(code, fee) => {
          handleSelectServiceForRegistration(code, fee);
        }}
        onOpenMorePlans={() => handleTabChange('services')}
      />

      <KnowGamingSystemModal
        isOpen={knowGamingModalOpen}
        onClose={() => setKnowGamingModalOpen(false)}
        user={currentUser}
        onEnterGamingRoom={() => handleTabChange('gaming-room')}
        onOpenBuyCoins={handleOpenBuyCoins}
        onOpenMore={() => handleTabChange('services')}
      />

      <JoinSelectionPopupModal
        isOpen={joinSelectionModalOpen}
        onClose={() => setJoinSelectionModalOpen(false)}
        services={services}
        referralSponsor={referralSponsor}
        onProceedRegister={(mode, code, fee, sponsor) => {
          setInitialRegMode(mode);
          if (code) setInitialServiceCode(code);
          if (typeof fee === 'number') setInitialFee(fee);
          if (sponsor) setInitialSponsorId(sponsor);
          setCurrentTab('register');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenMoreMenu={() => handleTabChange('services')}
      />

      <NewVisitorSelectionPopupModal
        isOpen={newVisitorModalOpen}
        onClose={() => setNewVisitorModalOpen(false)}
        settings={settings}
        services={services}
        referralSponsor={referralSponsor}
        onSelectRegister={(mode, code, fee, sponsor) => {
          setInitialRegMode(mode);
          if (code) setInitialServiceCode(code);
          if (typeof fee === 'number') setInitialFee(fee);
          if (sponsor) setInitialSponsorId(sponsor);
          setCurrentTab('register');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenTab={handleTabChange}
        onOpenMoreMenu={() => handleTabChange('services')}
      />

      <WelcomePlatformPopupModal
        isOpen={welcomePopupOpen && !currentUser}
        onClose={() => setWelcomePopupOpen(false)}
        settings={settings}
        referralSponsor={referralSponsor}
        onChooseRegister={(mode, code, fee, sponsor) => {
          setWelcomePopupOpen(false);
          setInitialRegMode(mode);
          if (code) setInitialServiceCode(code);
          if (typeof fee === 'number') setInitialFee(fee);
          if (sponsor) setInitialSponsorId(sponsor);
          setCurrentTab('register');
          window.scrollTo({ top: 0, behavior: 'smooth' });
        }}
        onOpenLogin={() => {
          setWelcomePopupOpen(false);
          setLoginDestination('platform');
          setLoginModalOpen(true);
        }}
        onOpenVisitorGuide={() => {
          setWelcomePopupOpen(false);
          setNewVisitorModalOpen(true);
        }}
      />

      <EspTypingAcademy
        isOpen={typingAcademyModalOpen}
        onClose={() => setTypingAcademyModalOpen(false)}
        user={currentUser}
        onUpdateUser={(updated) => {
          setCurrentUser(updated);
          api.setStoredUser(updated);
        }}
      />

      {/* Clean Flipkart Toast Notification System */}
      <div
        aria-live="polite"
        className="fixed top-16 left-3 right-3 sm:left-auto sm:right-6 sm:max-w-md z-50 pointer-events-none space-y-2"
      >
        {toasts.map(toast => {
          const isReward = toast.type === 'reward';
          const isSuccess = toast.type === 'success';
          const isError = toast.type === 'error';
          const isWarning = toast.type === 'warning';

          return (
            <div
              key={toast.id}
              className={`pointer-events-auto flex items-start space-x-3 p-3.5 rounded-sm shadow-xl bg-white border animate-slide-in-right ${
                isReward
                  ? 'border-amber-400 text-[#212121]'
                  : isSuccess
                  ? 'border-emerald-500 text-[#212121]'
                  : isError
                  ? 'border-rose-500 text-[#212121]'
                  : isWarning
                  ? 'border-amber-500 text-[#212121]'
                  : 'border-[#2874f0] text-[#212121]'
              }`}
            >
              <div className="shrink-0 mt-0.5">
                {isReward ? (
                  <div className="w-7 h-7 rounded-sm bg-[#ffe500] text-[#212121] flex items-center justify-center font-bold">
                    <Sparkles className="w-4 h-4" />
                  </div>
                ) : isSuccess ? (
                  <CheckCircle2 className="w-5 h-5 text-[#388e3c]" />
                ) : isError ? (
                  <XCircle className="w-5 h-5 text-rose-600" />
                ) : isWarning ? (
                  <AlertTriangle className="w-5 h-5 text-amber-600" />
                ) : (
                  <Info className="w-5 h-5 text-[#2874f0]" />
                )}
              </div>

              <div className="flex-1 min-w-0 pr-1">
                {toast.title && (
                  <h5 className="font-bold text-xs text-[#212121] truncate">
                    {toast.title}
                  </h5>
                )}
                <p className="text-xs font-medium text-[#555555] leading-snug break-words">
                  {toast.message}
                </p>
              </div>

              <button
                onClick={() => setToasts(prev => prev.filter(t => t.id !== toast.id))}
                className="shrink-0 p-1 text-[#878787] hover:text-[#212121] rounded transition cursor-pointer"
                title="Dismiss"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          );
        })}
      </div>

      {/* Incomplete Local Registration Sync Retry Modal (Never silently logs user out) */}
      {pendingSyncList.length > 0 && (
        <div className="fixed inset-0 z-50 bg-slate-900/65 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border-2 border-amber-400 rounded-md p-5 sm:p-6 max-w-md w-full shadow-2xl space-y-4 text-[#212121]">
            <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-sm bg-amber-100 text-[#fb641b] flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-bold text-[#212121]">
                    अधूरा रजिस्ट्रेशन क्लाउड सिंक (Sync Retry Required)
                  </h3>
                  <p className="text-[11px] text-slate-600">
                    आपका डेटा डिवाइस में सुरक्षित है, लेकिन अभी सर्वर/क्लाउड से पूरा सिंक नहीं हुआ है।
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingSyncList([])}
                className="p-1 rounded-sm bg-[#f1f3f6] text-slate-600 hover:text-[#212121] cursor-pointer"
                title="बाद में याद दिलाएं"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2.5 max-h-60 overflow-y-auto">
              {pendingSyncList.map((entry) => {
                const isBusy = retryingSyncId === entry.id;
                const displayData = entry.partialUser || entry.formData || {};
                const displayUserId =
                  entry.partialUser?.userId ||
                  entry.formData?.preferredUserId ||
                  entry.formData?.userId ||
                  entry.id;
                return (
                  <div
                    key={entry.id}
                    className="p-3 rounded-sm bg-amber-50 border border-amber-200 space-y-2 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-[#212121]">
                          {displayData.fullName || displayUserId}
                        </p>
                        <p className="font-mono text-[11px] text-[#2874f0] font-semibold">
                          ID: {displayUserId} · {displayData.phone || ''}
                        </p>
                      </div>
                      <span className="px-2 py-0.5 rounded-xs bg-white border border-amber-300 text-[10px] font-bold text-amber-800">
                        {displayData.chosenServiceCode || 'ESP'}
                      </span>
                    </div>
                    {entry.errorMessage && (
                      <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-200 rounded-xs px-2 py-1">
                        {entry.errorMessage}
                      </p>
                    )}
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={async () => {
                          setRetryingSyncId(entry.id);
                          try {
                            const res = await api.retryUnsyncedLocalRegistration(entry);
                            if (res.success) {
                              if (res.user) {
                                setCurrentUser(res.user);
                                api.setStoredUser(res.user);
                              }
                              setPendingSyncList(api.getUnsyncedLocalRegistrations());
                              showToast(
                                res.message || '✅ रजिस्ट्रेशन डेटा सफलतापूर्वक सर्वर और क्लाउड पर सिंक हो गया!',
                                'success'
                              );
                            } else {
                              setPendingSyncList(api.getUnsyncedLocalRegistrations());
                              showToast(res.message || 'सिंक अभी पूरा नहीं हो सका — कृपया नेटवर्क जांचें', 'error');
                            }
                          } finally {
                            setRetryingSyncId(null);
                          }
                        }}
                        className="flex-1 py-2 px-3 rounded-sm bg-[#2874f0] hover:bg-[#1c62d6] text-white font-bold text-xs cursor-pointer disabled:opacity-50"
                      >
                        {isBusy ? 'Syncing with Server...' : '🔄 Retry Server & Cloud Sync'}
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => {
                          api.dismissUnsyncedLocalRegistration(entry.id);
                          setPendingSyncList(api.getUnsyncedLocalRegistrations());
                        }}
                        className="px-3 py-2 rounded-sm bg-white hover:bg-slate-100 border border-slate-300 text-[11px] font-semibold text-slate-600 cursor-pointer"
                      >
                        बाद में
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Account Rejection Reason Popup (Shown every login/restore while status === 'rejected') */}
      {rejectedNoticeUser && rejectedNoticeUser.status === 'rejected' && (
        <div className="fixed inset-0 z-50 bg-slate-900/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white border-2 border-rose-500 rounded-md p-5 sm:p-6 max-w-md w-full shadow-2xl space-y-4 text-[#212121]">
            <div className="flex items-start justify-between gap-3 border-b border-rose-200 pb-3">
              <div className="flex items-center gap-2.5">
                <div className="w-10 h-10 rounded-sm bg-rose-100 text-rose-700 flex items-center justify-center shrink-0">
                  <XCircle className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-sm sm:text-base font-black text-rose-800">
                    खाता सत्यापन अस्वीकृत (Account Rejected)
                  </h3>
                  <p className="text-[11px] text-slate-600 font-mono">
                    User ID: <strong>{rejectedNoticeUser.userId}</strong> · {rejectedNoticeUser.fullName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setRejectedNoticeUser(null)}
                className="p-1 rounded-sm bg-[#f1f3f6] text-slate-600 hover:text-[#212121] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3.5 rounded-sm bg-rose-50 border border-rose-200 space-y-1.5">
              <p className="text-[11px] font-bold uppercase text-rose-700">
                एडमिन द्वारा अस्वीकृत करने की वजह (Rejection Reason):
              </p>
              <p className="text-xs sm:text-sm font-bold text-rose-950 leading-relaxed">
                {rejectedNoticeUser.rejectionReason?.trim() ||
                  'भुगतान UTR / पेमेंट प्रमाण या प्रोफ़ाइल विवरण सत्यापित नहीं हो सका। कृपया सही जानकारी के साथ एडमिन सपोर्ट से संपर्क करें।'}
              </p>
              {rejectedNoticeUser.rejectedAt && (
                <p className="text-[10px] text-rose-700 font-mono pt-1">
                  Updated: {new Date(rejectedNoticeUser.rejectedAt).toLocaleString('en-IN')}
                </p>
              )}
            </div>

            <div className="p-3 rounded-sm bg-[#f5f8ff] border border-blue-200 text-xs text-slate-700 space-y-1">
              <p className="font-bold text-[#212121]">
                ℹ️ आपका पूरा डेटा सुरक्षित सेव है (डिलीट नहीं किया गया है)
              </p>
              <p className="text-[11px]">
                सहायता या पुनः सत्यापन के लिए नीचे दिए बटन से <strong>आधिकारिक Helpdesk टिकट</strong> भेजें।
              </p>
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setRejectedNoticeUser(null);
                  if (currentUser) {
                    setDashboardInitialSubTab('complaints');
                    setCurrentTab('dashboard');
                  }
                }}
                className="px-4 py-2 rounded-sm bg-[#2874f0] hover:bg-[#1c62d6] text-white text-xs font-bold cursor-pointer"
              >
                सहायता टिकट भेजें
              </button>
              <button
                type="button"
                onClick={() => setRejectedNoticeUser(null)}
                className="px-4 py-2 rounded-sm bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-bold text-[#212121] cursor-pointer"
              >
                ठीक है (Close)
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
