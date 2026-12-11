import type { Variants } from 'motion/react';
import { motion } from 'motion/react';
import { BOX, type Controls, glyph } from './glyph';

const TRUCK_VARIANTS: Variants = {
  normal: { x: 0, y: 0 },
  animate: {
    y: [0, -1, 0, -0.5, 0],
    transition: {
      duration: 0.4,
      ease: 'easeInOut',
      repeat: Number.POSITIVE_INFINITY,
      repeatType: 'loop',
    },
  },
};

const WHEEL_VARIANTS: Variants = {
  normal: { rotate: 0 },
  animate: {
    rotate: 360,
    transition: {
      duration: 0.5,
      ease: 'linear',
      repeat: Number.POSITIVE_INFINITY,
    },
  },
};

const SPEED_LINE_VARIANTS: Variants = {
  normal: {
    opacity: 0,
    x: 0,
    scaleX: 0,
  },
  animate: (custom: number) => ({
    opacity: [0, 0.7, 0.5, 0],
    x: [0, -4, -10, -16],
    scaleX: [0.2, 1, 0.8, 0.3],
    transition: {
      duration: 0.5,
      ease: 'easeOut',
      repeat: Number.POSITIVE_INFINITY,
      delay: custom * 0.08,
      times: [0, 0.2, 0.6, 1],
    },
  }),
};

const SPEED_LINES = [
  { y: 8, width: 5, x: 0 },
  { y: 11, width: 7, x: -1 },
  { y: 14, width: 4, x: 0 },
];

/** Both wheels bounce with the body and spin on their own centre, so they nest two groups. */
function Wheel({ controls, cx }: { controls: Controls; cx: number }) {
  return (
    <motion.g animate={controls} initial="normal" variants={TRUCK_VARIANTS}>
      <motion.g
        animate={controls}
        initial="normal"
        style={{ transformOrigin: `${cx}px 18px` }}
        variants={WHEEL_VARIANTS}
      >
        <circle cx={cx} cy="18" r="2" />
        <line strokeWidth="1.5" x1={cx} x2={cx} y1="16.5" y2="19.5" />
        <line strokeWidth="1.5" x1={cx - 1.5} x2={cx + 1.5} y1="18" y2="18" />
      </motion.g>
    </motion.g>
  );
}

export const TruckIcon = glyph('TruckIcon', (controls, size) => (
  <svg {...BOX} className="overflow-visible" height={size} width={size}>
    {SPEED_LINES.map((line, i) => (
      <motion.line
        key={line.y}
        animate={controls}
        custom={i}
        initial="normal"
        strokeLinecap="round"
        strokeWidth="2"
        variants={SPEED_LINE_VARIANTS}
        x1={line.x}
        x2={line.x + line.width}
        y1={line.y}
        y2={line.y}
      />
    ))}

    <motion.g animate={controls} initial="normal" variants={TRUCK_VARIANTS}>
      <path d="M14 18V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v11a1 1 0 0 0 1 1h2" />
      <path d="M15 18H9" />
      <path d="M19 18h2a1 1 0 0 0 1-1v-3.65a1 1 0 0 0-.22-.624l-3.48-4.35A1 1 0 0 0 17.52 8H14" />
    </motion.g>

    <Wheel controls={controls} cx={7} />
    <Wheel controls={controls} cx={17} />
  </svg>
));
