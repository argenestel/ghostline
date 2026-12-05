// End-to-end on devnet for Shroud Dark: connect → sign the viewing-key message → faucet dUSDC → open account #1 →
// deposit → encrypted 0.1 SOL long (MPC) → the chain panel shows only ciphertext → close → withdraw everything → claim.
// Uses the same devnet test wallet as trade.e2e.mjs (it needs ~0.01 SOL for the account and token account rent).
//   pnpm build && pnpm preview --port 5230, then pnpm e2e:dark   (or E2E_BASE=https://… for the deployed site)
import { BASE, start } from './harness.mjs'

const MPC = 120_000
const { page, step, connectWallet, finish } = await start()
const heading = () => page.locator('.dark-main .dark-card h2').first()
const settled = () => page.waitForFunction(() => !document.querySelector('.dark-card[aria-busy]') && !document.querySelector('.dark-main button[disabled].rt-Button:has(.rt-Spinner)'), null, { timeout: MPC })
const money = (text) => Number((text.match(/([\d,]+\.\d+)/)?.[1] ?? '0').replace(/,/g, ''))

let failed = false
try {
  await connectWallet()
  await step('unlocks with a signed message', async () => {
    await page.goto(`${BASE}/#dark`, { waitUntil: 'domcontentloaded' })
    await page.getByRole('button', { name: 'Sign to unlock' }).click({ timeout: 30_000 })
    await page.locator('.dark-accounts .dark-account').first().waitFor({ timeout: 30_000 })
  })

  await step('has test dUSDC', async () => {
    const walletText = page.locator('.dark-wallet').getByText(/^Wallet:/)
    await page.waitForFunction(() => !/Wallet: —/.test(document.querySelector('.dark-wallet')?.textContent ?? ''), null, { timeout: 30_000 })
    if (money(await walletText.innerText()) >= 100) return
    await page.getByRole('button', { name: 'Get 1,000 test dUSDC' }).click()
    await page.waitForFunction(() => {
      const match = (document.querySelector('.dark-wallet')?.textContent ?? '').match(/([\d,]+\.\d+)/)
      return match && Number(match[1].replace(/,/g, '')) >= 100
    }, null, { timeout: 60_000 })
  })

  await step('opens account #1', async () => {
    await page.locator('.dark-account').first().click()
    const open = page.getByRole('button', { name: 'Open dark account' })
    if (await open.count()) {
      await open.click()
      await page.locator('#dark-size').waitFor({ timeout: 60_000 })
    }
  })

  await step('starts flat', async () => {
    await settled()
    if (!/Long|Short/.test(await heading().innerText())) return
    await page.getByRole('button', { name: 'Close position' }).click()
    await page.waitForFunction(() => /No open position/.test(document.querySelector('.dark-main .dark-card h2')?.textContent ?? ''), null, { timeout: MPC })
  })

  await step('deposits 100 dUSDC', async () => {
    await page.locator('#dark-amount').fill('100')
    await page.getByRole('button', { name: 'Deposit', exact: true }).click()
    await page.getByText(/deposited, credited by the next computation/).waitFor({ timeout: 60_000 })
  })

  await step('opens a hidden 0.1 SOL long', async () => {
    await page.locator('#dark-size').fill('0.1')
    await page.getByRole('button', { name: /Buy encrypted/ }).click()
    await page.waitForFunction(() => /SOL-PERP\s*Long/.test(document.querySelector('.dark-main .dark-card h2')?.textContent ?? ''), null, { timeout: MPC })
  })

  await step('the chain shows only ciphertext', async () => {
    const chain = await page.locator('.dark-chain').innerText()
    if (/SOL|Long|0\.1/.test(chain.replace(/dUSDC/g, ''))) throw new Error(`plaintext in the public panel: ${chain.slice(0, 200)}`)
    if ((chain.match(/encrypted/g) ?? []).length < 4) throw new Error('expected the encrypted fields')
  })

  await step('closes it', async () => {
    await settled()
    await page.getByRole('button', { name: 'Close position' }).click()
    await page.waitForFunction(() => /No open position/.test(document.querySelector('.dark-main .dark-card h2')?.textContent ?? ''), null, { timeout: MPC })
  })

  await step('withdraws everything and claims it', async () => {
    await settled()
    await page.locator('.dark-funds').getByRole('button', { name: 'Free max' }).click()
    await page.getByRole('button', { name: 'Withdraw', exact: true }).click()
    const claim = page.getByRole('button', { name: 'Claim to wallet' })
    await claim.waitFor({ timeout: MPC })
    await claim.click()
    await claim.waitFor({ state: 'detached', timeout: 60_000 })
  })
} catch {
  failed = true
} finally {
  await finish(failed)
}
