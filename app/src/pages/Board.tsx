import { useEffect, useMemo, useRef, useState } from 'react'
import { utils } from '@anchor-lang/core'
import { Badge, Button, Heading, Link, SegmentedControl, Skeleton, Table, Tooltip } from '@radix-ui/themes'
import { ArrowLeft, ArrowUpRight, FileSearch, ListOrdered, Search } from 'lucide-react'
import { explorerAddr, explorerTx, isDevnet } from '../config'
import { money, short } from '../format'
import { hex, type ProofState } from '../ghost'
import { findStopProof, proofHref, traderProofsHref, type proofRoute } from '../proofRoute'
import { unrealized } from '../venue'
import type { Shroud } from '../hooks/useShroud'
import s from './Board.module.css'
import { fmtPrice as px, fmtSizeUnit, market } from '../markets'

const SLOT_MS = 400
const ago = (now: number, slot: number) => {
  const minutes = Math.max(0, Math.round(((now - slot) * SLOT_MS) / 60_000))
  return minutes < 60 ? `~${minutes}m ago` : minutes < 2880 ? `~${Math.round(minutes / 60)}h ago` : `~${Math.round(minutes / 1440)}d ago`
}
const kind = (proof: ProofState) => (proof.isTp ? 'Take profit' : 'Stop loss')
const hiddenFor = (proof: ProofState) => {
  const minutes = Math.round(((proof.firedSlot - proof.armedSlot) * SLOT_MS) / 60_000)
  if (minutes < 1) return '<1 min'
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}
const tone = (value: number) => (value > 0 ? 'long' : value < 0 ? 'short' : undefined)
const volumeFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 })
const volumeUsd = (value: number) => `$${volumeFormat.format(value)}`

export function LeaderboardView({ app }: { app: Shroud }) {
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
      return { trader, key, pnl: (trader.realizedPnl + unrealized(trader, app.mark)) / 1e6, bot: isDevnet ? app.bots.get(key) : undefined, fired: fired.get(key) ?? 0, you: !!app.owner && trader.address.equals(app.venue.trader) }
    })
    .filter((row) => !isDevnet || !peopleOnly || !row.bot)
    .sort((a, b) => b.pnl - a.pnl), [app.allTraders, app.mark, app.bots, app.owner, app.venue, fired, peopleOnly])
  const volume = rows.reduce((sum, row) => sum + row.trader.volume, 0) / 1e6

  return (
    <section className={s.page} aria-labelledby="board-title">
      <div className={s.head}>
        <div>
          <Heading as="h1" size="5" id="board-title">Leaderboard · {market().label}</Heading>
          <p className={s.lede}>{app.scanned.traders ? `${rows.length} ${rows.length === 1 ? 'trader' : 'traders'} · ${volumeUsd(volume)} traded${isDevnet ? ' on devnet' : ''}` : isDevnet ? 'Devnet traders' : 'Traders'}</p>
        </div>
        {isDevnet && <SegmentedControl.Root size="1" className={s.filter} aria-label="Who to show" value={peopleOnly ? 'people' : 'all'} onValueChange={(value) => setPeopleOnly(value === 'people')}>
          <SegmentedControl.Item value="all">Everyone</SegmentedControl.Item>
          <SegmentedControl.Item value="people">People only</SegmentedControl.Item>
        </SegmentedControl.Root>}
      </div>
      <Table.Root size="1" className={s.table}>
        <Table.Header>
          <Table.Row>
            <Table.ColumnHeaderCell justify="end" className={s.rank}>#</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Trader</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">PnL</Table.ColumnHeaderCell><Table.ColumnHeaderCell justify="end">Volume</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Trades</Table.ColumnHeaderCell><Table.ColumnHeaderCell justify="end">Position</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Private stops filled</Table.ColumnHeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {app.scanned.traders && rows.map((row, index) => (
            <Table.Row key={row.key} data-you={row.you || undefined}>
              <Table.Cell justify="end" className={s.rank}>{index + 1}</Table.Cell>
              <Table.RowHeaderCell>
                <span className={s.who}>
                  {(isDevnet && row.bot?.name) || short(row.trader.authority)}
                  {isDevnet && row.bot && <span className={s.tag}>bot</span>}
                  {row.you && <Badge color="gray" variant="soft">You</Badge>}
                </span>
              </Table.RowHeaderCell>
              <Table.Cell justify="end" data-tone={tone(row.pnl)}>{money(row.pnl)}</Table.Cell>
              <Table.Cell justify="end">{volumeUsd(row.trader.volume / 1e6)}</Table.Cell>
              <Table.Cell justify="end">{row.trader.trades}</Table.Cell>
              <Table.Cell justify="end">{row.trader.baseLots ? `${row.trader.baseLots > 0 ? 'Long' : 'Short'} ${fmtSizeUnit(Math.abs(row.trader.baseLots))}` : '—'}</Table.Cell>
              <Table.Cell justify="end" aria-busy={!app.scanned.proofs}>
                {!app.scanned.proofs ? <Skeleton width="3ch" height="1em" aria-label="Loading proofs" />
                  : row.fired ? <Link href={traderProofsHref(row.key)} underline="hover" className={s.proofLink}>{row.fired} {row.fired === 1 ? 'proof' : 'proofs'}</Link> : '—'}
              </Table.Cell>
            </Table.Row>
          ))}
        </Table.Body>
      </Table.Root>
      {!app.scanned.traders || rows.length === 0 ? (
        <p className={s.empty} role={!app.scanned.traders ? 'status' : undefined}>
          <ListOrdered size={20} strokeWidth={1.5} aria-hidden="true" />
          {app.scanned.traders ? 'No trades yet.' : app.scanErrors.traders ? 'Could not reach the RPC. Retrying…' : 'Loading traders…'}
        </p>
      ) : null}
      <p className={s.note}>PnL is realized plus open PnL at the current mark.{isDevnet && ' Bots are automated devnet accounts run by Shroud to keep the market active.'}</p>
    </section>
  )
}

