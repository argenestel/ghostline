import type { ReactNode } from 'react'
import { Button, Flex, Text } from '@radix-ui/themes'
import { X } from 'lucide-react'
import { toast } from 'sonner'

type Notice = { id?: string | number; title?: string; message: ReactNode; autoClose?: number | false; allowClose?: boolean; color?: 'long' | 'short' }

function show({ id, title, message, autoClose, allowClose, color }: Notice) {
  return toast.custom((key) => (
    <Flex className="transaction-toast" align="start" justify="between" gap="3">
      <Flex minWidth="0" direction="column" gap="1">
        {title && <Text weight="bold">{title}</Text>}
        <Text className={color === 'short' ? 'short' : undefined}>{message}</Text>
      </Flex>
      {allowClose !== false && <Button size="1" variant="ghost" color="gray" aria-label="Dismiss notification" onClick={() => toast.dismiss(key)}><X size={16} /></Button>}
    </Flex>
  ), { id, duration: autoClose === false ? Infinity : autoClose, dismissible: allowClose !== false })
}

export const notifications = { show, update: show }
