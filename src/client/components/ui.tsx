import { useEffect, useId, useRef, type ReactNode } from 'react';
import type { Confidence, HourCategory, SourceStatus } from '../../engine/types.ts';
import { Icon, type IconName } from './Icon.tsx';
import { CONFIDENCE_LABEL, categoryLabel, categoryRankOf, sourceFreshness } from '../lib/format.ts';

export function Card({ title, eyebrow, action, children, className = '', as: As = 'section', headingLevel = 3, ...rest }: {
  title?: ReactNode;
  /** Heading level of the title (default h3, i.e. inside a page section with an h2). */
  headingLevel?: 2 | 3 | 4;
  eyebrow?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
  as?: 'section' | 'div' | 'article';
} & Record<string, unknown>) {
  return (
    <As className={`card ${className}`} {...rest}>
      {(title || eyebrow || action) && (
        <div className="card__head">
          <div className="stack-sm" style={{ gap: 2 }}>
            {eyebrow ? <span className="eyebrow">{eyebrow}</span> : null}
            {title ? <Heading level={headingLevel} className="card__title">{title}</Heading> : null}
          </div>
          {action}
        </div>
      )}
      {children}
    </As>
  );
}

function Heading({ level, className, children }: { level: 2 | 3 | 4; className: string; children: ReactNode }) {
  if (level === 2) return <h2 className={className}>{children}</h2>;
  if (level === 4) return <h4 className={className}>{children}</h4>;
  return <h3 className={className}>{children}</h3>;
}

export function Section({ title, intro, action, children, id }: { title: ReactNode; intro?: ReactNode; action?: ReactNode; children: ReactNode; id?: string }) {
  return (
    <section className="section" aria-labelledby={id ? `${id}-title` : undefined} id={id}>
      <div className="section__head">
        <div className="stack-sm">
          <h2 className="section__title" id={id ? `${id}-title` : undefined}>
            {title}
          </h2>
          {intro ? <p className="muted" style={{ maxWidth: '64ch', fontSize: 'var(--fs-sm)' }}>{intro}</p> : null}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

export function Pill({ tone, icon, children }: { tone?: 'positive' | 'info' | 'warning' | 'negative'; icon?: IconName; children: ReactNode }) {
  return (
    <span className={`pill ${tone ? `pill--${tone}` : ''}`}>
      {icon ? <Icon name={icon} size={14} /> : null}
      {children}
    </span>
  );
}

export function ConfidenceBadge({ level, compact = false }: { level: Confidence; compact?: boolean }) {
  return (
    <span className="confidence" data-level={level} title={CONFIDENCE_LABEL[level]}>
      <span className="confidence__bars" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      {compact ? <span className="visually-hidden">{CONFIDENCE_LABEL[level]}</span> : CONFIDENCE_LABEL[level]}
    </span>
  );
}

export function CategoryMeter({ category, label = true }: { category: HourCategory; label?: boolean }) {
  const rank = categoryRankOf(category);
  const aria = rank >= 0 ? `Outlook: ${categoryLabel(category)} (${rank + 1} of 5)` : `Outlook: ${categoryLabel(category)}`;
  return (
    <div className="stack-sm" style={{ gap: 6 }}>
      <div className="meter" data-rank={rank} data-state={category === 'too-bright' ? 'bright' : undefined} role="img" aria-label={aria}>
        <i />
        <i />
        <i />
        <i />
        <i />
      </div>
      {label ? <span className="subtle" style={{ fontSize: 'var(--fs-xs)' }}>{categoryLabel(category)}</span> : null}
    </div>
  );
}

export function Disclosure({ summary, icon, children, defaultOpen = false }: { summary: ReactNode; icon?: IconName; children: ReactNode; defaultOpen?: boolean }) {
  return (
    <details className="disclosure" open={defaultOpen}>
      <summary>
        {icon ? <Icon name={icon} /> : null}
        <span>{summary}</span>
        <Icon name="chevronDown" className="chev" />
      </summary>
      <div className="disclosure__body">{children}</div>
    </details>
  );
}

export function Notice({ tone = 'info', children, icon, live }: { tone?: 'info' | 'warning'; children: ReactNode; icon?: IconName; live?: boolean }) {
  return (
    <div className={`notice notice--${tone}`} role={tone === 'warning' || live ? 'status' : undefined}>
      <Icon name={icon ?? (tone === 'warning' ? 'alert' : 'info')} size={18} />
      <div>{children}</div>
    </div>
  );
}

export function SourceChips({ sources, now }: { sources: SourceStatus[]; now: Date }) {
  return (
    <ul className="sources" aria-label="Data sources and freshness" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
      {sources.map((s) => (
        <li key={s.id} className="source-chip" data-state={s.state} title={(s.notes ?? []).join(' ')}>
          <span className="dot" aria-hidden="true" />
          <span>{s.label}</span>
          <span className="subtle">· {sourceFreshness(s, now)}</span>
          {s.state !== 'ok' ? <span className="visually-hidden">({s.state})</span> : null}
        </li>
      ))}
    </ul>
  );
}

export function Skeleton({ h = 16, w = '100%', r }: { h?: number; w?: number | string; r?: number }) {
  return <div className="skeleton" style={{ height: h, width: w, borderRadius: r }} aria-hidden="true" />;
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { value: T; label: string; disabled?: boolean; title?: string }[]; onChange: (v: T) => void; label: string }) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} disabled={o.disabled} title={o.title} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

/** Accessible modal sheet built on <dialog>. */
export function Sheet({ open, onClose, title, children, initialFocus }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; initialFocus?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // Programmatic close() also fires the native "close" event; ignore that echo so onClose
  // runs exactly once per user action.
  const closingByProp = useRef(false);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      d.showModal();
      // Focus the main control (e.g. the search field) instead of the Close button.
      requestAnimationFrame(() => {
        const target = initialFocus ? d.querySelector<HTMLElement>(initialFocus) : d.querySelector<HTMLElement>('.sheet__body input, .sheet__body button, .sheet__body select');
        target?.focus();
      });
    }
    if (!open && d.open) {
      closingByProp.current = true;
      d.close();
    }
  }, [open, initialFocus]);
  return (
    <dialog
      ref={ref}
      className="sheet"
      aria-labelledby={titleId}
      onClose={() => {
        if (closingByProp.current) {
          closingByProp.current = false;
          return;
        }
        onClose();
      }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="sheet__head">
        <h2 className="sheet__title" id={titleId}>
          {title}
        </h2>
        <span className="spacer" />
        <button className="btn btn--ghost btn--icon" type="button" onClick={onClose} aria-label="Close">
          <Icon name="close" />
        </button>
      </div>
      <div className="sheet__body">{open ? children : null}</div>
    </dialog>
  );
}
