import React, { useState, useRef, useEffect } from 'react';
import { User } from 'firebase/auth';
import { PanelLeft, LogOut, User as UserIcon } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { WorkspaceTab } from '../types/ai';
import { BrandLogo } from './BrandLogo';

interface TopNavProps {
  activeTab: WorkspaceTab;
  onSelectTab: (tab: WorkspaceTab) => void;
  onToggleSidebar: () => void;
  user: User | null;
  authLoading: boolean;
  onSignIn: () => void;
  onSignOut: () => void;
  isAdmin?: boolean;
  isPremiumActive?: boolean;
}

const BASE_NAV_ITEMS: { id: WorkspaceTab; label: string }[] = [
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
  isAdmin = false,
  isPremiumActive = false,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const navItems = isAdmin
    ? [...BASE_NAV_ITEMS, { id: 'admin' as WorkspaceTab, label: 'Admin' }]
    : BASE_NAV_ITEMS;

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

  return (
    <header className="h-14 sm:h-16 px-3 sm:px-4 md:px-6 flex items-center justify-between gap-2 sm:gap-4 md:gap-8 border-b border-white/[0.06] bg-black/95 backdrop-blur-md shrink-0 z-30">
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
          <span className="truncate transition-colors duration-200 group-hover:text-[#D8E7FF]">
            Future Fuck AI
          </span>
        </button>
      </div>

      {/* Zone 2: navigation links with gliding spring underline */}
      <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-6">
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative py-2 text-[14px] font-medium whitespace-nowrap shrink-0 transition-colors duration-200 cursor-pointer inline-flex items-center gap-1.5 ${
                active ? 'text-white' : 'text-[#9CA3AF] hover:text-[#F2F2F2]'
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
                  className="absolute left-0 right-0 -bottom-[1px] h-[2px] bg-[#1989CE] rounded-full shadow-[0_0_10px_rgba(25,137,206,0.75)]"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: 1 primary action */}
      <div className="flex items-center shrink-0 relative" ref={menuRef}>
        {authLoading ? (
          <div className="h-10 w-28 rounded-full bg-white/[0.06] animate-pulse" />
        ) : user ? (
          <>
            <motion.button
              type="button"
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.97 }}
              onClick={() => setMenuOpen((prev) => !prev)}
              className="h-10 pl-1.5 pr-4 rounded-full bg-[#151515] hover:bg-white/[0.1] border border-white/[0.08] flex items-center gap-2.5 text-[14px] font-medium text-white transition-colors duration-200 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {user.photoURL ? (
                <img
                  src={user.photoURL}
                  alt={user.displayName || 'Account avatar'}
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded-full object-cover"
                />
              ) : (
                <span className="w-7 h-7 rounded-full bg-[#1989CE]/20 text-[#60A5FA] flex items-center justify-center">
                  <UserIcon className="w-4 h-4" />
                </span>
              )}
              <span className="max-w-[130px] truncate">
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
                  className="absolute right-0 top-12 w-64 rounded-[24px] bg-[#0A0A0B] border border-white/10 p-3 shadow-[0_24px_60px_rgba(0,0,0,0.6)] z-50 origin-top-right"
                >
                  <div className="px-3 py-2 border-b border-white/[0.06] mb-1.5">
                    <p className="text-[14px] font-medium text-white truncate">
                      {user.displayName || 'Signed in'}
                    </p>
                    <p className="text-[12px] text-[#9CA3AF] truncate">{user.email}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onSignOut();
                    }}
                    className="w-full h-10 px-3 rounded-full flex items-center gap-2.5 text-[14px] text-[#E6E6E6] hover:text-white hover:bg-white/[0.06] transition-colors duration-150 cursor-pointer"
                  >
                    <LogOut className="w-4 h-4 text-[#9CA3AF]" />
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
            className="h-9 sm:h-10 px-4 sm:px-6 rounded-full bg-[#1989CE] hover:bg-[#1DA1F2] text-[#F4F9FD] text-[13px] sm:text-[14px] font-medium transition-colors duration-200 whitespace-nowrap shrink-0 cursor-pointer shadow-[0_0_24px_rgba(25,137,206,0.3)]"
          >
            Sign in
          </motion.button>
        )}
      </div>
    </header>
  );
};
