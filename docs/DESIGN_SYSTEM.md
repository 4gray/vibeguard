# VibeGuard design system

**Binding for every change to the UI**, whoever writes it: a person, Claude Code, Cursor, or any other agent. If a change needs to break a rule here, change this file in the same pull request and say why.

- What the app should feel like and the Paper palette in full: [`DESIGN.md`](../DESIGN.md).
- Who it is for and the product principles: [`PRODUCT.md`](../PRODUCT.md).
- The approved screens it started from: [`docs/design/mockups-v2.html`](design/mockups-v2.html).
- The source of truth for colours: [`src/shared/themes.ts`](../src/shared/themes.ts). For everything else: [`src/renderer/src/styles.css`](../src/renderer/src/styles.css) and [`components/ui.tsx`](../src/renderer/src/components/ui.tsx).

When this file and the code disagree, the code shows what exists and this file says what is allowed. Before adding something new, find the closest existing screen and copy its pattern.

## 1. The idea in one paragraph

A timetable for pull requests. Rows of plain text, ruled with thin lines, read left to right: which PR, can it go, how risky, why. When everything runs on time the screen is almost colourless; colour appears only where something needs the user. Dense and calm: 13px text, tabular figures, structure from lines and alignment instead of boxes. The one raised surface on a PR is the verdict band, because that is the answer.

Five principles carry over into every screen:

1. **Quiet when fine.** If it does not need the user's action, it is ink or faint text.
2. **Every claim has a source.** A rule shows its file or page, a risk factor its points, a number where it came from.
3. **Deterministic first.** The merge answer is computed; the agent explains and adds evidence.
4. **Read-only by default.** Anything that changes code, posts or deletes asks first.
5. **The active model is visible**, and so is what it cost.

## 2. Colour

### Tokens

`styles.css` never names a colour. It reads these custom properties, which `lib/theme.ts` sets on `<html>` from the active palette:

| Token | Role |
|---|---|
| `--paper` | content surface |
| `--rail` | title bar, side rail, settings aside |
| `--sheet` | raised reading surface: verdict band, inputs, the selected row, previews |
| `--ink`, `--ink-2`, `--ink-3` | text: primary, secondary, faint (faint is for everything that is fine) |
| `--rule`, `--rule-strong` | row lines; strong under table headers and on outline controls |
| `--sel`, `--on-sel`, `--sel-wash` | the selection and the one primary action; text on it; the user's own chat messages |
| `--fail`, `--fail-wash`, `--fail-ink` | blockers, failing gates and steps, high Bugbot notes; the wash only behind failure logs |
| `--warn`, `--warn-wash` | medium risk, rule warnings, medium Bugbot notes, a missing ticket |
| `--ok` | sparingly: "approved", met acceptance criteria. Passing things are otherwise plain ink |
| `--hover` | hover on rail items and tabs |
| `--add-wash`, `--add-mark`, `--del-wash`, `--del-mark` | diffs, the only place colour appears in bulk |
| `--viz-1…3`, `--viz-grid`, `--viz-area` | charts: one slate ramp. Data is never coloured by the signal tokens, except `--warn` for "needs a look" |

`color-mix(in srgb, var(--token) N%, transparent)` is fine for a tint of an existing token. A new token goes into `Palette` in `themes.ts` and gets a value in **every** theme, light and dark.

### Rules

- **The Late Train Rule.** Never colour a passing state to make it look nice. A healthy list looks almost monochrome.
- **The One Selection Rule.** One primary button per view. Selection and the primary action share `--sel`; nothing else may use it (no coloured links, headings or icons).
- **Priorities are words in signal colours:** P0 `--fail`, P1 `--warn`, P2 `--ink`, P3 `--ink-3`. No new colours for categories, kinds or people.
- **Shadows are black and few.** Only `rgba(0, 0, 0, a)`, and only the ones already in `styles.css`: rail selection `0 1px 2px rgba(0,0,0,.06)`, verdict band and sticky apply band `0 1px 2px rgba(0,0,0,.05), 0 6px 16px -10px rgba(0,0,0,.18)`, popovers and toasts `0 1px 2px rgba(0,0,0,.08), 0 12px 32px -12px rgba(0,0,0,.35)`.

