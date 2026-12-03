import React, { useState, useRef, useEffect } from 'react';
import { User } from 'firebase/auth';
import { LogIn, LogOut, Moon, PanelLeft, Sparkles, User as UserIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { AppTheme, WorkspaceTab } from '../types/ai';
import { BrandLogo } from './BrandLogo';

interface TopNavProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onToggleSidebar: () => void;
  user: User | null;
  authLoading: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  isPremiumActive?: boolean;
  theme: AppTheme;
  onToggleTheme: () => void;
}

const NAV_ITEMS: { id: WorkspaceTab; label: string }[] = [
  { id: 'chat', label: 'Chat' },
  { id: 'reasoning', label: 'Reasoning' },
  { id: 'models', label: 'Models' },
  { id: 'library', label: 'Library' },
  { id: 'premium', label: 'Premium' },
];

export const TopNav: React.FC<TopNavProps> = ({
  activeTab,
  onSelectTab,
  onToggleSidebar,
  user,
  authLoading,
  onSignIn,
  onSignOut,
  isPremiumActive = false,
  theme,
  onToggleTheme,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(event: MouseEvent) {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    }
    if (menuOpen) {
      document.addEventListener('mousedown', handleOutside);
    }
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [menuOpen]);

  const isIndigo = theme === 'midnight-indigo';

  return (
    <header className="h-14 sm:h-16 px-3 sm:px-4 md:px-6 flex items-center justify-between gap-2 sm:gap-4 md:gap-8 border-b border-[var(--border-hairline)] bg-[var(--bg-header)] backdrop-blur-md shrink-0 z-30 transition-colors duration-200">
      {/* Zone 1: Brand wordmark + sidebar toggle */}
      <div className="flex items-center gap-2 sm:gap-3 min-w-0">
        <motion.button
          type="button"
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.94 }}
          onClick={onToggleSidebar}
          aria-label="Toggle conversation sidebar"
          className="w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-[#E6E6E6] hover:text-white hover:bg-white/[0.06] transition-colors duration-200 shrink-0 cursor-pointer"
        >
          <PanelLeft className="w-[18px] h-[18px]" />
        </motion.button>
        <button
          type="button"
          onClick={() => onSelectTab('chat')}
          className="inline-flex items-center gap-2 sm:gap-2.5 min-w-0 text-[16px] sm:text-[18px] font-medium tracking-tight text-white whitespace-nowrap cursor-pointer group"
        >
          <BrandLogo size={26} className="shrink-0" />
          <span className="truncate transition-colors duration-200 group-hover:text-[var(--accent-secondary)]">
            Future Fuck AI
          </span>
        </button>
      </div>

      {/* Zone 2: navigation links with gliding spring underline */}
      <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6">
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative py-2 text-[14px] font-medium whitespace-nowrap shrink-0 transition-colors duration-200 cursor-pointer inline-flex items-center gap-1.5 ${
                active ? 'text-white' : 'text-[var(--text-subtle)] hover:text-[var(--text-secondary)]'
              }`}
            >
              <span>{item.label}</span>
              {item.id === 'premium' && isPremiumActive && (
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
              )}
              {active && (
                <motion.span
                  layoutId="topnav-active-indicator"
                  transition={{ type: 'spring', stiffness: 460, damping: 34 }}
                  className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-[var(--accent-primary)] rounded-full shadow-[0_0_10px_var(--accent-glow)]"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Theme Toggle + Premium + User Account */}
      <div className="flex items-center gap-2 shrink-0 relative" ref={menuRef}>
        <motion.button
          type="button"
          whileHover={{ scale: 1.04 }}
          whileTap={{ scale: 0.94 }}
          onClick={onToggleTheme}
          title={
            isIndigo
              ? 'Theme: Midnight Indigo (Switch to Deep Dark)'
              : 'Theme: Deep Dark (Switch to Midnight Indigo)'
          }
          aria-label={isIndigo ? 'Switch to Deep Dark theme' : 'Switch to Midnight Indigo theme'}
          className={`h-9 px-2.5 sm:px-3 rounded-full border text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            isIndigo
              ? 'bg-[var(--surface-high)] border-[var(--border-strong)] text-[var(--accent-secondary)] hover:text-white'
              : 'bg-[var(--surface-high)] border-[var(--border-hairline)] text-[var(--text-muted)] hover:text-white'
          }`}
        >
          {isIndigo ? <Sparkles className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          <span className="hidden lg:inline">{isIndigo ? 'Midnight Indigo' : 'Deep Dark'}</span>
        </motion.button>

        <button
          type="button"
          onClick={() => onSelectTab('premium')}
          className={`h-8 sm:h-9 px-3 sm:px-3.5 rounded-full text-[12px] sm:text-[13px] font-medium inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            isPremiumActive
              ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20'
              : 'bg-[var(--surface-high)] border-[var(--border-strong)] text-[var(--text-muted)] hover:text-white hover:border-white/25'
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              isPremiumActive ? 'bg-emerald-400 animate-pulse' : 'bg-[var(--accent-secondary)]'
            }`}
          />
          <span className="hidden sm:inline">{isPremiumActive ? 'Unlimited' : 'Premium'}</span>
        </button>

        {authLoading ? (
          <div className="h-9 w-20 rounded-full bg-white/[0.04] animate-pulse" />
        ) : user ? (
          <>
            <motion.button
              type="button"
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.97 }}
              onClick={() => setMenuOpen((prev) => !prev)}
              className="h-9 sm:h-10 pl-1.5 pr-3 sm:pr-3.5 rounded-full bg-[var(--surface-high)] hover:bg-white/[0.1] border border-[var(--border-strong)] flex items-center gap-2 text-[13px] sm:text-[14px] font-medium text-white transition-colors duration-200 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Account avatar'}
                  referrerPolicy="no-referrer"
                  className="w-6 h-6 sm:w-7 sm:h-7 rounded-full object-cover"
                />
              ) : (
                <span className="w-6 h-6 sm:w-7 sm:h-7 rounded-full bg-[var(--accent-primary)]/20 text-[var(--accent-secondary)] flex items-center justify-center">
                  <UserIcon className="w-3.5 h-3.5" />
                </span>
              )}
              <span className="max-w-[96px] sm:max-w-[120px] truncate">
                {user.displayName?.split(' ')[0] || 'Account'}
              </span>
            </motion.button>

            <AnimatePresence>
              {menuOpen && (
                <motion.div
                  initial={{ opacity: 0, y: -6, scale: 0.96 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: -6, scale: 0.96 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute right-0 top-12 w-64 rounded-[24px] bg-[var(--surface-card)] border border-[var(--border-strong)] p-3 shadow-[0_24px_60px_rgba(0,0,0,0.6)] z-50 origin-top-right"
                >
                  <div className="px-3 py-2 border-b border-[var(--border-hairline)] mb-1.5">
                    <p className="text-[14px] font-medium text-white truncate">
                      {user.displayName || 'Signed-in User'}
                    </p>
                    <p className="text-[12px] text-[var(--text-subtle)] truncate">{user.email}</p>
                    <p className="text-[11px] text-emerald-400/90 mt-1">Cloud Sync Active</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onSignOut();
                    }}
                    className="w-full h-10 px-3 rounded-full flex items-center gap-2.5 text-[14px] text-[var(--text-muted)] hover:text-white hover:bg-white/[0.06] transition-colors duration-150 cursor-pointer"
                  >
                    <LogOut className="w-4 h-4 text-[var(--text-subtle)]" />
                    <span>Sign out</span>
                  </button>
                </motion.div>
              )}
            </AnimatePresence>
          </>
        ) : (
          <motion.button
            type="button"
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.96 }}
            onClick={onSignIn}
            className="h-9 px-3.5 sm:px-4 rounded-full bg-[var(--accent-primary)] hover:bg-[var(--accent-hover)] text-[#F4F9FD] text-[12px] sm:text-[13px] font-medium inline-flex items-center gap-1.5 shadow-[0_0_16px_var(--accent-glow)] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <LogIn className="w-3.5 h-3.5" />
            <span>Sign in</span>
          </motion.button>
        )}
      </div>
    </header>
  );
};
