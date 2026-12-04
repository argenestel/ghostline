import { useEffect, useState, type ReactNode } from 'react'
import { Button, Flex, Text } from '@radix-ui/themes'
import { loadMarkets } from '../markets'
import { Header } from './Header'

export function CatalogGate({ children }: { children: ReactNode }) {
  const [catalog, setCatalog] = useState<'loading' | 'ready' | 'failed'>('loading')
  useEffect(() => {
    if (catalog !== 'loading') return
    let active = true
    void loadMarkets().then(
      () => { if (active) setCatalog('ready') },
      () => { if (active) setCatalog('failed') },
    )
    return () => { active = false }
  }, [catalog])

  if (catalog === 'ready') return children
  return (
    <div className="app">
      <Header view="Trade" views={['Trade']} />
      <main className="secondary-view">
        {catalog === 'failed' ? (
          <Flex direction="column" align="start" gap="3">
            <Text role="alert">Could not load Phoenix markets.</Text>
            <Button type="button" variant="surface" onClick={() => setCatalog('loading')}>Retry</Button>
          </Flex>
        ) : <Text role="status">Loading Phoenix markets…</Text>}
      </main>
    </div>
  )
}
