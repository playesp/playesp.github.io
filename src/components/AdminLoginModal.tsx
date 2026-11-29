import React, { useState, useEffect } from 'react';
import { Lock, X, Monitor, LogOut, RefreshCw, ShieldCheck, FileSpreadsheet } from 'lucide-react';
import { api } from '../services/api.ts';
import {
  ADMIN_OWNER_EMAIL,
  getAdminFirebaseUser,
  getGoogleAccessToken,
  googleSignInForAdmin,
  isVerifiedOwnerAdmin,
} from '../services/firebase.ts';
import type { AdminSession } from '../types/index.ts';

interface AdminLoginModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAdminLoginSuccess: (password: string, adminToken?: string) => void;
}

export const AdminLoginModal: React.FC<AdminLoginModalProps> = ({
  isOpen,
  onClose,
  onAdminLoginSuccess,
}) => {
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleStatusMsg, setGoogleStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [conflictSessions, setConflictSessions] = useState<AdminSession[] | null>(null);
  const [maxDevices, setMaxDevices] = useState(4);

  const firebaseAdminUser = getAdminFirebaseUser();
  const isOwnerConnected = isVerifiedOwnerAdmin();
  const hasSheetsToken = Boolean(getGoogleAccessToken());

  useEffect(() => {
    if (isOpen) {
      setErrorMsg(null);
      setConflictSessions(null);
      setGoogleStatusMsg(null);
    }
  }, [isOpen]);

  if (!isOpen) return null;

  const handleGoogleAdminConnect = async () => {
    setGoogleLoading(true);
    setErrorMsg(null);
    setGoogleStatusMsg(null);
    try {
      const res = await googleSignInForAdmin();
      setGoogleStatusMsg(res.message);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Google Admin लॉगिन पूरा नहीं हो सका। कृपया पॉपअप अनुमति जांचें।');
    } finally {
      setGoogleLoading(false);
    }
  };

  const attemptAdminLogin = async (opts?: { replaceSessionId?: string; replaceOldestDevice?: boolean }) => {
    if (!password.trim()) {
      setErrorMsg('कृपया एडमिन मास्टर पासवर्ड दर्ज करें');
      return;
    }
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await api.adminLogin(password.trim(), opts);
      if (res.success) {
        setConflictSessions(null);
        onAdminLoginSuccess(password.trim(), res.adminToken);
        onClose();
      } else {
        setErrorMsg('अमान्य एडमिन सुरक्षा कुंजी (Invalid Master Key)');
      }
    } catch (err: any) {
      if (err?.code === 'DEVICE_LIMIT_REACHED' && Array.isArray(err.activeSessions)) {
        setConflictSessions(err.activeSessions);
        setMaxDevices(err.maxDevices || 4);
        setErrorMsg(err.message || 'Admin Panel पहले से 4 डिवाइसेस में लॉगिन है।');
      } else {
        setConflictSessions(null);
        setErrorMsg(err?.message || 'अमान्य एडमिन सुरक्षा कुंजी (Invalid Master Key)');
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
    <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-4">
      <div className="bg-white border border-slate-200 rounded-md p-6 sm:p-7 max-w-md w-full shadow-xl relative space-y-4 text-[#212121]">
        <button
          onClick={onClose}
          className="absolute right-4 top-4 p-1.5 rounded-sm bg-[#f1f3f6] text-slate-600 hover:text-[#212121] cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="text-center space-y-1">
          <div className="w-12 h-12 rounded-md bg-blue-50 text-[#2874f0] flex items-center justify-center mx-auto border border-blue-200">
            <Lock className="w-6 h-6" />
          </div>
          <h2 className="text-lg font-bold text-[#212121]">ESP Multi-Device Admin Access</h2>
          <p className="text-xs text-slate-500">
            Up to 4 Admin devices · Cloud Firestore &amp; Google Sheets Sync
          </p>
        </div>

        {/* Google Owner Sign-In for Live Cross-Domain Cloud & Sheets */}
        <div className="p-3 rounded-sm bg-[#f5f8ff] border border-blue-200 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-[#212121] flex items-center gap-1.5">
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#388e3c]" />
              <span>Google Cloud &amp; Sheets Sync</span>
            </span>
            {isOwnerConnected ? (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-xs bg-emerald-100 text-emerald-800 border border-emerald-300 flex items-center gap-1">
                <ShieldCheck className="w-3 h-3" />
                <span>{hasSheetsToken ? 'Cloud + Sheets Ready' : 'Cloud Ready'}</span>
              </span>
            ) : (
              <span className="text-[10px] font-semibold text-slate-500">Optional / Cloud</span>
            )}
          </div>

          {firebaseAdminUser?.email && (
            <p className="text-[10px] text-slate-600">
              Connected: <strong className="font-mono text-[#2874f0]">{firebaseAdminUser.email}</strong>
            </p>
          )}

          <button
            type="button"
            disabled={googleLoading}
            onClick={handleGoogleAdminConnect}
            className="w-full py-2 px-3 rounded-sm text-xs font-bold bg-white hover:bg-slate-50 text-[#212121] border border-slate-300 shadow-2xs flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z" />
              <path fill="#34A853" d="M12 24c3.3 0 6.08-1.09 8.1-2.96l-3.88-3.05c-1.1.74-2.51 1.18-4.22 1.18-3.24 0-5.99-2.19-6.97-5.14H1.03v3.14C3.05 21.18 7.21 24 12 24Z" />
              <path fill="#FBBC05" d="M5.03 14.03c-.25-.74-.39-1.54-.39-2.36s.14-1.62.39-2.36V6.17H1.03C.37 7.49 0 8.96 0 10.67s.37 3.18 1.03 4.5l4-1.14Z" />
              <path fill="#EA4335" d="M12 4.75c1.8 0 3.41.62 4.68 1.83l3.51-3.51C18.07 1.19 15.3 0 12 0 7.21 0 3.05 2.82 1.03 6.83l4 3.14c.98-2.95 3.73-5.22 6.97-5.22Z" />
            </svg>
            <span>
              {googleLoading
                ? 'Connecting Google Account...'
                : isOwnerConnected && hasSheetsToken
                ? 'Reconnect Google Sheets & Cloud'
                : `Sign in with Google (${ADMIN_OWNER_EMAIL})`}
            </span>
          </button>

          {googleStatusMsg && (
            <p className="text-[10px] font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xs px-2 py-1">
              {googleStatusMsg}
            </p>
          )}
        </div>

        {errorMsg && (
          <div className="p-2.5 rounded-sm bg-rose-50 border border-rose-200 text-rose-700 text-xs text-center font-medium">
            {errorMsg}
          </div>
        )}

        {conflictSessions && (
          <div className="p-3 rounded-sm bg-amber-50 border border-amber-300 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                <Monitor className="w-4 h-4 text-[#fb641b]" />
                <span>Admin Slots Full ({conflictSessions.length}/{maxDevices})</span>
              </span>
              <button
                type="button"
                disabled={loading}
                onClick={() => attemptAdminLogin({ replaceOldestDevice: true })}
                className="px-2.5 py-1 rounded-xs bg-[#fb641b] text-white text-[11px] font-bold hover:bg-[#e8550f] flex items-center gap-1 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3 h-3" />
                <span>Replace Oldest</span>
              </button>
            </div>
            <div className="space-y-1.5 max-h-40 overflow-y-auto">
              {conflictSessions.map((s, idx) => (
                <div key={s.sessionId} className="bg-white border border-amber-200 rounded-xs px-2.5 py-2 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-[#212121] truncate">#{idx + 1} · {s.deviceName}</p>
                    <p className="text-[10px] text-[#666666]">{new Date(s.lastActive || s.loginTime).toLocaleString()}</p>
                  </div>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => attemptAdminLogin({ replaceSessionId: s.sessionId })}
                    className="shrink-0 px-2.5 py-1 rounded-xs bg-rose-600 text-white text-[10px] font-bold hover:bg-rose-700 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <LogOut className="w-3 h-3" />
                    <span>Logout &amp; Enter</span>
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-xs font-semibold text-[#212121] block mb-1">
              Admin Master Password
            </label>
            <input
              type="password"
              placeholder="Enter secure master key"
              value={password}
              onChange={e => setPassword(e.target.value)}
              className="w-full bg-[#f9fafb] border border-slate-300 focus:border-[#2874f0] rounded-sm px-3.5 py-2.5 text-xs text-[#212121] outline-none"
              required
              autoFocus
            />
          </div>

          <button
            type="submit"
            disabled={loading || !password.trim()}
            className="w-full py-2.5 rounded-sm text-xs font-bold text-white bg-[#2874f0] hover:bg-[#1e60d5] transition shadow-2xs cursor-pointer disabled:opacity-50"
          >
            {loading ? 'Verifying Key...' : 'Unlock Admin Panel'}
          </button>
        </form>
      </div>
    </div>
  );
};
