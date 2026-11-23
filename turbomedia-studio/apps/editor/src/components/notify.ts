export type ToastKind = 'info' | 'success' | 'error';

export interface Toast {
  id: number;
  kind: ToastKind;
  message: string;
}

type Listener = (toasts: readonly Toast[]) => void;

let toasts: readonly Toast[] = [];
let nextId = 1;
const listeners = new Set<Listener>();

const emit = () => listeners.forEach((l) => l(toasts));

export function dismiss(id: number): void {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}

/** Notification éphémère ; les erreurs restent affichées plus longtemps. */
export function notify(message: string, kind: ToastKind = 'info'): void {
  const toast = { id: nextId++, kind, message };
  toasts = [...toasts, toast];
  emit();
  setTimeout(() => dismiss(toast.id), kind === 'error' ? 8000 : 3500);
}

export function notifyError(error: unknown, context?: string): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(error);
  notify(context ? `${context} : ${message}` : message, 'error');
}

export function subscribeToasts(listener: Listener): () => void {
  listeners.add(listener);
  listener(toasts);
  return () => listeners.delete(listener);
}
