// The footage behind a demo alarm: one of two twenty-second placeholders, road or cabin, marked
// DEMO FOOTAGE so nobody mistakes them for a camera's. Made with ffmpeg from flat shapes, so the
// stand carries no recording of anybody.

import { readFile } from 'node:fs/promises';
import type { IngestMedia } from '@fleetsight-core/contract';
import { media as storage } from '../ports/index.js';

/// How long both files run, so a clip's row says what its file holds.
export const CLIP_MS = 20_000;

const files = new Map<string, Promise<Buffer>>();
const footage = (name: 'road' | 'cabin'): Promise<Buffer> => {
  let file = files.get(name);
  if (!file) {
    file = readFile(new URL(`./clips/${name}.mp4`, import.meta.url));
    files.set(name, file);
  }
  return file;
};

/// Channel one faces the road and the rest the cab, as on the stand's cameras. Each clip gets its
/// own copy: retention deletes a clip's file with its row, which would take a shared one from all.
export async function writeClips(clips: IngestMedia[]): Promise<IngestMedia[]> {
  return Promise.all(
    clips.map(async (clip) => {
      const bytes = await footage(clip.channel === 1 ? 'road' : 'cabin');
      await storage().write(clip.storageKey, bytes);
      return { ...clip, sizeBytes: bytes.length };
    }),
  );
}