### Themes

Every theme fills the same tokens and has a light and a dark side. **Settings → Appearance** picks the theme and pins light, dark or the system setting.

| Id | Name (EN / RU) | Character |
|---|---|---|
| `midnight` | Midnight / Полночь | **The default: a fresh install opens in Midnight, dark.** Deep blue-black at night, cool grey by day, cornflower selection |
| `cream` | Cream and graphite / Крем и графит | Cream by day, soft warm graphite at night, a clay selection; failures lean crimson so they never read as the selection |
| `paper` | Paper / Бумага | The original timetable: warm paper, cobalt selection, warm graphite at night. Its values are in `DESIGN.md` |
| `slate` | Slate / Сланец | Cool greys, indigo selection |
| `daltonized` | Colour-blind friendly / Для дальтоников | Blue for added and fine, orange for removed and failing; red and green never carry meaning alone |
| `contrast` | High contrast / Контрастная | Pure white and black, firm rules, saturated diffs |

The default lives in `DEFAULT_APPEARANCE` in `themes.ts`. A stored choice always wins over it.

A new theme or a changed value must pass the floors in `themes.test.ts` on both sides: ink on paper and sheet 12:1, secondary text 6.5:1, faint text 4.5:1, code on diff rows 10:1 (8:1 on word marks), every signal colour 4.5:1 on paper and sheet, and diff washes visibly apart from the page. Add the theme to `THEME_IDS`, `THEMES`, and its name and one-line note to both string files. Make your own palette; never copy another product's exact colours.

## 3. Typography

One family, **Geist**, self-hosted through `@fontsource`; **Geist Mono** (`var(--mono)` or the `.mono` class) only for strings a machine would recognise: branches, files, SHAs, keys, globs, regexes, YAML, logs. Never mono for headings, numbers or emphasis. No other fonts.

| Role | Weight / size | Where |
|---|---|---|
| Headline | 600, 22px, −0.025em | screen titles; PR titles 21px |
| Title | 600, 17px, −0.02em | verdict headline, risk level |
| Section | 600, 13–14px | column and settings section headings |
| Body | 400, 13px / 1.45 | table cells, notes, chat. PR titles in the list: 500 at 13.5px |
| Label | 500, 12px, `--ink-3` | table headers, rail group headings, help text |
| Code | Geist Mono 12px, −0.01em | see above |

Body text has `font-feature-settings: 'tnum' 1, 'ss01' 1`, so numbers line up like a timetable. Weights are 400, 500 and 600; 700 is only the wordmark. Don't add sizes between these steps; 11px is the floor (keyboard hints, tiny counts).

## 4. Layout, spacing, shape

- Shell: 44px top bar, 236px expanded rail or 56px collapsed rail, content on `--paper`. Minimum window 1180 × 760.
- Content pages: 28px side padding. Tables: 11px × 10px cells, a `--rule-strong` line under the header, `--rule` between rows, group rows for stacks.
- PR page: header, stack rail, verdict band, the numbered **To unblock** list, and a single column of fold rows, closed by default. The chat panel is hidden until the user opens it (⌘J); open, it is 384px wide.
- Settings: dedicated sidebar navigation and a form, with an optional contextual aside on `--rail`.
- Radii: 2px readiness ticks, 4–5px rail items, tabs and small buttons, 6px buttons and inputs, 8px the verdict band, compose box, previews, popovers and toasts. Avatars and stack-line dots are the only circles.
- Depth is tonal (paper → sheet), not shadows (see the shadow list above).

## 5. Components: what to use

