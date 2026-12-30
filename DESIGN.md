---
name: Nuit One
description: Dark, neon-lit practice room and stage for people who play an instrument.
colors:
  base: "#0a0a0f"
  surface: "#12121a"
  elevated: "#1a1a2e"
  neon-cyan: "#00f5ff"
  neon-cyan-hover: "#1af7ff"
  neon-cyan-pressed: "#00d4dd"
  neon-magenta: "#ff00e5"
  neon-violet: "#8b5cf6"
  neon-violet-text: "#a78bfa"
  neon-amber: "#f59e0b"
  neon-green: "#00ff88"
  error: "#ff4466"
  grade-d: "#ff8844"
  text-primary: "#f0f0f5"
  text-secondary: "#a0a0b0"
  text-muted: "#868698"
  glass-fill: "rgba(255, 255, 255, 0.04)"
  glass-border: "rgba(255, 255, 255, 0.08)"
typography:
  display:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "clamp(2.5rem, 7vw, 4.5rem)"
    fontWeight: 800
    lineHeight: 1.1
  headline:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1.5rem"
    fontWeight: 700
  title:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1rem"
    fontWeight: 600
  section:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1.125rem"
    fontWeight: 600
  page-title:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "1.25rem"
    fontWeight: 700
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.75rem"
    fontWeight: 600
    letterSpacing: "0.1em"
  small:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.8125rem"
    fontWeight: 400
  micro:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "0.6875rem"
    fontWeight: 600
  grade:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "5rem"
    fontWeight: 900
    lineHeight: 1
  numeric:
    fontFamily: "JetBrains Mono, ui-monospace, SF Mono, Menlo, Consolas, monospace"
    fontSize: "0.75rem"
    fontWeight: 400
rounded:
  line: "2px"
  sm: "4px"
  row: "6px"
  md: "8px"
  lg: "12px"
  pill: "9999px"
components:
  button-primary:
    backgroundColor: "{colors.neon-cyan}"
    textColor: "{colors.base}"
    rounded: "{rounded.md}"
  button-secondary:
    backgroundColor: "{colors.glass-fill}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.md}"
  button-ghost:
    backgroundColor: "transparent"
    textColor: "{colors.text-secondary}"
    rounded: "{rounded.md}"
  card:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text-primary}"
    rounded: "{rounded.lg}"
---

# Design System: Nuit One

> Recorded from the shipped code on 2026-12-22, not from a new direction. The
> tokens live in `apps/web/src/app.css` and `packages/ui/src/tokens/`; when this
> file and the code disagree, fix one of them in the same change.

## Overview

**Creative North Star: "A dark room with lit instruments"**

`docs/BRAND.md` sets the direction: neon-noir, liquid glass, and Scandinavian
restraint about how much is on screen at once. The code calls it *Nuit Glass*:
near-black rooms for late-night sessions, a few saturated lights, and thin glass
panels. The room is
quiet so that the thing being played is the brightest object in it: the note on
the highway, the finger position on the neck, the stem that is sounding.

It is dark only (`color-scheme: dark`). There is no light theme to keep in step.

**Key Characteristics:**

- Near-black ground in three tonal steps, never pure black.
- Neon marks what is live, playable or chosen. It does not decorate.
- Numbers that move (time, score, tempo) are monospaced.
- Glass panels with a hairline border; no nested panels.

## Colors

### Primary

- **Neon Cyan** (`#00f5ff`): the main action, the current place in the
  navigation, the playhead, "sounds now", and the focus ring.

### Secondary

- **Neon Violet** (`#8b5cf6`): "comes next" in the guitar views. For text at
  small sizes use **Violet Text** (`#a78bfa`); the base violet reaches only
  4.4:1 on a surface.
- **Neon Amber** (`#f59e0b`): warnings and the metronome.
- **Neon Green** (`#00ff88`): ready, saved.
- **Neon Magenta** (`#ff00e5`): the rarest light. Landing accent and the
  "everything but the bass" stem.

### Neutral

- **Base** (`#0a0a0f`), **Surface** (`#12121a`), **Elevated** (`#1a1a2e`): the
  page, the panel, and what sits on a panel.
- **Text Primary** (`#f0f0f5`), **Secondary** (`#a0a0b0`), **Muted**
  (`#868698`). Muted is the floor: 5.5:1 on base, 5.2:1 on surface, 4.8:1 on
  elevated. Nothing people read goes below it.
- **Error** (`#ff4466`) for failures that need the person to act.

### Named Rules

**The Colour Plus Shape Rule.** In the playing views, colour never carries the
meaning alone. Filled, ring and faint ring say now, next and coming; circle,
square and diamond say stopped, open and harmonic; the words repeat it.

**The Identity Text Rule.** An instrument's colour used for text is mixed with
white, `color-mix(in srgb, var(--accent) 75%, white)`, so that every instrument
stays readable.

## Typography

**Body Font:** Inter (with `system-ui`)
**Mono Font:** JetBrains Mono (with `ui-monospace`, SF Mono, Menlo, Consolas)

No font file ships with the app: people without these fonts installed see their
system's own. Use `var(--font-sans)` and `var(--font-mono)`, never a family name.

### Hierarchy

