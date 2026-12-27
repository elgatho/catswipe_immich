// Czysta logika gestów talii: przesunięcie, próg, szybkość, powiększenie.
import type { Action } from '../../api/types';

export const COMMIT_RATIO = 0.3;
export const FLICK_VELOCITY = 0.55; // px/ms
export const FLICK_MIN_DISTANCE = 32;
export const TRASH_FLICK_MIN_DISTANCE = 72;
export const TRASH_FLICK_MIN_RATIO = 0.2;
export const TAP_SLOP = 10;
/** gest decyzji musi być wyraźnie poziomy: |dx| > tyle × |dy| */
export const HORIZONTAL_RATIO = 1.5;
export const DOUBLE_TAP_MS = 300;
export const MAX_ZOOM = 4;
export const DOUBLE_TAP_ZOOM = 2.5;

export interface Sample { x: number; y: number; t: number }

/** Prędkość pozioma z próbek z ostatnich `windowMs`; 0, gdy palec stał przed puszczeniem. */
export function velocityX(samples: Sample[], now: number, windowMs = 100): number {
  const recent = samples.filter((s) => now - s.t <= windowMs);
  if (recent.length < 2) return 0;
  const first = recent[0];
  const last = recent[recent.length - 1];
  const dt = last.t - first.t;
  return dt > 0 ? (last.x - first.x) / dt : 0;
}

/** Oś ustalana raz, przy wyjściu poza strefę stuknięcia; 'y' = ten dotyk niczego nie rozstrzygnie. */
export function lockAxis(dx: number, dy: number): 'x' | 'y' {
  return Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
}

export function isHorizontal(dx: number, dy: number): boolean {
  return Math.abs(dx) > Math.abs(dy) * HORIZONTAL_RATIO;
}

/** Decyzja po puszczeniu karty; null = karta wraca. Szybki ruch wstecz i ruch ukośny anulują. */
export function commitDecision(dx: number, dy: number, vx: number, width: number): Action | null {
  if (width <= 0 || !isHorizontal(dx, dy)) return null;
  const action: Action = dx < 0 ? 'trash' : 'keep';
  const flick = Math.abs(vx) >= FLICK_VELOCITY;
  if (flick && Math.sign(vx) !== Math.sign(dx)) return null;
  // kosz jest groźniejszy: krótkie, przypadkowe pstryknięcie nie może usuwać
  const minFlick = action === 'trash' ? Math.max(TRASH_FLICK_MIN_DISTANCE, width * TRASH_FLICK_MIN_RATIO) : FLICK_MIN_DISTANCE;
  if (flick && Math.abs(dx) >= minFlick) return action;
  return Math.abs(dx) >= width * COMMIT_RATIO ? action : null;
}

/** 0..1 – jak blisko progu (steruje poświatą i kartami z tyłu). */
export function dragProgress(dx: number, width: number): number {
  return width > 0 ? Math.min(1, Math.abs(dx) / (width * COMMIT_RATIO)) : 0;
}

/** Obrót karty w stopniach; chwyt za dolną połowę obraca w drugą stronę. */
export function dragRotation(dx: number, width: number, grabbedLow: boolean): number {
  if (width <= 0) return 0;
  const deg = Math.max(-14, Math.min(14, (dx / width) * 18));
  return grabbedLow ? -deg : deg;
}

export interface Zoom { scale: number; x: number; y: number }
export interface Size { width: number; height: number }
export const NO_ZOOM: Zoom = { scale: 1, x: 0, y: 0 };

/** Rozmiar zdjęcia o proporcji `ratio` wpisanego (contain) w ramkę. */
export function containSize(frame: Size, ratio: number): Size {
  if (!(ratio > 0) || frame.width <= 0 || frame.height <= 0) return frame;
  return frame.width / frame.height > ratio
    ? { width: frame.height * ratio, height: frame.height }
    : { width: frame.width, height: frame.width / ratio };
}

/** Ogranicza przesunięcie tak, by powiększone zdjęcie nie odjechało od ramki. */
export function clampZoom(z: Zoom, frame: Size, content: Size): Zoom {
  const scale = Math.max(1, Math.min(MAX_ZOOM, z.scale));
  const maxX = Math.max(0, (content.width * scale - frame.width) / 2);
  const maxY = Math.max(0, (content.height * scale - frame.height) / 2);
  return {
    scale,
    x: Math.max(-maxX, Math.min(maxX, z.x)) + 0,
    y: Math.max(-maxY, Math.min(maxY, z.y)) + 0,
  };
}

/**
 * Skaluje od `start` tak, by punkt zdjęcia pod `from` znalazł się pod `to`.
 * Punkty liczone od środka ramki.
 */
export function zoomAround(start: Zoom, from: { x: number; y: number }, to: { x: number; y: number }, scale: number): Zoom {
  const s = Math.max(1, Math.min(MAX_ZOOM, scale));
  const k = s / start.scale;
  return { scale: s, x: to.x - (from.x - start.x) * k, y: to.y - (from.y - start.y) * k };
}

export function isDoubleTap(prev: Sample | null, next: Sample): boolean {
  return !!prev && next.t - prev.t <= DOUBLE_TAP_MS && Math.hypot(next.x - prev.x, next.y - prev.y) <= 40;
}
