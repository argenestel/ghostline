import { useEffect, useState } from 'react'

export type Route = { page: 'trade' } | { page: 'leaderboard' } | { page: 'proofs'; trader?: string } | { page: 'proof'; index: number }

export function parseRoute(hash = location.hash): Route {
  const [, page, arg] = hash.replace(/^#\/?/, '/').split('/')
  if (page === 'leaderboard') return { page: 'leaderboard' }
  if (page === 'proofs') return { page: 'proofs', trader: arg || undefined }
  if (page === 'proof' && /^\d+$/.test(arg ?? '')) return { page: 'proof', index: Number(arg) }
  return { page: 'trade' }
}

export const href = (route: Route) =>
  route.page === 'trade' ? '#/' : route.page === 'proof' ? `#/proof/${route.index}` : route.page === 'proofs' && route.trader ? `#/proofs/${route.trader}` : `#/${route.page}`

export function useRoute(): Route {
  const [route, setRoute] = useState(parseRoute)
  useEffect(() => {
    const update = () => { setRoute(parseRoute()); window.scrollTo(0, 0) }
    window.addEventListener('hashchange', update)
    return () => window.removeEventListener('hashchange', update)
  }, [])
  return route
}
