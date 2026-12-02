import React, { useState, useEffect, useRef } from 'react';
import {
  Briefcase,
  Gamepad2,
  CheckCircle2,
  X,
  UserCheck,
  Lock,
  Copy,
  Check,
  Upload,
  Eye,
  EyeOff,
} from 'lucide-react';
import type { UserProfile } from '../types/index.ts';
import { api } from '../services/api.ts';
import { showToast } from '../services/toast.ts';

interface PostLoginProfileModalProps {
  isOpen: boolean;
  user: UserProfile | null;
  onClose: () => void;
  onUpdated: (updatedUser: UserProfile, goToTab?: 'dashboard' | 'gaming-room') => void;
}

const AVATAR_PRESET_SEEDS = [
  { id: 'ace', label: 'Ace', url: 'https://api.dicebear.com/7.x/avataaars/svg?seed=ESPAce' },
  { id: 'nova', label: 'Nova', url: 'https://api.dicebear.com/7.x/avataaars/svg?seed=ESPNova' },
  { id: 'royal', label: 'Royal', url: 'https://api.dicebear.com/7.x/avataaars/svg?seed=ESPRoyal' },
  { id: 'blossom', label: 'Star', url: 'https://api.dicebear.com/7.x/avataaars/svg?seed=ESPStar' },
  { id: 'cyber', label: 'Arena', url: 'https://api.dicebear.com/7.x/bottts/svg?seed=ESPArena' },
  { id: 'partner', label: 'Leader', url: 'https://api.dicebear.com/7.x/avataaars/svg?seed=ESPLeader' },
];

