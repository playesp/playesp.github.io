import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Clock,
  Gift,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import type { GiftHistoryRecord, UserCompleteProfileBundle } from '../types/index.ts';
import { api } from '../services/api.ts';

type GiftHistoryBundleData = NonNullable<UserCompleteProfileBundle['giftHistory']>;

interface GiftHistoryViewProps {
  userId: string;
  userName?: string;
  initialData?: GiftHistoryBundleData | null;
  variant?: 'sheet' | 'dashboard';
  onOpenGiftWall?: () => void;
  onGiftSummarySync?: (summary: GiftHistoryBundleData) => void;
}

export const GiftHistoryView: React.FC<GiftHistoryViewProps> = ({
  userId,
  userName,
  initialData,
  variant = 'sheet',
  onOpenGiftWall,
  onGiftSummarySync,
}) => {
  const [ledgerData, setLedgerData] = useState<GiftHistoryBundleData | null>(initialData || null);
  const [loading, setLoading] = useState<boolean>(!initialData);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [directionTab, setDirectionTab] = useState<'all' | 'received' | 'sent'>('all');
  const [contextFilter, setContextFilter] = useState<'all' | 'voice_room' | 'family_chat' | 'profile'>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  useEffect(() => {
    if (initialData) {
      setLedgerData(initialData);
      setLoading(false);
    }
  }, [initialData]);

  const fetchLatestFromLedger = useCallback(
    async (isManualRefresh = false) => {
      if (!userId) return;
      if (isManualRefresh) setRefreshing(true);
      else if (!ledgerData) setLoading(true);
      setErrorMsg(null);

      try {
        const res = await api.getGiftHistory(userId, { limit: 250 });
        if (res.success) {
          const nextSummary: GiftHistoryBundleData = {
            sent: res.sent || [],
            received: res.received || [],
            all: res.all || [],
            totalSentCoins: Number(res.totalSentCoins || 0),
            totalReceivedCharms: Number(res.totalReceivedCharms || 0),
            totalReceivedCoinsReturn: Number(res.totalReceivedCoinsReturn || 0),
            totalReceivedGiftItems: Number(res.totalReceivedGiftItems || 0),
            totalSentCount: Number(res.totalSentCount ?? res.sent?.length ?? 0),
            totalReceivedCount: Number(res.totalReceivedCount ?? res.received?.length ?? 0),
            totalCashbackCoins: Number(res.totalCashbackCoins || 0),
            ledgerSource: res.ledgerSource || 'backend_ledger',
            resolvedUserId: res.resolvedUserId || userId,
            ledgerUpdatedAt: res.ledgerUpdatedAt || new Date().toISOString(),
          };
          setLedgerData(nextSummary);
          onGiftSummarySync?.(nextSummary);
        }
      } catch (err: any) {
        setErrorMsg(err?.message || 'गिफ्ट लेजर लोड करने में समस्या आई।');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [userId, onGiftSummarySync]
  );

  useEffect(() => {
    void fetchLatestFromLedger(false);
  }, [userId]);

  const resolvedIdLower = String(ledgerData?.resolvedUserId || userId || '').trim().toLowerCase();

  const allRecords = useMemo<GiftHistoryRecord[]>(() => {
    const raw = ledgerData?.all || [];
    const seen = new Set<string>();
    const clean: GiftHistoryRecord[] = [];
    for (const item of raw) {
      if (!item || !item.id) continue;
      const k = String(item.id).toLowerCase();
      if (seen.has(k)) continue;
      seen.add(k);
      clean.push(item);
    }
    return clean.sort(
      (a, b) => (Date.parse(String(b.createdAt || '')) || 0) - (Date.parse(String(a.createdAt || '')) || 0)
    );
  }, [ledgerData]);

  const sentRecords = useMemo(() => {
    if (Array.isArray(ledgerData?.sent) && ledgerData.sent.length > 0) {
      return ledgerData.sent;
    }
    return allRecords.filter((g) => String(g.senderId || '').trim().toLowerCase() === resolvedIdLower);
  }, [ledgerData?.sent, allRecords, resolvedIdLower]);

  const receivedRecords = useMemo(() => {
    if (Array.isArray(ledgerData?.received) && ledgerData.received.length > 0) {
      return ledgerData.received;
    }
    return allRecords.filter((g) => String(g.recipientId || '').trim().toLowerCase() === resolvedIdLower);
  }, [ledgerData?.received, allRecords, resolvedIdLower]);

  const totals = useMemo(() => {
    const sentCoinsComputed = sentRecords.reduce(
      (sum, g) => sum + Math.max(0, Number(g.coinsSpent ?? g.coinCost ?? 0)),
      0
    );
    const recvCharmsComputed = receivedRecords.reduce(
      (sum, g) => sum + Math.max(0, Number(g.charmsEarned ?? g.charmValue ?? 0)),
      0
    );
    const recvCoinsReturnComputed = receivedRecords.reduce(
      (sum, g) => sum + Math.max(0, Number(g.recipientCoinsReturn ?? 0)),
      0
    );
    const recvItemsComputed = receivedRecords.reduce(
      (sum, g) => sum + Math.max(1, Number(g.quantity || 1)),
      0
    );
    const cashbackComputed = sentRecords.reduce(
      (sum, g) => sum + Math.max(0, Number(g.cashbackCoins ?? 0)),
      0
    );

    return {
      sentCount: Math.max(Number(ledgerData?.totalSentCount ?? 0), sentRecords.length),
      receivedCount: Math.max(Number(ledgerData?.totalReceivedCount ?? 0), receivedRecords.length),
      receivedItems: Math.max(Number(ledgerData?.totalReceivedGiftItems ?? 0), recvItemsComputed),
      allCount: allRecords.length,
      sentCoins: Math.max(Number(ledgerData?.totalSentCoins ?? 0), sentCoinsComputed),
      receivedCharms: Math.max(Number(ledgerData?.totalReceivedCharms ?? 0), recvCharmsComputed),
      receivedCoinsReturn: Math.max(Number(ledgerData?.totalReceivedCoinsReturn ?? 0), recvCoinsReturnComputed),
      cashbackCoins: Math.max(Number(ledgerData?.totalCashbackCoins ?? 0), cashbackComputed),
    };
  }, [ledgerData, sentRecords, receivedRecords, allRecords]);

  const filteredRecords = useMemo(() => {
    const baseList =
      directionTab === 'sent'
        ? sentRecords
        : directionTab === 'received'
        ? receivedRecords
        : allRecords;

    const q = searchQuery.trim().toLowerCase();
    return baseList.filter((item) => {
      if (contextFilter !== 'all' && item.context !== contextFilter) {
        return false;
      }
      if (q) {
        const hay = `${item.giftName} ${item.giftId} ${item.senderName} ${item.senderId} ${item.recipientName} ${item.recipientId || ''} ${item.roomId || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [directionTab, sentRecords, receivedRecords, allRecords, contextFilter, searchQuery]);

  const sourceLabel =
    ledgerData?.ledgerSource === 'backend_ledger'
      ? 'Verified Backend Ledger'
      : ledgerData?.ledgerSource === 'cloud_vault'
      ? 'Cloud Vault Synced'
      : 'Synced Ledger';

  const isDashboard = variant === 'dashboard';

  return (
    <div className={isDashboard ? 'space-y-4 animate-fadeIn' : 'space-y-3'}>
      {/* Ledger Trust & Sync Banner */}
      <div className="rounded-xl bg-gradient-to-r from-slate-900 via-indigo-950 to-slate-900 text-white px-3.5 py-2.5 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-2 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
            <ShieldCheck className="w-4 h-4 text-emerald-300" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-xs font-black tracking-tight truncate">
                {userName ? `${userName} · Gift Ledger` : 'Gift Sent & Received Ledger'}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 border border-emerald-400/30 text-emerald-200 text-[9px] font-bold">
                {sourceLabel}
              </span>
            </div>
            <div className="text-[10px] text-slate-300 font-mono truncate">
              ID: {ledgerData?.resolvedUserId || userId}
              {ledgerData?.ledgerUpdatedAt
                ? ` · Synced ${new Date(ledgerData.ledgerUpdatedAt).toLocaleTimeString('hi-IN', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}`
                : ''}
            </div>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void fetchLatestFromLedger(true)}
          disabled={refreshing}
          className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 border border-white/15 text-white text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50 transition shrink-0"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? 'Syncing...' : 'Sync Ledger'}</span>
        </button>
      </div>

      {/* KPI Totals Cards (Never double-counted) */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
        <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200">
          <div className="flex items-center justify-between gap-1 text-[10px] font-bold text-emerald-700 uppercase">
            <span>Received Gifts</span>
            <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600" />
          </div>
          <div className="text-base sm:text-lg font-black text-emerald-950 tabular-nums mt-0.5">
            {totals.receivedCount.toLocaleString()} ({totals.receivedItems.toLocaleString()} pcs)
          </div>
          <div className="text-[11px] font-extrabold text-emerald-700 tabular-nums flex items-center gap-1.5 flex-wrap">
            <span>+{totals.receivedCharms.toLocaleString()} ✨</span>
            <span className="text-amber-700">+{totals.receivedCoinsReturn.toLocaleString()} 🪙 Return</span>
          </div>
        </div>

        <div className="p-3 rounded-xl bg-rose-50 border border-rose-200">
          <div className="flex items-center justify-between gap-1 text-[10px] font-bold text-rose-700 uppercase">
            <span>Sent Gifts</span>
            <ArrowUpRight className="w-3.5 h-3.5 text-rose-600" />
          </div>
          <div className="text-base sm:text-lg font-black text-rose-950 tabular-nums mt-0.5">
            {totals.sentCount.toLocaleString()} Gifts
          </div>
          <div className="text-[11px] font-extrabold text-rose-700 tabular-nums">
            -{totals.sentCoins.toLocaleString()} 🪙 Coins
          </div>
        </div>

        <div className="col-span-2 sm:col-span-1 p-3 rounded-xl bg-amber-50 border border-amber-200 flex sm:flex-col items-center sm:items-start justify-between">
          <div>
            <div className="text-[10px] font-bold text-amber-800 uppercase">
              Gift Coins Return &amp; Cashback
            </div>
            <div className="text-base font-black text-amber-950 tabular-nums mt-0.5">
              +{(totals.receivedCoinsReturn + totals.cashbackCoins).toLocaleString()} 🪙
            </div>
          </div>
          <div className="text-[10px] font-extrabold text-amber-800 tabular-nums">
            Recv: +{totals.receivedCoinsReturn.toLocaleString()} · Combo: +{totals.cashbackCoins.toLocaleString()}
          </div>
        </div>
      </div>

      {/* Direction Segmented Tabs */}
      <div className="grid grid-cols-3 gap-1.5 text-xs font-black">
        {(
          [
            ['all', `All (${totals.allCount})`],
            ['received', `📥 Received (${totals.receivedCount})`],
            ['sent', `📤 Sent (${totals.sentCount})`],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setDirectionTab(key)}
            className={`py-2 px-2 rounded-xl border cursor-pointer transition text-center truncate ${
              directionTab === key
                ? key === 'received'
                  ? 'bg-emerald-600 border-emerald-600 text-white shadow-xs'
                  : key === 'sent'
                  ? 'bg-rose-600 border-rose-600 text-white shadow-xs'
                  : 'bg-[#2874f0] border-[#2874f0] text-white shadow-xs'
                : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Search + Context Filter Row */}
      <div className="space-y-2">
        <div className="relative flex items-center">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="गिफ्ट, नाम, User ID या Room # खोजें..."
            className="w-full bg-slate-50 border border-slate-200 focus:border-[#2874f0] focus:bg-white rounded-xl pl-8 pr-8 py-2 text-xs font-semibold text-slate-800 outline-none transition"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              className="absolute right-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
              title="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar text-[11px] font-bold">
          {(
            [
              ['all', 'All Sources'],
              ['voice_room', '🎙️ Voice Room'],
              ['family_chat', '🛡️ Family Chat'],
              ['profile', '👤 Profile'],
            ] as const
          ).map(([ctx, label]) => (
            <button
              key={ctx}
              type="button"
              onClick={() => setContextFilter(ctx)}
              className={`px-2.5 py-1 rounded-lg border shrink-0 cursor-pointer transition ${
                contextFilter === ctx
                  ? 'bg-slate-900 border-slate-900 text-white'
                  : 'bg-white border-slate-200 text-slate-600 hover:bg-slate-50'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {errorMsg && (
        <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-amber-800 text-[11px] font-semibold">
          ⚠️ {errorMsg}
        </div>
      )}

      {/* Records List */}
      {loading ? (
        <div className="py-10 text-center space-y-2 bg-slate-50 rounded-2xl border border-slate-200">
          <RefreshCw className="w-5 h-5 text-[#2874f0] animate-spin mx-auto" />
          <p className="text-xs font-bold text-slate-600">
            सुरक्षित बैकएंड लेजर से गिफ्ट हिस्ट्री लोड हो रही है...
          </p>
        </div>
      ) : filteredRecords.length === 0 ? (
        <div className="p-6 rounded-2xl bg-slate-50 border border-dashed border-slate-300 text-center space-y-2">
          <Gift className="w-7 h-7 text-slate-300 mx-auto" />
          <p className="text-xs font-bold text-slate-600">
            {searchQuery || contextFilter !== 'all'
              ? 'इस फ़िल्टर के लिए कोई गिफ्ट लेनदेन नहीं मिला।'
              : directionTab === 'sent'
              ? 'आपने अभी तक कोई गिफ्ट नहीं भेजा है।'
              : directionTab === 'received'
              ? 'आपको अभी तक कोई गिफ्ट प्राप्त नहीं हुआ है।'
              : 'अभी तक कोई गिफ्ट भेजा या प्राप्त नहीं हुआ है।'}
          </p>
          {(searchQuery || contextFilter !== 'all') && (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setContextFilter('all');
              }}
              className="px-3 py-1 rounded-lg bg-white border border-slate-300 text-[11px] font-bold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              फ़िल्टर साफ़ करें
            </button>
          )}
        </div>
      ) : (
        <div
          className={`space-y-2 overflow-y-auto pr-0.5 ${
            isDashboard ? 'max-h-[540px]' : 'max-h-[44dvh]'
          }`}
        >
          {filteredRecords.map((g) => {
            const isSentByMe =
              String(g.senderId || '').trim().toLowerCase() === resolvedIdLower;
            const totalCoins = Math.max(0, Number(g.coinsSpent ?? g.coinCost ?? 0));
            const totalCharms = Math.max(0, Number(g.charmsEarned ?? g.charmValue ?? 0));
            const cashback = Math.max(0, Number(g.cashbackCoins ?? 0));
            const qty = Math.max(1, Number(g.quantity || 1));

            const cleanRecipientId =
              g.recipientId &&
              g.recipientId !== 'STAGE' &&
              g.recipientId !== g.recipientName
                ? ` (${g.recipientId})`
                : '';

            const partnerLine = isSentByMe
              ? `To: ${g.recipientName || g.recipientId || 'Voice Stage'}${cleanRecipientId}`
              : `From: ${g.senderName || g.senderId} (${g.senderId})`;

            const contextBadge =
              g.context === 'family_chat'
                ? '🛡️ Family Chat'
                : g.context === 'profile'
                ? '👤 Profile Gift'
                : '🎙️ Voice Room';

            return (
              <div
                key={g.id}
                className="p-3 rounded-xl border border-slate-200 bg-white hover:border-slate-300 transition flex items-center justify-between gap-2.5 text-xs"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div
                    className={`w-10 h-10 rounded-xl border flex items-center justify-center text-xl shrink-0 ${
                      isSentByMe
                        ? 'bg-rose-50 border-rose-200'
                        : 'bg-emerald-50 border-emerald-200'
                    }`}
                  >
                    {g.giftIcon || '🎁'}
                  </div>

                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-black text-slate-900">
                        {g.giftName}
                      </span>
                      <span className="px-1.5 py-0.2 rounded bg-slate-100 border border-slate-200 text-slate-700 font-mono text-[10px] font-black">
                        x{qty}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[9px] font-black uppercase ${
                          isSentByMe
                            ? 'bg-rose-100 text-rose-700'
                            : 'bg-emerald-100 text-emerald-700'
                        }`}
                      >
                        {isSentByMe ? 'SENT' : 'RECEIVED'}
                      </span>
                      {g.ledgerVerified !== false && (
                        <span title="Backend Ledger Verified" className="inline-flex shrink-0">
                          <ShieldCheck className="w-3 h-3 text-emerald-600" />
                        </span>
                      )}
                    </div>

                    <div className="text-[11px] font-semibold text-slate-700 truncate mt-0.5">
                      {partnerLine}
                    </div>

                    <div className="text-[10px] text-slate-500 flex items-center gap-1.5 flex-wrap mt-0.5">
                      <span>{contextBadge}</span>
                      {g.roomId && <span>· Room #{g.roomId}</span>}
                      <span className="inline-flex items-center gap-0.5">
                        · <Clock className="w-2.5 h-2.5" />{' '}
                        {new Date(g.createdAt).toLocaleString('hi-IN')}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="text-right shrink-0 space-y-0.5">
                  {isSentByMe ? (
                    <>
                      <div className="font-mono text-xs font-black text-rose-600 tabular-nums">
                        -{totalCoins.toLocaleString()} 🪙
                      </div>
                      {cashback > 0 && (
                        <div className="text-[9.5px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 rounded tabular-nums inline-block">
                          +{cashback.toLocaleString()} 🪙 Cashback
                        </div>
                      )}
                      {qty > 1 && g.unitCoinCost && (
                        <div className="text-[9px] text-slate-400 font-mono tabular-nums">
                          @{g.unitCoinCost}/unit
                        </div>
                      )}
                    </>
                  ) : (
                    <>
                      <div className="font-mono text-xs font-black text-emerald-700 tabular-nums">
                        +{totalCharms.toLocaleString()} ✨ Charms
                      </div>
                      {Number(g.recipientCoinsReturn || 0) > 0 ? (
                        <div className="text-[9.5px] font-black text-amber-800 bg-amber-50 border border-amber-200 px-1.5 py-0.2 rounded tabular-nums inline-block">
                          +{Number(g.recipientCoinsReturn).toLocaleString()} 🪙 Return
                        </div>
                      ) : (
                        <div className="text-[9.5px] font-bold text-slate-500 font-mono tabular-nums">
                          🪙 {totalCoins.toLocaleString()} Value
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {onOpenGiftWall && (
        <button
          type="button"
          onClick={onOpenGiftWall}
          className="w-full py-2.5 rounded-xl bg-gradient-to-r from-rose-500 to-pink-600 hover:brightness-105 text-white text-xs font-black flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition"
        >
          <Sparkles className="w-3.5 h-3.5" />
          <span>Full 23-Gift Collection Wall देखें</span>
        </button>
      )}
    </div>
  );
};