export function ProofsView({ app, route }: { app: Shroud; route: ReturnType<typeof proofRoute> }) {
  const trader = route?.kind === 'list' ? route.trader : null
  const proofs = useMemo(() => trader ? app.proofs.filter((proof) => proof.trader.toBase58() === trader) : app.proofs, [app.proofs, trader])
  const name = (key: string) => isDevnet ? app.bots.get(key)?.name : undefined
  if (route && route.kind !== 'list') {
    const selected = route.kind === 'stop'
      ? findStopProof(app.proofs, route.stop, route.armed)
      : app.proofs.find((proof) => proof.index === route.index)
    if (selected) return <ProofDetail key={selected.index} app={app} proof={selected} />
    return (
      <section className={`${s.page} ${s.proofPage}`} aria-labelledby="proof-title">
        <BackToProofs />
        <Heading as="h1" size="5" id="proof-title">Stop proof</Heading>
        <p className={s.empty} role="status">{!app.scanned.proofs || app.proofRefreshing ? app.scanErrors.proofs ? 'Could not reach the RPC. Retrying…' : 'Loading proof…' : 'Proof not available yet.'}</p>
      </section>
    )
  }

  return (
    <section className={s.page} aria-labelledby="proofs-title">
      <div className={s.head}>
        <div>
          <Heading as="h1" size="5" id="proofs-title">{trader ? `Proofs for ${name(trader) ?? short(trader)}` : `Proofs · ${market().label}`}</Heading>
          <p className={s.lede}>Private stops that closed a position. Each level stayed encrypted on-chain until it fired.</p>
        </div>
        {trader && <Button size="1" color="gray" variant="surface" asChild><a href="#proofs">Show all proofs</a></Button>}
      </div>
      <Table.Root size="1" className={s.table}>
        <Table.Header>
          <Table.Row>
            <Table.ColumnHeaderCell justify="end">Proof</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Trader</Table.ColumnHeaderCell><Table.ColumnHeaderCell>Stop</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Level</Table.ColumnHeaderCell><Table.ColumnHeaderCell justify="end">Fill</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Hidden for</Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end"><Tooltip content="Encrypted comparisons run, including the one that fired"><span tabIndex={0}>MPC checks</span></Tooltip></Table.ColumnHeaderCell>
            <Table.ColumnHeaderCell justify="end">Filled</Table.ColumnHeaderCell>
          </Table.Row>
        </Table.Header>
        <Table.Body>
          {app.scanned.proofs && proofs.map((proof) => {
            const key = proof.trader.toBase58()
            const bot = name(key)
            return (
              <Table.Row key={proof.index} className={s.proofRow}>
                <Table.RowHeaderCell justify="end">
                  <Link href={proofHref(proof.index)} underline="hover" className={s.rowAction} aria-label={`Open proof ${proof.index + 1}`}>#{proof.index + 1}</Link>
                </Table.RowHeaderCell>
                <Table.Cell><span className={s.who}>{(isDevnet && bot) || short(proof.owner)}{isDevnet && bot && <span className={s.tag}>bot</span>}</span></Table.Cell>
                <Table.Cell>{kind(proof)} on {proof.isLong ? 'long' : 'short'}</Table.Cell>
                <Table.Cell justify="end">{px(proof.triggerPrice)}</Table.Cell>
                <Table.Cell justify="end">{px(proof.fillPrice)}</Table.Cell>
                <Table.Cell justify="end">{hiddenFor(proof)}</Table.Cell>
                <Table.Cell justify="end">{proof.checks + 1}</Table.Cell>
                <Table.Cell justify="end">{app.slot ? ago(app.slot, proof.executedSlot) : '—'}</Table.Cell>
              </Table.Row>
            )
          })}
        </Table.Body>
      </Table.Root>
      {!app.scanned.proofs || proofs.length === 0 ? (
        <p className={s.empty} role={!app.scanned.proofs ? 'status' : undefined}>
          <FileSearch size={20} strokeWidth={1.5} aria-hidden="true" />
          {app.scanned.proofs ? 'No private stops filled.' : app.scanErrors.proofs ? 'Could not reach the RPC. Retrying…' : 'Loading proofs…'}
        </p>
      ) : null}
    </section>
  )
}

