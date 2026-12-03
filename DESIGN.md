---
name: badumching
description: A weekly planner with two skins on one week — Clean (warm paper, default) and Modern (cool-neutral tonal surfaces, dark-first) — switched by data-look on the root.
colors:
  # Clean look (default, data-look="clean"), light
  clean-paper: '#f5f3ee'
  clean-panel: '#edeae3'
  clean-card: '#fffdf9'
  clean-ink: '#1c1a16'
  clean-muted: '#78746a'
  clean-faint: '#aca89d'
  clean-rule: '#e5e1d8'
  clean-rule-strong: '#d2cdc1'
  # Clean look, dark
  clean-dark-ground: '#141311'
  clean-dark-panel: '#181715'
  clean-dark-card: '#1e1c19'
  clean-dark-ink: '#ece8df'
  clean-dark-muted: '#9a958a'
  clean-dark-faint: '#625d54'
  clean-dark-rule: '#2a2823'
  clean-dark-rule-strong: '#38352e'
  # Modern look (data-look="modern"), dark (where it lives)
  modern-ground: '#101214'
  modern-rail: '#0b0d0f'
  modern-quiet: '#15181c'
  modern-card: '#1d2026'
  modern-raise: '#262a30'
  modern-ink: '#eceef0'
  modern-muted: '#a9aeb5'
  modern-faint: '#858b94'
  modern-rule: '#24272e'
  modern-rule-strong: '#363a44'
  # Modern look, light
  modern-light-ground: '#eef0f3'
  modern-light-rail: '#e5e8ec'
  modern-light-quiet: '#f7f8fa'
  modern-light-card: '#ffffff'
  modern-light-ink: '#17191c'
  modern-light-muted: '#4f565f'
  modern-light-faint: '#5f6670'
  modern-light-rule: '#dde1e6'
  modern-light-rule-strong: '#cfd3da'
  # Accent (user-chosen; applies under both looks and both themes)
  accent-iris: '#5b5bd6'
  accent-teal: '#12a594'
  accent-green: '#30a46c'
  accent-amber: '#d97706'
  accent-rose: '#e93d82'
  accent-graphite: '#5c5c66'
  # Content colour (Modern only): the calendar tint on event rows
  calendar-blue: '#4c8fd6'
typography:
  display:
    fontFamily: 'Gabarito, Hanken Grotesk, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif'
    fontSize: '34px'
    fontWeight: 600
    lineHeight: 1
    letterSpacing: '-0.02em'
  display-modern:
    fontFamily: 'Host Grotesk, system-ui, -apple-system, Segoe UI, sans-serif'
    fontSize: '40px'
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: '-0.02em'
  numeral:
    fontFamily: 'Libre Caslon Display, Georgia, Times New Roman, serif'
    fontSize: '28px'
    fontWeight: 400
    lineHeight: 0.9
  intention:
    fontFamily: 'Newsreader, Georgia, Times New Roman, serif'
    fontSize: '17px'
    fontWeight: 400
    lineHeight: 1.4
  intention-modern:
    fontFamily: 'Host Grotesk, system-ui, -apple-system, Segoe UI, sans-serif'
    fontSize: '16px'
    fontWeight: 400
    lineHeight: 1.5
  title:
    fontFamily: 'Gabarito, Hanken Grotesk, sans-serif'
    fontSize: '20px'
    fontWeight: 600
    lineHeight: 1.25
    letterSpacing: '-0.015em'
  body:
    fontFamily: 'Hanken Grotesk, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif'
    fontSize: '13.5px'
    fontWeight: 400
    lineHeight: 1.5
  body-modern:
    fontFamily: 'Host Grotesk, system-ui, -apple-system, Segoe UI, sans-serif'
    fontSize: '14px'
    fontWeight: 400
    lineHeight: 1.45
  label:
    fontFamily: 'Hanken Grotesk, -apple-system, BlinkMacSystemFont, Segoe UI, Roboto, sans-serif'
    fontSize: '11px'
    fontWeight: 600
    letterSpacing: '0.09em'
  label-modern:
    fontFamily: 'Host Grotesk, system-ui, -apple-system, Segoe UI, sans-serif'
    fontSize: '12px'
    fontWeight: 500
    letterSpacing: '0.06em'
  heading-modern:
    fontFamily: 'Host Grotesk, system-ui, -apple-system, Segoe UI, sans-serif'
    fontSize: '15px'
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: '-0.01em'
  display-modern-phone:
    fontFamily: 'Host Grotesk, system-ui, -apple-system, Segoe UI, sans-serif'
    fontSize: '30px'
    fontWeight: 600
    lineHeight: 1.05
    letterSpacing: '-0.02em'
