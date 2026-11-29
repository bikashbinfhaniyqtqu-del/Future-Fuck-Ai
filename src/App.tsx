import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, signInWithPopup, signOut, User } from 'firebase/auth';
import { MotionConfig, motion, AnimatePresence } from 'motion/react';
import { Download, Share2 } from 'lucide-react';
import { auth, googleProvider } from './firebase';
import { apiFetch, setSubscriptionEntitlementToken } from './lib/api';
import {
  fetchAutoIpPaymentStatus,
  fetchTrustedServerNowMs,
  isAdminEmail,
} from './services/paymentService';
import {
  appendMessageAndTouchThread,
  createSharedThreadSnapshot,
  createThreadWithFirstMessage,
  deletePromptTemplate,
  deleteThreadAndMessages,
  getSharedThreadSnapshot,
  revokeSharedThreadSnapshot,
  savePromptTemplate,
  subscribeMessages,
  subscribePrompts,
  subscribeThreads,
  updatePreferredModel,
  updatePromptTemplate,
  updateThreadFields,
  upsertUserProfile,
} from './services/firestoreService';
import {
  AppTheme,
  AttachmentPreview,
  ChatMessage,
  ChatThread,
  createSafeId,
  ModelId,
  PromptTemplate,
  QuotaStatus,
  ResponseStyle,
  SharedThreadSnapshot,
  ThinkingMode,
  UserSubscription,
  WorkspaceTab,
} from './types/ai';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TopNav } from './components/TopNav';
import { Sidebar } from './components/Sidebar';
import { PromptComposer } from './components/PromptComposer';
import { MessageList } from './components/MessageList';
import { LibraryView, ModelsView, ReasoningLabView } from './components/WorkspaceViews';
import { PremiumView } from './components/PremiumView';
import { AdminDashboardView } from './components/AdminDashboardView';
import { ShareModal } from './components/ShareModal';
import { SharedThreadView } from './components/SharedThreadView';
import {
  PermanentBlockScreen,
  SAFETY_CONSENT_STORAGE_KEY,
  SafetyDisclaimerGate,
} from './components/SafetyDisclaimerGate';

const LOCAL_THREADS_KEY = 'ff_autoip_threads_v1';
const LOCAL_MESSAGES_KEY = 'ff_autoip_messages_v1';
const LOCAL_PROMPTS_KEY = 'ff_autoip_prompts_v1';
const THEME_STORAGE_KEY = 'ff_ui_theme_v1';

function readLocalJson<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function buildThreadTitle(prompt: string): string {
  const singleLine = prompt.replace(/\s+/g, ' ').trim();
  if (singleLine.length <= 56) return singleLine || 'New conversation';
  return `${singleLine.slice(0, 53)}...`;
}

