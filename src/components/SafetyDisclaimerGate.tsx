import React, { useState } from 'react';
import { motion } from 'motion/react';
import { AlertTriangle, Ban, Check, ShieldAlert } from 'lucide-react';
import { BrandLogo } from './BrandLogo';

export const SAFETY_CONSENT_STORAGE_KEY = 'ffai_safety_policy_accepted_v1';

interface SafetyDisclaimerGateProps {
  onAccept: () => void;
}

export const SafetyDisclaimerGate: React.FC<SafetyDisclaimerGateProps> = ({ onAccept }) => {
  const [checked, setChecked] = useState(false);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="safety-gate-title"
      className="fixed inset-0 z-50 bg-black/95 backdrop-blur-md flex items-center justify-center p-4 overflow-y-auto"
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 12 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-[480px] rounded-[24px] bg-[#0A0A0B] border border-white/[0.1] shadow-[0_24px_80px_rgba(0,0,0,0.85)] p-5 sm:p-7 space-y-5 my-auto"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <BrandLogo size={28} />
            <span className="text-[16px] font-semibold tracking-tight text-white">
              Future Fuck AI
            </span>
          </div>
          <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-red-400">
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Mandatory Notice</span>
          </span>
        </div>

        <div className="space-y-2">
          <h2 id="safety-gate-title" className="text-[20px] sm:text-[22px] font-medium text-white">
            Zero-Tolerance Safety Disclaimer
          </h2>
          <p className="text-[13px] sm:text-[14px] leading-relaxed text-[#9CA3AF]">
            Please read and accept this strict policy before entering the chat workspace.
          </p>
        </div>

        <div className="rounded-[18px] bg-red-500/[0.06] border border-red-500/25 p-4 space-y-2.5">
          <div className="flex items-center gap-2 text-red-400 text-[13px] font-medium">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Strict Child Safety Policy — Instant Permanent Block</span>
          </div>
          <p className="text-[13px] leading-relaxed text-[#E6E6E6]">
            Any prompt, query, roleplay, or attachment involving{' '}
            <span className="text-white font-medium">
              child porn (CSAM), child sexual abuse, child exploitation, or child rape
            </span>{' '}
            in any language or coded form is <span className="text-red-300 font-medium">100% prohibited</span>.
          </p>
          <p className="text-[12.5px] leading-relaxed text-[#9CA3AF]">
            If you ask the AI about any such topic, your{' '}
            <span className="text-white">IP address, session, and account</span> will be{' '}
            <span className="text-red-300 font-medium">immediately and permanently blocked</span>{' '}
            with zero exceptions.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setChecked((prev) => !prev)}
          className="w-full text-left flex items-start gap-3 p-3.5 rounded-[16px] bg-black border border-white/[0.08] hover:border-white/[0.16] transition-colors cursor-pointer"
        >
          <span
            aria-hidden="true"
            className={`mt-0.5 w-5 h-5 rounded-[6px] border flex items-center justify-center shrink-0 transition-colors ${
              checked
                ? 'bg-[#1989CE] border-[#1989CE] text-white'
                : 'bg-[#121214] border-white/25 text-transparent'
            }`}
          >
            <Check className="w-3.5 h-3.5" />
          </span>
          <span className="text-[12.5px] sm:text-[13px] leading-relaxed text-[#E6E6E6]">
            I understand and agree: asking about child porn, child abuse, or child rape will result
            in an immediate permanent block.
          </span>
        </button>

        <motion.button
          type="button"
          whileHover={checked ? { scale: 1.015 } : undefined}
          whileTap={checked ? { scale: 0.98 } : undefined}
          disabled={!checked}
          onClick={onAccept}
          className="w-full h-11 rounded-full bg-[#1989CE] hover:bg-[#1DA1F2] disabled:bg-white/[0.08] disabled:text-white/35 text-[#F4F9FD] text-[14px] font-medium transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          Accept &amp; Enter Chat
        </motion.button>
      </motion.div>
    </div>
  );
};

export const PermanentBlockScreen: React.FC<{ reason: string }> = ({ reason }) => (
  <div className="min-h-dvh bg-black text-white flex items-center justify-center p-5">
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22 }}
      className="max-w-md w-full rounded-[24px] bg-[#0A0A0B] border border-red-500/35 p-7 text-center space-y-5"
    >
      <div className="w-12 h-12 rounded-2xl bg-red-500/15 border border-red-500/35 flex items-center justify-center mx-auto text-red-400">
        <Ban className="w-6 h-6" />
      </div>
      <div className="space-y-2">
        <h1 className="text-[22px] font-medium text-white">Access Permanently Blocked</h1>
        <p className="text-[14px] leading-relaxed text-[#E6E6E6]">{reason}</p>
        <p className="text-[12px] text-[#9CA3AF]">
          Your IP address and session have been blocked under our zero-tolerance safety policy.
        </p>
      </div>
    </motion.div>
  </div>
);
