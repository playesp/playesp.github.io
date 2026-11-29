import React, { useState, useEffect } from 'react';
import {
  ArrowRight,
  Coins,
  MessageCircle,
  Zap,
  Scale,
  LogIn,
  Gamepad2,
  PhoneCall,
  Briefcase,
  Camera,
  Crown,
  Grid,
  Calculator,
  HelpCircle,
  Info,
  FileText,
  X,
  Settings,
  Compass,
  UserPlus,
  Keyboard,
  ShieldCheck,
} from 'lucide-react';
import type {
  PlatformSettings,
  ServiceItem,
  UserProfile,
  HomeSliderPhoto,
  PublicSponsorPreview,
} from '../types/index.ts';
import { ServicesPopUpModal } from '../components/ServicesPopUpModal.tsx';
import { HelplineModal } from '../components/HelplineModal.tsx';
import { HomeSliderPopupModal } from '../components/HomeSliderPopupModal.tsx';
import { AboutUsModal } from '../components/AboutUsModal.tsx';
import { ContactUsModal } from '../components/ContactUsModal.tsx';
import { FaqModal } from '../components/FaqModal.tsx';
import { PrivacyTermsModal } from '../components/PrivacyTermsModal.tsx';
import { MoreOptionsPopupModal, type MoreOptionItem } from '../components/SystemPopupModals.tsx';
import { getPlanVisualTheme } from '../config/planThemes.ts';
import { api } from '../services/api.ts';

interface HomeViewProps {
  settings: PlatformSettings;
  services: ServiceItem[];
  currentUser?: UserProfile | null;
  isAdmin?: boolean;
  referralSponsor?: PublicSponsorPreview | null;
  isLoginModalOpen?: boolean;
  onSelectTab: (tab: string) => void;
  onSelectServiceForRegistration: (serviceCode: string, fee: number) => void;
  onStartRegistrationMode?: (mode: 'business' | 'gamer') => void;
  onOpenLegalModal?: () => void;
  onSelectServiceCode?: (code: string) => void;
  onOpenLogin?: () => void;
  onOpenAdminLogin?: () => void;
  onOpenJoinPopup?: () => void;
  onOpenNewVisitorPopup?: () => void;
  onOpenKnowIncome?: () => void;
  onOpenKnowGaming?: () => void;
  onOpenTypingAcademy?: () => void;
  onOpenWelcomePopup?: () => void;
}

