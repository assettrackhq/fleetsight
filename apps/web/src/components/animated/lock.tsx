import { motion } from 'motion/react';
import { BOX, EASE, glyph } from './glyph';

export const LockIcon = glyph('LockIcon', (controls, size) => (
  <motion.svg
    {...BOX}
    animate={controls}
    height={size}
    initial="normal"
    transition={{
      duration: 1,
      ease: EASE,
    }}
    variants={{
      normal: {
        rotate: 0,
        scale: 1,
      },
      animate: {
        rotate: [-3, 1, -2, 0],
        scale: [0.95, 1.05, 0.98, 1],
      },
    }}
    width={size}
  >
    <rect height="11" rx="2" ry="2" width="18" x="3" y="11" />
    <motion.path
      animate={controls}
      d="M7 11V7a5 5 0 0 1 10 0v4"
      initial="normal"
      transition={{
        duration: 0.3,
        ease: EASE,
      }}
      variants={{
        normal: {
          pathLength: 1,
        },
        animate: {
          pathLength: 0.7,
        },
      }}
    />
  </motion.svg>
));
