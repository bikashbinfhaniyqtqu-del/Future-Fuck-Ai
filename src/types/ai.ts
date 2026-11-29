export type ModelId = string;
export type ThinkingMode = 'standard' | 'high';
export type TaskMode = 'chat' | 'code' | 'prompt';
export type ResponseStyle = 'direct' | 'balanced' | 'creative';
export type PromptCategory = 'General' | 'Engineering' | 'Research' | 'Creative';
export type WorkspaceTab = 'chat' | 'reasoning' | 'models' | 'library' | 'premium' | 'admin';
export type AppTheme = 'deep-dark' | 'midnight-indigo';

export const SCHEMA_LIMITS = {
  ID_MAX: 128,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  DISPLAY_NAME_MAX: 120,
  EMAIL_MAX: 254,
  PHOTO_URL_MAX: 1000,
  THREAD_TITLE_MAX: 160,
  SYSTEM_PROMPT_MAX: 2000,
  MESSAGE_CONTENT_MAX: 60000,
  THINKING_CONTENT_MAX: 60000,
  PROMPT_TITLE_MAX: 120,
  PROMPT_TEXT_MAX: 8000,
  MAX_MESSAGES_PER_THREAD: 500,
} as const;

export interface PremiumStatusSummary {
  serverNowMs: number;
  active: boolean;
  status: 'ACTIVE' | 'EXPIRED' | 'NONE';
  planId?: string;
  planName?: string;
  activatedAtMs?: number;
  expiresAtMs?: number;
  remainingMs: number;
}

export interface QuotaStatus {
  limit: number;
  used: number;
  remaining: number;
  resetsAtUtc: string;
  activeRoutesCount: number;
  authenticated?: boolean;
  isAdmin?: boolean;
  premium?: PremiumStatusSummary;
  serverNowMs?: number;
  maintenance?: boolean;
  maintenanceMessage?: string;
  announcement?: string;
  banned?: boolean;
  banReason?: string;
}

export interface PaymentSettings {
  id: 'global';
  upiId: string;
  merchantName: string;
  qrImageData: string;
  instructions: string;
  paymentsEnabled: boolean;
  updatedBy: string;
  updatedAtMs: number;
}

export interface PremiumPlan {
  id: string;
  name: string;
  priceInr: number;
  durationMinutes: number;
  description: string;
  sortOrder: number;
  active: boolean;
  updatedAtMs: number;
}

export type PaymentRequestStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface PaymentRequest {
  id: string;
  userId: string;
  userEmail: string;
  userName: string;
  planId: string;
  planName: string;
  amount: number;
  durationMinutes: number;
  utr: string;
  screenshotData: string;
  status: PaymentRequestStatus;
  rejectionReason: string;
  reviewedBy: string;
  submittedAtMs: number;
  reviewedAtMs?: number;
  activatedAtMs?: number;
  expiresAtMs?: number;
}

export interface UserSubscription {
  userId: string;
  userEmail: string;
  planId: string;
  planName: string;
  status: 'ACTIVE' | 'EXPIRED';
  requestId: string;
  activatedAtMs: number;
  expiresAtMs: number;
  approvedBy: string;
  entitlementToken: string;
  updatedAtMs: number;
}

export interface PaymentHistoryItem {
  id: string;
  requestId: string;
  userId: string;
  userEmail: string;
  planId: string;
  planName: string;
  amount: number;
  durationMinutes: number;
  utr: string;
  status: 'APPROVED' | 'REJECTED';
  remarks: string;
  reviewedBy: string;
  createdAtMs: number;
}

export interface AdminLogItem {
  id: string;
  action: string;
  actorEmail: string;
  targetId: string;
  detail: string;
  createdAtMs: number;
}

export interface RoutedModelInfo {
  id: string;
  displayName: string;
  license: string;
  tier: 'free-uncensored' | 'free-fast' | 'reasoning' | 'coding';
  supportsImages: boolean;
  active: boolean;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  preferredModel: ModelId;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ChatThread {
  id: string;
  ownerId: string;
  title: string;
  model: ModelId;
  thinkingMode: ThinkingMode;
  systemPrompt: string;
  messageCount: number;
  isPinned: boolean;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface ChatMessage {
  id: string;
  ownerId: string;
  threadId: string;
  role: 'user' | 'assistant';
  content: string;
  thinkingContent: string;
  model: ModelId;
  thinkingLevel: 'DEFAULT' | 'HIGH';
  hasAttachment: boolean;
  createdAtMs: number;
}

export interface PromptTemplate {
  id: string;
  ownerId: string;
  title: string;
  category: PromptCategory;
  promptText: string;
  recommendedMode: ThinkingMode;
  createdAtMs: number;
  updatedAtMs: number;
}

export interface AttachmentPreview {
  name: string;
  mimeType: string;
  base64Data: string;
  previewUrl?: string;
  sizeBytes: number;
}

export interface SharedThreadSnapshot {
  id: string;
  ownerId: string;
  sourceThreadId: string;
  title: string;
  model: ModelId;
  thinkingMode: ThinkingMode;
  messageCount: number;
  createdAtMs: number;
  messages: ChatMessage[];
}

export function createSafeId(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '')
      : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
  const raw = `${prefix}_${randomPart}`.replace(/[^a-zA-Z0-9_-]/g, '_');
  return raw.slice(0, SCHEMA_LIMITS.ID_MAX);
}

export function createShareId(): string {
  const partA =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
  const partB = Math.random().toString(36).slice(2, 10);
  return `shr_${partA}${partB}`.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64);
}

export function clampText(text: string, maxLen: number): string {
  const trimmed = text.trim();
  if (trimmed.length <= maxLen) return trimmed;
  return trimmed.slice(0, maxLen);
}
