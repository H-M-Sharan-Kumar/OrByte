# Frontend Design Decisions

**Source:** the owner chose the *Straightforward Brand Guidelines* (Figma Community) as OrByte's visual direction on 2026-12-17. They shared it as a PDF and PNG exports, because the Figma `/site/` file can't be read by the Figma connector.

The hex values below were sampled from the file's `Styles.png` swatches. They are exact pixel values, not estimates.

Owner decisions on the open points are in §6.

## 1. Personality

From the guide's brand section: **Precise · Trustworthy · Approachable · Reliable.** This is a good fit for an academic records tool:
- calm, plain language
- no decoration that competes with data
- large, confident type for headings
- generous whitespace

## 2. Colour

### Primary palette (from the guide)

| Token | Hex | Guide name / use |
|---|---|---|
| `ink` | `#000000` | Black: text and logo |
| `graphite` | `#575757` | Dark grey: secondary text |
| `orange` | `#F45F00` | Primary brand colour (primary lockup background) |
| `orange-light` | `#FA9819` | Secondary orange, gradients |
| `red` | `#F20909` | Accent; used in OrByte **only** for errors and destructive actions |
| `white` | `#FFFFFF` | Surfaces |

### Secondary palette

| Token | Hex | Use in OrByte |
|---|---|---|
| `navy` | `#1E3D59` | Dark surfaces, strong headings |
| `steel` | `#48749E` | Links, focus rings, info states |
| `mist` | `#B6C9CF` | Borders on tinted surfaces |
| `sky` | `#C6EBF7` | Info background |
| `ice` | `#DEEEFE` | Selected rows, subtle highlights |

### Neutrals

| Token | Hex | Use |
|---|---|---|
| `grey-400` | `#A3A3A3` | Disabled text, placeholders |
| `grey-300` | `#B3B3B3` | Strong borders |
| `grey-200` | `#E6E6E6` | Default borders, dividers |
| `grey-150` | `#E8EBEF` | Table header and zebra background |
| `grey-100` | `#F1F1F1` | App background |

### Accessibility rules (WCAG 2.2 AA)

- **White on orange is about 3.2:1.** That is only enough for large or bold text (18.66px bold or larger) and for icons and borders. Primary buttons therefore use **black text on orange** (about 6.5:1), or white text at 18.66px bold or larger. Orange is never used for body text on white.
- **Attendance states never rely on colour alone.**
  - Present and Absent always show a text label: P / A, or the words.
  - Red is reserved for errors. Absent is shown with a label and a neutral or orange marker, not red, so a class register does not read as an error report.
- Focus rings use `steel` at 2px, with a 2px offset.

## 3. Typography

| Role | Typeface | Notes |
|---|---|---|
| UI, headings, body | **Rethink Sans** (Google Fonts, OFL) | Heading 1–3, paragraph, paragraph bold, caption, label, links |
| Display / editorial accents | **Hedvig Letters Serif** (Google Fonts, OFL) | Sparingly: login hero and empty-state headlines; never in tables or forms |
| Numbers in tables | Rethink Sans with `font-variant-numeric: tabular-nums` | USNs, marks and percentages line up |

Fonts are self-hosted through `next/font`, with no third-party requests at runtime.

## 4. Layout and components (from the guide's organisms)

The guide includes:
- a left section navigation with numbered items, which collapses to a top bar with a "Menu" button
- a footer with the wordmark

OrByte maps these to:
- **App shell:** a left sidebar for the main navigation (Dashboard, Attendance, Students, Marks, ...) with superscript-style counters where useful. On small screens it becomes a top bar plus a slide-in menu, exactly like the guide's mobile pattern.
- **Corners and shadows:** square-ish corners (the guide uses sharp, minimal geometry): 6px for inputs and buttons, 10px for cards, no heavy shadows.
- **Imagery:** the guide's art direction uses natural-light photos of people. OrByte uses imagery only on the login screen and empty states.

Component base: shadcn/ui (Radix) restyled with these tokens. There is no default shadcn look in production screens (D15).

## 5. What is *not* taken from the guide

- **The "Redo" name and logo.** They belong to the template's sample brand and must not appear in OrByte.
- Marketing copy and sample photos from the guide. Photos would need our own licensed images.

## 6. Owner decisions (2026-12-17)

1. **Logo:** a text wordmark, `OrByte` in Rethink Sans bold in black, with a small orange mark. It is replaceable when a real logo exists.
2. **Primary colour:** orange leads. `orange` is used for primary buttons and the active navigation item, with black text on it. `navy` is the structural colour, for headings and dark surfaces.
3. **Sidebar:** light. A white sidebar on a `grey-100` app background.
4. **Imagery:** photos on the login screen and empty states, in the guide's natural-light art direction. **The owner supplies licensed images.** Until they arrive, those slots show the `orange` to `orange-light` gradient.
5. **Dark mode:** not asked. v1 is light only (default); revisit later.
