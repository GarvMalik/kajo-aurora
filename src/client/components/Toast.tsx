import { useEffect, useRef, useState } from 'react';
import { toast, useToasts, type ToastItem } from '../state/toast.ts';
import { Icon } from './Icon.tsx';

function ToastView({ item }: { item: ToastItem }) {
  const [paused, setPaused] = useState(false);
  const remaining = useRef(item.durationMs);
  const started = useRef(Date.now());

  // Auto-dismiss, paused while hovered or focused (WCAG 2.2.1).
  useEffect(() => {
    if (paused) return;
    started.current = Date.now();
    const id = window.setTimeout(() => toast.dismiss(item.id), remaining.current);
    return () => {
      window.clearTimeout(id);
      remaining.current = Math.max(800, remaining.current - (Date.now() - started.current));
    };
  }, [paused, item.id]);

  return (
    <div
      className="toast"
      data-tone={item.tone}
      role={item.tone === 'warning' ? 'alert' : 'status'}
      aria-live={item.tone === 'warning' ? 'assertive' : 'polite'}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <Icon name={item.tone === 'warning' ? 'alert' : item.tone === 'positive' ? 'check' : 'info'} size={18} className="toast__icon" />
      <span className="toast__msg">{item.message}</span>
      {item.action ? (
        <button
          type="button"
          className="toast__action"
          onClick={() => {
            item.action!.onClick();
            toast.dismiss(item.id);
          }}
        >
          {item.action.label}
        </button>
      ) : null}
      <button type="button" className="toast__close" aria-label="Dismiss" onClick={() => toast.dismiss(item.id)}>
        <Icon name="close" size={16} />
      </button>
    </div>
  );
}

/** Mounted once in the app shell. */
export function Toaster() {
  const items = useToasts();
  return (
    <aside className="toaster" aria-label="Notifications">
      {items.map((t) => (
        <ToastView key={t.id} item={t} />
      ))}
    </aside>
  );
}
