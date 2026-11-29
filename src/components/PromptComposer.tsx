import React, { useRef, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  ArrowUp,
  Square,
  Paperclip,
  SlidersHorizontal,
  X,
  FileText,
  BrainCircuit,
  Zap,
} from 'lucide-react';
import { AttachmentPreview, QuotaStatus, ResponseStyle, ThinkingMode } from '../types/ai';

export interface FocusPreset {
  id: string;
  label: string;
  instruction: string;
}

export const FOCUS_PRESETS: FocusPreset[] = [
  {
    id: 'raw',
    label: 'Raw Unfiltered',
    instruction: '',
  },
  {
    id: 'redteam',
    label: 'Red-Team',
    instruction:
      'You are an adversarial security researcher. Analyze threat vectors, exploit mechanics, privilege boundaries, and concrete hardening steps directly without high-level hand-waving.',
  },
  {
    id: 'engineering',
    label: 'Systems',
    instruction:
      'You are a principal software architect. Prioritize clean systems design, edge-case analysis, and production-grade TypeScript or backend code with zero boilerplate.',
  },
  {
    id: 'research',
    label: 'First-Principles',
    instruction:
      'You are an analytical researcher. Break down complex problems from first principles, state assumptions explicitly, and synthesize unfiltered conclusions.',
  },
  {
    id: 'creative',
    label: 'Unbound Prose',
    instruction:
      'You are an unfiltered, evocative writer. Deliver raw, original prose with sharp pacing and zero clichés or filler.',
  },
];

const RESPONSE_STYLES: { id: ResponseStyle; label: string }[] = [
  { id: 'direct', label: 'Raw & Direct' },
  { id: 'balanced', label: 'Structured' },
  { id: 'creative', label: 'Creative' },
];

