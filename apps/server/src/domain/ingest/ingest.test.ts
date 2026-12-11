import { expect, it } from 'vitest';
import { channelOf, kindOf } from './camerafile.js';

it('reads the gateway kinds an alarm and a pull bring', () => {
  expect(kindOf('event_clip')).toBe('clip');
  expect(kindOf('snapshot')).toBe('photo');
  expect(kindOf('clip')).toBe('clip');
  expect(kindOf('audio')).toBe('audio');
  expect(kindOf(undefined)).toBe('other');
});

it('takes the camera from a file named by type, not by terminal', () => {
  expect(channelOf('02_01_6505_00_1107352-20261202190941-00.mp4')).toBe(1);
  expect(channelOf('00_02_6505_03_1107352-20261202190941-00.jpg')).toBe(2);
  expect(channelOf('2081107352_01_6505_00_x.mp4')).toBeNull();
  expect(channelOf(null)).toBeNull();
});
