import React from 'react';
import { motion } from 'motion/react';

interface BrandLogoProps {
  size?: number;
  className?: string;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 28, className = '' }) => {
  return (
    <motion.svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      fill="none"
      aria-hidden="true"
      whileHover={{ scale: 1.07, rotate: -3 }}
      whileTap={{ scale: 0.95 }}
      transition={{ type: 'spring', stiffness: 420, damping: 24 }}
      className={className}
    >
      <defs>
        <linearGradient id="nav-ff-bg" x1="16" y1="8" x2="112" y2="120" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#141417" />
          <stop offset="100%" stopColor="#050506" />
        </linearGradient>
        <linearGradient id="nav-ff-blue" x1="28" y1="24" x2="104" y2="104" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#D8E7FF" />
          <stop offset="42%" stopColor="#60A5FA" />
          <stop offset="100%" stopColor="#1989CE" />
        </linearGradient>
        <linearGradient id="nav-ff-edge" x1="0" y1="0" x2="128" y2="128" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.24" />
          <stop offset="50%" stopColor="#60A5FA" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0.06" />
        </linearGradient>
      </defs>
      <rect
        x="6"
        y="6"
        width="116"
        height="116"
        rx="28"
        fill="url(#nav-ff-bg)"
        stroke="url(#nav-ff-edge)"
        strokeWidth="3"
      />
      <motion.circle
        cx="64"
        cy="64"
        r="38"
        fill="#1989CE"
        initial={{ fillOpacity: 0.11 }}
        animate={{ fillOpacity: [0.1, 0.18, 0.1] }}
        transition={{ duration: 4.5, repeat: Infinity, ease: 'easeInOut' }}
      />
      <path d="M36 34H92L82 48H52V59H78L69 72H52V94H36V34Z" fill="url(#nav-ff-blue)" />
      <path d="M66 78H88L77 94H58L66 78Z" fill="#FFFFFF" fillOpacity="0.94" />
      <motion.path
        d="M89 34H97L91 48H83L89 34Z"
        fill="#60A5FA"
        animate={{ opacity: [0.85, 1, 0.85] }}
        transition={{ duration: 2.8, repeat: Infinity, ease: 'easeInOut' }}
      />
    </motion.svg>
  );
};
