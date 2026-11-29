#!/usr/bin/env node
// Mechanical checks for docs/DESIGN_SYSTEM.md. Cheap on purpose: regexes over the renderer, no AST, no dependencies.
// It catches what a reviewer would otherwise have to spot by eye: raw colours, foreign fonts, UI words that skip i18n,
// and the component vocabulary the design forbids (chips, badges, pills, cards, status dots).
//
//   node scripts/design-check.mjs            check the whole renderer
//   node scripts/design-check.mjs a.tsx b.css  check only these files (the pre-commit hook passes staged files)
//
// To keep a line on purpose, mark it on the same line or the line above:
//   /* design-allow: why */   or   // design-allow: why
// A reason is required. Prefer fixing the line; every allow is a debt the spec has to explain.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { extname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const RENDERER = join('src', 'renderer', 'src')
const EXTS = new Set(['.css', '.ts', '.tsx'])

/** Files that may hold raw colours or words: palettes and the string tables. */
const COLOUR_HOME = ['src/shared/themes.ts']
const STRING_HOME = ['src/renderer/src/i18n/en.ts', 'src/renderer/src/i18n/ru.ts']

const FONT_OK = new Set(['geist', 'mono', 'ui-sans-serif', 'ui-monospace', 'monospace', 'sans-serif', 'inherit'])
const FONT_SKIP = /^(normal|italic|bold|bolder|lighter|small-caps|\d{3}|[\d.]+(px|em|rem|%)?)$/i
const FORBIDDEN_CLASS = /\b(chips?|badges?|pills?|cards?|status-dots?|tags?)\b/

const posix = (p) => p.split(sep).join('/')

function walk(dir) {
  const out = []
  for (const name of readdirSync(dir)) {
    const full = join(dir, name)
    if (statSync(full).isDirectory()) out.push(...walk(full))
    else if (EXTS.has(extname(name))) out.push(full)
  }
  return out
}

function allowed(lines, i) {
  const ok = (l) => /design-allow:\s*[\p{L}\d]/u.test(l ?? '')
  return ok(lines[i]) || ok(lines[i - 1])
}

