import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { LAMPORTS_PER_SOL, PublicKey } from '@solana/web3.js'
import { Chart, type Level, type Point } from './Chart'
import { connection, loadBurner, makeProvider, MIN_SOL, requestDevnetSol, resetBurner } from './wallet'
import { Venue, liqPrice, type MarketState, type NativeStopState, type TraderState } from './venue'
import { Ghost, STATUS, hex, loadReceipt, delegatePda, configPda, type GhostStopState } from './ghost'
import { CLUSTER, LOTS_PER_SOL, MICRO, RPC_URL, explorerAddr, explorerTx, sol, usd } from './config'

type LogItem = { t: number; text: string; sig?: string; err?: boolean }
const short = (k: PublicKey | string) => { const s = typeof k === 'string' ? k : k.toBase58(); return s.slice(0, 4) + '…' + s.slice(-4) }
const ago = (ms: number) => { const s = Math.max(0, Math.round((Date.now() - ms) / 1000)); return s < 60 ? `${s}s ago` : `${Math.round(s / 60)}m ago` }

function errText(e: unknown): string {
  const any = e as { error?: { errorMessage?: string; errorCode?: { code?: string } }; message?: string; logs?: string[] }
  if (any?.error?.errorMessage) return `${any.error.errorCode?.code ?? 'Error'}: ${any.error.errorMessage}`
  const m = any?.message ?? String(e)
  return m.length > 240 ? m.slice(0, 240) + '…' : m
}

/** Matches Config.pending_timeout_slots in the Ghostline program (150), plus a small margin. */
const PENDING_TIMEOUT_SLOTS = 155

