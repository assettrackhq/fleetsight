// What every pushed screen in this app agrees on. The native stack is the transition: a push
// slides in from the trailing edge, a pop follows the thumb back from the left edge, and the
// header crossfades its title. None of that is written here, because none of it should be —
// writing a transition by hand is how an app stops matching the phone it runs on.
import type { Palette } from '@/theme';

/**
 * The navigation bar is left to the system: iOS draws it translucent over whatever scrolls under
 * it, and a colour written here would replace that with a flat panel. Only the two things the
 * system cannot know are set — which colour this app's own actions are, and what the page under
 * the content is.
 *
 * The tint is the colour of a tappable thing, and iOS gives the title the tint unless it is told
 * otherwise: both titles are therefore named back to the label colour, because a title nobody can
 * tap should not be wearing the colour of the ones they can.
 *
 * The back gesture stays the edge one on purpose: the maps on these screens pan horizontally, and
 * a full-screen back swipe would take every pan away from them.
 */
export const stackLook = (c: Palette) => ({
  headerTintColor: c.accent,
  headerTitleStyle: { color: c.foreground },
  headerLargeTitleStyle: { color: c.foreground },
  contentStyle: { backgroundColor: c.background },
});
