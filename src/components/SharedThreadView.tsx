import React, { useState } from 'react';
import { ArrowLeft, Check, Copy, Globe, Sparkles } from 'lucide-react';
import { SharedThreadSnapshot } from '../types/ai';
import { MessageList } from './MessageList';

interface SharedThreadViewProps {
  shareId: string;
  snapshot: SharedThreadSnapshot | null;
  loading: boolean;
  error: string | null;
  onExitShare: () => void;
}

export const SharedThreadView: React.FC<SharedThreadViewProps> = ({
  shareId,
  snapshot,
  loading,
  error,
  onExitShare,
}) => {
  const [copied, setCopied] = useState(false);

  const handleCopyUrl = async () => {
    try {
      const url = `${window.location.origin}/?share=${encodeURIComponent(shareId)}`;
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="min-h-dvh w-full bg-[var(--bg-canvas)] text-white flex flex-col overflow-x-hidden transition-colors duration-200">
      {/* Shared Snapshot Header */}
      <header className="h-14 sm:h-16 px-3 sm:px-6 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2 sm:gap-4 shrink-0 bg-[var(--bg-header)] backdrop-blur-sm sticky top-0 z-20">
        <div className="flex items-center gap-2 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={onExitShare}
            className="h-9 px-3 sm:px-3.5 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[12px] sm:text-[13px] font-medium text-[#E6E6E6] hover:text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden xs:inline sm:inline">Workspace</span>
          </button>

          <div className="min-w-0">
            <div className="flex items-center gap-1.5 sm:gap-2">
              <span className="text-[11px] font-medium text-[var(--accent-secondary)] inline-flex items-center gap-1 shrink-0">
                <Globe className="w-3 h-3" />
                <span className="hidden sm:inline">Shared View-Only</span>
                <span className="sm:hidden">Shared</span>
              </span>
              {snapshot && (
                <>
                  <span aria-hidden="true" className="text-[#9CA3AF] text-[11px]">
                    ·
                  </span>
                  <span className="text-[11px] text-[#9CA3AF] truncate">
                    {snapshot.thinkingMode === 'high' ? 'Deep Thinking' : 'Auto Free'}
                  </span>
                </>
              )}
            </div>
            <h1 className="text-[14px] sm:text-[15px] font-medium text-white truncate">
              {snapshot ? snapshot.title : 'Shared Conversation'}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {snapshot && (
            <button
              type="button"
              onClick={handleCopyUrl}
              aria-label="Copy shared link"
              className="h-9 px-3 sm:px-4 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-[12px] font-medium text-[#E6E6E6] hover:text-white inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
            >
              {copied ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[var(--accent-secondary)]" />
                  <span className="hidden sm:inline">Copied Link</span>
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Copy Link</span>
                </>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={onExitShare}
            className="h-9 px-3.5 sm:px-4 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[#F4F9FD] text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span className="sm:hidden">Try AI</span>
            <span className="hidden sm:inline">Try Future Fuck AI</span>
          </button>
        </div>
      </header>

      {/* Shared Body */}
      <main className="flex-1 overflow-y-auto px-4 sm:px-6 py-10">
        <div className="max-w-[820px] mx-auto">
          {loading ? (
            <div className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-10 text-center space-y-3">
              <span className="inline-block w-2.5 h-2.5 rounded-full bg-[#1989CE] animate-pulse" />
              <p className="text-[14px] text-[#9CA3AF]">Loading shared conversation...</p>
            </div>
          ) : error || !snapshot ? (
            <div className="rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-10 text-center space-y-5">
              <div className="space-y-2">
                <h2 className="text-[20px] font-normal text-white">
                  Shared conversation unavailable
                </h2>
                <p className="text-[14px] text-[#9CA3AF] max-w-md mx-auto leading-relaxed">
                  {error ||
                    'This link may have been revoked by its author or does not exist.'}
                </p>
              </div>
              <button
                type="button"
                onClick={onExitShare}
                className="h-10 px-6 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[#F4F9FD] text-[14px] font-medium transition-colors cursor-pointer"
              >
                Open New Chat
              </button>
            </div>
          ) : (
            <div className="space-y-8">
              <div className="pb-6 border-b border-[var(--border-hairline)] space-y-2">
                <p className="text-[12px] text-[#9CA3AF]">
                  Published {new Date(snapshot.createdAtMs).toLocaleDateString()} ·{' '}
                  {snapshot.messages.length} messages · Read-only snapshot
                </p>
                <h2 className="text-[24px] sm:text-[28px] font-normal text-white leading-snug">
                  {snapshot.title}
                </h2>
              </div>

              <MessageList
                messages={snapshot.messages}
                streamingText=""
                streamingThought=""
                isStreaming={false}
                streamError={null}
              />
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
