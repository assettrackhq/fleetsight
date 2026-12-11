// How the console answers back: the red line under a failed form, the receipt bubble after a
// write, and a photo over the page.
import type { Meta, StoryObj } from '@storybook/react-vite';
import { useState } from 'react';
import { say, sayWhile } from '@/api';
import { Button } from '@/components/ui/button';
import { Lightbox } from '@/components/ui/lightbox';
import { Problem, Receipt } from '@/components/ui/notice';
import { m } from '@/paraglide/messages.js';

const meta: Meta = { title: 'Kit/Feedback' };
export default meta;

export const Problems: StoryObj<{ error: string }> = {
  name: 'Problem',
  args: { error: m.common_error_unreachable() },
  render: ({ error }) => <Problem error={error || null} />,
};

/** A stand-in task in five even steps, for the bubble's progress bar. */
async function steps(step: (part: number) => void) {
  for (let i = 1; i <= 5; i++) {
    await new Promise((done) => setTimeout(done, 400));
    step(i / 5);
  }
}

export const Receipts: StoryObj<{ text: string }> = {
  name: 'Receipt',
  args: { text: m.common_receipt_saved() },
  render: ({ text }) => (
    <>
      <div className="flex gap-2">
        <Button variant="accent" onClick={() => say(text)}>
          {m.common_button_save()}
        </Button>
        <Button variant="outline" onClick={() => say(text, { undo: () => undefined })}>
          {m.common_button_undo()}
        </Button>
        <Button variant="outline" onClick={() => void sayWhile(text, steps)}>
          {m.common_button_download()}
        </Button>
      </div>
      <Receipt />
    </>
  ),
};

// A stand-in photo drawn inline, so the story needs nothing from the network.
const PHOTO = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720"><defs><linearGradient id="g" x2="0" y2="1"><stop offset="0" stop-color="#7aa7d9"/><stop offset=".6" stop-color="#c9d8e6"/><stop offset=".6" stop-color="#5b5f66"/><stop offset="1" stop-color="#3a3d42"/></linearGradient></defs><rect width="1280" height="720" fill="url(#g)"/><path d="M560 720 L640 432 L720 720Z" fill="#e8e8e8" opacity=".7"/></svg>',
)}`;

function LightboxDemo() {
  const [src, setSrc] = useState<string | null>(null);
  return (
    <>
      <button type="button" onClick={() => setSrc(PHOTO)} className="cursor-zoom-in">
        <img
          src={PHOTO}
          alt={m.common_term_photo()}
          className="w-64 rounded-md border border-border"
        />
      </button>
      <Lightbox src={src} alt={m.common_term_photo()} onClose={() => setSrc(null)} />
    </>
  );
}
export const Photo: StoryObj = { name: 'Lightbox', render: () => <LightboxDemo /> };