type Scan = { state: 'idle' } | { state: 'running'; done: number; total: number }
  | { state: 'done'; before: { signature: string; slot: number; found: boolean | null }[]; reveal?: string; error?: boolean }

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

function BackToProofs() {
  return <Button size="1" color="gray" variant="ghost" className={s.back} asChild><a href="#proofs"><ArrowLeft size={14} aria-hidden="true" />Back to proofs</a></Button>
}

function ProofDetail({ app, proof }: { app: Shroud; proof: ProofState }) {
  const [scan, setScanState] = useState<Scan>({ state: 'idle' })
  // Stop updating (and stop reading transactions) once the page is left.
  const alive = useRef(true)
  useEffect(() => { alive.current = true; return () => { alive.current = false } }, [])
  const setScan = (next: Scan) => { if (alive.current) setScanState(next) }
  const botName = isDevnet ? app.bots.get(proof.trader.toBase58())?.name : undefined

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
      const text = [String(proof.triggerPrice), (proof.triggerPrice / 1e6).toFixed(market().priceDecimals)]
      const results: { signature: string; slot: number; found: boolean | null }[] = []
      setScan({ state: 'running', done: 0, total: preFire.length })
      for (const item of preFire) {
        if (!alive.current) return
        await new Promise((resolve) => setTimeout(resolve, 250))
        const transaction = await retry(() => connection.getTransaction(item.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }))
        const datas = [
          ...(transaction?.transaction.message.compiledInstructions.map((ix) => ix.data) ?? []),
          ...(transaction?.meta?.innerInstructions?.flatMap((inner) => inner.instructions.map((ix) => utils.bytes.bs58.decode(ix.data))) ?? []),
        ]
        const logs = transaction?.meta?.logMessages?.join('\n') ?? ''
        // A transaction the RPC no longer serves is reported as unavailable, never as "no level".
        const found = transaction ? datas.some((data) => contains(data, needle)) || text.some((t) => logs.includes(t)) : null
        results.push({ signature: item.signature, slot: item.slot, found })
        setScan({ state: 'running', done: results.length, total: preFire.length })
      }
      setScan({ state: 'done', before: results, reveal: window.find((item) => item.slot === proof.firedSlot)?.signature })
    } catch {
      setScan({ state: 'done', before: [], error: true })
    }
  }
  const leaks = scan.state === 'done' ? scan.before.filter((item) => item.found).length : 0
  const unavailable = scan.state === 'done' ? scan.before.filter((item) => item.found === null).length : 0

  return (
    <section className={`${s.page} ${s.proofPage}`} aria-labelledby="proof-title">
      <BackToProofs />
      <Heading as="h1" size="5" id="proof-title">Proof #{proof.index + 1}</Heading>
      <p className={s.lede}>
        {kind(proof)} on a {fmtSizeUnit(proof.baseLots)} {proof.isLong ? 'long' : 'short'} by {isDevnet && botName ? `${botName} (bot)` : short(proof.owner)}.
        Filled at {px(proof.fillPrice)}, {money(proof.realizedPnl / 1e6)}.
      </p>
      <div className={s.detailBody}>
        <ol className={s.timeline}>
          <li><h2>Armed, level encrypted</h2><p>Slot {proof.armedSlot.toLocaleString()}. The chain stored only ciphertext. Its fingerprint:</p><code className={s.hash}>{hex(proof.ctHash)}</code></li>
          <li><h2>{proof.checks + 1} MPC {proof.checks === 0 ? 'check' : 'checks'}</h2><p>Arcium nodes compared the encrypted level with the live mark. The final comparison triggered the stop.</p></li>
          <li><h2>Fired and revealed at {px(proof.triggerPrice)}</h2><p>Slot {proof.firedSlot.toLocaleString()}, mark {px(proof.firedMark)}. The level became public only in this step.</p></li>
          <li><h2>Closed at {px(proof.fillPrice)}</h2><p>Slot {proof.executedSlot.toLocaleString()}. A reduce-only order capped at {proof.slippageBps / 100}% slippage.</p></li>
        </ol>
        <section className={s.verify} aria-labelledby="verification-title">
          <h2 id="verification-title"><FileSearch size={17} aria-hidden="true" />Transaction verification</h2>
          <p>Search transactions before the stop fired for {px(proof.triggerPrice)} in instruction bytes and logs.</p>
          {scan.state === 'idle' && <Button type="button" size="1" color="gray" variant="surface" onClick={() => void verify()}><Search size={14} aria-hidden="true" />Search transactions</Button>}
          {scan.state === 'running' && <p aria-live="polite">Read {scan.done} of {scan.total} transactions…</p>}
          {scan.state === 'done' && (scan.error
            ? <><p data-tone="short">Transaction search interrupted.</p><Button type="button" size="1" color="gray" variant="surface" onClick={() => void verify()}>Retry</Button></>
            : (
              <>
                <p className={s.verdict} data-tone={leaks ? 'short' : unavailable ? undefined : 'long'}>
                  {leaks ? `Found the level in ${leaks} of ${scan.before.length} transactions before the stop fired.`
                    : unavailable ? `Not found in ${scan.before.length - unavailable} transactions before the stop fired; ${unavailable} could not be read from this RPC.`
                    : `Not found in any of the ${scan.before.length} transactions before the stop fired.`}
                </p>
                <ul className={s.txList}>
                  {scan.before.map((item) => (
                    <li key={item.signature}>
                      <a href={explorerTx(item.signature)} target="_blank" rel="noreferrer">{short(item.signature)}</a>
                      <span>slot {item.slot.toLocaleString()}</span>
                      <span data-tone={item.found ? 'short' : undefined}>{item.found ? 'contains level' : item.found === null ? 'unavailable' : 'no level'}</span>
                    </li>
                  ))}
                  {scan.reveal && <li><a href={explorerTx(scan.reveal)} target="_blank" rel="noreferrer">{short(scan.reveal)}</a><span>slot {proof.firedSlot.toLocaleString()}</span><span>reveal</span></li>}
                </ul>
              </>
            ))}
          <p className={s.links}>
            <a href={explorerAddr(proof.address.toBase58())} target="_blank" rel="noreferrer">Proof account<ArrowUpRight size={13} aria-hidden="true" /></a>
            <a href={explorerAddr(proof.stop.toBase58())} target="_blank" rel="noreferrer">Stop account<ArrowUpRight size={13} aria-hidden="true" /></a>
            <a href={explorerAddr(proof.trader.toBase58())} target="_blank" rel="noreferrer">Trader account<ArrowUpRight size={13} aria-hidden="true" /></a>
          </p>
        </section>
      </div>
    </section>
  )
}