| Need | Use | Look in |
|---|---|---|
| A list of things | a full-width table (`table.tt`) or plain rows divided by `--rule` | `PrList.tsx`, `Inbox.tsx` |
| Readiness | five ticks in fixed order (pipeline · review · Bugbot · rules · merge): filled ink = pass, outline = waiting, `--fail` / `--warn` = needs action | `GateTicks` in `ui.tsx` |
| The answer on a PR | the verdict band with five gates in a row and a 3px top rule for a blocked PR | `.verdict`, `.gl` |
| Status of one thing | a word, coloured only if it needs action (`.bad`, `.warn`, `.quiet`) | `styles.css` |
| A priority | `Priority` (P0–P3 as text) | `ui.tsx` |
| Switch between views | segmented text tabs (`.seg`): the active one is an ink pill with paper text, count at 65% opacity | `PrList.tsx` |
| On / off | `Switch` (30 × 18px, ink when on) | `ui.tsx` |
| Pick one of a few | `SelectField` or `.seg` with `role="radio"` | `ui.tsx`, `Appearance.tsx` |
| Actions | `.btn` outline on sheet; `.btn.primary` once per view; `.btn.ghost` for secondary toggles; `.linkish` for inline actions | `styles.css` |
| Progressive disclosure | a fold row with a label, one-line summary and metadata, closed by default. What needs action is listed above the folds (the PR's To unblock list, Health's Fix now tab), not opened in place | `PrDetail.tsx`, `Health.tsx` |
| What blocks a merge | **To unblock**: numbered rows under the verdict, one per blocker in gate order, each with its source and one inline action (`Fix`, `Open the log`, `Details`). Built from the gates, never from the agent's words | `Unblock` in `PrDetail.tsx` |
| A long list of work | tabs by priority (Inbox: Now = P0–P1, Next = P2, Some day = P3) and group rows by pull request; finished states go into one History menu, not more tabs. Rows are one line: priority, title, a faint category and age | `Inbox.tsx` |
| Many decisions of one kind | one at a time: the claim as a title, one line of why, the strongest source, then the decision and Skip; the rest below as quiet Up next rows | `ReviewQueue` in `Memory.tsx` |
| Actions on one thing | at most four visible: the primary, one or two outline or ghost buttons, then a `⋯` menu for the rest. Related outward actions share one menu (Hand off: handoff, Cursor, Jira) | `Inbox.tsx` |
| Keyboard hints | one faint row of `kbd` keys under a list (11px, `--ink-3`); plain letter keys only act when nothing is being typed and no popover is open | `Inbox.tsx` |
| What to do next (chat, follow-ups) | **quiet "Next" rows** (`.next .it`): faint text with a small icon, actions appear on hover and focus. Never a row of chips | `PrDetail.tsx` |
| Help or explanation | at most one `.help` line in `--ink-3` per screen, for what the user must know to act (why a button is disabled). Everything else goes into the control's `title` or an `info` utility icon in the header | everywhere |
| Nothing to show | one plain sentence in `.empty`, saying what will appear and when | `Inbox.tsx` |
| Something finished in the background | a toast (`.toast`) or the title-bar list, never a modal | `AssessNotices.tsx` |
| Charts | the small SVG helpers in `charts.tsx` with the `--viz` ramp. No chart library | `charts.tsx` |
| Icons | only the stroke icons in `Icon` (`ui.tsx`), 16px in the rail and 14px elsewhere, `currentColor`. Add a path there rather than importing an icon set | `ui.tsx` |

## 6. What not to build

- No cards, chips, badges, pills, tags or status dots. A count is a number in a cell; a state is a word.
- Pair icons with words. The collapsed rail and utility controls in the top bar or screen headers and table actions may use an icon alone with a tooltip and a localized accessible label. No coloured icons or emoji.
- No new colours, gradients or decorative backgrounds. No glass, glow or blur.
- No borders around groups of rows: rules and whitespace separate them.
- No second primary button, and no `--sel` on anything that is not the selection or the primary action.
- No modal for something that can be a row, an inline form or a toast. Destructive and outward-facing actions do get an explicit confirmation.
- No scores without a source (no "health 0–100"), no LLM verdict in place of a computed one.
- No hiding the active model.

