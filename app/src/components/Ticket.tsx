import {
  Badge, Box, Button, Divider, Group, NumberInput, ScrollArea, SegmentedControl,
  Select, Slider, Stack, Switch, Text, Tooltip,
} from '@mantine/core'
import { usd } from '../config'
import { dollars, money } from '../format'
import { STATUS } from '../ghost'
import type { Shroud } from '../hooks/useShroud'
import styles from './Ticket.module.css'

const leverageMarks = [
  { value: 0.1, label: '0.1x' },
  { value: 5, label: '5x' },
  { value: 10, label: '10x' },
]

export function Ticket({ app }: { app: Shroud }) {
  const {
    side, setSide, size, setSize, attach, setAttach, kind, setKind, trigger, setTrigger, presetPct, applyPreset, slip, setSlip,
    fill, notional, equity, marginUsed, liqAfter, leverage, setLeverage, referencePrice, below, trig, trigOk,
    live, receipt, stop, stopImpact, pos, submitReason, protectReason, submitLabel, busy,
  } = app

  const orderValue = fill ? dollars(notional) : '—'
  const showStopImpact = !!fill && trigOk

  return (
    <Box className={styles.root} component="aside" aria-label="Order ticket" data-side={side === 0 ? 'long' : 'short'}>
      <ScrollArea className={styles.scroll} classNames={{ content: styles.scrollContent }} scrollbars="y" type="auto">
        <Stack
          className={styles.form}
          component="form"
          gap={10}
          onSubmit={(event) => {
            event.preventDefault()
            void app.submitOrder()
          }}
        >
          <Group component="header" justify="space-between" align="baseline" gap="xs">
            <Text component="h2" fw={600}>Market order</Text>
            <Text className={styles.label}>dUSDC collateral</Text>
          </Group>
          <SegmentedControl
            aria-label="Order side"
            className={styles.side}
            data={['Long', 'Short']}
            fullWidth
            onChange={(value) => setSide(value === 'Long' ? 0 : 1)}
            value={side === 0 ? 'Long' : 'Short'}
          />
          <Stack gap={3}>
            <NumberInput
              aria-describedby="size-usd"
              allowNegative={false}
              allowedDecimalSeparators={['.']}
              autoComplete="off"
              clampBehavior="none"
              classNames={{ input: styles.number, label: styles.label }}
              hideControls
              id="order-size"
              label="Size"
              onValueChange={({ value }, { source }) => { if (source === 'event') setSize(value) }}
              suffix=" SOL"
              thousandSeparator=","
              value={size}
              withKeyboardEvents={false}
            />
            <Text className={styles.label} id="size-usd" ta="right">{orderValue}</Text>
          </Stack>

          <Stack className={styles.leverage} gap={5}>
            <Group justify="space-between" align="baseline">
              <Text className={styles.label}>Leverage</Text>
              <Text component="output" fw={600}>
                {fill ? `${Number(leverage.toFixed(2))}x` : '—'}
              </Text>
            </Group>
            <Slider
              disabled={!app.market || equity <= 0}
              label={null}
              marks={leverageMarks}
              min={0.1}
              max={10}
              step={0.1}
              thumbLabel="Leverage"
              onChange={setLeverage}
              value={Math.min(10, Math.max(0.1, Math.round(leverage * 10) / 10))}
            />
          </Stack>

          <Divider />
          <Stack component="dl" className={styles.metrics} gap={3}>
            <Group justify="space-between">
              <Text className={styles.label} component="dt">Entry (est.)</Text>
              <Text component="dd">{fill ? usd(fill) : '—'}</Text>
            </Group>
            <Group justify="space-between">
              <Text className={styles.label} component="dt">Notional</Text>
              <Text component="dd">{orderValue}</Text>
            </Group>
            <Group justify="space-between">
              <Text className={styles.label} component="dt">Margin used</Text>
              <Text component="dd">{fill ? dollars(marginUsed) : '—'}</Text>
            </Group>
            <Group justify="space-between">
              <Text className={styles.label} component="dt">
                <Tooltip label="Estimated mark price where the position falls below maintenance margin." multiline w={230}>
                  <Text className={styles.help} component="span" tabIndex={0} inherit>Liquidation price</Text>
                </Tooltip>
              </Text>
              <Text className={liqAfter ? 'liquidation' : 'muted'} component="dd">
                {liqAfter ? usd(liqAfter) : app.market ? 'None at this size' : '—'}
              </Text>
            </Group>
            <Group justify="space-between">
              <Text className={styles.label} component="dt">Fees</Text>
              <Text component="dd">{app.market ? `${(app.market.halfSpreadBps / 100).toFixed(2)}% spread` : "—"}</Text>
            </Group>
          </Stack>

          <Stack
            component="section"
            aria-labelledby="ticket-stop-title"
            className={styles.privateStop}
            data-active={attach || live || undefined}
            gap={8}
          >
            {live && stop ? (
              <>
                <Group justify="space-between" gap="xs">
                  <Text className="private" component="h3" fw={600} id="ticket-stop-title">Private stop</Text>
                  <Badge color="private" variant="light">{STATUS[stop.status]}</Badge>
                </Group>
                {receipt && !app.watcher ? (
                  <Group justify="space-between" align="baseline" gap="xs">
                    <Text className={styles.label}>{receipt.isTp ? 'Take-profit' : 'Stop-loss'}</Text>
                    <Text className="private" fw={600}>{usd(receipt.price)}</Text>
                  </Group>
                ) : <Text className={styles.label}>Your trigger price is encrypted.</Text>}
                <Button
                  className={styles.viewStop}
                  onClick={() => app.setTab('stop')}
                  type="button"
                  variant="subtle"
                >
                  View private stop
                </Button>
              </>
            ) : (
              <>
                <Group justify="space-between" align="center" gap="xs">
                  <Text className={attach ? 'private' : undefined} component="h3" fw={600} id="ticket-stop-title">
                    <label htmlFor="private-stop-toggle">Private stop</label>
                  </Text>
                  <Switch
                    checked={attach}
                    classNames={{ track: styles.stopSwitch }}
                    id="private-stop-toggle"
                    onChange={(event) => setAttach(event.currentTarget.checked)}
                  />
                </Group>
                {attach && (
                  <>
                    <SegmentedControl
                      aria-label="Private stop type"
                      data={[{ value: 'sl', label: 'Stop-loss' }, { value: 'tp', label: 'Take-profit' }]}
                      fullWidth
                      onChange={(value) => { if (value === 'sl' || value === 'tp') setKind(value) }}
                      value={kind}
                    />
                    <NumberInput
                      aria-describedby="private-stop-explanation"
                      aria-invalid={trig > 0 && !trigOk}
                      allowNegative={false}
                      allowedDecimalSeparators={['.']}
                      autoComplete="off"
                      clampBehavior="none"
                      classNames={{ input: styles.number, label: styles.label }}
                      hideControls
                      id="private-stop-trigger"
                      label="Trigger price"
                      onValueChange={({ value }, { source }) => { if (source === 'event') setTrigger(value) }}
                      suffix=" USD"
                      thousandSeparator=","
                      value={trigger}
                      withKeyboardEvents={false}
                    />
                    <Group gap={5} grow wrap="nowrap" role="group" aria-label="Trigger distance from estimated entry">
                      {[1, 2, 3, 5].map((percent) => {
                        return (
                          <Button
                            aria-pressed={presetPct === percent}
                            className={styles.preset}
                            disabled={!referencePrice}
                            key={percent}
                            onClick={() => applyPreset(percent)}
                            type="button"
                            variant="default"
                          >
                            {below ? '−' : '+'}{percent}%
                          </Button>
                        )
                      })}
                    </Group>
                    <Group justify="space-between" align="baseline" gap="xs">
                      <Text className={styles.label}>{kind === 'sl' ? 'Loss if hit' : 'Profit if hit'}</Text>
                      <Text className={showStopImpact ? (stopImpact >= 0 ? 'long' : 'short') : 'muted'} fw={600}>
                        {showStopImpact ? money(stopImpact) : '—'}
                      </Text>
                    </Group>
                    <Group justify="space-between" gap="xs">
                      <Text className={styles.label} component="label" htmlFor="stop-slippage">Max slippage</Text>
                      <Select
                        className={styles.slippage}
                        allowDeselect={false}
                        data={[{ value: '50', label: '0.5%' }, { value: '100', label: '1%' }, { value: '200', label: '2%' }]}
                        id="stop-slippage"
                        onChange={(value) => { if (value !== null) setSlip(Number(value)) }}
                        value={String(slip)}
                      />
                    </Group>
                    <Text className={styles.label} id="private-stop-explanation">
                      Encrypted in your browser. Arcium nodes check it without seeing it.
                    </Text>
                  </>
                )}
              </>
            )}
          </Stack>

          {pos !== 0 && !live && attach && (
            <Stack gap={4}>
              <Button
                aria-describedby={protectReason ? 'protect-reason' : undefined}
                className={styles.protect}
                disabled={!!protectReason}
                onClick={() => void app.protectOnly()}
                type="button"
                variant="default"
              >
                Add private {kind === 'sl' ? 'SL' : 'TP'} to open position
              </Button>
              {protectReason && <Text className={styles.label} id="protect-reason">{protectReason}</Text>}
            </Stack>
          )}

          <Stack className={styles.submitWrap} gap={4}>
            <Button
              aria-describedby={submitReason ? 'order-reason' : undefined}
              autoContrast
              className={styles.submit}
              color={side === 0 ? 'long' : 'short'}
              disabled={!!submitReason}
              fullWidth
              type="submit"
              variant="filled"
            >
              {busy ? 'Transaction pending…' : submitLabel}
            </Button>
            <Text className={styles.reason} id="order-reason" aria-live="polite">{submitReason}</Text>
          </Stack>

          <Stack className={styles.equity} gap={5}>
            <Divider />
            <Group justify="space-between" align="baseline" gap="xs">
              <Text className={styles.label}>Account equity</Text>
              <Text fw={600}>{dollars(equity)}</Text>
            </Group>
            <Button variant="default" fullWidth disabled={!!busy || (app.balance ?? 0) < 0.003} onClick={() => void app.getFunds()}>
              Get 10,000 dUSDC
            </Button>
            <Text className={styles.label}>Devnet test dollars. Once every 12 hours.</Text>
          </Stack>
        </Stack>
      </ScrollArea>
    </Box>
  )
}
