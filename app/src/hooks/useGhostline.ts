import { useGhostlineEngine } from './useGhostlineEngine'
import { useOrderTicket } from './useOrderTicket'

export function useGhostline() {
  const engine = useGhostlineEngine()
  const ticket = useOrderTicket(engine)
  return { ...engine, ...ticket }
}

export type Ghostline = ReturnType<typeof useGhostline>