## 7. Words and languages

- Every string a user can read lives in `src/renderer/src/i18n/en.ts` **and** `ru.ts`, under the same key. `en` is typed as `Strings` (the shape of `ru`), so a missing key fails `pnpm typecheck`. Components read `t.…`; they never contain words, Cyrillic, or language checks.
- English is the default UI language; Russian is a switch in Settings → Appearance. The agent answers in the UI language. Repository docs, code and demo data are in English.
- Product names (Jira, Bitbucket, Cursor, Bugbot, Confluence, GitHub, Git, GitButler) and machine strings (branch names, keys, globs) are not translated.
- Sentence case for everything, including buttons and headings. No exclamation marks. Short verbs on buttons ("Save", "Send", "Do now").
- Typography in strings: `…` not `...`; English uses ’ and “ ”; Russian uses «» and „“, ё where it belongs. Plurals go through the helpers at the top of each string file, never `n + 's'`.
- Say what happened and what to do next, plainly: "Cursor not connected", not "Oops! Something went wrong". Demo data is always labelled as demo.

## 8. Accessibility

- Contrast floors in `themes.test.ts` hold for every theme and both sides.
- Focus is always visible: `:focus-visible` draws a 2px `--sel` outline. Don't remove it.
- Radio groups use `role="radiogroup"` / `role="radio"` with `aria-checked`; icon-only buttons have an `aria-label` from i18n.
- Meaning never rests on colour alone: a failing gate is also a word and a position, a diff line also has + or −.

## 9. Checking your work

1. `pnpm design:check`, `pnpm typecheck`, `pnpm lint`, `pnpm test`.
2. Review the screen in **English** in **light and dark** mode, using at least Midnight and Paper.
   - With Electron: `pnpm build`, then `VG_APPEARANCE=midnight:dark VG_SCREENSHOTS=<dir> pnpm dev` captures the main screens.
   - Without Electron (cloud sandboxes): drive the renderer with Vite and Playwright, as earlier screenshot scripts in this repo's PRs do.
3. Put English before/after screenshots in the pull request. Capture another language only when the user requests it.

## 10. What the machine checks

`scripts/design-check.mjs` runs in the pre-commit hook (`.githooks/pre-commit`, installed by `pnpm install` through the `prepare` script) on staged files, and in CI on the whole renderer. It is a set of regexes, cheap on purpose, and catches the mechanical part of this file:

| Rule | Fails on |
|---|---|
| `colour` | hex, `rgb()`, `hsl()` or named colours anywhere in `src/renderer` (palettes belong in `src/shared/themes.ts`). Black shadows and alpha masks are allowed |
| `font` | any font family other than Geist, Geist Mono and generic fallbacks; any `fontFamily` in TSX |
| `i18n` | words between JSX tags, literal `title` / `placeholder` / `aria-label` / `alt` / `label` attributes, Cyrillic outside `ru.ts` |
| `vocabulary` | class names with chip, badge, pill, card, tag or status-dot |
| `emoji` | emoji in renderer code or strings |

A line that must break a rule carries `design-allow: <reason>` in a comment on the same line or the line above. The reason is required, and every allow should be explainable from this file. Skip the hook once with `git commit --no-verify`; CI still runs.

The rest (one primary action per view, quiet states, the right component) is for review: agents read this file before UI work, and reviewers point to its sections.

## 11. Known debt

- The chart ramp (`--viz-*` in `styles.css`) follows light and dark but not the theme, and the text on the impact grid uses fixed colours. Move it into `Palette` when charts get more use.
- `.refchip` (thread references in chat) is a tinted label that predates this file. Replace it with a plain text link when changing thread references.