rounded:
  xs: '4px'
  sm: '6px'
  md: '8px'
  lg: '10px'
  card: '14px'
  cover: '16px'
  pill: '99px'
spacing:
  xs: '4px'
  sm: '8px'
  md: '10px'
  row-gap: '14px'
  grid-gap-modern: '16px'
  card-pad: '14px 16px 12px'
  content-pad: '18px 36px 28px'
  content-pad-modern: '0 40px 32px'
  content-pad-phone: '0 16px 24px'
components:
  day-card:
    backgroundColor: '{colors.clean-card}'
    textColor: '{colors.clean-ink}'
    rounded: '{rounded.card}'
    padding: '{spacing.card-pad}'
  day-card-modern:
    backgroundColor: '{colors.modern-quiet}'
    textColor: '{colors.modern-muted}'
    rounded: '{rounded.lg}'
    padding: '{spacing.card-pad}'
  day-card-modern-today:
    backgroundColor: '{colors.modern-card}'
    textColor: '{colors.modern-ink}'
    rounded: '{rounded.lg}'
    padding: '{spacing.card-pad}'
  row-modern:
    rounded: '{rounded.sm}'
    padding: '5px 8px'
  check:
    size: '16px'
    rounded: '5px'
  check-modern:
    size: '16px'
    rounded: '{rounded.xs}'
  check-done:
    backgroundColor: '{colors.accent-iris}'
    textColor: '#ffffff'
  goal-chip:
    rounded: '{rounded.pill}'
    padding: '0 7px'
    typography: '{typography.label}'
  goal-chip-modern:
    rounded: '{rounded.xs}'
    padding: '1px 7px'
    typography: '{typography.label-modern}'
  ghost-button:
    backgroundColor: '{colors.clean-card}'
    textColor: '{colors.clean-muted}'
    rounded: '{rounded.md}'
    padding: '5px 11px'
  ghost-button-modern:
    backgroundColor: '{colors.modern-raise}'
    textColor: '{colors.modern-ink}'
    rounded: '{rounded.md}'
    padding: '5px 11px'
  nav-item:
    rounded: '9px'
    padding: '7px 10px'
  nav-item-active:
    backgroundColor: '{colors.clean-card}'
    textColor: '{colors.clean-ink}'
    rounded: '9px'
    padding: '7px 10px'
  nav-item-modern:
    textColor: '{colors.modern-muted}'
    rounded: '{rounded.md}'
    padding: '8px 10px'
  nav-item-modern-active:
    backgroundColor: '{colors.modern-card}'
    textColor: '{colors.modern-ink}'
    rounded: '{rounded.md}'
    padding: '8px 10px'
  segment:
    rounded: '{rounded.md}'
    padding: '2px'
  segment-option-active:
    backgroundColor: '{colors.clean-card}'
    textColor: '{colors.clean-ink}'
    rounded: '{rounded.sm}'
    padding: '4px 0'
  assistant-launcher:
    backgroundColor: '{colors.clean-card}'
    textColor: '{colors.clean-muted}'
    rounded: '{rounded.pill}'
    height: '44px'
    padding: '0 14px 0 9px'
  assistant-launcher-modern:
    backgroundColor: '{colors.modern-raise}'
    textColor: '{colors.modern-ink}'
    rounded: '{rounded.md}'
    height: '40px'
    padding: '0 12px 0 8px'
---

# Design System: badumching

## Overview

**Creative North Star: "One Week, Two Materials"**

