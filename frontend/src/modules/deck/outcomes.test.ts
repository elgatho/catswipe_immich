import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import type { DecisionStatus } from '../../api/types';
import { RETRY_MS, createOutcomeTracker } from './outcomes';

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(answer: DecisionStatus['state'] = 'done') {
  const status = vi.fn(async (_a: string, _id: string): Promise<DecisionStatus> => ({ state: answer }));
  const onFailure = vi.fn();
  const onExpired = vi.fn();
  const onRefused = vi.fn();
  return { status, onFailure, onExpired, onRefused, tracker: createOutcomeTracker({ status, onFailure, onExpired, onRefused }) };
}
const run = (ms: number) => vi.advanceTimersByTimeAsync(ms);

describe('wynik usunięcia', () => {
  test('pyta dopiero po czasie na cofnięcie i raz, gdy wykonane', async () => {
    const s = setup();
    s.tracker.watch('a', 'x', 5000);
    await run(5000);
    expect(s.status).not.toHaveBeenCalled();
    await run(120_000);
    expect(s.status).toHaveBeenCalledTimes(1);
    expect(s.onFailure).not.toHaveBeenCalled();
  });

  test('anulowane i odrzucone są zgłaszane z kontem i zdjęciem', async () => {
    const s = setup('cancelled');
    s.tracker.watch('a', 'x', 5000);
    s.tracker.watch('a', 'y', 5000);
    await run(8000);
    expect(s.onFailure.mock.calls).toEqual([['cancelled', 'a', 'x', ''], ['cancelled', 'a', 'y', '']]);
    s.status.mockResolvedValue({ state: 'failed' });
    s.tracker.watch('a', 'z', 5000);
    await run(30_000);
    expect(s.onFailure).toHaveBeenLastCalledWith('failed', 'a', 'z', '');
    s.tracker.watch('a', 'w', 5000, 'IMG_7.jpg');
    await run(30_000);
    expect(s.onFailure).toHaveBeenLastCalledWith('failed', 'a', 'w', 'IMG_7.jpg');
  });

  test('wygasła sesja prowadzi do logowania', async () => {
    const s = setup('expired');
    s.tracker.watch('a', 'x', 5000);
    await run(7000);
    expect(s.onExpired).toHaveBeenCalledWith('a');
    s.status.mockRejectedValue({ code: 'account_expired' });
    s.tracker.watch('b', 'y', 5000);
    await run(7000);
    expect(s.onExpired).toHaveBeenLastCalledWith('b');
  });

  test('cofnięte nie są sprawdzane ani zgłaszane, także cofnięte w trakcie pytania', async () => {
    const s = setup('cancelled');
    s.tracker.watch('a', 'x', 5000);
    s.tracker.forget('a', 'x');
    await run(60_000);
    expect(s.status).not.toHaveBeenCalled();

    let answer!: (v: DecisionStatus) => void;
    s.status.mockReturnValueOnce(new Promise((r) => (answer = r)));
    s.tracker.watch('a', 'y', 5000);
    await run(7000);
    s.tracker.forget('a', 'y');
    answer({ state: 'cancelled' });
    await run(60_000);
    expect(s.onFailure).not.toHaveBeenCalled();
  });

  test('usunięte konto przestaje być pilnowane', async () => {
    const s = setup();
    s.tracker.watch('a', 'x', 5000);
    s.tracker.watch('b', 'y', 5000);
    s.tracker.forgetAccount('a');
    await run(10_000);
    expect(s.status.mock.calls).toEqual([['b', 'y']]);
  });

  test('czekające: skończona liczba prób', async () => {
    const s = setup('waiting');
    s.tracker.watch('a', 'x', 5000);
    await run(3_600_000);
    expect(s.status).toHaveBeenCalledTimes(RETRY_MS.length + 1);
  });

  test('seria swipe\'ów: po jednym żądaniu, nie częściej niż co 250 ms', async () => {
    const s = setup();
    for (let i = 0; i < 40; i++) s.tracker.watch('a', `x${i}`, 5000);
    await run(6500);
    expect(s.status).toHaveBeenCalledTimes(1);
    await run(1000);
    expect(s.status).toHaveBeenCalledTimes(5);
    await run(20_000);
    expect(s.status).toHaveBeenCalledTimes(40);
  });
});

describe('odmowa przed DELETE (F1)', () => {
  test('stan refused zgłasza nazwę i powód, nie jako błąd wysyłki', async () => {
    const s = setup();
    s.status.mockResolvedValue({ state: 'refused', reason: 'favorite' });
    s.tracker.watch('a', 'x', 5000, 'a.jpg');
    await run(8000);
    expect(s.onRefused.mock.calls).toEqual([['a', 'x', 'a.jpg', 'favorite']]);
    expect(s.onFailure).not.toHaveBeenCalled();
  });
});