- **Display** (800, `clamp(2.5rem, 7vw, 4.5rem)`): the landing headline only.
- **Headline** (700, 1.25 to 1.5rem): one `h1` per page. It is also the page title.
- **Title** (600, 1 to 1.125rem): sections and card names.
- **Body** (400, 0.875 to 1rem, line height 1.5).
- **Small** (400, 0.8125rem): help lines and list details.
- **Label** (600, 0.75rem, `0.1em`, upper case): player names and short stat
  names. **Micro** (0.6875rem) is the floor: nothing is set smaller.
- **Grade** (900, 3 to 10rem): the letter at the end of a run, and nothing else.
- **Numeric** (mono): time, score, accuracy, tempo.

## Layout

- The app is a sidebar and a scrolling page. The sidebar is 240px and collapses
  to 64px on tablets; below 768px it gives way to five tabs at the bottom. The
  switch is CSS, so the server sends the right shell.
- The page scrolls, the window does not: the shell is `100dvh`.
- Forms and lists sit in one centred column, 28rem to 48rem wide. The page title
  starts on that column's left edge. The studio and the stage use the full width.
- Page padding is 1rem on phones and 2rem from 640px.
- On a phone, rows of controls wrap or stack, the seek bar takes its own line,
  and the studio transport stays at the bottom.

## Elevation & Depth

Depth is tonal first: base, surface, elevated. Panels add one ambient shadow and
a hairline border. Glow is light, not elevation: it belongs to something live.

### Shadow Vocabulary

- **Panel** (`box-shadow: 0 8px 32px rgba(0, 0, 0, 0.4)`): glass cards.
- **Lit** (`box-shadow: 0 0 20px rgba(0, 245, 255, 0.3)`): the primary button
  under the pointer, and small lit controls.

## Shapes

2px for slider and progress lines, 4px for small keys (mute, solo), 6px for list
rows inside a panel, 8px for buttons and fields, 12px for panels, a pill for badges and a circle for transport buttons. Borders are 1px
all the way round.

## Components

### Buttons

- **Primary:** solid cyan with near-black text. One per view.
- **Secondary:** glass fill and hairline border. **Ghost:** text only.
- **As a link:** pass `href` to `Button`. Never wrap a button in a link.
- **Focus:** the shared 2px cyan outline, offset 2px. A component may move it,
  not remove it.
- **Touch:** at least 44px where the pointer is coarse.

### Cards / Containers

- `GlassCard`: 12px corners, hairline border, panel shadow. `interactive` is only
  a look; the link or button is the element around it.

### Inputs / Fields

- Every field has a label, or a name for assistive technology. A slider is
  28px tall around a 4px line, and says what it controls ("Bass volume").
- A two-state key says its state with `aria-pressed` and keeps one name.

### Navigation

- Sidebar, tabs and the page use the same words: Dashboard (Home on phones),
  Discover, Library, Setlist, Projects, Settings.

### Dialogs

- A native `<dialog>` opened with `showModal()`, with its heading as its name.
  Escape does what the quiet button does.

### States

- **Loading** says what is loading. **Empty** says what will appear and where to
  go. **Failed** says what happened and offers "Try again". A failed request is
  never shown as an empty list or a zero.
- **Not heard is not a zero.** When no input reached the app, the run has no
  grade and is not saved.

### The neck

- The flat fretboard is the reference view; the 3D neck is the same information
  on a twin of the instrument. Both say the notes in words. With reduced motion,
  without WebGL or without the pack, the flat view is shown with one line saying
  why.
- The 3D neck is drawn from a pack built in the hyperobjects commons. Nothing
  three-dimensional is modelled in this repository.

### Inspecting an instrument

- In the guitar studio, start on **Play guitar**. Keep **Instrument** and
  **Inside** one action away, with dimensions and tap comparisons available
  when requested. Use the projected drawing when motion is reduced or the
  3D view is unavailable. Start plate motion only on request.
- In Synesthesia, let the player hear and see a gesture first. Keep freeze and
  slow replay available during inspection. Pair pitch colour with note names,
  time and the pressure trace. Keep detailed measurements on demand.
- In the local bank preview, retain the string and fret when the plucking
  position changes. Give the selected stop a visible focus indicator and
  a spoken label. Keep the unmeasured status beside the instrument name.

## Do's and Don'ts

### Do:

- **Do** let one thing per view be cyan and solid.
- **Do** ask for the microphone before the countdown, and say what it is for.
- **Do** respect `prefers-reduced-motion`.
- **Do** end easings gently: `cubic-bezier(0.16, 1, 0.3, 1)` to arrive,
  `cubic-bezier(0.4, 0, 0.2, 1)` between states.

### Don't:

- **Don't** fill text with a gradient. Gradients are light in the room, behind
  things.
- **Don't** mark a card with a thick coloured stripe on one side. Tint its whole
  border.
- **Don't** bounce.
- **Don't** use a colour below Muted for text.
- **Don't** show stored names such as `full_mix` or a status code as the message.

### Known drift

Recorded so that nobody copies it: a few components still use 10, 14 and 16px
corners and 0.7 or 0.8rem text. When one of them is edited, move it to the
nearest step above. An instrument also has one colour in the mixer and another in
performance mode (bass is cyan in one and violet in the other).
