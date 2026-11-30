import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DOUBLE_TAP_WINDOW, TAP_MAX_DURATION, ThreeFingerTapRecognizer, type TouchSample } from '../src/editor/touchGestures';

const finger = (id: number, x = id * 50, y = 100): TouchSample => ({ id, x, y });

/** Pose `count` doigts l'un après l'autre à `t`, puis les lève tous à `t + duration`. */
function tap(r: ThreeFingerTapRecognizer, t: number, count = 3, duration = 120): number {
  for (let i = 1; i <= count; i++) r.touchStart([finger(i)], i, t + i * 10);
  const end = t + duration;
  for (let remaining = count - 1; remaining >= 0; remaining--) r.touchEnd(remaining, end);
  return end;
}

describe('ThreeFingerTapRecognizer', () => {
  let single: ReturnType<typeof vi.fn>;
  let double: ReturnType<typeof vi.fn>;
  let r: ThreeFingerTapRecognizer;

  beforeEach(() => {
    vi.useFakeTimers();
    single = vi.fn();
    double = vi.fn();
    r = new ThreeFingerTapRecognizer(single, double);
  });
  afterEach(() => {
    r.dispose();
    vi.useRealTimers();
  });

  it('tape simple → onSingle après la fenêtre de double tape', () => {
    tap(r, 0);
    expect(single).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DOUBLE_TAP_WINDOW);
    expect(single).toHaveBeenCalledTimes(1);
    expect(double).not.toHaveBeenCalled();
  });

  it('double tape → onDouble seulement', () => {
    const end = tap(r, 0);
    tap(r, end + 100);
    vi.advanceTimersByTime(1000);
    expect(double).toHaveBeenCalledTimes(1);
    expect(single).not.toHaveBeenCalled();
  });

  it('deux tapes trop espacées → deux tapes simples', () => {
    const end = tap(r, 0);
    vi.advanceTimersByTime(DOUBLE_TAP_WINDOW + 50);
    tap(r, end + DOUBLE_TAP_WINDOW + 50);
    vi.advanceTimersByTime(DOUBLE_TAP_WINDOW);
    expect(single).toHaveBeenCalledTimes(2);
    expect(double).not.toHaveBeenCalled();
  });

  it('ignore les tapes à deux ou quatre doigts', () => {
    tap(r, 0, 2);
    tap(r, 1000, 4);
    vi.advanceTimersByTime(1000);
    expect(single).not.toHaveBeenCalled();
    expect(double).not.toHaveBeenCalled();
  });

  it('ignore un appui trop long', () => {
    tap(r, 0, 3, TAP_MAX_DURATION + 50);
    vi.advanceTimersByTime(1000);
    expect(single).not.toHaveBeenCalled();
  });

  it('ignore un glissement à trois doigts', () => {
    for (let i = 1; i <= 3; i++) r.touchStart([finger(i)], i, i);
    r.touchMove([finger(1, 50, 200)]);
    for (let remaining = 2; remaining >= 0; remaining--) r.touchEnd(remaining, 100);
    vi.advanceTimersByTime(1000);
    expect(single).not.toHaveBeenCalled();
  });

  it('un autre geste après une tape confirme la tape simple, au plus tard après TAP_MAX_DURATION', () => {
    const end = tap(r, 0);
    r.touchStart([finger(1)], 1, end + 50);
    vi.advanceTimersByTime(TAP_MAX_DURATION - 1);
    expect(single).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(single).toHaveBeenCalledTimes(1);
    r.touchEnd(0, end + 2000); // doigt maintenu puis levé : pas de second déclenchement
    vi.advanceTimersByTime(1000);
    expect(single).toHaveBeenCalledTimes(1);
    expect(double).not.toHaveBeenCalled();
  });

  it('un autre geste court après une tape confirme la tape simple à sa fin', () => {
    const end = tap(r, 0);
    r.touchStart([finger(1)], 1, end + 50);
    r.touchEnd(0, end + 100);
    expect(single).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(single).toHaveBeenCalledTimes(1);
  });

  it('touchcancel n’est jamais une tape', () => {
    for (let i = 1; i <= 3; i++) r.touchStart([finger(i)], i, i);
    r.touchCancel(50);
    vi.advanceTimersByTime(1000);
    expect(single).not.toHaveBeenCalled();
  });
});
