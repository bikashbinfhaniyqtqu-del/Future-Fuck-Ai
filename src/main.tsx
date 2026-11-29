import React from 'react';
import { createRoot } from 'react-dom/client';
import { ShieldAlert, Mail } from 'lucide-react';
import App from './App.tsx';
import './index.css';
import {
  OWNER_EMAIL,
  OWNER_NAME,
  announceProprietaryOwnership,
  verifyDeploymentOrigin,
} from './utils/antiClone.ts';

const UnauthorizedCloneScreen: React.FC<{ reason?: 'domain' | 'iframe' }> = ({ reason }) => (
  <div className="min-h-dvh bg-black text-white flex items-center justify-center p-6">
    <div className="max-w-md w-full rounded-[24px] bg-[#0A0A0B] border border-white/10 p-7 text-center space-y-5">
      <div className="w-12 h-12 rounded-2xl bg-[#1989CE]/15 border border-[#1989CE]/40 flex items-center justify-center mx-auto text-[#60A5FA]">
        <ShieldAlert className="w-6 h-6" />
      </div>
      <div className="space-y-2">
        <h1 className="text-[22px] font-medium text-white">Unauthorized Clone Blocked</h1>
        <p className="text-[14px] leading-relaxed text-[#9CA3AF]">
          {reason === 'iframe'
            ? 'Embedding or mirroring Future Fuck AI on an unauthorized origin is strictly prohibited.'
            : 'This copy of Future Fuck AI is running on an unauthorized domain.'}{' '}
          All source code, UI, and assets belong exclusively to{' '}
          <span className="text-white font-medium">{OWNER_NAME}</span>.
        </p>
      </div>
      <div className="rounded-[16px] bg-black border border-white/[0.08] p-4 text-[13px] text-[#E6E6E6] space-y-1.5">
        <p className="text-[#9CA3AF]">Want permission to clone or deploy?</p>
        <a
          href={`mailto:${OWNER_EMAIL}?subject=Future%20Fuck%20AI%20-%20Permission%20Request`}
          className="inline-flex items-center gap-2 text-[#60A5FA] hover:text-white font-medium transition-colors"
        >
          <Mail className="w-4 h-4" />
          <span>{OWNER_EMAIL}</span>
        </a>
      </div>
    </div>
  </div>
);

announceProprietaryOwnership();
const originCheck = verifyDeploymentOrigin();

createRoot(document.getElementById('root')!).render(
  originCheck.authorized ? <App /> : <UnauthorizedCloneScreen reason={originCheck.reason} />
);
