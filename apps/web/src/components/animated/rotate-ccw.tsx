import { motion } from 'motion/react';
import { BOX, glyph } from './glyph';

export const RotateCCWIcon = glyph('RotateCCWIcon', (controls, size) => (
  <motion.svg
    {...BOX}
    animate={controls}
    height={size}
    transition={{ type: 'spring', stiffness: 250, damping: 25 }}
    variants={{
      normal: { rotate: '0deg' },
      animate: { rotate: '-50deg' },
    }}
    width={size}
  >
    <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
    <path d="M3 3v5h5" />
  </motion.svg>
));
