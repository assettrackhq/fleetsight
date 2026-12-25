import { PLAIN_MEASUREMENT } from '@routly/contract/plain';
import type { Invite, Me, User } from '@/api';

import { back, DAY, HOUR, MIN } from './time.js';

export const me: Me = {
  id: 'u1',
  email: 'alex@example.com',
  name: 'Alex Berg',
  firstName: 'Alex',
  lastName: 'Berg',
  role: 'owner',
  twoFactor: true,
  appearance: null,
  measurement: { ...PLAIN_MEASUREMENT },
  notifying: null,
  timezone: null,
  readerTimezone: 'America/New_York',
  organizationTimezone: 'America/New_York',
  limits: {
    shareDefaultDays: 7,
    shareMostDays: 30,
    pullLongestMinutes: 5,
    recordingLongestMinutes: 30,
    cardWatchMinutes: 10,
    liveTilesMost: 16,
    unitSpanDays: 31,
    mediaPageMost: 100,
    mailsLinks: false,
  },
};

export const users: User[] = [
  { ...me, lastSeenAt: back(2 * MIN), createdAt: back(400 * DAY) },
  {
    id: 'u2',
    email: 'sam@example.com',
    name: 'Sam Lind',
    role: 'operator',
    twoFactor: true,
    lastSeenAt: back(26 * MIN),
    createdAt: back(220 * DAY),
  },
  {
    id: 'u3',
    email: 'kim@example.com',
    name: 'Kim Ek',
    role: 'operator',
    twoFactor: false,
    lastSeenAt: back(5 * HOUR),
    createdAt: back(90 * DAY),
  },
  {
    id: 'u4',
    email: 'claims@example.com',
    name: 'Example Insurance',
    role: 'viewer',
    twoFactor: false,
    lastSeenAt: back(9 * DAY),
    createdAt: back(40 * DAY),
  },
];

export const invites: Invite[] = [
  {
    id: 'i1',
    email: 'robin@example.com',
    role: 'operator',
    link: null,
    invitedBy: 'Alex Berg',
    createdAt: back(2 * DAY),
    expiresAt: back(-5 * DAY),
  },
];
