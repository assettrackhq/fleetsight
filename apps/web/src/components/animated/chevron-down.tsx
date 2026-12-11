import type { Transition } from 'motion/react';
import { motion } from 'motion/react';
import { BOX, glyph } from './glyph';

const DEFAULT_TRANSITION: Transition = {
  times: [0, 0.4, 1],
  duration: 0.5,
};

export const ChevronDownIcon = glyph('ChevronDownIcon', (controls, size) => (
  <svg {...BOX} height={size} width={size}>
    <motion.path
      animate={controls}
      d="m6 9 6 6 6-6"
      transition={DEFAULT_TRANSITION}
      variants={{
        normal: { y: 0 },
        animate: { y: [0, 2, 0] },
      }}
    />
  </svg>
));
