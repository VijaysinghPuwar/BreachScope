import { describe, expect, it } from 'vitest';
import { makeRoom } from './room';

const at = (x: number, y = 0) => ({ x, y });

describe('room for galaxies', () => {
  it('draws those with space around them at full size', () => {
    expect(makeRoom([at(0), at(200), at(0, 300)], 62)).toEqual([
      { size: 62, light: 1 },
      { size: 62, light: 1 },
      { size: 62, light: 1 },
    ]);
  });
  it('shrinks both of two neighbours, so Andromeda is not lost behind our own', () => {
    const [ours, andromeda] = makeRoom([at(0), at(30)], 62);
    expect(ours).toEqual(andromeda);
    expect(ours!.size).toBeCloseTo(34.5, 9);
    expect(ours!.light).toBe(1);
  });
  it('shows only the first of two in one spot, at full size', () => {
    const [first, second] = makeRoom([at(0), at(4)], 62);
    expect(first).toEqual({ size: 62, light: 1 });
    expect(second!.light).toBe(0);
  });
  it('copes with a single galaxy and with none', () => {
    expect(makeRoom([at(0)], 62)).toEqual([{ size: 62, light: 1 }]);
    expect(makeRoom([], 62)).toEqual([]);
  });
});
