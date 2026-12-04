export type Point = { t: number; price: number; ref?: true }
export type Level = { price: number; label: string; kind: 'entry' | 'liq' | 'private' | 'exposed' | 'preview'; axisLabelVisible?: boolean }
export type Tab = 'positions' | 'stop' | 'public' | 'activity' | 'book' | 'trades'
export type LogItem = { t: number; text: string; sig?: string; err?: boolean }