/** Raw colours: hex, rgb()/hsl() and named colours. Black shadows and alpha masks are part of the elevation rules. */
function colourHits(line, isCss) {
  const hits = []
  const code = isCss ? line.replace(/\/\*.*?\*\//g, '') : line.replace(/\/\/.*$/, '')
  const shadowOrMask = /box-shadow|mask-image|boxShadow/.test(code)
  for (const m of code.matchAll(/(?<![\w&/-])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g)) {
    if (!isCss && !/['"`(\s:]/.test(code[m.index - 1] ?? '')) continue
    if (shadowOrMask && /^#0{3,8}$/.test(m[0])) continue
    hits.push(m[0])
  }
  for (const m of code.matchAll(/\b(rgba?|hsla?)\(([^)]*)\)/g)) {
    if (shadowOrMask && /^0\s*,\s*0\s*,\s*0\b/.test(m[2].trim())) continue
    hits.push(m[0])
  }
  if (isCss) {
    for (const m of code.matchAll(/(?:^|[;{\s])(color|background(?:-color)?|border(?:-color)?|fill|stroke|outline):\s*([^;}]*)/g)) {
      const named = m[2].match(/\b(white|black|red|green|blue|yellow|orange|purple|gray|grey|pink)\b/)
      if (named) hits.push(named[0])
    }
  }
  return hits
}

function fontHits(line, isCss) {
  if (!isCss) return /\bfontFamily\s*:/.test(line) ? ['fontFamily (use the .mono class or inherit)'] : []
  const hits = []
  for (const m of line.matchAll(/(?:^|[;{\s])font(-family)?\s*:\s*([^;}]*)/g)) {
    const value = m[2].replace(/var\(--mono\)/g, '').replace(/'Geist Mono'|"Geist Mono"/g, 'mono')
    for (const raw of value.split(/[\s,/]+/)) {
      const tok = raw.replace(/['"]/g, '').trim()
      if (!tok || FONT_SKIP.test(tok) || FONT_OK.has(tok.toLowerCase())) continue
      hits.push(tok)
    }
  }
  return hits
}

const LETTERS = /\p{L}{2,}/u
/** Product names read the same in every language. */
const PRODUCT_NAMES = new Set(['Jira', 'Bitbucket', 'Cursor', 'Bugbot', 'Confluence', 'VibeGuard', 'GitHub', 'Git', 'GitButler'])
const CYRILLIC = /[Ѐ-ӿ]/
const EMOJI = /\p{Extended_Pictographic}/u

/** Words a user reads that are typed into a component instead of coming from i18n. */
function stringHits(text) {
  const hits = []
  const lines = text.split('\n')
  const lineOf = (idx) => text.slice(0, idx).split('\n').length - 1
  // JSX text between tags: >Save<. Arrow functions and generics are filtered by what surrounds them.
  for (const m of text.matchAll(/(?<![=-])>([^<>{}`;]*?)<(?=[/A-Za-z])/g)) {
    const body = m[1].trim()
    if (!body || !LETTERS.test(body) || PRODUCT_NAMES.has(body)) continue
    if (/^[,;)\]]/.test(body) || /&&|\|\||=>|\?\s|\bconst\b|\breturn\b|\(|\)/.test(body)) continue
    hits.push({ line: lineOf(m.index), what: `JSX text "${body.slice(0, 40)}"` })
  }
  // User-facing attributes with a literal value
  for (const m of text.matchAll(/\b(title|placeholder|aria-label|alt|label)=["']([^"']*)["']/g)) {
    if (LETTERS.test(m[2])) hits.push({ line: lineOf(m.index), what: `${m[1]}="${m[2].slice(0, 40)}"` })
  }
  lines.forEach((l, i) => {
    if (CYRILLIC.test(l.replace(/\/\/.*$/, ''))) hits.push({ line: i, what: 'Cyrillic outside i18n/ru.ts' })
  })
  return hits.filter((h) => !allowed(lines, h.line))
}

/** Returns problems for one file: { file, line (1-based), rule, what }. */
export function checkFile(path, text) {
  const file = posix(path)
  if (!file.startsWith('src/renderer/') && !file.startsWith('src/shared/')) return []
  if (/\.test\.tsx?$/.test(file)) return []
  const isCss = file.endsWith('.css')
  const lines = text.split('\n')
  const out = []
  const push = (i, rule, what) => out.push({ file, line: i + 1, rule, what })

  const colourHome = COLOUR_HOME.includes(file)
  const stringHome = STRING_HOME.includes(file)
  const renderer = file.startsWith('src/renderer/')

  lines.forEach((line, i) => {
    if (allowed(lines, i)) return
    if (renderer && !colourHome) for (const h of colourHits(line, isCss)) push(i, 'colour', `${h}: use a palette token (var(--…)) from src/shared/themes.ts`)
    if (renderer) for (const h of fontHits(line, isCss)) push(i, 'font', `${h}: only Geist and Geist Mono (var(--mono))`)
    if (renderer && isCss) {
      for (const m of line.matchAll(/\.([A-Za-z][\w-]*)/g)) {
        if (FORBIDDEN_CLASS.test(m[1]) && !/^demo-tag$/.test(m[1])) push(i, 'vocabulary', `.${m[1]}: no chips, badges, pills, cards or status dots`)
      }
    }
    if (renderer && file.endsWith('.tsx')) {
      for (const m of line.matchAll(/className=["'`{][^>]*?\b(chips?|badges?|pills?|cards?|status-dots?)\b/g)) push(i, 'vocabulary', `${m[1]}: no chips, badges, pills, cards or status dots`)
    }
    if (renderer && !isCss && EMOJI.test(line.replace(/\/\/.*$/, ''))) push(i, 'emoji', 'emoji in UI code or strings: use words')
  })

  if (renderer && file.endsWith('.tsx') && !stringHome) {
    for (const h of stringHits(text)) push(h.line, 'i18n', `${h.what}: move it to i18n/en.ts and i18n/ru.ts`)
  }
  if (renderer && file.endsWith('.ts') && !stringHome) {
    lines.forEach((l, i) => {
      if (!allowed(lines, i) && CYRILLIC.test(l.replace(/\/\/.*$/, ''))) push(i, 'i18n', 'Cyrillic outside i18n/ru.ts')
    })
  }
  return out
}

function main(argv) {
  const files = argv.length
    ? argv.filter((f) => EXTS.has(extname(f))).map((f) => join(ROOT, f))
    : [...walk(join(ROOT, RENDERER)), ...COLOUR_HOME.map((f) => join(ROOT, f))]
  const problems = []
  for (const full of files) {
    let text
    try {
      text = readFileSync(full, 'utf8')
    } catch {
      continue // deleted in this commit
    }
    problems.push(...checkFile(relative(ROOT, full), text))
  }
  for (const p of problems) console.log(`${p.file}:${p.line}  [${p.rule}]  ${p.what}`)
  if (problems.length) {
    console.log(`\n${problems.length} design problem(s). Rules: docs/DESIGN_SYSTEM.md. Keep a line on purpose with "design-allow: <why>".`)
    process.exit(1)
  }
  console.log(`design-check: ${files.length} files clean`)
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2))
