# mobile/DESIGN.md

How the phone client looks and moves, and why. `SPEC.md` says what the app is for; this file says
what a screen is allowed to look like. Every rule here is either the console's own or Apple's, and
where the two disagree the reason is written down.

## 1. What is taken from the console, and what is not

`apps/web/src/styles/theme.css` describes the console's colour. The phone does not convert it:
`src/theme/tokens.ts` is Apple's own system palette — systemBackground, secondarySystemBackground,
label, separator, systemBlue, systemGreen, systemOrange, systemRed, systemGray — because a phone
screen that is one shade off the Settings app next to it reads as a web page in a frame. What the
two installs still share is the meaning of a colour, not its hex:

| Taken                                       | Left behind                        | Why                                                                                                                 |
| ------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| What each tone means (danger, success, …)   | The oklch values themselves        | A tone table shared, an appearance each: the phone's greens are the phone's.                                        |
| One radius for everything square-ish (12)   | The console's `0.75rem` arithmetic | A phone has no root font size to scale from.                                                                        |
| Tabular figures for every time and distance | —                                  | A column of numbers that does not line up cannot be read down.                                                      |
| Signal tints at a twelfth (`tint()`, `1f`)  | —                                  | The same pill in both places.                                                                                       |
| Reduced motion honoured                     | the CSS media query                | Nothing here animates on its own; the system transitions read the setting themselves.                               |
| —                                           | The card border                    | iOS has a content inset: the edge of the card _is_ the border. A bordered card inside an inset reads as two frames. |
| —                                           | The console's type ramp            | iOS has its own, below, and Dynamic Type is not a web concern.                                                      |
| —                                           | Hover states                       | There is no pointer. A press fills; it does not fade.                                                               |

## 2. Type

`src/theme/type.ts` is the iOS text scale, and no screen writes a font size. Each role carries its
line height, its weight, and the Dynamic Type step past which it would break its own layout.

| Role              | Size / line | Where                                             |
| ----------------- | ----------- | ------------------------------------------------- |
| `large` 34        | 41          | the sign-in title, and large-title headers        |
| `title2` 22       | 28          | a screen's own heading                            |
| `headline` 17/600 | 22          | a button's label                                  |
| `body` 17         | 22          | a row's title, a field's content                  |
| `callout` 16      | 21          | prose that is not a row                           |
| `subhead` 15      | 20          | a figure on a row's trailing edge, an empty state |
| `footnote` 13     | 18          | a row's second line, a timestamp                  |
| `section` 13      | 18          | a group's quiet heading                           |
| `caption` 12      | 16          | a pill, a map label                               |

Every role carries Apple's own tracking, which is negative and grows tighter as the text grows
(`body` −0.43, `large` −0.7). It is the one number that decides whether San Francisco reads as the
system font or as a web font set in it, and no screen may override it.

`maxFontSizeMultiplier` runs from 1.2 on `large` to 2 on `body`: the biggest text has the least room
to grow, the smallest the most, which is what keeps a row legible at the largest accessibility step
without the title pushing the content off the screen.

## 3. Spacing

`SPACE` is 4 / 8 / 12 / 16 / 24 / 32 — one scale, no number in between. `GUTTER` is 16, the margin
iOS keeps between content and the edge of a phone, and it is the same number a row pads itself by
and a separator is inset by, so the text of every row on every screen starts on one line.

`TOUCH` is 44: the smallest square a finger is given. Every row, button and field is at least that
tall. A chip is painted 32 tall, because a row of 44-tall pills reads as a row of buttons, and
grown back to 44 with `hitSlop` — the guideline is about the target, not the paint.

Groups are separated by `SPACE.xl` (24). Inside a group there is no gap: the hairline is the gap.

## 4. The shape of the app

A native `UITabBar`, through `expo-router/native-tabs`, keeps its four existing triggers in order and adds **More** fifth:

```
(fleet)   car / car.fill         → /       → /unit/[id] → /unit/[id]/track
(queue)   bell / bell.fill      → /events → /event/[id]
(find)    magnifyingglass      → /find
(videos)  video / video.fill   → /videos → /media/[id]
(more)    ellipsis / ellipsis.circle → /more/drivers · /more/tacho · /more/account
```

`src/navigation/routes.ts` owns each canonical path, its physical route file and its accepted parameters. The `/drivers`, `/tacho` and `/account` Fleet URLs remain declared aliases; they do not become extra tabs. A cold link's Back replaces its detail with the owning tab, while ordinary pushes pop their own stack. Track links carry a local `YYYY-MM-DD` day; live links carry the selected camera channel. An omitted or invalid selection falls back to today or the first available channel. Unrouted links show a way home, never a bare unknown screen.

