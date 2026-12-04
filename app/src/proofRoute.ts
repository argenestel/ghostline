import type { ProofState } from './ghost'

export const stopProofHref = (stop: string, armedSlot: number) => `#proofs?stop=${stop}&armed=${armedSlot}`

// Stop addresses can be reused. The armed slot identifies the specific stop that closed.
export const findStopProof = (proofs: ProofState[], stop: string, armedSlot: number) =>
  proofs.find((proof) => proof.stop.toBase58() === stop && proof.armedSlot === armedSlot)
