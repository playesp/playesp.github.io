import React, { useState, useEffect } from 'react';
import {
  Lock,
  AlertCircle,
  X,
  Smartphone,
  Eye,
  EyeOff,
  KeyRound,
  Search,
  CheckCircle2,
  ArrowLeft,
  ArrowRight,
  Gamepad2,
  Briefcase,
  Monitor,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import type { UserProfile, UserSession } from '../types/index.ts';
import { api } from '../services/api.ts';

type ModalMode = 'login' | 'forget-id' | 'forget-password';

export interface LoginPanelProps {
  variant?: 'page' | 'modal';
  isActive?: boolean;
  onClose?: () => void;
  onBackToHome?: () => void;
  onLoginSuccess: (user: UserProfile, destination: 'platform' | 'gaming-room') => void;
  onSwitchToRegister: (mode: 'business' | 'gamer') => void;
  initialDestination?: 'platform' | 'gaming-room';
  initialIdentifier?: string;
}

export const LoginPanel: React.FC<LoginPanelProps> = ({
  variant = 'modal',
  isActive = true,
  onClose,
  onBackToHome,
  onLoginSuccess,
  onSwitchToRegister,
  initialDestination = 'platform',
  initialIdentifier = '',
}) => {
  const [mode, setMode] = useState<ModalMode>('login');
  const [selectedDestination, setSelectedDestination] = useState<'platform' | 'gaming-room'>(initialDestination);

  const [identifier, setIdentifier] = useState(initialIdentifier);
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [lookupInput, setLookupInput] = useState('');
  const [foundAccount, setFoundAccount] = useState<{
    userId: string;
    gamingId: string;
    fullName: string;
    accountType: string;
    chosenServiceCode: string;
    accounts?: Array<{
      userId: string;
      gamingId: string;
      fullName: string;
      accountType: string;
      chosenServiceCode: string;
    }>;
  } | null>(null);

  const [resetIdentifier, setResetIdentifier] = useState('');
  const [verifyPhone, setVerifyPhone] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [resetSuccessMsg, setResetSuccessMsg] = useState<string | null>(null);
  const [resetStep, setResetStep] = useState<'request' | 'verify'>('request');
  const [resetToken, setResetToken] = useState('');
  const [resetOtp, setResetOtp] = useState('');
  const [resetMaskedTarget, setResetMaskedTarget] = useState('');
  const [resetPreviewOtp, setResetPreviewOtp] = useState('');
  const [resetInfoMsg, setResetInfoMsg] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [deviceConflictSessions, setDeviceConflictSessions] = useState<UserSession[] | null>(null);
  const [deviceConflictMax, setDeviceConflictMax] = useState<number>(4);

  useEffect(() => {
    if (isActive) {
      setSelectedDestination(initialDestination);
      setErrorMsg(null);
      setDeviceConflictSessions(null);
      setMode('login');
      if (initialIdentifier) {
        setIdentifier(initialIdentifier);
        setPassword('');
      }
    }
  }, [isActive, initialDestination, initialIdentifier]);

  const switchMode = (nextMode: ModalMode) => {
    setMode(nextMode);
    setErrorMsg(null);
    setDeviceConflictSessions(null);
    setFoundAccount(null);
    setResetSuccessMsg(null);
    setResetStep('request');
    setResetOtp('');
    setResetToken('');
    setResetPreviewOtp('');
    setResetInfoMsg(null);
    if (nextMode === 'forget-password' && identifier && !resetIdentifier) {
      setResetIdentifier(identifier);
    }
  };

  const attemptLogin = async (opts?: { replaceSessionId?: string; replaceOldestDevice?: boolean }) => {
    const cleanId = identifier.trim();
    const cleanPass = password.trim();
    if (!cleanId || !cleanPass) {
      setErrorMsg('कृपया अपना @Username / User ID / मोबाइल / ईमेल और पासवर्ड दर्ज करें।');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const user = await api.login(cleanId, cleanPass, opts);
      setDeviceConflictSessions(null);
      onLoginSuccess(user, selectedDestination);
      onClose?.();
    } catch (err: any) {
      if (err?.code === 'DEVICE_LIMIT_REACHED' && Array.isArray(err.activeSessions)) {
        setDeviceConflictSessions(err.activeSessions);
        setDeviceConflictMax(err.maxDevices || 4);
        setErrorMsg(err.message || 'अधिकतम 4 डिवाइस लॉगिन सीमा पूरी हो चुकी है।');
      } else {
        setDeviceConflictSessions(null);
        setErrorMsg(err.message || 'लॉगिन असफल रहा। कृपया अपना आईडी/मोबाइल व पासवर्ड जांचें।');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await attemptLogin();
  };

  const handleForgetIdSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!lookupInput.trim()) {
      setErrorMsg('कृपया अपना रजिस्टर्ड मोबाइल नंबर या ईमेल दर्ज करें।');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    setFoundAccount(null);
    try {
      const data = await api.forgetId(lookupInput.trim());
      setFoundAccount(data);
    } catch (err: any) {
      setErrorMsg(err.message || 'इस विवरण से कोई खाता नहीं मिला।');
    } finally {
      setLoading(false);
    }
  };

  const handleRequestResetOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetIdentifier.trim() || !verifyPhone.trim()) {
      setErrorMsg('कृपया अपनी आईडी और रजिस्टर्ड मोबाइल नंबर या ईमेल दर्ज करें।');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    setResetSuccessMsg(null);
    setResetInfoMsg(null);
    try {
      const data = await api.requestResetOtp(resetIdentifier.trim(), verifyPhone.trim());
      setResetToken(data.resetToken);
      setResetMaskedTarget(data.maskedTarget || 'verified');
      setResetPreviewOtp(data.previewOtp || '');
      setResetInfoMsg(data.message);
      setResetStep('verify');
    } catch (err: any) {
      setErrorMsg(err?.message || 'OTP भेजने में समस्या आई। विवरण जांचें।');
    } finally {
      setLoading(false);
    }
  };

  const handleForgetPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetOtp.trim() || !/^\d{6}$/.test(resetOtp.trim())) {
      setErrorMsg('कृपया 6-अंकों का सत्यापन OTP दर्ज करें।');
      return;
    }
    if (!newPassword.trim() || newPassword.trim().length < 4) {
      setErrorMsg('नया पासवर्ड कम से कम 4 अक्षरों का होना चाहिए।');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    setResetSuccessMsg(null);
    try {
      const data = await api.verifyResetOtp({
        resetToken,
        identifier: resetIdentifier.trim(),
        verifyPhone: verifyPhone.trim(),
        otp: resetOtp.trim(),
        newPassword: newPassword.trim(),
      });
      setResetSuccessMsg(data.message || 'पासवर्ड सफलतापूर्वक बदल दिया गया है!');
      setIdentifier(data.userId);
      setPassword(newPassword.trim());
      setResetPreviewOtp('');
      setResetOtp('');
    } catch (err: any) {
      setErrorMsg(err?.message || 'OTP सत्यापन असफल रहा। कृपया कोड जांचें।');
    } finally {
      setLoading(false);
    }
  };

  const applyRecoveredIdAndLogin = (idToUse: string) => {
    setIdentifier(idToUse);
    setMode('login');
    setErrorMsg(null);
  };

  return (
    <div
      className={`bg-white rounded-2xl w-full relative overflow-hidden grid grid-cols-1 md:grid-cols-12 border border-slate-200 ${
        variant === 'page' ? 'max-w-4xl mx-auto shadow-sm' : 'max-w-3xl shadow-2xl my-auto'
      }`}
    >
      {variant === 'modal' && onClose && (
        <button
          type="button"
          onClick={onClose}
          aria-label="Close login popup"
          className="absolute right-3 top-3 z-20 w-10 h-10 rounded-full flex items-center justify-center text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition cursor-pointer"
        >
          <X className="w-5 h-5" />
        </button>
      )}

      {/* Left Brand Sidebar — Clean & Focused */}
      <div className="md:col-span-5 bg-gradient-to-br from-[#2874f0] via-[#1d5ed6] to-[#1241a3] text-white p-6 sm:p-8 flex flex-col justify-between gap-6">
        <div className="space-y-4">
          {variant === 'page' && onBackToHome && (
            <button
              type="button"
              onClick={onBackToHome}
              className="btn-3d-navy inline-flex items-center gap-1.5 text-xs px-3.5 py-2 rounded-lg"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Home</span>
            </button>
          )}

          <div className="flex items-center gap-2 text-blue-100 text-xs font-semibold pt-1">
            {mode === 'login' ? (
              <Lock className="w-4 h-4 text-[#ffe500]" />
            ) : mode === 'forget-id' ? (
              <Search className="w-4 h-4 text-[#ffe500]" />
            ) : (
              <KeyRound className="w-4 h-4 text-[#ffe500]" />
            )}
            <span>ESP Official Access</span>
          </div>

          <h2 className="font-display text-2xl sm:text-3xl font-extrabold leading-tight">
            {mode === 'login' && 'Member Login'}
            {mode === 'forget-id' && 'Find Your ESP ID'}
            {mode === 'forget-password' && 'Reset Password'}
          </h2>

          <p className="text-xs sm:text-sm text-blue-100 leading-relaxed">
            {mode === 'login' &&
              'अपने @Username, User ID या मोबाइल और पासवर्ड से लॉगिन करें।'}
            {mode === 'forget-id' &&
              'रजिस्टर्ड मोबाइल नंबर या ईमेल से अपनी ID खोजें।'}
            {mode === 'forget-password' &&
              'मोबाइल या ईमेल सत्यापित करके नया पासवर्ड सेट करें।'}
          </p>
        </div>

        <p className="hidden md:block text-xs text-blue-100/90 pt-4 border-t border-white/20">
          सुरक्षित पासवर्ड लॉगिन · Dashboard व Gaming Club एक ही ID पर
        </p>
      </div>

      {/* Right Clean White Form */}
      <div className="md:col-span-7 p-6 sm:p-8 space-y-5 text-slate-900">
        {errorMsg && (
          <div className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs space-y-2">
            <div className="flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span className="leading-snug font-medium">{errorMsg}</span>
            </div>
            {mode === 'login' && !deviceConflictSessions && (
              <div className="flex flex-wrap items-center gap-4 pl-6">
                <button
                  type="button"
                  onClick={() => switchMode('forget-id')}
                  className="text-xs font-semibold text-[#2874f0] hover:underline cursor-pointer"
                >
                  Find ESP ID
                </button>
                <button
                  type="button"
                  onClick={() => switchMode('forget-password')}
                  className="text-xs font-semibold text-[#fb641b] hover:underline cursor-pointer"
                >
                  Reset Password
                </button>
              </div>
            )}
          </div>
        )}

        {mode === 'login' && deviceConflictSessions && (
          <div className="p-4 rounded-xl bg-amber-50 border border-amber-300 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                <Monitor className="w-4 h-4 text-[#fb641b]" />
                <span>Active Devices ({deviceConflictSessions.length}/{deviceConflictMax})</span>
              </span>
              <button
                type="button"
                disabled={loading}
                onClick={() => attemptLogin({ replaceOldestDevice: true })}
                className="min-h-[36px] px-3 rounded-lg text-xs font-bold bg-[#fb641b] text-white hover:bg-[#e8550f] transition flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Replace Oldest</span>
              </button>
            </div>
            <p className="text-xs text-amber-900 leading-snug">
              आगे बढ़ने के लिए किसी 1 पुराने डिवाइस को लॉगआउट करें — आपका सारा डेटा सुरक्षित रहेगा।
            </p>
            <div className="space-y-2 max-h-44 overflow-y-auto pr-0.5">
              {deviceConflictSessions.map((s, idx) => (
                <div
                  key={s.sessionId}
                  className="bg-white border border-amber-200 rounded-lg px-3 py-2 flex items-center justify-between gap-2"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">
                      #{idx + 1} · {s.deviceName}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Active: {new Date(s.lastActive || s.loginTime).toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => attemptLogin({ replaceSessionId: s.sessionId })}
                    className="shrink-0 min-h-[36px] px-3 rounded-lg bg-rose-600 text-white text-xs font-semibold hover:bg-rose-700 transition flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Logout</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* MODE 1: LOGIN */}
        {mode === 'login' && (
          <>
            {/* Destination 3D Switch */}
            <div className={`space-y-1.5 ${variant === 'modal' ? 'pr-8' : ''}`}>
              <label className="text-xs font-semibold text-slate-600 block">
                लॉगिन के बाद कहाँ जाएं
              </label>
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setSelectedDestination('platform')}
                  className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-2 ${
                    selectedDestination === 'platform'
                      ? 'fk-btn-blue'
                      : 'btn-3d-navy'
                  }`}
                >
                  <Briefcase className="w-4 h-4 shrink-0" />
                  <span className="truncate">ESP Dashboard</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedDestination('gaming-room')}
                  className={`min-h-[44px] px-3 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-2 ${
                    selectedDestination === 'gaming-room'
                      ? 'fk-btn-orange'
                      : 'btn-3d-navy'
                  }`}
                >
                  <Gamepad2 className="w-4 h-4 shrink-0" />
                  <span className="truncate">Gaming Club</span>
                </button>
              </div>
            </div>

            <form onSubmit={handleLoginSubmit} className="space-y-4">
              {initialIdentifier && (
                <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 text-xs font-medium flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-[#388e3c] shrink-0" />
                  <span>
                    आपका @Username/ID भर दिया गया है — अपना पासवर्ड डालकर लॉगिन करें।
                  </span>
                </div>
              )}

              <div>
                <label htmlFor="esp-login-id" className="text-xs font-semibold text-slate-700 block mb-1.5">
                  @Username, User ID, Mobile, or Email
                </label>
                <input
                  id="esp-login-id"
                  type="text"
                  autoComplete="username"
                  placeholder="e.g. @rahul01, ESP10..., or 9876543210"
                  value={identifier}
                  onChange={e => setIdentifier(e.target.value)}
                  className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none transition"
                  required
                />
              </div>

              <div>
                <label htmlFor="esp-login-password" className="text-xs font-semibold text-slate-700 block mb-1.5">
                  Password
                </label>
                <div className="relative">
                  <input
                    id="esp-login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="अपना पासवर्ड दर्ज करें"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl pl-3.5 pr-12 py-2.5 text-sm text-slate-900 outline-none transition"
                    required
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(prev => !prev)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-0.5 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="fk-btn-orange w-full min-h-[48px] py-3 px-4 rounded-xl text-sm disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                <span>
                  {loading
                    ? 'Signing in...'
                    : selectedDestination === 'gaming-room'
                    ? 'Login to Gaming Club'
                    : 'Login to Dashboard'}
                </span>
                {!loading && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>

            {/* Important 3D Utility Buttons Only */}
            <div className="pt-4 border-t border-slate-100 grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => switchMode('forget-id')}
                className="btn-3d-navy min-h-[44px] px-2.5 py-2 rounded-xl text-[11px] sm:text-xs whitespace-nowrap"
              >
                Forget ID
              </button>
              <button
                type="button"
                onClick={() => switchMode('forget-password')}
                className="btn-3d-navy min-h-[44px] px-2.5 py-2 rounded-xl text-[11px] sm:text-xs whitespace-nowrap"
              >
                Reset Pass
              </button>
              <button
                type="button"
                onClick={() => {
                  onClose?.();
                  onSwitchToRegister(selectedDestination === 'gaming-room' ? 'gamer' : 'business');
                }}
                className="fk-btn-blue min-h-[44px] px-2.5 py-2 rounded-xl text-[11px] sm:text-xs whitespace-nowrap"
              >
                Register
              </button>
            </div>
          </>
        )}

        {/* MODE 2: FORGET ID */}
        {mode === 'forget-id' && (
          <div className="space-y-4">
            <form onSubmit={handleForgetIdSubmit} className="space-y-4">
              <div>
                <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                  Registered Mobile Number or Email
                </label>
                <input
                  type="text"
                  placeholder="10 अंकों का मोबाइल नंबर या ईमेल दर्ज करें"
                  value={lookupInput}
                  onChange={e => setLookupInput(e.target.value)}
                  className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none"
                  required
                />
              </div>

              <button
                type="submit"
                disabled={loading}
                className="fk-btn-blue w-full min-h-[46px] py-2.5 rounded-xl text-sm disabled:opacity-50"
              >
                {loading ? 'Searching...' : 'Find My ESP ID'}
              </button>
            </form>

            {foundAccount && (
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-3">
                <div className="flex items-center gap-2 text-[#388e3c] text-xs font-bold">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>
                    {foundAccount.accounts && foundAccount.accounts.length > 1
                      ? `${foundAccount.accounts.length} खाते मिले:`
                      : `खाता मिल गया: ${foundAccount.fullName}`}
                  </span>
                </div>
                <div className="space-y-2.5 max-h-52 overflow-y-auto pr-0.5">
                  {(foundAccount.accounts && foundAccount.accounts.length > 0
                    ? foundAccount.accounts
                    : [foundAccount]
                  ).map(acc => (
                    <div key={acc.userId} className="bg-white p-3 rounded-xl border border-emerald-200 space-y-2">
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-bold text-slate-900">{acc.fullName}</span>
                        <span className="text-[11px] font-semibold text-[#2874f0]">
                          {acc.accountType === 'gamer' ? 'Gaming Pass' : `Plan ${acc.chosenServiceCode}`}
                        </span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                        <div className="bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-200">
                          <span className="text-[11px] text-slate-500 block">ESP ID</span>
                          <span className="font-mono font-bold text-slate-900">{acc.userId}</span>
                        </div>
                        <div className="bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-200">
                          <span className="text-[11px] text-slate-500 block">Gaming ID</span>
                          <span className="font-mono font-bold text-[#2874f0]">{acc.gamingId}</span>
                        </div>
                      </div>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          onClick={() => applyRecoveredIdAndLogin(acc.userId)}
                          className="fk-btn-orange flex-1 min-h-[40px] py-1.5 px-3 rounded-lg text-xs"
                        >
                          Use {acc.userId} to Login
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setResetIdentifier(acc.userId);
                            switchMode('forget-password');
                          }}
                          className="btn-3d-navy min-h-[40px] px-3 py-1.5 rounded-lg text-xs"
                        >
                          Reset Pass
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => switchMode('login')}
              className="btn-3d-navy w-full min-h-[44px] py-2 rounded-xl text-xs flex items-center justify-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Login</span>
            </button>
          </div>
        )}

        {/* MODE 3: FORGET PASSWORD (2-STEP OTP VERIFICATION) */}
        {mode === 'forget-password' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between text-[11px] font-bold bg-slate-100 rounded-xl px-3 py-2 text-slate-600">
              <span className={resetStep === 'request' ? 'text-[#2874f0]' : 'text-[#388e3c]'}>
                1. Verify Account
              </span>
              <span>→</span>
              <span className={resetStep === 'verify' ? 'text-[#2874f0]' : 'text-slate-400'}>
                2. OTP &amp; New Password
              </span>
            </div>

            {resetStep === 'request' ? (
              <form onSubmit={handleRequestResetOtp} className="space-y-3.5">
                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                    @Username, User ID, Gaming ID, or Mobile
                  </label>
                  <input
                    type="text"
                    placeholder="अपना @username, User ID या मोबाइल नंबर दर्ज करें"
                    value={resetIdentifier}
                    onChange={e => setResetIdentifier(e.target.value)}
                    className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none"
                    required
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                    Registered Mobile Number or Email (Verify)
                  </label>
                  <input
                    type="text"
                    placeholder="खाते से जुड़ा मोबाइल नंबर या ईमेल दर्ज करें"
                    value={verifyPhone}
                    onChange={e => setVerifyPhone(e.target.value)}
                    className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none"
                    required
                  />
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="fk-btn-blue w-full min-h-[46px] py-2.5 rounded-xl text-sm disabled:opacity-50"
                >
                  {loading ? 'Sending OTP...' : 'Send 6-Digit Verification OTP'}
                </button>
              </form>
            ) : (
              <form onSubmit={handleForgetPasswordSubmit} className="space-y-3.5">
                {resetInfoMsg && (
                  <div className="p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-800 space-y-1">
                    <p className="font-semibold">{resetInfoMsg}</p>
                    {resetMaskedTarget && (
                      <p className="text-[11px] text-blue-600">Target: {resetMaskedTarget}</p>
                    )}
                    {resetPreviewOtp && (
                      <p className="text-xs font-mono font-black text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1 inline-block mt-1">
                        Verification OTP: {resetPreviewOtp}
                      </p>
                    )}
                  </div>
                )}

                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                    6-Digit OTP Code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="6-अंक का OTP दर्ज करें"
                    value={resetOtp}
                    onChange={e => setResetOtp(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3.5 py-2.5 text-sm tracking-widest font-mono font-bold text-slate-900 outline-none"
                    required
                  />
                </div>

                <div>
                  <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                    New Password
                  </label>
                  <div className="relative">
                    <input
                      type={showNewPassword ? 'text' : 'password'}
                      placeholder="नया पासवर्ड (कम से कम 4 अक्षर)"
                      value={newPassword}
                      onChange={e => setNewPassword(e.target.value)}
                      className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl pl-3.5 pr-12 py-2.5 text-sm text-slate-900 outline-none"
                      required
                    />
                    <button
                      type="button"
                      onClick={() => setShowNewPassword(prev => !prev)}
                      aria-label={showNewPassword ? 'Hide new password' : 'Show new password'}
                      className="absolute right-0.5 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-slate-500 hover:text-slate-900 cursor-pointer"
                    >
                      {showNewPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => {
                      setResetStep('request');
                      setErrorMsg(null);
                    }}
                    className="px-3 min-h-[46px] rounded-xl border border-slate-300 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Change / Resend
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="fk-btn-orange flex-1 min-h-[46px] py-2.5 rounded-xl text-sm disabled:opacity-50"
                  >
                    {loading ? 'Verifying OTP...' : 'Verify OTP & Reset Password'}
                  </button>
                </div>
              </form>
            )}

            {resetSuccessMsg && (
              <div className="p-4 rounded-xl bg-emerald-50 border border-emerald-200 space-y-2.5">
                <div className="flex items-center gap-2 text-[#388e3c] text-xs font-bold">
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                  <span>{resetSuccessMsg}</span>
                </div>
                <button
                  type="button"
                  onClick={() => switchMode('login')}
                  className="fk-btn-blue w-full min-h-[44px] py-2 rounded-xl text-xs"
                >
                  Login with New Password
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => switchMode('login')}
              className="btn-3d-navy w-full min-h-[44px] py-2 rounded-xl text-xs flex items-center justify-center gap-1.5"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Back to Login</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

interface LoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onLoginSuccess: (user: UserProfile, destination: 'platform' | 'gaming-room') => void;
  onSwitchToRegister: (mode: 'business' | 'gamer') => void;
  initialDestination?: 'platform' | 'gaming-room';
  initialIdentifier?: string;
}

export const LoginModal: React.FC<LoginModalProps> = ({
  isOpen,
  onClose,
  onLoginSuccess,
  onSwitchToRegister,
  initialDestination = 'platform',
  initialIdentifier = '',
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="ESP Member Login"
    >
      <LoginPanel
        variant="modal"
        isActive={isOpen}
        onClose={onClose}
        onLoginSuccess={onLoginSuccess}
        onSwitchToRegister={onSwitchToRegister}
        initialDestination={initialDestination}
        initialIdentifier={initialIdentifier}
      />
    </div>
  );
};