Each tab is a group with its own `Stack`, so each keeps its own history: coming back to Events from
Fleet returns to the card that was open, which is what a tab bar promises. The badge on Events is
the count of cards still at `review=new`, read from the same route the queue reads, so the number on
the tab and the number of rows under it cannot disagree.

Every glyph in the app is an SF Symbol through `expo-symbols`, and nothing is drawn by hand: the
symbols carry the system's weight, its optical sizes and whatever Apple changes about them next
release. `src/ui/icon.tsx` holds the three shapes they are used in — `Icon`, the `Chevron` a row
discloses with and the `Badge` square a Settings row leads with. Which symbol stands for which status or event lives with the status table in
`src/domain/meta.ts`, not in a screen.

A control floating over a map is `Glass` (`src/ui/glass.tsx`): Liquid Glass where the phone has it,
the blur it replaced where it does not. Every square-ish surface sets `borderCurve: 'continuous'`,
because a circular corner is the one detail that gives a hand-built screen away.

Over video and on a map's dots the colour does not follow the phone's appearance: a white label on
footage stays white in light mode. `FIXED` in `src/theme/tokens.ts` holds that ink, its dimmed
form, the black behind a stream and the grey of a still frame, so no screen writes a hex for them.

### Why list screens have large titles

A large title is a gesture: it collapses as content scrolls up, and the collapse is the signal that
you are inside a list. Events, Find, Videos and More use one. Fleet's top is a map, which does not scroll, so a large title over it would collapse without moving its own header. Detail screens inherit their stack's normal title.

## 5. Transitions, and what moves

iOS does the navigation animations, and the app changes none of them: a push slides from the
trailing edge and the back gesture is the edge swipe. The edge swipe is kept rather than
`fullScreenGestureEnabled` because the unit and event screens hold maps that pan horizontally, and
a full-screen back gesture would take every pan away from them.

Beyond that the app animates nothing of its own. A poll lands every fifteen seconds, and a list
that re-animated on each would be a list that never sits still; a map moves only when a person pans
it or asks it to fit. Reduce Motion therefore needs no code here: the transitions that move are the
system's, and they read the setting themselves.

## 6. Feedback

Haptics, through `expo-haptics` behind `src/lib/feel.ts`, and each call swallows its own refusal so
a phone with the Taptic Engine turned off is never a phone with a crash:

|           | When                                          |
| --------- | --------------------------------------------- |
| `select`  | a row opens a screen, a chip is chosen        |
| `tap`     | pull-to-refresh begins, an action sheet opens |
| `done`    | a card's review state was written             |
| `refused` | the install refused a write, or a sign-in     |

Pull-to-refresh is on both lists, through `usePull`, which ends the spin on an answer **or** a
refusal — a control left turning over an error is the one state a person cannot get out of.

The Events queue pages by reaching the end of the list, half a screen ahead, instead of an
"Older cards" button: a thumb already scrolling is the request.

## 7. Choices, and destructive ones

Four review states are one too many for a row of chips on a phone. The card's state is a row that
says where it stands and opens an `ActionSheetIOS` naming the other three — a sheet arrives where
the thumb already is, and its message line repeats the state the card is in now so the choice is
never made blind.

Sign-out is the same sheet, reached from **More → Account**, with the row marked
destructive so iOS draws it red and puts it apart from what can be undone. It is no longer a red
word in a header, where a single mis-tap signs a reviewer out of their install.

## 8. Accessibility

- No status is told by colour alone: a pill carries its word and its symbol, because a tint says
  nothing to a reader who cannot see it and nothing at all to VoiceOver.
- A group's heading is an `accessibilityRole="header"`, so VoiceOver can jump between them.
- Buttons report `disabled` and `busy`; chips report `selected`.
- Fields name themselves and ask the Keychain for the right thing: `URL`, `username`, `password`,
  `oneTimeCode`. A reviewer signs in with Face ID and types nothing.
- The chevron is hidden from the accessibility tree: it says nothing a row's own role does not.
- Dynamic Type is honoured to each role's own ceiling (§2). **Reduce Motion** has nothing of the
  app's to stop (§5).

## 9. The rules a screen may not break

1. No screen writes a colour, a font size or a radius. Tokens, `TYPE`, `RADIUS`.
2. No screen writes a word for a status: `src/domain/meta.ts` decides the label and the tone.
3. A row that opens something shows a chevron. A row that only reports does not.
4. A list of figures is a `Group` of `ListRow`s, never a hand-rolled label-and-value line.
5. A number an install might want different belongs in `src/config/limits.ts`.
6. A detail screen is a `Page`. A section that is not a `Group` sits in an `Inset`, a map or a
   picture among the sections is a `Frame`, and a refusal between sections is `Refusal inset`.
