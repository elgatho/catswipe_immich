// Pieczątki gestu muszą zostać w widocznym obszarze, choć karta wyjeżdża poza krawędź.

const MARGIN = 8;

/** O ile przesunąć w poziomie element o krawędziach `left`–`right`, by mieścił się w `bounds`. */
export function shiftInside(left: number, right: number, bounds: { left: number; right: number }): number {
  if (right > bounds.right - MARGIN) return bounds.right - MARGIN - right;
  if (left < bounds.left + MARGIN) return bounds.left + MARGIN - left;
  return 0;
}

export function keepStampsVisible(card: HTMLElement, bounds: DOMRect, angle: number): void {
  for (const stamp of card.querySelectorAll<HTMLElement>('.stamp')) {
    if (stamp.style.opacity === '0') continue;
    const rect = stamp.getBoundingClientRect();
    const shift = shiftInside(rect.left, rect.right, bounds);
    // przesunięcie działa w układzie karty, która jest obrócona
    if (shift) stamp.style.translate = `${shift / Math.cos((angle * Math.PI) / 180)}px 0`;
  }
}
