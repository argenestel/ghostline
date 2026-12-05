// End-to-end on devnet: landing → terminal → connect → onboarding (starter SOL, account, test collateral) → open a
// small SOL position → close it. The test wallet is a real devnet keypair kept outside the repo; it signs in Node, so
// its secret never enters the page. It is reused across runs, so starter SOL is claimed once. List its address in the
// operator's data/test-wallets.json ({"wallets": ["…"]}) to keep it off seasons and points.
//
// A new test wallet needs starter SOL, which only the deployed site can request (its /api/starter adds the server-side
// token), so the first run should target it:
//   E2E_BASE=https://shroud-arguxs-projects.vercel.app pnpm e2e
// Once funded, a local build works too: pnpm build && pnpm preview --port 5230, then pnpm e2e.
// Also: E2E_WALLET, E2E_CHROMIUM, E2E_HEADED=1, E2E_DEBUG=1 (console).
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { chromium } from 'playwright-core'
import { Keypair, VersionedTransaction } from '@solana/web3.js'

const IDL = (name) => JSON.parse(readFileSync(new URL(`../src/idl/${name}.json`, import.meta.url), 'utf8')).address
/** Programs the app's own transactions use. A transaction must call one of the first two; the rest only alongside. */
const APP_PROGRAMS = new Set([IDL('paper_perps'), IDL('ghostline_mxe')])
const HELPER_PROGRAMS = new Set([
  '11111111111111111111111111111111', 'ComputeBudget111111111111111111111111111111',
  'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL',
])

const BASE = process.env.E2E_BASE ?? 'http://localhost:5230'
const WALLET = process.env.E2E_WALLET ?? join(homedir(), '.config/shroud-e2e/wallet.json')
const CHROMIUM = process.env.E2E_CHROMIUM ?? '/usr/bin/chromium'
const SIZE = '0.1'

function testWallet() {
  if (!existsSync(WALLET)) {
    mkdirSync(dirname(WALLET), { recursive: true, mode: 0o700 })
    writeFileSync(WALLET, JSON.stringify(Array.from(Keypair.generate().secretKey)), { mode: 0o600 })
  }
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(WALLET, 'utf8'))))
}

/** A Wallet Standard wallet whose signTransaction calls back into Node. */
function walletScript({ address, publicKey }) {
  const account = { address, publicKey: new Uint8Array(publicKey), chains: ['solana:devnet'], features: ['solana:signTransaction'] }
  const listeners = []
  const wallet = {
    version: '1.0.0', name: 'Shroud E2E', icon: 'data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxIDEiLz4=',
    chains: ['solana:devnet'], accounts: [],
    features: {
      'standard:connect': { version: '1.0.0', connect: async () => { wallet.accounts = [account]; listeners.forEach((l) => l({ accounts: wallet.accounts })); return { accounts: wallet.accounts } } },
      'standard:disconnect': { version: '1.0.0', disconnect: async () => { wallet.accounts = [] } },
      'standard:events': { version: '1.0.0', on: (_event, listener) => { listeners.push(listener); return () => {} } },
      'solana:signTransaction': {
        version: '1.0.0', supportedTransactionVersions: ['legacy', 0],
        signTransaction: async (...inputs) => Promise.all(inputs.map(async ({ transaction }) =>
          ({ signedTransaction: new Uint8Array(await window.__e2eSign(Array.from(transaction))) }))),
      },
    },
  }
  const register = ({ register }) => register(wallet)
  window.addEventListener('wallet-standard:app-ready', ({ detail }) => register(detail))
  try { window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: register })) } catch { /* no registry yet */ }
  localStorage.setItem('walletName', JSON.stringify('Shroud E2E'))
}

const steps = []
async function step(name, run) {
  const started = Date.now()
  try {
    await run()
    steps.push(`ok   ${name} (${((Date.now() - started) / 1000).toFixed(1)} s)`)
  } catch (error) {
    steps.push(`FAIL ${name}: ${error.message.split('\n')[0]}`)
    throw error
  }
}

const keypair = testWallet()
const browser = await chromium.launch({ executablePath: CHROMIUM, headless: process.env.E2E_HEADED !== '1' })
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
if (process.env.E2E_DEBUG) page.on('console', (message) => console.log(`[${message.type()}] ${message.text().slice(0, 300)}`))
let signatures = 0
const origin = new URL(BASE).origin
// The bridge signs only for the app's own top-level page, and only transactions that call the app's programs.
await page.exposeBinding('__e2eSign', ({ frame }, bytes) => {
  if (frame !== page.mainFrame() || new URL(frame.url()).origin !== origin) throw new Error(`refused to sign for ${frame.url()}`)
  const tx = VersionedTransaction.deserialize(Uint8Array.from(bytes))
  const keys = tx.message.staticAccountKeys.map((key) => key.toBase58())
  const programs = tx.message.compiledInstructions.map((ix) => keys[ix.programIdIndex])
  const unknown = programs.filter((id) => !APP_PROGRAMS.has(id) && !HELPER_PROGRAMS.has(id))
  if (unknown.length || !programs.some((id) => APP_PROGRAMS.has(id))) throw new Error(`refused to sign: programs ${programs.join(', ')}`)
  tx.sign([keypair])
  signatures++
  return Array.from(tx.serialize())
})

