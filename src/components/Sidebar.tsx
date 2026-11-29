import React, { useMemo, useState } from 'react';
import { User } from 'firebase/auth';
import { motion, AnimatePresence } from 'motion/react';
import { Plus, Search, Pin, Trash2, Pencil, Check, X } from 'lucide-react';
import { ChatThread, WorkspaceTab } from '../types/ai';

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
  user: User | null;
  onSignIn: () => void;
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  isAdmin?: boolean;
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
  user,
  onSignIn,
  activeTab,
  onSelectTab,
  isAdmin = false,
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
            ? 'bg-[#151515] text-white border border-white/[0.08]'
            : 'text-[#E6E6E6] hover:bg-white/[0.04] border border-transparent'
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
            className="fixed lg:static inset-y-0 left-0 w-[272px] max-w-[85vw] shrink-0 bg-[#060606] border-r border-white/[0.06] flex flex-col z-40 overscroll-contain"
          >
            {/* Mobile nav shortcuts */}
            <div className="flex md:hidden flex-wrap items-center gap-1 p-3 border-b border-white/[0.06]">
              {(
                (isAdmin
                  ? ['chat', 'reasoning', 'models', 'library', 'premium', 'admin']
                  : ['chat', 'reasoning', 'models', 'library', 'premium']) as WorkspaceTab[]
              ).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => {
                    onSelectTab(tab);
                    onCloseMobile();
                  }}
                  className={`px-2.5 py-1.5 rounded-full text-[12px] font-medium capitalize transition-colors whitespace-nowrap cursor-pointer ${
                    activeTab === tab
                      ? 'bg-[#151515] text-white'
                      : 'text-[#9CA3AF] hover:text-white'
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
                className="w-full h-11 px-5 rounded-full bg-[#1989CE] hover:bg-[#1DA1F2] text-[#F4F9FD] text-[14px] font-medium flex items-center justify-center gap-2 transition-colors duration-200 shadow-[0_0_20px_rgba(25,137,206,0.28)] cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span>New Chat</span>
              </motion.button>

              {/* Search input */}
              <div className="relative">
                <Search className="w-4 h-4 text-[#9CA3AF] absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search threads..."
                  aria-label="Search conversation threads"
                  className="w-full h-10 pl-9 pr-3 rounded-full bg-[#0A0A0B] border border-white/[0.08] text-[13px] text-white placeholder:text-[#9CA3AF] outline-none focus:border-[#1989CE] transition-colors"
                />
              </div>

              {/* Interactive mode filter segmented control with gliding spring pill */}
              <div className="relative flex items-center gap-1 p-1 rounded-full bg-[#0A0A0B] border border-white/[0.06]">
                {(['all', 'high', 'standard'] as const).map((mode) => {
                  const active = modeFilter === mode;
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => setModeFilter(mode)}
                      className={`relative z-10 flex-1 h-8 rounded-full text-[12px] font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active ? 'text-white' : 'text-[#9CA3AF] hover:text-[#E6E6E6]'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="sidebar-filter-pill"
                          transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                          className="absolute inset-0 rounded-full bg-[#151515] -z-10"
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

            {/* Bottom guest sign-in prompt (only shown when signed out) */}
            {!user && (
              <div className="p-4 border-t border-white/[0.06] bg-[#0A0A0B]">
                <p className="text-[12px] text-[#E6E6E6] leading-relaxed mb-3">
                  Sign in with Google to sync threads and prompt templates across sessions.
                </p>
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.015 }}
                  whileTap={{ scale: 0.97 }}
                  onClick={onSignIn}
                  className="w-full h-10 rounded-full bg-white/85 hover:bg-white text-black text-[13px] font-medium transition-colors cursor-pointer"
                >
                  Sign in with Google
                </motion.button>
              </div>
            )}
          </motion.aside>
        </React.Fragment>
      )}
    </AnimatePresence>
  );
};
