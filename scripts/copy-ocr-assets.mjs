import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Copies the local-OCR runtime into `dist/ocr/` (PRD FR-46).
 *
 * MV3 forbids remotely hosted code, and the privacy promise forbids fetching
 * a model from a CDN, so every file Tesseract needs ships inside the
 * extension. This is the one place that list is written down; `check-budget.mjs`
 * reads it too, so a missing file fails the build instead of the first OCR.
 *
 *   tesseract.esm.min.js                      the library, loaded on first use
 *   worker.min.js                             its Web Worker script
 *   tesseract-core-relaxedsimd-lstm.wasm.js   WebAssembly core (Chrome 114+)
 *   tesseract-core-simd-lstm.wasm.js          WebAssembly core (SIMD fallback)
 *   eng.traineddata.gz                        English model (`best_int`, 2.9 MB)
 *
 * The non-SIMD core is omitted on purpose: `minimum_chrome_version` is 116 and
 * SIMD shipped in Chrome 91, so it could never be selected and would add
 * 3.9 MB. Only the LSTM cores are shipped: the library is started LSTM-only.
 */

export const OCR_DIR = 'dist/ocr'

const SOURCES = [
  ['node_modules/tesseract.js/dist/tesseract.esm.min.js', 'tesseract.esm.min.js'],
  ['node_modules/tesseract.js/dist/worker.min.js', 'worker.min.js'],
  [
    'node_modules/tesseract.js-core/tesseract-core-relaxedsimd-lstm.wasm.js',
    'tesseract-core-relaxedsimd-lstm.wasm.js',
  ],
  [
    'node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js',
    'tesseract-core-simd-lstm.wasm.js',
  ],
  ['node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'eng.traineddata.gz'],
]

const NOTICE = `Third-party components bundled for local text recognition (Hotshot FR-46).
Nothing here is fetched at runtime and nothing leaves the machine.

tesseract.js           Apache-2.0   https://github.com/naptha/tesseract.js
tesseract.js-core      MIT          https://github.com/naptha/tesseract.js-core
@tesseract.js-data/eng Apache-2.0   English "best_int" model, from tesseract-ocr/tessdata_best
`

export function copyOcrAssets(outDir = OCR_DIR) {
  mkdirSync(outDir, { recursive: true })
  let total = 0
  for (const [from, name] of SOURCES) {
    if (!existsSync(from)) {
      // Loud, not skipped: a build without the model would ship an OCR button
      // that fails on first use.
      throw new Error(`OCR asset missing: ${from}. Run \`npm ci\`.`)
    }
    copyFileSync(from, join(outDir, name))
    total += statSync(from).size
  }
  writeFileSync(join(outDir, 'NOTICE.txt'), NOTICE)
  for (const [from, name] of [
    ['node_modules/tesseract.js/LICENSE.md', 'LICENSE.tesseract.js.txt'],
    ['node_modules/tesseract.js-core/LICENSE', 'LICENSE.tesseract.js-core.txt'],
  ]) {
    if (existsSync(from)) writeFileSync(join(outDir, name), readFileSync(from))
  }
  return { files: SOURCES.length, bytes: total }
}

export const OCR_FILES = SOURCES.map(([, name]) => name)

// Run directly: `node scripts/copy-ocr-assets.mjs`.
if (import.meta.url === `file://${process.argv[1]}`) {
  const { files, bytes } = copyOcrAssets()
  console.log(`${OCR_DIR}  ${files} files  ${(bytes / 1024 / 1024).toFixed(1)} MB`)
}
