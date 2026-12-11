// A clip or a screen handed to somebody with no account: a long token, a password shown once,
// an end date. The password is stored the way a person's is: a share is an account for one thing.

export {
  clipFile,
  clipLinkOrg,
  linkIds,
  listClipLinks,
  liveClipLink,
  openClipLink,
  revokeClipLink,
  type SharedClip,
  shareClip,
  sharedSeries,
} from './clip.js';
export { granted, passwordFits, shareRefusal, watchGrant } from './common.js';
export {
  countScreenOpen,
  listScreenLinks,
  liveScreenLink,
  MODES,
  type Mode,
  revokeScreenLink,
  type SharedScreen,
  screenLink,
  screenLinkOrg,
  shareScreen,
} from './screen.js';
