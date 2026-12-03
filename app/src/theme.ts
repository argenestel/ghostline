import {
  ActionIcon, Badge, Button, createTheme, Divider, Menu, Notification, NumberInput,
  Paper, SegmentedControl, Select, Skeleton, Slider, Switch, Table, Tabs, Tooltip,
  type CSSVariablesResolver,
} from '@mantine/core'

export const palette = {
  ground: '#0b0d10',
  panel: '#111418',
  raised: '#181c22',
  rule: '#1f242b',
  text: '#e6e8eb',
  muted: '#8b939e',
  long: '#2ebd85',
  short: '#f6465d',
  liquidation: '#f0b90b',
  private: '#9db8ff',
}

const inputStyles = {
  wrapper: { '--input-height-xs': '32px', '--input-bd-focus': 'var(--muted)' },
  label: { color: 'var(--muted)', fontWeight: 500, fontSize: 'var(--mantine-font-size-xs)' },
}

export const theme = createTheme({
  black: palette.ground,
  white: palette.text,
  colors: {
    dark: [palette.text, '#c7cbd1', palette.muted, '#747e8b', palette.rule, '#2b323c', palette.raised, palette.panel, palette.ground, '#080a0c'],
    graphite: [palette.text, '#d6d9df', '#c7cbd1', '#b7bdc5', '#aab2bd', '#9ea7b1', palette.muted, '#737d89', '#4b535e', '#303741'],
    long: ['#e1f8ee', '#c6f0de', '#a3e5c9', '#7adbaf', '#5cd299', '#40c78d', palette.long, '#24a373', '#20845e', '#1b684c'],
    short: ['#ffe9ec', '#ffd0d6', '#ffabb6', '#fd8494', '#fb677b', '#f9556d', palette.short, '#dc3c51', '#b83245', '#8e2938'],
    liquidation: ['#fff7d6', '#ffedad', '#ffe281', '#ffda59', '#ffd034', '#f9c320', palette.liquidation, '#cb9b09', '#a17b08', '#7b6007'],
    private: ['#edf2ff', '#e1e9ff', '#d3dfff', '#c3d3ff', '#b6caff', '#a8c1ff', palette.private, '#849fdf', '#7086bf', '#586a98'],
  },
  primaryColor: 'graphite',
  primaryShade: 6,
  autoContrast: true,
  defaultRadius: 'sm',
  radius: { xs: '2px', sm: '4px', md: '8px' },
  fontFamily: '"IBM Plex Sans", sans-serif',
  headings: { fontFamily: '"IBM Plex Sans", sans-serif', fontWeight: '600' },
  fontSizes: { xs: '11.5px', sm: '12.5px', md: '12.5px', lg: '15px', xl: '20px' },
  spacing: { xs: '4px', sm: '8px', md: '12px', lg: '16px', xl: '24px' },
  lineHeights: { xs: '1.35', sm: '1.4', md: '1.45', lg: '1.5', xl: '1.4' },
  cursorType: 'pointer',
  components: {
    ActionIcon: ActionIcon.extend({ defaultProps: { size: 'sm', variant: 'subtle' } }),
    Badge: Badge.extend({
      defaultProps: { size: 'sm', radius: 'xl', variant: 'default' },
      styles: { root: { textTransform: 'none', fontWeight: 500, letterSpacing: 'normal' } },
    }),
    Button: Button.extend({
      defaultProps: { size: 'xs', variant: 'default' },
      styles: { root: { '--button-height-xs': '32px', '--button-height-sm': '36px', fontWeight: 600 } },
    }),
    Divider: Divider.extend({ defaultProps: { color: 'var(--rule)' } }),
    Menu: Menu.extend({
      defaultProps: { radius: 'md', offset: 4 },
      styles: { dropdown: { background: 'var(--panel)' }, item: { padding: '6px 8px' } },
    }),
    Notification: Notification.extend({
      defaultProps: { radius: 'md', withBorder: true, closeButtonProps: { 'aria-label': 'Dismiss notification' } },
      styles: { root: { background: 'var(--panel)', borderColor: 'var(--rule)', boxShadow: 'none' }, description: { color: 'var(--text)' } },
    }),
    NumberInput: NumberInput.extend({ defaultProps: { size: 'xs' }, styles: inputStyles }),
    Paper: Paper.extend({ defaultProps: { radius: 'md' } }),
    SegmentedControl: SegmentedControl.extend({
      defaultProps: { size: 'xs' },
      styles: {
        root: { background: 'var(--ground)', '--sc-padding-xs': '3px 9px', padding: '3px', minHeight: '28px' },
        indicator: { borderRadius: '3px' },
      },
    }),
    Select: Select.extend({
      defaultProps: { size: 'xs', comboboxProps: { radius: 'md', offset: 4 } },
      styles: inputStyles,
    }),
    Skeleton: Skeleton.extend({ defaultProps: { animate: false } }),
    Slider: Slider.extend({ defaultProps: { size: 'xs' } }),
    Switch: Switch.extend({ defaultProps: { size: 'xs' } }),
    Table: Table.extend({
      defaultProps: { fz: 'sm', horizontalSpacing: 'md', verticalSpacing: 0, borderColor: 'var(--rule)' },
      styles: { td: { height: '28px' }, th: { height: '28px', color: 'var(--muted)', fontSize: 'var(--mantine-font-size-xs)', fontWeight: 500 } },
    }),
    Tabs: Tabs.extend({ styles: { tab: { padding: '0 12px', height: '37px', fontSize: 'var(--mantine-font-size-sm)' } } }),
    Tooltip: Tooltip.extend({
      defaultProps: { openDelay: 150, events: { hover: true, focus: true, touch: false } },
      styles: { tooltip: { background: 'var(--raised)', color: 'var(--text)', border: '1px solid var(--rule)' } },
    }),
  },
})

export const cssVariablesResolver: CSSVariablesResolver = () => ({
  variables: {
    '--ground': palette.ground,
    '--panel': palette.panel,
    '--raised': palette.raised,
    '--rule': palette.rule,
    '--text': palette.text,
    '--muted': palette.muted,
    '--long': palette.long,
    '--short': palette.short,
    '--liquidation': palette.liquidation,
    '--private': palette.private,
  },
  light: {},
  dark: {
    '--mantine-color-body': 'var(--ground)',
    '--mantine-color-text': 'var(--text)',
    '--mantine-color-dimmed': 'var(--muted)',
    '--mantine-color-placeholder': 'var(--muted)',
    '--mantine-color-anchor': 'var(--text)',
    '--mantine-color-default': 'var(--raised)',
    '--mantine-color-default-hover': '#252b34',
    '--mantine-color-default-color': 'var(--text)',
    '--mantine-color-default-border': 'var(--rule)',
    '--mantine-color-disabled': 'var(--raised)',
    '--mantine-color-disabled-color': 'var(--muted)',
    '--mantine-color-disabled-border': 'var(--rule)',
    '--mantine-color-error': 'var(--short)',
    '--mantine-color-success': 'var(--long)',
  },
})
