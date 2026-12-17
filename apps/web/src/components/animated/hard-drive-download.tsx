import type { Variants } from 'motion/react';
import { motion } from 'motion/react';
import { BOX, glyph } from './glyph';

const ARROW_VARIANTS: Variants = {
  normal: { y: -1 },
  animate: {
    y: 0,
    transition: {
      type: 'spring',
      stiffness: 200,
      damping: 10,
      mass: 1,
    },
  },
};

export const HardDriveDownloadIcon = glyph('HardDriveDownloadIcon', (controls, size) => (
  <svg {...BOX} height={size} width={size}>
    <rect height="8" rx="2" width="20" x="2" y="14" />
    <path d="M6 18h.01" />
    <path d="M10 18h.01" />
    <motion.g animate={controls} initial="normal" variants={ARROW_VARIANTS}>
      <path d="M12 2v8" />
      <path d="m16 6-4 4-4-4" />
    </motion.g>
  </svg>
));
