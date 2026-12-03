import { useEffect, useState } from 'react'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { explorerTx } from '../config'
import { ago } from '../format'
import type { Ghostline } from '../hooks/useGhostline'
import type { Tab } from '../types'
import { GhostStopDetails } from './GhostStopDetails'
import { Positions } from './Positions'
import { StopBook } from './StopBook'
import { WatcherRecords } from './WatcherRecords'

const compactPanelQuery = '(width < 1200px)'

export function BottomTabs({ app }: { app: Ghostline }) {
  const [compact, setCompact] = useState(() => window.matchMedia(compactPanelQuery).matches)
  useEffect(() => {
    const media = window.matchMedia(compactPanelQuery)
    const onChange = (event: MediaQueryListEvent) => setCompact(event.matches)
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [])

  const selected = app.tab === 'book' && !compact ? 'positions' : app.tab
  const tabStyle = 'h-11 flex-none border-0 px-2.5 text-[12.5px] transition-opacity active:opacity-75 focus-visible:ring-inset group-data-horizontal/tabs:after:bottom-0 group-data-[variant=line]/tabs-list:data-active:bg-accent dark:group-data-[variant=line]/tabs-list:data-active:bg-accent'

  return (
    <section className="account-panel" aria-label="Positions and stops">
      <Tabs value={selected} onValueChange={(value) => app.setTab(value as Tab)} className="gap-0">
        <div className="overflow-x-auto border-b border-border [scrollbar-width:thin]">
          <TabsList variant="line" aria-label="Account views" className="min-w-max justify-start rounded-none px-2 py-0 group-data-horizontal/tabs:h-11 min-[820px]:px-3">
            <TabsTrigger className={tabStyle} value="positions">Positions ({app.pos ? 1 : 0})</TabsTrigger>
            {compact && <TabsTrigger className={tabStyle} value="book">Stop book</TabsTrigger>}
            <TabsTrigger className={tabStyle} value="stop">
              Ghost Stop
              {app.live && (
                <>
                  <span className="size-1.5 rounded-full bg-ghost" aria-hidden="true" />
                  <span className="sr-only">Live</span>
                </>
              )}
            </TabsTrigger>
            <TabsTrigger className={tabStyle} value="watch">What watchers see</TabsTrigger>
            <TabsTrigger className={tabStyle} value="activity">Activity</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent className="min-h-46" value="positions"><Positions app={app} /></TabsContent>
        {compact && <TabsContent className="min-h-46" value="book"><StopBook app={app} embedded /></TabsContent>}
        <TabsContent className="min-h-46" value="stop"><GhostStopDetails app={app} /></TabsContent>
        <TabsContent className="min-h-46" value="watch"><WatcherRecords app={app} /></TabsContent>
        <TabsContent className="min-h-46" value="activity"><Activity log={app.log} /></TabsContent>
      </Tabs>
    </section>
  )
}

function Activity({ log }: { log: Ghostline['log'] }) {
  if (!log.length) {
    return (
      <div className="grid min-h-40 content-center justify-items-center gap-2 px-5 py-7 text-center">
        <h2 className="text-[15px] font-medium">Follow every transaction</h2>
        <p className="text-[12.5px] text-muted-foreground">Your orders, private checks and closes will appear here with Explorer links.</p>
      </div>
    )
  }

  return (
    <ScrollArea className="max-h-80 [&_[data-slot=scroll-area-viewport]]:max-h-80" tabIndex={0}>
      <ul className="px-4 pt-1 pb-4 min-[820px]:px-5">
        {log.map((item, index) => (
          <li key={`${item.t}-${index}`} className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5 border-b border-border py-2.5 text-[12.5px] min-[820px]:flex-nowrap">
            <span className={`basis-full min-[820px]:flex-1 ${item.err ? 'text-short' : ''}`}>{item.text}</span>
            {item.sig && (
              <a className="text-[11.5px] underline underline-offset-4 active:opacity-75" href={explorerTx(item.sig)} target="_blank" rel="noreferrer">
                Explorer
              </a>
            )}
            <time className="ml-auto shrink-0 text-[11.5px] text-muted-foreground" dateTime={new Date(item.t).toISOString()}>
              {ago(item.t)}
            </time>
          </li>
        ))}
      </ul>
    </ScrollArea>
  )
}
