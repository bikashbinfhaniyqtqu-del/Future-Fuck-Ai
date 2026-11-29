import React, { useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Check, Copy, Download, Globe, Trash2, X, Eye } from 'lucide-react';

interface ShareModalProps {
  open: boolean;
  shareUrl: string;
  threadTitle: string;
  isSignedIn: boolean;
  isGenerating: boolean;
  error: string | null;
  onClose: () => void;
  onCopyConversation: () => Promise<void>;
  onExportMarkdown: () => void;
  onRevoke: () => Promise<void>;
  onOpenPreview: () => void;
}

export const ShareModal: React.FC<ShareModalProps> = ({
  open,
  shareUrl,
  threadTitle,
  isSignedIn,
  isGenerating,
  error,
  onClose,
  onCopyConversation,
  onExportMarkdown,
  onRevoke,
  onOpenPreview,
}) => {
  const [copied, setCopied] = useState(false);
  const [copiedText, setCopiedText] = useState(false);
  const [revoking, setRevoking] = useState(false);

  const handleCopy = async () => {
    if (!shareUrl) return;
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Clipboard API unavailable
    }
  };

  const handleCopyText = async () => {
    await onCopyConversation();
    setCopiedText(true);
    setTimeout(() => setCopiedText(false), 2000);
  };

  const handleRevoke = async () => {
    setRevoking(true);
    try {
      await onRevoke();
    } finally {
      setRevoking(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="share-dialog-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.95, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ type: 'spring', stiffness: 420, damping: 32 }}
            className="w-full max-w-lg rounded-[24px] bg-[var(--surface-card)] border border-white/15 p-6 space-y-5 shadow-[0_24px_60px_rgba(0,0,0,0.75)]"
          >
            <div className="flex items-start justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <h2 id="share-dialog-title" className="text-[20px] font-normal text-white">
                  Share Conversation
                </h2>
                <p className="text-[13px] text-[#9CA3AF] truncate">{threadTitle}</p>
              </div>
              <motion.button
                type="button"
                whileHover={{ scale: 1.08 }}
                whileTap={{ scale: 0.92 }}
                onClick={onClose}
                aria-label="Close share modal"
                className="w-8 h-8 rounded-full flex items-center justify-center text-[#9CA3AF] hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </motion.button>
            </div>

            {!isSignedIn ? (
              <div className="rounded-[18px] bg-[var(--surface-high)] border border-[var(--border-strong)] p-4 space-y-4">
                <p className="text-[13px] text-[#D1D5DB] leading-relaxed">
                  Copy the full conversation transcript or download it as Markdown to share anywhere
                  instantly — no login required.
                </p>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    onClick={onExportMarkdown}
                    className="h-10 px-4 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download .md</span>
                  </motion.button>
                  <motion.button
                    type="button"
                    whileTap={{ scale: 0.96 }}
                    onClick={() => void handleCopyText()}
                    className="h-10 px-5 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[#F4F9FD] text-[13px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {copiedText ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                    <span>{copiedText ? 'Copied!' : 'Copy Conversation'}</span>
                  </motion.button>
                </div>
              </div>
            ) : (
              <>
                <div className="rounded-[18px] bg-[var(--bg-canvas)] border border-[var(--border-strong)] p-4 space-y-3">
                  <div className="flex items-center gap-2 text-[12px] text-[var(--accent-secondary)]">
                    <Globe className="w-3.5 h-3.5 shrink-0" />
                    <span>Anyone with this link can view a read-only snapshot</span>
                  </div>

                  {isGenerating ? (
                    <div className="h-11 rounded-[14px] bg-[var(--surface-high)] px-4 flex items-center gap-3 text-[13px] text-[#9CA3AF]">
                      <span className="inline-flex items-end gap-0.5 h-3.5" aria-hidden="true">
                        <span className="w-[3px] h-3 rounded-full bg-[#1989CE] animate-eq-1 origin-bottom" />
                        <span className="w-[3px] h-3.5 rounded-full bg-[var(--accent-secondary)] animate-eq-2 origin-bottom" />
                        <span className="w-[3px] h-2.5 rounded-full bg-[#1989CE] animate-eq-3 origin-bottom" />
                      </span>
                      <span>Creating read-only snapshot...</span>
                    </div>
                  ) : error ? (
                    <p className="text-[13px] text-red-400">{error}</p>
                  ) : (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        readOnly
                        value={shareUrl}
                        aria-label="Shareable public link"
                        onFocus={(e) => e.currentTarget.select()}
                        className="flex-1 min-w-0 h-11 px-3.5 rounded-[14px] bg-[var(--surface-high)] border border-[var(--border-strong)] text-[13px] font-mono text-[#E6E6E6] outline-none"
                      />
                      <motion.button
                        type="button"
                        whileHover={{ scale: 1.02 }}
                        whileTap={{ scale: 0.96 }}
                        onClick={handleCopy}
                        className="h-11 px-4 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[#F4F9FD] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {copied ? (
                          <>
                            <Check className="w-4 h-4" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-4 h-4" />
                            <span>Copy Link</span>
                          </>
                        )}
                      </motion.button>
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  {shareUrl && !isGenerating ? (
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      onClick={handleRevoke}
                      disabled={revoking}
                      className="h-9 px-4 rounded-full bg-white/[0.06] hover:bg-red-950/60 hover:text-red-300 text-[#9CA3AF] text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>{revoking ? 'Revoking...' : 'Revoke Link'}</span>
                    </motion.button>
                  ) : (
                    <span />
                  )}

                  <div className="flex items-center gap-2">
                    {shareUrl && !isGenerating && (
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.96 }}
                        onClick={onOpenPreview}
                        className="h-9 px-4 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        <span>Preview</span>
                      </motion.button>
                    )}
                    <motion.button
                      type="button"
                      whileTap={{ scale: 0.96 }}
                      onClick={onClose}
                      className="h-9 px-5 rounded-full bg-white/85 hover:bg-white text-black text-[13px] font-medium transition-colors cursor-pointer"
                    >
                      Done
                    </motion.button>
                  </div>
                </div>
              </>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
