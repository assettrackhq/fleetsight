# apps/web/DESIGN.md

What a screen of the console may look like, as rules a reviewer can check against the code.
`docs/03-console.md` says what each screen is for; `mobile/DESIGN.md` does the same job for the
phone. Every rule below is either held by a test (named beside it), carried by a component in
`src/components`, or a judgement that only this file holds.

## 1. Who reads a screen, and for what

A fleet manager or a dispatcher at a desk, with the console open all day, and the same person in
the yard on a phone. Their hardest job is finding one incident from a place and a vague time, then
the clip around it. So a screen is a working tool, not a landing page:

- The data comes first. A screen opens on the fleet, the list or the record, not on a greeting,
  a hero, a summary of features or an explanation of the screen.
- Dense, aligned and quiet, as in the reference dashboard (demo.routly.app): grey page, white
  cards, near-black primary, one accent, five signal hues. Our navigation is our own.
- A view is a link: filters, selection and tabs live in the URL (`lib/useUrlFilters.ts`).
- Phone widths are a first-class case of the same screen, not a separate design.

## 2. Colour

Every colour comes from `src/styles/theme.css` through the Tailwind names `src/styles/index.css`
maps: `bg-background`, `bg-card`, `bg-muted`, `bg-subtle`, `text-foreground`,
`text-muted-foreground`, `border-border`, `bg-primary`, `bg-accent`, `text-success`,
`text-warning`, `text-danger`, `text-info`, `chart-1` … `chart-5`.

- No hex, `rgb()`, `oklch()` or Tailwind palette class (`bg-blue-500`, `text-gray-400`) in a
  component. A rebrand touches `theme.css` only, and the account's accent, base, palette and brand
  colour (`packages/contract/src/plain/appearance.ts`) switch only what reads a token.
  `src/styles/design.test.ts` scans every production component and stylesheet under `src/` and
  fails on a hit. Only the two token sources are outside the scan: `styles/theme.css`, and
  `styles/tokens.ts`, its TypeScript mirror for MapLibre and three.js, which
  `styles/tokens.test.ts` holds to `theme.css`. A fixed colour that cannot read a token (a drawing
  baked into a data URL) is the one escape: the line carries `design-allow-colour: <reason>` and
  the reason is a rule in this file.
- Media chrome sits on a picture rather than on a surface of the theme, so it is the same dark in
  both modes: `bg-media-backdrop` (the black a picture stands on), `bg-media-scrim` at a fraction
  (`bg-media-scrim/55`, the dim behind text laid over a picture), `text-media-ink` (the white on
  top of both) and `--media-shadow` for a label's stroke. These are tokens, not `bg-black` and
  `text-white`.
