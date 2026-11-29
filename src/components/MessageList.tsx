import React, { useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { motion, AnimatePresence } from 'motion/react';
import {
  ChevronDown,
  ChevronRight,
  Copy,
  Check,
  BrainCircuit,
  AlertCircle,
  RotateCcw,
  Download,
  WrapText,
} from 'lucide-react';
import { ChatMessage } from '../types/ai';

interface MessageListProps {
  messages: ChatMessage[];
  streamingText: string;
  streamingThought: string;
  isStreaming: boolean;
  isDeepThinking?: boolean;
  streamError: { message: string; status?: number } | null;
  onRetryStandard?: () => void;
  onDismissError?: () => void;
}

function isSafeHref(href?: string): boolean {
  if (!href) return false;
  const trimmed = href.trim().toLowerCase();
  return (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('mailto:')
  );
}

const SafeLink: React.FC<{ href?: string; children?: React.ReactNode }> = ({ href, children }) => {
  if (!isSafeHref(href)) {
    return <span className="text-[#9CA3AF]">{children}</span>;
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      className="text-[#60A5FA] underline underline-offset-2 hover:text-white"
    >
      {children}
    </a>
  );
};

const LANG_EXTENSION_MAP: Record<string, string> = {
  ts: 'ts',
  typescript: 'ts',
  tsx: 'tsx',
  js: 'js',
  javascript: 'js',
  jsx: 'jsx',
  py: 'py',
  python: 'py',
  go: 'go',
  rust: 'rs',
  rs: 'rs',
  sql: 'sql',
  sh: 'sh',
  bash: 'sh',
  zsh: 'sh',
  json: 'json',
  html: 'html',
  css: 'css',
  yaml: 'yml',
  yml: 'yml',
  md: 'md',
  markdown: 'md',
};

const CodeBlock: React.FC<{ className?: string; children?: React.ReactNode }> = ({
  className,
  children,
}) => {
  const [copied, setCopied] = useState(false);
  const [wrap, setWrap] = useState(false);
  const match = /language-([a-zA-Z0-9_-]+)/.exec(className || '');
  const language = (match?.[1] || 'code').toLowerCase();
  const rawCode = String(children ?? '').replace(/\n$/, '');

  const isInline = !className && !rawCode.includes('\n');
  if (isInline) {
    return (
      <code className="px-1.5 py-0.5 rounded bg-white/[0.08] text-[#F2F2F2] text-[13px] font-mono">
        {children}
      </code>
    );
  }

  const lineCount = rawCode.split('\n').length;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(rawCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard write unavailable
    }
  };

  const handleDownload = () => {
    const ext = LANG_EXTENSION_MAP[language] || 'txt';
    const blob = new Blob([rawCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `snippet.${ext}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="my-4 rounded-[16px] bg-[var(--surface-low)] border border-[var(--border-strong)] overflow-hidden w-full max-w-full min-w-0">
      <div className="px-4 py-2 border-b border-[var(--border-hairline)] flex items-center justify-between gap-3 bg-[var(--surface-card)]">
        <div className="flex items-center gap-2 text-[12px] font-mono text-[#9CA3AF]">
          <span>{language}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{lineCount} lines</span>
        </div>
        <div className="flex items-center gap-3">
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            onClick={() => setWrap((w) => !w)}
            title="Toggle line wrap"
            className={`text-[12px] flex items-center gap-1 transition-colors cursor-pointer ${
              wrap ? 'text-[#60A5FA]' : 'text-[#9CA3AF] hover:text-white'
            }`}
          >
            <WrapText className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Wrap</span>
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            onClick={handleDownload}
            title="Download code snippet"
            className="text-[12px] text-[#9CA3AF] hover:text-white flex items-center gap-1 transition-colors cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Save</span>
          </motion.button>
          <motion.button
            type="button"
            whileTap={{ scale: 0.92 }}
            onClick={handleCopy}
            className="text-[12px] text-[#E6E6E6] hover:text-white flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="w-3.5 h-3.5 text-[#60A5FA]" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3.5 h-3.5" />
                <span>Copy</span>
              </>
            )}
          </motion.button>
        </div>
      </div>
      <pre
        className={`p-4 text-[13px] leading-relaxed font-mono text-[#F2F2F2] ${
          wrap ? 'whitespace-pre-wrap break-words' : 'overflow-x-auto'
        }`}
      >
        <code>{rawCode}</code>
      </pre>
    </div>
  );
};

const ReasoningTrace: React.FC<{ content: string; isLive?: boolean }> = ({
  content,
  isLive = false,
}) => {
  const [expanded, setExpanded] = useState(isLive);

  if (!content && !isLive) return null;

  return (
    <div className="mb-4 rounded-[20px] bg-[var(--surface-card)] border border-[var(--border-strong)] overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        className="w-full px-4 py-3 flex items-center justify-between text-left hover:bg-white/[0.03] transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <BrainCircuit className={`w-4 h-4 text-[var(--accent-secondary)] shrink-0 ${isLive ? 'animate-pulse' : ''}`} />
          <span className="text-[13px] font-medium text-[#E6E6E6]">
            {isLive ? 'Thinking in progress' : 'Reasoning trace'}
          </span>
          {content && (
            <span className="text-[12px] text-[#9CA3AF] tabular-nums">
              · {content.length.toLocaleString()} chars
            </span>
          )}
        </div>
        {expanded ? (
          <ChevronDown className="w-4 h-4 text-[#9CA3AF] shrink-0" />
        ) : (
          <ChevronRight className="w-4 h-4 text-[#9CA3AF] shrink-0" />
        )}
      </button>

      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            initial={{ opacity: 0, y: -4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="px-4 pb-4 pt-1 border-t border-white/[0.06] text-[13px] leading-relaxed text-[#9CA3AF] whitespace-pre-wrap max-h-80 overflow-y-auto"
          >
            {content || 'Analyzing constraints and formulating reasoning steps...'}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};

const AssistantMessageItem: React.FC<{ message: ChatMessage }> = ({ message }) => {
  const [copied, setCopied] = useState(false);

  const handleCopyMessage = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="space-y-2 w-full min-w-0">
      {message.thinkingContent && <ReasoningTrace content={message.thinkingContent} />}

      <div className="ai-prose">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          components={{
            code: ({ className, children }) => (
              <CodeBlock className={className}>{children}</CodeBlock>
            ),
            a: ({ href, children }) => <SafeLink href={href}>{children}</SafeLink>,
          }}
        >
          {message.content}
        </ReactMarkdown>
      </div>

      {/* Unboxed metadata row with typographic separators */}
      <div className="pt-2 flex flex-wrap items-center gap-3 text-[12px] text-[#9CA3AF]">
        <span className="truncate max-w-[300px]">{message.model}</span>
        <span aria-hidden="true">·</span>
        <span>{message.thinkingLevel === 'HIGH' ? 'Deep Thinking' : 'Auto Free'}</span>
        <span aria-hidden="true">·</span>
        <motion.button
          type="button"
          whileTap={{ scale: 0.92 }}
          onClick={handleCopyMessage}
          className="inline-flex items-center gap-1 text-[#9CA3AF] hover:text-white transition-colors cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-3.5 h-3.5 text-[#60A5FA]" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3.5 h-3.5" />
              <span>Copy</span>
            </>
          )}
        </motion.button>
      </div>
    </div>
  );
};

export const MessageList: React.FC<MessageListProps> = ({
  messages,
  streamingText,
  streamingThought,
  isStreaming,
  isDeepThinking = false,
  streamError,
  onRetryStandard,
  onDismissError,
}) => {
  return (
    <div className="space-y-8">
      {messages.map((msg) =>
        msg.role === 'user' ? (
          <motion.div
            key={msg.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className="flex justify-end"
          >
            <div className="max-w-[90%] sm:max-w-[85%] md:max-w-[75%] rounded-[20px] sm:rounded-[24px] bg-[#151515] border border-white/[0.08] px-4 sm:px-5 py-3 sm:py-3.5 text-[15px] sm:text-[16px] leading-relaxed text-white whitespace-pre-wrap break-words min-w-0">
              {msg.hasAttachment && (
                <p className="text-[11px] text-[#60A5FA] mb-1.5">Attached context included</p>
              )}
              {msg.content}
            </div>
          </motion.div>
        ) : (
          <motion.div
            key={msg.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
            className="w-full"
          >
            <AssistantMessageItem message={msg} />
          </motion.div>
        )
      )}

      {/* Active streaming response */}
      {isStreaming && (
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
          className="w-full space-y-2"
        >
          {(streamingThought || isDeepThinking) && (
            <ReasoningTrace content={streamingThought} isLive />
          )}

          {streamingText ? (
            <div className="space-y-2">
              <div className="ai-prose">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    code: ({ className, children }) => (
                      <CodeBlock className={className}>{children}</CodeBlock>
                    ),
                    a: ({ href, children }) => <SafeLink href={href}>{children}</SafeLink>,
                  }}
                >
                  {streamingText}
                </ReactMarkdown>
              </div>
              <div className="flex items-center gap-2 pt-1 text-[11px] text-[#9CA3AF]">
                <span className="inline-block w-[3px] h-3.5 rounded-full bg-[#1989CE] animate-stream-caret" />
                <span>Streaming live</span>
              </div>
            </div>
          ) : (
            <div className="py-3 space-y-3">
              <div className="flex items-center gap-3 text-[14px] text-[#E6E6E6]">
                <span className="inline-flex items-end gap-0.5 h-4" aria-hidden="true">
                  <span className="w-[3px] h-3.5 rounded-full bg-[#1989CE] animate-eq-1 origin-bottom" />
                  <span className="w-[3px] h-4 rounded-full bg-[#60A5FA] animate-eq-2 origin-bottom" />
                  <span className="w-[3px] h-3 rounded-full bg-[#1989CE] animate-eq-3 origin-bottom" />
                </span>
                <span>
                  {isDeepThinking
                    ? 'Reasoning deeply across Future Fuck engines...'
                    : 'Generating uncensored response...'}
                </span>
              </div>
              <div className="h-1.5 max-w-[260px] rounded-full bg-white/[0.06] overflow-hidden">
                <div className="h-full w-1/2 rounded-full bg-gradient-to-r from-transparent via-[#1989CE]/60 to-transparent animate-shimmer" />
              </div>
            </div>
          )}
        </motion.div>
      )}

      {/* Stream Error Banner */}
      <AnimatePresence>
        {streamError && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
            transition={{ duration: 0.18 }}
            className="rounded-[24px] bg-[#0A0A0B] border border-red-500/30 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
          >
            <div className="flex items-start gap-3">
              <AlertCircle className="w-5 h-5 text-red-400 shrink-0 mt-0.5" />
              <div>
                <p className="text-[14px] font-medium text-white">Generation paused</p>
                <p className="text-[13px] text-[#E6E6E6] mt-1 leading-relaxed">
                  {streamError.message}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onRetryStandard && (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  onClick={onRetryStandard}
                  className="h-9 px-4 rounded-full bg-[#1989CE] hover:bg-[#1DA1F2] text-[#F4F9FD] text-[13px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Retry in Standard</span>
                </motion.button>
              )}
              {onDismissError && (
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.96 }}
                  onClick={onDismissError}
                  className="h-9 px-4 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-[13px] font-medium transition-colors whitespace-nowrap cursor-pointer"
                >
                  Dismiss
                </motion.button>
              )}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
