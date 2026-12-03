// Library-neutral Leaderboard and Proofs views. Plain HTML that inherits each variant's font,
// text colour and background, so the same data reads natively in every theme.
import { useMemo, useState, useSyncExternalStore } from 'react'
import { explorerAddr, explorerTx, sol, usd } from '../config'
import { dollars, money, short } from '../format'
import { hex, type ProofState } from '../ghost'
import { unrealized } from '../venue'
import type { Shroud } from '../hooks/useShroud'
import s from './Board.module.css'

// Which trader the Proofs view is filtered to, shared across views without a router.
let traderFilter: string | null = null
const listeners = new Set<() => void>()
const setTraderFilter = (value: string | null) => { traderFilter = value; listeners.forEach((listener) => listener()) }
const useTraderFilter = () => useSyncExternalStore((cb) => { listeners.add(cb); return () => listeners.delete(cb) }, () => traderFilter)

const SLOT_MS = 400
const ago = (now: number, slot: number) => {
  const minutes = Math.max(0, Math.round(((now - slot) * SLOT_MS) / 60_000))
  return minutes < 60 ? `~${minutes}m ago` : minutes < 2880 ? `~${Math.round(minutes / 60)}h ago` : `~${Math.round(minutes / 1440)}d ago`
}
const kind = (proof: ProofState) => (proof.isTp ? 'Take profit' : 'Stop loss')
const hiddenFor = (proof: ProofState) => {
  const minutes = Math.round(((proof.firedSlot - proof.armedSlot) * SLOT_MS) / 60_000)
  return minutes < 1 ? '<1 min' : `${minutes} min`
}
const tone = (value: number) => (value > 0 ? 'long' : value < 0 ? 'short' : undefined)