export default function App() {
  const kp = useMemo(() => loadBurner(), [])
  const provider = useMemo(() => makeProvider(kp), [kp])
  const venue = useMemo(() => new Venue(provider), [provider])
  const ghost = useMemo(() => new Ghost(provider, venue), [provider, venue])

  const [view, setView] = useState<'you' | 'world'>('you')
  const [balance, setBalance] = useState<number | null>(null)
  const [market, setMarket] = useState<MarketState | null | undefined>(undefined)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [me, setMe] = useState<TraderState | null>(null)
  const [stop, setStop] = useState<GhostStopState | null>(null)
  const [traders, setTraders] = useState<TraderState[]>([])
  const [natives, setNatives] = useState<NativeStopState[]>([])
  const [ghosts, setGhosts] = useState<GhostStopState[]>([])
  const [history, setHistory] = useState<Point[]>([])
  const [rpcErr, setRpcErr] = useState<string | null>(null)
  const [slot, setSlot] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [log, setLog] = useState<LogItem[]>([])
  const [keeperOn, setKeeperOn] = useState(true)
  const [lastCheckAt, setLastCheckAt] = useState<number | null>(null)
  const [pendingAt, setPendingAt] = useState<number | null>(null)
  const [, tick] = useState(0)

  // composer
  const [size, setSize] = useState(10)
  const [side, setSide] = useState<0 | 1>(0)
  const [trigger, setTrigger] = useState<string>('')
  const [kind, setKind] = useState<'sl' | 'tp'>('sl')
  const [slip, setSlip] = useState(100)
  const busyRef = useRef(false)
  const prevStatus = useRef<number | null>(null)
  const requested = useRef<{ checks: number; at: number } | null>(null)

  const push = useCallback((text: string, sig?: string, err = false) => setLog((l) => [{ t: Date.now(), text, sig, err }, ...l].slice(0, 60)), [])

  // The public devnet RPC rate-limits, so the account-wide scans (every trader and stop) run on every 4th refresh only.
  const scanTick = useRef(0)
  const refresh = useCallback(async () => {
    try {
      // One RPC call per tick: market, my trader, my stop, Ghostline config and my wallet.
      const { context, value: [ma, ta, sa, ca, wa] } = await connection.getMultipleAccountsInfoAndContext([venue.market, venue.trader, ghost.stop, configPda(), kp.publicKey], 'confirmed')
      setSlot(context.slot)
      const m = venue.decodeMarket(ma?.data), t = venue.decodeTrader(venue.trader, ta?.data), s = ghost.decodeStop(ghost.stop, sa?.data)
      setMarket(m); setMe(t); setStop(s); setBalance((wa?.lamports ?? 0) / LAMPORTS_PER_SOL); setConfigured(!!ca); setRpcErr(null)
      if (m) setHistory((h) => (h.length && h[h.length - 1].price === m.mark && h[h.length - 1].slot === m.markSlot ? h : [...h, { slot: m.markSlot, price: m.mark }].slice(-160)))
      if (scanTick.current++ % 4 === 0) {
        const [ts, ns, gs] = await Promise.all([venue.fetchAllTraders(), venue.fetchAllNativeStops(), ghost.fetchAllStops()])
        setTraders(ts); setNatives(ns); setGhosts(gs)
      }
    } catch (e) {
      setRpcErr(`Can't reach ${RPC_URL}. ${errText(e)}`)
    }
  }, [venue, ghost, kp])

  useEffect(() => {
    refresh()
    const id = setInterval(refresh, 2500)
    const t2 = setInterval(() => tick((x) => x + 1), 1000)
    return () => { clearInterval(id); clearInterval(t2) }
  }, [refresh, kp])

  // Track check transitions for the "checked Xs ago" line and the activity log.
  useEffect(() => {
    const st = stop?.status ?? null
    if (prevStatus.current === 2 && st === 1) { setLastCheckAt(Date.now()); setPendingAt(null); push(`Checked at ${usd(stop!.lastCheckMark)} · not fired (MPC result, no event emitted)`) }
    if (prevStatus.current === 2 && st === 3) { setPendingAt(null); push(`Fired: the encrypted level was crossed at ${usd(stop!.firedMark)}`) }
    if (prevStatus.current !== 4 && st === 4) push(`Executed: position closed at ${usd(stop!.execPrice)}`)
    prevStatus.current = st
  }, [stop, push])

  const run = useCallback(async (label: string, fn: () => Promise<string>) => {
    if (busyRef.current) return
    busyRef.current = true; setBusy(label)
    try { const sig = await fn(); push(label, sig) } catch (e) { push(`${label} failed. ${errText(e)}`, undefined, true) } finally { busyRef.current = false; setBusy(null); refresh() }
  }, [push, refresh])

  // In-tab keeper: the same rule as scripts/keeper.ts. Check only when the mark leaves the checked band (or every 20 s); execute when fired.
  useEffect(() => {
    if (!keeperOn || !stop || !market || busyRef.current) return
    if (stop.status === 1) {
      // A request we sent may not be visible yet (polling lags the chain): wait for the check count to move.
      if (requested.current && requested.current.checks === stop.checks && Date.now() - requested.current.at < 15_000) return
      const outside = stop.checks === 0 || market.mark < stop.lowChecked || market.mark > stop.highChecked
      const stale = slot > 0 && slot - stop.lastCheckSlot > 50 // ~20 s, read from the chain so reloads don't double-check
      if (outside || stale) { setPendingAt(Date.now()); requested.current = { checks: stop.checks, at: Date.now() }; run(outside ? `Keeper: requested a check (mark ${usd(market.mark)} is outside the checked band)` : 'Keeper: heartbeat check', () => ghost.check()) }
    } else if (stop.status === 2 && slot > stop.pendingSince + PENDING_TIMEOUT_SLOTS) {
      // The Arcium cluster never answered this computation. The program lets anyone replace a timed-out check.
      if (requested.current && requested.current.checks === -2 && Date.now() - requested.current.at < 15_000) return
      requested.current = { checks: -2, at: Date.now() }; setPendingAt(Date.now())
      run('Keeper: the last check timed out in the cluster, so it requested a new one', () => ghost.check())
    } else if (stop.status === 3) {
      if (requested.current && requested.current.checks === -1 && Date.now() - requested.current.at < 15_000) return
      requested.current = { checks: -1, at: Date.now() }
      run('Keeper: submitted the reduce-only close', () => ghost.execute())
    }
  })

  const receipt = stop ? loadReceipt(stop.address) : null
  const mark = market?.mark ?? 0
  const liq = me && market ? liqPrice(me, market.maintenanceBps) : null
  const pnl = me && me.baseLots ? ((mark - me.entry) * me.baseLots) / LOTS_PER_SOL / MICRO : 0
  const live = stop && [1, 2, 3].includes(stop.status)
  const delegated = me ? me.positionAuthority.equals(delegatePda(venue.trader)) : false
  const myNative = natives.find((n) => n.trader.equals(venue.trader) && n.active)

  useEffect(() => { if (market && trigger === '') setTrigger(((market.mark * 0.97) / MICRO).toFixed(2)) }, [market, trigger])

  // chart levels
  const levels: Level[] = []
  if (me?.baseLots) levels.push({ price: me.entry, label: `Your entry ${usd(me.entry)} · public`, short: 'Entry', kind: 'public' })
  if (liq) levels.push({ price: liq, label: `Your liquidation ${usd(liq)} · public`, short: 'Liq', kind: 'muted' })
  for (const ns of natives.filter((n) => n.active)) {
    const mine = ns.trader.equals(venue.trader)
    levels.push({ price: ns.trigger, label: `${mine ? 'Your' : short(ns.trader) + '’s'} native stop ${usd(ns.trigger)} · readable by anyone`, short: `Public ${usd(ns.trigger)}`, kind: 'exposed' })
  }
  if (view === 'you' && live && receipt) levels.push({ price: receipt.price, label: `Your Ghost Stop ${usd(receipt.price)} · only this browser knows`, short: `Ghost ${usd(receipt.price)}`, kind: 'private' })
  const band = view === 'world' && live && stop && me?.baseLots
    ? (me.baseLots > 0
      ? { top: stop.lowChecked || mark, bottom: liq ?? (stop.lowChecked || mark) * 0.9, label: 'If it’s a stop-loss: somewhere in here' }
      : { top: liq ?? (stop.highChecked || mark) * 1.1, bottom: stop.highChecked || mark, label: 'If it’s a stop-loss: somewhere in here' })
    : null

  const step1 = !!me, step2 = !!me?.baseLots || (stop?.status === 4)

  if (market === undefined && !rpcErr) return <div className="top"><span className="brand">Ghostline</span><span className="note">Connecting to {RPC_URL}…</span></div>

  return (
    <>
      <header className="top">
        <span className="brand">Ghostline <span className="tag">{CLUSTER} · mock venue</span></span>
        <span className="note">Test wallet <a href={explorerAddr(kp.publicKey.toBase58())} target="_blank" rel="noreferrer">{short(kp.publicKey)}</a> · {balance?.toFixed(2) ?? '…'} SOL</span>
        <button className="b" onClick={() => { resetBurner(); location.reload() }}>New test wallet</button>
      </header>

      {rpcErr && <div className="card" style={{ margin: 16 }}><p className="err">{rpcErr}</p><p className="note">The public devnet RPC rate-limits busy pages. This retries by itself; for a smoother run, set <code>VITE_RPC_URL</code> to a dedicated devnet RPC.</p></div>}
      {balance !== null && balance < MIN_SOL && (
        <div className="card" style={{ margin: 16 }}>
          <strong>Fund your test wallet with devnet SOL</strong>
          <p className="note">This page uses a throwaway devnet wallet stored in this browser. The whole walkthrough costs under {MIN_SOL} SOL. Send a little devnet SOL to:</p>
          <p><code style={{ userSelect: 'all' }}>{kp.publicKey.toBase58()}</code> <button className="b" onClick={() => navigator.clipboard?.writeText(kp.publicKey.toBase58())}>Copy address</button></p>
          <p className="note">
            <button className="b" disabled={!!busy} onClick={() => run('Requested 1 devnet SOL from the faucet', async () => { const b = await requestDevnetSol(kp); setBalance(b / LAMPORTS_PER_SOL); return '' })}>Request 1 devnet SOL</button>{' '}
            If the faucet is rate-limited, use <a href="https://faucet.solana.com" target="_blank" rel="noreferrer">faucet.solana.com</a> (choose Devnet) or <code>solana transfer {kp.publicKey.toBase58()} 0.2 -u d --allow-unfunded-recipient</code>.
          </p>
        </div>
      )}
      {market === null && !rpcErr && <div className="card" style={{ margin: 16 }}><strong>The SOL-PERP market isn’t set up on this chain yet.</strong><p className="note">Run <code>yarn ts-node scripts/setup.ts 150000000</code> in <code>onchain/ghostline_mxe</code>, then this page updates by itself.</p></div>}

      {market && (
        <main className="layout">
          <section className="left">
            <div className="bar">
              <div className="pos">SOL-PERP <span>· mark {usd(mark)} · slot {market.markSlot.toLocaleString()}</span></div>
              <div className="seg" role="group" aria-label="View">
                <button aria-pressed={view === 'you'} onClick={() => setView('you')}>What you see</button>
                <button aria-pressed={view === 'world'} onClick={() => setView('world')}>What the world sees</button>
              </div>
            </div>
            <Chart history={history} levels={levels} band={band} checks={stop && stop.checks > 0 && [1, 2, 3].includes(stop.status) ? [{ price: stop.lastCheckMark, fired: false }] : []} />
            <p className="cap">
              {view === 'you'
                ? 'Your view. The dashed line is decrypted from the receipt in this browser; nothing on-chain contains it.'
                : 'Built only from on-chain accounts. Native stops show their exact price; your Ghost Stop shows only the band a watcher can infer from public checks.'}
            </p>
            <div className="acts">
              <span className="note" style={{ alignSelf: 'center' }}>Move the mock market (anyone can, up to {market.maxMoveBps / 100}% per transaction):</span>
              <button className="b w" disabled={!!busy} onClick={() => run('Moved mark −1%', () => venue.moveMark(mark * 0.99))}>Mark −1%</button>
              <button className="b" disabled={!!busy} onClick={() => run('Moved mark +1%', () => venue.moveMark(mark * 1.01))}>Mark +1%</button>
              {receipt && live && <button className="b" disabled={!!busy} onClick={() => {
                // Aim just past the level, but stay inside the venue's 2%-per-transaction bound.
                const target = receipt.price * (receipt.price < mark ? 0.997 : 1.003)
                const next = target < mark ? Math.max(target, mark * 0.981) : Math.min(target, mark * 1.019)
                run(next === target ? 'Moved mark through your Ghost Stop' : 'Moved mark toward your Ghost Stop (2% per move; press again)', () => venue.moveMark(next))
              }}>Walk toward my stop</button>}
            </div>

            <div className="card">
              <h3>Public record on this chain</h3>
              <p className="note">Every trader account and stop account, decoded straight from the programs. This is what anyone can read.</p>
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 14 }}>
                <thead><tr style={{ color: 'var(--mute)', textAlign: 'left' }}><th>Trader</th><th>Position</th><th>Entry</th><th>Stop on chain</th></tr></thead>
                <tbody>
                  {traders.filter((t) => t.baseLots !== 0 || natives.some((n) => n.trader.equals(t.address) && n.active) || ghosts.some((g) => g.trader.equals(t.address) && [1, 2, 3].includes(g.status))).map((t) => {
                    const ns = natives.find((n) => n.trader.equals(t.address) && n.active)
                    const gs = ghosts.find((g) => g.trader.equals(t.address) && [1, 2, 3].includes(g.status))
                    return (
                      <tr key={t.address.toBase58()} style={{ borderTop: '1px solid var(--line)' }}>
                        <td><a href={explorerAddr(t.address.toBase58())} target="_blank" rel="noreferrer">{short(t.address)}</a>{t.address.equals(venue.trader) ? ' (you)' : ''}</td>
                        <td>{t.baseLots === 0 ? 'flat' : `${t.baseLots > 0 ? 'long' : 'short'} ${sol(Math.abs(t.baseLots))} SOL`}</td>
                        <td>{t.baseLots ? usd(t.entry) : '—'}</td>
                        <td>{ns ? <span style={{ color: 'var(--coral)' }}>{ns.kind === 1 ? 'Stop-loss' : 'Take-profit'} at {usd(ns.trigger)}</span>
                          : gs ? <span>Ghost Stop · <span className="cipher">{hex(gs.ctPrice, 8)}…</span> · {STATUS[gs.status]}</span> : 'none'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <aside className="right">
            {configured === false && <p className="err">Ghostline isn’t configured on this chain. Run the setup script.</p>}

            <div className={`card ${step1 ? 'done' : ''}`}>
              <div className="step"><span className={`num ${step1 ? 'ok' : ''}`}>1</span><h3 style={{ margin: 0 }}>Open a test trading account</h3></div>
              {me ? <dl className="kv"><dt>Mock collateral</dt><dd>{usd(me.collateral)}</dd><dt>Trading signer</dt><dd>{delegated ? 'Ghostline (close-only)' : 'your wallet'}</dd></dl>
                : <><p className="note">Registers you on the mock venue and credits 10,000 mock USDC.</p><button className="b p" disabled={!!busy} onClick={() => run('Opened trading account with 10,000 mock USDC', () => venue.onboard(10_000))}>Open account</button></>}
            </div>

            {me && (
              <div className={`card ${step2 && me.baseLots ? 'done' : ''}`}>
                <div className="step"><span className={`num ${me.baseLots ? 'ok' : ''}`}>2</span><h3 style={{ margin: 0 }}>Hold a position</h3></div>
                {me.baseLots ? (
                  <dl className="kv"><dt>Position</dt><dd>{me.baseLots > 0 ? 'Long' : 'Short'} {sol(Math.abs(me.baseLots))} SOL</dd><dt>Entry</dt><dd>{usd(me.entry)}</dd><dt>Unrealized P&amp;L</dt><dd>{pnl >= 0 ? '+' : '−'}${Math.abs(pnl).toFixed(2)}</dd><dt>Est. liquidation</dt><dd>{liq ? usd(liq) : '—'}</dd></dl>
                ) : (
                  <>
                    <div className="row2">
                      <div><label htmlFor="sz">Size (SOL)</label><input id="sz" type="number" min={1} max={500} value={size} onChange={(e) => setSize(Number(e.target.value))} /></div>
                      <div><label htmlFor="sd">Side</label><select id="sd" value={side} onChange={(e) => setSide(Number(e.target.value) as 0 | 1)}><option value={0}>Long</option><option value={1}>Short</option></select></div>
                    </div>
                    <button className="b p" disabled={!!busy || size <= 0} onClick={() => run(`Opened ${side === 0 ? 'long' : 'short'} ${size} SOL`, () => venue.order(side, Math.round(size * LOTS_PER_SOL), mark))}>Open {side === 0 ? 'long' : 'short'}</button>
                  </>
                )}
              </div>
            )}

            {me?.baseLots !== undefined && me.baseLots !== 0 && !live && (
              <div className="card">
                <div className="step"><span className="num">3</span><h3 style={{ margin: 0 }}>Set a Ghost Stop</h3></div>
                <div className="seg" role="group" aria-label="Stop type"><button aria-pressed={kind === 'sl'} onClick={() => setKind('sl')}>Stop-loss</button><button aria-pressed={kind === 'tp'} onClick={() => setKind('tp')}>Take-profit</button></div>
                <div className="row2">
                  <div><label htmlFor="tg">Trigger price (USD)</label><input id="tg" type="number" step="0.01" value={trigger} onChange={(e) => setTrigger(e.target.value)} /></div>
                  <div><label htmlFor="sp">Slippage cap</label><select id="sp" value={slip} onChange={(e) => setSlip(Number(e.target.value))}><option value={50}>0.5%</option><option value={100}>1%</option><option value={200}>2%</option></select></div>
                </div>
                <p className="note">Encrypted in this browser for the Arcium cluster. One transaction makes Ghostline your close-only trading signer and stores the ciphertext.</p>
                <button className="b p" disabled={!!busy || !(Number(trigger) > 0)} onClick={() => run(`Encrypted and armed a Ghost Stop`, () => ghost.arm(Math.round(Number(trigger) * MICRO), kind === 'tp', slip))}>Encrypt &amp; arm stop</button>
                <details><summary className="note">Compare: place a public native stop instead</summary>
                  <p className="note" style={{ marginTop: 8 }}>This writes the exact price to a public venue account, like Phoenix does today. Watch it appear in “What the world sees”.</p>
                  <div className="acts">{myNative
                    ? <button className="b" disabled={!!busy} onClick={() => run('Canceled native stop', () => venue.cancelNativeStop())}>Cancel native stop</button>
                    : <button className="b w" disabled={!!busy || !(Number(trigger) > 0)} onClick={() => run(`Placed a public native stop at $${trigger}`, () => venue.placeNativeStop(Math.round(Number(trigger) * MICRO), kind === 'tp' ? 2 : 1, slip))}>Place public stop at ${trigger}</button>}</div>
                </details>
              </div>
            )}

            {stop && (live || stop.status === 4 || stop.status === 5 || stop.status === 6) && (
              <div className="card">
                <div className="step"><span className={`num ${stop.status === 4 ? 'ok' : ''}`}>{live ? 4 : '✓'}</span><h3 style={{ margin: 0 }}>Ghost Stop · {STATUS[stop.status]}</h3></div>
                <div className="status">
                  {stop.status === 1 && (stop.checks === 0 ? <strong>Armed · awaiting first check</strong> : <strong>Checked {lastCheckAt ? ago(lastCheckAt) : ''} at {usd(stop.lastCheckMark)} · not fired</strong>)}
                  {stop.status === 2 && <strong>Checking in the Arcium cluster{pendingAt ? ` · ${Math.round((Date.now() - pendingAt) / 1000)}s` : ''}</strong>}
                  {stop.status === 2 && <p className="note">Mark {usd(stop.pendingMark)} was sampled on-chain. The nodes compare it with your encrypted level without decrypting it.</p>}
                  {stop.status === 3 && <><strong>Fired at {usd(stop.firedMark)}</strong><p className="note">A fire is permission to close, not a fill. Anyone can submit the close.</p></>}
                  {stop.status === 4 && <><strong>Executed at {usd(stop.execPrice)}</strong><p className="note">Fired at {usd(stop.firedMark)}; the close was reduce-only and the program required the position to end flat.</p></>}
                  {stop.status === 5 && <strong>Canceled. Your position stays open.</strong>}
                  {stop.status === 6 && <strong>Retired: the position was closed or flipped outside Ghostline.</strong>}
                </div>
                <dl className="kv">
                  <dt>Your level (this browser only)</dt><dd>{receipt ? `${receipt.isTp ? 'TP' : 'SL'} ${usd(receipt.price)}` : 'not on this device'}</dd>
                  <dt>Checks so far</dt><dd>{stop.checks}</dd>
                  <dt>Watcher can infer</dt><dd>{stop.checks ? (me && me.baseLots < 0 ? `SL above ${usd(stop.highChecked)}` : `SL below ${usd(stop.lowChecked)}`) : 'nothing yet'}</dd>
                  <dt>Slippage cap</dt><dd>{stop.slippageBps / 100}%</dd>
                </dl>
                <div><label>Stored on-chain (encrypted trigger)</label><div className="cipher">{hex(stop.ctPrice)}</div></div>
                <label className="note" style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--ink)' }}><input type="checkbox" checked={keeperOn} onChange={(e) => setKeeperOn(e.target.checked)} /> Run a keeper in this tab</label>
                <div className="acts">
                  {stop.status === 1 && <button className="b" disabled={!!busy} onClick={() => { setPendingAt(Date.now()); run('Requested a check (permissionless)', () => ghost.check()) }}>Request check</button>}
                  {stop.status === 3 && <button className="b p" disabled={!!busy} onClick={() => run('Submitted the close (permissionless)', () => ghost.execute())}>Execute close</button>}
                  {live && <button className="b" disabled={!!busy} onClick={() => run('Canceled Ghost Stop', () => ghost.cancel())}>Cancel stop</button>}
                  {delegated && <button className="b" disabled={!!busy} onClick={() => run('Revoked: your wallet is the trading signer again', () => venue.revoke())}>Revoke permission</button>}
                  {!live && <button className="b" disabled={!!busy} onClick={() => run('Closed the stop account and reclaimed rent', () => ghost.close())}>Clear and start again</button>}
                </div>
              </div>
            )}

            <div className="card">
              <h3>Activity</h3>
              {busy && <p className="note">Sending: {busy}…</p>}
              <ul className="log">
                {log.length === 0 && <li className="note">Transactions you send appear here with Explorer links.</li>}
                {log.map((l) => (
                  <li key={l.t + l.text} className={l.err ? 'err' : ''}>
                    {l.text} {l.sig && <a href={explorerTx(l.sig)} target="_blank" rel="noreferrer">view tx</a>}
                    <span className="note"> · {ago(l.t)}</span>
                  </li>
                ))}
              </ul>
            </div>
          </aside>
        </main>
      )}
    </>
  )
}
