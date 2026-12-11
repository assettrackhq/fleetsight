import { motion } from 'motion/react';
import { BOX, glyph } from './glyph';

export const PlusIcon = glyph('PlusIcon', (controls, size) => (
  <motion.svg
    {...BOX}
    animate={controls}
    height={size}
    transition={{ type: 'spring', stiffness: 100, damping: 15 }}
    variants={{
      normal: {
        rotate: 0,
      },
      animate: {
        rotate: 180,
      },
    }}
    width={size}
  >
    <path d="M5 12h14" />
    <path d="M12 5v14" />
  </motion.svg>
));