export function LeaderboardView({ app, onOpenProofs }: { app: Shroud; onOpenProofs: () => void }) {
  const [peopleOnly, setPeopleOnly] = useState(false)
  const fired = useMemo(() => {
    const counts = new Map<string, number>()
    for (const proof of app.proofs) counts.set(proof.trader.toBase58(), (counts.get(proof.trader.toBase58()) ?? 0) + 1)
    return counts
  }, [app.proofs])
  const rows = useMemo(() => app.allTraders
    .filter((trader) => trader.trades > 0)
    .map((trader) => {
      const key = trader.address.toBase58()
      return { trader, key, pnl: (trader.realizedPnl + unrealized(trader, app.mark)) / 1e6, bot: app.bots.get(key), fired: fired.get(key) ?? 0, you: trader.address.equals(app.venue.trader) }
    })
    .filter((row) => !peopleOnly || !row.bot)
    .sort((a, b) => b.pnl - a.pnl), [app.allTraders, app.mark, app.bots, app.venue, fired, peopleOnly])
  const volume = rows.reduce((sum, row) => sum + row.trader.volume, 0) / 1e6

  return (
    <section className={s.page} aria-labelledby="board-title">
      <div className={s.head}>
        <div>
          <h1 id="board-title" className={s.title}>Leaderboard</h1>
          <p className={s.lede}>{rows.length} traders · {dollars(volume)} traded on devnet</p>
        </div>
        <div className={s.toggle} role="group" aria-label="Who to show">
          <button type="button" aria-pressed={!peopleOnly} onClick={() => setPeopleOnly(false)}>Everyone</button>
          <button type="button" aria-pressed={peopleOnly} onClick={() => setPeopleOnly(true)}>People only</button>
        </div>
      </div>
      {!app.scanned.traders ? <p className={s.empty}>Loading traders…</p>
        : rows.length === 0 ? <p className={s.empty}>No trades yet. Place one from the Trade page.</p>
        : (
          <div className={s.scroll}>
            <table className={s.table}>
              <thead>
                <tr>
                  <th className={s.num}>#</th><th>Trader</th><th className={s.num}>PnL</th><th className={s.num}>Volume</th>
                  <th className={s.num}>Trades</th><th className={s.num}>Position</th><th className={s.num}>Private stops filled</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => (
                  <tr key={row.key} data-you={row.you || undefined}>
                    <td className={s.num}>{index + 1}</td>
                    <td>
                      <span className={s.who}>
                        {row.bot?.name ?? short(row.trader.authority)}
                        {row.bot && <span className={s.tag}>Bot</span>}
                        {row.you && <span className={s.tag} data-you>You</span>}
                      </span>
                    </td>
                    <td className={s.num} data-tone={tone(row.pnl)}>{money(row.pnl)}</td>
                    <td className={s.num}>{dollars(row.trader.volume / 1e6)}</td>
                    <td className={s.num}>{row.trader.trades}</td>
                    <td className={s.num}>{row.trader.baseLots ? `${row.trader.baseLots > 0 ? 'Long' : 'Short'} ${sol(Math.abs(row.trader.baseLots))}` : '—'}</td>
                    <td className={s.num}>
                      {row.fired ? <button type="button" className={s.link} onClick={() => { setTraderFilter(row.key); onOpenProofs() }}>{row.fired} · proofs</button> : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      <p className={s.note}>PnL is realized plus open PnL at the current mark. Bots are automated devnet accounts run by Shroud to keep the market active.</p>
    </section>
  )
}

export function ProofsView({ app }: { app: Shroud }) {
  const trader = useTraderFilter()
  const [open, setOpen] = useState<number | null>(null)
  const proofs = useMemo(() => trader ? app.proofs.filter((proof) => proof.trader.toBase58() === trader) : app.proofs, [app.proofs, trader])
  const name = (key: string) => app.bots.get(key)?.name
  const selected = open === null ? undefined : app.proofs.find((proof) => proof.index === open)
  if (selected) return <ProofDetail app={app} proof={selected} onBack={() => setOpen(null)} />

  return (
    <section className={s.page} aria-labelledby="proofs-title">
      <div className={s.head}>
        <div>
          <h1 id="proofs-title" className={s.title}>{trader ? `Proofs for ${name(trader) ?? short(trader)}` : 'Proofs'}</h1>
          <p className={s.lede}>Every private stop that closed a position. Each shows its level stayed hidden on-chain until it fired.</p>
          {trader && <button type="button" className={s.link} onClick={() => setTraderFilter(null)}>Show all proofs</button>}
        </div>
      </div>
      {!app.scanned.proofs ? <p className={s.empty}>Loading proofs…</p>
        : proofs.length === 0 ? <p className={s.empty}>No private stop has filled yet. Proofs appear here when one does.</p>
        : (
          <div className={s.scroll}>
            <table className={s.table}>
              <thead>
                <tr>
                  <th>Proof</th><th>Trader</th><th>Stop</th><th className={s.num}>Level</th><th className={s.num}>Fill</th>
                  <th className={s.num}>Hidden for</th><th className={s.num}>Private checks</th><th className={s.num}>Filled</th>
                </tr>
              </thead>
              <tbody>
                {proofs.map((proof) => {
                  const key = proof.trader.toBase58()
                  return (
                    <tr key={proof.index}>
                      <td><button type="button" className={s.link} onClick={() => setOpen(proof.index)}>#{proof.index + 1}</button></td>
                      <td><span className={s.who}>{name(key) ?? short(proof.owner)}{app.bots.has(key) && <span className={s.tag}>Bot</span>}</span></td>
                      <td>{kind(proof)} on {proof.isLong ? 'long' : 'short'}</td>
                      <td className={s.num}>{usd(proof.triggerPrice)}</td>
                      <td className={s.num}>{usd(proof.fillPrice)}</td>
                      <td className={s.num}>{hiddenFor(proof)}</td>
                      <td className={s.num}>{proof.checks}</td>
                      <td className={s.num}>{app.slot ? ago(app.slot, proof.executedSlot) : '—'}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
    </section>
  )
}

type Scan = { state: 'idle' } | { state: 'running'; done: number; total: number }
  | { state: 'done'; before: { signature: string; slot: number; found: boolean }[]; reveal?: string; error?: boolean }

const leBytes = (value: number) => { const bytes = new Uint8Array(8); new DataView(bytes.buffer).setBigUint64(0, BigInt(value), true); return bytes }
const contains = (haystack: Uint8Array, needle: Uint8Array) => {
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer
    return true
  }
  return false
}
async function retry<T>(call: () => Promise<T>, attempts = 6): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await call() } catch (error) {
      if (attempt >= attempts - 1 || !/429|Too many/i.test(String(error))) throw error
      await new Promise((resolve) => setTimeout(resolve, 800 * 2 ** attempt))
    }
  }
}

function ProofDetail({ app, proof, onBack }: { app: Shroud; proof: ProofState; onBack: () => void }) {
  const [scan, setScan] = useState<Scan>({ state: 'idle' })
  const botName = app.bots.get(proof.trader.toBase58())?.name

  /** Reads every transaction that touched the stop between arming and firing and searches it for the level. */
  const verify = async () => {
    const connection = app.provider.connection
    try {
      const signatures = []
      let before: string | undefined
      for (let page = 0; page < 10; page++) {
        const batch = await retry(() => connection.getSignaturesForAddress(proof.stop, { before, limit: 200 }, 'confirmed'))
        signatures.push(...batch)
        if (batch.length < 200 || batch.at(-1)!.slot < proof.armedSlot) break
        before = batch.at(-1)!.signature
      }
      const window = signatures.filter((item) => !item.err && item.slot >= proof.armedSlot && item.slot <= proof.executedSlot).reverse()
      const preFire = window.filter((item) => item.slot < proof.firedSlot)
      const needle = leBytes(proof.triggerPrice)
      const text = [String(proof.triggerPrice), (proof.triggerPrice / 1e6).toFixed(2)]
      const results: { signature: string; slot: number; found: boolean }[] = []
      setScan({ state: 'running', done: 0, total: preFire.length })
      for (const item of preFire) {
        await new Promise((resolve) => setTimeout(resolve, 250))
        const transaction = await retry(() => connection.getTransaction(item.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }))
        const datas = [
          ...(transaction?.transaction.message.compiledInstructions.map((ix) => ix.data) ?? []),
          ...(transaction?.meta?.innerInstructions?.flatMap((inner) => inner.instructions.map((ix) => Uint8Array.from(atob(ix.data), (c) => c.charCodeAt(0)))) ?? []),
        ]
        const logs = transaction?.meta?.logMessages?.join('\n') ?? ''
        results.push({ signature: item.signature, slot: item.slot, found: datas.some((data) => contains(data, needle)) || text.some((t) => logs.includes(t)) })
        setScan({ state: 'running', done: results.length, total: preFire.length })
      }
      setScan({ state: 'done', before: results, reveal: window.find((item) => item.slot === proof.firedSlot)?.signature })
    } catch {
      setScan({ state: 'done', before: [], error: true })
    }
  }
  const leaks = scan.state === 'done' ? scan.before.filter((item) => item.found).length : 0

  return (
    <section className={s.page} aria-labelledby="proof-title">
      <button type="button" className={s.link} onClick={onBack}>All proofs</button>
      <h1 id="proof-title" className={s.title}>Proof #{proof.index + 1}</h1>
      <p className={s.lede}>
        {kind(proof)} on a {sol(proof.baseLots)} SOL {proof.isLong ? 'long' : 'short'} by {botName ? `${botName} (bot)` : short(proof.owner)}.
        Filled at {usd(proof.fillPrice)}, {money(proof.realizedPnl / 1e6)}.
      </p>
      <ol className={s.timeline}>
        <li><h2>Armed, level encrypted</h2><p>Slot {proof.armedSlot.toLocaleString()}. The chain stored only ciphertext. Its fingerprint:</p><code className={s.hash}>{hex(proof.ctHash)}</code></li>
        <li><h2>Checked {proof.checks} times in private</h2><p>Arcium nodes compared the encrypted level with the live mark. Each check returned only "not yet".</p></li>
        <li><h2>Fired and revealed at {usd(proof.triggerPrice)}</h2><p>Slot {proof.firedSlot.toLocaleString()}, mark {usd(proof.firedMark)}. The level became public only in this step.</p></li>
        <li><h2>Closed at {usd(proof.fillPrice)}</h2><p>Slot {proof.executedSlot.toLocaleString()}. A reduce-only order capped at {proof.slippageBps / 100}% slippage.</p></li>
      </ol>
      <div className={s.verify}>
        <h2>Check it yourself</h2>
        <p>Search every transaction before the fire for {usd(proof.triggerPrice)}, as raw bytes and as text.</p>
        {scan.state === 'idle' && <button type="button" className={s.button} onClick={() => void verify()}>Search transactions</button>}
        {scan.state === 'running' && <p aria-live="polite">Read {scan.done} of {scan.total} transactions…</p>}
        {scan.state === 'done' && (scan.error
          ? <><p data-tone="short">The search stopped: devnet is limiting requests.</p><button type="button" className={s.button} onClick={() => void verify()}>Try again</button></>
          : (
            <>
              <p className={s.verdict} data-tone={leaks ? 'short' : 'long'}>
                {leaks ? `Found the level in ${leaks} of ${scan.before.length} transactions before the fire.` : `Not found in any of the ${scan.before.length} transactions before the fire.`}
              </p>
              <ul className={s.txList}>
                {scan.before.map((item) => (
                  <li key={item.signature}>
                    <a href={explorerTx(item.signature)} target="_blank" rel="noreferrer">{short(item.signature)}</a>
                    <span>slot {item.slot.toLocaleString()}</span>
                    <span data-tone={item.found ? 'short' : undefined}>{item.found ? 'contains level' : 'no level'}</span>
                  </li>
                ))}
                {scan.reveal && <li><a href={explorerTx(scan.reveal)} target="_blank" rel="noreferrer">{short(scan.reveal)}</a><span>slot {proof.firedSlot.toLocaleString()}</span><span>reveal</span></li>}
              </ul>
            </>
          ))}
      </div>
      <p className={s.links}>
        <a href={explorerAddr(proof.address.toBase58())} target="_blank" rel="noreferrer">Proof account</a>
        <a href={explorerAddr(proof.stop.toBase58())} target="_blank" rel="noreferrer">Stop account</a>
        <a href={explorerAddr(proof.trader.toBase58())} target="_blank" rel="noreferrer">Trader account</a>
      </p>
    </section>
  )
}
