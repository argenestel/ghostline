import { Anchor, Group, List, ScrollArea, Stack, Tabs, Text } from '@mantine/core'
import { useMediaQuery } from '@mantine/hooks'
import { explorerTx } from '../config'
import { ago } from '../format'
import type { Shroud } from '../hooks/useShroud'
import type { Tab } from '../types'
import styles from './BottomPanel.module.css'
import { Positions } from './Positions'
import { PrivateStopDetails } from './PrivateStopDetails'
import { StopBook } from './StopBook'
import { WatcherRecords } from './WatcherRecords'

export function BottomTabs({ app }: { app: Shroud }) {
  const compact = useMediaQuery('(width < 1200px)', undefined, { getInitialValueInEffect: false })
  const selected = app.tab === 'book' && !compact ? 'positions' : app.tab

  return (
    <Tabs
      component="section"
      aria-label="Positions and stops"
      className={styles.root}
      classNames={{ list: styles.tabList, tab: styles.tab, panel: styles.panel }}
      value={selected}
      onChange={(value) => { if (value) app.setTab(value as Tab) }}
      keepMounted={false}
    >
      <div className={styles.tabStrip}>
        <Tabs.List aria-label="Account views">
          <Tabs.Tab value="positions">Positions ({app.pos ? 1 : 0})</Tabs.Tab>
          <Tabs.Tab value="stop" rightSection={app.live && <span role="img" aria-label="Live" className={styles.liveDot} />}>
            Private stop
          </Tabs.Tab>
          <Tabs.Tab value="watch">What watchers see</Tabs.Tab>
          <Tabs.Tab value="activity">Activity</Tabs.Tab>
          {compact && <Tabs.Tab value="book">Stop book</Tabs.Tab>}
        </Tabs.List>
      </div>
      <Tabs.Panel value="positions"><ScrollArea className={styles.panelScroll} type="auto"><Positions app={app} /></ScrollArea></Tabs.Panel>
      <Tabs.Panel value="stop"><ScrollArea className={styles.panelScroll} type="auto"><PrivateStopDetails app={app} /></ScrollArea></Tabs.Panel>
      <Tabs.Panel value="watch"><ScrollArea className={styles.panelScroll} type="auto"><WatcherRecords app={app} /></ScrollArea></Tabs.Panel>
      <Tabs.Panel value="activity"><ScrollArea className={styles.panelScroll} type="auto"><Activity log={app.log} /></ScrollArea></Tabs.Panel>
      {compact && <Tabs.Panel value="book"><ScrollArea className={styles.panelScroll} type="auto"><StopBook app={app} embedded /></ScrollArea></Tabs.Panel>}
    </Tabs>
  )
}

function Activity({ log }: { log: Shroud['log'] }) {
  if (!log.length) {
    return (
      <Stack className={styles.empty} gap={4}>
        <Text fw={600}>No activity yet</Text>
        <Text className="muted">Orders, private checks and closes will appear here with Explorer links.</Text>
      </Stack>
    )
  }

  return (
    <List listStyleType="none" classNames={{ root: styles.activity, item: styles.activityItem }}>
      {log.map((item, index) => (
        <List.Item key={`${item.t}-${index}`}>
          <Group gap={12} align="baseline" wrap="wrap">
            <Text className={`${styles.activityLabel}${item.err ? ' short' : ''}`}>{item.text}</Text>
            {item.sig && (
              <Anchor className={styles.link} href={explorerTx(item.sig)} target="_blank" rel="noreferrer">
                Explorer
              </Anchor>
            )}
            <Text component="time" size="xs" className={`muted ${styles.time}`} dateTime={new Date(item.t).toISOString()}>
              {ago(item.t)}
            </Text>
          </Group>
        </List.Item>
      ))}
    </List>
  )
}