badumching is one planner with two skins. The markup of the week (a sidebar rail, a cover and title band, a ten-column grid of day cards, rows with a check, a time and a goal) never changes; what changes is the material it is made of, chosen in Settings › Appearance and carried on the root as `data-look`. **Clean** is the default and the incumbent: warm paper, thin rules, a serif numeral on each day, an italic serif for the intention. **Modern** is the challenger built on 2026-09-13: a deep cool-neutral ground, cards as tonal surfaces with no borders or rules, one grotesk face, today lifted with a film grain and a real shadow while the other days recede by surface value and a step of text tone. Modern is dark-first with a light rendition; Clean is light-first with a dark rendition. Both accept the same six accent swatches plus a custom hex, and the same light / auto / dark theme switch.

Density is moderate and legible: 13.5–14px rows, 14–16px gutters, cards that reach 270px tall on a laptop and stack single-column on a phone. Nothing in either skin is decorative for its own sake; the cover photo is the only imagery, and the only colour that is not the accent comes from content (the calendar tint on event rows, the goal's hue on its chip). The brand mark (three rounded diamonds with a burst cut-out, drawn in the accent) sits in the rail under both looks.

The confirmed anti-reference is the interchangeable productivity app. Clean answers it with paper and serif numerals; Modern answers it with the streaming title-card wall: a billboard cover that fades into the ground, a lit "today" tile, and a quiet rail.

**Key Characteristics:**

- Same DOM, two skins: every Modern rule is a `[data-look='modern']` override of a Clean rule, never a second component.
- Clean: paper tones, 1px rules, 14px cards, ink-tinted lift on today, serif date numerals and italics.
- Modern: cool-neutral tonal surfaces, no borders or rules on the week, 10px cards and 6px rows, grain and shadow on today only, Host Grotesk for everything.
- The accent has three jobs (checks, today's date, focus/selection) and under Modern no fourth; all other colour is content.
- Light and dark exist for both looks; the theme switch and the accent swatches are independent of the look.

## Colors

Two neutral families, one shared accent, and (under Modern) one content colour; hue never comes from decoration.

### Primary

- **Accent** (default Iris `{colors.accent-iris}`; Teal, Green, Amber, Rose, Graphite as the swatches; any custom hex): the user's colour, applied identically under both looks. Its jobs: the filled check on a done row, today's date (Clean: the day name and serif numeral turn accent; Modern: the date sits on a small accent pill in white), the selection tint (`--accent-soft`, the accent at 12%), focus outlines, the drag-over ring, the brand mark, and under Clean the active nav icon and count. Modern also uses it for `::selection`.

### Secondary

- **Calendar Blue** (`{colors.calendar-blue}`, Modern only): the tint behind event rows, at 11% on a receded day and 16% on today. It is content colour, not a brand colour; under Clean event rows carry no tint and show their time in muted tabular figures instead.
- **Goal hue** (per goal, set on the element as `--goal`): the chip's text is the goal hue mixed toward the ink (80% under Clean, 70% under Modern) and its ground is the hue at 12% (Clean) or 22% (Modern). Never fixed; always the goal's own.

### Neutral

Clean, light: **Paper** (`--bg`), **Panel** (the rail, `--panel`), **Card** (`--surface`), **Ink** (`--text`), **Muted** and **Faint** (secondary and tertiary text), **Rule** and **Rule-strong** (borders at rest and on hover). Clean, dark: the same eight roles on a warm near-black.

Modern adds two roles Clean does not have: **Quiet** (`--quiet`, the receded day card) and **Raise** (`--raise`, the raised control: ghost buttons, the ⋯ button, the active segment, the assistant launcher). In dark, the rail (`--panel`) is darker than the ground and the card is lighter, so depth reads as value order: rail < ground < quiet < card < raise. In light the order flips around white: ground `#eef0f3`, quiet `#f7f8fa`, card and raise `#ffffff`. `--border` still exists under Modern for panels and inputs outside the week, but no week surface uses it.

### Named Rules

**The Colour-From-Content Rule (Modern).** Under the Modern look, the only hues on the week are the accent (checks, today's date, focus, selection), the calendar tint on event rows, and each goal's own hue on its chip. Surfaces, text, rules and shadows are neutral. A new Modern surface that wants colour must get it from data it shows.

**The Ink Lift Rule (Clean).** Today's lift under Clean is tinted with the page's warm near-black (`rgb(28 26 22 / …)`), never with the accent. The accent marks the date; the shadow does not.

**The Same Accent Rule.** The accent tokens are defined once on `:root[data-accent]` and are not redefined per look or per theme. A look may change what the accent sits on; it may not change the accent.

## Typography

**Display Font (Clean):** Gabarito (with Hanken Grotesk, system sans)
**Body Font (Clean):** Hanken Grotesk (with system sans)
**Numeral Font (Clean):** Libre Caslon Display (with Georgia) — day-card date numerals only
**Italic Font (Clean):** Newsreader (with Georgia) — the intention line and day hints
**Single Face (Modern):** Host Grotesk (with system-ui) — every role; `--display`, `--serif` and `--body-serif` are all remapped to it

**Character:** Clean pairs a friendly geometric title face with a humanist body and lets two serifs speak only where the week is personal: the date numeral and the italic intention. Modern collapses the ramp to one grotesk at 500/600 and lets size, weight and tone carry the hierarchy; nothing on the week is italic or uppercase under Modern. All faces load from Google Fonts (`index.html`); none are self-hosted.

### Hierarchy

- **Display** (600, 34px, 1, -0.02em; Modern 600, 40px, 1.05, -0.02em; 30px on phones): the week title ("Week of …") and other view titles. Under Modern it sits on the cover billboard, pulled up 84px into the photo.
- **Numeral** (Clean only; Libre Caslon Display 400, 28px, 0.9, tabular): the date on each day card; accent on today. Modern replaces it with a 13px grotesk date in faint (12px/600 white on the accent pill for today).
- **Intention** (Newsreader italic 400, 17px, 1.4, max 640px; Modern Host Grotesk 400, 16px, 1.5, upright; 15px on phones): the editable line under the title; muted at rest, ink on focus, faint placeholder.
- **Title** (600, 20px, 1.25, -0.015em): the `h1` block inside a card or page. Same size under both looks, face follows the look.
- **Day name** (Clean 600, 11px, uppercase, 0.09em, muted; Modern 600, 15px, -0.01em, sentence case, muted, ink on today).
- **Day names (Modern)** (600, 15px, 1.3, -0.01em): the day-card heading, muted on receded days and ink on today; Clean sets the same words as an 11px uppercase label. The phone title steps down to 30px and the phone intention to 15px.
- **Body** (400, 13.5px, 1.5; Modern 14px, 1.45): rows, the add line, the day hint (Clean: Newsreader italic 14px; Modern: upright 14px). Under Modern row text is muted on receded days and ink on today; done rows are faint under both looks.
- **Label** (Clean 600, 11px, uppercase, 0.09em; panel titles 650, 10.5px, 0.08em; Modern 500, 12px, 0.06em, sentence case): nav section labels, panel titles, and under Clean the day name and the date line above the title. Small meta text runs at 12–13px (12.5px is the most-used size in the sheet).

### Named Rules

**The One Face Rule (Modern).** Under Modern, every role uses Host Grotesk; hierarchy is size and weight (400 / 500 / 600) and tone (ink / muted / faint), never a second face, italics or uppercase.

**The Serif-Where-Personal Rule (Clean).** The two serifs appear only on the day numeral (Libre Caslon Display) and the italic lines the person writes or reads as a note to themselves (Newsreader). Serif is not used for headings, labels or rows.

**The Recede-By-Tone Rule (Modern).** Days other than today are receded by surface value (`--quiet` vs `--surface`) and one step of text tone (muted vs ink), never by opacity.

## Layout

The app is a flex row: a rail (`.sidebar`, `--panel`; 248px under Clean, 224px under Modern) and a scrolling content column that is a named inline-size container (`content`), so a side panel (the assistant) narrows the week the same way a narrow window does. Content padding is 18px 36px 28px under Clean and 0 40px 32px under Modern (26px gutters when the assistant panel is open), where the cover bleeds full width by a matching negative margin.

The week is a ten-column grid: weekday cards span 2, the weekend spans 4, notes spans 6; gap 14px (Modern 16px); cards are at least 270px tall (weekend 190px). At 1100px the grid becomes six columns (weekdays 2, weekend 2, notes 6); at 760px it is a single column with auto rows, the rail collapses to a bar with a menu toggle, and the header stacks. Under Modern on phones the cover is 210px, the title 30px, the intention 15px, and the gutters 16px. Hover-only treatments are gated behind `@media (hover: hover)` throughout.

Spacing steps observed in the sheet: 2, 4, 6, 8, 10, 12, 14, 16 (row and control gaps cluster at 8–10px; card and grid gaps at 14–16px; section margins at 16–20px). The Clean header carries a 20px bottom margin after a 180px cover; the Modern header sits 84px up into a 240px cover and keeps 20px below.

**The Same-Grid Rule.** A look may restyle the week, but the ten-column grid, the card spans, the breakpoints and the reachability of every item, day and control are shared; Modern changes padding, radius, colour and depth, not structure.

## Elevation & Depth

Clean is a bordered, lightly shadowed system: every card has a 1px rule and a two-layer ambient shadow, hover swaps to the stronger rule and a larger lift, and today alone carries a four-layer ink-tinted lift with a faint ink radial wash. In dark, Clean's resting shadow becomes an inset 1px top highlight (a lit rim) and the lift adds deep black shadows.

Modern is tonal-first: the week has no borders and no rules, receded cards have no shadow at all, and depth is read from surface value (rail < ground < quiet < card < raise). Only today is lifted: a 2px translate, a film-grain SVG tile over the card colour, and a real offset-and-blur shadow. In dark the lift carries a 1px white rim (`0 0 0 1px rgb(255 255 255 / 7%)`) so the tile has an edge without a border. Raised controls (the ⋯ button, ghost buttons, the active segment, the launcher) take the small `--shadow`; floating panels (head menu, settings drawer, new-page panel) take `--shadow-lift` with no border.

### Shadow Vocabulary

- **Clean rest** (`0 1px 2px rgb(28 26 22 / 4%), 0 2px 8px rgb(28 26 22 / 4%)`; dark `inset 0 1px 0 rgb(255 255 255 / 4%)`): every card, active nav item and segment option at rest.
- **Clean lift** (`0 2px 4px rgb(28 26 22 / 5%), 0 8px 20px rgb(28 26 22 / 7%)`; dark `inset 0 1px 0 rgb(255 255 255 / 5.5%)`): card hover, the launcher.
- **Clean today** (`--card-lift`: four ink-tinted layers to `0 24px 40px -16px rgb(28 26 22 / 12%)`; hover deepens each layer; dark adds `0 12px 24px -8px rgb(0 0 0 / 40%), 0 24px 40px -16px rgb(0 0 0 / 45%)`): today's card only.
- **Modern rest** (`0 1px 2px rgb(23 25 28 / 6%)`; dark `inset 0 1px 0 rgb(255 255 255 / 6%)`): raised controls, the active nav tile, the active segment option.
- **Modern lift / today** (`0 14px 32px -14px rgb(23 25 28 / 24%), 0 2px 6px -2px rgb(23 25 28 / 10%)`; dark `0 0 0 1px rgb(255 255 255 / 7%), 0 18px 40px -12px rgb(0 0 0 / 85%), 0 4px 10px -4px rgb(0 0 0 / 60%)`): today's card, floating panels, the launcher; hover steps to `--card-lift-hover`.
- **Grain** (`--grain`, an SVG fractal-noise tile, 160px, alpha 0.07 in light and 0.11 in dark) and **Field** (`--field`, a top-left radial sheen): layered on today's card, the cover placeholder, and the coverless week header under Modern.

### Named Rules

**The Today-Only Lift Rule.** Under both looks, the only card that leaves the plane at rest is today. Under Modern the other cards carry no shadow and no border; under Clean they carry the resting rule and shadow and gain lift only on hover.

**The No-Line Rule (Modern).** No week surface under Modern has a border, a divider or an underline rule: not the rail edge, the day head, the sidebar foot, the segment, the cover or the chips. Edges are made by value and, in dark, by the 1px rim inside the shadow.

## Shapes

Clean is softly rounded and bordered: 14px cards, 16px cover, 9px nav tiles, 8px buttons and the segment (6px options), 5px checks, pill (99px) goal chips and launcher, round (50%) swatches and dots. Modern tightens every corner a step and drops the borders: 10px cards and floating panels, 8px nav tiles, buttons, segment and launcher, 6px rows, 4px checks, chips and the today date pill; the cover is square-cornered and full-bleed (0 radius). 50% stays for swatches and dots under both.

**The One-Step-Tighter Rule (Modern).** Modern radii are the Clean radius one or two steps down (14→10, 9→8, 5→4, 99→4 on chips, 99→8 on the launcher); nothing under Modern is a pill except round swatches.

## Components

### Sidebar rail

- **Clean:** 248px, `--panel`, 1px right rule; nav items 13.5px with a 9px radius and a transparent 1px border; the active item is a card (`--surface`, `--border`, resting shadow, 500) whose icon and count turn accent (count on `--accent-soft`); section labels are 11px uppercase 0.09em faint; the ⌘K hint is a small bordered key.
- **Modern:** no right rule, padding 16px 14px 18px; items 14px/500 muted with an 8px radius and 10px gap; the active item is a tile (`--surface`, resting shadow, ink, 600) with an ink icon and a faint, unboxed count; labels 12px/0.06em sentence case; the key hint is bare faint text; the sidebar foot has no top rule; the brand mark loses its drop shadow.
- **Phones (≤760px):** collapses to a bar with a menu toggle; the menu slides open with staggered item delays.

### Header and cover

- **Clean:** 180px cover, 16px radius, 1px rule, resting shadow, a 70px bottom scrim (`transparent → rgb(20 18 15 / 22%)`); with no cover, an accent-gradient placeholder. Above the title an 11px uppercase accent line carries the week's dates; the title is Gabarito 34px; the intention is Newsreader italic 17px.
- **Modern:** 240px full-bleed billboard (210px on phones), square, no rule, no shadow; the whole cover is covered by the scrim `--scrim`, which is transparent through the top of the photo and reaches the ground colour before the text band (light: clear to 46%, 78% ground at 70%, solid at 84%; dark: clear to 28%, 70% at 68%, solid at 90%). The title (Host Grotesk 40px/600) and intention pull up 84px into the fade; the week's dates move down beside the count as 13px muted tabular text followed by a `·`; the cover's own controls and credit move to the top (12px) and lose their borders. With no cover, the header still carries `--grain` and `--field` masked out toward the bottom; the placeholder cover is 168px of grain and field with no scrim.
- **Tools:** the ⋯ button is 28px bordered-on-hover under Clean and a 32px `--raise` tile with the resting shadow under Modern (hover brightens 6%).

### Day cards

- **Clean:** `--surface`, 1px `--border`, 14px radius, resting shadow, padding 14px 16px 12px; hover swaps to `--border-strong` and `--shadow-lift` over 0.18s. Day head has a bottom rule; day name 11px uppercase; month 10.5px uppercase faint; numeral Libre Caslon Display 28px. Today: border transparent, an ink radial wash over the card, `--card-lift`, day-head rule tinted 35% accent, name and numeral in accent.
- **Modern:** `--quiet`, no border, 10px radius, no shadow, no hover change; day head has no rule and an 8px gap; name 15px/600 muted; month and date 13px faint sentence case. Today: `--grain` over `--surface`, `--card-lift`, `translateY(-2px)`, name in ink, date on a 4px accent pill (12px/600 white, padding 1px 7px).
- **Drag-over:** Clean turns the border accent; Modern draws a 1.5px accent ring as a shadow.

### Rows and checks

- **Row:** flex, 8px gap, 3.5px vertical padding under Clean; under Modern 10px gap, 5px 8px padding on a 6px radius with a -8px horizontal margin so the strip sits flush to the card text. Event rows show their time first in muted tabular figures (Clean) or on a Calendar Blue strip (Modern). Selected rows sit on `--accent-soft` with a 3px `--accent-soft` halo (Clean) or the tint alone (Modern). Done rows go faint.
- **Check:** 16px, 1.5px stroke; Clean 5px radius on `--border-strong`; Modern 4px on `--faint` (muted on today). Done fills the accent with a white glyph under Clean and turns the stroke accent under Modern. Transition: 0.12s ease on border-colour and background under Clean; Modern eases the fill out over 0.18s `cubic-bezier(0.22, 1, 0.36, 1)`, its one authored moment.
- **Goal chip:** Clean is a pill, 11px, 17px line, text the goal hue at 80% toward ink on the hue at 12%; the "plain" variant is bordered and muted. Modern is a 4px chip, 12px/600, hue at 70% toward ink on the hue at 22%. Hover underlines.
- **Add line:** 13.5px (Modern 14px, faint) with a faint placeholder; the empty focused line prompts "Type '/' for options".

### Buttons

- **Ghost:** 12.5px muted on `--surface` with a 1px rule and 8px radius (Clean); under Modern ink on `--raise`, no border, resting shadow.
- **Focus:** the shared focus treatment is a 2px accent outline (`outline: 2px solid var(--accent)`, offset 1–2px); inputs use a 3px `--accent-soft` ring. Transitions on controls run 0.12–0.15s ease.

### Settings segment (look, theme, goal marker, done placement)

- **Clean:** `--hover` track with a 1px rule, 8px radius, 2px padding; options 11.5px muted with a 6px radius; the active option is a `--surface` card with the resting shadow, ink, 600. The look options are set in their own face (Hanken Grotesk for "Clean", Host Grotesk for "Modern").
- **Modern:** `--bg` track, no rule; options 12.5px/500; the active option sits on `--raise` with the resting shadow. The active accent swatch rings itself in `--surface` then accent (Clean rings in `--panel`).

### Assistant launcher

- **Clean:** fixed bottom-right (24px), 44px pill on `--surface` with a `--border-strong` rule, lift shadow plus a 12px/32px black shadow, 13.5px muted; 0.2s spring transform on hover; 2px accent outline on focus.
- **Modern:** 40px, 8px radius, `--raise`, no border, `--shadow-lift`, 14px/500 ink; hover steps to `--card-lift-hover`.

### Motion

Observed values only: control colour and border transitions at 0.12s ease; card border and shadow at 0.18s ease; opacity at 0.12–0.15s; the launcher transform at 0.2s `cubic-bezier(0.2, 0.8, 0.2, 1)`; the settings drawer enters over 0.46s `cubic-bezier(0.22, 1, 0.36, 1)`; collapsible sections at 0.32s `cubic-bezier(0.2, 0.7, 0.2, 1)`. `prefers-reduced-motion` disables the decorative animations (drawer, toast, palette, flash, busy states) rather than the state transitions. The Modern block adds one timing of its own, the 0.18s ease-out check fill; everything else it inherits from Clean.

## Do's and Don'ts

### Do:

- **Do** write every Modern rule as a `[data-look='modern']` override of the Clean rule on the same element; the two looks share one DOM and one set of class names.
- **Do** keep the accent's jobs to checks, today's date, focus, selection and drag-over, and under Modern let all other colour come from content (Calendar Blue on events, the goal's own hue on chips).
- **Do** make today the only card lifted at rest (Clean `--card-lift`; Modern grain + `--card-lift` + a 2px rise) and recede the other days by surface value and a step of text tone.
- **Do** end the Modern cover scrim in the ground colour before the title band (solid by 84% in light, 90% in dark) so the title sits on ground, not on photo.
- **Do** keep the ten-column grid, the card spans, the 1100px and 760px breakpoints, and the reachability of every item, day and control under any look.
- **Do** use the shared 2px accent outline for keyboard focus and the 0.12s ease for control state changes.

### Don't:

- **Don't** add borders, dividers or underline rules to any week surface under Modern; edges come from value and, in dark, the 1px rim inside the lift shadow.
- **Don't** use a second face, italics or uppercase under Modern; Host Grotesk at 400/500/600 carries the whole ramp.
- **Don't** put a serif anywhere under Clean except the day numeral (Libre Caslon Display) and the personal italic lines (Newsreader).
- **Don't** tint a shadow with the accent under either look, or dim receded days with opacity.
- **Don't** redefine the accent, the theme switch or the grid per look; a look changes material, not identity or structure.
- **Don't** document a timing the stylesheet does not carry; the Modern check fill (0.18s ease-out) is the only Modern-specific one, and Clean's controls stay at 0.12s ease.
