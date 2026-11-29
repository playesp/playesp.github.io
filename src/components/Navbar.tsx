import React, { useState, useRef, useEffect } from 'react';
import {
  User,
  LogOut,
  Lock,
  Menu,
  X,
  Award,
  ArrowRight,
  ChevronDown,
  Camera,
  MessageCircle,
  Layers,
  Phone,
  Gamepad2,
  Crown,
  Scale,
  Bell,
  Briefcase,
  Radio,
  Settings,
  Grid,
  Compass,
  LogIn,
  UserPlus,
  Keyboard,
} from 'lucide-react';
import type { UserProfile, PlatformSettings } from '../types/index.ts';
import { ServicesPopUpModal } from './ServicesPopUpModal.tsx';
import { HelplineModal } from './HelplineModal.tsx';
import { MoreOptionsPopupModal, type MoreOptionItem } from './SystemPopupModals.tsx';

interface NavbarProps {
  currentUser: UserProfile | null;
  isAdmin: boolean;
  settings: PlatformSettings;
  onSelectTab: (tab: string) => void;
  onSelectServiceCode?: (code: string) => void;
  onOpenLogin: () => void;
  onOpenJoinPopup?: () => void;
  onOpenNewVisitorPopup?: () => void;
  onOpenAdminLogin: () => void;
  onLogout: () => void;
  onShowIdCard: () => void;
  onOpenLegalModal?: () => void;
  onOpenKnowIncome?: () => void;
  onOpenKnowGaming?: () => void;
  onOpenTypingAcademy?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  currentUser,
  isAdmin,
  settings,
  onSelectTab,
  onSelectServiceCode,
  onOpenLogin,
  onOpenJoinPopup,
  onOpenNewVisitorPopup,
  onOpenAdminLogin,
  onLogout,
  onShowIdCard,
  onOpenLegalModal,
  onOpenKnowIncome,
  onOpenKnowGaming,
  onOpenTypingAcademy,
}) => {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [morePopupOpen, setMorePopupOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [noticeModalOpen, setNoticeModalOpen] = useState(false);
  const [servicesModalOpen, setServicesModalOpen] = useState(false);
  const [helplineModalOpen, setHelplineModalOpen] = useState(false);

  const isGamerOnly = currentUser?.accountType === 'gamer';
  const accountRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (accountRef.current && !accountRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const morePopupItems: MoreOptionItem[] = [
    ...(onOpenNewVisitorPopup
      ? [
          {
            id: 'more-visitor',
            label: 'New Visitor Guide',
            subLabel: 'विकल्प चुनकर तुरंत रिजल्ट पॉपअप देखें',
            icon: <Compass className="w-4 h-4 text-[#2874f0]" />,
            badge: 'Guide',
            onClick: () => onOpenNewVisitorPopup(),
          },
        ]
      : []),
    ...(onOpenKnowIncome
      ? [
          {
            id: 'more-know-income',
            label: isGamerOnly ? 'Know Income & Upgrade Same ID' : 'Income System Popup',
            subLabel: isGamerOnly ? 'बिना दूसरी ID बनाए ₹10+ से कमाई शुरू करें' : '10 प्लान्स, 50% बोनस व UPI पेआउट',
            icon: <Briefcase className="w-4 h-4 text-[#fb641b]" />,
            onClick: () => onOpenKnowIncome(),
          },
        ]
      : []),
    ...(onOpenKnowGaming
      ? [
          {
            id: 'more-know-gaming',
            label: 'Gaming & Voice Club Popup',
            subLabel: '16+ गेम्स, 8-सीट वॉइस रूम व रिवॉर्ड्स',
            icon: <Gamepad2 className="w-4 h-4 text-indigo-600" />,
            onClick: () => onOpenKnowGaming(),
          },
        ]
      : []),
    ...(onOpenTypingAcademy
      ? [
          {
            id: 'more-typing-academy',
            label: 'ESP Typing Academy',
            subLabel: '15 पाठ, WPM स्पीड टेस्ट व फिंगर गाइड',
            icon: <Keyboard className="w-4 h-4 text-[#2874f0]" />,
            badge: 'Skill Lab',
            onClick: () => onOpenTypingAcademy(),
          },
        ]
      : []),
    {
      id: 'more-services',
      label: 'All 10 Earning Plans',
      subLabel: 'EMO, MMO, SWI 3.3% App, NWI ₹10+',
      icon: <Layers className="w-4 h-4" />,
      badge: '10 Plans',
      onClick: () => setServicesModalOpen(true),
    },
    {
      id: 'more-nwi',
      label: 'NWI 3-Level Passive',
      subLabel: 'L1: 10% · L2: 15% · L3: 25% Auto Tree',
      icon: <Crown className="w-4 h-4 text-[#fb641b]" />,
      onClick: () => onSelectTab('nwi'),
    },
    {
      id: 'more-moments',
      label: 'Moments Feed',
      subLabel: 'डेली स्टेटस व फोटो कम्युनिटी',
      icon: <Camera className="w-4 h-4" />,
      onClick: () => onSelectTab('moments'),
    },
    {
      id: 'more-chat',
      label: 'ESP Chat Club',
      subLabel: 'चैनल, ग्रुप और फ्रेंड्स चैट',
      icon: <MessageCircle className="w-4 h-4 text-[#388e3c]" />,
      onClick: () => onSelectTab('chat-club'),
    },
    ...(currentUser
      ? [
          {
            id: 'more-idcard',
            label: 'Digital ID Card',
            subLabel: `ID: ${currentUser.userId}`,
            icon: <Award className="w-4 h-4 text-[#fb641b]" />,
            onClick: () => onShowIdCard(),
          },
        ]
      : []),
    {
      id: 'more-notices',
      label: 'Notice Board',
      subLabel: 'आधिकारिक सूचना व अपडेट्स',
      icon: <Bell className="w-4 h-4" />,
      onClick: () => setNoticeModalOpen(true),
    },
    {
      id: 'more-helpline',
      label: '24x7 Helpline',
      subLabel: 'WhatsApp व कस्टमर सपोर्ट',
      icon: <Phone className="w-4 h-4 text-[#388e3c]" />,
      onClick: () => setHelplineModalOpen(true),
    },
    ...(onOpenLegalModal
      ? [
          {
            id: 'more-legal',
            label: 'Legal & Compliance',
            subLabel: 'सरकारी नियम व पारदर्शिता रिपोर्ट',
            icon: <Scale className="w-4 h-4" />,
            onClick: () => onOpenLegalModal(),
          },
        ]
      : []),
    {
      id: 'more-admin',
      label: isAdmin ? 'Open Admin Control' : 'Admin Control Login',
      subLabel: 'वेरिफिकेशन व टोटल कंट्रोल सिस्टम',
      icon: <Lock className="w-4 h-4 text-[#fb641b]" />,
      onClick: () => {
        if (isAdmin) onSelectTab('admin');
        else onOpenAdminLogin();
      },
    },
  ];

  const liveNotices = [
    {
      id: 1,
      tag: 'NEW ADMISSION',
      title: 'मात्र ₹10 से प्रवेश प्रारंभ',
      text: 'ESP के सभी 10 अर्निंग कोर्सेज में एडमिशन शुरू। नामांकन पर तुरंत वेरिफाइड डिजिटल आईडी कार्ड प्राप्त करें।',
      actionLabel: 'प्रवेश लें (₹10+)',
      actionTab: 'register',
    },
    {
      id: 2,
      tag: 'SWI 3.3% APP',
      title: 'SWI 3.3% स्पेशल रिचार्ज ऐप (₹300)',
      text: 'SWI प्लान (₹300) पर 50% (₹150) रेफरल कमीशन तथा एडमिन सत्यापन के बाद 3.3% रिचार्ज ऐप लिंक डैशबोर्ड में मिलता है।',
      actionLabel: 'SWI प्लान देखें',
      actionTab: 'service:SWI',
    },
    {
      id: 3,
      tag: 'INSTANT PAYOUT',
      title: 'डायरेक्ट UPI निकासी (न्यूनतम ₹50)',
      text: `अपनी कमाई सीधे PhonePe, GPay या Paytm में सुरक्षित प्राप्त करें। आधिकारिक UPI: ${settings.adminUpiId}`,
      actionLabel: 'मुख्य पृष्ठ देखें',
      actionTab: 'home',
    },
  ];

  const handleNoticeAction = (action: string) => {
    if (action.startsWith('service:')) {
      if (onSelectServiceCode) onSelectServiceCode(action.replace('service:', ''));
      onSelectTab('service-detail');
      return;
    }
    if (action === 'register' && currentUser) {
      onSelectTab('dashboard');
    } else {
      onSelectTab(action);
    }
  };

  return (
    <header className="sticky top-0 z-40 w-full bg-[#2874f0] text-white shadow-xs font-sans">
      <div className="max-w-6xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-4 sm:gap-8">
        {/* Zone 1: Single-Line Brand Wordmark */}
        <div className="flex items-center gap-2 shrink-0 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden w-10 h-10 -ml-1.5 rounded-lg text-white hover:bg-white/15 flex items-center justify-center cursor-pointer shrink-0"
            aria-label="Toggle Menu"
          >
            {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
          </button>

          <button
            type="button"
            onClick={() => onSelectTab(currentUser ? (isGamerOnly ? 'gaming-room' : 'dashboard') : 'home')}
            className="font-display text-lg sm:text-xl font-bold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            {isGamerOnly ? 'ESP Gaming' : 'ESP Platform'}
          </button>
        </div>

        {/* Zone 2: Clean Typography Navigation Links (Desktop) */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-blue-100">
          <button
            type="button"
            onClick={() => onSelectTab('home')}
            className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer py-1"
          >
            Home
          </button>
          <button
            type="button"
            onClick={() => setServicesModalOpen(true)}
            className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer py-1"
          >
            Plans
          </button>
          <button
            type="button"
            onClick={() => (onOpenKnowGaming ? onOpenKnowGaming() : onSelectTab('gaming-room'))}
            className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer py-1"
          >
            Gaming Club
          </button>
          {onOpenNewVisitorPopup && (
            <button
              type="button"
              onClick={onOpenNewVisitorPopup}
              className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer py-1"
            >
              Guide
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              if (isAdmin) onSelectTab('admin');
              else onOpenAdminLogin();
            }}
            className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer py-1"
          >
            {isAdmin ? 'Admin Panel' : 'Admin'}
          </button>
          <button
            type="button"
            onClick={() => setMorePopupOpen(true)}
            className="hover:text-white hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0 cursor-pointer py-1"
          >
            More
          </button>
        </nav>

        {/* Zone 3: Clean Primary Auth / Account Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {currentUser ? (
            <div ref={accountRef} className="relative flex items-center gap-2">
              {isAdmin && (
                <button
                  type="button"
                  onClick={() => onSelectTab('admin')}
                  className="hidden sm:inline-flex items-center gap-1.5 px-3 min-h-[38px] rounded-lg bg-[#fb641b] hover:bg-[#e8550f] text-white text-xs font-bold cursor-pointer whitespace-nowrap"
                >
                  <Settings className="w-3.5 h-3.5" />
                  <span>Admin</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setAccountMenuOpen(!accountMenuOpen)}
                className="bg-white text-[#2874f0] hover:bg-blue-50 px-3 sm:px-4 min-h-[38px] rounded-lg text-xs sm:text-sm font-bold flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-xs"
              >
                <User className="w-4 h-4 shrink-0" />
                <span className="max-w-[90px] sm:max-w-[140px] truncate">{currentUser.fullName.split(' ')[0]}</span>
                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
              </button>

              {accountMenuOpen && (
                <div className="absolute right-0 top-full mt-2 w-[min(17rem,calc(100vw-1.25rem))] bg-white border border-slate-200 rounded-xl shadow-xl z-50 text-[#212121] overflow-hidden">
                  <div className="p-3.5 bg-slate-50 border-b border-slate-200 space-y-0.5">
                    <p className="text-xs font-bold text-slate-900 truncate">{currentUser.fullName}</p>
                    <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                      {isGamerOnly
                        ? `ID: ${currentUser.userId} · @${currentUser.username || 'player'}`
                        : `${currentUser.chosenServiceCode || 'EMO'} · ${currentUser.userId} · ₹${currentUser.balance}`}
                    </p>
                  </div>
                  <div className="py-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectTab(isGamerOnly ? 'gaming-room' : 'dashboard');
                        setAccountMenuOpen(false);
                      }}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 flex items-center gap-2.5 font-semibold cursor-pointer"
                    >
                      {isGamerOnly ? <Gamepad2 className="w-4 h-4 text-[#fb641b]" /> : <Briefcase className="w-4 h-4 text-[#2874f0]" />}
                      <span>{isGamerOnly ? 'Gaming Lobby' : 'My Dashboard'}</span>
                    </button>

                    {isGamerOnly && onOpenKnowIncome && (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenKnowIncome();
                          setAccountMenuOpen(false);
                        }}
                        className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 flex items-center gap-2.5 font-semibold text-[#fb641b] cursor-pointer"
                      >
                        <Briefcase className="w-4 h-4" />
                        <span>Upgrade Same ID (₹10+)</span>
                      </button>
                    )}

                    {!isGamerOnly && onOpenKnowGaming && (
                      <button
                        type="button"
                        onClick={() => {
                          onOpenKnowGaming();
                          setAccountMenuOpen(false);
                        }}
                        className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 flex items-center gap-2.5 font-semibold text-[#2874f0] cursor-pointer"
                      >
                        <Gamepad2 className="w-4 h-4" />
                        <span>Play Gaming (Same ID)</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        onShowIdCard();
                        setAccountMenuOpen(false);
                      }}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-slate-50 flex items-center gap-2.5 font-medium cursor-pointer"
                    >
                      <Award className="w-4 h-4 text-[#2874f0]" />
                      <span>Digital ID Card</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        onLogout();
                        setAccountMenuOpen(false);
                      }}
                      className="w-full px-3.5 py-2.5 text-left hover:bg-rose-50 text-rose-600 flex items-center gap-2.5 font-semibold border-t border-slate-100 cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Logout</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <>
              <button
                type="button"
                onClick={onOpenLogin}
                className="btn-3d-navy px-3.5 sm:px-4 min-h-[38px] rounded-xl text-xs sm:text-sm whitespace-nowrap inline-flex items-center gap-1.5"
              >
                <LogIn className="w-3.5 h-3.5 text-[#2874f0] shrink-0 hidden sm:inline" />
                <span>Login</span>
              </button>

              <button
                type="button"
                onClick={() => (onOpenJoinPopup ? onOpenJoinPopup() : onSelectTab('register'))}
                className="btn-3d-gold px-3.5 sm:px-4 min-h-[38px] rounded-xl text-xs sm:text-sm whitespace-nowrap inline-flex items-center gap-1.5"
              >
                <UserPlus className="w-3.5 h-3.5 shrink-0 hidden sm:inline" />
                <span>Register</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* Clean Mobile System Drawer */}
      {mobileMenuOpen && (
        <div className="md:hidden bg-white border-b border-slate-200 px-4 py-3.5 text-slate-900 space-y-3 shadow-lg">
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onSelectTab('home');
              }}
              className="min-h-[44px] px-3 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Compass className="w-4 h-4 text-[#2874f0]" />
              <span>Home</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setServicesModalOpen(true);
              }}
              className="min-h-[44px] px-3 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Layers className="w-4 h-4 text-[#2874f0]" />
              <span>All 10 Plans</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                if (onOpenKnowGaming) onOpenKnowGaming();
                else onSelectTab('gaming-room');
              }}
              className="min-h-[44px] px-3 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Gamepad2 className="w-4 h-4 text-[#fb641b]" />
              <span>Gaming Club</span>
            </button>
            {onOpenNewVisitorPopup && (
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onOpenNewVisitorPopup();
                }}
                className="min-h-[44px] px-3 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-semibold flex items-center gap-2 cursor-pointer"
              >
                <Briefcase className="w-4 h-4 text-[#388e3c]" />
                <span>Visitor Guide</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                if (isAdmin) onSelectTab('admin');
                else onOpenAdminLogin();
              }}
              className="min-h-[44px] px-3 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Settings className="w-4 h-4 text-[#fb641b]" />
              <span>{isAdmin ? 'Admin Panel' : 'Admin Login'}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                setMorePopupOpen(true);
              }}
              className="min-h-[44px] px-3 rounded-lg bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-semibold flex items-center gap-2 cursor-pointer"
            >
              <Grid className="w-4 h-4 text-[#2874f0]" />
              <span>More Options</span>
            </button>
          </div>

          {currentUser && (
            <button
              type="button"
              onClick={() => {
                setMobileMenuOpen(false);
                onSelectTab(isGamerOnly ? 'gaming-room' : 'dashboard');
              }}
              className="w-full min-h-[44px] px-4 rounded-lg bg-[#2874f0] text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
            >
              <Radio className="w-4 h-4" />
              <span>{isGamerOnly ? 'Open Gaming Room' : 'Open My Dashboard'}</span>
            </button>
          )}
        </div>
      )}

      {/* Notice Board Modal */}
      {noticeModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5">
          <div className="bg-white border border-slate-200 rounded-md max-w-2xl w-full shadow-2xl p-5 sm:p-6 space-y-4 max-h-[90vh] flex flex-col relative text-[#212121]">
            <button
              type="button"
              onClick={() => setNoticeModalOpen(false)}
              className="absolute right-4 top-4 p-2 text-[#878787] hover:text-[#212121] rounded-full hover:bg-slate-100 cursor-pointer"
              aria-label="Close notice board"
            >
              <X className="w-5 h-5" />
            </button>

            <div className="space-y-1 pr-10 border-b border-slate-200 pb-3">
              <span className="text-xs font-bold text-[#2874f0] uppercase tracking-wide">
                ESP Official Updates
              </span>
              <h2 className="text-lg sm:text-xl font-bold text-[#212121]">
                आधिकारिक सूचना पट्ट (Notice Board)
              </h2>
            </div>

            <div className="space-y-3 overflow-y-auto pr-1 flex-1">
              {liveNotices.map(n => (
                <div key={n.id} className="p-4 rounded-sm bg-[#f9fafb] border border-slate-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-bold text-[#388e3c] uppercase">{n.tag}</span>
                    <button
                      type="button"
                      onClick={() => {
                        setNoticeModalOpen(false);
                        handleNoticeAction(n.actionTab);
                      }}
                      className="btn-3d bg-[#2874f0] hover:bg-[#1c62d6] text-white font-semibold text-xs px-3 py-1.5 rounded-xs transition cursor-pointer inline-flex items-center gap-1"
                    >
                      <span>{n.actionLabel}</span>
                      <ArrowRight className="w-3 h-3" />
                    </button>
                  </div>
                  <h3 className="text-sm font-bold text-[#212121]">{n.title}</h3>
                  <p className="text-xs text-[#555555] leading-relaxed">{n.text}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <ServicesPopUpModal
        isOpen={servicesModalOpen}
        onClose={() => setServicesModalOpen(false)}
        currentUser={currentUser}
        onSelectServiceForRegistration={() => onSelectTab('register')}
        onSelectServiceCode={onSelectServiceCode}
      />

      <HelplineModal
        isOpen={helplineModalOpen}
        onClose={() => setHelplineModalOpen(false)}
        settings={settings}
      />

      <MoreOptionsPopupModal
        isOpen={morePopupOpen}
        onClose={() => setMorePopupOpen(false)}
        title="System Menu · More"
        subtitle="सभी सिस्टम फीचर्स, प्लान्स, चैट व सहायता केंद्र"
        items={morePopupItems}
      />
    </header>
  );
};
