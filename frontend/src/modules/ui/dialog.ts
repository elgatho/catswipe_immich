import type { Attachment } from 'svelte/attachments';

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';
/** klawisze talii – nie mogą działać pod otwartym oknem */
const DECK_KEYS = new Set(['ArrowLeft', 'ArrowRight', 'z', 'Z']);
const stack: HTMLDialogElement[] = [];

/** Otwiera <dialog> modalnie, trzyma fokus w środku, obsługuje Escape i oddaje fokus po zamknięciu. */
export function modal(close: () => void): Attachment<HTMLDialogElement> {
  return (node) => {
    const opener = document.activeElement as HTMLElement | null;
    node.showModal();
    stack.push(node);

    const onKey = (e: KeyboardEvent) => {
      if (stack.at(-1) !== node) return;
      if (DECK_KEYS.has(e.key)) e.stopPropagation();
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
      } else if (e.key === 'Tab') {
        const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null);
        const at = items.indexOf(document.activeElement as HTMLElement);
        const next = at < 0 ? 0 : (at + (e.shiftKey ? -1 : 1) + items.length) % items.length;
        e.preventDefault();
        items[next]?.focus();
      }
    };
    // Android „wstecz” i inne natywne próby zamknięcia
    const onCancel = (e: Event) => { e.preventDefault(); close(); };
    const onClick = (e: MouseEvent) => { if (e.target === node) close(); };
    window.addEventListener('keydown', onKey, true);
    node.addEventListener('cancel', onCancel);
    node.addEventListener('click', onClick);

    return () => {
      window.removeEventListener('keydown', onKey, true);
      stack.splice(stack.indexOf(node), 1);
      node.close();
      if (opener?.isConnected) opener.focus();
    };
  };
}
