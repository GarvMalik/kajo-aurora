import { describe, expect, it } from 'vitest';
import { FINLAND, guessTimezone, regionFor } from '../../src/shared/regions.ts';

describe('regions', () => {
  it('puts every gazetteer place inside Finland', () => {
    const outside = FINLAND.places.filter((p) => regionFor(p)?.id !== 'fi').map((p) => p.name);
    expect(outside).toEqual([]);
  });
  it('does not treat Kiruna or Alta as Finland (time zone would be 1 h wrong)', () => {
    expect(regionFor({ lat: 67.856, lon: 20.225 })).toBeNull(); // Kiruna
    expect(regionFor({ lat: 69.969, lon: 23.272 })).toBeNull(); // Alta
    expect(guessTimezone({ lat: 67.856, lon: 20.225 })).toBe('Europe/Stockholm');
    expect(guessTimezone({ lat: 69.969, lon: 23.272 })).toBe('Europe/Oslo');
  });
  it('keeps Finnish border towns in Finland', () => {
    expect(guessTimezone({ lat: 65.848, lon: 24.147 })).toBe('Europe/Helsinki'); // Tornio
    expect(guessTimezone({ lat: 60.097, lon: 19.935 })).toBe('Europe/Mariehamn');
  });
});
