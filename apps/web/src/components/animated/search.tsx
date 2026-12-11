import { motion } from 'motion/react';
import { BOX, glyph } from './glyph';

export const SearchIcon = glyph('SearchIcon', (controls, size) => (
  <motion.svg
    {...BOX}
    animate={controls}
    height={size}
    transition={{
      duration: 1,
      bounce: 0.3,
    }}
    variants={{
      normal: { x: 0, y: 0 },
      animate: {
        x: [0, 0, -3, 0],
        y: [0, -4, 0, 0],
      },
    }}
    width={size}
  >
    <circle cx="11" cy="11" r="8" />
    <path d="m21 21-4.3-4.3" />
  </motion.svg>
));
