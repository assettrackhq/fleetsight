import type { Variants } from 'motion/react';
import { motion } from 'motion/react';
import { BOX, EASE, glyph } from './glyph';

/** Each shape hops in turn, triangle, square, circle, and lands where it was. */
const hop = (delay: number): Variants => ({
  normal: { y: 0, scale: 1 },
  animate: {
    y: [0, -2.5, 0],
    scale: [1, 1.08, 1],
    transition: { duration: 0.45, delay, ease: EASE },
  },
});

const TRIANGLE = hop(0);
const SQUARE = hop(0.12);
const CIRCLE = hop(0.24);

export const ShapesIcon = glyph('ShapesIcon', (controls, size) => (
  <svg {...BOX} height={size} width={size}>
    <motion.path
      animate={controls}
      d="M8.3 10a.7.7 0 0 1-.626-1.079L11.4 3a.7.7 0 0 1 1.198-.043L16.3 8.9a.7.7 0 0 1-.572 1.1Z"
      initial="normal"
      style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
      variants={TRIANGLE}
    />
    <motion.rect
      animate={controls}
      height="7"
      initial="normal"
      rx="1"
      style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
      variants={SQUARE}
      width="7"
      x="3"
      y="14"
    />
    <motion.circle
      animate={controls}
      cx="17.5"
      cy="17.5"
      initial="normal"
      r="3.5"
      style={{ transformBox: 'fill-box', transformOrigin: 'center' }}
      variants={CIRCLE}
    />
  </svg>
));
