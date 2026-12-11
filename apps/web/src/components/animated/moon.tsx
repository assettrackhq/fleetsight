import type { Transition, Variants } from 'motion/react';
import { motion } from 'motion/react';
import { BOX, glyph } from './glyph';

const SVG_VARIANTS: Variants = {
  normal: {
    rotate: 0,
  },
  animate: {
    rotate: [0, -10, 10, -5, 5, 0],
  },
};

const SVG_TRANSITION: Transition = {
  duration: 1.2,
  ease: 'easeInOut',
};

export const MoonIcon = glyph('MoonIcon', (controls, size) => (
  <motion.svg
    {...BOX}
    animate={controls}
    height={size}
    transition={SVG_TRANSITION}
    variants={SVG_VARIANTS}
    width={size}
  >
    <path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z" />
  </motion.svg>
));
