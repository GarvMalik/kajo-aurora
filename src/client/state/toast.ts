import { useSyncExternalStore } from 'react';

/** Minimal global toast store (no dependencies), mirroring state/store.ts. */
export type ToastTone = 'info' | 'positive' | 'warning';

export interface ToastAction {
  label: string;
  onClick: () => void;
}

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  action?: ToastAction;
  durationMs: number;
}

let items: ToastItem[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export const toast = {
  show(t: { message: string; tone?: ToastTone; action?: ToastAction; durationMs?: number }): number {
    const item: ToastItem = {
      id: nextId++,
      message: t.message,
      tone: t.tone ?? 'info',
      action: t.action,
      durationMs: t.durationMs ?? (t.tone === 'warning' || t.action ? 5000 : 2500),
    };
    // Keep at most three on screen; a newer message replaces an identical older one.
    items = [...items.filter((x) => x.message !== item.message), item].slice(-3);
    emit();
    return item.id;
  },
  dismiss(id: number): void {
    items = items.filter((x) => x.id !== id);
    emit();
  },
  clear(): void {
    items = [];
    emit();
  },
  subscribe(l: () => void): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  get: (): ToastItem[] => items,
};

export function useToasts(): ToastItem[] {
  return useSyncExternalStore(toast.subscribe, toast.get, toast.get);
}
