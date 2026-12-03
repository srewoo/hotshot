import { build } from 'esbuild'
import { readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { copyOcrAssets, OCR_DIR } from './copy-ocr-assets.mjs'

/**
 * Builds the injected scripts as self-contained IIFEs.
 *
 * `chrome.scripting.executeScript({ files })` injects a CLASSIC script, not a
 * module — so any `import` in the output is a runtime SyntaxError and the
 * script never loads at all. Vite code-splits by default and emitted exactly
 * that, which is why this is a separate esbuild pass rather than a rollup
 * entry: bundling to one file per chunk is a correctness requirement here, not
 * a size preference.
 *
 * TWO chunks, deliberately (PRD §6):
 *
 *   content.js  the capture fast path — overlay, picker, geometry. Injected
 *               into every page a capture touches, and its parse time sits
 *               directly on FR-1's "interactive in 200 ms".
 *   editor.js   everything only needed once pixels exist — the annotation
 *               editor, pins, the recorder. Injected on demand by the worker
 *               when `editor-bridge` asks for it.
 *
 * They share one isolated-world global, which is how the handshake in
 * `editor-bridge.ts` works.
 */
const ENTRIES = [
  { entry: 'src/content/index.ts', outfile: 'dist/content.js' },
  { entry: 'src/content/editor-entry.ts', outfile: 'dist/editor.js' },
]

for (const { entry, outfile } of ENTRIES) {
  await build({
    entryPoints: [entry],
    outfile,
    bundle: true,
    format: 'iife',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    logLevel: 'error',
  })
  console.log(`${outfile}  ${(statSync(outfile).size / 1024).toFixed(1)} KB`)
}

/**
 * The service worker, as ONE self-contained file with a STABLE name.
 *
 * crxjs emitted a one-line `service-worker-loader.js` that imported a hashed
 * chunk. Any moment where the manifest and that chunk disagreed — `vite build`
 * emptying dist/ while Chrome had it loaded, or a dev-server build whose
 * localhost imports outlive the server — surfaced as "Service worker
 * registration failed. Status code: 10" (a FETCH failure, not a crash). A
 * single file has nothing to fail to fetch.
 */
const WORKER_OUT = 'dist/service-worker.js'
await build({
  entryPoints: ['src/worker/index.ts'],
  outfile: WORKER_OUT,
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
  legalComments: 'none',
  logLevel: 'error',
})
console.log(`${WORKER_OUT}  ${(statSync(WORKER_OUT).size / 1024).toFixed(1)} KB`)

// The manifest source deliberately omits `background` so crxjs never emits its
// loader; it is added here, pointing at the file just built.
const manifestPath = 'dist/manifest.json'
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
manifest.background = { service_worker: 'service-worker.js', type: 'module' }
writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
rmSync('dist/service-worker-loader.js', { force: true })

// Local OCR runtime (PRD FR-46). Copied, never bundled: it is loaded lazily by
// the offscreen document, and keeping it out of every JS chunk is what holds
// content.js and editor.js to their budgets. Must run AFTER `vite build`,
// whose `emptyOutDir` would otherwise delete it.
const ocr = copyOcrAssets()
console.log(`${OCR_DIR}  ${ocr.files} files  ${(ocr.bytes / 1024 / 1024).toFixed(1)} MB`)
