import { useSyncExternalStore } from 'react'
import { Flex, Link, ScrollArea, Tabs, Text } from '@radix-ui/themes'
import { explorerTx } from '../config'
import { ago } from '../format'
import type { Shroud } from '../hooks/useShroud'
import type { Tab } from '../types'
import { Positions } from './Positions'
import { PrivateStopDetails } from './PrivateStopDetails'
import { StopBook } from './StopBook'
import { WatcherRecords } from './WatcherRecords'

const query = '(width < 1200px)'
function subscribe(onChange: () => void) {
  const media = window.matchMedia(query)
  media.addEventListener('change', onChange)
  return () => media.removeEventListener('change', onChange)
}
const isCompact = () => window.matchMedia(query).matches

export function BottomTabs({ app }: { app: Shroud }) {
  const compact = useSyncExternalStore(subscribe, isCompact)
  const selected = app.tab === 'book' && !compact ? 'positions' : app.tab
  const panels = [
    ['positions', <Positions app={app} />], ['stop', <PrivateStopDetails app={app} />],
    ['watch', <WatcherRecords app={app} />], ['activity', <Activity log={app.log} />],
    ...(compact ? [['book', <StopBook app={app} embedded />]] as const : []),
  ] as const
  return (
    <section className="bottom-panel" aria-label="Positions and stops">
      <Tabs.Root value={selected} onValueChange={(value) => app.setTab(value as Tab)} className="bottom-tabs">
        <ScrollArea className="tab-strip" scrollbars="horizontal" type="auto">
          <Tabs.List color="gray" aria-label="Account views">
            <Tabs.Trigger value="positions">Positions <Text className="tab-count">{app.pos ? 1 : 0}</Text></Tabs.Trigger>
            <Tabs.Trigger value="stop">Private stop {app.live && <span role="img" aria-label="Live" className="live-dot" />}</Tabs.Trigger>
            <Tabs.Trigger value="watch">What watchers see</Tabs.Trigger>
            <Tabs.Trigger value="activity">Activity</Tabs.Trigger>
            {compact && <Tabs.Trigger value="book">Stop book</Tabs.Trigger>}
          </Tabs.List>
        </ScrollArea>
        {panels.map(([id, content]) => <Tabs.Content key={id} value={id} className="tab-content"><ScrollArea type="auto" scrollbars="vertical">{content}</ScrollArea></Tabs.Content>)}
      </Tabs.Root>
    </section>
  )
}

function Activity({ log }: { log: Shroud['log'] }) {
  if (!log.length) return <Text as="div" className="panel-empty muted">No activity yet</Text>
  return (
    <ul className="activity-list">
      {log.map((item, index) => (
        <li key={`${item.t}-${index}`}>
          <Flex align="baseline" gap="3" wrap="wrap">
            <Text className={item.err ? 'short' : undefined}>{item.text}</Text>
            {item.sig && <Link color="gray" underline="always" href={explorerTx(item.sig)} target="_blank" rel="noreferrer">Explorer</Link>}
            <Text className="label activity-time" asChild><time dateTime={new Date(item.t).toISOString()}>{ago(item.t)}</time></Text>
          </Flex>
        </li>
      ))}
    </ul>
  )
}
