# Ghostline app: design plan (v2)

## Brief

A perps trading screen for Solana devnet. It should read instantly as a perps terminal, as simple as
Jupiter Perps and as dense as Hyperliquid, with one thing that makes Ghostline unmistakable: **your
stop is invisible to everyone but you**. Audience: hackathon judges (World, Phoenix, Solflare) and
perps traders. They give it about 60 seconds, so the screen's primary job is:

1. Open a leveraged SOL position with an encrypted stop in one click.
2. See your stop on the chart while the rest of the market can't.
3. Watch it fire privately and close the position.

## Why v1 failed

- The chart was the biggest element and showed one point on an empty plane, so the page looked dead.
- One flat mid-blue everywhere. No surface hierarchy, nothing leads the eye.
- Everything was 13–14 px. The price didn't command.
- The ticket lacked the perps vocabulary: no leverage, no margin, no "loss if hit". It read as a form.
- Nothing in the layout showed Ghostline's point. Every perps app has an order book; we had empty space.

## Tokens

Colour. A deep cyanotype navy, darker and more neutral than v1. Surfaces step in visible increments.
Hue carries meaning only.

| Token | Hex | Use |
|---|---|---|
| `--ground` | `#060c15` | app background, chart canvas |
| `--surface` | `#0b1420` | panels (ticket, stop book, bottom tabs) |
| `--raise` | `#111d2e` | inputs, hovered rows, selected tab, menus |
| `--rule` | `#1a283a` | 1px panel separators, grid lines |
| `--text` | `#e4ecf5` | primary text, price |
| `--sub` | `#7d90a6` | labels, secondary numbers |
| `--long` | `#3ccf9b` | long, gains, buy |
| `--short` | `#f2665e` | short, losses, sell, **publicly exposed stops** |
| `--ghost` | `#a9d4ff` | anything private: your Ghost Stop line, encrypted rows. Rendered as a dashed line, no glow |
| `--liq` | `#f0b85a` | liquidation only |

There is no decorative gradient or second accent. The pale cyanotype `--ghost` is the brand colour.

Type.
- **IBM Plex Sans** (400/500/600) for all UI, with tabular figures on every number. It comes from the vernacular of finance terminals, not the default Inter.
- **Gloock** for the "Ghostline" wordmark only, which keeps continuity with the explainer site.
- No monospace except the ciphertext hex. No all-caps labels.
- Scale: 11.5 (axis), 12.5 (labels), 13.5 (body/table), 15 (ticket values), 22 (market price).

Radius and shape: panels are flush and separated by 1px `--rule` lines, with no cards. Controls are 6px.
Status pills are fully round. Shadows only on floating menus and toasts.

## Layout

Desktop (≥ 1200 px), a four-zone terminal:

```
┌ Ghostline │ ◎ SOL-PERP  $146.56   Mark  Spread 0.5%  OI 10 SOL  Max 10x ……… [Devnet] [Connect wallet] ┐
├──────────────────────────────────────────────┬───────────────┬──────────────────────┤
│ [Your view | Watcher's view]   Price sim ▾    │  STOP BOOK    │  Long | Short         │
│                                              │  ask  146.93  │  Size [ 10 ] SOL      │
│  CHART (lightweight-charts area series)      │  mark 146.56  │  Leverage ──●── 1.5x  │
│  price lines: entry, liq, ghost (dashed glow)│  bid  146.19  │  Margin / fill / liq  │
│  public stops (coral)                        │  ─────────────│  ┌ Ghost Stop ──────┐ │
│                                              │  public stops │  │ SL | TP  $142.52 │ │
│                                              │  $145.00 ███  │  │ −1 −2 −3 −5%     │ │
│                                              │  encrypted    │  │ Loss if hit −$44 │ │
│                                              │  ▒▒▒▒▒ x2     │  └──────────────────┘ │
├──────────────────────────────────────────────┴───────────────┤  [ Long 10 SOL + SL ] │
│ Positions (1) │ Orders & stops │ What watchers see │ Activity │                       │
│ table…                                                       │                       │
└──────────────────────────────────────────────────────────────┴───────────────────────┘
```

- Tablet (820–1199): the stop book folds into a tab next to Positions; chart plus ticket stay side by side.
- Mobile (< 820): market bar, chart (300 px), ticket, tabs. Sticky Long/Short submit at the bottom.
- Alignment: numbers right-aligned in tables and the ticket; labels left-aligned. Nothing is centred
  except empty states.

## The one bold thing: the stop book

The column where every perps app puts its order book becomes a **stop book**: the stops resting on
this venue, as a hunter sees them.
- **Bid / mark / ask** at the top. These are real numbers: mark ± half-spread.
- **Public stops** (`--short`): each row shows its exact trigger price and size. Readable by anyone, this is
  what gets hunted.