function WorkspaceApp() {
  const [user, setUser] = useState<User | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [authError, setAuthError] = useState<string | null>(null);

  const [sidebarOpen, setSidebarOpen] = useState(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('chat');
  const [theme, setTheme] = useState<AppTheme>(() => {
    try {
      return window.localStorage.getItem(THEME_STORAGE_KEY) === 'midnight-indigo'
        ? 'midnight-indigo'
        : 'deep-dark';
    } catch {
      return 'deep-dark';
    }
  });

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Ignore storage quota warnings
    }
  }, [theme]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'deep-dark' ? 'midnight-indigo' : 'deep-dark'));
  }, []);

  // Firestore-backed state (when Admin signs in)
  const [cloudThreads, setCloudThreads] = useState<ChatThread[]>([]);
  const [cloudMessages, setCloudMessages] = useState<ChatMessage[]>([]);
  const [cloudPrompts, setCloudPrompts] = useState<PromptTemplate[]>([]);

  // Auto-IP localStorage-persisted state (for all regular zero-login visitors)
  const [guestThreads, setGuestThreads] = useState<ChatThread[]>(() =>
    typeof window !== 'undefined' ? readLocalJson<ChatThread[]>(LOCAL_THREADS_KEY, []) : []
  );
  const [guestMessagesMap, setGuestMessagesMap] = useState<Record<string, ChatMessage[]>>(() =>
    typeof window !== 'undefined'
      ? readLocalJson<Record<string, ChatMessage[]>>(LOCAL_MESSAGES_KEY, {})
      : {}
  );
  const [guestPrompts, setGuestPrompts] = useState<PromptTemplate[]>(() =>
    typeof window !== 'undefined' ? readLocalJson<PromptTemplate[]>(LOCAL_PROMPTS_KEY, []) : []
  );

  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_THREADS_KEY, JSON.stringify(guestThreads.slice(0, 80)));
    } catch {
      // Ignore storage quota warnings
    }
  }, [guestThreads]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_MESSAGES_KEY, JSON.stringify(guestMessagesMap));
    } catch {
      // Ignore storage quota warnings
    }
  }, [guestMessagesMap]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LOCAL_PROMPTS_KEY, JSON.stringify(guestPrompts));
    } catch {
      // Ignore storage quota warnings
    }
  }, [guestPrompts]);

  const [activeThreadId, setActiveThreadId] = useState<string | null>(null);
  const [input, setInput] = useState('');
  const [thinkingMode, setThinkingMode] = useState<ThinkingMode>('standard');
  const [responseStyle, setResponseStyle] = useState<ResponseStyle>('direct');
  const [preferredModel, setPreferredModel] = useState<string>('auto');
  const [systemPrompt, setSystemPrompt] = useState('');
  const [attachment, setAttachment] = useState<AttachmentPreview | null>(null);

  // Authoritative server quota state, premium subscription & Telegram-managed site notices
  const [quota, setQuota] = useState<QuotaStatus | null>(null);
  const [subscription, setSubscription] = useState<UserSubscription | null>(null);
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [liveNowMs, setLiveNowMs] = useState(() => Date.now());
  const [dismissedAnnouncement, setDismissedAnnouncement] = useState('');
  const [safetyAccepted, setSafetyAccepted] = useState<boolean>(() => {
    try {
      return window.localStorage.getItem(SAFETY_CONSENT_STORAGE_KEY) === 'accepted';
    } catch {
      return false;
    }
  });
  const [accessBlockedReason, setAccessBlockedReason] = useState<string | null>(null);

  // Streaming state
  const [isStreaming, setIsStreaming] = useState(false);
  const [streamingText, setStreamingText] = useState('');
  const [streamingThought, setStreamingThought] = useState('');
  const [streamError, setStreamError] = useState<{ message: string; status?: number } | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement>(null);

  // Public Shareable Thread View (?share=<shareId>)
  const [viewShareId, setViewShareId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    return new URLSearchParams(window.location.search).get('share');
  });
  const [sharedSnapshot, setSharedSnapshot] = useState<SharedThreadSnapshot | null>(null);
  const [sharedLoading, setSharedLoading] = useState(false);
  const [sharedViewError, setSharedViewError] = useState<string | null>(null);

  // Share Modal state
  const [shareModalOpen, setShareModalOpen] = useState(false);
  const [shareGenerating, setShareGenerating] = useState(false);
  const [activeShareId, setActiveShareId] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [shareCache, setShareCache] = useState<Record<string, string>>({});

  const threads = user ? cloudThreads : guestThreads;

  const activeThread = useMemo(
    () => threads.find((t) => t.id === activeThreadId) ?? null,
    [threads, activeThreadId]
  );

  const activeMessages = useMemo(() => {
    if (!activeThreadId) return [];
    if (user) return cloudMessages;
    return guestMessagesMap[activeThreadId] ?? [];
  }, [user, activeThreadId, cloudMessages, guestMessagesMap]);

  const refreshQuota = useCallback(async () => {
    try {
      const res = await apiFetch('/api/quota');
      if (res.ok) {
        const data = (await res.json()) as QuotaStatus;
        setQuota(data);
        if (data.banned) {
          setAccessBlockedReason(
            data.banReason || 'Access permanently blocked under zero-tolerance safety policy.'
          );
        }
      }
    } catch {
      // Non-fatal; backend enforces quota authoritatively on submit
    }
  }, []);

  // Sync browser back/forward navigation with ?share= query param
  useEffect(() => {
    const onPopState = () => {
      setViewShareId(new URLSearchParams(window.location.search).get('share'));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Load public shared thread snapshot when viewing ?share=<shareId>
  useEffect(() => {
    if (!viewShareId) {
      setSharedSnapshot(null);
      setSharedViewError(null);
      return;
    }
    let cancelled = false;
    setSharedLoading(true);
    setSharedViewError(null);
    getSharedThreadSnapshot(viewShareId)
      .then((snap) => {
        if (cancelled) return;
        setSharedSnapshot(snap);
        if (!snap) {
          setSharedViewError('This shared conversation does not exist or has been revoked.');
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSharedViewError('Unable to load shared conversation right now.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setSharedLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [viewShareId]);

  // Auth listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      setAuthLoading(false);
      if (nextUser) {
        setAuthError(null);
        try {
          await upsertUserProfile(nextUser);
        } catch (err) {
          console.error('Failed to sync profile:', err);
        }
      } else {
        setCloudThreads([]);
        setCloudMessages([]);
        setCloudPrompts([]);
      }
      void refreshQuota();
    });
    return () => unsubscribe();
  }, [refreshQuota]);

  // Firestore threads & prompts listeners
  useEffect(() => {
    if (!user) return;
    const unsubThreads = subscribeThreads(
      user.uid,
      (items) => setCloudThreads(items),
      (err) => setStreamError({ message: err.message })
    );
    const unsubPrompts = subscribePrompts(
      user.uid,
      (items) => setCloudPrompts(items),
      (err) => setStreamError({ message: err.message })
    );
    return () => {
      unsubThreads();
      unsubPrompts();
    };
  }, [user]);

  // Trusted server clock sync
  useEffect(() => {
    let active = true;
    const sync = async () => {
      const t0 = Date.now();
      const sNow = await fetchTrustedServerNowMs();
      if (active) {
        setServerOffsetMs(sNow + Math.round((Date.now() - t0) / 2) - Date.now());
      }
    };
    void sync();
    const timer = setInterval(() => void sync(), 60_000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);

  // 5-second expiration watcher synced to server clock
  useEffect(() => {
    setLiveNowMs(Date.now() + serverOffsetMs);
    const ticker = setInterval(() => setLiveNowMs(Date.now() + serverOffsetMs), 5_000);
    return () => clearInterval(ticker);
  }, [serverOffsetMs]);

  // Auto-IP subscription & quota sync (works for all visitors with zero login)
  const syncAutoIpSubscription = useCallback(async () => {
    try {
      const snap = await fetchAutoIpPaymentStatus();
      if (snap.subscription.status !== 'NONE') {
        setSubscription({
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
        });
        setSubscriptionEntitlementToken(
          snap.subscription.active && snap.subscription.entitlementToken
            ? snap.subscription.entitlementToken
            : null
        );
      } else {
        setSubscription(null);
        setSubscriptionEntitlementToken(null);
      }
      void refreshQuota();
    } catch {
      // Non-fatal
    }
  }, [refreshQuota]);

  useEffect(() => {
    void syncAutoIpSubscription();
    const poll = setInterval(() => void syncAutoIpSubscription(), 15_000);
    return () => clearInterval(poll);
  }, [syncAutoIpSubscription]);

  const isAdminUser = isAdminEmail(user?.email);
  const isPremiumActive = Boolean(
    (subscription &&
      subscription.status === 'ACTIVE' &&
      subscription.expiresAtMs > liveNowMs) ||
      quota?.premium?.active
  );

  // Automatically clear expired entitlement token using trusted server time
  useEffect(() => {
    if (
      subscription &&
      subscription.status === 'ACTIVE' &&
      subscription.expiresAtMs <= liveNowMs
    ) {
      setSubscriptionEntitlementToken(null);
      void syncAutoIpSubscription();
    }
  }, [subscription, liveNowMs, syncAutoIpSubscription]);

  // Firestore messages listener for selected thread
  useEffect(() => {
    if (!user || !activeThreadId) {
      setCloudMessages([]);
      return;
    }
    const unsubMessages = subscribeMessages(
      user.uid,
      activeThreadId,
      (items) => setCloudMessages(items),
      (err) => setStreamError({ message: err.message })
    );
    return () => unsubMessages();
  }, [user, activeThreadId]);

  // Sync composer mode & system prompt when switching threads
  useEffect(() => {
    if (activeThread) {
      setThinkingMode(activeThread.thinkingMode);
      setSystemPrompt(activeThread.systemPrompt);
    }
  }, [activeThread?.id]);

  // Auto-scroll chat viewport on new messages or chunks
  useEffect(() => {
    if (activeTab === 'chat' && (activeMessages.length > 0 || isStreaming)) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeMessages.length, streamingText, streamingThought, isStreaming, activeTab]);

  const handleOpenOwnerAdmin = async () => {
    if (isAdminUser) {
      setActiveTab('admin');
      return;
    }
    setAuthError(null);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      if (isAdminEmail(cred.user?.email)) {
        setActiveTab('admin');
      } else {
        await signOut(auth);
        setAuthError('Owner Admin access is restricted to the site administrator.');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Admin authentication could not be completed.';
      if (!msg.includes('popup-closed-by-user')) {
        setAuthError(msg);
      }
    }
  };

  // Support ?admin=1 direct owner shortcut
  useEffect(() => {
    if (typeof window === 'undefined' || authLoading) return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('admin') === '1' && isAdminUser) {
      setActiveTab('admin');
    }
  }, [authLoading, isAdminUser]);

  const handleSignOut = async () => {
    try {
      await signOut(auth);
      setActiveThreadId(null);
      setStreamError(null);
      if (activeTab === 'admin') {
        setActiveTab('chat');
      }
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-out failed.');
    }
  };

  const handleNewChat = () => {
    if (isStreaming) {
      abortRef.current?.abort();
    }
    setActiveThreadId(null);
    setStreamError(null);
    setStreamingText('');
    setStreamingThought('');
    setAttachment(null);
    setActiveTab('chat');
  };

  const handleSelectThread = (threadId: string) => {
    if (isStreaming) {
      abortRef.current?.abort();
    }
    setActiveThreadId(threadId);
    setStreamError(null);
    setActiveTab('chat');
  };

  const handleThinkingModeChange = async (nextMode: ThinkingMode) => {
    setThinkingMode(nextMode);
    const model: ModelId = nextMode === 'high' ? 'Future Fuck Deep' : 'Future Fuck Auto';
    if (user) {
      void updatePreferredModel(user.uid, model).catch(() => {});
      if (activeThreadId) {
        void updateThreadFields(user.uid, activeThreadId, {
          model,
          thinkingMode: nextMode,
        }).catch(() => {});
      }
    } else if (activeThreadId) {
      setGuestThreads((prev) =>
        prev.map((t) =>
          t.id === activeThreadId
            ? { ...t, model, thinkingMode: nextMode, updatedAtMs: Date.now() }
            : t
        )
      );
    }
  };

  const handleSystemPromptChange = (nextPrompt: string) => {
    setSystemPrompt(nextPrompt);
    if (activeThreadId) {
      if (user) {
        void updateThreadFields(user.uid, activeThreadId, { systemPrompt: nextPrompt }).catch(
          () => {}
        );
      } else {
        setGuestThreads((prev) =>
          prev.map((t) =>
            t.id === activeThreadId ? { ...t, systemPrompt: nextPrompt } : t
          )
        );
      }
    }
  };

  const handleRenameThread = async (threadId: string, newTitle: string) => {
    if (user) {
      await updateThreadFields(user.uid, threadId, { title: newTitle });
    } else {
      setGuestThreads((prev) =>
        prev.map((t) => (t.id === threadId ? { ...t, title: newTitle } : t))
      );
    }
  };

  const handleTogglePinThread = async (threadId: string, nextPinned: boolean) => {
    if (user) {
      await updateThreadFields(user.uid, threadId, { isPinned: nextPinned });
    } else {
      setGuestThreads((prev) =>
        prev.map((t) => (t.id === threadId ? { ...t, isPinned: nextPinned } : t))
      );
    }
  };

  const handleDeleteThread = async (threadId: string) => {
    if (activeThreadId === threadId) {
      setActiveThreadId(null);
    }
    if (user) {
      await deleteThreadAndMessages(user.uid, threadId);
    } else {
      setGuestThreads((prev) => prev.filter((t) => t.id !== threadId));
      setGuestMessagesMap((prev) => {
        const copy = { ...prev };
        delete copy[threadId];
        return copy;
      });
    }
  };

  const executeGeneration = async (
    promptContent: string,
    modeOverride?: ThinkingMode,
    systemOverride?: string,
    skipAddingUserMessage = false
  ) => {
    const cleanPrompt = promptContent.trim();
    if (!cleanPrompt || isStreaming) return;
    if (quota?.maintenance) {
      setStreamError({
        status: 503,
        message: quota.maintenanceMessage || 'Maintenance mode is active. Please check back shortly.',
      });
      return;
    }
    if (!isPremiumActive && !quota?.premium?.active && quota && quota.remaining <= 0) {
      setStreamError({
        status: 429,
        message: `Daily limit of ${quota.limit} Q&A reached. Upgrade to Premium or wait until 00:00 UTC.`,
      });
      return;
    }

    const effectiveMode = modeOverride ?? thinkingMode;
    const defaultRouteLabel: ModelId =
      effectiveMode === 'high' ? 'Future Fuck Deep' : 'Future Fuck Auto';
    const effectiveSystem = systemOverride ?? systemPrompt;
    const currentAttachment = attachment;

    setStreamError(null);
    setStreamingText('');
    setStreamingThought('');
    setIsStreaming(true);

    let targetThreadId = activeThreadId;
    let currentHistory = activeMessages;
    let nextCount = currentHistory.length;

    const userMsgId = createSafeId('msg');
    const nowMs = Date.now();
    const userMessage: ChatMessage = {
      id: userMsgId,
      ownerId: user?.uid ?? 'guest',
      threadId: targetThreadId || '',
      role: 'user',
      content: cleanPrompt,
      thinkingContent: '',
      model: defaultRouteLabel,
      thinkingLevel: effectiveMode === 'high' ? 'HIGH' : 'DEFAULT',
      hasAttachment: Boolean(currentAttachment),
      createdAtMs: nowMs,
    };

    try {
      if (!skipAddingUserMessage) {
        if (!targetThreadId) {
          targetThreadId = createSafeId('thr');
          userMessage.threadId = targetThreadId;
          const newThread: ChatThread = {
            id: targetThreadId,
            ownerId: user?.uid ?? 'guest',
            title: buildThreadTitle(cleanPrompt),
            model: defaultRouteLabel,
            thinkingMode: effectiveMode,
            systemPrompt: effectiveSystem,
            messageCount: 1,
            isPinned: false,
            createdAtMs: nowMs,
            updatedAtMs: nowMs,
          };

          setActiveThreadId(targetThreadId);
          currentHistory = [userMessage];
          nextCount = 1;

          if (user) {
            await createThreadWithFirstMessage(user.uid, newThread, userMessage);
          } else {
            setGuestThreads((prev) => [newThread, ...prev]);
            setGuestMessagesMap((prev) => ({
              ...prev,
              [targetThreadId!]: [userMessage],
            }));
          }
        } else {
          userMessage.threadId = targetThreadId;
          nextCount = currentHistory.length + 1;
          currentHistory = [...currentHistory, userMessage];

          if (user) {
            await appendMessageAndTouchThread(user.uid, targetThreadId, userMessage, nextCount, {
              model: defaultRouteLabel,
              thinkingMode: effectiveMode,
            });
          } else {
            setGuestMessagesMap((prev) => ({
              ...prev,
              [targetThreadId!]: [...(prev[targetThreadId!] ?? []), userMessage],
            }));
            setGuestThreads((prev) =>
              prev.map((t) =>
                t.id === targetThreadId
                  ? {
                      ...t,
                      messageCount: nextCount,
                      model: defaultRouteLabel,
                      thinkingMode: effectiveMode,
                      updatedAtMs: Date.now(),
                    }
                  : t
              )
            );
          }
        }
        setInput('');
        setAttachment(null);
      }

      const controller = new AbortController();
      abortRef.current = controller;

      const response = await apiFetch('/api/chat/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          thinkingMode: effectiveMode,
          preferredModel,
          responseStyle,
          systemPrompt: effectiveSystem,
          attachment: currentAttachment
            ? {
                mimeType: currentAttachment.mimeType,
                data: currentAttachment.base64Data,
              }
            : null,
          messages: currentHistory.map((m) => ({
            role: m.role,
            content: m.content,
          })),
        }),
      });

      if (!response.ok || !response.body) {
        let errorMessage = `Server returned ${response.status}`;
        let errorCode = '';
        try {
          const jsonErr = (await response.json()) as { error?: string; code?: string };
          if (jsonErr?.error) errorMessage = jsonErr.error;
          if (jsonErr?.code) errorCode = jsonErr.code;
        } catch {
          const errText = await response.text().catch(() => '');
          if (errText) errorMessage = errText;
        }
        if (
          response.status === 403 &&
          (errorCode === 'CSAM_ZERO_TOLERANCE_BAN' || errorCode === 'ACCESS_SUSPENDED')
        ) {
          setAccessBlockedReason(errorMessage);
          setIsStreaming(false);
          return;
        }
        setStreamError({ status: response.status, message: errorMessage });
        void refreshQuota();
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accText = '';
      let accThought = '';
      let routedModel = defaultRouteLabel;
      let streamFailure: { message: string; status?: number } | null = null;

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n\n');
        buffer = lines.pop() ?? '';

        for (const chunk of lines) {
          const dataLine = chunk
            .split('\n')
            .find((l) => l.startsWith('data: '));
          if (!dataLine) continue;
          const jsonStr = dataLine.slice(6).trim();
          if (!jsonStr) continue;

          try {
            const evt = JSON.parse(jsonStr) as {
              type: string;
              text?: string;
              model?: string;
              remainingQuota?: number;
              message?: string;
              status?: number;
            };
            if (evt.type === 'meta') {
              if (evt.model) {
                routedModel = evt.model;
              }
              if (typeof evt.remainingQuota === 'number') {
                setQuota((prev) =>
                  prev
                    ? {
                        ...prev,
                        remaining: evt.remainingQuota!,
                        used: prev.limit - evt.remainingQuota!,
                      }
                    : prev
                );
              }
            } else if (evt.type === 'thought' && evt.text) {
              accThought += evt.text;
              setStreamingThought(accThought);
            } else if (evt.type === 'text' && evt.text) {
              accText += evt.text;
              setStreamingText(accText);
            } else if (evt.type === 'done') {
              if (evt.model) routedModel = evt.model;
            } else if (evt.type === 'error') {
              streamFailure = {
                message: evt.message || 'Model error occurred.',
                status: evt.status,
              };
            }
          } catch {
            // Ignore malformed partial JSON frame
          }
        }
      }

      if (streamFailure) {
        setStreamError(streamFailure);
      }

      if (accText.trim().length > 0 && targetThreadId) {
        const assistantMsg: ChatMessage = {
          id: createSafeId('msg'),
          ownerId: user?.uid ?? 'guest',
          threadId: targetThreadId,
          role: 'assistant',
          content: accText,
          thinkingContent: accThought,
          model: routedModel,
          thinkingLevel: effectiveMode === 'high' ? 'HIGH' : 'DEFAULT',
          hasAttachment: false,
          createdAtMs: Date.now(),
        };

        const finalCount = nextCount + 1;
        if (user) {
          await appendMessageAndTouchThread(
            user.uid,
            targetThreadId,
            assistantMsg,
            finalCount
          );
        } else {
          setGuestMessagesMap((prev) => ({
            ...prev,
            [targetThreadId!]: [...(prev[targetThreadId!] ?? []), assistantMsg],
          }));
          setGuestThreads((prev) =>
            prev.map((t) =>
              t.id === targetThreadId
                ? { ...t, messageCount: finalCount, updatedAtMs: Date.now() }
                : t
            )
          );
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        // User stopped generation intentionally
      } else {
        setStreamError({
          message: err instanceof Error ? err.message : 'Unable to reach AI service.',
        });
      }
    } finally {
      abortRef.current = null;
      setIsStreaming(false);
      setStreamingText('');
      setStreamingThought('');
      void refreshQuota();
    }
  };

  const handleStopStreaming = () => {
    abortRef.current?.abort();
  };

  const handleRetryInStandard = () => {
    const lastUserMessage = [...activeMessages].reverse().find((m) => m.role === 'user');
    if (!lastUserMessage) return;
    setThinkingMode('standard');
    void executeGeneration(lastUserMessage.content, 'standard', systemPrompt, true);
  };

  const handleLaunchFromView = (payload: {
    promptText: string;
    thinkingMode: ThinkingMode;
    systemPrompt?: string;
  }) => {
    setActiveThreadId(null);
    setStreamError(null);
    setThinkingMode(payload.thinkingMode);
    if (typeof payload.systemPrompt === 'string') {
      setSystemPrompt(payload.systemPrompt);
    }
    setInput(payload.promptText);
    setActiveTab('chat');
  };

  const handleExportMarkdown = () => {
    if (!activeThread || activeMessages.length === 0) return;
    const lines: string[] = [`# ${activeThread.title}`, ''];
    for (const m of activeMessages) {
      lines.push(
        `## ${m.role === 'user' ? 'User' : `Assistant (${m.model})`}`
      );
      if (m.thinkingContent) {
        lines.push('<details><summary>Reasoning trace</summary>\n');
        lines.push(m.thinkingContent);
        lines.push('\n</details>\n');
      }
      lines.push(m.content, '');
    }
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${activeThread.title.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 48)}.md`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleOpenShare = async () => {
    if (!activeThread || activeMessages.length === 0) return;
    setShareModalOpen(true);
    setShareError(null);

    if (!user) {
      setActiveShareId(null);
      return;
    }

    const cacheKey = `${activeThread.id}:${activeMessages.length}`;
    const existingShareId = shareCache[cacheKey];
    if (existingShareId) {
      setActiveShareId(existingShareId);
      return;
    }

    setShareGenerating(true);
    try {
      const newShareId = await createSharedThreadSnapshot(user.uid, activeThread, activeMessages);
      setActiveShareId(newShareId);
      setShareCache((prev) => ({ ...prev, [cacheKey]: newShareId }));
    } catch (err) {
      setShareError(
        err instanceof Error ? err.message : 'Could not publish shareable link. Please retry.'
      );
    } finally {
      setShareGenerating(false);
    }
  };

  const handleRevokeShare = async () => {
    if (!user || !activeShareId || !activeThread) return;
    try {
      await revokeSharedThreadSnapshot(user.uid, activeShareId);
      const cacheKey = `${activeThread.id}:${activeMessages.length}`;
      setShareCache((prev) => {
        const next = { ...prev };
        delete next[cacheKey];
        return next;
      });
      setActiveShareId(null);
      setShareModalOpen(false);
    } catch (err) {
      setShareError(
        err instanceof Error ? err.message : 'Failed to revoke shared link.'
      );
    }
  };

  const handlePreviewShare = () => {
    if (!activeShareId) return;
    setShareModalOpen(false);
    const url = new URL(window.location.href);
    url.searchParams.set('share', activeShareId);
    window.history.pushState({}, '', url.toString());
    setViewShareId(activeShareId);
  };

  const handleExitShareView = () => {
    const url = new URL(window.location.href);
    url.searchParams.delete('share');
    window.history.pushState({}, '', url.toString());
    setViewShareId(null);
  };

  const shareUrl =
    activeShareId && typeof window !== 'undefined'
      ? `${window.location.origin}/?share=${encodeURIComponent(activeShareId)}`
      : '';

  const showHeroEmptyState = activeTab === 'chat' && activeMessages.length === 0 && !isStreaming;

  if (accessBlockedReason) {
    return <PermanentBlockScreen reason={accessBlockedReason} />;
  }

  if (viewShareId) {
    return (
      <SharedThreadView
        shareId={viewShareId}
        snapshot={sharedSnapshot}
        loading={sharedLoading}
        error={sharedViewError}
        onExitShare={handleExitShareView}
      />
    );
  }

  const handleAcceptSafetyPolicy = () => {
    try {
      window.localStorage.setItem(SAFETY_CONSENT_STORAGE_KEY, 'accepted');
    } catch {
      // Non-fatal in private mode
    }
    setSafetyAccepted(true);
  };

  return (
    <div className="h-dvh w-full bg-[var(--bg-canvas)] text-white flex flex-col overflow-hidden transition-colors duration-200">
      {!safetyAccepted && <SafetyDisclaimerGate onAccept={handleAcceptSafetyPolicy} />}
      <TopNav
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onToggleSidebar={() => setSidebarOpen((prev) => !prev)}
        user={user}
        authLoading={authLoading}
        onSignOut={handleSignOut}
        isAdmin={isAdminUser}
        isPremiumActive={isPremiumActive}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />

      <AnimatePresence>
        {authError && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.16 }}
            className="px-6 py-2.5 bg-red-950/50 border-b border-red-500/30 flex items-center justify-between text-[13px] text-red-200"
          >
            <span>{authError}</span>
            <button
              type="button"
              onClick={() => setAuthError(null)}
              className="underline hover:text-white cursor-pointer"
            >
              Dismiss
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {quota?.maintenance && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.16 }}
            className="px-6 py-2.5 bg-amber-950/40 border-b border-amber-500/30 text-center text-[13px] text-amber-200"
          >
            {quota.maintenanceMessage || 'Scheduled maintenance in progress.'}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {!quota?.maintenance &&
          quota?.announcement &&
          quota.announcement !== dismissedAnnouncement && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              className="px-6 py-2 bg-[var(--accent-soft)] border-b border-[var(--accent-border)] flex items-center justify-between gap-4 text-[13px] text-[#E6E6E6]"
            >
              <span className="truncate">{quota.announcement}</span>
              <button
                type="button"
                onClick={() => setDismissedAnnouncement(quota.announcement || '')}
                className="text-[#9CA3AF] hover:text-white text-[12px] shrink-0 cursor-pointer"
              >
                Dismiss
              </button>
            </motion.div>
          )}
      </AnimatePresence>

      <div className="flex-1 flex min-h-0 relative">
        <Sidebar
          open={sidebarOpen}
          onCloseMobile={() => {
            if (window.innerWidth < 1024) setSidebarOpen(false);
          }}
          threads={threads}
          activeThreadId={activeThreadId}
          onSelectThread={handleSelectThread}
          onNewChat={handleNewChat}
          onRenameThread={handleRenameThread}
          onTogglePinThread={handleTogglePinThread}
          onDeleteThread={handleDeleteThread}
          onOpenOwnerAdmin={() => void handleOpenOwnerAdmin()}
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          isAdmin={isAdminUser}
          theme={theme}
          onChangeTheme={setTheme}
        />

        {/* Main Viewport */}
        <main className="flex-1 min-w-0 flex flex-col relative overflow-hidden bg-[var(--bg-canvas)] transition-colors duration-200">
          <AnimatePresence mode="wait">
            {activeTab === 'reasoning' && (
              <motion.div
                key="tab-reasoning"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
                className="flex-1 overflow-y-auto"
              >
                <ReasoningLabView onLaunchPrompt={handleLaunchFromView} />
              </motion.div>
            )}

            {activeTab === 'models' && (
              <motion.div
                key="tab-models"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
                className="flex-1 overflow-y-auto"
              >
                <ModelsView
                  activeMode={thinkingMode}
                  preferredModel={preferredModel}
                  onSelectModeAndChat={(mode) => {
                    setPreferredModel('auto');
                    void handleThinkingModeChange(mode);
                    setActiveTab('chat');
                  }}
                  onSelectSpecificModel={(modelId, tier) => {
                    setPreferredModel(modelId);
                    if (tier === 'reasoning') {
                      void handleThinkingModeChange('high');
                    } else {
                      void handleThinkingModeChange('standard');
                    }
                    setActiveTab('chat');
                  }}
                />
              </motion.div>
            )}

            {activeTab === 'library' && (
              <motion.div
                key="tab-library"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
                className="flex-1 overflow-y-auto"
              >
                <LibraryView
                  prompts={user ? cloudPrompts : guestPrompts}
                  onSavePrompt={async (prompt, isEdit) => {
                    if (user) {
                      if (isEdit) {
                        await updatePromptTemplate(user.uid, prompt.id, prompt);
                      } else {
                        await savePromptTemplate(user.uid, prompt);
                      }
                    } else {
                      const now = Date.now();
                      setGuestPrompts((prev) =>
                        isEdit
                          ? prev.map((p) =>
                              p.id === prompt.id ? { ...p, ...prompt, updatedAtMs: now } : p
                            )
                          : [
                              {
                                ...prompt,
                                ownerId: 'auto_ip',
                                createdAtMs: now,
                                updatedAtMs: now,
                              },
                              ...prev,
                            ]
                      );
                    }
                  }}
                  onDeletePrompt={async (promptId) => {
                    if (user) {
                      await deletePromptTemplate(user.uid, promptId);
                    } else {
                      setGuestPrompts((prev) => prev.filter((p) => p.id !== promptId));
                    }
                  }}
                  onLaunchPrompt={handleLaunchFromView}
                />
              </motion.div>
            )}

            {activeTab === 'premium' && (
              <motion.div
                key="tab-premium"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
                className="flex-1 overflow-y-auto"
              >
                <PremiumView
                  onRefreshQuota={() => void syncAutoIpSubscription()}
                  onBackToChat={() => setActiveTab('chat')}
                />
              </motion.div>
            )}

            {activeTab === 'admin' && isAdminUser && (
              <motion.div
                key="tab-admin"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
                className="flex-1 overflow-y-auto"
              >
                <AdminDashboardView user={user} />
              </motion.div>
            )}

            {activeTab === 'chat' && (
              <motion.div
                key="tab-chat"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.16 }}
                className="flex-1 min-h-0 flex flex-col"
              >
                {showHeroEmptyState ? (
                  <div className="flex-1 overflow-y-auto overflow-x-hidden relative">
                    {/* Subtle animated grid & dual-layer atmospheric aurora backdrop */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-0 h-[420px] sm:h-[480px] hero-grid-surface"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 -top-12 h-[360px] sm:h-[420px] animate-aurora aurora-layer-1"
                    />
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 top-8 h-[320px] sm:h-[380px] animate-aurora-counter aurora-layer-2"
                    />

                    <div className="relative max-w-[840px] mx-auto px-3.5 sm:px-8 py-8 sm:py-14 min-h-full flex flex-col">
                      <div className="my-auto w-full">
                        <motion.div
                          initial={{ opacity: 0, y: 14 }}
                          animate={{ opacity: 1, y: 0 }}
                          transition={{ duration: 0.34, ease: [0.16, 1, 0.3, 1] }}
                          className="text-center space-y-2.5 sm:space-y-3 mb-6 sm:mb-9"
                        >
                          <h1 className="text-[26px] sm:text-[36px] leading-[1.15] font-normal text-white text-balance">
                            Ask anything. Free &amp; uncensored.
                          </h1>
                          <p className="text-[14px] sm:text-[16px] text-[#9CA3AF] max-w-xl mx-auto leading-relaxed">
                            Pure uncensored AI for deep code architecture, prompt engineering, and
                            unfiltered reasoning.
                          </p>
                        </motion.div>

                      <motion.div
                        initial={{ opacity: 0, y: 16 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.38, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
                      >
                        <PromptComposer
                          input={input}
                          onChangeInput={setInput}
                          onSubmit={() => void executeGeneration(input)}
                          onStop={handleStopStreaming}
                          isStreaming={isStreaming}
                          thinkingMode={thinkingMode}
                          onChangeThinkingMode={(m) => void handleThinkingModeChange(m)}
                          responseStyle={responseStyle}
                          onChangeResponseStyle={setResponseStyle}
                          preferredModel={preferredModel}
                          onResetPreferredModel={() => setPreferredModel('auto')}
                          systemPrompt={systemPrompt}
                          onChangeSystemPrompt={handleSystemPromptChange}
                          attachment={attachment}
                          onChangeAttachment={setAttachment}
                          quota={quota}
                          isPremiumActive={isPremiumActive}
                          onOpenPremium={() => setActiveTab('premium')}
                          heroLayout
                        />
                      </motion.div>

                      <motion.p
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ duration: 0.35, delay: 0.16 }}
                        className="mt-7 text-center text-[12px] text-[#9CA3AF]"
                      >
                        Auto-IP instant session · No account or login required
                      </motion.p>

                      <motion.p
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.35, delay: 0.22 }}
                        className="mt-5 sm:mt-6 text-center text-[12px] text-[#9CA3AF]"
                      >
                        Engineered by{' '}
                        <span className="font-medium bg-gradient-to-r from-white via-[#D8E7FF] to-[var(--accent-secondary)] bg-clip-text text-transparent">
                          Bikash Bindhani
                        </span>
                      </motion.p>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Active Thread Sub-header */}
                    {activeThread && (
                      <motion.div
                        initial={{ opacity: 0, y: -6 }}
                        animate={{ opacity: 1, y: 0 }}
                        transition={{ duration: 0.18 }}
                        className="px-3.5 sm:px-6 py-2.5 sm:py-3 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3 shrink-0 bg-[var(--bg-header)] backdrop-blur-xs"
                      >
                        <div className="min-w-0">
                          <h1 className="text-[14px] sm:text-[15px] font-medium text-white truncate">
                            {activeThread.title}
                          </h1>
                          <p className="text-[11px] sm:text-[12px] text-[#9CA3AF] truncate">
                            {thinkingMode === 'high'
                              ? 'Deep Thinking · Extended reasoning'
                              : 'Auto Free · Uncensored'}
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                          <motion.button
                            type="button"
                            whileHover={{ scale: 1.03 }}
                            whileTap={{ scale: 0.96 }}
                            onClick={() => void handleOpenShare()}
                            disabled={isStreaming || activeMessages.length === 0}
                            className="h-8 sm:h-9 px-3 sm:px-4 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] disabled:opacity-45 text-[#F4F9FD] text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:cursor-not-allowed"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            <span>Share</span>
                          </motion.button>
                          <motion.button
                            type="button"
                            whileHover={{ scale: 1.03 }}
                            whileTap={{ scale: 0.96 }}
                            onClick={handleExportMarkdown}
                            aria-label="Export Markdown"
                            className="h-8 sm:h-9 px-3 sm:px-4 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[12px] font-medium text-[#E6E6E6] hover:text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span className="hidden sm:inline">Export Markdown</span>
                          </motion.button>
                        </div>
                      </motion.div>
                    )}

                    {/* Scrollable Message Stream */}
                    <div className="flex-1 overflow-y-auto overflow-x-hidden px-3 sm:px-6 py-5 sm:py-8">
                      <div className="max-w-[820px] mx-auto min-w-0">
                        <MessageList
                          messages={activeMessages}
                          streamingText={streamingText}
                          streamingThought={streamingThought}
                          isStreaming={isStreaming}
                          isDeepThinking={thinkingMode === 'high'}
                          streamError={streamError}
                          onRetryStandard={
                            streamError && thinkingMode === 'high'
                              ? handleRetryInStandard
                              : undefined
                          }
                          onDismissError={() => setStreamError(null)}
                        />
                        <div ref={messagesEndRef} />
                      </div>
                    </div>

                    {/* Pinned Composer */}
                    <div className="px-3 sm:px-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:pb-5 pt-2 bg-gradient-to-t from-[var(--bg-canvas)] via-[var(--bg-canvas)] to-transparent shrink-0">
                      <div className="max-w-[820px] mx-auto">
                        <PromptComposer
                          input={input}
                          onChangeInput={setInput}
                          onSubmit={() => void executeGeneration(input)}
                          onStop={handleStopStreaming}
                          isStreaming={isStreaming}
                          thinkingMode={thinkingMode}
                          onChangeThinkingMode={(m) => void handleThinkingModeChange(m)}
                          responseStyle={responseStyle}
                          onChangeResponseStyle={setResponseStyle}
                          preferredModel={preferredModel}
                          onResetPreferredModel={() => setPreferredModel('auto')}
                          systemPrompt={systemPrompt}
                          onChangeSystemPrompt={handleSystemPromptChange}
                          attachment={attachment}
                          onChangeAttachment={setAttachment}
                          quota={quota}
                          isPremiumActive={isPremiumActive}
                          onOpenPremium={() => setActiveTab('premium')}
                        />
                      </div>
                    </div>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </main>
      </div>

      <ShareModal
        open={shareModalOpen}
        shareUrl={shareUrl}
        threadTitle={activeThread?.title || 'Conversation'}
        isSignedIn={Boolean(user)}
        isGenerating={shareGenerating}
        error={shareError}
        onClose={() => setShareModalOpen(false)}
        onCopyConversation={async () => {
          if (!activeThread || activeMessages.length === 0) return;
          const text = activeMessages
            .map((m) => `${m.role === 'user' ? 'User' : 'Future Fuck AI'}:\n${m.content}`)
            .join('\n\n---\n\n');
          try {
            await navigator.clipboard.writeText(`# ${activeThread.title}\n\n${text}`);
          } catch {
            // Clipboard unavailable
          }
        }}
        onExportMarkdown={handleExportMarkdown}
        onRevoke={handleRevokeShare}
        onOpenPreview={handlePreviewShare}
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <WorkspaceApp />
      </MotionConfig>
    </ErrorBoundary>
  );
}
