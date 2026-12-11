import type { Variants } from 'motion/react';
import { motion } from 'motion/react';
import { BOX, EASE, glyph } from './glyph';

const HAND_VARIANTS: Variants = {
  normal: {
    rotate: 0,
    originX: '0%',
    originY: '100%',
    transition: {
      duration: 0.6,
      ease: EASE,
    },
  },
  animate: {
    rotate: 300,
    originX: '0%',
    originY: '100%',
    transition: {
      delay: 0.1,
      duration: 0.6,
      ease: EASE,
    },
  },
};

const BUTTON_VARIANTS: Variants = {
  normal: {
    scale: 1,
    y: 0,
  },
  animate: {
    scale: [0.9, 1],
    y: [0, 1, 0],
    transition: {
      duration: 0.3,
      ease: EASE,
    },
  },
};

export const TimerIcon = glyph('TimerIcon', (controls, size) => (
  <svg {...BOX} height={size} width={size}>
    <motion.line animate={controls} variants={BUTTON_VARIANTS} x1="10" x2="14" y1="2" y2="2" />
    <motion.line
      animate={controls}
      initial="normal"
      variants={HAND_VARIANTS}
      x1="12"
      x2="15"
      y1="14"
      y2="11"
    />
    <circle cx="12" cy="14" r="8" />
  </svg>
));
