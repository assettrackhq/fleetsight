import { motion } from 'motion/react';
import { BOX, glyph } from './glyph';

export const KeyIcon = glyph('KeyIcon', (controls, size) => (
  <motion.svg
    {...BOX}
    animate={controls}
    height={size}
    initial="normal"
    style={{ originX: 0.3, originY: 0.7 }}
    variants={{
      normal: {
        rotate: 0,
        transition: {
          type: 'spring',
          stiffness: 120,
          damping: 14,
          duration: 0.8,
        },
      },
      animate: {
        rotate: [-3, -33, -25, -28],
        transition: {
          duration: 0.6,
          times: [0, 0.6, 0.8, 1],
          ease: 'easeInOut',
        },
      },
    }}
    width={size}
  >
    <path d="m15.5 7.5 2.3 2.3a1 1 0 0 0 1.4 0l2.1-2.1a1 1 0 0 0 0-1.4L19 4" />
    <path d="m21 2-9.6 9.6" />
    <circle cx="7.5" cy="15.5" r="5.5" />
  </motion.svg>
));
