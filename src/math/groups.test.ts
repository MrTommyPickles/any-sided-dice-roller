import { describe, expect, it } from 'vitest';
import { groupI, groupIh, groupO, groupOh, groupT, groupTd, orbit } from './groups';

describe('point groups', () => {
  it('have the right orders', () => {
    expect(groupT().length).toBe(12);
    expect(groupTd().length).toBe(24);
    expect(groupO().length).toBe(24);
    expect(groupOh().length).toBe(48);
    expect(groupI().length).toBe(60);
    expect(groupIh().length).toBe(120);
  });

  it('generates expected orbits', () => {
    expect(orbit(groupOh(), [0, 0, 1]).length).toBe(6);
    expect(orbit(groupIh(), [1, 1, 1]).length).toBe(20);
    expect(orbit(groupIh(), [0.3, 0.2, 0.9]).length).toBe(120);
  });
});
