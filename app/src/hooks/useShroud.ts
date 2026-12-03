import { useShroudEngine } from './useShroudEngine'
import { useOrderTicket } from './useOrderTicket'

export function useShroud() {
  const engine = useShroudEngine()
  const ticket = useOrderTicket(engine)
  return { ...engine, ...ticket }
}

export type Shroud = ReturnType<typeof useShroud>
