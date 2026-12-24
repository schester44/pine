# Pine · Design system

Pine should feel like a financial workspace without looking like a trading terminal. Keep the
soft gray canvas, white surfaces, Pine green, and rounded corners. Make the data easy to compare
with compact rows, aligned figures, subtle borders, and color that means something. Leave room
between sections; don't spend that space between values people need to scan together.

[`styles.css`](../../apps/web/src/styles.css) defines the tokens and panel utilities. **Plan,
Overview, and Reports** are the references for the current direction. The register and other
screens still use some of the original card styles. Use the new patterns for data-heavy
work, but don't change unrelated screens just to swap card styles.

## Surfaces and controls

| Element | Pattern |
| --- | --- |
| App canvas | `bg-page` with `bg-rail` alongside it. Page titles sit on the canvas. Separate panels with about 16 px of space. |
| Shared radius | Change `--radius-panel` in `styles.css` to adjust both shadowed cards and bordered panels. The default is 12 px. Panel radius is independent of pill controls and overlays. |
| Data panel | Use `DataPanel` from [`components/ui/card.tsx`](../../apps/web/src/components/ui/card.tsx) for ledgers, lists, summaries, and charts. It uses the `data-panel` utility: a surface with a 1 px border and no shadow. |
| Shadowed card | `Card` and `card` use the same panel radius but keep `shadow-card`. Don't nest a shadowed card inside a data panel; use dividers or tinted bands. |
| Panel header and body | Use `DataPanelHeader` for the title, decorative icon, and optional actions. It owns the divider and spacing so pages don't copy them. Use `DataPanelBody` for padded content; render edge-to-edge tables directly inside the panel. |
| Buttons and filters | Keep primary actions, filter triggers, and segmented controls pill-shaped (`rounded-full`). White pills on the gray canvas can use `shadow-card`; inside data panels prefer a subtle border or muted track. Use a solid brand fill for the primary action and quiet text or borders for secondary actions. In-cell editors can keep smaller corners. |
| Pills and overlays | Pills also work for short status badges. Sidebar navigation and account links use `rounded-panel` in every state so the highlight doesn't change shape. Buttons stay pill-shaped. Use `shadow-pop` for floating menus, dialogs, and popovers, not ordinary panels. The inverted floating bar for bulk actions and category search remains an exception. |

## Color and type

Use semantic Tailwind tokens, not raw light-mode colors. Dark mode keeps the same hierarchy and
spacing; use `bg-surface` for a white panel or plot in light mode and its dark equivalent at night.

| Tokens | Use |
| --- | --- |
| `bg-page`, `bg-rail`, `bg-surface` | Canvas, sidebar, and content surfaces |
| `bg-surface-2`, `bg-surface-3`, `border-line` | Header and group bands, hover and progress tracks, panel and row dividers |
| `text-ink`, `text-ink-2`, `text-ink-3` | Primary, secondary, and muted text |
| `bg-brand`, `text-brand-strong`, `bg-brand-soft` | Primary actions and funded bars, funded amounts, selected rows |
| `bg-pos` / `text-pos-ink` | Positive Available chip on Plan; not the default for every positive figure elsewhere |
| `bg-neg`, `text-neg-soft-ink`, `bg-warn` | Cash overspending and overassignment; amber for credit overspending or an unmet target |

Keep Figtree Variable. Use `page-title` for page headings and semibold for most labels. In dense
views, use about 14 px for rows and 11 px for muted uppercase column headers. Right-align money
columns, use tabular figures and two decimals, and align the digits across headings, subtotals,
and editable cells. Keep the edit affordance in the same column so values don't jump when editing.
Use signs, icons, or labels alongside color for important states. Avoid coloring ordinary activity
just because it's money moving out.

## Plan

- **Ledger:** One panel with a compact toolbar and a sticky tinted column header. Use continuous
  group bands instead of separate rounded tiles. Use `border-separate border-spacing-0` with rules
  on cells. Tighten desktop read-only rows where it helps scanning; preserve workable hit areas
  for editing and touch. Keep filters and view settings in the toolbar, separate from the columns.
- **Available:** Use a green chip for positive amounts, red for cash overspending, amber for
  credit overspending, and muted text for zero in the ledger. Overspending takes precedence over
  target state. Keep the sign and warning icon visible.
- **Progress:** Keep the 5 px category bars visible by default. Place them under the category name
  and status. With a target, the bar shows funding progress: green when funded and amber when
  underfunded. Without a target, a normal category's bar shows the share of its spending money
  still available (`available ÷ (available + net spending)`). Empty categories without targets
  have no bar. A full red or amber bar marks overspending. While bars are shown, keep category
  rows the same height and vertically center the name in rows without a bar. **View → Show progress
  bars** switches to shorter rows; status text and amounts stay visible. The preference is
  remembered per budget in the current browser.
- **Ready to Assign:** Place it in the ledger column, right-aligned above the ledger and the
  Available column it feeds, not over the inspector. Tint the panel by state: soft green with money
  to assign, soft red when overassigned, plain surface when everything is assigned. Show the status
  label and a `figure-xl` amount on the left and the green **Assign** button on the right. A short note can explain
  prior overspending or uncategorized money. Don't add an assigned-versus-total bar without a
  meaningful denominator; the month's breakdown lives in the inspector.

**Assign** opens on **Manually**, with a prefilled amount when money is available and a category
picker. **Auto → Underfunded** previews which targets can be funded before saving. Group partial
and fully funded entries, name the amount on the confirm button, and keep the batch one undo step.

## Overview and charts

- Group comparable figures into one surface. The balance summary is a responsive strip with thin
  dividers, not five floating tiles. Account lists use compact rows, muted group headers, and
  right-aligned balances.
- Keep a chart on the panel's own surface. The **Spending** plot is white in light mode without a
  second gray box around it. Use fine gridlines and legible axis labels that sit back from the data.
- Use a brighter Pine-green stroke for the current series and a softer slate stroke for the
  comparison. Subtle gradients on the strokes and a light fill that fades quickly under the
  primary series add separation without muddying the white space. Don't flood the whole plot or
  fill both series. Keep the latest-value label darker than the line and preserve the tooltip for
  exact values.
- **Net worth** follows the same header pattern as Spending, Investments, Mortgage & loans, and
  Accounts: icon and title above a divider, report link on the right when applicable. The numbers,
  bars, and legend belong below the divider. Use a common scale when comparing assets and debts.

## Spending Breakdown

Report navigation uses compact pills that wrap instead of scrolling horizontally. Align it with
report content. Keep the date, category, and account filters as white pills on the canvas, with
neutral text. Use bordered panels for the donut, summary figures, and ranked spending list. Put
the total in the center of the donut rather than repeating it above the chart. Keep category
slices distinguishable and give Everything Else a lighter color. Give share and spend separate
right-aligned columns, and match the color of each row's bar to the donut. Preserve both drill-down paths: select a slice or open a row.

## Copy

Be factual and short: “Overassigned,” “All money assigned,” “Ready to Assign,” “Targets need $40
more.” Use verbs on buttons and sentence case for controls. Don't praise or scold people about
spending.
