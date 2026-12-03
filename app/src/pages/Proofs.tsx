import { useEffect, useMemo, useState } from 'react'
import { Anchor, Badge, Button, Group, Loader, Table, Text } from '@mantine/core'
import { explorerAddr, explorerTx, sol, usd } from '../config'
import { money, short } from '../format'
import { hex, type ProofState } from '../ghost'
import { href } from '../route'
import type { Shroud } from '../hooks/useShroud'
import styles from './Pages.module.css'

const SLOT_MS = 400
const slotsAgo = (now: number, slot: number) => {
  const minutes = Math.max(0, Math.round(((now - slot) * SLOT_MS) / 60_000))
  return minutes < 60 ? `~${minutes}m ago` : minutes < 2880 ? `~${Math.round(minutes / 60)}h ago` : `~${Math.round(minutes / 1440)}d ago`
}
const kind = (proof: ProofState) => (proof.isTp ? 'Take profit' : 'Stop loss')
const leadMinutes = (proof: ProofState) => Math.round(((proof.firedSlot - proof.armedSlot) * SLOT_MS) / 60_000)

export function Proofs({ app, trader }: { app: Shroud; trader?: string }) {
  const proofs = useMemo(() => trader ? app.proofs.filter((proof) => proof.trader.toBase58() === trader) : app.proofs, [app.proofs, trader])
  const name = (key: string) => app.bots.get(key)?.name

  return (
    <section className={styles.page} aria-labelledby="proofs-title">
      <div className={styles.head}>
        <h1 id="proofs-title" className={styles.title}>{trader ? `Proofs for ${name(trader) ?? short(trader)}` : 'Proofs'}</h1>
        <Text className={styles.lede}>
          Every private stop that closed a position. Each one shows its level was hidden on-chain until the moment it fired.
        </Text>
        {trader && <Anchor href={href({ page: 'proofs' })}>Show all proofs</Anchor>}
      </div>

      {!app.scanned.proofs ? <Text className={styles.empty}>Loading proofs…</Text>
        : proofs.length === 0 ? <Text className={styles.empty}>No private stop has filled yet. Proofs appear here when one does.</Text>
        : (
          <Table.ScrollContainer minWidth={760}>
            <Table className={styles.table} highlightOnHover verticalSpacing="sm">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Proof</Table.Th>
                  <Table.Th>Trader</Table.Th>
                  <Table.Th>Stop</Table.Th>
                  <Table.Th className={styles.num}>Level</Table.Th>
                  <Table.Th className={styles.num}>Fill</Table.Th>
                  <Table.Th className={styles.num}>Hidden for</Table.Th>
                  <Table.Th className={styles.num}>Private checks</Table.Th>
                  <Table.Th className={styles.num}>Filled</Table.Th>
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {proofs.map((proof) => {
                  const key = proof.trader.toBase58()
                  return (
                    <Table.Tr key={proof.index}>
                      <Table.Td><Anchor href={href({ page: 'proof', index: proof.index })}>#{proof.index + 1}</Anchor></Table.Td>
                      <Table.Td>
                        <Group gap={8} wrap="nowrap">
                          <span>{name(key) ?? short(proof.owner)}</span>
                          {app.bots.has(key) && <Badge variant="outline" color="gray" size="sm">Bot</Badge>}
                        </Group>
                      </Table.Td>
                      <Table.Td>{kind(proof)} on {proof.isLong ? 'long' : 'short'}</Table.Td>
                      <Table.Td className={styles.num}>{usd(proof.triggerPrice)}</Table.Td>
                      <Table.Td className={styles.num}>{usd(proof.fillPrice)}</Table.Td>
                      <Table.Td className={styles.num}>{leadMinutes(proof) < 1 ? '<1 min' : `${leadMinutes(proof)} min`}</Table.Td>
                      <Table.Td className={styles.num}>{proof.checks}</Table.Td>
                      <Table.Td className={styles.num}>{app.slot ? slotsAgo(app.slot, proof.executedSlot) : '—'}</Table.Td>
                    </Table.Tr>
                  )
                })}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
    </section>
  )
}

type Scan = { state: 'idle' } | { state: 'running'; done: number; total: number } | {
  state: 'done'; before: { signature: string; slot: number; found: boolean }[]; reveal?: string; error?: string
}

/** u64 little-endian bytes of the level, as they would appear in instruction data or account bytes. */
const leBytes = (value: number) => { const bytes = new Uint8Array(8); new DataView(bytes.buffer).setBigUint64(0, BigInt(value), true); return bytes }
/** The public devnet RPC rate-limits per method; back off and retry instead of failing the search. */
async function retry<T>(call: () => Promise<T>, attempts = 6): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try { return await call() } catch (error) {
      if (attempt >= attempts - 1 || !/429|Too many/i.test(String(error))) throw error
      await new Promise((resolve) => setTimeout(resolve, 800 * 2 ** attempt))
    }
  }
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const contains = (haystack: Uint8Array, needle: Uint8Array) => {
  outer: for (let i = 0; i + needle.length <= haystack.length; i++) {
    for (let j = 0; j < needle.length; j++) if (haystack[i + j] !== needle[j]) continue outer
    return true
  }
  return false
}

export function ProofDetail({ app, index }: { app: Shroud; index: number }) {
  const proof = app.proofs.find((item) => item.index === index)
  const [scan, setScan] = useState<Scan>({ state: 'idle' })
  useEffect(() => setScan({ state: 'idle' }), [index])

  if (!app.scanned.proofs) return <section className={styles.page}><Text className={styles.empty}>Loading proof…</Text></section>
  if (!proof) return (
    <section className={styles.page}>
      <h1 className={styles.title}>Proof #{index + 1}</h1>
      <Text className={styles.empty}>This proof does not exist yet. <Anchor href={href({ page: 'proofs' })}>See all proofs</Anchor></Text>
    </section>
  )

  const key = proof.trader.toBase58()
  const botName = app.bots.get(key)?.name

  /**
   * Reads every transaction that touched this stop between arming and firing, and searches its
   * instruction data, inner instructions and logs for the level, as u64 bytes and as text.
   */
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
      const reveal = window.find((item) => item.slot === proof.firedSlot)?.signature
      const needle = leBytes(proof.triggerPrice)
      const text = [String(proof.triggerPrice), (proof.triggerPrice / 1e6).toFixed(2)]
      const results: { signature: string; slot: number; found: boolean }[] = []
      setScan({ state: 'running', done: 0, total: preFire.length })
      for (const item of preFire) {
        await pause(250)
        const transaction = await retry(() => connection.getTransaction(item.signature, { commitment: 'confirmed', maxSupportedTransactionVersion: 0 }))
        const datas = [
          ...(transaction?.transaction.message.compiledInstructions.map((ix) => ix.data) ?? []),
          ...(transaction?.meta?.innerInstructions?.flatMap((inner) => inner.instructions.map((ix) => Uint8Array.from(atob(ix.data), (c) => c.charCodeAt(0)))) ?? []),
        ]
        const logs = transaction?.meta?.logMessages?.join('\n') ?? ''
        const found = datas.some((data) => contains(data, needle)) || text.some((t) => logs.includes(t))
        results.push({ signature: item.signature, slot: item.slot, found })
        setScan({ state: 'running', done: results.length, total: preFire.length })
      }
      setScan({ state: 'done', before: results, reveal })
    } catch (error) {
      setScan({ state: 'done', before: [], error: error instanceof Error ? error.message : String(error) })
    }
  }

  const leaks = scan.state === 'done' ? scan.before.filter((item) => item.found).length : 0

  return (
    <section className={styles.page} aria-labelledby="proof-title">
      <div className={styles.head}>
        <Anchor href={href({ page: 'proofs' })}>All proofs</Anchor>
        <h1 id="proof-title" className={styles.title}>Proof #{proof.index + 1}</h1>
        <Text className={styles.lede}>
          {kind(proof)} on a {sol(proof.baseLots)} SOL {proof.isLong ? 'long' : 'short'} by {botName ?? short(proof.owner)}
          {botName ? ' (bot)' : ''}. Filled at {usd(proof.fillPrice)}, {money(proof.realizedPnl / 1e6)}.
        </Text>
      </div>

      <ol className={styles.timeline}>
        <li>
          <h2>Armed, level encrypted</h2>
          <p>Slot {proof.armedSlot.toLocaleString()}. The chain stored only ciphertext. Its fingerprint:</p>
          <code className={styles.hash}>{hex(proof.ctHash)}</code>
        </li>
        <li>
          <h2>Checked {proof.checks} times in private</h2>
          <p>Arcium nodes compared the encrypted level with the live mark. Each check returned only "not yet".</p>
        </li>
        <li>
          <h2>Fired and revealed at {usd(proof.triggerPrice)}</h2>
          <p>Slot {proof.firedSlot.toLocaleString()}, mark {usd(proof.firedMark)}. The level became public only in this step.</p>
        </li>
        <li>
          <h2>Closed at {usd(proof.fillPrice)}</h2>
          <p>Slot {proof.executedSlot.toLocaleString()}. A reduce-only order capped at {proof.slippageBps / 100}% slippage.</p>
        </li>
      </ol>

      <div className={styles.verify}>
        <h2>Check it yourself</h2>
        <p>Search every transaction before the fire for {usd(proof.triggerPrice)}, as raw bytes and as text.</p>
        {scan.state === 'idle' && <Button onClick={() => void verify()}>Search transactions</Button>}
        {scan.state === 'running' && <Group gap="sm"><Loader size="sm" /><Text>Read {scan.done} of {scan.total} transactions</Text></Group>}
        {scan.state === 'done' && (scan.error
          ? (
            <>
              <Text data-tone="short">The search stopped: devnet is limiting requests. Try again in a few seconds.</Text>
              <Button variant="default" onClick={() => void verify()}>Try again</Button>
            </>
          )
          : (
            <>
              <Text className={styles.verdict} data-tone={leaks ? 'short' : 'long'}>
                {leaks ? `Found the level in ${leaks} of ${scan.before.length} transactions before the fire.`
                  : `Not found in any of the ${scan.before.length} transactions before the fire.`}
              </Text>
              <ul className={styles.txList}>
                {scan.before.map((item) => (
                  <li key={item.signature}>
                    <Anchor href={explorerTx(item.signature)} target="_blank" rel="noreferrer">{short(item.signature)}</Anchor>
                    <span>slot {item.slot.toLocaleString()}</span>
                    <span data-tone={item.found ? 'short' : undefined}>{item.found ? 'contains level' : 'no level'}</span>
                  </li>
                ))}
                {scan.reveal && (
                  <li>
                    <Anchor href={explorerTx(scan.reveal)} target="_blank" rel="noreferrer">{short(scan.reveal)}</Anchor>
                    <span>slot {proof.firedSlot.toLocaleString()}</span>
                    <span>reveal</span>
                  </li>
                )}
              </ul>
            </>
          ))}
      </div>

      <Group gap="lg" className={styles.links}>
        <Anchor href={explorerAddr(proof.address.toBase58())} target="_blank" rel="noreferrer">Proof account</Anchor>
        <Anchor href={explorerAddr(proof.stop.toBase58())} target="_blank" rel="noreferrer">Stop account</Anchor>
        <Anchor href={explorerAddr(proof.trader.toBase58())} target="_blank" rel="noreferrer">Trader account</Anchor>
      </Group>
    </section>
  )
}