- **Encrypted stops** (`--ghost`): one row per Ghost Stop. The price column shows a blurred bar or ciphertext,
  never a number. Your own row reads "yours" and reveals its price only in *Your view*.
- **Watcher's view** on the chart swaps your dashed ghost line for the fog band of what checks reveal,
  so the contrast is visual and immediate.

Everything else stays quiet and disciplined.

## Ticket (Jupiter-simple, Hyperliquid-precise)

- Long / Short as two large toggles; the active one takes its colour.
- Size in SOL, with a USD conversion beneath it. A **leverage slider** 1x–10x sets size from equity:
  size = equity × leverage / price. Max 10x comes from the venue's 10% initial margin.
- Rows: Entry (est.), Notional, Margin used, Liquidation price, Fees "none (mock venue)".
- Ghost Stop block, on by default: SL/TP toggle, trigger with −1/−2/−3/−5% presets, and **"Loss if hit"**
  or **"Profit if hit"** in dollars. One line of explanation: "Encrypted in your browser. Arcium nodes
  check it without seeing it."
- Submit: "Long 10 SOL with Ghost SL" in the side's colour. Disabled states say why
  ("Trigger must be below $146.93").

## Principles

1. Numbers are the interface: tabular, right-aligned, and coloured only when sign or meaning demands it.
2. Private is always pale-blue dashed; public exposure is always coral. Never mix the two.
3. No empty planes. An empty state is an instruction, and the chart always has history (persisted,
   seeded from chain where possible).
4. Motion only answers an action: toasts rise, a fired stop flashes once, the line snaps on arm. Nothing animates continuously.

## Review against the brief

- *Generic risk:* the four-zone terminal is genre convention. It is kept on purpose because the client
  asked for it, but the order book is replaced by the stop book, which no other perps app has.
- *Palette check:* not near-black plus acid green (Hyperliquid's teal / generic), and not cream plus terracotta.
  The cyanotype navy plus pale-blue ghost comes from the brand's explainer site.
- *Type check:* Plex instead of Inter or Geist. One display face, used once.
- *Removed:* the decorative coin glyph in the header, the "demo wallet" chip text inflation, and v1's
  step-number circles, which were not a real sequence once the order is one transaction.

## Component stack (use frameworks, don't hand-roll)

Use established, accessible components and theme them at the token level. Do not restyle per component.

| Need | Use |
|---|---|
| Styling | Tailwind CSS v4 (`@tailwindcss/vite`). Tokens above become CSS variables in `@theme`. |
| Components | **shadcn/ui** (Radix primitives), added with the CLI: button, input, label, tabs, toggle-group, slider, switch, select, dropdown-menu, dialog, table, tooltip, badge, separator, scroll-area, sonner. Keep the generated files in `src/components/ui/`. Edit only the theme variables plus radius and density, not the component internals. |
| Toasts | `sonner` through the shadcn wrapper, positioned bottom-right, with semantic colours. |
| Icons | `lucide-react`, one stroke weight (1.5). No emoji as icons. |
| Wallet connect | `@solana/wallet-adapter-react-ui` (`WalletModalProvider` + `useWalletModal`) for the wallet list, restyled through its CSS variables and classes. No custom picker. |
| Chart | `lightweight-charts` v5, styled to the tokens (background, grid, fonts, price-line colours). Never default chart styling. |

## Anti-slop checklist (from research; check before shipping)

Sources: the pixelslop pattern catalog and the Anti-AI-slop ban list (ux-skill wiki).

- No Inter or Roboto, no indigo or violet, no purple-blue gradients, no gradient text, no glassmorphism.
- No neon or cyan glow on a near-black ground. Dark is fine, but the palette is deliberate (cyanotype navy).
- Monospace only for real code: the ciphertext hex.
- Sentence case everywhere: "Connect wallet", not "Connect Wallet". No all-caps labels.
- One primary button per view (the submit). Everything else secondary or ghost.
- No identical card grids. No cards around single values. Panels are flush with rules.
- Radius by role: inputs and buttons 6px, menus and dialogs 10px, status pills full.
- Spacing varies with weight: dense tables (8px rows), roomier ticket (14px), header (10px).
- Secondary text must pass WCAG AA (4.5:1) on its surface. Check `--sub` on `--surface`.
- No decorative sparklines or charts without data. No fake numbers: every stat is real or absent.
- No continuously animating elements (pulsing dots, spinners) unless state is changing. Use skeletons shaped like the content while loading.
- Every interactive element has rest, hover, focus-visible, active and disabled states. Tooltips also work on focus.
- Motion: transform and opacity only, 120–200ms, cubic-bezier easing. No bounce, no transition-all.
- Modals only for wallet connect. Everything else stays inline.
