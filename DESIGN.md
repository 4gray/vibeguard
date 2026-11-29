---
name: VibeGuard
description: A timetable for your pull requests — quiet when things are fine, ink-heavy where they are not.
colors:
  paper: '#f4f3ef'
  rail-stone: '#eae8e2'
  sheet: '#fbfaf7'
  ink: '#16171a'
  ink-soft: '#4a4d55'
  ink-faint: '#676a72'
  rule: '#d9d6ce'
  rule-strong: '#bfbcb3'
  selection-cobalt: '#2846a8'
  selection-wash: '#e3e8f6'
  fail-brick: '#b3261e'
  fail-wash: '#f7e4e1'
  warn-ochre: '#8a5a00'
  warn-wash: '#f5ecd6'
  ok-moss: '#2f6b3a'
typography:
  headline:
    fontFamily: Geist
    fontSize: 22px
    fontWeight: 600
    letterSpacing: -0.025em
  title:
    fontFamily: Geist
    fontSize: 17px
    fontWeight: 600
    letterSpacing: -0.02em
  section:
    fontFamily: Geist
    fontSize: 14px
    fontWeight: 600
  body:
    fontFamily: Geist
    fontSize: 13px
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: '"tnum" 1, "ss01" 1'
  label:
    fontFamily: Geist
    fontSize: 12px
    fontWeight: 500
  code:
    fontFamily: Geist Mono
    fontSize: 12px
    letterSpacing: -0.01em
rounded:
  tick: 2px
  control: 5px
  field: 6px
  panel: 8px
spacing:
  page-x: 28px
  cell-y: 11px
  cell-x: 10px
  section-gap: 26px
components:
  button:
    backgroundColor: '{colors.sheet}'
    textColor: '{colors.ink}'
    rounded: '{rounded.field}'
    padding: 6px 12px
  button-primary:
    backgroundColor: '{colors.selection-cobalt}'
    textColor: '#ffffff'
    rounded: '{rounded.field}'
    padding: 6px 12px
  button-ghost:
    backgroundColor: transparent
    textColor: '{colors.ink-soft}'
  input:
    backgroundColor: '{colors.sheet}'
    textColor: '{colors.ink}'
    rounded: '{rounded.field}'
    padding: 7px 10px
  segmented-on:
    backgroundColor: '{colors.ink}'
    textColor: '{colors.paper}'
    rounded: '{rounded.control}'
    padding: 4px 10px
---

# Design System: VibeGuard

