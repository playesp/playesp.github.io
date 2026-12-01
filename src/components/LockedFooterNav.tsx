import React from 'react';
import {
  Home,
  Layers,
  Gamepad2,
  Camera,
  MessageCircle,
  User,
  Sparkles,
  Radio,
  ShieldCheck,
} from 'lucide-react';
import type { UserProfile } from '../types/index.ts';

export type GamingSubTabType =
  | 'games'
  | 'voice_room'
  | 'recharge_convert'
  | 'clan_friends'
  | 'rewards_tasks';

interface LockedFooterNavProps {
  currentTab: string;
  gamingSubTab: GamingSubTabType;
  currentUser: UserProfile | null;
  isAdmin: boolean;
  onSelectTab: (tab: string) => void;
  onOpenMeMenu: () => void;
}

interface NavItemDef {
  id: string;
  label: string;
  subBadge?: string;
  icon: React.ComponentType<{ className?: string }>;
  isActive: boolean;
  badgeText?: string;
  showDot?: boolean;
  glowGradient: string;
  auraBg: string;
  shadowClass: string;
  textActiveClass: string;
  dotBgClass: string;
  onClick: () => void;
}

export const LockedFooterNav: React.FC<LockedFooterNavProps> = ({
  currentTab,
  gamingSubTab,
  currentUser,
  isAdmin,
  onSelectTab,
  onOpenMeMenu,
}) => {
  // Logged-in clean 5-tab bar matching screenshot (Games | Rooms | Chats | Moments | Me)
  if (currentUser) {
    const loggedInItems: NavItemDef[] = [
      {
        id: 'games',
        label: 'Games',
        icon: Gamepad2,
        isActive:
          currentTab === 'gaming-room' &&
          (gamingSubTab === 'games' ||
            gamingSubTab === 'recharge_convert' ||
            gamingSubTab === 'rewards_tasks'),
        glowGradient: 'from-[#38a1ff] to-[#2574f0]',
        auraBg: 'bg-sky-300',
        shadowClass: 'shadow-xs',
        textActiveClass: 'text-[#2b8cff]',
        dotBgClass: 'bg-[#2b8cff]',
        onClick: () => onSelectTab('gaming-room'),
      },
      {
        id: 'rooms',
        label: 'Rooms',
        icon: Radio,
        isActive:
          currentTab === 'gaming-room' &&
          (gamingSubTab === 'voice_room' || gamingSubTab === 'clan_friends'),
        glowGradient: 'from-[#38a1ff] to-[#2574f0]',
        auraBg: 'bg-sky-300',
        shadowClass: 'shadow-xs',
        textActiveClass: 'text-[#2b8cff]',
        dotBgClass: 'bg-[#2b8cff]',
        onClick: () => onSelectTab('gaming-voice'),
      },
      {
        id: 'chats',
        label: 'Chats',
        icon: MessageCircle,
        isActive: currentTab === 'chat-club',
        badgeText: currentTab !== 'chat-club' ? '1' : undefined,
        glowGradient: 'from-[#38a1ff] to-[#2574f0]',
        auraBg: 'bg-sky-300',
        shadowClass: 'shadow-xs',
        textActiveClass: 'text-[#2b8cff]',
        dotBgClass: 'bg-[#2b8cff]',
        onClick: () => onSelectTab('chat-club'),
      },
      {
        id: 'moments',
        label: 'Moments',
        icon: Camera,
        isActive: currentTab === 'moments',
        glowGradient: 'from-[#38a1ff] to-[#2574f0]',
        auraBg: 'bg-sky-300',
        shadowClass: 'shadow-xs',
        textActiveClass: 'text-[#2b8cff]',
        dotBgClass: 'bg-[#2b8cff]',
        onClick: () => onSelectTab('moments'),
      },
      {
        id: 'me',
        label: currentTab === 'admin' ? 'Admin' : 'Me',
        icon: currentTab === 'admin' ? ShieldCheck : User,
        isActive:
          currentTab === 'me' ||
          currentTab === 'admin' ||
          currentTab === 'dashboard' ||
          currentTab === 'services' ||
          currentTab === 'service-detail' ||
          currentTab === 'nwi',
        showDot: currentTab !== 'me' && currentTab !== 'admin',
        glowGradient: 'from-[#38a1ff] to-[#2574f0]',
        auraBg: 'bg-sky-300',
        shadowClass: 'shadow-xs',
        textActiveClass: 'text-[#2b8cff]',
        dotBgClass: 'bg-[#2b8cff]',
        onClick: () => {
          if (isAdmin && currentTab === 'admin') {
            onSelectTab('admin');
          } else {
            onOpenMeMenu();
          }
        },
      },
    ];

    return (
      <nav
        aria-label="Global Navigation Footer"
        className="fixed bottom-0 left-0 right-0 z-40 h-[56px] sm:h-[62px] bg-white border-t border-slate-100 shadow-[0_-2px_10px_rgba(15,23,42,0.04)]"
      >
        <div className="max-w-[460px] sm:max-w-[580px] md:max-w-[700px] lg:max-w-[780px] h-full mx-auto px-2 grid grid-cols-5 items-center md:border-x md:border-slate-100">
          {loggedInItems.map((item) => {
            const IconComponent = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                aria-current={item.isActive ? 'page' : undefined}
                className="relative flex flex-col items-center justify-center h-full cursor-pointer group focus:outline-none select-none"
              >
                <div className="relative flex items-center justify-center">
                  <div
                    className={`w-9 h-7 rounded-xl flex items-center justify-center transition-all duration-150 ${
                      item.isActive
                        ? 'bg-[#2b8cff] text-white shadow-[0_2px_8px_rgba(43,140,255,0.35)]'
                        : 'bg-slate-200/75 text-slate-400 group-hover:bg-slate-300/70 group-hover:text-slate-600'
                    }`}
                  >
                    <IconComponent className="w-[18px] h-[18px] stroke-[2.2]" />
                  </div>

                  {item.badgeText && (
                    <span className="absolute -top-1.5 -right-2 min-w-[16px] h-[16px] px-1 rounded-full bg-[#ff4d4f] text-white text-[9.5px] font-black flex items-center justify-center border border-white tabular-nums leading-none">
                      {item.badgeText}
                    </span>
                  )}

                  {item.showDot && (
                    <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-[#ff4d4f] border border-white" />
                  )}
                </div>

                <span
                  className={`text-[10.5px] mt-1 leading-none whitespace-nowrap ${
                    item.isActive ? 'font-bold text-[#2b8cff]' : 'font-medium text-slate-500'
                  }`}
                >
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>
    );
  }

  // Logged-out visitor navigation (Marketplace / Registration access)
  const visitorItems: NavItemDef[] = [
    {
      id: 'home',
      label: 'Home',
      icon: Home,
      isActive: currentTab === 'home' || currentTab === 'nwi',
      glowGradient: 'from-[#2874f0] via-blue-600 to-indigo-600',
      auraBg: 'bg-blue-400',
      shadowClass: 'shadow-[0_0_24px_rgba(40,116,240,0.75),0_8px_18px_rgba(37,99,235,0.5)]',
      textActiveClass: 'text-[#2874f0]',
      dotBgClass: 'bg-[#2874f0]',
      onClick: () => onSelectTab('home'),
    },
    {
      id: 'services',
      label: 'Services',
      icon: Layers,
      isActive: currentTab === 'services' || currentTab === 'service-detail',
      glowGradient: 'from-indigo-500 via-violet-600 to-purple-600',
      auraBg: 'bg-indigo-400',
      shadowClass: 'shadow-[0_0_24px_rgba(99,102,241,0.75),0_8px_18px_rgba(79,70,229,0.5)]',
      textActiveClass: 'text-indigo-700',
      dotBgClass: 'bg-indigo-600',
      onClick: () => onSelectTab('services'),
    },
    {
      id: 'gaming',
      label: 'Gaming',
      icon: Gamepad2,
      isActive: currentTab === 'gaming-room',
      glowGradient: 'from-[#fb641b] via-orange-500 to-amber-500',
      auraBg: 'bg-orange-400',
      shadowClass: 'shadow-[0_0_24px_rgba(251,100,27,0.75),0_8px_18px_rgba(234,88,12,0.5)]',
      textActiveClass: 'text-[#fb641b]',
      dotBgClass: 'bg-[#fb641b]',
      onClick: () => onSelectTab('gaming-room'),
    },
    {
      id: 'moments',
      label: 'Moments',
      icon: Camera,
      isActive: currentTab === 'moments',
      glowGradient: 'from-pink-500 via-rose-500 to-fuchsia-600',
      auraBg: 'bg-rose-400',
      shadowClass: 'shadow-[0_0_24px_rgba(244,63,94,0.75),0_8px_18px_rgba(225,29,72,0.5)]',
      textActiveClass: 'text-rose-600',
      dotBgClass: 'bg-rose-600',
      onClick: () => onSelectTab('moments'),
    },
    {
      id: 'chats',
      label: 'Chats',
      icon: MessageCircle,
      isActive: currentTab === 'chat-club',
      glowGradient: 'from-cyan-500 via-teal-500 to-emerald-500',
      auraBg: 'bg-cyan-400',
      shadowClass: 'shadow-[0_0_24px_rgba(6,182,212,0.75),0_8px_18px_rgba(13,148,136,0.5)]',
      textActiveClass: 'text-teal-700',
      dotBgClass: 'bg-teal-600',
      onClick: () => onSelectTab('chat-club'),
    },
    {
      id: 'account',
      label: 'Join ₹10',
      icon: Sparkles,
      isActive: currentTab === 'register' || currentTab === 'admin',
      glowGradient: 'from-[#fb641b] via-amber-500 to-yellow-500',
      auraBg: 'bg-emerald-400',
      shadowClass: 'shadow-[0_0_24px_rgba(16,185,129,0.75),0_8px_18px_rgba(5,150,105,0.5)]',
      textActiveClass: 'text-[#fb641b]',
      dotBgClass: 'bg-[#fb641b]',
      onClick: () => onSelectTab('register'),
    },
  ];

  return (
    <nav
      aria-label="Locked Global Navigation Footer"
      className="fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/90 shadow-[0_-8px_28px_rgba(15,23,42,0.12)] safe-area-bottom"
    >
      <div className="max-w-3xl mx-auto px-1 sm:px-4 pt-1 pb-1.5 grid grid-cols-6 items-end gap-0.5 sm:gap-2">
        {visitorItems.map((item) => {
          const IconComponent = item.icon;
          if (item.isActive) {
            return (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                aria-current="page"
                className="relative w-full min-w-0 flex flex-col items-center justify-end pb-0.5 cursor-pointer group focus:outline-none"
              >
                <div className="relative -translate-y-2 min-[380px]:-translate-y-2.5 sm:-translate-y-3 transition-transform duration-200 group-hover:scale-105">
                  <span
                    className={`absolute -inset-1 sm:-inset-1.5 rounded-2xl ${item.auraBg} blur-md opacity-70 animate-pulse pointer-events-none`}
                  />
                  <div
                    className={`relative w-10 h-10 min-[380px]:w-11 min-[380px]:h-11 sm:w-13 sm:h-13 rounded-xl sm:rounded-2xl bg-gradient-to-br ${item.glowGradient} text-white ring-[2.5px] sm:ring-[3px] ring-white ${item.shadowClass} flex items-center justify-center transition-all`}
                  >
                    <IconComponent className="w-5 h-5 min-[380px]:w-6 min-[380px]:h-6 sm:w-7 sm:h-7 stroke-[2.4] drop-shadow-sm" />
                  </div>
                </div>

                <span
                  className={`-mt-1 sm:-mt-1.5 text-[10px] min-[380px]:text-[11px] font-black leading-none tracking-tight truncate max-w-full px-0.5 whitespace-nowrap ${item.textActiveClass}`}
                >
                  {item.label}
                </span>
                <span className={`mt-1 w-3.5 sm:w-4 h-1 rounded-full ${item.dotBgClass} shadow-xs`} />
              </button>
            );
          }

          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="w-full min-w-0 flex flex-col items-center justify-end py-1 sm:py-1.5 px-0.5 text-slate-500 hover:text-slate-900 transition-all cursor-pointer group focus:outline-none"
            >
              <div className="w-7 h-7 min-[380px]:w-8 min-[380px]:h-8 rounded-xl flex items-center justify-center group-hover:bg-slate-100 transition">
                <IconComponent className="w-[18px] h-[18px] min-[380px]:w-5 min-[380px]:h-5 stroke-[1.9]" />
              </div>
              <span className="text-[9.5px] min-[380px]:text-[10.5px] font-semibold mt-0.5 leading-none truncate max-w-full px-0.5 whitespace-nowrap">
                {item.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