export const PostLoginProfileModal: React.FC<PostLoginProfileModalProps> = ({
  isOpen,
  user,
  onClose,
  onUpdated,
}) => {
  const [selectedType, setSelectedType] = useState<'business' | 'gamer'>('business');
  const [fullName, setFullName] = useState('');
  const [avatar, setAvatar] = useState('');
  const [gender, setGender] = useState('male');
  const [location, setLocation] = useState('');
  const [bio, setBio] = useState('');
  const [payoutUpiId, setPayoutUpiId] = useState('');
  const [showPhone, setShowPhone] = useState(false);
  const [showEmail, setShowEmail] = useState(false);
  const [showAddress, setShowAddress] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (user && isOpen) {
      setSelectedType(user.accountType === 'gamer' ? 'gamer' : 'business');
      setFullName(user.fullName || '');
      setAvatar(
        user.avatar ||
          `https://api.dicebear.com/7.x/avataaars/svg?seed=${encodeURIComponent(user.username || user.userId)}`
      );
      setGender(user.gender || 'male');
      setLocation(user.location || '');
      setBio(user.bio || '');
      setPayoutUpiId(user.payoutUpiId || user.paymentAddress || '');
      setShowPhone(Boolean(user.privacySettings?.showPhone));
      setShowEmail(Boolean(user.privacySettings?.showEmail));
      setShowAddress(Boolean(user.privacySettings?.showAddress));
      setCopiedKey(null);
    }
  }, [user, isOpen]);

  if (!isOpen || !user) return null;

  const permanentRoomId = user.personalRoomId || user.roomAddress || '10001';
  const permanentGamingId =
    user.gamingId || `ESPGT${(user.userId || '').replace(/[^a-zA-Z0-9]/g, '').slice(-4) || '01'}`;
  const permanentUsername =
    user.username || user.userId.toLowerCase().replace(/[^a-z0-9]/g, '');

  const handleCopyLocked = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // clipboard blocked fallback
    }
    setCopiedKey(key);
    showToast(`${key} कॉपी हो गया: ${value}`, 'success');
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const handleAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      showToast('फोटो का साइज 2MB से कम रखें।', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setAvatar(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fullName.trim()) {
      showToast('कृपया अपना प्रोफ़ाइल नाम दर्ज करें।', 'error');
      return;
    }
    setSaving(true);
    try {
      const cleanUpi = payoutUpiId.trim();
      const updated = await api.updateUserProfile(user.userId, {
        fullName: fullName.trim(),
        avatar: avatar || user.avatar,
        gender,
        location: location.trim(),
        bio: bio.trim(),
        payoutUpiId: cleanUpi,
        paymentAddress: cleanUpi || user.paymentAddress,
        accountType: selectedType,
        privacySettings: {
          showPhone,
          showEmail,
          showAddress,
        },
        profileSetupCompleted: true,
      });
      showToast(
        `प्रोफाइल सेव हो गई! सक्रिय मोड: ${
          selectedType === 'gamer' ? 'Gaming & Voice Club' : 'Business & Earning'
        }`,
        'success'
      );
      onUpdated(updated, selectedType === 'gamer' ? 'gaming-room' : 'dashboard');
    } catch (err: any) {
      showToast(err?.message || 'प्रोफाइल सेव करने में समस्या आई', 'error');
    } finally {
      setSaving(false);
    }
  };

  const lockedIdentities = [
    { key: 'User ID', val: user.userId },
    { key: 'Gaming ID', val: permanentGamingId },
    { key: 'Room ID', val: `#${permanentRoomId}`, copyVal: permanentRoomId },
    { key: 'Username', val: `@${permanentUsername}`, copyVal: `@${permanentUsername}` },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/65 backdrop-blur-xs p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Fixed Profile Setup"
    >
      <div className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden text-slate-900 max-h-[92vh] flex flex-col">
        {/* Top Brand Bar */}
        <div className="bg-[#2874f0] px-5 py-4 text-white flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <UserCheck className="w-5 h-5 text-[#ffe500]" />
            </div>
            <div className="min-w-0">
              <h3 className="font-bold text-base sm:text-lg leading-tight truncate">
                Fixed Profile Setup
              </h3>
              <p className="text-xs text-blue-100 truncate">
                स्थायी ID वेरिफाइड हैं · अपनी प्रोफाइल व प्राइवेसी सेट करें
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile setup"
            className="w-11 h-11 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <form onSubmit={handleSave} className="p-4 sm:p-6 space-y-5 overflow-y-auto">
          {/* Section 1: Permanently Locked Identity Card */}
          <section className="rounded-xl bg-slate-50 border border-slate-200 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-200">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-900">
                <Lock className="w-4 h-4 text-[#2874f0]" />
                <span>Permanently Locked Fixed Identity</span>
              </div>
              <span className="text-[11px] font-medium text-slate-500">
                Sponsor: <strong className="text-slate-800">{user.sponsorName}</strong> · {user.sponsorId}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {lockedIdentities.map((item) => {
                const rawCopy = item.copyVal || item.val;
                const isCopied = copiedKey === item.key;
                return (
                  <div
                    key={item.key}
                    className="bg-white border border-slate-200 rounded-lg px-3 py-2 flex items-center justify-between gap-1.5 min-w-0"
                  >
                    <div className="min-w-0">
                      <span className="text-[11px] font-medium text-slate-500 block">{item.key}</span>
                      <span className="font-mono font-bold text-xs text-slate-900 truncate block select-all">
                        {item.val}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleCopyLocked(item.key, rawCopy)}
                      aria-label={`Copy ${item.key}`}
                      className="w-9 h-9 rounded-lg hover:bg-blue-50 text-[#2874f0] flex items-center justify-center shrink-0 cursor-pointer"
                    >
                      {isCopied ? <Check className="w-3.5 h-3.5 text-[#388e3c]" /> : <Copy className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Section 2: Active Mode Selector */}
          <section className="space-y-2">
            <label className="text-xs font-bold text-slate-800 block">
              1. Active Account Mode चुनें
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setSelectedType('business')}
                className={`min-h-[72px] p-3.5 rounded-xl border-2 text-left transition cursor-pointer flex items-start gap-3 ${
                  selectedType === 'business'
                    ? 'border-[#2874f0] bg-[#f5f8ff]'
                    : 'border-slate-200 bg-white hover:border-blue-300'
                }`}
              >
                <div className="w-10 h-10 rounded-lg bg-[#2874f0]/10 text-[#2874f0] flex items-center justify-center shrink-0">
                  <Briefcase className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-900">Business &amp; Earning</span>
                    {selectedType === 'business' && <CheckCircle2 className="w-4 h-4 text-[#2874f0] shrink-0" />}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                    10 अर्निंग प्लान, NWI टीम, SWI ऐप और UPI विथड्रॉल।
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setSelectedType('gamer')}
                className={`min-h-[72px] p-3.5 rounded-xl border-2 text-left transition cursor-pointer flex items-start gap-3 ${
                  selectedType === 'gamer'
                    ? 'border-[#fb641b] bg-orange-50/70'
                    : 'border-slate-200 bg-white hover:border-orange-300'
                }`}
              >
                <div className="w-10 h-10 rounded-lg bg-[#fb641b]/15 text-[#fb641b] flex items-center justify-center shrink-0">
                  <Gamepad2 className="w-5 h-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-slate-900">Gaming &amp; Voice Club</span>
                    {selectedType === 'gamer' && <CheckCircle2 className="w-4 h-4 text-[#fb641b] shrink-0" />}
                  </div>
                  <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                    वॉइस स्टेज, गेम्स, लकी स्पिन, VIP फ्रेम्स और कॉइन्स।
                  </p>
                </div>
              </button>
            </div>
          </section>

          {/* Section 3: Avatar & Basic Identity */}
          <section className="space-y-3">
            <label className="text-xs font-bold text-slate-800 block">
              2. Avatar &amp; Display Details
            </label>
            <div className="flex flex-wrap items-center gap-3">
              <img
                src={avatar}
                alt={fullName || user.fullName}
                className="w-14 h-14 rounded-full object-cover border-2 border-[#2874f0] bg-slate-100 shrink-0"
              />
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[200px]">
                {AVATAR_PRESET_SEEDS.map((preset) => {
                  const active = avatar === preset.url;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setAvatar(preset.url)}
                      aria-label={`Select ${preset.label} avatar`}
                      className={`w-11 h-11 rounded-full overflow-hidden border-2 transition cursor-pointer bg-slate-50 ${
                        active ? 'border-[#2874f0] scale-105' : 'border-slate-200 hover:border-slate-400'
                      }`}
                    >
                      <img src={preset.url} alt={preset.label} className="w-full h-full object-cover" />
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="min-h-[44px] px-3 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5 text-[#2874f0]" />
                  <span>Upload</span>
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handleAvatarUpload}
                  className="hidden"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Display Name *
                </label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-lg px-3.5 py-2 text-sm text-slate-900 outline-none"
                  required
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Gender
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: 'male', label: 'Male' },
                    { id: 'female', label: 'Female' },
                    { id: 'other', label: 'Other' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setGender(opt.id)}
                      className={`min-h-[44px] rounded-lg border text-xs font-semibold cursor-pointer transition ${
                        gender === opt.id
                          ? 'bg-[#2874f0] text-white border-[#2874f0]'
                          : 'bg-slate-50 text-slate-700 border-slate-300 hover:bg-slate-100'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  City / Region
                </label>
                <input
                  type="text"
                  maxLength={60}
                  value={location}
                  onChange={(e) => setLocation(e.target.value)}
                  placeholder="जैसे: Patna, Bihar · India"
                  className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-lg px-3.5 py-2 text-sm text-slate-900 outline-none"
                />
              </div>

              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1">
                  Payout UPI ID
                </label>
                <input
                  type="text"
                  value={payoutUpiId}
                  onChange={(e) => setPayoutUpiId(e.target.value)}
                  placeholder="example@upi"
                  className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-lg px-3.5 py-2 text-sm text-slate-900 outline-none"
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700 block mb-1">
                Profile Bio / Signature
              </label>
              <input
                type="text"
                maxLength={140}
                value={bio}
                onChange={(e) => setBio(e.target.value)}
                placeholder="जैसे: ESP Verified Member & Gaming Challenger"
                className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-lg px-3.5 py-2 text-sm text-slate-900 outline-none"
              />
            </div>
          </section>

          {/* Section 4: Public Privacy Controls */}
          <section className="rounded-xl bg-slate-50 border border-slate-200 p-3.5 space-y-2">
            <div className="text-xs font-bold text-slate-800">
              3. Public Profile Privacy (डिफ़ॉल्ट रूप से सुरक्षित छिपा हुआ)
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              {[
                { label: 'Show Phone', val: showPhone, toggle: () => setShowPhone((v) => !v) },
                { label: 'Show Email', val: showEmail, toggle: () => setShowEmail((v) => !v) },
                { label: 'Show Address', val: showAddress, toggle: () => setShowAddress((v) => !v) },
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={item.toggle}
                  className={`min-h-[44px] px-3 py-2 rounded-lg border text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer transition ${
                    item.val
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  <span>{item.label}</span>
                  {item.val ? <Eye className="w-4 h-4 text-[#388e3c]" /> : <EyeOff className="w-4 h-4 text-slate-400" />}
                </button>
              ))}
            </div>
          </section>

          {/* Actions */}
          <div className="flex flex-col sm:flex-row gap-2.5 pt-2 border-t border-slate-200">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 min-h-[48px] bg-[#fb641b] hover:bg-[#e8550f] text-white py-3 px-4 rounded-xl font-bold text-sm cursor-pointer transition shadow-sm disabled:opacity-60"
            >
              {saving ? 'प्रोफाइल सेव हो रही है...' : 'Save Fixed Profile & Continue'}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="min-h-[48px] px-5 py-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-semibold text-xs cursor-pointer"
            >
              Skip for now
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
