import type { Variants } from 'motion/react';
import { motion } from 'motion/react';
import { BOX, glyph } from './glyph';

const VARIANTS: Variants = {
  normal: {
    pathLength: 1,
    opacity: 1,
  },
  animate: {
    pathLength: [0, 1],
    opacity: [0, 1],
    transition: {
      delay: 0.15,
      duration: 0.3,
      opacity: { delay: 0.1 },
    },
  },
};

export const FileChartLineIcon = glyph('FileChartLineIcon', (controls, size) => (
  <svg {...BOX} height={size} width={size}>
    <path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z" />
    <path d="M14 2v4a2 2 0 0 0 2 2h4" />
    <motion.path animate={controls} d="m8 17 2.5-2.5 2 2L16 13" variants={VARIANTS} />
  </svg>
));