export const HomeView: React.FC<HomeViewProps> = ({
  settings,
  currentUser,
  isAdmin = false,
  referralSponsor,
  isLoginModalOpen = false,
  onSelectTab,
  onSelectServiceForRegistration,
  onStartRegistrationMode,
  onOpenLegalModal,
  onSelectServiceCode,
  onOpenLogin,
  onOpenAdminLogin,
  onOpenJoinPopup,
  onOpenNewVisitorPopup,
  onOpenKnowIncome,
  onOpenKnowGaming,
  onOpenTypingAcademy,
  onOpenWelcomePopup,
}) => {
  const [calcTier, setCalcTier] = useState<number>(100);
  const [calcReferrals, setCalcReferrals] = useState<number>(10);

  const [servicesModalOpen, setServicesModalOpen] = useState(false);
  const [helplineModalOpen, setHelplineModalOpen] = useState(false);
  const [moreModalOpen, setMoreModalOpen] = useState(false);
  const [calculatorModalOpen, setCalculatorModalOpen] = useState(false);

  const [aboutUsOpen, setAboutUsOpen] = useState(false);
  const [contactUsOpen, setContactUsOpen] = useState(false);
  const [faqOpen, setFaqOpen] = useState(false);
  const [privacyTermsOpen, setPrivacyTermsOpen] = useState(false);
  const [privacyTab, setPrivacyTab] = useState<'privacy' | 'terms' | 'disclaimer'>('privacy');

  const [sliderPhotos, setSliderPhotos] = useState<HomeSliderPhoto[]>([]);
  const [sliderPopupOpen, setSliderPopupOpen] = useState<boolean>(false);

  useEffect(() => {
    api.getHomeSliderPhotos().then(photos => {
      setSliderPhotos(photos);
      if (photos && photos.length > 0 && currentUser && !isLoginModalOpen) {
        setSliderPopupOpen(true);
      }
    });
  }, [currentUser?.userId, isLoginModalOpen]);

  const isGamer = currentUser?.accountType === 'gamer';
  const planTheme = getPlanVisualTheme(currentUser?.chosenServiceCode, currentUser?.accountType);

  const estimatedDirectReward = calcTier * 0.5 * calcReferrals;
  const totalProjected = estimatedDirectReward + calcTier * 1.5 * 30;

  const goToRegister = (mode: 'business' | 'gamer') => {
    if (onStartRegistrationMode) {
      onStartRegistrationMode(mode);
    } else if (onOpenJoinPopup) {
      onOpenJoinPopup();
    } else {
      onSelectTab('register');
    }
  };

  const moreItems: MoreOptionItem[] = [
    ...(onOpenWelcomePopup
      ? [
          {
            id: 'welcome-overview',
            label: 'Platform Welcome & Features',
            subLabel: 'ESP फ्री गेमिंग व कमाई सिस्टम की पूरी झलक',
            icon: <Info className="w-4 h-4 text-[#fb641b]" />,
            badge: 'Welcome',
            onClick: () => onOpenWelcomePopup(),
          },
        ]
      : []),
    ...(onOpenNewVisitorPopup
      ? [
          {
            id: 'visitor-guide',
            label: 'New Visitor Guide',
            subLabel: 'प्लान, गेमिंग, SWI व स्पॉन्सर जानकारी देखें',
            icon: <Compass className="w-4 h-4 text-[#2874f0]" />,
            badge: 'Guide',
            onClick: () => onOpenNewVisitorPopup(),
          },
        ]
      : []),
    ...(onOpenKnowIncome
      ? [
          {
            id: 'know-income',
            label: isGamer ? 'Upgrade Same ID to Earning' : 'Income System Guide',
            subLabel: isGamer ? 'उसी ID पर ₹10+ से कमाई शुरू करें' : 'सभी 10 प्लान व UPI निकासी की जानकारी',
            icon: <Briefcase className="w-4 h-4 text-[#fb641b]" />,
            onClick: () => onOpenKnowIncome(),
          },
        ]
      : []),
    ...(onOpenKnowGaming
      ? [
          {
            id: 'know-gaming',
            label: 'Gaming & Voice Club',
            subLabel: '16+ गेम्स, वॉइस स्टेज व रिवॉर्ड्स',
            icon: <Gamepad2 className="w-4 h-4 text-indigo-700" />,
            onClick: () => onOpenKnowGaming(),
          },
        ]
      : []),
    ...(onOpenTypingAcademy
      ? [
          {
            id: 'typing-academy',
            label: 'ESP Typing Academy',
            subLabel: '15 पाठ, 60s WPM टेस्ट व फिंगर गाइड',
            icon: <Keyboard className="w-4 h-4 text-[#2874f0]" />,
            badge: 'Skill Lab',
            onClick: () => onOpenTypingAcademy(),
          },
        ]
      : []),
    {
      id: 'all-plans',
      label: 'All 10 Services Explorer',
      subLabel: 'EMO, MMO, MOM, SWI 3.3% App, NWI',
      icon: <Zap className="w-4 h-4 text-[#fb641b]" />,
      badge: '10 Plans',
      onClick: () => setServicesModalOpen(true),
    },
    {
      id: 'calc',
      label: 'Income Calculator',
      subLabel: 'प्लान व रेफरल कमाई की तुरंत गणना करें',
      icon: <Calculator className="w-4 h-4" />,
      onClick: () => setCalculatorModalOpen(true),
    },
    {
      id: 'nwi',
      label: 'NWI 3-Level Passive Income',
      subLabel: 'L1: 10% · L2: 15% · L3: 25% ऑटो टीम',
      icon: <Crown className="w-4 h-4 text-emerald-600" />,
      onClick: () => onSelectTab('nwi'),
    },
    {
      id: 'moments',
      label: 'Moments & Status Feed',
      subLabel: 'सदस्यों की लाइव पोस्ट व स्टेटस देखें',
      icon: <Camera className="w-4 h-4" />,
      onClick: () => onSelectTab('moments'),
    },
    {
      id: 'chat-club',
      label: 'ESP Chatting Club',
      subLabel: 'चैनल, ग्रुप और डायरेक्ट फ्रेंड्स चैट',
      icon: <MessageCircle className="w-4 h-4 text-[#388e3c]" />,
      onClick: () => onSelectTab('chat-club'),
    },
    {
      id: 'faq',
      label: 'FAQ (सवाल-जवाब)',
      subLabel: 'प्लान, पेआउट और नियम की जानकारी',
      icon: <HelpCircle className="w-4 h-4" />,
      onClick: () => setFaqOpen(true),
    },
    {
      id: 'about',
      label: 'About ESP Platform',
      subLabel: 'कंपनी, विज़न और फाउंडर विवरण',
      icon: <Info className="w-4 h-4" />,
      onClick: () => setAboutUsOpen(true),
    },
    {
      id: 'contact',
      label: 'Contact & 24x7 Support',
      subLabel: 'ईमेल, WhatsApp व Telegram हेल्पडेस्क',
      icon: <PhoneCall className="w-4 h-4 text-[#388e3c]" />,
      onClick: () => setContactUsOpen(true),
    },
    {
      id: 'helpline',
      label: '24x7 Helpline',
      subLabel: 'तुरंत ग्राहक सहायता प्राप्त करें',
      icon: <PhoneCall className="w-4 h-4 text-[#2874f0]" />,
      onClick: () => setHelplineModalOpen(true),
    },
    {
      id: 'privacy',
      label: 'Privacy Policy & Terms',
      subLabel: 'डेटा सुरक्षा व सेवा शर्तें',
      icon: <FileText className="w-4 h-4" />,
      onClick: () => {
        setPrivacyTab('privacy');
        setPrivacyTermsOpen(true);
      },
    },
    ...(onOpenLegalModal
      ? [
          {
            id: 'legal',
            label: 'Legal Compliance Audit',
            subLabel: 'Direct Selling Rules 2021 रिपोर्ट',
            icon: <Scale className="w-4 h-4 text-[#2874f0]" />,
            onClick: () => onOpenLegalModal(),
          },
        ]
      : []),
  ];

  return (
    <div className="min-h-[calc(100dvh-6rem)] flex flex-col justify-center py-6 sm:py-10 w-full max-w-5xl mx-auto overflow-x-hidden font-sans">
      {/* ==================================================================== */}
      {/* LOGGED-OUT CLEAN HERO — ONLY IMPORTANT 3D ACTION BUTTONS             */}
      {/* ==================================================================== */}
      {!currentUser && (
        <section className="rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="grid grid-cols-1 lg:grid-cols-12">
            {/* Left Core Hero */}
            <div className="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-center gap-6">
              <div className="space-y-3">
                {referralSponsor ? (
                  <p className="text-xs sm:text-sm font-bold text-[#388e3c]">
                    Referral Verified · Sponsor: {referralSponsor.sponsorName} ({referralSponsor.sponsorId})
                  </p>
                ) : (
                  <p className="text-xs sm:text-sm font-bold text-[#2874f0]">
                    Official Gaming &amp; Earning Portal
                  </p>
                )}

                <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-slate-900 leading-[1.12] [text-wrap:balance]">
                  Earning System Platform
                </h1>

                <p className="text-sm sm:text-base text-slate-600 max-w-lg leading-relaxed">
                  फ्री गेमिंग व लाइव वॉइस रूम से शुरुआत करें, या ₹10+ प्लान के साथ अपनी कमाई और डिजिटल ID कार्ड सक्रिय करें।
                </p>
              </div>

              {/* Essential 3D Buttons Only */}
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => goToRegister('gamer')}
                  className="fk-btn-orange min-h-[48px] px-6 py-3 rounded-xl text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <UserPlus className="w-4 h-4 shrink-0" />
                  <span>Create Account</span>
                  <ArrowRight className="w-4 h-4 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => onOpenLogin?.()}
                  className="fk-btn-blue min-h-[48px] px-6 py-3 rounded-xl text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <LogIn className="w-4 h-4 shrink-0" />
                  <span>Member Login</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (isAdmin) onSelectTab('admin');
                    else onOpenAdminLogin?.();
                  }}
                  className="btn-3d-navy min-h-[48px] px-5 py-3 rounded-xl text-sm inline-flex items-center justify-center gap-2 whitespace-nowrap"
                >
                  <Settings className="w-4 h-4 text-[#fb641b] shrink-0" />
                  <span>{isAdmin ? 'Admin Panel' : 'Admin Login'}</span>
                </button>
              </div>
            </div>

            {/* Right Focused Entry Paths (3D Tactile Buttons) */}
            <div className="lg:col-span-5 bg-gradient-to-br from-[#2874f0] via-[#1d5ed6] to-[#1241a3] text-white p-6 sm:p-8 flex flex-col justify-between gap-4">
              <div className="space-y-1">
                <p className="text-xs font-semibold text-blue-100">Quick Start</p>
                <h2 className="font-display text-lg sm:text-xl font-bold text-white">
                  अपना अकाउंट चुनें
                </h2>
              </div>

              <div className="space-y-3">
                <button
                  type="button"
                  onClick={() => goToRegister('gamer')}
                  className="btn-3d-gold w-full text-left p-4 rounded-xl flex items-center justify-between gap-3"
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-[11px] font-extrabold text-slate-800">01 · ₹0 Free Entry</p>
                    <h3 className="text-sm sm:text-base font-extrabold text-slate-900 truncate">
                      Free Gaming &amp; Voice Club
                    </h3>
                    <p className="text-xs font-medium text-slate-700 truncate">
                      16+ गेम्स, लाइव वॉइस रूम व रिवॉर्ड्स
                    </p>
                  </div>
                  <ArrowRight className="w-4 h-4 text-slate-900 shrink-0" />
                </button>

                <button
                  type="button"
                  onClick={() => goToRegister('business')}
                  className="btn-3d-emerald w-full text-left p-4 rounded-xl flex items-center justify-between gap-3"
                >
                  <div className="space-y-0.5 min-w-0">
                    <p className="text-[11px] font-bold text-emerald-100">02 · ₹10+ Verified Plan</p>
                    <h3 className="text-sm sm:text-base font-extrabold text-white truncate">
                      Earning Member Account
                    </h3>
                    <p className="text-xs text-emerald-50 truncate">
                      10 प्लान्स, डिजिटल ID व सीधा UPI पेआउट
                    </p>
                  </div>
                  <ArrowRight className="w-4 h-4 text-white shrink-0" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setServicesModalOpen(true)}
                className="btn-3d w-full min-h-[42px] px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 border border-white/30 border-b-blue-950/50 text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Zap className="w-3.5 h-3.5 text-[#ffe500]" />
                <span>View All 10 Earning Plans</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* ==================================================================== */}
      {/* LOGGED-IN USER CLEAN PORTAL — ONLY IMPORTANT 3D ACTION BUTTONS       */}
      {/* ==================================================================== */}
      {currentUser && isGamer && (
        <section className="rounded-2xl overflow-hidden border border-indigo-200 shadow-sm bg-white">
          <div className="bg-gradient-to-r from-[#2874f0] via-[#1d5ed6] to-[#1241a3] text-white p-6 sm:p-10 space-y-5">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#ffe500] tabular-nums">
                Free Gaming Player · ID: {currentUser.userId} · Coins: {(currentUser.coins || 0).toLocaleString()}
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold leading-tight">
                नमस्ते {currentUser.fullName.split(' ')[0]}! आपका Gaming Portal तैयार है
              </h1>
              <p className="text-sm text-blue-100 max-w-2xl leading-relaxed">
                गेम्स व वॉइस रूम खेलें या अपनी इसी ID ({currentUser.userId}) से ₹10+ Earning Plan सक्रिय करें।
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onSelectTab('gaming-room')}
                className="fk-btn-orange min-h-[46px] px-5 py-2.5 rounded-xl text-xs sm:text-sm inline-flex items-center gap-2 whitespace-nowrap"
              >
                <Gamepad2 className="w-4 h-4 shrink-0" />
                <span>Open Gaming Room</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => (onOpenKnowIncome ? onOpenKnowIncome() : onSelectTab('dashboard'))}
                className="btn-3d-gold min-h-[46px] px-5 py-2.5 rounded-xl text-xs sm:text-sm inline-flex items-center gap-2 whitespace-nowrap"
              >
                <Coins className="w-4 h-4 shrink-0" />
                <span>Upgrade Same ID (₹10+)</span>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => onSelectTab('admin')}
                  className="btn-3d-navy min-h-[46px] px-4 py-2.5 rounded-xl text-xs sm:text-sm inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Settings className="w-4 h-4 text-[#fb641b] shrink-0" />
                  <span>Admin Panel</span>
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {currentUser && !isGamer && (
        <section className="rounded-2xl overflow-hidden border border-slate-200 shadow-sm bg-white">
          <div className={`bg-gradient-to-r ${planTheme.heroGradient} text-white p-6 sm:p-10 space-y-5`}>
            <div className="space-y-2">
              <p className="text-xs font-semibold text-[#ffe500] tabular-nums">
                {planTheme.tierBadge} · ID: {currentUser.userId} · Wallet: ₹{currentUser.balance}
              </p>
              <h1 className="font-display text-2xl sm:text-3xl font-extrabold leading-tight">
                {planTheme.headline}
              </h1>
              <p className="text-sm text-white/90 max-w-2xl leading-relaxed">
                {planTheme.hindiSubtitle}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => onSelectTab('dashboard')}
                className="fk-btn-orange min-h-[46px] px-5 py-2.5 rounded-xl text-xs sm:text-sm inline-flex items-center gap-2 whitespace-nowrap"
              >
                <Briefcase className="w-4 h-4 shrink-0" />
                <span>My {currentUser.chosenServiceCode || 'EMO'} Dashboard</span>
                <ArrowRight className="w-4 h-4 shrink-0" />
              </button>

              <button
                type="button"
                onClick={() => onSelectTab('gaming-room')}
                className="btn-3d-navy min-h-[46px] px-5 py-2.5 rounded-xl text-xs sm:text-sm inline-flex items-center gap-2 whitespace-nowrap"
              >
                <Gamepad2 className="w-4 h-4 text-[#2874f0] shrink-0" />
                <span>Gaming Room</span>
              </button>

              {isAdmin && (
                <button
                  type="button"
                  onClick={() => onSelectTab('admin')}
                  className="btn-3d-gold min-h-[46px] px-4 py-2.5 rounded-xl text-xs sm:text-sm inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <Settings className="w-4 h-4 shrink-0" />
                  <span>Admin Panel</span>
                </button>
              )}
            </div>
          </div>
        </section>
      )}

      {/* Calculator Popup Modal */}
      {calculatorModalOpen && (
        <div className="fixed inset-0 z-[95] bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 animate-fadeIn">
          <div className="max-w-md w-full rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden flex flex-col">
            <div className="bg-[#2874f0] text-white p-4 sm:p-5 flex items-center justify-between">
              <div>
                <span className="text-xs font-semibold text-blue-100 block">Income Estimator</span>
                <h3 className="text-base font-bold">संभावित मासिक कमाई कैलकुलेटर</h3>
              </div>
              <button
                type="button"
                onClick={() => setCalculatorModalOpen(false)}
                className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer"
                aria-label="Close calculator"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 sm:p-5 space-y-4 text-slate-900">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1.5">प्लान टियर चुनें:</label>
                <div className="grid grid-cols-4 gap-2">
                  {[10, 50, 100, 300].map(fee => (
                    <button
                      key={fee}
                      type="button"
                      onClick={() => setCalcTier(fee)}
                      className={`min-h-[40px] rounded-lg text-xs font-bold border cursor-pointer ${
                        calcTier === fee
                          ? 'bg-[#2874f0] text-white border-[#2874f0]'
                          : 'bg-white text-slate-800 border-slate-300 hover:border-[#2874f0]'
                      }`}
                    >
                      ₹{fee}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <div className="flex justify-between text-xs font-semibold mb-1.5">
                  <span>डायरेक्ट रेफरल्स:</span>
                  <span className="text-[#2874f0] tabular-nums">{calcReferrals} Members</span>
                </div>
                <input
                  type="range"
                  min="2"
                  max="50"
                  step="1"
                  value={calcReferrals}
                  onChange={e => setCalcReferrals(Number(e.target.value))}
                  className="w-full accent-[#2874f0] cursor-pointer"
                />
              </div>
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 space-y-1">
                <p className="text-xs font-semibold text-slate-500">अनुमानित मासिक कमाई</p>
                <p className="text-2xl font-extrabold text-slate-900 tabular-nums">
                  ₹{Math.round(totalProjected).toLocaleString('en-IN')}
                </p>
                <div className="flex justify-between text-xs text-slate-600 pt-1.5 border-t border-slate-200">
                  <span>डायरेक्ट बोनस: <strong className="text-[#388e3c]">₹{Math.round(estimatedDirectReward)}</strong></span>
                  <span className="tabular-nums">~₹{Math.round(totalProjected / 30)}/दिन</span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCalculatorModalOpen(false);
                  if (currentUser) onOpenKnowIncome?.();
                  else onSelectServiceForRegistration('EMO', calcTier);
                }}
                className="w-full min-h-[44px] py-2.5 rounded-xl bg-[#fb641b] hover:bg-[#e8550f] text-white font-bold text-sm cursor-pointer"
              >
                {currentUser ? 'Same ID से अपग्रेड खोलें' : `₹${calcTier} प्लान से अभी जुड़ें`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* System Menu / More Popup */}
      <MoreOptionsPopupModal
        isOpen={moreModalOpen}
        onClose={() => setMoreModalOpen(false)}
        title="System Menu · More"
        subtitle="सभी अतिरिक्त सेवाएं, प्लान्स, गेमिंग व सहायता केंद्र"
        items={moreItems}
      />

      <ServicesPopUpModal
        isOpen={servicesModalOpen}
        onClose={() => setServicesModalOpen(false)}
        currentUser={currentUser}
        onSelectServiceForRegistration={(code, fee) => {
          if (onSelectServiceCode) onSelectServiceCode(code);
          onSelectServiceForRegistration(code, fee);
          onSelectTab('register');
        }}
        onSelectServiceCode={onSelectServiceCode}
      />

      <HelplineModal
        isOpen={helplineModalOpen}
        onClose={() => setHelplineModalOpen(false)}
        settings={settings}
      />

      <HomeSliderPopupModal
        photos={sliderPhotos}
        isOpen={sliderPopupOpen}
        onClose={() => setSliderPopupOpen(false)}
      />

      <AboutUsModal
        isOpen={aboutUsOpen}
        onClose={() => setAboutUsOpen(false)}
        settings={settings}
      />

      <ContactUsModal
        isOpen={contactUsOpen}
        onClose={() => setContactUsOpen(false)}
        settings={settings}
        currentUser={currentUser}
      />

      <FaqModal
        isOpen={faqOpen}
        onClose={() => setFaqOpen(false)}
      />

      <PrivacyTermsModal
        isOpen={privacyTermsOpen}
        onClose={() => setPrivacyTermsOpen(false)}
        initialTab={privacyTab}
      />
    </div>
  );
};