> The binding rules for building UI (tokens, components, strings, checks) are in [`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md). This file describes the look.

## Overview

**Creative North Star: "The Timetable"**

A departures board for pull requests. Rows of plain text on warm paper, ruled with thin lines, read left to right: which PR, can it go, how risky, why. When everything runs on time the board is almost colourless; colour appears only where a train is late. The user should be able to scan the list in a second and see only the two or three things that need them.

Density is high and calm: 13px body, tabular figures, no cards, no chips, no status dots, no icons standing in for words. Structure comes from rules (lines) and alignment, not from boxes. The one raised surface is the verdict band on a PR, because that is the answer.

**Key Characteristics:**
- Warm neutral paper, a second neutral for the rail, a lighter sheet for what you read.
- Colour only for action: brick for blockers, ochre for warnings, cobalt for selection and the one primary action.
- Geist for everything; Geist Mono only for branches, files, SHAs, keys and regexes.
- Readiness as five ticks in fixed order: filled = passed, outline = waiting, coloured = needs action.
- The active model is always on screen (title bar, verdict, chat).

## Colors

Two warm neutrals and ink; colour is a signal, never decoration.

The values below are the **Paper** theme, light side, where the timetable started. The app now opens in **Midnight, dark** by default. Every theme in `src/shared/themes.ts` (Midnight, Cream and graphite, Paper, Slate, Colour-blind friendly, High contrast, each light and dark) fills the same roles, and `styles.css` only reads tokens. A new theme keeps the rules below and passes the contrast floors in `themes.test.ts`: body text 12:1, faint text 4.5:1, code on diff rows 10:1.

### Primary
- **Selection Cobalt** (#2846a8): the current selection and the single primary action per view (Save, Send). Its wash (#e3e8f6) marks the user's own chat messages.

### Signals
- **Fail Brick** (#b3261e): a failing gate, a blocker count, a failed pipeline step, a high Bugbot note. Wash #f7e4e1 behind failure logs only.
- **Warn Ochre** (#8a5a00): medium risk, rule warnings, medium Bugbot notes, a missing Jira ticket.
- **Ok Moss** (#2f6b3a): used sparingly for "approved" and met acceptance criteria; passing things are otherwise plain ink.

### Neutral
- **Paper** (#f4f3ef): content surface.
- **Rail Stone** (#eae8e2): title bar, side rail, settings aside.
- **Sheet** (#fbfaf7): raised reading surfaces — verdict band, inputs, selected row, YAML preview.
- **Ink / Soft / Faint** (#16171a / #4a4d55 / #676a72): text hierarchy; faint is for everything that is fine.
- **Rule / Rule Strong** (#d9d6ce / #bfbcb3): row lines; strong under table headers and on outline controls.

### Named Rules
**The Late Train Rule.** If it does not need the user's action, it is ink or faint. Never colour a passing state to make it look nice.

**The One Cobalt Rule.** One primary button per view. Selection and primary action share the colour; nothing else may use it.

## Typography

**Body Font:** Geist (self-hosted via @fontsource, fallback ui-sans-serif)
**Mono Font:** Geist Mono (branches, files, SHAs, keys, regexes, YAML)

**Character:** One neutral grotesk at small sizes with tabular figures, so numbers line up like a timetable.

### Hierarchy
- **Headline** (600, 22px, −0.025em): screen titles ("My pull requests", repo name). PR titles use 21px.
- **Title** (600, 17px, −0.02em): verdict headline and risk level.
- **Section** (600, 13–14px): column and settings section headings.
- **Body** (400, 13px/1.45): table cells, notes, chat. PR titles in the list are 500 at 13.5px.
- **Label** (500, 12px, faint): table headers, rail group headings, help text.

### Named Rules
**The Mono Means Machine Rule.** Mono is only for strings a machine would recognise. Never for headings, numbers or emphasis.

## Layout

A fixed shell: 48px title bar across the top, 232px rail on the left, content on paper. Content pages use 28px side padding. The list is a full-width table with 11px × 10px cells and group rows for stacks. The PR detail stacks header, stack rail and verdict band, then three columns (300px facts · flexible rules · 360px chat) separated by rules. Settings is a form with a 380px aside on the rail colour. Minimum window 1180 × 760.

## Elevation & Depth

Flat by default; depth is tonal (paper → sheet). Two shadows exist:
- **Rail selection** (`0 1px 2px rgba(0,0,0,.06)`): the selected rail item.
- **Verdict band** (`0 1px 2px rgba(0,0,0,.05), 0 6px 16px -10px rgba(0,0,0,.18)`): the answer on a PR page. Nothing else floats.

## Shapes

Small radii: 2px for readiness ticks, 5px for rail items and segmented tabs, 6px for buttons and inputs, 8px for the verdict band, compose box and YAML panel. Avatars and the stack-line dots are the only circles. The stack line is a 1.5px faint rule with hollow 8px dots; a filled dot means merged.

## Components

- **Readiness ticks:** five 10 × 14px bars, 3px gap. Filled ink = pass, outline = pending, brick = fail, ochre = warn.
- **Gate strip (verdict):** five columns with a 3px top border in the same state colours, gate name bold, detail below.
- **Buttons:** outline on sheet; primary in cobalt; ghost for secondary toggles such as sorting.
- **Segmented tabs:** text tabs; the active one is an ink pill with paper text, count at 65% opacity.
- **Switch:** 30 × 18px, ink when on, rule-strong when off.
- **Rules table:** verdict word in a 56px column (Fail brick, Warn ochre, Pass faint), title bold, source faint, evidence in mono.

## Do's and Don'ts

- Do let a healthy list look almost monochrome.
- Do show the source of every rule and the points of every risk factor.
- Don't add cards, chips, badges or status dots.
- Don't use cobalt for anything but selection and the one primary action.
- Don't hide the active model.
