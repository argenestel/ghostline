// Run from anywhere: node brand/render-icons.mjs
// Set PLAYWRIGHT_CORE to a module path if Playwright isn't installed in the repo.
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const repoRequire = createRequire(new URL('../app/package.json', import.meta.url))
const scratch = '/tmp/claude-1000/s/902365107397/scratchpad/pw/node_modules/playwright-core'
const { chromium } = repoRequire(process.env.PLAYWRIGHT_CORE || (() => {
  try { return repoRequire.resolve('playwright-core') } catch { return scratch }
})())
const output = new URL('../app/public/', import.meta.url)
const favicon = await readFile(new URL('favicon.svg', output), 'utf8')
const markPath = favicon.match(/<path d="([^"]+)"/)[1]
const fontPath = repoRequire.resolve('@fontsource-variable/instrument-sans/files/instrument-sans-latin-wght-normal.woff2')
const font = (await readFile(fontPath)).toString('base64')
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM || '/usr/bin/chromium', args: ['--no-sandbox'] })

try {
  const page = await browser.newPage({ deviceScaleFactor: 1 })
  async function render(name, width, height, markup, styles = '') {
    await page.setViewportSize({ width, height })
    await page.setContent(`<!doctype html><meta charset="utf-8"><style>
      html,body{margin:0;width:100%;height:100%}body>svg{display:block;width:100%;height:100%}${styles}
      </style>${markup}`)
    await page.evaluate(() => document.fonts.ready)
    await page.screenshot({ path: fileURLToPath(new URL(name, output)), omitBackground: true })
  }
  await render('favicon-32.png', 32, 32, favicon)
  await render('apple-touch-icon.png', 180, 180, `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 180 180">
    <rect width="180" height="180" fill="#161514"/><path transform="translate(36 36) scale(4.5)" d="${markPath}" fill="#4CCCE6"/>
    </svg>`)
  await render('og-image.png', 1200, 630, `<main>
    <svg class="backdrop" viewBox="0 0 1200 630" fill="none" aria-hidden="true">
      <defs><pattern id="grid" width="68" height="68" patternUnits="userSpaceOnUse"><path d="M68 0H0v68" stroke="#2f3531"/></pattern></defs>
      <rect x="28" y="28" width="1144" height="574" rx="14" stroke="#373831"/>
      <path d="M608 29h550a13 13 0 0 1 13 13v546a13 13 0 0 1-13 13H608z" fill="url(#grid)" opacity=".5"/>
      <path d="M600 393h180m284 0h107" stroke="#00A2C7" stroke-dasharray="4 8" opacity=".53"/>
      <path d="${markPath}" transform="translate(740 182) scale(15)" fill="#4CCCE6" opacity=".13"/>
    </svg>
    <div class="content"><svg width="78" height="78" viewBox="0 0 24 24" aria-hidden="true"><path d="${markPath}" fill="#4CCCE6"/></svg>
      <div class="wordmark">Shroud</div><p>Private stop-losses for perpetuals on Solana</p></div>
    </main>`, `@font-face{font-family:Instrument;src:url(data:font/woff2;base64,${font}) format('woff2');font-weight:400 700}
    body{background:radial-gradient(ellipse at 86% 64%, #1c2725, #0e0e0d 65%);color:#edebe6;font-family:Instrument,system-ui,sans-serif}
    .backdrop{position:absolute;inset:0;width:100%;height:100%}.content{position:absolute;inset:0 0 0 91px;display:flex;flex-direction:column;justify-content:center}
    .wordmark{font-size:111px;font-weight:660;line-height:1;letter-spacing:-.07em}p{font-size:34px;color:#c4bfb5;margin:20px 0 6px}`)
} finally {
  await browser.close()
}
