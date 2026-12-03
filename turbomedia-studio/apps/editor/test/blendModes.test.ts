import { describe, expect, it } from 'vitest';
import { BLEND_MODES } from '@turbomedia/core';
import { BLEND_MODE_GROUPS } from '../src/editor/blendModes';

describe('BLEND_MODE_GROUPS', () => {
  it('propose chaque mode de fusion exactement une fois', () => {
    const listed = BLEND_MODE_GROUPS.flatMap((g) => g.modes.map((m) => m.mode));
    expect([...listed].sort()).toEqual([...BLEND_MODES].sort());
  });

  it('nomme « Lumière crue » le mode hard-light, comme Photoshop en français', () => {
    const label = BLEND_MODE_GROUPS.flatMap((g) => g.modes).find((m) => m.mode === 'hard-light')?.label;
    expect(label).toMatch(/^Lumière crue/);
  });
});
