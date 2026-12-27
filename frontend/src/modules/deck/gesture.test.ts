import { describe, expect, test } from 'vitest';
import {
  NO_ZOOM, clampZoom, commitDecision, containSize, dragProgress, dragRotation, isDoubleTap, lockAxis, velocityX, zoomAround,
} from './gesture';

describe('próg i szybkość', () => {
  test('30% szerokości zatwierdza, mniej wraca', () => {
    expect(commitDecision(120, 0, 0, 400)).toBe('keep');
    expect(commitDecision(-120, 0, 0, 400)).toBe('trash');
    expect(commitDecision(119, 0, 0, 400)).toBeNull();
    expect(commitDecision(0, 0, 2, 400)).toBeNull();
  });
  test('szybki ruch zatwierdza krótkie przesunięcie', () => {
    expect(commitDecision(50, 0, 0.9, 400)).toBe('keep');
    expect(commitDecision(-10, 0, -0.9, 400)).toBeNull();
  });
  test('kosz wymaga dłuższego pstryknięcia: co najmniej 72 px i 20% szerokości', () => {
    expect(commitDecision(-40, 0, -1.25, 360)).toBeNull();
    expect(commitDecision(-71, 0, -0.9, 300)).toBeNull();
    expect(commitDecision(-72, 0, -0.9, 300)).toBe('trash');
    expect(commitDecision(-79, 0, -0.9, 400)).toBeNull();
    expect(commitDecision(-80, 0, -0.9, 400)).toBe('trash');
    expect(commitDecision(40, 0, 1.25, 360)).toBe('keep');
  });
  test('szybki ruch wstecz anuluje nawet za progiem', () => {
    expect(commitDecision(-200, 0, 0.9, 400)).toBeNull();
  });
  test('prędkość liczona z ostatnich 100 ms; postój daje 0', () => {
    const samples = [{ x: 0, y: 0, t: 0 }, { x: 40, y: 0, t: 40 }, { x: 80, y: 0, t: 80 }];
    expect(velocityX(samples, 80)).toBeCloseTo(1);
    expect(velocityX(samples, 400)).toBe(0);
  });
  test('postęp i obrót są ograniczone', () => {
    expect(dragProgress(60, 400)).toBeCloseTo(0.5);
    expect(dragProgress(-900, 400)).toBe(1);
    expect(dragRotation(900, 400, false)).toBe(14);
    expect(dragRotation(900, 400, true)).toBe(-14);
  });
});

describe('kierunek gestu', () => {
  test('ruch prawie pionowy niczego nie rozstrzyga, ani przesunięciem, ani szybkością', () => {
    expect(commitDecision(-115, 350, 0, 360)).toBeNull();
    expect(commitDecision(-115, 350, -1.2, 360)).toBeNull();
    expect(commitDecision(200, -200, 1.2, 360)).toBeNull();
    expect(commitDecision(-150, -100, 0, 360)).toBeNull(); // granica 1,5
  });
  test('lekko ukośny ruch poziomy przechodzi w obie strony', () => {
    expect(commitDecision(-160, 100, 0, 360)).toBe('trash');
    expect(commitDecision(160, -100, 0, 360)).toBe('keep');
    expect(commitDecision(60, 30, 0.9, 360)).toBe('keep');
  });
  test('oś przy wyjściu poza strefę stuknięcia', () => {
    expect(lockAxis(-11, 3)).toBe('x');
    expect(lockAxis(-3, 11)).toBe('y');
    expect(lockAxis(8, 8)).toBe('y');
  });
});

describe('powiększenie', () => {
  const frame = { width: 400, height: 600 };
  const wide = containSize(frame, 2);

  test('contain nie przycina', () => {
    expect(wide).toEqual({ width: 400, height: 200 });
    expect(containSize(frame, 0.5)).toEqual({ width: 300, height: 600 });
  });
  test('przesunięcie nie wychodzi poza zdjęcie', () => {
    expect(clampZoom({ scale: 2, x: 999, y: 999 }, frame, wide)).toEqual({ scale: 2, x: 200, y: 0 });
    expect(clampZoom({ scale: 0.5, x: 10, y: 10 }, frame, wide)).toEqual(NO_ZOOM);
    expect(clampZoom({ scale: 9, x: 0, y: 0 }, frame, wide).scale).toBe(4);
  });
  test('punkt pod palcem zostaje w miejscu', () => {
    const p = { x: 100, y: -50 };
    const z = zoomAround(NO_ZOOM, p, p, 2.5);
    expect(z.x + p.x * z.scale).toBeCloseTo(p.x);
    expect(z.y + p.y * z.scale).toBeCloseTo(p.y);
  });
  test('podwójne dotknięcie: blisko i szybko', () => {
    const a = { x: 10, y: 10, t: 1000 };
    expect(isDoubleTap(a, { x: 20, y: 15, t: 1200 })).toBe(true);
    expect(isDoubleTap(a, { x: 20, y: 15, t: 1500 })).toBe(false);
    expect(isDoubleTap(a, { x: 200, y: 15, t: 1100 })).toBe(false);
    expect(isDoubleTap(null, a)).toBe(false);
  });
});
