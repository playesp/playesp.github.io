import React, { useState, useEffect } from 'react';
import { Lock, X, Monitor, LogOut, RefreshCw, Eye, EyeOff, KeyRound, UserCheck, ShieldCheck } from 'lucide-react';
import { api } from '../services/api.ts';
import type { AdminSession } from '../types/index.ts';

interface AdminLoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAdminLoginSuccess: (password: string, adminToken?: string, adminId?: string) => void;
}

export const AdminLoginModal: React.FC<AdminLoginModalProps> = ({
  isOpen,
  onClose,
  onAdminLoginSuccess,
}) => {
  const [adminId, setAdminId] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [checkingStatus, setCheckingStatus] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [conflictSessions, setConflictSessions] = useState<AdminSession[] | null>(null);
  const [maxDevices, setMaxDevices] = useState(4);

  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg(null);
    setConflictSessions(null);
    setAdminId('');
    setPassword('');
    setConfirmPassword('');
    let active = true;
    setCheckingStatus(true);
    api
      .getAdminAuthStatus()
      .then((res) => {
        if (!active) return;
        setNeedsSetup(Boolean(res?.needsSetup));
        if (res?.maxDevices) setMaxDevices(res.maxDevices);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setCheckingStatus(false);
      });
    return () => {
      active = false;
    };
  }, [isOpen]);

  if (!isOpen) return null;

  const handleBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanPass = password.trim();
    if (cleanPass.length < 6) {
      setErrorMsg('एडमिन पासवर्ड कम से कम 6 अक्षरों का होना चाहिए।');
      return;
    }
    if (cleanPass !== confirmPassword.trim()) {
      setErrorMsg('दोनों पासवर्ड मेल नहीं खा रहे हैं। कृपया दोबारा जांचें।');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.bootstrapAdminPassword(cleanPass);
      if (res.success) {
        onAdminLoginSuccess(cleanPass, res.adminToken, res.adminId || '');
        onClose();
      } else {
        setErrorMsg(res.message || 'एडमिन पासवर्ड सेट नहीं हो सका');
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'एडमिन पासवर्ड सेट करने में त्रुटि आई');
    } finally {
      setLoading(false);
    }
  };

  const attemptAdminLogin = async (opts?: { replaceSessionId?: string; replaceOldestDevice?: boolean }) => {
    const cleanId = adminId.trim();
    const cleanPass = password.trim();
    if (!cleanId) {
      setErrorMsg('कृपया अपनी Admin ID दर्ज करें');
      return;
    }
    if (!cleanPass) {
      setErrorMsg('कृपया एडमिन पासवर्ड दर्ज करें');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.adminLogin(cleanPass, {
        adminId: cleanId,
        ...opts,
      });
      if (res.success) {
        setConflictSessions(null);
        onAdminLoginSuccess(cleanPass, res.adminToken, res.adminId || cleanId);
        onClose();
      } else {
        setErrorMsg('गलत Admin ID या Password! कृपया विवरण दोबारा जांचें।');
      }
    } catch (err: any) {
      if (err?.code === 'DEVICE_LIMIT_REACHED' && Array.isArray(err.activeSessions)) {
        setConflictSessions(err.activeSessions);
        setMaxDevices(err.maxDevices || 4);
        setErrorMsg(err.message || 'Admin Panel पहले से 4 डिवाइसेस में लॉगिन है।');
      } else {
        setConflictSessions(null);
        setErrorMsg(err?.message || 'गलत Admin ID या Password!');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    await attemptAdminLogin();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4"
      role="dialog"
      aria-modal="true"
      aria-label="ESP Admin Access"
    >
      <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-7 max-w-md w-full shadow-xl relative space-y-4 text-[#212121] max-h-[92vh] overflow-y-auto">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close admin login"
          className="absolute right-3 top-3 w-11 h-11 rounded-lg bg-[#f1f3f6] text-slate-600 hover:text-[#212121] flex items-center justify-center cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="text-center space-y-1.5 pt-1">
          <div className="w-12 h-12 rounded-xl bg-blue-50 text-[#2874f0] flex items-center justify-center mx-auto border border-blue-200">
            {needsSetup ? <KeyRound className="w-6 h-6" /> : <Lock className="w-6 h-6" />}
          </div>
          <h2 className="text-lg font-bold text-[#212121]">
            {needsSetup ? 'Set Admin Security Password' : 'ESP Admin Access'}
          </h2>
          <p className="text-xs text-slate-500">
            {needsSetup
              ? 'First-time security setup'
              : `Authorized Admin Verification · Up to ${maxDevices} Devices`}
          </p>
        </div>

        <div className="p-3 rounded-lg bg-[#f5f8ff] border border-blue-200 flex items-center gap-2.5 text-xs text-slate-700">
          <ShieldCheck className="w-4 h-4 text-[#2874f0] shrink-0" />
          <span>
            अधिकृत एडमिन आईडी और सुरक्षा पासवर्ड दर्ज करके पैनल अनलॉक करें।
          </span>
        </div>

        {errorMsg && (
          <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-xs text-center font-medium">
            {errorMsg}
          </div>
        )}

        {conflictSessions && (
          <div className="p-3.5 rounded-lg bg-amber-50 border border-amber-300 space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                <Monitor className="w-4 h-4 text-[#fb641b]" />
                <span>Admin Slots Full ({conflictSessions.length}/{maxDevices})</span>
              </span>
              <button
                type="button"
                disabled={loading}
                onClick={() => attemptAdminLogin({ replaceOldestDevice: true })}
                className="min-h-[38px] px-3 py-1.5 rounded-md bg-[#fb641b] text-white text-xs font-bold hover:bg-[#e8550f] flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Replace Oldest</span>
              </button>
            </div>
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {conflictSessions.map((s, idx) => (
                <div key={s.sessionId} className="bg-white border border-amber-200 rounded-md px-2.5 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#212121] truncate">#{idx + 1} · {s.deviceName}</p>
                    <p className="text-[11px] text-[#666666]">{new Date(s.lastActive || s.loginTime).toLocaleString()}</p>
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => attemptAdminLogin({ replaceSessionId: s.sessionId })}
                    className="shrink-0 min-h-[38px] px-3 py-1.5 rounded-md bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                    <span>Logout &amp; Enter</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {checkingStatus ? (
          <div className="py-4 text-center text-xs text-slate-500">Checking security status...</div>
        ) : needsSetup ? (
          <form onSubmit={handleBootstrapSubmit} className="space-y-4">
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900">
              कोई एडमिन पासवर्ड सेट नहीं है। पहली बार सेटअप के लिए अपना नया सुरक्षित पासवर्ड बनाएं (कम से कम 6 अक्षर)।
            </div>
            <div>
              <label className="text-xs font-semibold text-[#212121] block mb-1.5">
                New Admin Security Password
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  placeholder="Create admin password (min 6 chars)"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className="w-full min-h-[44px] bg-[#f9fafb] border border-slate-300 focus:border-[#2874f0] rounded-lg pl-3.5 pr-12 py-2.5 text-sm text-[#212121] outline-none"
                  required
                  autoFocus
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(p => !p)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>
            <div>
              <label className="text-xs font-semibold text-[#212121] block mb-1.5">
                Confirm Admin Password
              </label>
              <input
                type={showPassword ? 'text' : 'password'}
                placeholder="Re-enter admin password"
                value={confirmPassword}
                onChange={e => setConfirmPassword(e.target.value)}
                className="w-full min-h-[44px] bg-[#f9fafb] border border-slate-300 focus:border-[#2874f0] rounded-lg px-3.5 py-2.5 text-sm text-[#212121] outline-none"
                required
              />
            </div>

            <button
              type="submit"
              disabled={loading || password.trim().length < 6 || confirmPassword.trim().length < 6}
              className="w-full min-h-[48px] py-2.5 rounded-lg text-sm font-bold text-white bg-[#fb641b] hover:bg-[#e8550f] transition shadow-2xs cursor-pointer disabled:opacity-50"
            >
              {loading ? 'Setting Up Security...' : 'Save Password & Enter Admin'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label htmlFor="admin-login-id" className="text-xs font-semibold text-[#212121] block mb-1.5">
                Admin Login ID
              </label>
              <div className="relative">
                <UserCheck className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  id="admin-login-id"
                  type="text"
                  autoComplete="off"
                  placeholder="Enter Admin ID"
                  value={adminId}
                  onChange={e => setAdminId(e.target.value)}
                  className="w-full min-h-[44px] bg-[#f9fafb] border border-slate-300 focus:border-[#2874f0] rounded-lg pl-10 pr-3.5 py-2.5 text-sm text-[#212121] outline-none"
                  required
                  autoFocus
                />
              </div>
            </div>

            <div>
              <label htmlFor="admin-login-password" className="text-xs font-semibold text-[#212121] block mb-1.5">
                Admin Password
              </label>
              <div className="relative">
                <input
                  id="admin-login-password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="current-password"
                  placeholder="Enter admin password"
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  className="w-full min-h-[44px] bg-[#f9fafb] border border-slate-300 focus:border-[#2874f0] rounded-lg pl-3.5 pr-12 py-2.5 text-sm text-[#212121] outline-none"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(p => !p)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading || !adminId.trim() || !password.trim()}
              className="w-full min-h-[48px] py-2.5 rounded-lg text-sm font-bold text-white bg-[#2874f0] hover:bg-[#1e60d5] transition shadow-2xs cursor-pointer disabled:opacity-50"
            >
              {loading ? 'Verifying Admin Credentials...' : 'Login to Admin Panel'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
