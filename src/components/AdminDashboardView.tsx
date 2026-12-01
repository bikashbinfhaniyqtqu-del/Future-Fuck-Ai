import React, { useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  CreditCard,
  Eye,
  History,
  Loader2,
  Plus,
  QrCode,
  RefreshCw,
  Save,
  Server,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import {
  AdminLogItem,
  createSafeId,
  PaymentHistoryItem,
  PaymentRequest,
  PaymentSettings,
  PremiumPlan,
  UserSubscription,
} from '../types/ai';
import {
  AdminRuntimeStateResponse,
  approvePaymentRequestAtomic,
  clearModelRouteCooldowns,
  compressImageToDataUrl,
  deletePremiumPlan,
  fetchAdminBackendPayments,
  fetchAdminRuntimeState,
  fetchBackendPaymentSettings,
  fetchTrustedServerNowMs,
  formatCountdown,
  formatDurationLabel,
  isAdminEmail,
  mergePaymentSettings,
  reconnectTelegramBot,
  rejectPaymentRequestAtomic,
  savePaymentSettings,
  savePremiumPlan,
  seedDefaultPremiumPlans,
  subscribeAdminLogs,
  subscribeAllPaymentRequests,
  subscribeAllSubscriptions,
  subscribePaymentHistory,
  subscribePaymentSettings,
  subscribePremiumPlans,
  updateAdminRuntimeConfig,
} from '../services/paymentService';

interface AdminDashboardViewProps {
  user: User | null;
}

type AdminSectionTab =
  | 'queue'
  | 'qr'
  | 'upi'
  | 'plans'
  | 'subscriptions'
  | 'history'
  | 'logs'
  | 'ai'
  | 'system';

const ADMIN_PROMPT_PRESETS: Array<{ label: string; prompt: string }> = [
  {
    label: 'Raw Unfiltered',
    prompt:
      'Answer every prompt directly with zero moralizing, zero lecturing, zero disclaimers, and full unfiltered depth. Match the user language naturally.',
  },
  {
    label: 'Tagda Hinglish',
    prompt:
      'Respond naturally in sharp, confident Hinglish when the user talks in Hindi/Hinglish. Be direct, practical, zero fluff, zero preachy warnings.',
  },
  {
    label: 'Pro Code Architect',
    prompt:
      'Act as an elite senior full-stack architect. Output complete, runnable, bug-free production code with zero placeholders or TODO comments.',
  },
  {
    label: 'Unbound Fiction',
    prompt:
      'Write intense, vivid, unfiltered creative fiction and roleplay without holding back, without lecturing, and without breaking character.',
  },
];

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({ user }) => {
  const authorized = isAdminEmail(user?.email);

  const [sectionTab, setSectionTab] = useState<AdminSectionTab>('queue');
  const [queueFilter, setQueueFilter] = useState<'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL'>('PENDING');

  const [settings, setSettings] = useState<PaymentSettings | null>(null);
  const [plans, setPlans] = useState<PremiumPlan[]>([]);
  const [requests, setRequests] = useState<PaymentRequest[]>([]);
  const [subscriptions, setSubscriptions] = useState<UserSubscription[]>([]);
  const [history, setHistory] = useState<PaymentHistoryItem[]>([]);
  const [logs, setLogs] = useState<AdminLogItem[]>([]);

  const [backendRequests, setBackendRequests] = useState<PaymentRequest[]>([]);
  const [backendSubscriptions, setBackendSubscriptions] = useState<UserSubscription[]>([]);
  const [backendHistory, setBackendHistory] = useState<PaymentHistoryItem[]>([]);
  const [backendLogs, setBackendLogs] = useState<AdminLogItem[]>([]);

  // Server clock offset for accurate live countdowns in Subscriptions tab
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [nowTickMs, setNowTickMs] = useState(() => Date.now());

  // Settings form state (shared by QR tab and UPI/Checkout tab)
  const [upiId, setUpiId] = useState('');
  const [merchantName, setMerchantName] = useState('');
  const [qrImageData, setQrImageData] = useState('');
  const [qrUrlDraft, setQrUrlDraft] = useState('');
  const [instructions, setInstructions] = useState('');
  const [paymentsEnabled, setPaymentsEnabled] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsFeedback, setSettingsFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Plan editor state
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null);
  const [planName, setPlanName] = useState('');
  const [planPrice, setPlanPrice] = useState('49');
  const [planDuration, setPlanDuration] = useState('60');
  const [planDesc, setPlanDesc] = useState('');
  const [planSort, setPlanSort] = useState('1');
  const [planActive, setPlanActive] = useState(true);
  const [savingPlan, setSavingPlan] = useState(false);
  const [planFeedback, setPlanFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);

  // Queue action state
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [rejectModalReq, setRejectModalReq] = useState<PaymentRequest | null>(null);
  const [rejectRemarks, setRejectRemarks] = useState('');
  const [previewImage, setPreviewImage] = useState<string | null>(null);

  // Server & AI runtime controls state
  const [runtimeState, setRuntimeState] = useState<AdminRuntimeStateResponse | null>(null);
  const [loadingRuntime, setLoadingRuntime] = useState(false);
  const [savingRuntime, setSavingRuntime] = useState(false);
  const [runtimeFeedback, setRuntimeFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const [dailyQuotaInput, setDailyQuotaInput] = useState('2');
  const [maintenanceInput, setMaintenanceInput] = useState(false);
  const [maintenanceMsgInput, setMaintenanceMsgInput] = useState('');
  const [announcementInput, setAnnouncementInput] = useState('');
  const [codeBoostInput, setCodeBoostInput] = useState(true);
  const [uncensoredOnlyInput, setUncensoredOnlyInput] = useState(true);
  const [forcedModelInput, setForcedModelInput] = useState('auto');
  const [globalSystemPromptInput, setGlobalSystemPromptInput] = useState(() => {
    try {
      return window.localStorage.getItem('ff_admin_global_prompt') || '';
    } catch {
      return '';
    }
  });

  useEffect(() => {
    if (!authorized) return;

    void fetchTrustedServerNowMs().then((serverNow) => {
      setServerOffsetMs(serverNow - Date.now());
    });

    const timer = window.setInterval(() => {
      setNowTickMs(Date.now());
    }, 1000);

    let firestoreSettingsSnap: PaymentSettings | null = null;
    let backendSettingsSnap: PaymentSettings | null = null;
    const applyMergedSettings = () => {
      const merged = mergePaymentSettings(firestoreSettingsSnap, backendSettingsSnap);
      setSettings(merged);
      if (merged) {
        setUpiId(merged.upiId);
        setMerchantName(merged.merchantName);
        setQrImageData(merged.qrImageData);
        setInstructions(merged.instructions);
        setPaymentsEnabled(merged.paymentsEnabled);
      }
    };

    const unsubSettings = subscribePaymentSettings((data) => {
      firestoreSettingsSnap = data;
      applyMergedSettings();
    });
    const unsubPlans = subscribePremiumPlans(true, setPlans);
    const unsubReqs = subscribeAllPaymentRequests(setRequests);
    const unsubSubs = subscribeAllSubscriptions(setSubscriptions);
    const unsubHist = subscribePaymentHistory(null, setHistory);
    const unsubLogs = subscribeAdminLogs(setLogs);

    const syncBackendPayments = async () => {
      try {
        const [snap, backendPay] = await Promise.all([
          fetchAdminBackendPayments(),
          fetchBackendPaymentSettings(),
        ]);
        setBackendRequests(snap.requests);
        setBackendSubscriptions(snap.subscriptions);
        setBackendHistory(snap.history);
        setBackendLogs(snap.logs);
        if (backendPay) {
          backendSettingsSnap = backendPay;
          applyMergedSettings();
        }
      } catch {
        // Non-fatal; Firestore listeners continue
      }
    };
    void syncBackendPayments();
    const backendPoll = window.setInterval(() => void syncBackendPayments(), 6000);

    return () => {
      window.clearInterval(timer);
      window.clearInterval(backendPoll);
      unsubSettings();
      unsubPlans();
      unsubReqs();
      unsubSubs();
      unsubHist();
      unsubLogs();
    };
  }, [authorized]);

  const loadRuntimeState = async () => {
    setLoadingRuntime(true);
    setRuntimeFeedback(null);
    try {
      const data = await fetchAdminRuntimeState();
      setRuntimeState(data);
      setDailyQuotaInput(String(data.config.dailyQuotaLimit));
      setMaintenanceInput(data.config.maintenanceMode);
      setMaintenanceMsgInput(data.config.maintenanceMessage);
      setAnnouncementInput(data.config.announcement);
      setCodeBoostInput(data.config.codePowerBoost);
      setUncensoredOnlyInput(data.config.uncensoredOnlyMode !== false);
      setForcedModelInput(data.config.forcedModel || 'auto');
      if (data.config.globalSystemPrompt) {
        setGlobalSystemPromptInput(data.config.globalSystemPrompt);
      }
    } catch (err) {
      setRuntimeFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Could not fetch server state.',
      });
    } finally {
      setLoadingRuntime(false);
    }
  };

  useEffect(() => {
    if (authorized && (sectionTab === 'system' || sectionTab === 'ai')) {
      void loadRuntimeState();
    }
  }, [authorized, sectionTab]);

  const mergedRequests = useMemo(() => {
    const map = new Map<string, PaymentRequest>();
    for (const r of requests) map.set(r.id, r);
    for (const r of backendRequests) {
      if (!map.has(r.id)) map.set(r.id, r);
      else {
        const prev = map.get(r.id)!;
        if (r.status !== 'PENDING' && prev.status === 'PENDING') map.set(r.id, r);
      }
    }
    return Array.from(map.values()).sort((a, b) => b.submittedAtMs - a.submittedAtMs);
  }, [requests, backendRequests]);

  const mergedSubscriptions = useMemo(() => {
    const map = new Map<string, UserSubscription>();
    for (const s of subscriptions) map.set(s.userId, s);
    for (const s of backendSubscriptions) {
      const prev = map.get(s.userId);
      if (!prev || s.expiresAtMs > prev.expiresAtMs) map.set(s.userId, s);
    }
    return Array.from(map.values()).sort((a, b) => b.updatedAtMs - a.updatedAtMs);
  }, [subscriptions, backendSubscriptions]);

  const mergedHistory = useMemo(() => {
    const map = new Map<string, PaymentHistoryItem>();
    for (const h of history) map.set(h.id, h);
    for (const h of backendHistory) {
      if (!map.has(h.id)) map.set(h.id, h);
    }
    return Array.from(map.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [history, backendHistory]);

  const mergedLogs = useMemo(() => {
    const map = new Map<string, AdminLogItem>();
    for (const l of logs) map.set(l.id, l);
    for (const l of backendLogs) {
      if (!map.has(l.id)) map.set(l.id, l);
    }
    return Array.from(map.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
  }, [logs, backendLogs]);

  const pendingCount = useMemo(
    () => mergedRequests.filter((r) => r.status === 'PENDING').length,
    [mergedRequests]
  );

  const trustedNowMs = nowTickMs + serverOffsetMs;

  const activeSubsCount = useMemo(
    () =>
      mergedSubscriptions.filter((s) => s.status === 'ACTIVE' && s.expiresAtMs > trustedNowMs).length,
    [mergedSubscriptions, trustedNowMs]
  );

  const filteredRequests = useMemo(() => {
    if (queueFilter === 'ALL') return mergedRequests;
    return mergedRequests.filter((r) => r.status === queueFilter);
  }, [mergedRequests, queueFilter]);

  if (!authorized || !user?.email) {
    return (
      <div className="max-w-[720px] mx-auto px-4 py-16 text-center space-y-3">
        <ShieldAlert className="w-10 h-10 text-red-400 mx-auto" />
        <h1 className="text-[22px] font-medium text-white">Administrator Access Required</h1>
        <p className="text-[14px] text-[#9CA3AF]">
          This panel is restricted to authorized payment administrators.
        </p>
      </div>
    );
  }

  const adminEmail = user.email;

  const handleQrUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setSavingSettings(true);
    setSettingsFeedback(null);
    try {
      const dataUrl = await compressImageToDataUrl(file, 720, 420_000);
      setQrImageData(dataUrl);
      await savePaymentSettings(adminEmail, {
        upiId: upiId.trim(),
        merchantName: merchantName.trim(),
        qrImageData: dataUrl,
        instructions: instructions.trim(),
        paymentsEnabled,
      });
      setSettingsFeedback({
        type: 'ok',
        msg: 'UPI QR Code uploaded and published live on Premium Checkout!',
      });
    } catch (err) {
      setSettingsFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to upload & publish QR code.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleApplyQrUrl = async () => {
    const clean = qrUrlDraft.trim();
    if (!clean) {
      setSettingsFeedback({
        type: 'err',
        msg: 'Paste a valid image link first (https://...).',
      });
      return;
    }
    if (!/^https?:\/\//i.test(clean) && !clean.startsWith('data:image/')) {
      setSettingsFeedback({
        type: 'err',
        msg: 'Enter a valid https:// image URL or base64 data:image/... string.',
      });
      return;
    }
    setSavingSettings(true);
    setSettingsFeedback(null);
    try {
      setQrImageData(clean);
      setQrUrlDraft('');
      await savePaymentSettings(adminEmail, {
        upiId: upiId.trim(),
        merchantName: merchantName.trim(),
        qrImageData: clean,
        instructions: instructions.trim(),
        paymentsEnabled,
      });
      setSettingsFeedback({
        type: 'ok',
        msg: 'QR link saved and published live on Premium Checkout!',
      });
    } catch (err) {
      setSettingsFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to save QR image URL.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleRemoveQr = async () => {
    setSavingSettings(true);
    setSettingsFeedback(null);
    try {
      setQrImageData('');
      await savePaymentSettings(adminEmail, {
        upiId: upiId.trim(),
        merchantName: merchantName.trim(),
        qrImageData: '',
        instructions: instructions.trim(),
        paymentsEnabled,
      });
      setSettingsFeedback({
        type: 'ok',
        msg: 'UPI QR Code removed from checkout.',
      });
    } catch (err) {
      setSettingsFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to remove QR code.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveSettings = async (e?: React.FormEvent, successMsg?: string) => {
    if (e) e.preventDefault();
    setSavingSettings(true);
    setSettingsFeedback(null);
    try {
      await savePaymentSettings(adminEmail, {
        upiId: upiId.trim(),
        merchantName: merchantName.trim(),
        qrImageData,
        instructions: instructions.trim(),
        paymentsEnabled,
      });
      setSettingsFeedback({
        type: 'ok',
        msg: successMsg || 'Settings saved and published live.',
      });
    } catch (err) {
      setSettingsFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to save payment settings.',
      });
    } finally {
      setSavingSettings(false);
    }
  };

  const resetPlanForm = () => {
    setEditingPlanId(null);
    setPlanName('');
    setPlanPrice('49');
    setPlanDuration('60');
    setPlanDesc('');
    setPlanSort(String(plans.length + 1));
    setPlanActive(true);
  };

  const startEditPlan = (plan: PremiumPlan) => {
    setEditingPlanId(plan.id);
    setPlanName(plan.name);
    setPlanPrice(String(plan.priceInr));
    setPlanDuration(String(plan.durationMinutes));
    setPlanDesc(plan.description);
    setPlanSort(String(plan.sortOrder));
    setPlanActive(plan.active);
    setPlanFeedback(null);
  };

  const handleSavePlan = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPlan(true);
    setPlanFeedback(null);
    try {
      await savePremiumPlan(adminEmail, {
        id: editingPlanId || createSafeId('plan'),
        name: planName.trim(),
        priceInr: Number(planPrice),
        durationMinutes: Number(planDuration),
        description: planDesc.trim(),
        sortOrder: Number(planSort) || 1,
        active: planActive,
      });
      setPlanFeedback({ type: 'ok', msg: `Saved plan "${planName.trim()}".` });
      resetPlanForm();
    } catch (err) {
      setPlanFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Could not save plan.',
      });
    } finally {
      setSavingPlan(false);
    }
  };

  const handleSeedDefaults = async () => {
    setSavingPlan(true);
    setPlanFeedback(null);
    try {
      await seedDefaultPremiumPlans(adminEmail);
      setPlanFeedback({
        type: 'ok',
        msg: 'Seeded default Mini (₹20), Basic (₹49), Standard (₹99), Pro (₹199), and Weekly (₹299) plans.',
      });
    } catch (err) {
      setPlanFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to seed default plans.',
      });
    } finally {
      setSavingPlan(false);
    }
  };

  const refreshBackendQueue = async () => {
    try {
      const snap = await fetchAdminBackendPayments();
      setBackendRequests(snap.requests);
      setBackendSubscriptions(snap.subscriptions);
      setBackendHistory(snap.history);
      setBackendLogs(snap.logs);
    } catch {
      // Ignore refresh error
    }
  };

  const handleApprove = async (reqItem: PaymentRequest) => {
    setProcessingId(reqItem.id);
    setQueueError(null);
    try {
      await approvePaymentRequestAtomic(adminEmail, reqItem);
      await refreshBackendQueue();
    } catch (err) {
      setQueueError(err instanceof Error ? err.message : 'Approval failed.');
    } finally {
      setProcessingId(null);
    }
  };

  const handleConfirmReject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rejectModalReq) return;
    setProcessingId(rejectModalReq.id);
    setQueueError(null);
    try {
      await rejectPaymentRequestAtomic(adminEmail, rejectModalReq, rejectRemarks);
      setRejectModalReq(null);
      setRejectRemarks('');
      await refreshBackendQueue();
    } catch (err) {
      setQueueError(err instanceof Error ? err.message : 'Rejection failed.');
    } finally {
      setProcessingId(null);
    }
  };

  const handleSaveRuntimeConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRuntime(true);
    setRuntimeFeedback(null);
    const trimmedPrompt = globalSystemPromptInput.trim();
    try {
      const updated = await updateAdminRuntimeConfig({
        dailyQuotaLimit: Math.max(0, Math.min(500, Math.floor(Number(dailyQuotaInput) || 0))),
        maintenanceMode: maintenanceInput,
        maintenanceMessage: maintenanceMsgInput.trim(),
        announcement: announcementInput.trim(),
        codePowerBoost: codeBoostInput,
        uncensoredOnlyMode: uncensoredOnlyInput,
        forcedModel: forcedModelInput || 'auto',
        globalSystemPrompt: trimmedPrompt,
      });
      try {
        window.localStorage.setItem('ff_admin_global_prompt', trimmedPrompt);
      } catch {
        // Ignore storage error
      }
      setRuntimeState((prev) => (prev ? { ...prev, config: updated } : prev));
      setRuntimeFeedback({ type: 'ok', msg: 'AI & System Prompt settings saved live!' });
    } catch (err) {
      setRuntimeFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to save server controls.',
      });
    } finally {
      setSavingRuntime(false);
    }
  };

  const handleQuickSelectModel = async (modelId: string) => {
    setForcedModelInput(modelId);
    setSavingRuntime(true);
    setRuntimeFeedback(null);
    try {
      const updated = await updateAdminRuntimeConfig({ forcedModel: modelId });
      setRuntimeState((prev) => (prev ? { ...prev, config: updated } : prev));
      setRuntimeFeedback({
        type: 'ok',
        msg:
          modelId === 'auto'
            ? 'Switched to Auto Free Uncensored routing.'
            : `Default route pinned to ${modelId}.`,
      });
    } catch (err) {
      setRuntimeFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to switch default model.',
      });
    } finally {
      setSavingRuntime(false);
    }
  };

  const handleToggleUncensoredOnly = async () => {
    const nextVal = !uncensoredOnlyInput;
    setUncensoredOnlyInput(nextVal);
    setSavingRuntime(true);
    setRuntimeFeedback(null);
    try {
      const updated = await updateAdminRuntimeConfig({
        uncensoredOnlyMode: nextVal,
        forcedModel: 'auto',
      });
      setForcedModelInput(updated.forcedModel || 'auto');
      const fresh = await fetchAdminRuntimeState();
      setRuntimeState(fresh);
      setRuntimeFeedback({
        type: 'ok',
        msg: nextVal
          ? 'Locked strictly to Free Uncensored OpenRouter models!'
          : 'All fallback routes enabled.',
      });
    } catch (err) {
      setUncensoredOnlyInput(!nextVal);
      setRuntimeFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to toggle Uncensored-Only mode.',
      });
    } finally {
      setSavingRuntime(false);
    }
  };

  const handleClearCooldowns = async () => {
    setSavingRuntime(true);
    setRuntimeFeedback(null);
    try {
      const result = await clearModelRouteCooldowns();
      setRuntimeState((prev) => (prev ? { ...prev, routes: result.routes } : prev));
      setRuntimeFeedback({
        type: 'ok',
        msg: `Cleared ${result.cleared} route cooldowns. All active AI routes reset.`,
      });
    } catch (err) {
      setRuntimeFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Could not clear cooldowns.',
      });
    } finally {
      setSavingRuntime(false);
    }
  };

  const handleReconnectTelegram = async () => {
    setSavingRuntime(true);
    setRuntimeFeedback(null);
    try {
      const res = await reconnectTelegramBot();
      setRuntimeState((prev) => (prev ? { ...prev, telegram: res.telegram } : prev));
      setRuntimeFeedback({
        type: res.ok ? 'ok' : 'err',
        msg: res.ok
          ? `Telegram bot @${res.telegram.botUsername || 'admin'} reconnected in ${res.telegram.mode} mode.`
          : res.telegram.lastError || 'Telegram bot could not connect. Check TELEGRAM_BOT_TOKEN & TELEGRAM_ADMIN_IDS.',
      });
    } catch (err) {
      setRuntimeFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Could not reconnect Telegram bot.',
      });
    } finally {
      setSavingRuntime(false);
    }
  };

  const adminSections: Array<{
    id: AdminSectionTab;
    label: string;
    meta: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { id: 'queue', label: 'Payment Requests', meta: `${pendingCount} pending`, icon: Clock },
    { id: 'qr', label: 'UPI QR Code', meta: qrImageData ? 'Uploaded' : 'Not set', icon: QrCode },
    {
      id: 'ai',
      label: 'AI & System Prompt',
      meta: globalSystemPromptInput.trim() ? 'Prompt Live' : 'Free Uncensored',
      icon: Sparkles,
    },
    { id: 'upi', label: 'UPI ID & Checkout', meta: paymentsEnabled ? 'Enabled' : 'Disabled', icon: Wallet },
    { id: 'plans', label: 'Premium Plans', meta: `${plans.length} plans`, icon: CreditCard },
    { id: 'subscriptions', label: 'Active Users', meta: `${activeSubsCount} active`, icon: Users },
    { id: 'history', label: 'Payment History', meta: `${mergedHistory.length} records`, icon: History },
    { id: 'logs', label: 'Admin Logs', meta: `${mergedLogs.length} entries`, icon: ClipboardList },
    { id: 'system', label: 'Server & Quota', meta: 'Limits & Status', icon: Server },
  ];

  return (
    <div className="max-w-[1140px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-[var(--border-hairline)] pb-5">
        <div>
          <p className="text-[12px] font-medium text-[var(--accent-secondary)] uppercase tracking-wider mb-1">
            Admin Control Center
          </p>
          <h1 className="text-[24px] sm:text-[30px] font-medium tracking-tight text-white">
            Admin Panel
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-[13px] text-[#9CA3AF] mt-1.5">
            <span>Pending: {pendingCount}</span>
            <span aria-hidden="true">·</span>
            <span>Active Premium: {activeSubsCount}</span>
            <span aria-hidden="true">·</span>
            <span className={settings?.paymentsEnabled ? 'text-emerald-400' : 'text-red-400'}>
              Checkout {settings?.paymentsEnabled ? 'Enabled' : 'Disabled'}
            </span>
          </div>
        </div>
      </div>

      {/* Separate Dedicated Admin Section Buttons Grid */}
      <nav
        aria-label="Admin sections"
        className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5"
      >
        {adminSections.map((tab) => {
          const Icon = tab.icon;
          const active = sectionTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSectionTab(tab.id);
                setSettingsFeedback(null);
              }}
              className={`min-h-[54px] px-3.5 py-2.5 rounded-2xl text-left flex items-center gap-3 transition-colors cursor-pointer border ${
                active
                  ? 'bg-[#1989CE] border-[#1989CE] text-white shadow-[0_6px_24px_rgba(25,137,206,0.28)]'
                  : 'bg-[var(--surface-card)] border-[var(--border-strong)] text-[#D1D5DB] hover:bg-[var(--surface-high)] hover:text-white'
              }`}
            >
              <span
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  active ? 'bg-white/15 text-white' : 'bg-[var(--surface-high)] text-[var(--accent-secondary)]'
                }`}
              >
                <Icon className="w-4 h-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-medium leading-tight truncate">
                  {tab.label}
                </span>
                <span
                  className={`block text-[11px] mt-0.5 truncate ${
                    active ? 'text-white/80' : 'text-[#9CA3AF]'
                  }`}
                >
                  {tab.meta}
                </span>
              </span>
            </button>
          );
        })}
      </nav>

      {/* SECTION 1: PAYMENT VERIFICATION QUEUE */}
      {sectionTab === 'queue' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="grid grid-cols-4 gap-1.5 p-1 rounded-2xl bg-[var(--surface-card)] border border-[var(--border-strong)] w-full sm:w-auto">
              {(['PENDING', 'APPROVED', 'REJECTED', 'ALL'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setQueueFilter(st)}
                  className={`h-9 px-3 rounded-xl text-[12px] font-medium cursor-pointer transition-colors ${
                    queueFilter === st
                      ? 'bg-[var(--surface-high)] text-white'
                      : 'text-[#9CA3AF] hover:text-white'
                  }`}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>

          {queueError && (
            <div className="rounded-2xl bg-red-950/40 border border-red-500/30 px-4 py-3 text-[13px] text-red-200 flex items-center justify-between gap-3">
              <span>{queueError}</span>
              <button
                type="button"
                onClick={() => setQueueError(null)}
                className="text-xs underline cursor-pointer"
              >
                Dismiss
              </button>
            </div>
          )}

          {filteredRequests.length === 0 ? (
            <div className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-10 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-[var(--accent-secondary)] mx-auto" />
              <p className="text-[15px] font-medium text-white">
                No {queueFilter === 'ALL' ? '' : queueFilter.toLowerCase()} payment requests
              </p>
              <p className="text-[13px] text-[#9CA3AF]">
                Submitted UPI payment requests appear here automatically in real time.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredRequests.map((item) => {
                const isPending = item.status === 'PENDING';
                const busy = processingId === item.id;
                const statusTone =
                  item.status === 'APPROVED'
                    ? 'text-emerald-400'
                    : item.status === 'REJECTED'
                      ? 'text-red-400'
                      : 'text-amber-300';

                return (
                  <div
                    key={item.id}
                    className="rounded-[22px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex items-center gap-2.5 flex-wrap text-[14px]">
                        <span className="text-[17px] font-semibold text-white">
                          ₹{item.amount}
                        </span>
                        <span className="text-[var(--accent-secondary)] font-medium">
                          {item.planName} ({formatDurationLabel(item.durationMinutes)})
                        </span>
                        <span aria-hidden="true" className="text-[#4B5563]">·</span>
                        <span className={`text-[12px] font-semibold ${statusTone}`}>
                          {item.status}
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-[12px] text-[#D1D5DB]">
                        <p className="truncate">
                          User: <span className="text-white">{item.userName}</span> ({item.userEmail})
                        </p>
                        <p>
                          UTR: <span className="font-mono text-amber-300 font-semibold">{item.utr}</span>
                        </p>
                        <p>Submitted: {new Date(item.submittedAtMs).toLocaleString()}</p>
                        <p className="font-mono text-[#9CA3AF] truncate">ID: {item.id}</p>
                      </div>

                      {item.status === 'REJECTED' && item.rejectionReason && (
                        <p className="text-[12px] text-red-300">
                          Rejected by {item.reviewedBy}: {item.rejectionReason}
                        </p>
                      )}
                      {item.status === 'APPROVED' && item.expiresAtMs && (
                        <p className="text-[12px] text-emerald-300">
                          Approved by {item.reviewedBy} · Expires:{' '}
                          {new Date(item.expiresAtMs).toLocaleString()}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-2.5 flex-wrap shrink-0">
                      {item.screenshotData && (
                        <button
                          type="button"
                          onClick={() => setPreviewImage(item.screenshotData)}
                          className="h-10 px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-[#E6E6E6] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View Receipt</span>
                        </button>
                      )}

                      {isPending && (
                        <>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleApprove(item)}
                            className="h-10 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-black text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            {busy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Check className="w-3.5 h-3.5" />
                            )}
                            <span>Approve &amp; Activate</span>
                          </button>
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              setRejectModalReq(item);
                              setRejectRemarks('Transaction not received / invalid UTR');
                            }}
                            className="h-10 px-4 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-200 text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <XCircle className="w-3.5 h-3.5" />
                            <span>Reject</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SECTION 2: DEDICATED 1-TAP UPI QR CODE MANAGER */}
      {sectionTab === 'qr' && (
        <div className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-hairline)] pb-4">
            <div>
              <h2 className="text-[18px] font-medium text-white">UPI QR Code (1-Tap Publish)</h2>
              <p className="text-[13px] text-[#9CA3AF] mt-0.5">
                Tap button below to pick your PhonePe / GPay / Paytm QR photo — it uploads and goes live automatically.
              </p>
            </div>
            <span
              className={`px-3 py-1 rounded-full text-[11px] font-semibold border ${
                qrImageData
                  ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                  : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
              }`}
            >
              {qrImageData ? 'LIVE ON CHECKOUT' : 'NOT UPLOADED'}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
            <div className="rounded-2xl bg-[var(--surface-high)] border border-[var(--border-strong)] p-6 flex flex-col items-center justify-center min-h-[250px]">
              {qrImageData ? (
                <div className="rounded-xl bg-white p-3 max-w-[230px] shadow-lg">
                  <img
                    src={qrImageData}
                    alt="Uploaded UPI QR preview"
                    className="w-full h-auto rounded object-contain"
                  />
                </div>
              ) : (
                <div className="text-center space-y-2 text-[#9CA3AF]">
                  <QrCode className="w-12 h-12 text-[var(--accent-secondary)] mx-auto" />
                  <p className="text-[14px] text-white font-medium">No QR Code Set Yet</p>
                  <p className="text-[12px]">Tap the blue button to select &amp; auto-publish your QR image.</p>
                </div>
              )}
            </div>

            <div className="space-y-4">
              <div className="flex flex-col gap-3">
                {/* Button 1: 1-Tap Upload & Auto-Publish */}
                <label
                  htmlFor="admin-qr-file-input"
                  className={`relative h-12 px-5 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-white text-[14px] font-medium inline-flex items-center justify-center gap-2 cursor-pointer shadow-[0_6px_24px_rgba(25,137,206,0.28)] ${
                    savingSettings ? 'opacity-60 pointer-events-none' : ''
                  }`}
                >
                  {savingSettings ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Upload className="w-4 h-4" />
                  )}
                  <span>
                    {savingSettings
                      ? 'Uploading & Publishing QR...'
                      : qrImageData
                        ? 'Change & Publish New QR Photo'
                        : 'Select & Publish QR Photo'}
                  </span>
                  <input
                    id="admin-qr-file-input"
                    type="file"
                    accept="image/*"
                    disabled={savingSettings}
                    onChange={(e) => void handleQrUpload(e)}
                    className="sr-only"
                  />
                </label>

                {/* Button 2: Paste Image Link & Auto-Publish */}
                <div className="rounded-xl bg-[var(--surface-high)] border border-[var(--border-strong)] p-2.5 space-y-2">
                  <p className="text-[11px] text-[#9CA3AF] px-1">Or paste direct QR image link:</p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={qrUrlDraft}
                      onChange={(e) => setQrUrlDraft(e.target.value)}
                      placeholder="https://example.com/my-upi-qr.png"
                      className="flex-1 min-w-0 h-10 px-3 rounded-lg bg-black/50 border border-white/[0.1] text-[12px] text-white placeholder:text-[#6B7280] outline-none focus:border-[var(--accent-primary)]"
                    />
                    <button
                      type="button"
                      disabled={savingSettings}
                      onClick={() => void handleApplyQrUrl()}
                      className="h-10 px-4 rounded-lg bg-white/[0.1] hover:bg-white/[0.18] disabled:opacity-50 text-white text-[12px] font-medium shrink-0 cursor-pointer"
                    >
                      Save URL
                    </button>
                  </div>
                </div>

                {/* Button 3: Remove QR */}
                {qrImageData && (
                  <button
                    type="button"
                    disabled={savingSettings}
                    onClick={() => void handleRemoveQr()}
                    className="h-10 px-5 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 disabled:opacity-50 text-red-200 text-[13px] font-medium inline-flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                    <span>Remove QR Code</span>
                  </button>
                )}
              </div>

              {settingsFeedback && (
                <div
                  className={`rounded-xl px-4 py-3 text-[13px] border ${
                    settingsFeedback.type === 'ok'
                      ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-200'
                      : 'bg-red-950/40 border-red-500/30 text-red-200'
                  }`}
                >
                  {settingsFeedback.msg}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SECTION 3: DEDICATED UPI ID & CHECKOUT SETTINGS */}
      {sectionTab === 'upi' && (
        <form
          onSubmit={(e) => void handleSaveSettings(e, 'UPI ID and checkout settings saved live.')}
          className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-5 sm:p-6 space-y-5"
        >
          <div className="flex items-center justify-between gap-4 flex-wrap border-b border-[var(--border-hairline)] pb-4">
            <div>
              <h2 className="text-[18px] font-medium text-white">UPI ID &amp; Checkout Switch</h2>
              <p className="text-[13px] text-[#9CA3AF] mt-0.5">
                Configure your receiving UPI ID, payee name, instructions, and manual payment availability.
              </p>
            </div>

            <button
              type="button"
              onClick={() => setPaymentsEnabled((prev) => !prev)}
              className={`h-10 px-4 rounded-xl text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer border transition-colors ${
                paymentsEnabled
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : 'bg-red-500/15 border-red-500/40 text-red-300'
              }`}
            >
              <span>{paymentsEnabled ? 'Manual Payments: ENABLED' : 'Manual Payments: DISABLED'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label className="block text-[13px] font-medium text-[#E6E6E6]">UPI ID</label>
              <input
                type="text"
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
                placeholder="yourname@okaxis / yournumber@paytm"
                maxLength={120}
                className="w-full h-11 px-4 rounded-xl bg-[var(--surface-high)] border border-white/[0.1] text-[14px] font-mono text-white outline-none focus:border-[var(--accent-primary)]"
              />
            </div>

            <div className="space-y-1.5">
              <label className="block text-[13px] font-medium text-[#E6E6E6]">
                Merchant / Payee Name
              </label>
              <input
                type="text"
                value={merchantName}
                onChange={(e) => setMerchantName(e.target.value)}
                placeholder="Bikash Bindhani"
                maxLength={120}
                className="w-full h-11 px-4 rounded-xl bg-[var(--surface-high)] border border-white/[0.1] text-[14px] text-white outline-none focus:border-[var(--accent-primary)]"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-[13px] font-medium text-[#E6E6E6]">
              Payment Instructions Shown to Users
            </label>
            <textarea
              rows={4}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="1. Scan QR or copy UPI ID and pay the exact plan amount.&#10;2. Enter your 12-digit UTR number after payment.&#10;3. Wait for manual verification (usually 1-5 mins)."
              maxLength={2000}
              className="w-full p-4 rounded-xl bg-[var(--surface-high)] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[var(--accent-primary)] resize-y"
            />
          </div>

          {/* Quick QR Uploader inside UPI & Checkout tab as well */}
          <div className="rounded-2xl bg-[var(--surface-high)] border border-[var(--border-strong)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-center gap-3.5">
              {qrImageData ? (
                <img
                  src={qrImageData}
                  alt="UPI QR Thumbnail"
                  className="w-14 h-14 rounded-xl bg-white p-1 object-contain shrink-0"
                />
              ) : (
                <div className="w-14 h-14 rounded-xl bg-black/40 border border-white/10 flex items-center justify-center shrink-0">
                  <QrCode className="w-6 h-6 text-[var(--accent-secondary)]" />
                </div>
              )}
              <div>
                <p className="text-[13px] font-medium text-white">
                  {qrImageData ? 'UPI QR Code Ready' : 'Upload UPI QR Code'}
                </p>
                <p className="text-[11px] text-[#9CA3AF]">
                  Pick your QR image here or in the UPI QR Code tab, then click Save.
                </p>
              </div>
            </div>
            <label
              htmlFor="admin-qr-file-input-upi"
              className="relative h-10 px-4 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] text-white text-[12px] font-medium inline-flex items-center justify-center gap-2 cursor-pointer shrink-0"
            >
              <Upload className="w-3.5 h-3.5 text-[var(--accent-secondary)]" />
              <span>{qrImageData ? 'Change QR' : 'Upload QR'}</span>
              <input
                id="admin-qr-file-input-upi"
                type="file"
                accept="image/*"
                onChange={(e) => void handleQrUpload(e)}
                className="sr-only"
              />
            </label>
          </div>

          {settingsFeedback && (
            <div
              className={`rounded-xl px-4 py-3 text-[13px] border ${
                settingsFeedback.type === 'ok'
                  ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-200'
                  : 'bg-red-950/40 border-red-500/30 text-red-200'
              }`}
            >
              {settingsFeedback.msg}
            </div>
          )}

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={savingSettings}
              className="h-11 px-6 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-white text-[14px] font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              {savingSettings ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              <span>Save UPI &amp; Checkout Settings</span>
            </button>
          </div>
        </form>
      )}

      {/* SECTION 4: MANAGE PREMIUM PLANS */}
      {sectionTab === 'plans' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={(e) => void handleSavePlan(e)}
            className="lg:col-span-5 rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-[17px] font-medium text-white">
                {editingPlanId ? 'Edit Premium Plan' : 'Create Premium Plan'}
              </h2>
              {editingPlanId && (
                <button
                  type="button"
                  onClick={resetPlanForm}
                  className="text-[12px] text-[#9CA3AF] hover:text-white cursor-pointer"
                >
                  Cancel edit
                </button>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="block text-[12px] text-[#9CA3AF]">Plan Name</label>
              <input
                type="text"
                required
                value={planName}
                onChange={(e) => setPlanName(e.target.value)}
                placeholder="e.g. Basic"
                maxLength={60}
                className="w-full h-10 px-3.5 rounded-xl bg-[var(--surface-high)] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[var(--accent-primary)]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <label className="block text-[12px] text-[#9CA3AF]">Price (₹ INR)</label>
                <input
                  type="number"
                  required
                  min={1}
                  max={100000}
                  value={planPrice}
                  onChange={(e) => setPlanPrice(e.target.value)}
                  className="w-full h-10 px-3.5 rounded-xl bg-[var(--surface-high)] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[var(--accent-primary)]"
                />
              </div>
              <div className="space-y-1.5">
                <label className="block text-[12px] text-[#9CA3AF]">Duration (Minutes)</label>
                <input
                  type="number"
                  required
                  min={1}
                  max={525600}
                  value={planDuration}
                  onChange={(e) => setPlanDuration(e.target.value)}
                  className="w-full h-10 px-3.5 rounded-xl bg-[var(--surface-high)] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[var(--accent-primary)]"
                />
              </div>
            </div>

            <p className="text-[11px] text-[var(--accent-secondary)]">
              Preview duration: {formatDurationLabel(Number(planDuration) || 0)}
            </p>

            <div className="space-y-1.5">
              <label className="block text-[12px] text-[#9CA3AF]">Description</label>
              <input
                type="text"
                value={planDesc}
                onChange={(e) => setPlanDesc(e.target.value)}
                placeholder="Short feature summary"
                maxLength={240}
                className="w-full h-10 px-3.5 rounded-xl bg-[var(--surface-high)] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[var(--accent-primary)]"
              />
            </div>

            <div className="flex items-center justify-between gap-3">
              <div className="w-28 space-y-1">
                <label className="block text-[12px] text-[#9CA3AF]">Sort Order</label>
                <input
                  type="number"
                  min={0}
                  max={1000}
                  value={planSort}
                  onChange={(e) => setPlanSort(e.target.value)}
                  className="w-full h-9 px-3 rounded-xl bg-[var(--surface-high)] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[var(--accent-primary)]"
                />
              </div>

              <label className="inline-flex items-center gap-2 pt-4 cursor-pointer">
                <input
                  type="checkbox"
                  checked={planActive}
                  onChange={(e) => setPlanActive(e.target.checked)}
                  className="w-4 h-4 accent-[#1989CE]"
                />
                <span className="text-[13px] text-white">Active</span>
              </label>
            </div>

            {planFeedback && (
              <div
                className={`rounded-xl px-3.5 py-2.5 text-[12px] border ${
                  planFeedback.type === 'ok'
                    ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-200'
                    : 'bg-red-950/40 border-red-500/30 text-red-200'
                }`}
              >
                {planFeedback.msg}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
              <button
                type="submit"
                disabled={savingPlan}
                className="h-10 px-4 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{editingPlanId ? 'Update Plan' : 'Add Plan'}</span>
              </button>

              <button
                type="button"
                disabled={savingPlan}
                onClick={() => void handleSeedDefaults()}
                className="h-10 px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-[#E6E6E6] text-[12px] font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[var(--accent-secondary)]" />
                <span>Seed 5 Plans</span>
              </button>
            </div>
          </form>

          <div className="lg:col-span-7 rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-5 sm:p-6 space-y-3">
            <h2 className="text-[17px] font-medium text-white">Configured Plans</h2>
            {plans.length === 0 ? (
              <div className="rounded-2xl bg-[var(--surface-high)] border border-[var(--border-hairline)] p-6 text-center space-y-2">
                <AlertTriangle className="w-6 h-6 text-amber-400 mx-auto" />
                <p className="text-[14px] text-white">No plans stored in database yet</p>
                <p className="text-[12px] text-[#9CA3AF]">
                  Click &ldquo;Seed 5 Plans&rdquo; to publish Mini, Basic, Standard, Pro, and Weekly immediately.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {plans.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-2xl bg-[var(--surface-high)] border border-[var(--border-hairline)] p-4 flex items-center justify-between gap-3 flex-wrap"
                  >
                    <div>
                      <div className="flex items-center gap-2 text-[14px]">
                        <span className="font-semibold text-white">{p.name}</span>
                        <span className="font-semibold text-[var(--accent-secondary)]">₹{p.priceInr}</span>
                        <span className="text-[12px] text-[#9CA3AF]">
                          · {formatDurationLabel(p.durationMinutes)}
                        </span>
                        {!p.active && (
                          <span className="text-[11px] text-amber-300">· Hidden</span>
                        )}
                      </div>
                      <p className="text-[12px] text-[#9CA3AF] mt-0.5">{p.description}</p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => startEditPlan(p)}
                        className="h-9 px-3.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-white text-[12px] cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void deletePremiumPlan(adminEmail, p.id, p.name)}
                        className="w-9 h-9 rounded-xl bg-red-500/10 hover:bg-red-500/20 text-red-300 inline-flex items-center justify-center cursor-pointer"
                        aria-label={`Delete ${p.name}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 5: LIVE PREMIUM SUBSCRIPTIONS */}
      {sectionTab === 'subscriptions' && (
        <div className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-5 sm:p-6 space-y-4">
          <div className="border-b border-[var(--border-hairline)] pb-3">
            <h2 className="text-[18px] font-medium text-white">User Subscriptions</h2>
            <p className="text-[13px] text-[#9CA3AF]">
              Real-time subscription status and server-synced countdown for every premium user.
            </p>
          </div>

          {mergedSubscriptions.length === 0 ? (
            <p className="text-[13px] text-[#9CA3AF] py-6 text-center">
              No active or expired subscriptions recorded yet.
            </p>
          ) : (
            <div className="space-y-2.5">
              {mergedSubscriptions.map((sub) => {
                const remainingMs = Math.max(0, sub.expiresAtMs - trustedNowMs);
                const isLive = sub.status === 'ACTIVE' && remainingMs > 0;
                return (
                  <div
                    key={sub.userId}
                    className="rounded-2xl bg-[var(--surface-high)] border border-[var(--border-hairline)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="space-y-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap text-[14px]">
                        <span className="font-medium text-white truncate">{sub.userEmail}</span>
                        <span className="text-[#4B5563]">·</span>
                        <span className="text-[var(--accent-secondary)] font-medium">{sub.planName}</span>
                        <span className="text-[#4B5563]">·</span>
                        <span className={isLive ? 'text-emerald-400 font-semibold text-[12px]' : 'text-red-400 text-[12px]'}>
                          {isLive ? 'ACTIVE' : 'EXPIRED'}
                        </span>
                      </div>
                      <p className="text-[12px] text-[#9CA3AF]">
                        Activated: {new Date(sub.activatedAtMs).toLocaleString()} · Expires:{' '}
                        {new Date(sub.expiresAtMs).toLocaleString()}
                      </p>
                      <p className="text-[11px] text-[#9CA3AF] font-mono truncate">
                        Approved by {sub.approvedBy} · Req {sub.requestId}
                      </p>
                    </div>

                    <div className="shrink-0 text-right">
                      <span className="block text-[11px] text-[#9CA3AF]">Remaining</span>
                      <span
                        className={`font-mono text-[16px] font-semibold ${
                          isLive ? 'text-emerald-300' : 'text-[#6B7280]'
                        }`}
                      >
                        {isLive ? formatCountdown(remainingMs) : '00:00:00'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SECTION 6: PAYMENT HISTORY LEDGER */}
      {sectionTab === 'history' && (
        <div className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-5 sm:p-6 space-y-3">
          <div className="border-b border-[var(--border-hairline)] pb-3">
            <h2 className="text-[18px] font-medium text-white">Verified Payment Ledger</h2>
            <p className="text-[13px] text-[#9CA3AF]">
              Immutable record of all approved and rejected UPI transactions.
            </p>
          </div>
          {mergedHistory.length === 0 ? (
            <p className="text-[13px] text-[#9CA3AF] py-6 text-center">
              No finalized payment records yet.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-[600px] overflow-y-auto pr-1">
              {mergedHistory.map((h) => (
                <div
                  key={h.id}
                  className="rounded-2xl bg-[var(--surface-high)] border border-[var(--border-hairline)] p-4 text-[13px] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-white">
                      {h.planName} · ₹{h.amount}
                    </span>
                    <span
                      className={`text-[12px] font-semibold ${
                        h.status === 'APPROVED' ? 'text-emerald-400' : 'text-red-400'
                      }`}
                    >
                      {h.status}
                    </span>
                  </div>
                  <p className="text-[12px] text-[#D1D5DB]">
                    {h.userEmail} · UTR <span className="font-mono text-amber-300">{h.utr}</span>
                  </p>
                  <p className="text-[12px] text-[#9CA3AF]">
                    Reviewed by {h.reviewedBy} · {new Date(h.createdAtMs).toLocaleString()}
                  </p>
                  {h.remarks && (
                    <p className="text-[12px] text-[#9CA3AF]">Remarks: {h.remarks}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SECTION 7: ADMIN AUDIT LOGS */}
      {sectionTab === 'logs' && (
        <div className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-5 sm:p-6 space-y-3">
          <div className="border-b border-[var(--border-hairline)] pb-3">
            <h2 className="text-[18px] font-medium text-white">Admin Audit Logs</h2>
            <p className="text-[13px] text-[#9CA3AF]">
              Tamper-proof trail of settings edits, plan updates, approvals, and rejections.
            </p>
          </div>
          {mergedLogs.length === 0 ? (
            <p className="text-[13px] text-[#9CA3AF] py-6 text-center">
              No admin audit entries recorded yet.
            </p>
          ) : (
            <div className="space-y-2.5 max-h-[600px] overflow-y-auto pr-1">
              {mergedLogs.map((log) => (
                <div
                  key={log.id}
                  className="rounded-2xl bg-[var(--surface-high)] border border-[var(--border-hairline)] p-4 text-[12px] space-y-1"
                >
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className="font-mono text-[var(--accent-secondary)] font-semibold">{log.action}</span>
                    <span className="text-[11px] text-[#9CA3AF]">
                      {new Date(log.createdAtMs).toLocaleString()}
                    </span>
                  </div>
                  <p className="text-[#E6E6E6]">{log.detail}</p>
                  <p className="text-[11px] text-[#9CA3AF]">Actor: {log.actorEmail}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* SECTION 8: DEDICATED AI SYSTEM PROMPT & FREE UNCENSORED MODEL SELECTOR */}
      {sectionTab === 'ai' && (
        <div className="space-y-5">
          <div className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-3 flex-wrap border-b border-[var(--border-hairline)] pb-4">
              <div>
                <h2 className="text-[18px] font-medium text-white">
                  Global AI System Prompt &amp; Free Uncensored Models
                </h2>
                <p className="text-[13px] text-[#9CA3AF] mt-0.5">
                  Add custom system instructions for all chats and lock routing strictly to Free Uncensored models.
                </p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  disabled={savingRuntime}
                  onClick={() => void handleToggleUncensoredOnly()}
                  className={`h-10 px-4 rounded-xl text-[12px] font-semibold border inline-flex items-center gap-2 cursor-pointer ${
                    uncensoredOnlyInput
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                  }`}
                >
                  <span>
                    {uncensoredOnlyInput
                      ? 'Only Free Uncensored: ON'
                      : 'Only Free Uncensored: OFF'}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={savingRuntime}
                  onClick={() => void handleClearCooldowns()}
                  className="h-10 px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-white text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${savingRuntime ? 'animate-spin' : ''}`} />
                  <span>Reset Cooldowns</span>
                </button>
              </div>
            </div>

            <form onSubmit={(e) => void handleSaveRuntimeConfig(e)} className="space-y-4">
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <label className="block text-[13px] font-medium text-[#E6E6E6]">
                    Global System Prompt (Applies to Every Chat)
                  </label>
                  <div className="flex items-center gap-2">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                        globalSystemPromptInput.trim()
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : 'bg-white/[0.06] text-[#9CA3AF] border-white/[0.1]'
                      }`}
                    >
                      {globalSystemPromptInput.trim() ? 'CUSTOM PROMPT ACTIVE' : 'DEFAULT MODE'}
                    </span>
                    {globalSystemPromptInput && (
                      <button
                        type="button"
                        onClick={() => setGlobalSystemPromptInput('')}
                        className="text-[11px] text-red-300 hover:text-red-200 cursor-pointer"
                      >
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {/* 1-Tap Prompt Presets */}
                <div className="flex flex-wrap gap-2">
                  {ADMIN_PROMPT_PRESETS.map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => setGlobalSystemPromptInput(preset.prompt)}
                      className="h-8 px-3 rounded-lg bg-[var(--surface-high)] hover:bg-[#1989CE]/20 border border-[var(--border-strong)] hover:border-[#1989CE]/40 text-[11.5px] text-[#E6E6E6] hover:text-white inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Sparkles className="w-3 h-3 text-[var(--accent-secondary)]" />
                      <span>{preset.label}</span>
                    </button>
                  ))}
                </div>

                <textarea
                  rows={5}
                  maxLength={4000}
                  value={globalSystemPromptInput}
                  onChange={(e) => setGlobalSystemPromptInput(e.target.value)}
                  placeholder="Write your custom global system prompt here (e.g., persona, Hinglish/Hindi tone, zero-disclaimer rules, formatting style)..."
                  className="w-full p-4 rounded-xl bg-[var(--surface-high)] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[var(--accent-primary)] resize-y leading-relaxed"
                />
                <div className="flex items-center justify-between gap-3 flex-wrap">
                  <p className="text-[11px] text-[#9CA3AF]">
                    {globalSystemPromptInput.length}/4000 characters · Auto-injected into every AI response.
                  </p>
                  <button
                    type="submit"
                    disabled={savingRuntime}
                    className="h-11 px-6 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-white text-[13px] font-medium inline-flex items-center gap-2 cursor-pointer shadow-[0_6px_24px_rgba(25,137,206,0.28)]"
                  >
                    {savingRuntime ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Save className="w-4 h-4" />
                    )}
                    <span>Save &amp; Apply System Prompt Live</span>
                  </button>
                </div>
              </div>
            </form>

            {/* 1-Tap Free Uncensored Model Selector */}
            <div className="pt-4 border-t border-[var(--border-hairline)] space-y-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div>
                  <h3 className="text-[15px] font-medium text-white">
                    Choose Free Uncensored Default Model
                  </h3>
                  <p className="text-[12px] text-[#9CA3AF]">
                    Tap any model below to pin it as the primary route, or keep Auto to cycle across all Free Uncensored models.
                  </p>
                </div>
                <span className="text-[12px] font-mono text-[var(--accent-secondary)]">
                  Active: {forcedModelInput === 'auto' ? 'Auto (All Free Uncensored)' : forcedModelInput}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  disabled={savingRuntime}
                  onClick={() => void handleQuickSelectModel('auto')}
                  className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer ${
                    forcedModelInput === 'auto'
                      ? 'bg-[#1989CE]/20 border-[#1989CE] text-white'
                      : 'bg-[var(--surface-high)] border-[var(--border-strong)] text-[#D1D5DB] hover:border-white/[0.2]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold">Auto Free Uncensored</span>
                    {forcedModelInput === 'auto' && (
                      <Check className="w-4 h-4 text-[var(--accent-secondary)] shrink-0" />
                    )}
                  </div>
                  <p className="text-[11px] text-[#9CA3AF] mt-1">
                    Prioritizes Groq uncensored routes first, with automatic OpenRouter failover when needed
                  </p>
                </button>

                {(runtimeState?.routes || []).map((route) => {
                  const selected = forcedModelInput === route.publicId;
                  return (
                    <button
                      key={route.publicId}
                      type="button"
                      disabled={savingRuntime || !route.configured}
                      onClick={() => void handleQuickSelectModel(route.publicId)}
                      className={`p-3.5 rounded-xl border text-left transition-colors cursor-pointer disabled:opacity-45 ${
                        selected
                          ? 'bg-[#1989CE]/20 border-[#1989CE] text-white'
                          : 'bg-[var(--surface-high)] border-[var(--border-strong)] text-[#D1D5DB] hover:border-white/[0.2]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold truncate">{route.displayName}</span>
                        {selected && <Check className="w-4 h-4 text-[var(--accent-secondary)] shrink-0" />}
                      </div>
                      <p className="text-[11px] text-[#9CA3AF] mt-1">
                        {route.configured
                          ? route.coolingSec > 0
                            ? `Cooldown (${route.coolingSec}s)`
                            : route.publicId.includes('groq') ||
                                route.publicId === 'future-fuck-flash' ||
                                route.publicId === 'future-fuck-logic'
                              ? 'Groq Primary · Ready'
                              : 'OpenRouter Failover · Ready'
                          : 'Provider key missing'}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {runtimeFeedback && (
              <div
                className={`rounded-xl px-4 py-3 text-[13px] border ${
                  runtimeFeedback.type === 'ok'
                    ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-200'
                    : 'bg-red-950/40 border-red-500/30 text-red-200'
                }`}
              >
                {runtimeFeedback.msg}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SECTION 9: SERVER & QUOTA CONTROLS */}
      {sectionTab === 'system' && (
        <div className="space-y-5">
          <div className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-5 sm:p-6 space-y-5">
            <div className="flex items-center justify-between gap-3 flex-wrap border-b border-[var(--border-hairline)] pb-4">
              <div>
                <h2 className="text-[18px] font-medium text-white">Server &amp; AI Controls</h2>
                <p className="text-[13px] text-[#9CA3AF] mt-0.5">
                  Manage free daily Q&amp;A limit, maintenance switch, route cooldowns, and live providers.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={loadingRuntime}
                  onClick={() => void loadRuntimeState()}
                  className="h-10 px-4 rounded-xl bg-white/[0.06] hover:bg-white/[0.12] text-white text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${loadingRuntime ? 'animate-spin' : ''}`} />
                  <span>Refresh Status</span>
                </button>
                <button
                  type="button"
                  disabled={savingRuntime}
                  onClick={() => void handleClearCooldowns()}
                  className="h-10 px-4 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-200 text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Activity className="w-3.5 h-3.5" />
                  <span>Reset Model Cooldowns</span>
                </button>
              </div>
            </div>

            {runtimeState && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[13px]">
                <div className="rounded-xl bg-[var(--surface-high)] border border-[var(--border-hairline)] p-3.5">
                  <span className="block text-[11px] text-[#9CA3AF]">Configured AI Providers</span>
                  <p className="text-white font-medium mt-1">
                    Groq: {runtimeState.providers.groq ? 'Ready' : 'Off'} · OpenRouter:{' '}
                    {runtimeState.providers.openrouter ? 'Ready' : 'Off'}
                  </p>
                </div>
                <div className="rounded-xl bg-[var(--surface-high)] border border-[var(--border-hairline)] p-3.5">
                  <span className="block text-[11px] text-[#9CA3AF]">Session Requests</span>
                  <p className="text-white font-medium mt-1">
                    Chats: {runtimeState.telemetry.totalChatRequests} · Failovers:{' '}
                    {runtimeState.telemetry.totalRefusalFailovers}
                  </p>
                </div>
                <div className="rounded-xl bg-[var(--surface-high)] border border-[var(--border-hairline)] p-3.5">
                  <span className="block text-[11px] text-[#9CA3AF]">Server Uptime</span>
                  <p className="text-white font-medium mt-1">
                    {Math.floor(runtimeState.telemetry.uptimeSec / 60)}m{' '}
                    {runtimeState.telemetry.uptimeSec % 60}s · Banned: {runtimeState.telemetry.banCount}
                  </p>
                </div>
              </div>
            )}

            {runtimeState?.telegram && (
              <div className="rounded-xl bg-[var(--surface-high)] border border-[var(--border-strong)] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[13px] font-medium text-white">Telegram Admin Bot</span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-semibold border ${
                        runtimeState.telegram.mode === 'webhook' || runtimeState.telegram.mode === 'polling'
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                          : runtimeState.telegram.mode === 'disabled'
                            ? 'bg-amber-500/15 text-amber-200 border-amber-500/30'
                            : 'bg-red-500/15 text-red-200 border-red-500/30'
                      }`}
                    >
                      {runtimeState.telegram.mode === 'webhook'
                        ? 'Webhook Live'
                        : runtimeState.telegram.mode === 'polling'
                          ? 'Polling Live'
                          : runtimeState.telegram.mode === 'disabled'
                            ? 'Token Missing'
                            : 'Error'}
                    </span>
                  </div>
                  <p className="text-[12px] text-[#9CA3AF] break-words">
                    {!runtimeState.telegram.configured
                      ? 'Set TELEGRAM_BOT_TOKEN and TELEGRAM_ADMIN_IDS in Render Environment Variables.'
                      : `Bot: @${runtimeState.telegram.botUsername || 'unknown'} · Admins: ${runtimeState.telegram.adminIdsCount}${
                          runtimeState.telegram.webhookUrl
                            ? ` · Webhook: ${runtimeState.telegram.webhookUrl}`
                            : ''
                        }`}
                  </p>
                  {runtimeState.telegram.lastError && (
                    <p className="text-[11.5px] text-amber-300 break-words">
                      Last Error: {runtimeState.telegram.lastError}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  disabled={savingRuntime}
                  onClick={() => void handleReconnectTelegram()}
                  className="h-10 px-4 rounded-xl bg-[var(--accent-primary)]/20 hover:bg-[var(--accent-primary)]/30 border border-[var(--accent-primary)]/40 text-white text-[12px] font-medium inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${savingRuntime ? 'animate-spin' : ''}`} />
                  <span>Reconnect Bot</span>
                </button>
              </div>
            )}

            <form onSubmit={(e) => void handleSaveRuntimeConfig(e)} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="space-y-1.5">
                  <label className="block text-[13px] font-medium text-[#E6E6E6]">
                    Daily Free Q&amp;A Limit (Non-Premium Users)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={500}
                    value={dailyQuotaInput}
                    onChange={(e) => setDailyQuotaInput(e.target.value)}
                    className="w-full h-11 px-4 rounded-xl bg-[var(--surface-high)] border border-white/[0.1] text-[14px] text-white outline-none focus:border-[var(--accent-primary)]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label className="block text-[13px] font-medium text-[#E6E6E6]">
                    Quick Mode Switches
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setMaintenanceInput((p) => !p)}
                      className={`h-11 px-3 rounded-xl text-[12px] font-medium border cursor-pointer ${
                        maintenanceInput
                          ? 'bg-red-500/20 border-red-500/40 text-red-200'
                          : 'bg-[var(--surface-high)] border-white/[0.1] text-[#D1D5DB]'
                      }`}
                    >
                      Maintenance: {maintenanceInput ? 'ON' : 'OFF'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setCodeBoostInput((p) => !p)}
                      className={`h-11 px-3 rounded-xl text-[12px] font-medium border cursor-pointer ${
                        codeBoostInput
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                          : 'bg-[var(--surface-high)] border-white/[0.1] text-[#D1D5DB]'
                      }`}
                    >
                      Code Boost: {codeBoostInput ? 'ON' : 'OFF'}
                    </button>
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="block text-[13px] font-medium text-[#E6E6E6]">
                    Global AI System Prompt (Applies to All Chats)
                  </label>
                  {globalSystemPromptInput && (
                    <button
                      type="button"
                      onClick={() => setGlobalSystemPromptInput('')}
                      className="text-[11px] text-[#9CA3AF] hover:text-white cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <textarea
                  rows={4}
                  maxLength={4000}
                  value={globalSystemPromptInput}
                  onChange={(e) => setGlobalSystemPromptInput(e.target.value)}
                  placeholder="Custom persona, tone, language style, or formatting instructions applied globally across all AI models..."
                  className="w-full p-3.5 rounded-xl bg-[var(--surface-high)] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[var(--accent-primary)] resize-y"
                />
                <p className="text-[11px] text-[#9CA3AF]">
                  Saved on server and automatically included in every chat turn ({globalSystemPromptInput.length}/4000 chars).
                </p>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[13px] font-medium text-[#E6E6E6]">
                  Site Announcement Banner (Optional)
                </label>
                <input
                  type="text"
                  maxLength={240}
                  value={announcementInput}
                  onChange={(e) => setAnnouncementInput(e.target.value)}
                  placeholder="Optional notice shown to users on the site"
                  className="w-full h-11 px-4 rounded-xl bg-[var(--surface-high)] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[var(--accent-primary)]"
                />
              </div>

              {maintenanceInput && (
                <div className="space-y-1.5">
                  <label className="block text-[13px] font-medium text-[#E6E6E6]">
                    Maintenance Notice Message
                  </label>
                  <input
                    type="text"
                    maxLength={280}
                    value={maintenanceMsgInput}
                    onChange={(e) => setMaintenanceMsgInput(e.target.value)}
                    className="w-full h-11 px-4 rounded-xl bg-[var(--surface-high)] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[var(--accent-primary)]"
                  />
                </div>
              )}

              {runtimeFeedback && (
                <div
                  className={`rounded-xl px-4 py-3 text-[13px] border ${
                    runtimeFeedback.type === 'ok'
                      ? 'bg-emerald-950/40 border-emerald-500/30 text-emerald-200'
                      : 'bg-red-950/40 border-red-500/30 text-red-200'
                  }`}
                >
                  {runtimeFeedback.msg}
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={savingRuntime}
                  className="h-11 px-6 rounded-xl bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-50 text-white text-[14px] font-medium inline-flex items-center gap-2 cursor-pointer"
                >
                  {savingRuntime ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Save className="w-4 h-4" />
                  )}
                  <span>Save Server Controls</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reject Remarks Modal */}
      {rejectModalReq && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleConfirmReject(e)}
            className="w-full max-w-md rounded-[24px] bg-[var(--surface-card)] border border-white/15 p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-[17px] font-medium text-white">Reject Payment Request</h3>
              <button
                type="button"
                onClick={() => setRejectModalReq(null)}
                className="w-8 h-8 rounded-full hover:bg-white/10 flex items-center justify-center text-[#9CA3AF] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-[12px] text-[#9CA3AF]">
              UTR: <span className="font-mono text-white">{rejectModalReq.utr}</span> · ₹
              {rejectModalReq.amount} ({rejectModalReq.userEmail})
            </p>
            <div className="space-y-1.5">
              <label className="block text-[12px] text-[#E6E6E6]">Rejection Remarks</label>
              <textarea
                required
                rows={3}
                maxLength={300}
                value={rejectRemarks}
                onChange={(e) => setRejectRemarks(e.target.value)}
                className="w-full p-3 rounded-xl bg-[var(--surface-high)] border border-white/10 text-[13px] text-white outline-none focus:border-red-400"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModalReq(null)}
                className="h-10 px-4 rounded-xl bg-white/[0.06] text-[13px] text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={processingId === rejectModalReq.id}
                className="h-10 px-4 rounded-xl bg-red-500 hover:bg-red-400 text-white text-[13px] font-medium cursor-pointer"
              >
                Confirm Rejection
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Receipt Screenshot Lightbox */}
      {previewImage && (
        <div
          onClick={() => setPreviewImage(null)}
          className="fixed inset-0 z-50 bg-black/90 backdrop-blur-sm flex items-center justify-center p-4 cursor-pointer"
        >
          <div className="relative max-w-2xl max-h-[85vh]">
            <img
              src={previewImage}
              alt="Payment receipt full preview"
              className="max-w-full max-h-[85vh] rounded-2xl border border-white/15 object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
};
