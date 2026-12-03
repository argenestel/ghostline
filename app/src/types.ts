export type Point = { t: number; price: number }
export type Level = { price: number; label: string; kind: 'entry' | 'liq' | 'private' | 'exposed' | 'preview' }
export type Band = { top: number | null; bottom: number | null; label: string } | null
export type Tab = 'positions' | 'stop' | 'watch' | 'activity' | 'book'
export type LogItem = { t: number; text: string; sig?: string; err?: boolean }
