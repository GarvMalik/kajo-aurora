# Kajo design system

**Kajo** (Finnish: a faint glow on the horizon — *aamun kajo*, the glow before dawn). The
product should feel like a calm, precise instrument used outdoors at night: quiet surfaces,
one clear statement, evidence one tap away.

## Principles

1. **One answer first.** The hero states the recommendation in plain words before any number.
2. **Meaning, not decoration.** Aurora green and icy blue appear only where they encode an
   outlook level; the rest is midnight navy, charcoal and soft white. No neon gradients.
3. **Honesty is visible.** Confidence, data age and missing data are first-class UI, never
   footnotes. Categories, not fake percentages.
4. **Night-friendly.** Dark by default, low glare, and a red night-vision mode that keeps
   dark adaptation.
5. **Precision follows the data.** Hour labels for hourly data; "±3 h" for Kp blocks.

## Logo

An auroral arc rising over a horizon line, with an observer point — the act of looking
north. Wordmark set in Instrument Serif. Files: `public/favicon.svg`,
`scripts/icon-source.svg`, `LogoMark` in `src/client/components/Icon.tsx`.

## Colour tokens (`src/client/design/tokens.css`)

| Token | Value | Use |
|---|---|---|
| `--c-bg` | #070b14 | page |
| `--c-surface` / `-2` / `-3` | #0e1627 / #131e33 / #19263f | cards, controls, pressed |
| `--c-text` / `-2` / `-3` | #eaf0f8 / #b9c5d8 / #8d9bb4 | primary, secondary, tertiary (all ≥ 4.5:1) |
| `--c-aurora` | #72e3b4 | "Go out", highly promising |
| `--c-ice` | #92c9ef | "Improving", moderate, info |
| `--c-violet` | #b3a6f5 | "Keep watching" |
| `--c-amber` | #eebd6c | warnings, low confidence, bright nights |
| `--c-rose` | #f09595 | insufficient data, errors |
| `--cat-0…4` | slate → aurora | outlook categories very low → highly promising |

Night-vision mode (`:root[data-night-vision='true']`) remaps every token to deep reds, with
the same guarantees: text ≥ 4.9:1 (tertiary) to ≥ 8.3:1 (primary) on every surface, category
and chart colours ≥ 3:1, and no white, green or blue light anywhere — including the hero
glow, selection colour, map overlays and map controls (checked by an automated test).
A one-tap toggle (eye icon) sits in the header on every page.

## Typography

| Role | Family | Size |
|---|---|---|
| Display (headline, page titles) | Instrument Serif 400 | `--fs-display` clamp(2.5rem…4.5rem), `--fs-3xl` |
| UI and body | Hanken Grotesk Variable | 0.6875–1.375 rem scale (`--fs-2xs`…`--fs-xl`) |
| Data / code | JetBrains Mono Variable | 0.92em |

Numbers use tabular figures. Eyebrows: 11 px, 600, +0.09em, uppercase.

## Spacing, shape, depth

4 px base scale (`--s-1` … `--s-16`); radii 6/10/14/20/28 px; one inset highlight and one
soft shadow (`--shadow-1/2`). Cards: surface + 1 px hairline (`--c-line`).

## Components (`src/client/components`)

* `Card`, `Section`, `Disclosure` (native `<details>`), `Sheet` (native `<dialog>`)
* `Pill` (positive/info/warning/negative), `ConfidenceBadge` (three bars + label),
  `CategoryMeter` (five segments), `SourceChips` (state dot + freshness)
* `Segmented`, switches, inputs, tables (scrollable regions are keyboard-focusable)
* Charts: `NightStrip` (compact hourly), `NightTimeline` (four aligned rows + confidence
  dots, keyboard-navigable tablist), `KpBars`, `Sparkline`, `HourlyChart`
* Icons: 24 px grid, 1.6 px round strokes, decorative by default (`Icon.tsx`)

## Charts

* One shared hourly x-axis; Sun altitude as background shading (day → twilight → dark).
* Outlook bars use category colours; height ∝ √F to keep low values visible.
* Clouds: per-model thin lines, mean bold, spread as a band — disagreement is drawn, not
  hidden.
* Activity: solid line for nowcast, dashed for Kp forecast; 3-hour blocks shaded.
* Every chart has a text alternative (aria-label or table).

## Motion

* `--dur-1/2/3` = 120/220/420 ms with `--ease-out`; ambient hero glow drifts over 24 s.
* Meaningful only: sheet entrance, timeline selection, bar growth, refresh spinner.
* `prefers-reduced-motion` disables all of it (tokens set to 0 and animations stopped).

## Accessibility

WCAG 2.2 AA checked with axe (including moderate issues) on eight pages, in night-vision
mode and in both dialogs, at desktop and mobile sizes (automated tests). Landmarks, skip
link, visible focus rings, focus moved to the page on navigation, ≥ 24 px targets (44 px on
touch screens), named dialogs with focus on their main field, `aria-live` headline, a
keyboard timeline (arrows, Home, End) that scrolls sideways on phones, labelled form
controls, a sequential heading order, and colour never the only carrier of meaning
(bar-count confidence glyphs, dash patterns per weather model, threshold markers).

## Voice

Plain, calm, specific: "Clouds (about 91 %) will likely hide the sky over Oulu." Say what,
where, when and how sure. Never hype; an honest "Not favourable tonight" is a good answer.