let exitCode = 0
try {
  await step('landing opens the terminal', async () => {
    await page.goto(`${BASE}/`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('link', { name: /open terminal/i }).first().click()
    await page.getByRole('button', { name: 'Connect wallet' }).first().waitFor({ timeout: 30_000 })
  })

  await page.addInitScript(walletScript, { address: keypair.publicKey.toBase58(), publicKey: Array.from(keypair.publicKey.toBytes()) })
  await step('wallet connects', async () => {
    await page.goto(`${BASE}/?market=SOL#trade`, { waitUntil: 'domcontentloaded' })
    await page.locator('.submit-wrap').getByRole('button', { name: 'Connect wallet' }).waitFor({ state: 'detached', timeout: 30_000 })
  })

  await step('onboarding funds the account', async () => {
    const order = page.locator('.submit-wrap button').last()
    // The ticket shows while balances load; then either Get started replaces it or (a returning, funded test wallet)
    // the order button enables.
    const first = await page.waitForFunction(() => {
      if (document.querySelector('.get-started-ticket')) return 'setup'
      const button = [...document.querySelectorAll('.submit-wrap button')].at(-1)
      return button && !button.disabled ? 'ticket' : null
    }, null, { timeout: 60_000, polling: 250 }).then((handle) => handle.jsonValue())
    if (first === 'setup') {
      const ready = /^(Set up trading|Add test collateral|Retry setup)/
      await page.waitForFunction((source) => [...document.querySelectorAll('button')].some((b) => new RegExp(source).test(b.textContent ?? '') && !b.disabled), ready.source, { timeout: 90_000 })
        .catch(async (error) => {
          const note = await page.locator('.get-started-ticket').innerText().catch(() => '')
          throw new Error(`setup never became available: ${note.replace(/\s+/g, ' ').slice(-200) || error.message}`)
        })
      await page.getByRole('button', { name: ready }).click()
      await order.waitFor({ timeout: 120_000 })
    }
  })

  await step('starts flat', async () => {
    const leftover = page.locator('.position-actions button').filter({ hasText: '100%' }).first()
    if (!await leftover.count()) return
    await page.waitForFunction(() => [...document.querySelectorAll('.position-actions button')].some((b) => b.textContent === '100%' && !b.disabled), null, { timeout: 60_000 })
    await leftover.click()
    const confirm = page.locator('.position-actions button').filter({ hasText: 'Confirm' })
    if (await confirm.count()) await confirm.first().click()
    await page.locator('.position-actions').first().waitFor({ state: 'detached', timeout: 120_000 })
  })

  await step(`opens ${SIZE} SOL long`, async () => {
    // A plain market order: no private stop, so runs do not use Arcium or the keeper.
    const stop = page.locator('#private-stop-toggle')
    if (await stop.getAttribute('aria-checked') === 'true') await stop.click()
    await page.locator('#order-size').fill(SIZE)
    const order = page.locator('.submit-wrap button').last()
    await page.waitForFunction(() => { const b = [...document.querySelectorAll('.submit-wrap button')].at(-1); return b && !b.disabled }, null, { timeout: 60_000 })
    await order.click()
    await page.locator('.position-actions button').filter({ hasText: '100%' }).first().waitFor({ timeout: 120_000 })
  })

  await step('closes the position', async () => {
    const close = page.locator('.position-actions button').filter({ hasText: '100%' }).first()
    await page.waitForFunction(() => [...document.querySelectorAll('.position-actions button')].some((b) => b.textContent === '100%' && !b.disabled), null, { timeout: 60_000 })
    await close.click()
    if (await page.locator('.position-actions button').filter({ hasText: 'Confirm' }).count()) await page.locator('.position-actions button').filter({ hasText: 'Confirm' }).first().click()
    await page.locator('.position-actions').first().waitFor({ state: 'detached', timeout: 120_000 })
  })
} catch {
  exitCode = 1
  await page.screenshot({ path: join(process.env.TMPDIR ?? '/tmp', 'shroud-e2e-failure.png') }).catch(() => undefined)
} finally {
  await browser.close()
}

console.log(`Test wallet ${keypair.publicKey.toBase58()} · ${signatures} signatures`)
for (const line of steps) console.log(line)
if (errors.length) { console.log(`Page errors:\n  ${errors.join('\n  ')}`); exitCode = 1 }
process.exitCode = exitCode
