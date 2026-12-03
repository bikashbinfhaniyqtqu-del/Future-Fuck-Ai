import React, { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { User } from 'firebase/auth';
import { Plus, Search, Pin, Trash2, Pencil, Check, X, Moon, Sparkles, LogIn, LogOut } from 'lucide-react';
import { AppTheme, ChatThread, WorkspaceTab } from '../types/ai';

interface SidebarProps {
  open: boolean;
  onCloseMobile: () => void;
  threads: ChatThread[];
  activeThreadId: string | null;
  onSelectThread: (threadId: string) => void;
  onNewChat: () => void;
  onRenameThread: (threadId: string, newTitle: string) => void;
  onTogglePinThread: (threadId: string, nextPinned: boolean) => void;
  onDeleteThread: (threadId: string) => void;
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  user: User | null;
  onSignIn: () => void;
  onSignOut: () => void;
  theme: AppTheme;
  onChangeTheme: (theme: AppTheme) => void;
}

export const Sidebar: React.FC<SidebarProps> = ({
  open,
  onCloseMobile,
  threads,
  activeThreadId,
  onSelectThread,
  onNewChat,
  onRenameThread,
  onTogglePinThread,
  onDeleteThread,
  activeTab,
  onSelectTab,
  user,
  onSignIn,
  onSignOut,
  theme,
  onChangeTheme,
}) => {
  const [searchQuery, setSearchQuery] = useState('');
  const [modeFilter, setModeFilter] = useState<'all' | 'high' | 'standard'>('all');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState('');

  const filteredThreads = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return threads.filter((t) => {
      if (modeFilter !== 'all' && t.thinkingMode !== modeFilter) return false;
      if (q && !t.title.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [threads, searchQuery, modeFilter]);

  const pinnedThreads = filteredThreads.filter((t) => t.isPinned);
  const recentThreads = filteredThreads.filter((t) => !t.isPinned);

  const startEditing = (thread: ChatThread) => {
    setEditingId(thread.id);
    setDraftTitle(thread.title);
  };

  const commitEditing = (threadId: string) => {
    const clean = draftTitle.trim();
    if (clean) {
      onRenameThread(threadId, clean);
    }
    setEditingId(null);
  };

  const renderThreadRow = (thread: ChatThread) => {
    const selected = thread.id === activeThreadId && activeTab === 'chat';
    const isEditing = editingId === thread.id;

    return (
      <motion.div
        key={thread.id}
        layout="position"
        initial={{ opacity: 0, x: -6 }}
        animate={{ opacity: 1, x: 0 }}
        whileHover={isEditing ? undefined : { x: 2 }}
        transition={{ duration: 0.16 }}
        className={`group relative rounded-[16px] transition-colors duration-150 ${
          selected
            ? 'bg-[var(--surface-high)] text-white border border-[var(--border-strong)]'
            : 'text-[var(--text-muted)] hover:bg-white/[0.04] border border-transparent'
        }`}
      >
        {isEditing ? (
          <div className="p-2 flex items-center gap-1.5">
            <input
              type="text"
              value={draftTitle}
              onChange={(e) => setDraftTitle(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitEditing(thread.id);
                if (e.key === 'Escape') setEditingId(null);
              }}
              maxLength={160}
              autoFocus
              className="flex-1 min-w-0 bg-black/60 border border-white/15 rounded-lg px-2.5 py-1.5 text-[13px] text-white outline-none focus:border-[#1989CE]"
            />
            <button
              type="button"
              onClick={() => commitEditing(thread.id)}
              aria-label="Save thread title"
              className="w-7 h-7 rounded-full flex items-center justify-center text-[#60A5FA] hover:bg-white/10 cursor-pointer"
            >
              <Check className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setEditingId(null)}
              aria-label="Cancel rename"
              className="w-7 h-7 rounded-full flex items-center justify-center text-[#9CA3AF] hover:bg-white/10 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between px-3 py-2.5 gap-2">
            <button
              type="button"
              onClick={() => {
                onSelectThread(thread.id);
                onCloseMobile();
              }}
              className="flex-1 min-w-0 text-left cursor-pointer"
            >
              <p className="text-[14px] font-normal text-white truncate">{thread.title}</p>
              <p className="text-[11px] text-[#9CA3AF] mt-0.5 truncate tabular-nums">
                {thread.thinkingMode === 'high' ? 'Deep Thinking' : 'Standard'} ·{' '}
                {thread.messageCount} {thread.messageCount === 1 ? 'msg' : 'msgs'}
              </p>
            </button>

            <div className="flex items-center gap-0.5 opacity-85 lg:opacity-0 lg:group-hover:opacity-100 focus-within:opacity-100 transition-opacity shrink-0">
              <button
                type="button"
                onClick={() => onTogglePinThread(thread.id, !thread.isPinned)}
                aria-label={thread.isPinned ? 'Unpin thread' : 'Pin thread'}
                title={thread.isPinned ? 'Unpin' : 'Pin'}
                className={`w-7 h-7 rounded-full flex items-center justify-center hover:bg-white/10 cursor-pointer ${
                  thread.isPinned ? 'text-[#60A5FA]' : 'text-[#9CA3AF]'
                }`}
              >
                <Pin className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => startEditing(thread)}
                aria-label="Rename thread"
                title="Rename"
                className="w-7 h-7 rounded-full flex items-center justify-center text-[#9CA3AF] hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => onDeleteThread(thread.id)}
                aria-label="Delete thread"
                title="Delete"
                className="w-7 h-7 rounded-full flex items-center justify-center text-[#9CA3AF] hover:text-red-400 hover:bg-white/10 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}
      </motion.div>
    );
  };

  return (
    <AnimatePresence>
      {open && (
        <React.Fragment key="sidebar-drawer">
          {/* Mobile backdrop */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.18 }}
            onClick={onCloseMobile}
            className="fixed inset-0 bg-black/70 backdrop-blur-xs z-30 lg:hidden"
            aria-hidden="true"
          />

          <motion.aside
            initial={{ x: -272, opacity: 0.6 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: -272, opacity: 0 }}
            transition={{ type: 'spring', stiffness: 380, damping: 36 }}
            className="fixed lg:static inset-y-0 left-0 w-[272px] max-w-[85vw] shrink-0 bg-[var(--surface-low)] border-r border-[var(--border-hairline)] flex flex-col z-40 overscroll-contain transition-colors duration-200"
          >
            {/* Mobile nav shortcuts */}
            <div className="flex md:hidden flex-wrap items-center gap-1 p-3 border-b border-[var(--border-hairline)]">
              {(['chat', 'reasoning', 'models', 'library', 'premium'] as WorkspaceTab[]).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => {
                    onSelectTab(tab);
                    onCloseMobile();
                  }}
                  className={`px-2.5 py-1.5 rounded-full text-[12px] font-medium capitalize transition-colors whitespace-nowrap cursor-pointer ${
                    activeTab === tab
                      ? 'bg-[var(--surface-high)] text-white'
                      : 'text-[var(--text-subtle)] hover:text-white'
                  }`}
                >
                  {tab}
                </button>
              ))}
            </div>

            {/* New Chat primary pill CTA */}
            <div className="p-4 space-y-3">
              <motion.button
                type="button"
                whileHover={{ scale: 1.015 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => {
                  onNewChat();
                  onCloseMobile();
                }}
                className="w-full h-11 px-5 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[#F4F9FD] text-[14px] font-medium flex items-center justify-center gap-2 transition-colors duration-200 shadow-[0_0_20px_var(--accent-glow)] cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>New Chat</span>
              </motion.button>

              {/* Search input */}
              <div className="relative">
                <Search className="w-4 h-4 text-[var(--text-subtle)] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search threads..."
                  aria-label="Search conversation threads"
                  className="w-full h-10 pl-9 pr-3 rounded-full bg-[var(--surface-card)] border border-[var(--border-strong)] text-[13px] text-white placeholder:text-[var(--text-subtle)] outline-none focus:border-[var(--accent-primary)] transition-colors"
                />
              </div>

              {/* Interactive mode filter segmented control with gliding spring pill */}
              <div className="relative flex items-center gap-1 p-1 rounded-full bg-[var(--surface-card)] border border-[var(--border-hairline)]">
                {(['all', 'high', 'standard'] as const).map((mode) => {
                  const active = modeFilter === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setModeFilter(mode)}
                      className={`relative z-10 flex-1 h-8 rounded-full text-[12px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active ? 'text-white' : 'text-[var(--text-subtle)] hover:text-[var(--text-muted)]'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="sidebar-filter-pill"
                          transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                          className="absolute inset-0 rounded-full bg-[var(--surface-high)] -z-10"
                        />
                      )}
                      {mode === 'all' ? 'All' : mode === 'high' ? 'Deep' : 'Standard'}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Thread list */}
            <div className="flex-1 overflow-y-auto px-3 pb-4 space-y-5">
              {pinnedThreads.length > 0 && (
                <div>
                  <p className="px-3 mb-2 text-[11px] font-medium text-[#9CA3AF] tracking-wide">
                    Pinned
                  </p>
                  <div className="space-y-1">{pinnedThreads.map(renderThreadRow)}</div>
                </div>
              )}

              <div>
                <p className="px-3 mb-2 text-[11px] font-medium text-[#9CA3AF] tracking-wide">
                  {pinnedThreads.length > 0 ? 'Recent' : 'Conversations'}
                </p>
                {recentThreads.length > 0 ? (
                  <div className="space-y-1">{recentThreads.map(renderThreadRow)}</div>
                ) : (
                  <div className="px-3 py-6 text-center">
                    <p className="text-[13px] text-[#9CA3AF]">
                      {threads.length === 0
                        ? 'Start a prompt to create your first thread.'
                        : 'No threads match your current filter.'}
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Segmented Theme Switcher + Auto-IP Footer */}
            <div className="px-3 pt-2.5 pb-3 border-t border-[var(--border-hairline)] bg-[var(--surface-low)] space-y-2.5">
              <div
                role="group"
                aria-label="Color theme"
                className="flex items-center gap-1 p-1 rounded-xl bg-[var(--surface-card)] border border-[var(--border-hairline)]"
              >
                <button
                  type="button"
                  onClick={() => onChangeTheme('deep-dark')}
                  className={`flex-1 h-8 px-2 rounded-lg text-[11px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                    theme === 'deep-dark'
                      ? 'bg-[var(--surface-high)] text-white border border-[var(--border-strong)]'
                      : 'text-[var(--text-subtle)] hover:text-white border border-transparent'
                  }`}
                >
                  <Moon className="w-3 h-3 shrink-0" />
                  <span>Deep Dark</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeTheme('midnight-indigo')}
                  className={`flex-1 h-8 px-2 rounded-lg text-[11px] font-medium inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer ${
                    theme === 'midnight-indigo'
                      ? 'bg-[var(--accent-primary)] text-white shadow-[0_0_14px_var(--accent-glow)]'
                      : 'text-[var(--text-subtle)] hover:text-white border border-transparent'
                  }`}
                >
                  <Sparkles className="w-3 h-3 shrink-0" />
                  <span>Midnight Indigo</span>
                </button>
              </div>

              <div className="px-1 flex items-center justify-between gap-2">
                <span className="text-[11px] text-[var(--text-subtle)] truncate">
                  {user ? `Cloud Sync · ${user.displayName?.split(' ')[0] || 'Signed in'}` : 'Guest · Local History'}
                </span>
                {user ? (
                  <button
                    type="button"
                    onClick={() => {
                      onSignOut();
                      onCloseMobile();
                    }}
                    className="text-[11px] text-[var(--text-subtle)] hover:text-white inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                  >
                    <LogOut className="w-3 h-3" />
                    <span>Sign out</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      onSignIn();
                      onCloseMobile();
                    }}
                    className="text-[11px] text-[var(--accent-secondary)] hover:text-white inline-flex items-center gap-1 transition-colors cursor-pointer shrink-0 font-medium"
                  >
                    <LogIn className="w-3 h-3" />
                    <span>Sign in</span>
                  </button>
                )}
              </div>
            </div>
          </motion.aside>
        </React.Fragment>
      )}
    </AnimatePresence>
  );
};
