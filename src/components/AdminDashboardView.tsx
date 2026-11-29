import React, { useEffect, useMemo, useRef, useState } from 'react';
import { User } from 'firebase/auth';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  CreditCard,
  Eye,
  Loader2,
  Plus,
  QrCode,
  Save,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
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
} from '../types/ai';
import {
  approvePaymentRequestAtomic,
  compressImageToDataUrl,
  deletePremiumPlan,
  formatDurationLabel,
  isAdminEmail,
  rejectPaymentRequestAtomic,
  savePaymentSettings,
  savePremiumPlan,
  seedDefaultPremiumPlans,
  subscribeAdminLogs,
  subscribeAllPaymentRequests,
  subscribePaymentHistory,
  subscribePaymentSettings,
  subscribePremiumPlans,
} from '../services/paymentService';

interface AdminDashboardViewProps {
  user: User | null;
}

type AdminSectionTab = 'queue' | 'settings' | 'plans' | 'logs';

export const AdminDashboardView: React.FC<AdminDashboardViewProps> = ({ user }) => {
  const authorized = isAdminEmail(user?.email);

  const [sectionTab, setSectionTab] = useState<AdminSectionTab>('queue');
  const [queueFilter, setQueueFilter] = useState<'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL'>('PENDING');

  const [settings, setSettings] = useState<PaymentSettings | null>(null);
  const [plans, setPlans] = useState<PremiumPlan[]>([]);
  const [requests, setRequests] = useState<PaymentRequest[]>([]);
  const [history, setHistory] = useState<PaymentHistoryItem[]>([]);
  const [logs, setLogs] = useState<AdminLogItem[]>([]);

  // Settings form state
  const [upiId, setUpiId] = useState('');
  const [merchantName, setMerchantName] = useState('');
  const [qrImageData, setQrImageData] = useState('');
  const [instructions, setInstructions] = useState('');
  const [paymentsEnabled, setPaymentsEnabled] = useState(true);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsFeedback, setSettingsFeedback] = useState<{ type: 'ok' | 'err'; msg: string } | null>(null);
  const qrInputRef = useRef<HTMLInputElement>(null);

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

  useEffect(() => {
    if (!authorized) return;

    const unsubSettings = subscribePaymentSettings((data) => {
      setSettings(data);
      if (data) {
        setUpiId(data.upiId);
        setMerchantName(data.merchantName);
        setQrImageData(data.qrImageData);
        setInstructions(data.instructions);
        setPaymentsEnabled(data.paymentsEnabled);
      }
    });
    const unsubPlans = subscribePremiumPlans(true, setPlans);
    const unsubReqs = subscribeAllPaymentRequests(setRequests);
    const unsubHist = subscribePaymentHistory(null, setHistory);
    const unsubLogs = subscribeAdminLogs(setLogs);

    return () => {
      unsubSettings();
      unsubPlans();
      unsubReqs();
      unsubHist();
      unsubLogs();
    };
  }, [authorized]);

  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === 'PENDING').length,
    [requests]
  );

  const filteredRequests = useMemo(() => {
    if (queueFilter === 'ALL') return requests;
    return requests.filter((r) => r.status === queueFilter);
  }, [requests, queueFilter]);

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
    setSettingsFeedback(null);
    try {
      const dataUrl = await compressImageToDataUrl(file, 720, 420_000);
      setQrImageData(dataUrl);
    } catch (err) {
      setSettingsFeedback({
        type: 'err',
        msg: err instanceof Error ? err.message : 'Failed to process QR code image.',
      });
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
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
      setSettingsFeedback({ type: 'ok', msg: 'Payment settings saved and published live.' });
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

  const handleApprove = async (reqItem: PaymentRequest) => {
    setProcessingId(reqItem.id);
    setQueueError(null);
    try {
      await approvePaymentRequestAtomic(adminEmail, reqItem);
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
    } catch (err) {
      setQueueError(err instanceof Error ? err.message : 'Rejection failed.');
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <div className="max-w-[1140px] mx-auto px-4 sm:px-6 lg:px-8 py-6 sm:py-10 space-y-7">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-[12px] font-medium text-[#60A5FA] uppercase tracking-wider mb-1">
            Admin Control Center
          </p>
          <h1 className="text-[26px] sm:text-[30px] font-medium tracking-tight text-white">
            UPI Payments &amp; Subscription Admin
          </h1>
          <p className="text-[13px] text-[#9CA3AF] mt-1">
            Verify manual UPI transactions, configure QR &amp; UPI ID, and manage time-based plans.
          </p>
        </div>

        <div className="flex items-center gap-2 text-[12px]">
          <span className="px-3 py-1.5 rounded-full bg-[#151515] border border-white/10 text-[#D1D5DB]">
            Pending: <strong className="text-amber-300">{pendingCount}</strong>
          </span>
          <span className="px-3 py-1.5 rounded-full bg-[#151515] border border-white/10 text-[#D1D5DB]">
            Checkout:{' '}
            <strong className={settings?.paymentsEnabled ? 'text-emerald-400' : 'text-red-400'}>
              {settings?.paymentsEnabled ? 'Enabled' : 'Disabled'}
            </strong>
          </span>
        </div>
      </div>

      {/* Admin Sub-Navigation */}
      <div className="flex items-center gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: 'queue', label: `Verification Queue (${pendingCount})`, icon: Clock },
            { id: 'settings', label: 'Payment Settings & QR', icon: QrCode },
            { id: 'plans', label: `Plans (${plans.length})`, icon: CreditCard },
            { id: 'logs', label: 'History & Audit Logs', icon: ClipboardList },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = sectionTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSectionTab(tab.id)}
              className={`h-10 px-4 rounded-full text-[13px] font-medium inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                active
                  ? 'bg-[#1989CE] text-white'
                  : 'bg-[#0A0A0B] border border-white/[0.08] text-[#9CA3AF] hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* SECTION 1: PAYMENT VERIFICATION QUEUE */}
      {sectionTab === 'queue' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-1.5 p-1 rounded-full bg-[#0A0A0B] border border-white/[0.08]">
              {(['PENDING', 'APPROVED', 'REJECTED', 'ALL'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setQueueFilter(st)}
                  className={`h-8 px-3.5 rounded-full text-[12px] font-medium cursor-pointer transition-colors ${
                    queueFilter === st
                      ? 'bg-[#151515] text-white'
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
            <div className="rounded-[24px] bg-[#0A0A0B] border border-white/[0.08] p-10 text-center space-y-2">
              <CheckCircle2 className="w-8 h-8 text-[#60A5FA] mx-auto" />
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
                const badgeCls =
                  item.status === 'APPROVED'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : item.status === 'REJECTED'
                      ? 'bg-red-500/15 text-red-300 border-red-500/30'
                      : 'bg-amber-500/15 text-amber-300 border-amber-500/30';

                return (
                  <div
                    key={item.id}
                    className="rounded-[22px] bg-[#0A0A0B] border border-white/[0.08] p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4"
                  >
                    <div className="space-y-2 min-w-0 flex-1">
                      <div className="flex items-center gap-2.5 flex-wrap">
                        <span className="text-[16px] font-semibold text-white">
                          ₹{item.amount}
                        </span>
                        <span className="text-[14px] text-[#60A5FA] font-medium">
                          {item.planName} ({formatDurationLabel(item.durationMinutes)})
                        </span>
                        <span
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${badgeCls}`}
                        >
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
                          className="h-9 px-3.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[#E6E6E6] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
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
                            className="h-9 px-4 rounded-full bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-black text-[12px] font-semibold inline-flex items-center gap-1.5 cursor-pointer"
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
                            className="h-9 px-4 rounded-full bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-200 text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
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

      {/* SECTION 2: PAYMENT SETTINGS & QR CODE */}
      {sectionTab === 'settings' && (
        <form
          onSubmit={(e) => void handleSaveSettings(e)}
          className="rounded-[24px] bg-[#0A0A0B] border border-white/[0.08] p-5 sm:p-6 space-y-6"
        >
          <div className="flex items-center justify-between gap-4 flex-wrap border-b border-white/[0.06] pb-4">
            <div>
              <h2 className="text-[18px] font-medium text-white">Manual UPI Payment Settings</h2>
              <p className="text-[12px] text-[#9CA3AF] mt-0.5">
                Your QR code and UPI ID appear automatically on the user Premium Purchase page.
              </p>
            </div>

            <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={paymentsEnabled}
                onChange={(e) => setPaymentsEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#1989CE]"
              />
              <span className="text-[13px] font-medium text-white">
                Enable Manual UPI Payments
              </span>
            </label>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* QR Upload & Preview */}
            <div className="lg:col-span-5 space-y-3">
              <label className="block text-[13px] font-medium text-[#E6E6E6]">
                Personal UPI QR Code
              </label>
              <input
                ref={qrInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                onChange={(e) => void handleQrUpload(e)}
                className="hidden"
              />

              <div className="rounded-2xl bg-[#151515] border border-white/[0.08] p-4 flex flex-col items-center justify-center gap-4 min-h-[260px]">
                {qrImageData ? (
                  <>
                    <div className="rounded-xl bg-white p-2.5 max-w-[210px]">
                      <img
                        src={qrImageData}
                        alt="Uploaded UPI QR preview"
                        className="w-full h-auto rounded object-contain"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => qrInputRef.current?.click()}
                        className="h-9 px-4 rounded-full bg-white/[0.08] hover:bg-white/[0.15] text-white text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" />
                        <span>Replace QR</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setQrImageData('')}
                        className="h-9 px-3 rounded-full bg-red-500/15 hover:bg-red-500/25 text-red-300 text-[12px] cursor-pointer"
                      >
                        Remove
                      </button>
                    </div>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => qrInputRef.current?.click()}
                    className="flex flex-col items-center gap-2 text-[#9CA3AF] hover:text-white cursor-pointer"
                  >
                    <QrCode className="w-10 h-10 text-[#60A5FA]" />
                    <span className="text-[13px] font-medium">Upload UPI QR Code Image</span>
                    <span className="text-[11px]">PNG, JPG, or WebP</span>
                  </button>
                )}
              </div>
            </div>

            {/* UPI ID & Instructions */}
            <div className="lg:col-span-7 space-y-4">
              <div className="space-y-1.5">
                <label className="block text-[13px] font-medium text-[#E6E6E6]">UPI ID</label>
                <input
                  type="text"
                  value={upiId}
                  onChange={(e) => setUpiId(e.target.value)}
                  placeholder="yourname@okaxis / yournumber@paytm"
                  maxLength={120}
                  className="w-full h-11 px-4 rounded-2xl bg-[#151515] border border-white/[0.1] text-[14px] font-mono text-white outline-none focus:border-[#1989CE]"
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
                  className="w-full h-11 px-4 rounded-2xl bg-[#151515] border border-white/[0.1] text-[14px] text-white outline-none focus:border-[#1989CE]"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-[13px] font-medium text-[#E6E6E6]">
                  Payment Instructions
                </label>
                <textarea
                  rows={4}
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="1. Scan QR or copy UPI ID and pay the exact plan amount.&#10;2. Enter your 12-digit UTR number after payment.&#10;3. Wait for manual verification (usually 1-5 mins)."
                  maxLength={2000}
                  className="w-full p-4 rounded-2xl bg-[#151515] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[#1989CE] resize-y"
                />
              </div>
            </div>
          </div>

          {settingsFeedback && (
            <div
              className={`rounded-2xl px-4 py-3 text-[13px] border ${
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
              className="h-11 px-6 rounded-full bg-[#1989CE] hover:bg-[#1DA1F2] disabled:opacity-50 text-white text-[14px] font-medium inline-flex items-center gap-2 cursor-pointer"
            >
              {savingSettings ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Save className="w-4 h-4" />
              )}
              <span>Save Payment Settings</span>
            </button>
          </div>
        </form>
      )}

      {/* SECTION 3: MANAGE PREMIUM PLANS */}
      {sectionTab === 'plans' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          {/* Plan Editor Form */}
          <form
            onSubmit={(e) => void handleSavePlan(e)}
            className="lg:col-span-5 rounded-[24px] bg-[#0A0A0B] border border-white/[0.08] p-5 sm:p-6 space-y-4"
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
                className="w-full h-10 px-3.5 rounded-xl bg-[#151515] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[#1989CE]"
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
                  className="w-full h-10 px-3.5 rounded-xl bg-[#151515] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[#1989CE]"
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
                  className="w-full h-10 px-3.5 rounded-xl bg-[#151515] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[#1989CE]"
                />
              </div>
            </div>

            <p className="text-[11px] text-[#60A5FA]">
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
                className="w-full h-10 px-3.5 rounded-xl bg-[#151515] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[#1989CE]"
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
                  className="w-full h-9 px-3 rounded-xl bg-[#151515] border border-white/[0.1] text-[13px] text-white outline-none focus:border-[#1989CE]"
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

            <div className="flex items-center gap-2 pt-1 flex-wrap">
              <button
                type="submit"
                disabled={savingPlan}
                className="h-10 px-5 rounded-full bg-[#1989CE] hover:bg-[#1DA1F2] disabled:opacity-50 text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>{editingPlanId ? 'Update Plan' : 'Add Plan'}</span>
              </button>

              <button
                type="button"
                disabled={savingPlan}
                onClick={() => void handleSeedDefaults()}
                className="h-10 px-4 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[#E6E6E6] text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5 text-[#60A5FA]" />
                <span>Load Default 5 Plans</span>
              </button>
            </div>
          </form>

          {/* Existing Plans List */}
          <div className="lg:col-span-7 rounded-[24px] bg-[#0A0A0B] border border-white/[0.08] p-5 sm:p-6 space-y-3">
            <h2 className="text-[17px] font-medium text-white">Configured Plans</h2>
            {plans.length === 0 ? (
              <div className="rounded-2xl bg-[#151515] border border-white/[0.06] p-6 text-center space-y-2">
                <AlertTriangle className="w-6 h-6 text-amber-400 mx-auto" />
                <p className="text-[14px] text-white">No plans stored in database yet</p>
                <p className="text-[12px] text-[#9CA3AF]">
                  Click &ldquo;Load Default 5 Plans&rdquo; to publish Mini, Basic, Standard, Pro,
                  and Weekly immediately.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {plans.map((p) => (
                  <div
                    key={p.id}
                    className="rounded-2xl bg-[#151515] border border-white/[0.06] p-4 flex items-center justify-between gap-3 flex-wrap"
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="text-[15px] font-semibold text-white">{p.name}</span>
                        <span className="text-[14px] font-semibold text-[#60A5FA]">₹{p.priceInr}</span>
                        <span className="text-[12px] text-[#9CA3AF]">
                          · {formatDurationLabel(p.durationMinutes)}
                        </span>
                        {!p.active && (
                          <span className="px-2 py-0.5 rounded-full text-[10px] bg-white/10 text-[#9CA3AF]">
                            Hidden
                          </span>
                        )}
                      </div>
                      <p className="text-[12px] text-[#9CA3AF] mt-0.5">{p.description}</p>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => startEditPlan(p)}
                        className="h-8 px-3 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-white text-[12px] cursor-pointer"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void deletePremiumPlan(adminEmail, p.id, p.name)}
                        className="w-8 h-8 rounded-full bg-red-500/10 hover:bg-red-500/20 text-red-300 inline-flex items-center justify-center cursor-pointer"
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

      {/* SECTION 4: PAYMENT HISTORY & ADMIN AUDIT LOGS */}
      {sectionTab === 'logs' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-[24px] bg-[#0A0A0B] border border-white/[0.08] p-5 sm:p-6 space-y-3">
            <h2 className="text-[17px] font-medium text-white">Verified Payment Ledger</h2>
            {history.length === 0 ? (
              <p className="text-[13px] text-[#9CA3AF]">No finalized payment records yet.</p>
            ) : (
              <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
                {history.map((h) => (
                  <div
                    key={h.id}
                    className="rounded-2xl bg-[#151515] border border-white/[0.06] p-3.5 text-[12px] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-white">
                        {h.planName} · ₹{h.amount}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                          h.status === 'APPROVED'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-red-500/15 text-red-300'
                        }`}
                      >
                        {h.status}
                      </span>
                    </div>
                    <p className="text-[#9CA3AF]">
                      {h.userEmail} · UTR <span className="font-mono text-[#D1D5DB]">{h.utr}</span>
                    </p>
                    <p className="text-[#9CA3AF]">
                      By {h.reviewedBy} · {new Date(h.createdAtMs).toLocaleString()}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="rounded-[24px] bg-[#0A0A0B] border border-white/[0.08] p-5 sm:p-6 space-y-3">
            <h2 className="text-[17px] font-medium text-white">Admin Audit Logs</h2>
            {logs.length === 0 ? (
              <p className="text-[13px] text-[#9CA3AF]">No admin audit entries recorded yet.</p>
            ) : (
              <div className="space-y-2.5 max-h-[520px] overflow-y-auto pr-1">
                {logs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-2xl bg-[#151515] border border-white/[0.06] p-3.5 text-[12px] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[#60A5FA] font-medium">{log.action}</span>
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
        </div>
      )}

      {/* Reject Remarks Modal */}
      {rejectModalReq && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={(e) => void handleConfirmReject(e)}
            className="w-full max-w-md rounded-[24px] bg-[#0A0A0B] border border-white/15 p-6 space-y-4"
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
                className="w-full p-3 rounded-xl bg-[#151515] border border-white/10 text-[13px] text-white outline-none focus:border-red-400"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRejectModalReq(null)}
                className="h-9 px-4 rounded-full bg-white/[0.06] text-[13px] text-white cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={processingId === rejectModalReq.id}
                className="h-9 px-4 rounded-full bg-red-500 hover:bg-red-400 text-white text-[13px] font-medium cursor-pointer"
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
