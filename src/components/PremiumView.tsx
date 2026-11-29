import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Crown,
  History,
  ImagePlus,
  Loader2,
  QrCode,
  ShieldCheck,
  Sparkles,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import {
  PaymentHistoryItem,
  PaymentRequest,
  PaymentSettings,
  PremiumPlan,
  UserSubscription,
} from '../types/ai';
import { setSubscriptionEntitlementToken } from '../lib/api';
import {
  compressImageToDataUrl,
  DEFAULT_PREMIUM_PLANS,
  fetchAutoIpPaymentStatus,
  fetchBackendPaymentSettings,
  fetchTrustedServerNowMs,
  formatCountdown,
  formatDurationLabel,
  mergePaymentSettings,
  normalizeUtrInput,
  submitAutoIpPayment,
  subscribePaymentSettings,
  subscribePremiumPlans,
} from '../services/paymentService';

interface PremiumViewProps {
  onRefreshQuota: () => void;
  onBackToChat: () => void;
}

export const PremiumView: React.FC<PremiumViewProps> = ({
  onRefreshQuota,
  onBackToChat,
}) => {
  const [firestoreSettings, setFirestoreSettings] = useState<PaymentSettings | null>(null);
  const [backendSettings, setBackendSettings] = useState<PaymentSettings | null>(null);
  const settings = useMemo(
    () => mergePaymentSettings(firestoreSettings, backendSettings),
    [firestoreSettings, backendSettings]
  );
  const [plans, setPlans] = useState<PremiumPlan[]>([]);
  const [subscription, setSubscription] = useState<UserSubscription | null>(null);
  const [requests, setRequests] = useState<PaymentRequest[]>([]);
  const [history, setHistory] = useState<PaymentHistoryItem[]>([]);
  const [visitorLabel, setVisitorLabel] = useState<string>('Auto-IP Session');

  const [selectedPlanId, setSelectedPlanId] = useState<string>('');
  const [payerName, setPayerName] = useState('');
  const [utrInput, setUtrInput] = useState('');
  const [screenshotData, setScreenshotData] = useState('');
  const [screenshotName, setScreenshotName] = useState('');
  const [copiedUpi, setCopiedUpi] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitSuccessId, setSubmitSuccessId] = useState<string | null>(null);
  const [loadingPlans, setLoadingPlans] = useState(true);

  // Trusted server clock offset: trustedNowMs = Date.now() + clockOffsetMs
  const [clockOffsetMs, setClockOffsetMs] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const expiryHandledRef = useRef<string | null>(null);
  const checkoutSectionRef = useRef<HTMLDivElement>(null);
  const screenshotInputRef = useRef<HTMLInputElement>(null);

  // Sync trusted server clock on mount and every 30s
  useEffect(() => {
    let active = true;
    const syncClock = async () => {
      const t0 = Date.now();
      const serverMs = await fetchTrustedServerNowMs();
      const rttHalf = Math.round((Date.now() - t0) / 2);
      if (active) {
        setClockOffsetMs(serverMs + rttHalf - Date.now());
      }
    };
    void syncClock();
    const syncInterval = setInterval(() => void syncClock(), 30_000);
    return () => {
      active = false;
      clearInterval(syncInterval);
    };
  }, []);

  // Live 1-second tick for countdown
  useEffect(() => {
    const tick = setInterval(() => {
      setNowMs(Date.now() + clockOffsetMs);
    }, 1000);
    setNowMs(Date.now() + clockOffsetMs);
    return () => clearInterval(tick);
  }, [clockOffsetMs]);

  // Public payment settings & active plans listeners
  useEffect(() => {
    const unsubSettings = subscribePaymentSettings(
      (data) => setFirestoreSettings(data),
      () => {}
    );
    const unsubPlans = subscribePremiumPlans(
      false,
      (items) => {
        setPlans(items);
        setLoadingPlans(false);
      },
      () => setLoadingPlans(false)
    );
    return () => {
      unsubSettings();
      unsubPlans();
    };
  }, []);

  // Auto-IP visitor subscription, requests, and history polling (zero login required)
  const syncAutoIpStatus = useCallback(async () => {
    try {
      const [snap, backendPay] = await Promise.all([
        fetchAutoIpPaymentStatus(),
        fetchBackendPaymentSettings(),
      ]);
      if (backendPay) {
        setBackendSettings(backendPay);
      }
      setVisitorLabel(snap.visitorLabel || 'Auto-IP Session');
      setRequests(snap.requests);
      setHistory(snap.history);

      if (snap.subscription.status !== 'NONE') {
        const mappedSub: UserSubscription = {
          userId: snap.visitorId,
          userEmail: snap.visitorLabel,
          planId: snap.subscription.planId || '',
          planName: snap.subscription.planName || 'Premium',
          status: snap.subscription.active ? 'ACTIVE' : 'EXPIRED',
          requestId: snap.requests.find((r) => r.status === 'APPROVED')?.id || 'auto_ip',
          activatedAtMs: snap.subscription.activatedAtMs || 0,
          expiresAtMs: snap.subscription.expiresAtMs || 0,
          approvedBy: 'Verified by Server',
          entitlementToken: snap.subscription.entitlementToken || '',
          updatedAtMs: snap.serverNowMs,
        };
        setSubscription(mappedSub);
        if (snap.subscription.active && snap.subscription.entitlementToken) {
          setSubscriptionEntitlementToken(snap.subscription.entitlementToken);
        } else {
          setSubscriptionEntitlementToken(null);
        }
      } else {
        setSubscription(null);
        setSubscriptionEntitlementToken(null);
      }
    } catch {
      // Keep last known UI state on transient offline moment
    }
  }, []);

  useEffect(() => {
    void syncAutoIpStatus();
    const poll = setInterval(() => void syncAutoIpStatus(), 5_000);
    return () => clearInterval(poll);
  }, [syncAutoIpStatus]);

  const effectivePlans = useMemo(() => {
    if (plans.length > 0) return plans;
    // Preview fallback only for UI visibility before Admin seeds Firestore plans
    return DEFAULT_PREMIUM_PLANS.map((p) => ({ ...p, updatedAtMs: 0 }));
  }, [plans]);

  const plansExistInDb = plans.length > 0;

  useEffect(() => {
    if (effectivePlans.length > 0 && !effectivePlans.some((p) => p.id === selectedPlanId)) {
      setSelectedPlanId(effectivePlans[Math.min(1, effectivePlans.length - 1)].id);
    }
  }, [effectivePlans, selectedPlanId]);

  const selectedPlan = useMemo(
    () => effectivePlans.find((p) => p.id === selectedPlanId) || effectivePlans[0] || null,
    [effectivePlans, selectedPlanId]
  );

  // Server-trusted remaining premium time & automatic expiration transition
  const remainingMs = useMemo(() => {
    if (!subscription) return 0;
    return Math.max(0, subscription.expiresAtMs - nowMs);
  }, [subscription, nowMs]);

  const isPremiumActive = Boolean(
    subscription && subscription.status === 'ACTIVE' && remainingMs > 0
  );
  const isPremiumExpired = Boolean(
    subscription && (subscription.status === 'EXPIRED' || remainingMs <= 0)
  );

  useEffect(() => {
    if (
      subscription &&
      subscription.status === 'ACTIVE' &&
      subscription.expiresAtMs <= nowMs &&
      expiryHandledRef.current !== `${subscription.requestId}:${subscription.expiresAtMs}`
    ) {
      expiryHandledRef.current = `${subscription.requestId}:${subscription.expiresAtMs}`;
      setSubscriptionEntitlementToken(null);
      void syncAutoIpStatus().then(() => onRefreshQuota());
    }
  }, [subscription, nowMs, syncAutoIpStatus, onRefreshQuota]);

  const latestPendingRequest = useMemo(
    () => requests.find((r) => r.status === 'PENDING') || null,
    [requests]
  );

  const handleCopyUpi = async () => {
    if (!settings?.upiId) return;
    try {
      await navigator.clipboard.writeText(settings.upiId);
      setCopiedUpi(true);
      setTimeout(() => setCopiedUpi(false), 1800);
    } catch {
      // Clipboard blocked in restricted iframe
    }
  };

  const handleScreenshotPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSubmitError(null);
    try {
      const compressed = await compressImageToDataUrl(file, 900, 380_000);
      setScreenshotData(compressed);
      setScreenshotName(file.name);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to process payment screenshot.'
      );
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPlan || !plansExistInDb) {
      setSubmitError('Subscription plans are being initialized by the administrator.');
      return;
    }
    if (!settings?.paymentsEnabled) {
      setSubmitError('Manual UPI payments are currently paused by the administrator.');
      return;
    }
    const cleanUtr = normalizeUtrInput(utrInput);
    if (cleanUtr.length < 6 || cleanUtr.length > 40) {
      setSubmitError('Enter a valid UTR / UPI Transaction Reference (6–40 letters/digits).');
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    setSubmitSuccessId(null);

    try {
      const created = await submitAutoIpPayment({
        plan: selectedPlan,
        utr: cleanUtr,
        screenshotData,
        payerLabel: payerName.trim(),
      });
      setSubmitSuccessId(created.id);
      setUtrInput('');
      setPayerName('');
      setScreenshotData('');
      setScreenshotName('');
      await syncAutoIpStatus();
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Could not submit payment request. Please retry.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const statusBadge = isPremiumActive
    ? {
        label: 'ACTIVE PREMIUM',
        cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
      }
    : isPremiumExpired
      ? {
          label: 'EXPIRED',
          cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
        }
      : {
          label: 'FREE TIER',
          cls: 'bg-white/[0.06] text-[#9CA3AF] border-white/10',
        };

  const canAcceptPayments = Boolean(
    settings?.paymentsEnabled && (settings.qrImageData || settings.upiId) && plansExistInDb
  );

  return (
    <div className="max-w-[1080px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 text-[12px] font-medium text-[var(--accent-secondary)] uppercase tracking-wider mb-2">
            <Crown className="w-4 h-4" />
            <span>Time-Based Premium Access</span>
          </div>
          <h1 className="text-[26px] sm:text-[32px] font-medium tracking-tight text-white">
            Unlimited Uncensored AI
          </h1>
          <p className="text-[14px] text-[#9CA3AF] mt-1 max-w-2xl">
            Remove daily 2 Q&amp;A limits with instant time-based passes. Pay via UPI QR, submit
            your UTR reference, and unlock full speed once verified.
          </p>
        </div>

        {isPremiumActive && (
          <button
            type="button"
            onClick={onBackToChat}
            className="h-10 px-5 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-white text-[13px] font-medium inline-flex items-center gap-2 self-start sm:self-auto cursor-pointer transition-colors"
          >
            <Sparkles className="w-4 h-4" />
            <span>Start Unlimited Chat</span>
          </button>
        )}
      </div>

      {/* User Subscription Status Dashboard */}
      <div className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-[var(--border-hairline)] pb-4">
          <div className="flex items-center gap-3">
            <div
              className={`w-11 h-11 rounded-2xl flex items-center justify-center border ${
                isPremiumActive
                  ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                  : isPremiumExpired
                    ? 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                    : 'bg-[var(--accent-soft)] border-[var(--accent-border)] text-[var(--accent-secondary)]'
              }`}
            >
              <Crown className="w-5 h-5" />
            </div>
            <div>
              <p className="text-[12px] text-[#9CA3AF]">Current Subscription Status</p>
              <div className="flex items-center gap-2.5 mt-0.5 flex-wrap">
                <h2 className="text-[18px] font-medium text-white">
                  {subscription ? `${subscription.planName} Plan` : 'Free Daily Plan (2 Q&A / day)'}
                </h2>
                <span
                  className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${statusBadge.cls}`}
                >
                  {statusBadge.label}
                </span>
              </div>
            </div>
          </div>

          {isPremiumActive && (
            <div className="rounded-2xl bg-[var(--surface-high)] border border-emerald-500/25 px-4 py-2.5 text-left sm:text-right">
              <p className="text-[11px] uppercase tracking-wider text-emerald-300/90 font-medium">
                Remaining Premium Time
              </p>
              <p className="text-[22px] font-semibold font-mono text-white tabular-nums mt-0.5">
                {formatCountdown(remainingMs)}
              </p>
            </div>
          )}
        </div>

        {/* Expired Alert Banner */}
        <AnimatePresence>
          {isPremiumExpired && (
            <motion.div
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              className="rounded-2xl bg-amber-950/35 border border-amber-500/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
            >
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <p className="text-[14px] font-medium text-amber-200">
                    Your {subscription?.planName} subscription has expired
                  </p>
                  <p className="text-[12px] text-amber-200/75 mt-0.5">
                    Premium privileges have automatically ended. Choose a plan below to purchase
                    another time-based pass.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  checkoutSectionRef.current?.scrollIntoView({ behavior: 'smooth' })
                }
                className="h-9 px-4 rounded-full bg-amber-500 hover:bg-amber-400 text-black text-[12px] font-semibold shrink-0 cursor-pointer transition-colors"
              >
                Purchase New Plan
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Pending Verification Banner */}
        {latestPendingRequest && (
          <div className="rounded-2xl bg-[#1989CE]/10 border border-[#1989CE]/30 p-4 flex items-start gap-3">
            <Clock className="w-5 h-5 text-[var(--accent-secondary)] shrink-0 mt-0.5 animate-pulse" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-[14px] font-medium text-white">
                  Payment Verification Pending
                </p>
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-500/15 text-amber-300 border border-amber-500/30">
                  PENDING
                </span>
              </div>
              <p className="text-[12px] text-[#D1D5DB] mt-1">
                Plan: <span className="text-white font-medium">{latestPendingRequest.planName}</span>{' '}
                (₹{latestPendingRequest.amount}) · UTR:{' '}
                <span className="font-mono text-[var(--accent-secondary)]">{latestPendingRequest.utr}</span>
              </p>
              <p className="text-[12px] text-[#9CA3AF] mt-1">
                Your submission is awaiting manual UPI/bank verification by the administrator.
                Premium activates automatically once approved.
              </p>
            </div>
          </div>
        )}

        {/* Active Subscription Details Grid */}
        {subscription && (
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-2xl bg-[var(--surface-high)] border border-[var(--border-hairline)] p-3.5">
              <p className="text-[11px] text-[#9CA3AF]">Activation Time</p>
              <p className="text-[13px] font-medium text-white mt-1 tabular-nums">
                {new Date(subscription.activatedAtMs).toLocaleString()}
              </p>
            </div>
            <div className="rounded-2xl bg-[var(--surface-high)] border border-[var(--border-hairline)] p-3.5">
              <p className="text-[11px] text-[#9CA3AF]">Expiration Time (Server Verified)</p>
              <p className="text-[13px] font-medium text-white mt-1 tabular-nums">
                {new Date(subscription.expiresAtMs).toLocaleString()}
              </p>
            </div>
            <div className="rounded-2xl bg-[var(--surface-high)] border border-[var(--border-hairline)] p-3.5">
              <p className="text-[11px] text-[#9CA3AF]">Verified By</p>
              <p className="text-[13px] font-medium text-[var(--accent-secondary)] mt-1 truncate">
                {subscription.approvedBy}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Plan Selection */}
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-[18px] font-medium text-white">Choose a Time-Based Plan</h2>
          {loadingPlans && (
            <span className="text-[12px] text-[#9CA3AF] inline-flex items-center gap-1.5">
              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Syncing live pricing...
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3.5">
          {effectivePlans.map((plan) => {
            const isSelected = selectedPlan?.id === plan.id;
            return (
              <motion.button
                key={plan.id}
                type="button"
                whileHover={{ y: -2 }}
                whileTap={{ scale: 0.98 }}
                onClick={() => setSelectedPlanId(plan.id)}
                className={`text-left rounded-[22px] p-4 border transition-all cursor-pointer flex flex-col justify-between min-h-[156px] ${
                  isSelected
                    ? 'bg-[var(--accent-soft)] border-[var(--accent-primary)] shadow-[0_0_24px_rgba(25,137,206,0.22)]'
                    : 'bg-[var(--surface-card)] border-[var(--border-strong)] hover:border-white/20'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[15px] font-semibold text-white">{plan.name}</span>
                    {isSelected && (
                      <span className="w-5 h-5 rounded-full bg-[#1989CE] text-white flex items-center justify-center">
                        <Check className="w-3 h-3" />
                      </span>
                    )}
                  </div>
                  <div className="mt-2.5 flex items-baseline gap-1">
                    <span className="text-[28px] font-semibold text-white tabular-nums">
                      ₹{plan.priceInr}
                    </span>
                  </div>
                  <p className="text-[12px] font-medium text-[var(--accent-secondary)] mt-0.5">
                    {formatDurationLabel(plan.durationMinutes)}
                  </p>
                </div>
                <p className="text-[12px] text-[#9CA3AF] mt-3 leading-relaxed line-clamp-2">
                  {plan.description || `Unlimited access for ${formatDurationLabel(plan.durationMinutes)}.`}
                </p>
              </motion.button>
            );
          })}
        </div>
      </div>

      {/* UPI QR Checkout & Payment Submission */}
      <div
        ref={checkoutSectionRef}
        className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start"
      >
        {/* Left: Admin QR Code + UPI ID + Instructions */}
        <div className="lg:col-span-5 rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-5 sm:p-6 space-y-5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <QrCode className="w-5 h-5 text-[var(--accent-secondary)]" />
              <h3 className="text-[16px] font-medium text-white">Scan &amp; Pay via UPI</h3>
            </div>
            {settings?.paymentsEnabled ? (
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                Online
              </span>
            ) : (
              <span className="px-2.5 py-0.5 rounded-full text-[11px] font-medium bg-red-500/15 text-red-300 border border-red-500/30">
                Paused
              </span>
            )}
          </div>

          {settings?.paymentsEnabled === false ? (
            <div className="rounded-2xl bg-[var(--surface-high)] border border-[var(--border-hairline)] p-6 text-center space-y-2">
              <AlertTriangle className="w-7 h-7 text-amber-400 mx-auto" />
              <p className="text-[14px] font-medium text-white">Manual Payments Paused</p>
              <p className="text-[12px] text-[#9CA3AF]">
                The administrator has temporarily disabled manual UPI submissions. Check back soon.
              </p>
            </div>
          ) : !settings?.qrImageData && !settings?.upiId ? (
            <div className="rounded-2xl bg-[var(--surface-high)] border border-[var(--border-hairline)] p-6 text-center space-y-2">
              <QrCode className="w-7 h-7 text-[#9CA3AF] mx-auto" />
              <p className="text-[14px] font-medium text-white">UPI QR Not Configured Yet</p>
              <p className="text-[12px] text-[#9CA3AF]">
                Administrator must upload the UPI QR code and UPI ID from Admin Payment Settings.
              </p>
            </div>
          ) : (
            <>
              {settings.qrImageData && (
                <div className="rounded-2xl bg-white p-3.5 max-w-[260px] mx-auto shadow-lg">
                  <img
                    src={settings.qrImageData}
                    alt="Admin UPI Payment QR Code"
                    className="w-full h-auto rounded-lg object-contain"
                  />
                </div>
              )}

              {settings.merchantName && (
                <p className="text-center text-[13px] font-medium text-[#E6E6E6]">
                  Payee: <span className="text-white">{settings.merchantName}</span>
                </p>
              )}

              {settings.upiId && (
                <div className="rounded-2xl bg-[var(--surface-high)] border border-[var(--border-strong)] p-3 flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] text-[#9CA3AF]">UPI ID</p>
                    <p className="text-[14px] font-mono text-white truncate">{settings.upiId}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyUpi()}
                    className="h-9 px-3.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors"
                  >
                    {copiedUpi ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                        <span>Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy UPI ID</span>
                      </>
                    )}
                  </button>
                </div>
              )}

              {settings.instructions && (
                <div className="rounded-2xl bg-[var(--surface-high)]/70 border border-[var(--border-hairline)] p-3.5 space-y-1">
                  <p className="text-[11px] uppercase tracking-wider text-[#9CA3AF] font-medium">
                    Payment Instructions
                  </p>
                  <p className="text-[12px] text-[#D1D5DB] whitespace-pre-wrap leading-relaxed">
                    {settings.instructions}
                  </p>
                </div>
              )}
            </>
          )}
        </div>

        {/* Right: Payment Submission Form */}
        <div className="lg:col-span-7 rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h3 className="text-[17px] font-medium text-white">Submit Payment Details</h3>
              <p className="text-[12px] text-[#9CA3AF] mt-1">
                After paying ₹{selectedPlan?.priceInr ?? '--'} via GPay, PhonePe, Paytm, or BHIM,
                enter your 12-digit UTR / Transaction Reference below for verification.
              </p>
            </div>
            <span className="px-2.5 py-1 rounded-full bg-[var(--surface-high)] border border-[var(--border-strong)] text-[11px] text-[var(--accent-secondary)] inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5" />
              <span>{visitorLabel} · No Login Needed</span>
            </span>
          </div>

          <form onSubmit={(e) => void handleSubmitPayment(e)} className="space-y-4">
              {/* Optional Payer Name */}
              <div className="space-y-1.5">
                <label htmlFor="payer-name-input" className="block text-[13px] font-medium text-[#E6E6E6]">
                  Your Name / UPI Sender Name <span className="text-[#9CA3AF] font-normal">(Optional)</span>
                </label>
                <input
                  id="payer-name-input"
                  type="text"
                  value={payerName}
                  onChange={(e) => setPayerName(e.target.value)}
                  placeholder="e.g. Rahul / PhonePe"
                  maxLength={60}
                  className="w-full h-11 px-4 rounded-2xl bg-[var(--surface-high)] border border-white/[0.1] text-[14px] text-white placeholder:text-[#6B7280] outline-none focus:border-[var(--accent-primary)] transition-colors"
                />
              </div>
              {/* Selected Plan Summary */}
              <div className="rounded-2xl bg-[var(--surface-high)] border border-[var(--border-strong)] p-4 flex items-center justify-between gap-3 flex-wrap">
                <div>
                  <p className="text-[11px] text-[#9CA3AF]">Selected Plan</p>
                  <p className="text-[15px] font-medium text-white mt-0.5">
                    {selectedPlan ? `${selectedPlan.name} (${formatDurationLabel(selectedPlan.durationMinutes)})` : 'None'}
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] text-[#9CA3AF]">Payable Amount</p>
                  <p className="text-[20px] font-semibold text-[var(--accent-secondary)] tabular-nums">
                    ₹{selectedPlan?.priceInr ?? 0}
                  </p>
                </div>
              </div>

              {/* UTR Input */}
              <div className="space-y-1.5">
                <label htmlFor="utr-input" className="block text-[13px] font-medium text-[#E6E6E6]">
                  UTR / UPI Transaction Reference Number <span className="text-red-400">*</span>
                </label>
                <input
                  id="utr-input"
                  type="text"
                  required
                  value={utrInput}
                  onChange={(e) => setUtrInput(e.target.value.toUpperCase())}
                  placeholder="e.g. 432918273645"
                  maxLength={40}
                  className="w-full h-11 px-4 rounded-2xl bg-[var(--surface-high)] border border-white/[0.1] text-[14px] font-mono text-white placeholder:text-[#6B7280] outline-none focus:border-[var(--accent-primary)] transition-colors"
                />
                <p className="text-[11px] text-[#9CA3AF]">
                  Duplicate UTRs are automatically blocked. Fake or mismatched UTRs will be rejected.
                </p>
              </div>

              {/* Optional Payment Screenshot */}
              <div className="space-y-2">
                <label className="block text-[13px] font-medium text-[#E6E6E6]">
                  Payment Screenshot <span className="text-[#9CA3AF] font-normal">(Optional)</span>
                </label>

                {screenshotData ? (
                  <div className="rounded-2xl bg-[var(--surface-high)] border border-white/[0.1] p-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={screenshotData}
                        alt="Payment screenshot preview"
                        className="w-12 h-12 rounded-xl object-cover border border-white/10 shrink-0"
                      />
                      <div className="min-w-0">
                        <p className="text-[13px] text-white truncate">
                          {screenshotName || 'Payment screenshot attached'}
                        </p>
                        <p className="text-[11px] text-emerald-400">Compressed &amp; ready</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setScreenshotData('');
                        setScreenshotName('');
                      }}
                      className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-[#9CA3AF] hover:text-white cursor-pointer"
                      aria-label="Remove screenshot"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                ) : (
                  <label
                    htmlFor="upi-receipt-file-input"
                    className="relative w-full h-12 rounded-2xl border border-dashed border-white/15 hover:border-[#1989CE]/60 bg-[var(--surface-high)]/50 hover:bg-[var(--surface-high)] text-[13px] text-[#9CA3AF] hover:text-white inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <ImagePlus className="w-4 h-4 text-[var(--accent-secondary)]" />
                    <span>Attach UPI receipt screenshot (optional)</span>
                    <input
                      id="upi-receipt-file-input"
                      ref={screenshotInputRef}
                      type="file"
                      accept="image/*"
                      onChange={(e) => void handleScreenshotPick(e)}
                      className="sr-only"
                    />
                  </label>
                )}
              </div>

              {/* Feedback Banners */}
              {submitError && (
                <div className="rounded-2xl bg-red-950/40 border border-red-500/30 px-4 py-3 text-[13px] text-red-200 flex items-start gap-2.5">
                  <XCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                  <span>{submitError}</span>
                </div>
              )}

              {submitSuccessId && (
                <div className="rounded-2xl bg-emerald-950/40 border border-emerald-500/30 px-4 py-3 text-[13px] text-emerald-200 flex items-start gap-2.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                  <div>
                    <p className="font-medium">Payment request submitted ({submitSuccessId})</p>
                    <p className="text-[12px] text-emerald-200/80 mt-0.5">
                      Status is PENDING. Once the admin verifies your transaction, your premium
                      timer will start automatically.
                    </p>
                  </div>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-1 flex-wrap">
                <span className="text-[11px] text-[#9CA3AF]">
                  Timestamp recorded server-side on submission
                </span>
                <button
                  type="submit"
                  disabled={submitting || !canAcceptPayments}
                  className="h-11 px-6 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-45 text-white text-[14px] font-medium inline-flex items-center gap-2 cursor-pointer disabled:cursor-not-allowed transition-colors shadow-[0_0_20px_rgba(25,137,206,0.28)]"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>Submitting...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="w-4 h-4" />
                      <span>Submit Payment for Verification</span>
                    </>
                  )}
                </button>
              </div>
            </form>
        </div>
      </div>

      {/* Purchase & Verification History */}
      <div className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2">
            <History className="w-5 h-5 text-[var(--accent-secondary)]" />
            <h3 className="text-[17px] font-medium text-white">
              Payment Requests &amp; Purchase History
            </h3>
          </div>

          {requests.length === 0 && history.length === 0 ? (
            <p className="text-[13px] text-[#9CA3AF] py-4">
              No payment submissions yet for this IP/device. Select a plan above to upgrade.
            </p>
          ) : (
            <div className="space-y-2.5">
              {requests.map((reqItem) => {
                const badgeCls =
                  reqItem.status === 'APPROVED'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : reqItem.status === 'REJECTED'
                      ? 'bg-red-500/15 text-red-300 border-red-500/30'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/30';

                return (
                  <div
                    key={reqItem.id}
                    className="rounded-2xl bg-[var(--surface-high)] border border-[var(--border-hairline)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="text-[14px] font-medium text-white">
                          {reqItem.planName} · ₹{reqItem.amount}
                        </span>
                        <span className="text-[12px] text-[#9CA3AF]">
                          ({formatDurationLabel(reqItem.durationMinutes)})
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${badgeCls}`}
                        >
                          {reqItem.status}
                        </span>
                      </div>
                      <p className="text-[12px] text-[#9CA3AF]">
                        UTR: <span className="font-mono text-[#D1D5DB]">{reqItem.utr}</span> ·
                        Submitted {new Date(reqItem.submittedAtMs).toLocaleString()}
                      </p>
                      {reqItem.status === 'REJECTED' && reqItem.rejectionReason && (
                        <p className="text-[12px] text-red-300">
                          Remarks: {reqItem.rejectionReason}
                        </p>
                      )}
                      {reqItem.status === 'APPROVED' && reqItem.expiresAtMs && (
                        <p className="text-[12px] text-emerald-300/90">
                          Expires: {new Date(reqItem.expiresAtMs).toLocaleString()}
                        </p>
                      )}
                    </div>
                    <div className="text-left sm:text-right shrink-0">
                      <p className="text-[11px] font-mono text-[#6B7280]">{reqItem.id}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
      </div>
    </div>
  );
};
