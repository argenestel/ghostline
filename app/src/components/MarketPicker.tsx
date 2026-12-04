import { useMemo, useState, type KeyboardEvent } from 'react'
import { Popover, Text, TextField } from '@radix-ui/themes'
import { ChevronDown, Search } from 'lucide-react'
import { isMainnet } from '../config'
import { compactUsd } from '../format'
import { useMarketList } from '../marketApi'
import { fmtPrice, KIND_LABEL, offeredMarkets, selectMarket, useMarket, type Kind } from '../markets'
import './MarketBar.css'

const ORDER: Kind[] = ['crypto', 'stock', 'etf', 'commodity', 'fx']

function moveMarketFocus(event: KeyboardEvent<HTMLDivElement>) {
  const { key, altKey, ctrlKey, metaKey, shiftKey } = event
  if (altKey || ctrlKey || metaKey || shiftKey || event.nativeEvent.isComposing) return
  if (key !== 'ArrowDown' && key !== 'ArrowUp' && key !== 'Home' && key !== 'End') return

  const options = Array.from(event.currentTarget.querySelectorAll<HTMLButtonElement>('.market-picker-row'))
  if (!options.length) return
  const index = options.findIndex((option) => option === event.target)
  const last = options.length - 1
  const next = key === 'Home' ? 0 : key === 'End' ? last
    : key === 'ArrowDown' ? (index === last ? 0 : index + 1)
    : index <= 0 ? last : index - 1
  event.preventDefault()
  options[next]?.focus()
}

/** Instrument title and the market switcher (one per venue market). */
export function MarketPicker() {
  const current = useMarket()
  const markets = offeredMarkets()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const { rows } = useMarketList(open)
  const byMarket = useMemo(() => new Map((rows ?? []).map((row) => [row.symbol, row])), [rows])
  const q = query.trim().toLowerCase()
  const groups = useMemo(() => {
    const shown = markets.filter((m) => !q || m.ticker.toLowerCase().includes(q) || m.name.toLowerCase().includes(q))
    return ORDER.map((kind) => {
      const group = shown.filter((m) => m.kind === kind)
      if (isMainnet) group.sort((a, b) => (byMarket.get(b.symbol)?.volume24h ?? -1) - (byMarket.get(a.symbol)?.volume24h ?? -1))
      return { kind, group }
    }).filter(({ group }) => group.length > 0)
  }, [markets, q, byMarket])
  const leverage = isMainnet ? current.specs?.maxLeverage : 10
  const splitIcon = current.ticker.length === 6 || (isMainnet && current.ticker.length > 6)
  const title = (
    <>
      <span className="market-icon" aria-hidden="true" data-len={splitIcon ? 6 : current.ticker.length}>
        {splitIcon ? <><span>{current.ticker.slice(0, 3)}</span><span>{current.ticker.slice(3)}</span></> : current.ticker}
      </span>
      <div className="instrument-title">
        <h1>{current.label}</h1>
        <Text className="label">{current.name}{leverage != null && ` · ${leverage}x`}</Text>
      </div>
    </>
  )
  if (markets.length < 2) return title
  return (
    <Popover.Root open={open} onOpenChange={(next) => { setOpen(next); if (!next) setQuery('') }}>
      <Popover.Trigger>
        <button type="button" className="market-picker-trigger" aria-label={`Market: ${current.label}. Change market`}>
          {title}
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </Popover.Trigger>
      <Popover.Content className="market-picker" align="start" sideOffset={8} collisionPadding={8} aria-label="Markets" onKeyDown={moveMarketFocus}>
        <TextField.Root className="market-picker-search" size="2" color="gray" placeholder="Search markets" value={query} onChange={(event) => setQuery(event.target.value)} autoFocus aria-label="Search markets">
          <TextField.Slot><Search size={15} /></TextField.Slot>
        </TextField.Root>
        <div className="market-picker-head" aria-hidden="true"><span>Market</span><span>Mark</span><span>24h</span><span>Volume</span></div>
        <div className="market-picker-list" role="listbox" aria-label="Markets">
          {groups.map(({ kind, group }) => {
            return (
              <div key={kind} role="group" aria-label={KIND_LABEL[kind]}>
                <Text as="div" className="market-picker-group">{KIND_LABEL[kind]}</Text>
                {group.map((m) => {
                  const row = byMarket.get(m.symbol)
                  const change = row?.change24h == null ? null : row.change24h * 100
                  return (
                    <button
                      key={m.symbol} type="button" role="option" aria-selected={m === current}
                      className="market-picker-row" data-active={m === current || undefined}
                      onClick={() => { setOpen(false); selectMarket(m.symbol) }}
                    >
                      <span className="market-picker-name">
                        <strong>{m.logoUri && <img src={m.logoUri} alt="" width="16" height="16" loading="lazy" />}{m.ticker}</strong><span>{m.name}</span>
                      </span>
                      <span>{row?.mark ? fmtPrice(row.mark, m) : row && !row.listed ? 'Not listed' : '—'}</span>
                      <span className={change === null ? 'muted' : change > 0 ? 'long' : change < 0 ? 'short' : ''}>
                        {change === null ? '—' : `${change < 0 ? '−' : '+'}${Math.abs(change).toFixed(2)}%`}
                      </span>
                      <span className="muted">{row ? compactUsd(row.volume24h) : '—'}</span>
                    </button>
                  )
                })}
              </div>
            )
          })}
          {!groups.length && <Text as="p" className="muted market-picker-empty">No market matches “{query}”.</Text>}
        </div>
      </Popover.Content>
    </Popover.Root>
  )
}
