import type { ReactNode } from 'react'
import { Activity as ActivityIcon } from 'lucide-react'
import './Panels.css'
import { Badge, Flex, Link, ScrollArea, Tabs, Text } from '@radix-ui/themes'
import { explorerTx } from '../config'
import { ago } from '../format'
import type { Shroud } from '../hooks/useShroud'
import type { Tab } from '../types'
import { Positions } from './Positions'
import { PrivateStopDetails } from './PrivateStopDetails'
import { PublicRecords } from './PublicRecords'
import { StopBook } from './StopBook'
import { Trades } from './Trades'

export function BottomTabs({ app, compact }: { app: Shroud; compact: boolean }) {
  const selected = !compact && (app.tab === 'book' || app.tab === 'trades') ? 'positions' : app.tab
  const panels: Partial<Record<Tab, ReactNode>> = {
    positions: <Positions app={app} />,
    stop: <PrivateStopDetails app={app} />,
    public: <PublicRecords app={app} />,
    activity: <Activity log={app.log} />,
    ...(compact && { book: <StopBook app={app} /> }),
  }
  return (
    <section className="bottom-panel" id="account-tabs" aria-label="Positions and stops" data-priority={app.pos !== 0 || app.live || undefined}>
      <Tabs.Root value={selected} onValueChange={(value) => app.setTab(value as Tab)} className="bottom-tabs">
        <ScrollArea className="tab-strip" scrollbars="horizontal" type="scroll">
          <Tabs.List color="gray" aria-label="Account and market views">
            <Tabs.Trigger value="positions">Positions <Text className="tab-count">{app.pos ? 1 : 0}</Text></Tabs.Trigger>
            {compact && <Tabs.Trigger value="trades">Trades</Tabs.Trigger>}
            <Tabs.Trigger value="stop">Private stop {app.live && <span role="img" aria-label="Live" className="live-dot" />}</Tabs.Trigger>
            <Tabs.Trigger value="public">Public record</Tabs.Trigger>
            <Tabs.Trigger value="activity">Activity</Tabs.Trigger>
            {compact && <Tabs.Trigger value="book">Stop book {app.livePrivateStops > 0 && <Badge color="cyan" variant="soft" ml="1">{app.livePrivateStops}</Badge>}</Tabs.Trigger>}
          </Tabs.List>
        </ScrollArea>
        {Object.entries(panels).map(([id, content]) => <Tabs.Content key={id} value={id} className="tab-content"><ScrollArea type="auto" scrollbars="vertical">{content}</ScrollArea></Tabs.Content>)}
        {compact && <Tabs.Content value="trades" className="tab-content"><Trades /></Tabs.Content>}
      </Tabs.Root>
    </section>
  )
}

function Activity({ log }: { log: Shroud['log'] }) {
  if (!log.length) return <Text as="div" className="panel-empty"><ActivityIcon size={20} aria-hidden="true" />No activity yet</Text>
  return (
    <ul className="activity-list">
      {log.map((item, index) => (
        <li key={`${item.t}-${index}`}>
          <Flex align="baseline" gap="3" wrap="wrap">
            <Text className={item.err ? 'activity-error' : undefined}>{item.text}</Text>
            {item.sig && <Link color="gray" underline="always" href={explorerTx(item.sig)} target="_blank" rel="noreferrer">Explorer</Link>}
            <Text className="label activity-time" asChild><time dateTime={new Date(item.t).toISOString()}>{ago(item.t)}</time></Text>
          </Flex>
        </li>
      ))}
    </ul>
  )
}
