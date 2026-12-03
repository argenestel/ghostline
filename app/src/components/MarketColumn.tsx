import { useState } from 'react'
import { Badge, ScrollArea, Tabs } from '@radix-ui/themes'
import type { Shroud } from '../hooks/useShroud'
import { Help } from './Controls'
import { StopBook } from './StopBook'
import { Trades } from './Trades'

type Pane = 'trades' | 'book'

/** Hyperliquid-style side column: the live trade feed and Shroud's stop book share one slot. */
export function MarketColumn({ app }: { app: Shroud }) {
  const [pane, setPaneState] = useState<Pane>(() => (localStorage.getItem('shroud.column') === 'book' ? 'book' : 'trades'))
  const setPane = (value: Pane) => { localStorage.setItem('shroud.column', value); setPaneState(value) }
  return (
    <Tabs.Root value={pane} onValueChange={(value) => setPane(value as Pane)} className="market-column">
      <div className="market-column-top">
        <Tabs.List size="2" aria-label="Market activity">
          <Tabs.Trigger value="trades">Trades</Tabs.Trigger>
          <Tabs.Trigger value="book">Stop book {app.livePrivateStops > 0 && <Badge color="cyan" variant="soft" radius="full" ml="1">{app.livePrivateStops}</Badge>}</Tabs.Trigger>
        </Tabs.List>
        <Help label="About this column" text="Trades are every fill on the devnet venue, including labelled bots. The stop book shows public stop levels and private stops, whose levels stay encrypted." />
      </div>
      <Tabs.Content value="trades" className="market-column-body"><Trades /></Tabs.Content>
      <Tabs.Content value="book" className="market-column-body">
        <ScrollArea type="auto" scrollbars="vertical"><StopBook app={app} embedded /></ScrollArea>
      </Tabs.Content>
    </Tabs.Root>
  )
}
