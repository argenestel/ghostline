import type { KeyboardEventHandler, ReactNode } from 'react'
import { IconButton, Select, TextField, Tooltip } from '@radix-ui/themes'
import { Info } from 'lucide-react'

export function Help({ text, label }: { text: string; label: string }) {
  return <Tooltip content={text}><IconButton type="button" size="1" variant="ghost" color="gray" aria-label={label}><Info size={13} aria-hidden="true" /></IconButton></Tooltip>
}

export function DecimalField({ id, value, unit, onChange, invalid, describedBy, label, unitControl, onFocus, onBlur, onKeyDown }: {
  id: string; value: string; unit: string; onChange: (value: string) => void; invalid?: boolean; describedBy?: string; label?: string; unitControl?: ReactNode
  onFocus?: () => void; onBlur?: () => void; onKeyDown?: KeyboardEventHandler<HTMLInputElement>
}) {
  return (
    <TextField.Root id={id} size="3" color="gray" variant="surface" className="decimal-field" type="text" inputMode="decimal"
      autoComplete="off" spellCheck={false} value={value} aria-invalid={invalid} aria-describedby={describedBy}
      onFocus={onFocus} onBlur={onBlur} onKeyDown={onKeyDown}
      onChange={(event) => { const next = event.currentTarget.value; if (/^\d*\.?\d*$/.test(next)) onChange(next) }}>
      {label && <TextField.Slot side="left" className="label"><label htmlFor={id}>{label}</label></TextField.Slot>}
      <TextField.Slot side="right" className="field-unit" aria-hidden={unitControl ? undefined : true}>{unitControl ?? unit}</TextField.Slot>
    </TextField.Root>
  )
}

export function Choice({ id, value, onChange, options }: { id: string; value: string; onChange: (value: string) => void; options: [string, string][] }) {
  return (
    <Select.Root value={value} onValueChange={onChange} size="2">
      <Select.Trigger id={id} color="gray" variant="surface" />
      <Select.Content color="gray" variant="soft" position="popper">
        {options.map(([key, name]) => <Select.Item key={key} value={key}>{name}</Select.Item>)}
      </Select.Content>
    </Select.Root>
  )
}