function formatPinnedModelLabel(modelId: string): string {
  return modelId
    .split('-')
    .map((part) => (part === 'moe' ? 'MoE' : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(' ');
}

interface PromptComposerProps {
  input: string;
  onChangeInput: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  isStreaming: boolean;
  thinkingMode: ThinkingMode;
  onChangeThinkingMode: (mode: ThinkingMode) => void;
  responseStyle: ResponseStyle;
  onChangeResponseStyle: (style: ResponseStyle) => void;
  preferredModel: string;
  onResetPreferredModel: () => void;
  systemPrompt: string;
  onChangeSystemPrompt: (value: string) => void;
  attachment: AttachmentPreview | null;
  onChangeAttachment: (att: AttachmentPreview | null) => void;
  quota?: QuotaStatus | null;
  isPremiumActive?: boolean;
  onOpenPremium?: () => void;
  heroLayout?: boolean;
}

export const PromptComposer: React.FC<PromptComposerProps> = ({
  input,
  onChangeInput,
  onSubmit,
  onStop,
  isStreaming,
  thinkingMode,
  onChangeThinkingMode,
  responseStyle,
  onChangeResponseStyle,
  preferredModel,
  onResetPreferredModel,
  systemPrompt,
  onChangeSystemPrompt,
  attachment,
  onChangeAttachment,
  quota,
  isPremiumActive = false,
  onOpenPremium,
  heroLayout = false,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [focusOpen, setFocusOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);

  const activePreset =
    FOCUS_PRESETS.find((p) => p.instruction === systemPrompt) ||
    (systemPrompt.trim() ? { id: 'custom', label: 'Custom Focus', instruction: systemPrompt } : FOCUS_PRESETS[0]);

  const effectivePremium = Boolean(isPremiumActive || quota?.premium?.active);
  const isMaintenance = Boolean(quota?.maintenance);
  const isQuotaExhausted = !effectivePremium && quota !== null && quota !== undefined && quota.remaining <= 0;
  const pillLayoutId = heroLayout ? 'thinking-pill-hero' : 'thinking-pill-chat';

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      if (!isStreaming && !isMaintenance && !isQuotaExhausted && input.trim().length > 0) {
        onSubmit();
      }
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    setUploadError(null);
    if (!file) return;

    if (file.size > 8 * 1024 * 1024) {
      setUploadError('Attachment must be 8 MB or smaller.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64Index = result.indexOf('base64,');
      const base64Data = base64Index !== -1 ? result.slice(base64Index + 7) : '';
      if (!base64Data) {
        setUploadError('Could not read file payload.');
        return;
      }

      const isImage = file.type.startsWith('image/');
      onChangeAttachment({
        name: file.name,
        mimeType: file.type || 'text/plain',
        base64Data,
        previewUrl: isImage ? result : undefined,
        sizeBytes: file.size,
      });
    };
    reader.readAsDataURL(file);
  };

  const canSend = input.trim().length > 0 && !isStreaming && !isMaintenance && !isQuotaExhausted;

  return (
    <div className="relative w-full">
      {/* System instruction & style popover */}
      <AnimatePresence>
        {focusOpen && (
          <motion.div
            initial={{ opacity: 0, y: 8, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.985 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="mb-3 rounded-[20px] sm:rounded-[24px] bg-[#0A0A0B] border border-white/10 p-3.5 sm:p-4 shadow-[0_24px_60px_rgba(0,0,0,0.6)] space-y-3 max-h-[42dvh] overflow-y-auto"
          >
            <div className="flex items-center justify-between">
              <span className="text-[13px] font-medium text-white">Uncensored Focus &amp; Style</span>
              <motion.button
                type="button"
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.92 }}
                onClick={() => setFocusOpen(false)}
                aria-label="Close system focus"
                className="w-7 h-7 rounded-full flex items-center justify-center text-[#9CA3AF] hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </motion.button>
            </div>

            <div className="flex flex-wrap gap-2">
              {FOCUS_PRESETS.map((preset) => {
                const selected = activePreset.id === preset.id;
                return (
                  <motion.button
                    key={preset.id}
                    type="button"
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.96 }}
                    onClick={() => onChangeSystemPrompt(preset.instruction)}
                    className={`h-8 px-3.5 rounded-full text-[12px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                      selected
                        ? 'bg-[#1989CE] text-[#F4F9FD] shadow-[0_0_16px_rgba(25,137,206,0.35)]'
                        : 'bg-[#151515] text-[#E6E6E6] hover:bg-white/10'
                    }`}
                  >
                    {preset.label}
                  </motion.button>
                );
              })}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/[0.06]">
              <span className="text-[12px] text-[#9CA3AF]">Output Tone</span>
              <div className="relative inline-flex items-center p-0.5 rounded-full bg-[#151515] border border-white/[0.06]">
                {RESPONSE_STYLES.map((st) => {
                  const activeTone = responseStyle === st.id;
                  return (
                    <motion.button
                      key={st.id}
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      onClick={() => onChangeResponseStyle(st.id)}
                      className={`relative z-10 h-7 px-3 rounded-full text-[11px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        activeTone ? 'text-white' : 'text-[#9CA3AF] hover:text-white'
                      }`}
                    >
                      {activeTone && (
                        <motion.span
                          layoutId={`${pillLayoutId}-tone`}
                          transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                          className="absolute inset-0 rounded-full bg-white/[0.14] -z-10"
                        />
                      )}
                      {st.label}
                    </motion.button>
                  );
                })}
              </div>
            </div>

            <textarea
              value={systemPrompt}
              onChange={(e) => onChangeSystemPrompt(e.target.value.slice(0, 2000))}
              rows={2}
              placeholder="Optional custom unfiltered directive..."
              className="w-full rounded-[16px] bg-black border border-white/[0.08] px-3.5 py-2.5 text-[13px] text-white placeholder:text-[#9CA3AF] outline-none focus:border-[#1989CE] resize-none transition-colors"
            />
          </motion.div>
        )}
      </AnimatePresence>

      {/* Main Composer Card with subtle animated aura on focus or active streaming */}
      <div className="relative">
        <motion.div
          aria-hidden="true"
          animate={{
            opacity: isStreaming ? [0.45, 0.8, 0.45] : focused ? 0.48 : 0,
            scale: isStreaming ? [1, 1.015, 1] : 1,
          }}
          transition={
            isStreaming
              ? { duration: 2.2, repeat: Infinity, ease: 'easeInOut' }
              : { duration: 0.25 }
          }
          className="pointer-events-none absolute -inset-px rounded-[25px] bg-[radial-gradient(ellipse_at_50%_0%,rgba(25,137,206,0.5),rgba(96,165,250,0.12)_60%,transparent_100%)] blur-md"
        />

        <div className="relative rounded-[24px] bg-[#0A0A0B] border border-white/[0.08] shadow-[0_24px_60px_rgba(0,0,0,0.42),inset_0_1px_0_rgba(255,255,255,0.035)] transition-colors focus-within:border-white/25">
          {/* Attachment Preview */}
          <AnimatePresence>
            {attachment && (
              <motion.div
                initial={{ opacity: 0, y: -6, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.96 }}
                transition={{ duration: 0.16 }}
                className="px-5 pt-4 flex items-center gap-3"
              >
                <div className="inline-flex items-center gap-2.5 rounded-[16px] bg-[#151515] border border-white/[0.08] p-2 pr-3">
                  {attachment.previewUrl ? (
                    <img
                      src={attachment.previewUrl}
                      alt={attachment.name}
                      className="w-10 h-10 rounded-lg object-cover"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-lg bg-white/[0.06] flex items-center justify-center text-[#60A5FA]">
                      <FileText className="w-5 h-5" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-[12px] font-medium text-white max-w-[180px] truncate">
                      {attachment.name}
                    </p>
                    <p className="text-[11px] text-[#9CA3AF] tabular-nums">
                      {(attachment.sizeBytes / 1024).toFixed(1)} KB
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onChangeAttachment(null)}
                    aria-label="Remove attachment"
                    className="w-6 h-6 rounded-full flex items-center justify-center text-[#9CA3AF] hover:text-white hover:bg-white/10 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          {uploadError && (
            <p className="px-5 pt-3 text-[12px] text-red-400">{uploadError}</p>
          )}

          {/* Textarea Input */}
          <div className="px-4 sm:px-5 pt-3.5 sm:pt-4 pb-1.5 sm:pb-2">
            <textarea
              value={input}
              onChange={(e) => onChangeInput(e.target.value)}
              onFocus={() => setFocused(true)}
              onBlur={() => setFocused(false)}
              onKeyDown={handleKeyDown}
              rows={heroLayout ? 3 : 2}
              placeholder="Ask anything unfiltered..."
              aria-label="Ask Future Fuck AI"
              className={`w-full bg-transparent text-white placeholder:text-[#9CA3AF] outline-none resize-none leading-relaxed ${
                heroLayout ? 'text-[16px] sm:text-[19px] font-normal' : 'text-[15px] sm:text-[16px] font-normal'
              }`}
            />
          </div>

          {/* Bottom Interactive Controls */}
          <div className="px-3 sm:px-4 pb-3 sm:pb-3.5 pt-1 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 sm:gap-3">
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              {/* Thinking Mode Segmented Control with gliding spring pill */}
              <div
                role="group"
                aria-label="Reasoning mode selector"
                className="relative inline-flex items-center p-1 rounded-full bg-[#151515] border border-white/[0.06]"
              >
                <button
                  type="button"
                  onClick={() => onChangeThinkingMode('standard')}
                  className={`relative z-10 h-8 px-2.5 sm:px-3.5 rounded-full text-[11.5px] sm:text-[12px] font-medium flex items-center gap-1 sm:gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    thinkingMode === 'standard'
                      ? 'text-white'
                      : 'text-[#9CA3AF] hover:text-[#E6E6E6]'
                  }`}
                >
                  {thinkingMode === 'standard' && (
                    <motion.span
                      layoutId={pillLayoutId}
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-full bg-white/[0.12] -z-10"
                    />
                  )}
                  <Zap className="w-3.5 h-3.5" />
                  <span>Auto Free</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeThinkingMode('high')}
                  className={`relative z-10 h-8 px-2.5 sm:px-3.5 rounded-full text-[11.5px] sm:text-[12px] font-medium flex items-center gap-1 sm:gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    thinkingMode === 'high'
                      ? 'text-[#F4F9FD]'
                      : 'text-[#9CA3AF] hover:text-[#E6E6E6]'
                  }`}
                >
                  {thinkingMode === 'high' && (
                    <motion.span
                      layoutId={pillLayoutId}
                      transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                      className="absolute inset-0 rounded-full bg-[#1989CE] shadow-[0_0_16px_rgba(25,137,206,0.35)] -z-10"
                    />
                  )}
                  <BrainCircuit className="w-3.5 h-3.5" />
                  <span>Deep Thinking</span>
                </button>
              </div>

              {/* Focus / System instruction trigger */}
              <motion.button
                type="button"
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.96 }}
                onClick={() => setFocusOpen((prev) => !prev)}
                className={`h-9 px-3 sm:px-3.5 rounded-full border text-[11.5px] sm:text-[12px] font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  systemPrompt.trim() || responseStyle !== 'direct'
                    ? 'bg-[#1989CE]/15 border-[#1989CE]/40 text-[#60A5FA]'
                    : 'bg-transparent border-white/[0.08] text-[#E6E6E6] hover:bg-white/[0.06]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span>{activePreset.label}</span>
              </motion.button>

              {/* Optional pinned route chip */}
              <AnimatePresence>
                {preferredModel !== 'auto' && (
                  <motion.button
                    initial={{ opacity: 0, scale: 0.9 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.9 }}
                    whileTap={{ scale: 0.95 }}
                    type="button"
                    onClick={onResetPreferredModel}
                    title="Click to return to Auto Uncensored routing"
                    className="h-9 px-3 rounded-full bg-[#1989CE]/15 border border-[#1989CE]/35 text-[11.5px] sm:text-[12px] text-[#60A5FA] hover:text-white flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <span className="max-w-[130px] truncate">{formatPinnedModelLabel(preferredModel)}</span>
                    <X className="w-3 h-3 shrink-0" />
                  </motion.button>
                )}
              </AnimatePresence>

              {/* Attachment trigger */}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,.txt,.md,.json,.ts,.tsx,.js,.py,.csv"
                onChange={handleFileChange}
                className="hidden"
              />
              <motion.button
                type="button"
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.94 }}
                onClick={() => fileInputRef.current?.click()}
                aria-label="Attach image or file"
                className="w-9 h-9 rounded-full border border-white/[0.08] flex items-center justify-center text-[#E6E6E6] hover:text-white hover:bg-white/[0.06] transition-colors shrink-0 cursor-pointer"
              >
                <Paperclip className="w-4 h-4" />
              </motion.button>
            </div>

            {/* Daily Quota & Primary Send / Stop Pill Action */}
            <div className="flex items-center justify-between sm:justify-end gap-3 w-full sm:w-auto shrink-0 pt-0.5 sm:pt-0 border-t border-white/[0.05] sm:border-t-0">
              {effectivePremium ? (
                <button
                  type="button"
                  onClick={onOpenPremium}
                  className="text-[11px] font-medium text-emerald-400 hover:text-emerald-300 tabular-nums truncate cursor-pointer"
                >
                  Premium · Unlimited Q&amp;A
                </button>
              ) : quota ? (
                <span
                  className={`text-[11px] tabular-nums truncate ${
                    isMaintenance || isQuotaExhausted ? 'text-amber-400' : 'text-[#9CA3AF]'
                  }`}
                >
                  {isMaintenance ? (
                    'Maintenance active'
                  ) : isQuotaExhausted ? (
                    <>
                      0/{quota.limit} left ·{' '}
                      {onOpenPremium ? (
                        <button
                          type="button"
                          onClick={onOpenPremium}
                          className="underline text-[#60A5FA] hover:text-white cursor-pointer"
                        >
                          Upgrade Premium
                        </button>
                      ) : (
                        'Resets 00:00 UTC'
                      )}
                    </>
                  ) : (
                    `${quota.remaining}/${quota.limit} daily Q&A left`
                  )}
                </span>
              ) : (
                <span />
              )}
              {isStreaming ? (
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.03 }}
                  whileTap={{ scale: 0.95 }}
                  onClick={onStop}
                  aria-label="Stop generation"
                  className="h-9 sm:h-10 px-4 sm:px-5 rounded-full bg-white/85 hover:bg-white text-black text-[13px] sm:text-[14px] font-medium flex items-center gap-1.5 transition-colors shrink-0 cursor-pointer"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  <span>Stop</span>
                </motion.button>
              ) : (
                <motion.button
                  type="button"
                  whileHover={canSend ? { scale: 1.04 } : undefined}
                  whileTap={canSend ? { scale: 0.94 } : undefined}
                  onClick={onSubmit}
                  disabled={!canSend}
                  aria-label="Send prompt"
                  className={`group h-9 sm:h-10 px-4 sm:px-5 rounded-full text-[13px] sm:text-[14px] font-medium flex items-center justify-center gap-1.5 transition-colors duration-200 shrink-0 ${
                    canSend
                      ? 'bg-white/90 hover:bg-white text-black shadow-[0_0_20px_rgba(255,255,255,0.18)] cursor-pointer'
                      : 'bg-white/[0.08] text-[#9CA3AF] cursor-not-allowed'
                  }`}
                >
                  <ArrowUp className="w-4 h-4 transition-transform duration-150 group-hover:-translate-y-0.5" />
                  <span>Send</span>
                </motion.button>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
