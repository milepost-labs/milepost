import type { ReactNode } from 'react';
import { describeAmount } from '../../lib/amount';
import './ui.css';

export interface CardProps {
  title?: ReactNode;
  /** Sits opposite the title — an action, a status, a timestamp. */
  aside?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function Card({ title, aside, footer, children, className = '' }: CardProps) {
  return (
    <section className={`ui-card ${className}`.trim()}>
      {(title || aside) && (
        <header className="ui-card__header">
          {title && <h2 className="ui-card__title">{title}</h2>}
          {aside && <div className="ui-card__aside">{aside}</div>}
        </header>
      )}
      <div className="ui-card__body">{children}</div>
      {footer && <footer className="ui-card__footer">{footer}</footer>}
    </section>
  );
}

/**
 * A single figure. `numeric` renders amounts in tabular figures so columns of
 * money line up — they are always read by comparison, never in isolation.
 */
export function Stat({
  label,
  value,
  hint,
  numeric = false,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  numeric?: boolean;
}) {
  return (
    <div className="ui-stat">
      <span className="ui-stat__label">{label}</span>
      <span className={`ui-stat__value${numeric ? ' numeric' : ''}`}>{value}</span>
      {hint && <span className="ui-stat__hint">{hint}</span>}
    </div>
  );
}

export interface StatTileAmount {
  amount: bigint | string | number;
  asset: string | null;
}

export interface StatTileProps {
  label: string;
  value: ReactNode;
  /** The asset or unit, set smaller beside the figure. */
  unit?: ReactNode;
  hint?: ReactNode;
  /** One tile per row of stats may carry the accent: the figure that matters most. */
  highlight?: boolean;
  /**
   * The raw amount in stroops for a money tile. When supplied, the tile
   * derives its spoken form with `describeAmount`, so screen readers read the
   * figure and asset evenly.
   */
  amount?: bigint | string | number | null;
  /** The asset code for `amount`, e.g. "USDC" or "XLM". */
  asset?: string | null;
  /** Several per-asset amounts, when one tile shows more than one asset. */
  amounts?: readonly StatTileAmount[];
}

/**
 * A figure on its own tile: a label, a large mono number, a line of context.
 * Used in rows of three or four at the top of a page.
 *
 * Money tiles pass `amount` and `asset` (or `amounts` when showing several
 * assets) so the tile announces a spoken form from `describeAmount` instead of
 * relying on the visible figure and unit being read evenly.
 */
export function StatTile({
  label,
  value,
  unit,
  hint,
  highlight = false,
  amount,
  asset,
  amounts,
}: StatTileProps) {
  let spoken: string | undefined;
  if (amounts !== undefined && amounts.length > 0) {
    spoken = amounts.map((entry) => describeAmount(entry.amount, entry.asset)).join(', ');
  } else if (amount !== undefined && amount !== null) {
    spoken = describeAmount(amount, asset ?? 'XLM');
  }

  return (
    <div className={`ui-stat-tile${highlight ? ' ui-stat-tile--highlight' : ''}`}>
      <span className="ui-stat-tile__label">{label}</span>
      <span className="ui-stat-tile__value numeric" aria-label={spoken}>
        {value}
        {unit && <small>{unit}</small>}
      </span>
      {hint && <span className="ui-stat-tile__hint">{hint}</span>}
    </div>
  );
}
