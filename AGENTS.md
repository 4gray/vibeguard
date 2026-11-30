# Agents working on VibeGuard

VibeGuard is an Electron + React + TypeScript desktop app: a per-repo agent harness over Bitbucket Cloud pull requests. Start with `README.md` (setup, layout) and `PRODUCT.md` (who it is for, principles).

## UI work: the design system is binding

Before you add or change anything a user sees (components, styles, strings, screens), read **[`docs/DESIGN_SYSTEM.md`](docs/DESIGN_SYSTEM.md)** and follow it. In short:

- Colours only through palette tokens (`var(--ink)`, `var(--sel)`, …). Raw colours live only in `src/shared/themes.ts`; every theme (Midnight, Cream and graphite, Paper, Slate, Colour-blind friendly, High contrast), light and dark, fills the same tokens and passes `themes.test.ts`.
- Colour only for action: `--fail` and `--warn` for what needs the user, `--sel` for the selection and the one primary button per view. Passing states stay ink or faint.
- Geist for text, Geist Mono only for machine strings (branches, files, SHAs, keys, regexes). No other fonts.
- No cards, chips, badges, pills, tags, status dots, emoji or icons instead of words. Use table rows, rules, words, readiness ticks and quiet "Next" rows.
- Every visible string goes into both `src/renderer/src/i18n/en.ts` and `ru.ts`. English is the default UI language.
- Check the UI in English in light and dark mode. Capture and attach English screenshots only, unless the user requests another language.

`pnpm design:check` enforces the mechanical part (it also runs in the pre-commit hook and CI). Fix what it reports rather than adding `design-allow` comments; an allow needs a reason the design system can explain.

## Before you open a pull request

`pnpm typecheck && pnpm lint && pnpm design:check && pnpm test`. Repository docs, code comments and demo data are in English.
