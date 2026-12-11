import type { Transition } from 'motion/react';
import { motion } from 'motion/react';
import { BOX, glyph } from './glyph';

const DEFAULT_TRANSITION: Transition = {
  type: 'spring',
  stiffness: 160,
  damping: 17,
  mass: 1,
};

export const GaugeIcon = glyph('GaugeIcon', (controls, size) => (
  <svg {...BOX} height={size} width={size}>
    <motion.path
      animate={controls}
      d="m12 14 4-4"
      transition={DEFAULT_TRANSITION}
      variants={{
        animate: { translateX: 0.5, translateY: 3, rotate: 72 },
        normal: {
          translateX: 0,
          rotate: 0,
          translateY: 0,
        },
      }}
    />
    <path d="M3.34 19a10 10 0 1 1 17.32 0" />
  </svg>
));
