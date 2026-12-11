import type { Variants } from 'motion/react';
import { motion } from 'motion/react';
import { BOX, glyph } from './glyph';

const PATH_VARIANTS: Variants = {
  normal: { opacity: 1 },
  animate: (i: number) => ({
    opacity: [0, 1],
    transition: { delay: i * 0.15, duration: 0.2 },
  }),
};

export const GalleryThumbnailsIcon = glyph('GalleryThumbnailsIcon', (controls, size) => (
  <svg {...BOX} height={size} width={size}>
    <rect height="14" rx="2" width="18" x="3" y="3" />
    {['M4 21h1', 'M9 21h1', 'M14 21h1', 'M19 21h1'].map((d, index) => (
      <motion.path animate={controls} custom={index + 1} d={d} key={d} variants={PATH_VARIANTS} />
    ))}
  </svg>
));