- What is a colour of its own and not of the theme is a fixed token in `theme.css`, read through
  `src/styles/tokens.ts`: `--pole` (a flag's pole), `--sign-face`, `--sign-ink`, `--sign-stop`,
  `--sign-park` (the traffic signs beside a unit), `--vehicle-sky`, `--vehicle-ground`,
  `--vehicle-sun` (the light on the vehicle model), `--paint-*` (the twelve paints a unit may
  pick), `--building` (what a tilted map raises) and `--edge` (the ring a map mark wears). A map
  paint colour is the token resolved to hex at module load, because MapLibre does not read a CSS
  variable; `src/styles/tokens.test.ts` and `src/components/domain/map.test.ts` hold it to
  `theme.css`.
- Colour means state. A status is a `Badge` with a `Tone` (`components/ui/tone.ts`): neutral,
  info, success, warning, danger, accent. Nothing else paints a status, not a coloured border, a
  coloured row or a coloured icon on its own.
- One accent. `bg-accent` marks the one thing chosen or the one action to take, never decoration.
- Chart series take `chart-1` … `chart-5` in that order. The order was checked for colour-blind
  separation, so a chart never picks hues out of order or adds its own.
- Both themes, always. A tint is the token at a fraction (`bg-danger/12`), and text on a coloured
  ground takes that ground's foreground token, because the signal grounds turn light in dark mode.

## 3. Shape, size and space

- One corner: `rounded-sm` … `rounded-2xl` all resolve to `--radius`, for every square-ish thing;
  `rounded-full` for circles only, `--radius-inner` for a pill inside a control. A corner given in
  pixels (`rounded-[10px]`) escapes the account's Corners setting. A mark smaller than a control
  (a status dot, a swatch) takes `rounded-full` or `--radius-inner`, since the one corner would
  turn it into a circle anyway.
- Four heights: a compact control (small button, colour input, a camera tag or tool button over a
  picture) is `h-control-sm` (`size-control-sm` square, 28px), a control (button, field, tab strip,
  a calendar cell) is `h-control` (`size-control`, 32px), a row of a list, table, menu or the
  sidebar is `min-h-row` (36px), a head over a card, panel or the sidebar is `h-head` (44px). Touch
  raises controls and rows to 44px (`pointer-coarse:h-11`, as `Button` does). The same heights
  spelled as Tailwind steps (`h-7`, `h-8`, `h-9`) do not follow a change of the token, so they
  are findings too; `src/styles/design.test.ts` holds the calendar, the small button and the colour
  input to the token.
- Type sizes come only from the scale in `index.css`: `text-micro`, `text-tick`, `text-caption`,
  `text-label`, `text-body`, `text-field`, `text-title`, `text-heading`, `text-figure`,
  `text-figure-lg`, `text-stat`, `text-hero`. The default Tailwind sizes are dropped, so
  `text-sm` does not compile; an arbitrary `text-[13px]` does and is just as wrong.
- Numbers are tabular everywhere (set on `body`). Idents, plates and codes take `font-mono`.
- Spacing is Tailwind's scale. An arbitrary pixel value (`p-[13px]`, `w-[317px]`) needs a reason
  the scale cannot give, and the widths a layout depends on are named constants in the component
  that owns them (`PANE_GAP`, `EDITOR_PX`).
- Cards are flat (`--shadow-card` is none by default). `shadow-pop` is for what floats: menus,
  popovers, tips, dialogs.

## 4. Motion

One curve, `ease-out` (`--ease-out`), for everything that arrives or settles, and short: 120 to
220ms for a change of state, with no bounce. A map's camera move (fit, ease, pitch) takes 300 to
400ms, so the eye can follow where the map went. `data-motion` (system, full, none) turns motion
off, so it carries no meaning that a still screen loses. Icons move on hover, springs included,
because `components/icons.tsx` gives the animated ones; a screen adds no motion of its own to an
icon.

## 5. The kit: what a screen is built from

A screen composes these and does not redraw them. If one does not fit, change it in
`components/ui` or `components/layout` for every screen, never fork it locally.

| Need                                                      | Use                                                                                                                                         |
| --------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| The page's header row: back or icon, title, tabs, actions | `Page` (`components/layout/Page.tsx`)                                                                                                       |
| Settings read top to bottom                               | `FormPage`, rows from `components/ui/setting-rows/`                                                                                         |
| A text setting saved on its own                           | `TextRow`, edited in a dialog (`EditDialog`) with Cancel and Save                                                                           |
| A field in a form with its own button                     | `FieldRow` in the row, valid text drafting every keystroke and its unit beside it; no dialog over a form                                    |
| A mixed editor in a form                                  | its `MenuRow` editor stays; a dialog only when stored at once                                                                               |
| A list with a detail or editor beside it                  | `SplitView`                                                                                                                                 |
| A panel over the map                                      | `Panel` (`components/ui/panel.tsx`)                                                                                                         |
| A surface                                                 | `Card`; a metric `StatCard`; a grid widget `Widget`                                                                                         |
| Any button                                                | `Button` (`components/ui/button.tsx`): primary, outline, ghost, danger, accent                                                              |
| A status                                                  | `Badge`; a small fact with an icon `InfoChip`                                                                                               |
| Switching state, or switching routes                      | `Segmented`, or the sub-nav in `components/ui/tabs.tsx`                                                                                     |
| Rare actions                                              | `MoreMenu` (`components/ui/menu.tsx`)                                                                                                       |
| A dialog                                                  | `Modal` (`components/ui/modal.tsx`), on native `<dialog>`                                                                                   |
| A table                                                   | `components/ui/table/`                                                                                                                      |
| A field                                                   | `components/ui/field/`                                                                                                                      |
| Loading, empty, progress                                  | `components/ui/feedback.tsx`                                                                                                                |
| A failure                                                 | `Problem` (`components/ui/notice.tsx`); inside a card, lane or widget with a retry `RetryProblem`; a page that could not load `FailedState` |
| An icon                                                   | `components/icons.tsx` only (held by `components/icons.test.ts`)                                                                            |
| A chart                                                   | Recharts with the paint helpers in `charts/style.tsx`                                                                                       |
| A page reached from outside the console                   | `components/layout/Door.tsx`                                                                                                                |

Storybook (`pnpm --filter @routly/web storybook`) shows each of these in both themes;
Inventory/Icons and Inventory/Texts list every icon and message and where each is used.

## 6. Words

Every string is a message in `apps/web/messages` (see AGENTS.md, "Text in the console").

- Sentence case, no trailing period on a label, a button or a title. A button names its action
  with a verb ("Record", "Stop watching"), not "OK" or "Submit".
- Concrete and plain: say what is there or what happened. "No clips or photos in the last 7 days",
  not "Nothing to see here!". No exclamation marks, no emoji, no greetings.
- An empty state says why it is empty and, where there is one, the next step.
- An error says what failed and what to do; it never shows a raw status code or a stack.
- Fleet words are the fleet's: unit, trip, event, clip, driver. A protocol name (JT/T 808) is a
  device detail, not something a screen leads with.

## 7. How the console changes

These come from corrections, and hold for any change to an existing screen:

- A complaint about an element asks for that element fixed: its spacing, alignment, motion. It
  does not ask for the pattern replaced. A different pattern is proposed in one line first.
- A reference (a screenshot, a video, a site) is rebuilt as it is, in our components and tokens,
  with nothing added: no extra step, toggle, tab or preview it does not have.
- A first-run choice with a preview (the brand) is a one-time wizard; afterwards its settings are
  plain rows with no preview.
- A new client of the core (an admin, a platform screen) wears the same shell: `Frame`, the
  sidebar, `TopBar`, the command palette, the same headers, tables and density.
- A chart style is a value of `CHART_STYLES` and a branch in the paint helpers, restyling the
  chart kinds the console has; a style never adds a kind, and no chart or UI library is added for
  a look.
- Map views need no key: nothing that requires a paid or keyed tile source.

## 8. What a generated screen gets wrong

Named so a reviewer can point at them. Each is a finding when it appears.

1. **Stock dashboard.** A row of four metric cards, a chart and a table, whatever the task. A
   screen is laid out around the question it answers (`docs/03-console.md`).
2. **Marketing chrome in a tool.** A hero, a gradient, glass, a centred headline over the data,
   "Welcome back".
3. **Invented scale.** A font size, a height or a corner from outside sections 2 and 3:
   `text-[13px]`, `h-[38px]`, `rounded-[10px]`.
4. **Second kit.** A hand-made button, spinner, dialog, dropdown, tab strip, tooltip or error line
   next to the one in `components/ui`.
5. **Colour as decoration.** A hue that is not a state, an accent on more than one thing, a
   status shown by colour alone.
6. **Raw colour.** Hex, `rgb()`, `oklch()` or a Tailwind palette class in a component.
7. **Theme-blind.** White text on a signal ground, or a surface that only works in one theme.
8. **Cramped evidence.** A table or a chart squeezed to text width when its pane is wider.
9. **Silent states.** A list with no loading, empty or failure state, or a skeleton that never
   ends when the request fails.
10. **Inline words.** A string in JSX instead of a message; a count glued from pieces.
11. **Unnamed controls.** An icon-only button with no accessible name, a focus ring removed.
12. **Extras.** A control, step or setting the request or the reference did not ask for.

## 9. Where a correction goes

The narrowest place that will hold it:

- Checkable from the source → a test beside the code, as `components/icons.test.ts`,
  `src/styles/popups.test.ts`, `src/styles/design.test.ts` and the dropped type scale do.
- A mechanic several screens share → the component in `components/ui` or `components/layout`.
- A judgement → a rule in this file, written so it can be checked: "a table takes the full width
  of its pane", not "make the table feel less cramped".

A single slip stays a fix in its screen; a slip that repeats becomes a rule here or a test.

## 10. Checking a change

- Storybook for a kit piece, in light and dark.
- The screen itself in light and dark, at a desk width and at 375px.
- `pnpm --filter @routly/web test` and, for a flow, `pnpm --filter @routly/web e2e`.
- Against section 8, one item at a time.
