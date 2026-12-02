import React, { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import confetti from 'canvas-confetti';
import {
  CheckCircle2,
  ArrowRight,
  ArrowLeft,
  Upload,
  Copy,
  Check,
  Sparkles,
  AlertCircle,
  Smartphone,
  CreditCard,
  UserCheck,
  Lock,
  Eye,
  EyeOff,
  RefreshCw,
  KeyRound,
  Gamepad2,
  Briefcase,
  ShieldCheck,
} from 'lucide-react';
import type { PlatformSettings, ServiceItem, UserProfile } from '../types/index.ts';
import { api } from '../services/api.ts';
import { DigitalIdCard } from '../components/DigitalIdCard.tsx';

interface RegisterViewProps {
  settings: PlatformSettings;
  services: ServiceItem[];
  initialServiceCode?: string;
  initialFee?: number;
  initialSponsorId?: string;
  initialRegistrationType?: 'business' | 'gamer';
  onSuccessRegistration?: (user: UserProfile, accountType?: 'business' | 'gamer') => void;
  onOpenLoginWithCredentials?: (identifier: string, destination: 'platform' | 'gaming-room') => void;
  onSelectTab: (tab: string) => void;
}

export const RegisterView: React.FC<RegisterViewProps> = ({
  settings,
  services,
  initialServiceCode,
  initialFee,
  initialSponsorId,
  initialRegistrationType = 'business',
  onOpenLoginWithCredentials,
  onSelectTab,
}) => {
  const [step, setStep] = useState<number>(1);

  const [formData, setFormData] = useState({
    fullName: '',
    username: '',
    phone: '',
    email: '',
    fullAddress: '',
    paymentAddress: '',
    password: '',
    confirmPassword: '',
    joiningDate: new Date().toISOString().split('T')[0],
    sponsorId: initialSponsorId || settings.ownerSponsorId || 'EMO-MOM-MMO',
    sponsorName: settings.ownerName || 'SANTOSH KUMAR',
    chosenServiceCode: initialServiceCode || 'EMO',
    joiningFee: initialFee || 10,
    paymentUtr: '',
    paymentScreenshot: '',
  });

  const [sponsorDetails, setSponsorDetails] = useState<{
    valid: boolean;
    sponsorId: string;
    sponsorName: string;
    isOwner: boolean;
    maskedPhone?: string;
    maskedEmail?: string;
    planName?: string;
    joiningDate?: string;
  }>({
    valid: true,
    sponsorId: initialSponsorId || settings.ownerSponsorId || 'EMO-MOM-MMO',
    sponsorName: settings.ownerName || 'SANTOSH KUMAR',
    isOwner: true,
  });

  const [showSponsorCard, setShowSponsorCard] = useState(false);
  const [copiedUpi, setCopiedUpi] = useState(false);
  const [paymentQrUrl, setPaymentQrUrl] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [registeredUser, setRegisteredUser] = useState<UserProfile | null>(null);

  const [registrationType, setRegistrationType] = useState<'business' | 'gamer'>(initialRegistrationType);
  const [gamerName, setGamerName] = useState('');
  const [gamerUsername, setGamerUsername] = useState('');
  const [gamerSponsorId, setGamerSponsorId] = useState(initialSponsorId || settings.ownerSponsorId || 'EMO-MOM-MMO');
  const [gamerPhone, setGamerPhone] = useState('');
  const [gamerEmail, setGamerEmail] = useState('');
  const [gamerPassword, setGamerPassword] = useState('');
  const [showGamerPassword, setShowGamerPassword] = useState(false);
  const [gamerLoading, setGamerLoading] = useState(false);
  const [step1Checking, setStep1Checking] = useState(false);
  const [copiedField, setCopiedField] = useState<'userId' | 'username' | 'gamingId' | 'roomId' | null>(null);
  const [regUsernameCheck, setRegUsernameCheck] = useState<{
    status: 'idle' | 'checking' | 'available' | 'taken' | 'invalid';
    message: string;
  }>({ status: 'idle', message: '' });

  const [securityCode, setSecurityCode] = useState(() => Math.floor(100000 + Math.random() * 900000).toString());
  const [inputSecurityCode, setInputSecurityCode] = useState('');
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const suggestUsernameFromName = (rawName: string) => {
    const base = rawName
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '')
      .slice(0, 14);
    const prefix = base.length >= 3 ? base : `esp${base || 'user'}`;
    const suffix = Math.floor(10 + Math.random() * 89).toString();
    return `${prefix}${suffix}`.slice(0, 24);
  };

  const handleCopyCredential = (field: 'userId' | 'username' | 'gamingId' | 'roomId', value: string) => {
    try {
      navigator.clipboard.writeText(value);
      setCopiedField(field);
      setTimeout(() => setCopiedField(null), 2000);
    } catch {}
  };

  const activeRegUsername = registrationType === 'gamer' ? gamerUsername : formData.username;

  useEffect(() => {
    const cleaned = activeRegUsername.trim().replace(/^@+/, '').toLowerCase();
    if (!cleaned) {
      setRegUsernameCheck({ status: 'idle', message: '' });
      return;
    }
    if (!/^[a-z0-9]{3,24}$/.test(cleaned)) {
      setRegUsernameCheck({
        status: 'invalid',
        message: 'केवल 3-24 अक्षर (a-z और 0-9) लिखें — कोई symbol नहीं।',
      });
      return;
    }
    let cancelled = false;
    setRegUsernameCheck({ status: 'checking', message: '@username जांचा जा रहा है...' });
    const timer = setTimeout(async () => {
      try {
        const res = await api.checkUsernameAvailability(cleaned);
        if (cancelled) return;
        if (res.available) {
          setRegUsernameCheck({
            status: 'available',
            message: `✓ @${res.normalized || cleaned} उपलब्ध है`,
          });
        } else {
          setRegUsernameCheck({
            status: 'taken',
            message: res.message || `@${cleaned} पहले से लिया जा चुका है`,
          });
        }
      } catch {
        if (!cancelled) setRegUsernameCheck({ status: 'idle', message: '' });
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activeRegUsername]);

  useEffect(() => {
    setRegistrationType(initialRegistrationType);
    setErrorMsg(null);
    setStep(1);
  }, [initialRegistrationType]);

  useEffect(() => {
    if (initialSponsorId) {
      setFormData(prev => ({ ...prev, sponsorId: initialSponsorId }));
      setGamerSponsorId(initialSponsorId);
    }
  }, [initialSponsorId]);

  const refreshSecurityCode = () => {
    setSecurityCode(Math.floor(100000 + Math.random() * 900000).toString());
    setInputSecurityCode('');
  };

  const getPasswordStrength = (pass: string) => {
    if (!pass) return { score: 0, label: 'पासवर्ड दर्ज करें', color: 'bg-slate-200', text: 'text-slate-400' };
    let score = 0;
    if (pass.length >= 6) score += 1;
    if (pass.length >= 8) score += 1;
    if (/[0-9]/.test(pass) && /[a-zA-Z]/.test(pass)) score += 1;
    if (/[^a-zA-Z0-9]/.test(pass)) score += 1;

    if (score <= 1) return { score: 1, label: 'कमज़ोर (Weak)', color: 'bg-rose-500', text: 'text-rose-600' };
    if (score === 2) return { score: 2, label: 'मध्यम (Moderate)', color: 'bg-amber-500', text: 'text-amber-600' };
    if (score === 3) return { score: 3, label: 'अच्छा (Good)', color: 'bg-blue-500', text: 'text-blue-600' };
    return { score: 4, label: 'मज़बूत (Strong)', color: 'bg-emerald-500', text: 'text-emerald-600' };
  };

  const currentService = services.find(s => s.code === formData.chosenServiceCode) || services[0];

  useEffect(() => {
    const timer = setTimeout(async () => {
      const code = formData.sponsorId.trim();
      if (!code || code === settings.ownerSponsorId) {
        setSponsorDetails({
          valid: true,
          sponsorId: settings.ownerSponsorId,
          sponsorName: settings.ownerName,
          isOwner: true,
        });
        setFormData(prev => ({ ...prev, sponsorName: settings.ownerName }));
        return;
      }

      try {
        const res = await api.checkSponsor(code);
        if (res.valid) {
          setSponsorDetails({
            valid: true,
            sponsorId: res.sponsorId,
            sponsorName: res.sponsorName,
            isOwner: res.isOwner,
            maskedPhone: res.maskedPhone,
            maskedEmail: res.maskedEmail,
            planName: res.planName,
            joiningDate: res.joiningDate,
          });
          setFormData(prev => ({ ...prev, sponsorName: res.sponsorName }));
        } else {
          setSponsorDetails({
            valid: true,
            sponsorId: res.fallbackSponsorId || settings.ownerSponsorId,
            sponsorName: res.fallbackSponsorName || settings.ownerName,
            isOwner: true,
          });
          setFormData(prev => ({ ...prev, sponsorName: res.fallbackSponsorName || settings.ownerName }));
        }
      } catch {
        setSponsorDetails({
          valid: true,
          sponsorId: settings.ownerSponsorId,
          sponsorName: settings.ownerName,
          isOwner: true,
        });
      }
    }, 400);

    return () => clearTimeout(timer);
  }, [formData.sponsorId, settings.ownerSponsorId, settings.ownerName]);

  useEffect(() => {
    const upiUri = `upi://pay?pa=${settings.adminUpiId}&pn=${encodeURIComponent(
      settings.adminPayeeName
    )}&am=${formData.joiningFee}&cu=INR&tn=${encodeURIComponent(
      `ESP Joining ${formData.chosenServiceCode} by ${formData.fullName || 'Member'}`
    )}`;

    QRCode.toDataURL(upiUri, {
      width: 240,
      margin: 1,
      color: {
        dark: '#0f172a',
        light: '#ffffff',
      },
    })
      .then(url => setPaymentQrUrl(url))
      .catch(err => console.error(err));
  }, [settings.adminUpiId, settings.adminPayeeName, formData.joiningFee, formData.chosenServiceCode, formData.fullName]);

  const handleCopyUpi = () => {
    navigator.clipboard.writeText(settings.adminUpiId);
    setCopiedUpi(true);
    setTimeout(() => setCopiedUpi(false), 2000);
  };

  const handleScreenshotChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      if (file.size > 8 * 1024 * 1024) {
        setErrorMsg('फ़ाइल का आकार 8MB से कम होना चाहिए');
        return;
      }
      const reader = new FileReader();
      reader.onloadend = () => {
        setFormData(prev => ({ ...prev, paymentScreenshot: reader.result as string }));
      };
      reader.readAsDataURL(file);
    }
  };

  const handleGamerSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!gamerName.trim()) {
      setErrorMsg('कृपया अपना पूरा नाम दर्ज करें');
      return;
    }
    const cleanUname = gamerUsername.trim().replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    if (!cleanUname || !/^[a-z0-9]{3,24}$/.test(cleanUname)) {
      setErrorMsg('कृपया कम से कम 3 अक्षरों का @Username चुनें (केवल a-z और 0-9)');
      return;
    }
    if (regUsernameCheck.status === 'taken' || regUsernameCheck.status === 'invalid') {
      setErrorMsg(regUsernameCheck.message || 'कृपया एक उपलब्ध @username चुनें');
      return;
    }
    const cleanPhone = gamerPhone.trim();
    if (!cleanPhone || !/^[6-9]\d{9}$/.test(cleanPhone)) {
      setErrorMsg('कृपया एक मान्य 10 अंकों का मोबाइल नंबर दर्ज करें (6-9 से शुरू)');
      return;
    }
    const cleanEmail = gamerEmail.trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes('@') || !cleanEmail.includes('.')) {
      setErrorMsg('कृपया एक वैध ईमेल पता दर्ज करें');
      return;
    }
    if (!gamerPassword || gamerPassword.length < 6) {
      setErrorMsg('पासवर्ड कम से कम 6 अक्षरों का होना चाहिए');
      return;
    }
    if (inputSecurityCode.trim() !== securityCode) {
      setErrorMsg('कृपया बॉक्स में दिख रहा 6 अंकों का सही सुरक्षा कोड दर्ज करें');
      return;
    }
    if (!agreeTerms) {
      setErrorMsg('कृपया प्लेटफॉर्म नियम व गोपनीयता नीति स्वीकार करें');
      return;
    }

    setGamerLoading(true);
    try {
      const dupCheck = await api.checkIdentityAvailability({
        phone: cleanPhone,
        email: cleanEmail,
        username: cleanUname,
      });
      if (!dupCheck.available) {
        setErrorMsg(dupCheck.message || 'यह मोबाइल नंबर, ईमेल या @username पहले से पंजीकृत है।');
        setGamerLoading(false);
        return;
      }

      const res = await api.register({
        fullName: gamerName.trim(),
        username: cleanUname,
        sponsorId: gamerSponsorId.trim() || formData.sponsorId || settings.ownerSponsorId,
        phone: cleanPhone,
        email: cleanEmail,
        password: gamerPassword,
        accountType: 'gamer',
        chosenServiceCode: 'GAME',
        joiningFee: 0,
        paymentUtr: 'FREE_GAMING_USER',
      });
      if (res.success && res.user) {
        const createdUser: UserProfile = {
          ...res.user,
          username: res.user.username || cleanUname,
        };
        api.setStoredUser(null);
        void api.logout(createdUser.userId);
        setRegisteredUser(createdUser);
        try {
          confetti({ particleCount: 100, spread: 70, origin: { y: 0.6 } });
        } catch {}
      } else {
        setErrorMsg(res.message || 'पंजीकरण विफल रहा');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'सर्वर से कनेक्ट नहीं हो सका');
    } finally {
      setGamerLoading(false);
    }
  };

  const validateStep1 = () => {
    setErrorMsg(null);
    if (!formData.fullName.trim()) {
      setErrorMsg('कृपया अपना पूरा नाम दर्ज करें');
      return false;
    }
    const cleanHandle = formData.username.trim().replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
    if (!cleanHandle || !/^[a-z0-9]{3,24}$/.test(cleanHandle)) {
      setErrorMsg('कृपया कम से कम 3 अक्षरों का @Username चुनें (केवल a-z और 0-9)');
      return false;
    }
    if (regUsernameCheck.status === 'taken' || regUsernameCheck.status === 'invalid') {
      setErrorMsg(regUsernameCheck.message || 'कृपया एक उपलब्ध @username चुनें');
      return false;
    }
    const cleanPhone = formData.phone.trim();
    if (!cleanPhone || !/^[6-9]\d{9}$/.test(cleanPhone)) {
      setErrorMsg('कृपया 10 अंकों का मान्य मोबाइल नंबर दर्ज करें (6-9 से शुरू)');
      return false;
    }
    if (!formData.email.trim() || !formData.email.includes('@') || !formData.email.includes('.')) {
      setErrorMsg('कृपया एक वैध ईमेल पता दर्ज करें');
      return false;
    }
    if (!formData.paymentAddress.trim()) {
      setErrorMsg('कृपया अपना Payout UPI ID / बैंक विवरण दर्ज करें');
      return false;
    }
    if (!formData.password || formData.password.length < 6) {
      setErrorMsg('पासवर्ड कम से कम 6 अक्षरों का होना चाहिए');
      return false;
    }
    if (formData.password !== formData.confirmPassword) {
      setErrorMsg('दोनों पासवर्ड मेल नहीं खा रहे हैं');
      return false;
    }
    if (inputSecurityCode.trim() !== securityCode) {
      setErrorMsg('कृपया सही 6 अंकों का सुरक्षा कोड दर्ज करें');
      return false;
    }
    if (!agreeTerms) {
      setErrorMsg('कृपया पंजीकरण नियम व गोपनीयता नीति स्वीकार करें');
      return false;
    }
    return true;
  };

  const validateStep2 = () => {
    setErrorMsg(null);
    if (!formData.chosenServiceCode) {
      setErrorMsg('कृपया कोई एक प्लान चुनें');
      return false;
    }
    if (!formData.joiningFee || formData.joiningFee <= 0) {
      setErrorMsg('कृपया जॉइनिंग राशि चुनें');
      return false;
    }
    return true;
  };

  const handleFinalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    if (!formData.paymentUtr.trim()) {
      setErrorMsg('कृपया UPI Transaction UTR / Ref नंबर दर्ज करें');
      return;
    }

    setLoading(true);
    try {
      const cleanHandle = formData.username.trim().replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
      const res = await api.register({
        ...formData,
        username: cleanHandle || undefined,
      });
      if (res.success && res.user) {
        const createdUser: UserProfile = {
          ...res.user,
          username: res.user.username || cleanHandle,
        };
        api.setStoredUser(null);
        void api.logout(createdUser.userId);
        setRegisteredUser(createdUser);
        try {
          confetti({
            particleCount: 100,
            spread: 70,
            origin: { y: 0.6 },
          });
        } catch {}
      } else {
        setErrorMsg(res.message || 'Registration failed');
      }
    } catch (err: any) {
      setErrorMsg(err.message || 'पंजीकरण के दौरान त्रुटि हुई');
    } finally {
      setLoading(false);
    }
  };

  const sponsorPreviewProfile: UserProfile = {
    id: 'sponsor-preview',
    userId: sponsorDetails.sponsorId,
    fullName: sponsorDetails.sponsorName,
    phone: sponsorDetails.maskedPhone || '******',
    email: sponsorDetails.maskedEmail || '***@***.com',
    fullAddress: 'Protected by User Privacy',
    paymentAddress: '******',
    payoutUpiId: '******',
    sponsorId: 'OWNER / ESP SYSTEM',
    sponsorName: 'SANTOSH KUMAR',
    chosenServiceCode: 'ESP-DIRECT',
    chosenServiceName: sponsorDetails.planName || 'VERIFIED SPONSOR',
    joiningFee: 10,
    joiningDate: sponsorDetails.joiningDate || '2024-03-01',
    paymentUtr: 'VERIFIED',
    status: 'active',
    balance: 0,
    totalEarnings: 0,
    referralEarnings: 0,
    promoEarnings: 0,
    totalWithdrawn: 0,
    role: 'member',
    createdAt: '2024-03-01',
    privacySettings: {
      showPhone: false,
      showEmail: false,
      showAddress: false,
    },
  };

  const activePassword = registrationType === 'gamer' ? gamerPassword : formData.password;
  const activeStrength = getPasswordStrength(activePassword);

  // ===================== SUCCESS CREDENTIAL SCREEN =====================
  if (registeredUser) {
    const generatedUsername =
      registeredUser.username ||
      registeredUser.userId.toLowerCase().replace(/[^a-z0-9]/g, '');
    const generatedGamingId =
      registeredUser.gamingId ||
      `ESPGT${(registeredUser.userId || '').replace(/[^a-zA-Z0-9]/g, '').slice(-4) || '01'}`;
    const generatedRoomId =
      registeredUser.personalRoomId || registeredUser.roomAddress || '10001';

    return (
      <div className="max-w-2xl mx-auto py-8 px-4">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6 text-center">
          <div className="w-14 h-14 rounded-full bg-emerald-50 text-[#388e3c] flex items-center justify-center mx-auto border border-emerald-200">
            <CheckCircle2 className="w-8 h-8" />
          </div>

          <div className="space-y-2">
            <p className="text-xs font-bold text-[#388e3c]">
              {registeredUser.status === 'active'
                ? 'Account Active · Fixed Identity Assigned'
                : 'Account Created · Pending Admin Verification'}
            </p>
            <h2 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-900">
              बधाई हो, {registeredUser.fullName}!
            </h2>
            <p className="text-xs sm:text-sm text-slate-600 max-w-lg mx-auto leading-relaxed">
              आपकी स्थायी <strong>User ID</strong>, <strong>@Username</strong> व <strong>Personal Room ID</strong> तैयार है। अब लॉगिन करके अपना <strong>Fixed Profile Setup</strong> पूरा करें।
            </p>
          </div>

          {/* Clean Credentials Grid */}
          <div className="bg-slate-50 border border-slate-200 rounded-xl p-4 sm:p-5 text-left space-y-4">
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-slate-200">
              <div className="flex items-center gap-2">
                <Lock className="w-4 h-4 text-[#2874f0]" />
                <span className="text-xs sm:text-sm font-bold text-slate-900">
                  Fixed Identity Credentials
                </span>
              </div>
              <span className="text-xs font-semibold text-[#388e3c]">Encrypted &amp; Synced</span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-white p-3 rounded-xl border border-slate-200">
                <span className="text-[11px] font-medium text-slate-500 block">User ID</span>
                <div className="flex items-center justify-between gap-1.5 mt-1">
                  <span className="font-mono font-bold text-sm text-slate-900 select-all truncate">
                    {registeredUser.userId}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyCredential('userId', registeredUser.userId)}
                    className="w-10 h-10 rounded-lg bg-slate-100 hover:bg-blue-50 text-[#2874f0] flex items-center justify-center cursor-pointer shrink-0"
                    title="Copy User ID"
                  >
                    {copiedField === 'userId' ? <Check className="w-4 h-4 text-[#388e3c]" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="bg-white p-3 rounded-xl border border-slate-200">
                <span className="text-[11px] font-medium text-slate-500 block">@Username</span>
                <div className="flex items-center justify-between gap-1.5 mt-1">
                  <span className="font-mono font-bold text-sm text-[#2874f0] select-all truncate">
                    @{generatedUsername}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyCredential('username', `@${generatedUsername}`)}
                    className="w-10 h-10 rounded-lg bg-slate-100 hover:bg-blue-50 text-[#2874f0] flex items-center justify-center cursor-pointer shrink-0"
                    title="Copy @Username"
                  >
                    {copiedField === 'username' ? <Check className="w-4 h-4 text-[#388e3c]" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="bg-white p-3 rounded-xl border border-slate-200">
                <span className="text-[11px] font-medium text-slate-500 block">Gaming ID</span>
                <div className="flex items-center justify-between gap-1.5 mt-1">
                  <span className="font-mono font-bold text-sm text-[#fb641b] select-all truncate">
                    {generatedGamingId}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyCredential('gamingId', generatedGamingId)}
                    className="w-10 h-10 rounded-lg bg-slate-100 hover:bg-orange-50 text-[#fb641b] flex items-center justify-center cursor-pointer shrink-0"
                    title="Copy Gaming ID"
                  >
                    {copiedField === 'gamingId' ? <Check className="w-4 h-4 text-[#388e3c]" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="bg-white p-3 rounded-xl border border-slate-200">
                <span className="text-[11px] font-medium text-slate-500 block">Personal Room ID</span>
                <div className="flex items-center justify-between gap-1.5 mt-1">
                  <span className="font-mono font-bold text-sm text-[#388e3c] select-all truncate">
                    #{generatedRoomId}
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyCredential('roomId', generatedRoomId)}
                    className="w-10 h-10 rounded-lg bg-slate-100 hover:bg-emerald-50 text-[#388e3c] flex items-center justify-center cursor-pointer shrink-0"
                    title="Copy Personal Room ID"
                  >
                    {copiedField === 'roomId' ? <Check className="w-4 h-4 text-[#388e3c]" /> : <Copy className="w-4 h-4" />}
                  </button>
                </div>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => {
                  if (onOpenLoginWithCredentials) {
                    onOpenLoginWithCredentials(
                      generatedUsername,
                      registeredUser.accountType === 'gamer' ? 'gaming-room' : 'platform'
                    );
                  } else {
                    onSelectTab('login');
                  }
                }}
                className="fk-btn-orange flex-1 min-h-[48px] inline-flex items-center justify-center gap-2 py-3 px-6 rounded-xl text-sm"
              >
                <Lock className="w-4 h-4" />
                <span>Login &amp; Complete Fixed Profile</span>
                <ArrowRight className="w-4 h-4" />
              </button>

              {registeredUser.accountType === 'gamer' && onOpenLoginWithCredentials && (
                <button
                  type="button"
                  onClick={() => onOpenLoginWithCredentials(generatedUsername, 'gaming-room')}
                  className="fk-btn-blue min-h-[48px] inline-flex items-center justify-center gap-2 py-3 px-5 rounded-xl text-sm"
                >
                  <Gamepad2 className="w-4 h-4" />
                  <span>Gaming Club</span>
                </button>
              )}
            </div>
          </div>

          <div className="text-xs text-slate-600 flex flex-wrap items-center justify-center gap-x-4 gap-y-1">
            <span>Plan: <strong className="text-slate-900">{registeredUser.chosenServiceName} (₹{registeredUser.joiningFee})</strong></span>
            <span aria-hidden="true">·</span>
            <span>Sponsor: <strong className="text-slate-900">{registeredUser.sponsorName}</strong> ({registeredUser.sponsorId})</span>
          </div>

          <div className="pt-2 border-t border-slate-100">
            <h3 className="text-xs font-semibold text-slate-500 mb-3">
              Verified Digital ID Card
            </h3>
            <DigitalIdCard user={registeredUser} settings={settings} />
          </div>
        </div>
      </div>
    );
  }

  // ===================== MAIN CLEAN REGISTRATION PAGE =====================
  return (
    <div className="max-w-3xl mx-auto py-5 sm:py-8 px-1 sm:px-4 pb-16 w-full overflow-x-hidden">
      {/* Top 3D Action Row (Essential Navigation Only) */}
      <div className="flex items-center justify-between gap-3 mb-5">
        <button
          type="button"
          onClick={() => onSelectTab('home')}
          className="btn-3d-navy min-h-[44px] px-4 py-2 rounded-xl text-xs inline-flex items-center gap-1.5"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Home</span>
        </button>

        <button
          type="button"
          onClick={() => {
            if (onOpenLoginWithCredentials) {
              onOpenLoginWithCredentials('', registrationType === 'gamer' ? 'gaming-room' : 'platform');
            } else {
              onSelectTab('login');
            }
          }}
          className="fk-btn-blue min-h-[44px] px-4 py-2 rounded-xl text-xs inline-flex items-center gap-1.5"
        >
          <Lock className="w-3.5 h-3.5" />
          <span>Member Login</span>
        </button>
      </div>

      {/* Clean Page Title */}
      <div className="mb-5 space-y-1">
        <h1 className="font-display text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight">
          Create Your ESP Account
        </h1>
        <p className="text-xs sm:text-sm text-slate-600">
          अपना अकाउंट प्रकार चुनें और तुरंत अपनी User ID व @Username बनाएं।
        </p>
      </div>

      {/* Single Cohesive Registration Card */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden text-slate-900">
        {/* Account Type 3D Selector */}
        <div className="p-4 sm:p-6 bg-slate-50 border-b border-slate-200">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setRegistrationType('gamer');
              }}
              className={`min-h-[60px] p-3.5 rounded-xl text-left flex items-center gap-3 ${
                registrationType === 'gamer' ? 'fk-btn-orange' : 'btn-3d-navy'
              }`}
            >
              <Gamepad2 className={`w-5 h-5 shrink-0 ${registrationType === 'gamer' ? 'text-white' : 'text-[#fb641b]'}`} />
              <div className="min-w-0">
                <span className="block text-sm font-extrabold">Free Gaming Pass (₹0)</span>
                <span className={`block text-xs ${registrationType === 'gamer' ? 'text-orange-100' : 'text-slate-500'}`}>
                  16+ गेम्स व लाइव वॉइस क्लब
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setErrorMsg(null);
                setRegistrationType('business');
              }}
              className={`min-h-[60px] p-3.5 rounded-xl text-left flex items-center gap-3 ${
                registrationType === 'business' ? 'fk-btn-blue' : 'btn-3d-navy'
              }`}
            >
              <Briefcase className={`w-5 h-5 shrink-0 ${registrationType === 'business' ? 'text-white' : 'text-[#2874f0]'}`} />
              <div className="min-w-0">
                <span className="block text-sm font-extrabold">Earning Plan (₹10+)</span>
                <span className={`block text-xs ${registrationType === 'business' ? 'text-blue-100' : 'text-slate-500'}`}>
                  10 प्लान्स व डिजिटल ID कार्ड
                </span>
              </div>
            </button>
          </div>
        </div>

        {/* ===================== 1. FREE GAMER FORM ===================== */}
        {registrationType === 'gamer' && (
          <form onSubmit={handleGamerSubmit} className="p-5 sm:p-7 space-y-5">
            <div className="pb-3 border-b border-slate-100">
              <h2 className="text-base sm:text-lg font-bold text-slate-900">
                Free Gaming &amp; Voice Club Pass
              </h2>
              <p className="text-xs text-slate-500">
                तुरंत User ID व @Username बनाकर गेम्स व वॉइस रूम जॉइन करें।
              </p>
            </div>

            {errorMsg && (
              <div className="bg-rose-50 border border-rose-200 rounded-xl p-3.5 flex items-start gap-2.5 text-rose-800 text-xs font-medium">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Full Name <span className="text-rose-600">*</span>
                </label>
                <input
                  type="text"
                  required
                  value={gamerName}
                  onChange={e => setGamerName(e.target.value)}
                  placeholder="e.g. Rahul Kumar"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-[#2874f0] bg-slate-50 focus:bg-white text-sm text-slate-900 outline-none transition"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="block text-xs font-semibold text-slate-700">
                    Unique @Username <span className="text-rose-600">*</span>
                  </label>
                  <button
                    type="button"
                    onClick={() => setGamerUsername(suggestUsernameFromName(gamerName))}
                    className="text-xs font-semibold text-[#2874f0] hover:underline cursor-pointer"
                  >
                    Auto Suggest
                  </button>
                </div>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[#2874f0]">@</span>
                  <input
                    type="text"
                    required
                    value={gamerUsername}
                    maxLength={24}
                    onChange={e => setGamerUsername(e.target.value.replace(/[^a-zA-Z0-9]/g, '').toLowerCase())}
                    placeholder="rahulkumar01"
                    className="w-full min-h-[44px] pl-8 pr-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-[#2874f0] bg-slate-50 focus:bg-white text-sm font-mono text-slate-900 outline-none transition"
                  />
                </div>
                {regUsernameCheck.message ? (
                  <p
                    className={`text-[11px] font-medium mt-1 ${
                      regUsernameCheck.status === 'available'
                        ? 'text-emerald-600'
                        : regUsernameCheck.status === 'checking'
                        ? 'text-slate-500'
                        : 'text-rose-600'
                    }`}
                  >
                    {regUsernameCheck.message}
                  </p>
                ) : (
                  <p className="text-[11px] text-slate-500 mt-1">केवल a-z और 0-9 (3–24 अक्षर)</p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  10-Digit Mobile Number <span className="text-rose-600">*</span>
                </label>
                <input
                  type="tel"
                  required
                  maxLength={10}
                  value={gamerPhone}
                  onChange={e => {
                    const d = e.target.value.replace(/\D/g, '');
                    const clean10 = d.length > 10 && d.startsWith('91') ? d.slice(2, 12) : d.length > 10 && d.startsWith('0') ? d.slice(1, 11) : d.slice(0, 10);
                    setGamerPhone(clean10);
                  }}
                  placeholder="9876543210"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-[#2874f0] bg-slate-50 focus:bg-white text-sm font-mono text-slate-900 outline-none transition"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Email Address <span className="text-rose-600">*</span>
                </label>
                <input
                  type="email"
                  required
                  value={gamerEmail}
                  onChange={e => setGamerEmail(e.target.value)}
                  placeholder="example@gmail.com"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-[#2874f0] bg-slate-50 focus:bg-white text-sm text-slate-900 outline-none transition"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Sponsor ID or @Username (Optional)
                </label>
                <input
                  type="text"
                  value={gamerSponsorId}
                  onChange={e => setGamerSponsorId(e.target.value.replace(/^@+/, ''))}
                  placeholder="EMO-MOM-MMO or @sponsor"
                  className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl border border-slate-300 focus:border-[#2874f0] bg-slate-50 focus:bg-white text-sm font-mono text-slate-900 outline-none transition"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  Create Password (Min 6 chars) <span className="text-rose-600">*</span>
                </label>
                <div className="relative">
                  <input
                    type={showGamerPassword ? 'text' : 'password'}
                    required
                    value={gamerPassword}
                    onChange={e => setGamerPassword(e.target.value)}
                    placeholder="कम से कम 6 अक्षर"
                    className="w-full min-h-[44px] pl-3.5 pr-12 py-2.5 rounded-xl border border-slate-300 focus:border-[#2874f0] bg-slate-50 focus:bg-white text-sm text-slate-900 outline-none transition"
                  />
                  <button
                    type="button"
                    onClick={() => setShowGamerPassword(prev => !prev)}
                    aria-label={showGamerPassword ? 'Hide password' : 'Show password'}
                    className="absolute right-0.5 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-slate-500 hover:text-slate-900 cursor-pointer"
                  >
                    {showGamerPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                {gamerPassword && (
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                    <div className="flex-1 h-1.5 bg-slate-200 rounded-full overflow-hidden flex gap-0.5">
                      {[1, 2, 3, 4].map(idx => (
                        <div
                          key={idx}
                          className={`flex-1 h-full rounded-full ${idx <= activeStrength.score ? activeStrength.color : 'bg-slate-200'}`}
                        />
                      ))}
                    </div>
                    <span className={`font-semibold ${activeStrength.text}`}>{activeStrength.label}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Clean Security Code Row */}
            <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <KeyRound className="w-4 h-4 text-[#2874f0] shrink-0" />
                <span className="text-xs font-semibold text-slate-700">Security PIN:</span>
                <span className="font-mono font-bold text-sm tracking-widest bg-blue-50 text-[#2874f0] px-3 py-1.5 rounded-lg border border-blue-200 select-none">
                  {securityCode}
                </span>
                <button
                  type="button"
                  onClick={refreshSecurityCode}
                  className="w-9 h-9 rounded-lg border border-slate-200 hover:border-[#2874f0] text-slate-500 hover:text-[#2874f0] flex items-center justify-center cursor-pointer"
                  title="Refresh code"
                  aria-label="Refresh security code"
                >
                  <RefreshCw className="w-4 h-4" />
                </button>
              </div>

              <input
                type="text"
                inputMode="numeric"
                required
                maxLength={6}
                value={inputSecurityCode}
                onChange={e => setInputSecurityCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Enter 6-digit PIN"
                className="w-full sm:w-44 min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 focus:border-[#2874f0] text-center font-mono font-bold text-sm bg-slate-50 focus:bg-white outline-none"
              />
            </div>

            <label className="flex items-start gap-2.5 text-xs text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={agreeTerms}
                onChange={e => setAgreeTerms(e.target.checked)}
                className="mt-0.5 w-4 h-4 rounded border-slate-300 text-[#2874f0] focus:ring-[#2874f0] cursor-pointer"
              />
              <span>
                मैं ESP Platform और ESP Gaming Club की <strong>गोपनीयता नीति व सेवा शर्तों</strong> से सहमत हूँ।
              </span>
            </label>

            <button
              type="submit"
              disabled={gamerLoading}
              className="fk-btn-orange w-full min-h-[48px] py-3 rounded-xl text-sm flex items-center justify-center gap-2 disabled:opacity-60"
            >
              <Sparkles className="w-4 h-4" />
              <span>{gamerLoading ? 'Creating Account...' : 'Create Free Gaming Account'}</span>
            </button>
          </form>
        )}

        {/* ===================== 2. BUSINESS INCOME FLOW ===================== */}
        {registrationType === 'business' && (
          <div>
            {/* Clean Inline Step Bar */}
            <div className="px-5 sm:px-7 py-4 border-b border-slate-100 flex items-center justify-between gap-2 text-xs">
              {[
                { num: 1, label: '1. Account Details' },
                { num: 2, label: '2. Sponsor & Plan' },
                { num: 3, label: '3. Payment Proof' },
              ].map((s, idx) => (
                <React.Fragment key={s.num}>
                  <div className="flex items-center gap-2">
                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center font-bold text-xs shrink-0 ${
                        step === s.num
                          ? 'bg-[#2874f0] text-white'
                          : step > s.num
                          ? 'bg-[#388e3c] text-white'
                          : 'bg-slate-200 text-slate-600'
                      }`}
                    >
                      {step > s.num ? <Check className="w-3.5 h-3.5" /> : s.num}
                    </span>
                    <span className={`font-semibold hidden sm:inline ${step >= s.num ? 'text-slate-900' : 'text-slate-400'}`}>
                      {s.label}
                    </span>
                    <span className={`font-semibold sm:hidden ${step === s.num ? 'text-slate-900' : 'text-slate-400'}`}>
                      Step {s.num}
                    </span>
                  </div>
                  {idx < 2 && <div className="flex-1 h-px bg-slate-200 mx-1" />}
                </React.Fragment>
              ))}
            </div>

            {errorMsg && (
              <div className="mx-5 sm:mx-7 mt-5 bg-rose-50 border border-rose-200 rounded-xl p-3.5 flex items-start gap-2.5 text-rose-800 text-xs font-medium">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            {/* STEP 1 */}
            {step === 1 && (
              <div className="p-5 sm:p-7 space-y-5">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base sm:text-lg font-bold text-slate-900">
                      Step 1: Account &amp; Security Details
                    </h2>
                    <p className="text-xs text-slate-500">
                      अपनी सही जानकारी भरें ताकि डिजिटल ID कार्ड व पेआउट विवरण सुरक्षित रहे।
                    </p>
                  </div>
                  <span className="hidden sm:inline-flex items-center gap-1 text-xs font-semibold text-[#388e3c]">
                    <ShieldCheck className="w-4 h-4" /> Encrypted
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                      Full Name <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Rahul Kumar"
                      value={formData.fullName}
                      onChange={e => setFormData({ ...formData, fullName: e.target.value })}
                      className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none transition"
                      required
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-semibold text-slate-700">
                        Unique @Username <span className="text-rose-600">*</span>
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setFormData(prev => ({
                            ...prev,
                            username: suggestUsernameFromName(prev.fullName),
                          }))
                        }
                        className="text-xs font-semibold text-[#2874f0] hover:underline cursor-pointer"
                      >
                        Auto Suggest
                      </button>
                    </div>
                    <div className="relative">
                      <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-sm font-bold text-[#2874f0]">@</span>
                      <input
                        type="text"
                        required
                        maxLength={24}
                        placeholder="rahulkumar01"
                        value={formData.username}
                        onChange={e =>
                          setFormData({
                            ...formData,
                            username: e.target.value.replace(/[^a-zA-Z0-9]/g, '').toLowerCase(),
                          })
                        }
                        className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl pl-8 pr-3.5 py-2.5 text-sm font-mono text-slate-900 outline-none transition"
                      />
                    </div>
                    {regUsernameCheck.message ? (
                      <p
                        className={`text-[11px] font-medium mt-1 ${
                          regUsernameCheck.status === 'available'
                            ? 'text-emerald-600'
                            : regUsernameCheck.status === 'checking'
                            ? 'text-slate-500'
                            : 'text-rose-600'
                        }`}
                      >
                        {regUsernameCheck.message}
                      </p>
                    ) : (
                      <p className="text-[11px] text-slate-500 mt-1">केवल a-z और 0-9 (बिना symbol)</p>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label className="text-xs font-semibold text-slate-700">
                        Mobile / WhatsApp Number <span className="text-rose-600">*</span>
                      </label>
                      {formData.phone.length === 10 && /^[6-9]/.test(formData.phone) && (
                        <span className="text-[11px] font-semibold text-[#388e3c] flex items-center gap-0.5">
                          <Check className="w-3 h-3" /> Valid
                        </span>
                      )}
                    </div>
                    <div className="relative">
                      <input
                        type="tel"
                        placeholder="9876543210"
                        value={formData.phone}
                        onChange={e => {
                          const d = e.target.value.replace(/\D/g, '');
                          const clean10 = d.length > 10 && d.startsWith('91') ? d.slice(2, 12) : d.length > 10 && d.startsWith('0') ? d.slice(1, 11) : d.slice(0, 10);
                          setFormData({ ...formData, phone: clean10 });
                        }}
                        className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl pl-3.5 pr-10 py-2.5 text-sm font-mono text-slate-900 outline-none transition"
                        required
                      />
                      <Smartphone className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    </div>
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                      Email Address <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="email"
                      placeholder="example@gmail.com"
                      value={formData.email}
                      onChange={e => setFormData({ ...formData, email: e.target.value })}
                      className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none transition"
                      required
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                      Payout UPI ID / Bank <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. yourname@oksbi or @paytm"
                      value={formData.paymentAddress}
                      onChange={e => setFormData({ ...formData, paymentAddress: e.target.value })}
                      className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3.5 py-2.5 text-sm font-mono text-slate-900 outline-none transition"
                      required
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                      City / Full Address (Optional)
                    </label>
                    <input
                      type="text"
                      placeholder="शहर, जिला, राज्य, पिन कोड"
                      value={formData.fullAddress}
                      onChange={e => setFormData({ ...formData, fullAddress: e.target.value })}
                      className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3.5 py-2.5 text-sm text-slate-900 outline-none transition"
                    />
                  </div>
                </div>

                {/* Hairline Divider for Password Section */}
                <div className="pt-4 border-t border-slate-100 space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                        Create Password (Min 6 chars) <span className="text-rose-600">*</span>
                      </label>
                      <div className="relative">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          placeholder="कम से कम 6 अक्षर"
                          value={formData.password}
                          onChange={e => setFormData({ ...formData, password: e.target.value })}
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

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="text-xs font-semibold text-slate-700">
                          Confirm Password <span className="text-rose-600">*</span>
                        </label>
                        {formData.confirmPassword && formData.password === formData.confirmPassword && (
                          <span className="text-[11px] font-semibold text-[#388e3c] flex items-center gap-0.5">
                            <Check className="w-3 h-3" /> Matched
                          </span>
                        )}
                      </div>
                      <div className="relative">
                        <input
                          type={showConfirmPassword ? 'text' : 'password'}
                          placeholder="पासवर्ड दोबारा डालें"
                          value={formData.confirmPassword}
                          onChange={e => setFormData({ ...formData, confirmPassword: e.target.value })}
                          className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl pl-3.5 pr-12 py-2.5 text-sm text-slate-900 outline-none transition"
                          required
                        />
                        <button
                          type="button"
                          onClick={() => setShowConfirmPassword(prev => !prev)}
                          aria-label={showConfirmPassword ? 'Hide confirm password' : 'Show confirm password'}
                          className="absolute right-0.5 top-1/2 -translate-y-1/2 w-11 h-11 flex items-center justify-center text-slate-500 hover:text-slate-900 cursor-pointer"
                        >
                          {showConfirmPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                  </div>

                  {formData.password && (
                    <div className="flex items-center justify-between gap-3 text-xs">
                      <div className="flex-1 h-1.5 bg-slate-200 rounded-full overflow-hidden flex gap-1">
                        {[1, 2, 3, 4].map(idx => (
                          <div
                            key={idx}
                            className={`h-full flex-1 rounded-full transition-all duration-300 ${
                              idx <= activeStrength.score ? activeStrength.color : 'bg-slate-200'
                            }`}
                          />
                        ))}
                      </div>
                      <span className={`font-semibold ${activeStrength.text}`}>{activeStrength.label}</span>
                    </div>
                  )}
                </div>

                {/* Hairline Divider for Security Code */}
                <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <KeyRound className="w-4 h-4 text-[#2874f0] shrink-0" />
                    <span className="text-xs font-semibold text-slate-700">Security PIN:</span>
                    <span className="font-mono font-bold text-sm tracking-widest bg-blue-50 text-[#2874f0] px-3 py-1.5 rounded-lg border border-blue-200 select-none">
                      {securityCode}
                    </span>
                    <button
                      type="button"
                      onClick={refreshSecurityCode}
                      className="w-9 h-9 rounded-lg border border-slate-200 hover:border-[#2874f0] text-slate-500 hover:text-[#2874f0] flex items-center justify-center cursor-pointer"
                      title="Refresh code"
                      aria-label="Refresh security code"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  </div>

                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    placeholder="Enter 6-digit PIN"
                    value={inputSecurityCode}
                    onChange={e => setInputSecurityCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    className="w-full sm:w-44 min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3.5 py-2 text-sm text-slate-900 outline-none font-mono font-bold tracking-widest text-center"
                    required
                  />
                </div>

                <label className="flex items-start gap-2.5 text-xs text-slate-600 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={agreeTerms}
                    onChange={e => setAgreeTerms(e.target.checked)}
                    className="mt-0.5 w-4 h-4 rounded border-slate-300 text-[#2874f0] focus:ring-[#2874f0] cursor-pointer"
                  />
                  <span>
                    मैं EARNING SYSTEM PLATFORM (ESP) की <strong>सेवा शर्तों व गोपनीयता नीति</strong> से सहमत हूँ।
                  </span>
                </label>

                <div className="pt-2 flex justify-end">
                  <button
                    type="button"
                    disabled={step1Checking}
                    onClick={async () => {
                      if (!validateStep1()) return;
                      setStep1Checking(true);
                      try {
                        const cleanUname = formData.username.trim().replace(/[^a-zA-Z0-9]/g, '').toLowerCase() || undefined;
                        const dupCheck = await api.checkIdentityAvailability({
                          phone: formData.phone.trim(),
                          email: formData.email.trim().toLowerCase(),
                          username: cleanUname,
                        });
                        if (!dupCheck.available) {
                          setErrorMsg(dupCheck.message || 'यह मोबाइल नंबर या ईमेल पहले से पंजीकृत है।');
                          return;
                        }
                        setStep(2);
                      } catch (err: any) {
                        setErrorMsg(err?.message || 'सत्यापन में त्रुटि आई। कृपया पुनः प्रयास करें।');
                      } finally {
                        setStep1Checking(false);
                      }
                    }}
                    className="fk-btn-blue w-full sm:w-auto min-h-[46px] inline-flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl text-sm disabled:opacity-60"
                  >
                    <span>{step1Checking ? 'Verifying...' : 'Continue to Sponsor & Plan'}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 2 */}
            {step === 2 && (
              <div className="p-5 sm:p-7 space-y-5">
                <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
                    <UserCheck className="w-5 h-5 text-[#2874f0]" />
                    <span>Step 2: Sponsor &amp; Service Plan</span>
                  </h2>
                  <button
                    type="button"
                    onClick={() => setShowSponsorCard(!showSponsorCard)}
                    className="text-xs font-semibold text-[#2874f0] hover:underline flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>{showSponsorCard ? 'Hide ID Card' : 'Preview Sponsor'}</span>
                  </button>
                </div>

                <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span>
                    Sponsor: <strong className="text-slate-900">{sponsorDetails.sponsorName}</strong>{' '}
                    <span className="font-mono text-[#2874f0] font-semibold">({sponsorDetails.sponsorId})</span>
                  </span>
                  <span className="text-slate-500">Default Owner ID: {settings.ownerSponsorId}</span>
                </div>

                {showSponsorCard && (
                  <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex flex-col items-center">
                    <DigitalIdCard
                      user={sponsorPreviewProfile}
                      settings={settings}
                      compact={false}
                      isVisitorPreview={true}
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                      Sponsor ID or @Username <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="EMO-MOM-MMO / rahulkumar01"
                      value={formData.sponsorId}
                      onChange={e => setFormData({ ...formData, sponsorId: e.target.value.replace(/^@+/, '').trim() })}
                      className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3.5 py-2.5 text-sm text-[#2874f0] font-mono font-semibold outline-none"
                      required
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                      Sponsor Name <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="SANTOSH KUMAR"
                      value={formData.sponsorName}
                      onChange={e => setFormData({ ...formData, sponsorName: e.target.value })}
                      className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3.5 py-2.5 text-sm text-slate-900 font-semibold outline-none"
                      required
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                      Joining Date <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="date"
                      value={formData.joiningDate}
                      onChange={e => setFormData({ ...formData, joiningDate: e.target.value })}
                      className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3.5 py-2.5 text-sm text-slate-900 font-semibold outline-none"
                      required
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                      Select Service Plan <span className="text-rose-600">*</span>
                    </label>
                    <select
                      value={formData.chosenServiceCode}
                      onChange={e => {
                        const code = e.target.value;
                        const s = services.find(x => x.code === code);
                        setFormData({
                          ...formData,
                          chosenServiceCode: code,
                          joiningFee: s?.defaultFee || 10,
                        });
                      }}
                      className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3.5 py-2.5 text-sm text-slate-900 font-semibold outline-none"
                    >
                      {services.map(s => (
                        <option key={s.code} value={s.code}>
                          {s.code} - {s.name} ({s.hindiName})
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                {/* Joining Fee Tiers (3D Tactile Buttons) */}
                <div className="pt-4 border-t border-slate-100 space-y-2.5">
                  <label className="text-xs font-semibold text-slate-700 block">
                    Select Joining Fee Tier <span className="text-rose-600">*</span>
                  </label>
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                    {currentService?.joiningFeeTiers.map(tier => (
                      <button
                        key={tier}
                        type="button"
                        onClick={() => setFormData({ ...formData, joiningFee: tier })}
                        className={`min-h-[56px] py-2.5 px-2 rounded-xl text-xs text-center ${
                          formData.joiningFee === tier ? 'fk-btn-blue' : 'btn-3d-navy'
                        }`}
                      >
                        <span className="block text-base font-extrabold tabular-nums">₹{tier}</span>
                        <span className="text-[11px] opacity-85 font-medium">Plan Fee</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="pt-3 flex items-center justify-between gap-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setStep(1)}
                    className="btn-3d-navy min-h-[44px] inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-sm"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Back</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      if (validateStep2()) setStep(3);
                    }}
                    className="fk-btn-blue min-h-[46px] inline-flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm"
                  >
                    <span>Continue to Payment</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* STEP 3 */}
            {step === 3 && (
              <form onSubmit={handleFinalSubmit} className="p-5 sm:p-7 space-y-5">
                <div className="pb-3 border-b border-slate-100">
                  <h2 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
                    <CreditCard className="w-5 h-5 text-[#2874f0]" />
                    <span>Step 3: UPI Payment &amp; Verification Proof</span>
                  </h2>
                </div>

                <div className="bg-gradient-to-br from-[#2874f0] to-[#1241a3] p-5 rounded-xl text-white flex flex-col md:flex-row items-center justify-between gap-5">
                  <div className="space-y-3 flex-1 text-center md:text-left">
                    <div>
                      <span className="text-xs text-blue-100 font-medium block">Official Recipient</span>
                      <h3 className="text-base font-bold text-white">
                        {settings.adminPayeeName}
                      </h3>
                    </div>

                    <div className="space-y-1">
                      <span className="text-xs text-blue-100 block">UPI ID:</span>
                      <div className="flex items-center justify-center md:justify-start gap-2">
                        <span className="font-mono font-bold text-sm text-slate-900 bg-white px-3 py-1.5 rounded-lg select-all">
                          {settings.adminUpiId}
                        </span>
                        <button
                          type="button"
                          onClick={handleCopyUpi}
                          className="min-h-[36px] px-3 rounded-lg bg-white/20 hover:bg-white/30 text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                          title="Copy UPI ID"
                        >
                          {copiedUpi ? <Check className="w-3.5 h-3.5 text-[#ffe500]" /> : <Copy className="w-3.5 h-3.5" />}
                          <span>{copiedUpi ? 'Copied' : 'Copy'}</span>
                        </button>
                      </div>
                    </div>

                    <div className="text-sm text-blue-100">
                      <span>Amount: </span>
                      <span className="font-mono font-extrabold text-xl text-[#ffe500] ml-1 tabular-nums">
                        ₹{formData.joiningFee}
                      </span>
                      <span className="text-xs text-blue-100 ml-1.5">({formData.chosenServiceCode} Plan)</span>
                    </div>

                    <div>
                      <a
                        href={`upi://pay?pa=${settings.adminUpiId}&pn=${encodeURIComponent(
                          settings.adminPayeeName
                        )}&am=${formData.joiningFee}&cu=INR`}
                        className="min-h-[42px] inline-flex items-center gap-2 text-xs font-bold text-slate-900 bg-[#ffe500] hover:bg-yellow-300 px-4 py-2 rounded-xl transition"
                      >
                        <Smartphone className="w-4 h-4" />
                        <span>Open UPI App (GPay / PhonePe / Paytm)</span>
                      </a>
                    </div>
                  </div>

                  {paymentQrUrl && (
                    <div className="bg-white p-2.5 rounded-xl flex flex-col items-center shrink-0">
                      <img src={paymentQrUrl} alt="UPI QR Code" className="w-32 h-32 sm:w-36 sm:h-36" />
                      <span className="text-[11px] font-bold text-slate-900 mt-1 tabular-nums">
                        Scan &amp; Pay ₹{formData.joiningFee}
                      </span>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                      12-Digit UPI UTR / Ref Number <span className="text-rose-600">*</span>
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. 407812938471"
                      value={formData.paymentUtr}
                      onChange={e => setFormData({ ...formData, paymentUtr: e.target.value })}
                      className="w-full min-h-[44px] bg-slate-50 border border-slate-300 focus:border-[#2874f0] focus:bg-white rounded-xl px-3.5 py-2.5 text-sm text-slate-900 font-mono font-bold outline-none"
                      required
                    />
                  </div>

                  <div>
                    <label className="text-xs font-semibold text-slate-700 block mb-1.5">
                      Payment Screenshot (Optional)
                    </label>
                    <label className="min-h-[44px] flex items-center justify-center gap-2 bg-slate-50 border border-dashed border-slate-300 hover:border-[#2874f0] rounded-xl px-3.5 py-2.5 text-xs text-slate-700 cursor-pointer transition">
                      <Upload className="w-4 h-4 text-[#388e3c]" />
                      <span className="truncate font-semibold">
                        {formData.paymentScreenshot ? 'Screenshot Selected ✓' : 'Upload Payment Image'}
                      </span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleScreenshotChange}
                        className="hidden"
                      />
                    </label>
                  </div>
                </div>

                <div className="pt-3 flex items-center justify-between gap-3 border-t border-slate-100">
                  <button
                    type="button"
                    onClick={() => setStep(2)}
                    className="btn-3d-navy min-h-[44px] inline-flex items-center gap-1.5 px-5 py-2 rounded-xl text-sm"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Back</span>
                  </button>

                  <button
                    type="submit"
                    disabled={loading}
                    className="fk-btn-orange min-h-[46px] inline-flex items-center gap-2 px-6 py-2.5 rounded-xl text-sm disabled:opacity-50"
                  >
                    <Sparkles className="w-4 h-4" />
                    <span>{loading ? 'Processing...' : 'Complete Registration'}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
