import type { Variants } from 'motion/react';
import { motion } from 'motion/react';
import { BOX, glyph } from './glyph';

const VARIANTS: Variants = {
  normal: {
    opacity: 1,
    transition: {
      duration: 0.4,
    },
  },
  fadeOut: {
    opacity: 0,
    transition: { duration: 0.3 },
  },
  fadeIn: (i: number) => ({
    opacity: 1,
    transition: {
      type: 'spring',
      stiffness: 300,
      damping: 20,
      delay: i * 0.1,
    },
  }),
};

const WAVES = [
  { custom: 1, d: 'M4.9 16.1C1 12.2 1 5.8 4.9 1.9' },
  { custom: 0, d: 'M7.8 4.7a6.14 6.14 0 0 0-.8 7.5' },
] as const;

export const RadioTowerIcon = glyph(
  'RadioTowerIcon',
  (controls, size) => (
    <svg {...BOX} height={size} width={size}>
      {WAVES.map((wave) => (
        <motion.path
          key={wave.d}
          animate={controls}
          custom={wave.custom}
          d={wave.d}
          initial={{ opacity: 1 }}
          variants={VARIANTS}
        />
      ))}
      <circle cx="12" cy="9" r="2" />
      <motion.path
        animate={controls}
        custom={0}
        d="M16.2 4.8c2 2 2.26 5.11.8 7.47"
        initial={{ opacity: 1 }}
        variants={VARIANTS}
      />
      <motion.path
        animate={controls}
        custom={1}
        d="M19.1 1.9a9.96 9.96 0 0 1 0 14.1"
        initial={{ opacity: 1 }}
        variants={VARIANTS}
      />
      <path d="M9.5 18h5" />
      <path d="m8 22 4-11 4 11" />
    </svg>
  ),
  // The waves fade out together, then back in one after another, so the ring reads as a pulse.
  async (controls) => {
    await controls.start('fadeOut');
    controls.start('fadeIn');
  },
);
