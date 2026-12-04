import type { PublicKey } from '@solana/web3.js'
import { isDevnet } from './config'
import type { GhostStopState } from './ghost'
import { fmtPrice } from './markets'

export const short = (key: PublicKey | string) => {
  const value = typeof key === 'string' ? key : key.toBase58()
  return `${value.slice(0, 4)}…${value.slice(-4)}`
}
export const dollars = (value: number) => '$' + value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
export const money = (value: number) => (value < 0 ? '−' : '+') + dollars(Math.abs(value))
export const ago = (time: number) => {
  const seconds = Math.max(0, Math.round((Date.now() - time) / 1000))
  return seconds < 60 ? `${seconds}s ago` : `${Math.round(seconds / 60)}m ago`
}

export function errText(error: unknown): string {
  const detail = error as { error?: { errorMessage?: string }; message?: string; logs?: string[]; transactionLogs?: string[] }
  if (detail?.error?.errorMessage) return detail.error.errorMessage
  const anchorMessage = (detail?.logs ?? detail?.transactionLogs)?.map((line) => /Error Message: (.*)/.exec(line)?.[1]).find(Boolean)
  if (anchorMessage) return anchorMessage
  const message = detail?.message ?? String(error)
  if (/User rejected|rejected the request|declined|denied|cancel(l)?ed/i.test(message)) return 'You declined the request in your wallet.'
  if (/429/.test(message)) return `${isDevnet ? 'The devnet' : 'The'} RPC is rate limiting requests. Retry in a few seconds.`
  return message.length > 200 ? message.slice(0, 200) + '…' : message
}
export const compactUsd = (value: number) => '$' + new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value)

export function publicStopInference(stop: GhostStopState) {
  const bound = stop.armedIsLong ? stop.lowChecked : stop.highChecked
  return stop.checks && bound > 0 ? `If it is a stop-loss, the trigger is ${stop.armedIsLong ? 'below' : 'above'} ${fmtPrice(bound)}.` : 'No checked bound.'
}
