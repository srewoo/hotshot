import { existsSync, statSync, readdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { OCR_FILES } from './copy-ocr-assets.mjs'

/**
 * Enforces the size budgets in PRD §6. These are product commitments, not
 * guidelines: the content script is injected into every captured page, and
 * pulling a validation library into it once cost 54 KB of a 120 KB budget.
 */
/**
 * The 120 KB figure in PRD §6 is a budget on the CAPTURE FAST PATH — the
 * script injected into every page, whose parse time is on FR-1's critical
 * path. It is split here rather than raised: `content.js` keeps the original
 * commitment, and the editor chunk is loaded on demand after pixels exist, so
 * its size costs nothing until the user has already committed a selection.
 */
const BUDGETS = [
  { label: 'content script', path: 'dist/content.js', limitKb: 120 },
  { label: 'editor chunk', path: 'dist/editor.js', limitKb: 220 },
  // Everything except `dist/ocr`, which is budgeted on its own line below.
  // Raised 450 → 520 KB in 1.3, deliberately (PRD §6): the service worker is now
  // one self-contained file (the "Status code: 10" fix), so it carries its own
  // copy of zod (~55 KB) instead of sharing the pages' chunk; the rest is the
  // 1.3 features (share links, templates, suggestions, presets, stamps, crop).
  { label: 'total unpacked', path: 'dist', limitKb: 520, exclude: ['dist/ocr'] },
  /**
   * The local-OCR runtime (PRD FR-46): WebAssembly cores, the worker and the
   * English model. Reported separately because it is loaded lazily by the
   * offscreen document, on the first "OCR pixels" request only — it never
   * touches capture, the editor, or any page — so it is not part of the 520 KB
   * a user pays to install the product's core. It still has a hard ceiling.
   */
  { label: 'OCR assets', path: 'dist/ocr', limitKb: 12 * 1024 },
]

const sizeKb = (p, exclude = []) => {
  const s = statSync(p)
  if (!s.isDirectory()) return s.size / 1024
  const skipped = exclude.map((e) => resolve(e))
  let total = 0
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (skipped.includes(resolve(full))) continue
      if (entry.isDirectory()) walk(full)
      else total += statSync(full).size
    }
  }
  walk(p)
  return total / 1024
}

/**
 * The content script is injected as a CLASSIC script by executeScript. A
 * top-level `import` there is a runtime SyntaxError that stops it loading at
 * all — and it fails on the page, not in the build, so nothing else catches it.
 */
let failed = false

// Both injected chunks are classic scripts, so both must be module-free.
const INJECTED = ['dist/content.js', 'dist/editor.js']
const moduleSyntax = [
  [/(^|[;}\s])import\s*[{*'"(]/, 'import statement'],
  [/(^|[;}\s])export\s/, 'export statement'],
]
for (const file of INJECTED) {
  const source = readFileSync(file, 'utf8')
  let clean = true
  for (const [pattern, label] of moduleSyntax) {
    if (pattern.test(source)) {
      console.log(
        `FAIL ${file} contains a ${label} — executeScript injects a classic script, so it would not load`,
      )
      failed = true
      clean = false
    }
  }
  if (clean) console.log(`ok   ${file} is a self-contained classic script`)
}

// A missing OCR file is a build defect: the feature would fail on first use.
for (const name of OCR_FILES) {
  if (!existsSync(join('dist/ocr', name))) {
    console.log(`FAIL dist/ocr/${name} is missing — local OCR would fail on first use`)
    failed = true
  }
}

for (const { label, path, limitKb, exclude } of BUDGETS) {
  const actual = sizeKb(path, exclude)
  const pct = Math.round((actual / limitKb) * 100)
  const ok = actual <= limitKb
  if (!ok) failed = true
  console.log(
    `${ok ? 'ok  ' : 'FAIL'} ${label.padEnd(16)} ${actual.toFixed(1).padStart(8)} KB / ${limitKb} KB  (${pct}%)`,
  )
}

// OCR must stay out of the injected chunks beyond a request stub (FR-46).
for (const file of INJECTED) {
  const source = readFileSync(file, 'utf8')
  if (/tesseract|traineddata|createWorker/i.test(source)) {
    console.log(`FAIL ${file} references the OCR engine — it must live behind the offscreen document`)
    failed = true
  }
}

if (failed) {
  console.error('\nBudget exceeded. See PRD §6 — raise the budget deliberately or shrink the bundle.')
  process.exit(1)
}
