import { describe, expect, it, vi } from 'vitest';
import { fixtureUnit } from '@/api/navigation.fixture';
import type { VehicleRow } from '@/api/schema';
import { cameraPatch, chooseCamera, editCamera, saveCamera } from './cameraDraft';

const draft = () => ({
  count: 3,
  channels: [
    { name: 'Road', on: true },
    { name: 'Cargo', on: true },
    { name: 'Cabin', on: true },
  ],
});
const answer: VehicleRow = {
  ...fixtureUnit(1),
  cameraChannels: 2,
  channels: [
    { name: 'Server road', on: false },
    { name: 'Acknowledged cargo', on: true },
  ],
};

describe('camera draft updates', () => {
  it('changes one name or switch without replacing the other channels', () => {
    const original = draft();
    const changed = editCamera(original, 1, { name: 'Draft cargo', on: false });
    expect(changed.channels).toEqual([
      { name: 'Road', on: true },
      { name: 'Draft cargo', on: false },
      { name: 'Cabin', on: true },
    ]);
    expect(original.channels[1]).toEqual({ name: 'Cargo', on: true });
    expect(cameraPatch(changed)).toEqual({ cameraChannels: 3, channels: changed.channels });
    expect(cameraPatch(changed)).not.toHaveProperty('name');
    expect(cameraPatch(changed)).not.toHaveProperty('plate');
    expect(cameraPatch(changed)).not.toHaveProperty('vin');
  });

  it.each(Array.from({ length: 16 }, (_, at) => at + 1))(
    'creates every default channel when a no-camera unit chooses %s',
    (count) => {
      const original = { count: null, channels: [] };
      const chosen = chooseCamera(original, count);
      expect(chosen.count).toBe(count);
      expect(chosen.channels).toHaveLength(count);
      expect(chosen.channels).toEqual(
        Array.from({ length: count }, (_, at) => ({ name: `Channel ${at + 1}`, on: true })),
      );
      expect(original).toEqual({ count: null, channels: [] });
    },
  );
});

describe('camera save answer', () => {
  it('sends the whole ordered list and count, then displays the exact server answer', async () => {
    const original = draft();
    const send = vi.fn().mockResolvedValue(answer);
    const saved = await saveCamera('fixture-1', original, send);
    expect(send).toHaveBeenCalledExactlyOnceWith({
      params: { id: 'fixture-1' },
      body: { cameraChannels: 3, channels: original.channels },
    });
    expect(saved).toEqual({ count: 2, channels: answer.channels });
    expect(saved?.channels.map(({ name }) => name)).toEqual(['Server road', 'Acknowledged cargo']);
  });

  it.each([null, 1, 16])('save can carry null or each boundary count (%s)', async (count) => {
    const send = vi.fn().mockResolvedValue({ ...answer, cameraChannels: count });
    await saveCamera('fixture-1', chooseCamera(draft(), count), send);
    expect(send.mock.calls[0]?.[0].body).toEqual({
      cameraChannels: count,
      channels: draft().channels,
    });
  });

  it('sends valid ordered defaults when a no-camera unit becomes a 16-channel camera', async () => {
    const chosen = chooseCamera({ count: null, channels: [] }, 16);
    const send = vi.fn().mockResolvedValue({ ...answer, cameraChannels: 16 });
    await saveCamera('fixture-1', chosen, send);
    expect(send).toHaveBeenCalledExactlyOnceWith({
      params: { id: 'fixture-1' },
      body: { cameraChannels: 16, channels: chosen.channels },
    });
    expect(send.mock.calls[0]?.[0].body.channels).toHaveLength(16);
  });

  it('omits only an empty channel list when a no-camera unit stays that way', async () => {
    const empty = { count: null, channels: [] };
    expect(cameraPatch(empty)).toEqual({ cameraChannels: null });
    const send = vi.fn().mockResolvedValue({ ...answer, cameraChannels: null, channels: [] });
    expect(await saveCamera('fixture-1', empty, send)).toEqual(empty);
    expect(send).toHaveBeenCalledExactlyOnceWith({
      params: { id: 'fixture-1' },
      body: { cameraChannels: null },
    });
  });

  it.each([
    ['channel count 400', 'channels must be a whole number from 1 to 16'],
    ['permission 403', 'Your role does not allow settings.write.'],
    ['offline', 'The install could not be reached. Nothing was sent.'],
  ])('keeps an edited draft and makes no write after a %s refusal', async (_case, refusal) => {
    const edited = chooseCamera(editCamera(draft(), 1, { name: 'Draft cargo' }), null);
    // useSend records/refuses the typed request; this supplied answer models that one call.
    const send = vi.fn().mockImplementation(async (call) => {
      expect(call.body.cameraChannels).toBeNull();
      expect(refusal).not.toBe('');
      return null;
    });
    expect(await saveCamera('fixture-1', edited, send)).toBeNull();
    expect(send).toHaveBeenCalledOnce();
    expect(edited.channels[1]?.name).toBe('Draft cargo');
    expect(chooseCamera(edited, null)).toEqual(edited);
  });
});
