import { describe, expect, it } from 'vitest';
import type { Journey, Stage } from '../../shared/contracts/journey.js';
import { repeatedOption } from './journey.agent.js';

// An "alternative" that is the current train or flight under a new id is not an alternative (module 7 live test).

const point = (name: string) => ({ name, lat: 12.97, lng: 77.59 });
function transport(id: string, mode: 'train' | 'flight', title: string, startAt: string): Stage {
  return { id, order: 1, kind: 'transport', mode, title, subtitle: '', from: point('A'), to: point('B'), startAt, endAt: '2030-03-04T12:00:00+05:30', durationMin: 60, amount: 500, valueState: 'quote', locked: false, extras: [] };
}
const base = (stage: Stage) => ({ stages: [stage] }) as unknown as Journey;
const T = '2030-03-04T06:00:00+05:30';

describe('repeatedOption', () => {
  it('finds the same train under a new id, whatever the name format', () => {
    const current = transport('e1-train', 'train', '12785 Kacheguda Bengaluru Express', T);
    expect(repeatedOption(base(current), { stages: [transport('e1-train-alt', 'train', 'Kacheguda Bengaluru Express (12785)', T)] }, 'e1-train')?.id).toBe('e1-train-alt');
    expect(repeatedOption(base(current), { stages: [transport('x', 'train', '12785 Kacheguda Bengaluru Express', T)] }, 'e1-train')?.id).toBe('x');
  });

  it('finds the same flight by airline code and number', () => {
    const current = transport('e1-flight', 'flight', 'IndiGo 6E 6112', T);
    expect(repeatedOption(base(current), { stages: [transport('e1-flight-alt', 'flight', '6E-6112', T)] }, 'e1-flight')?.id).toBe('e1-flight-alt');
  });

  it('a different train, the same train at another time, or another mode is a real alternative', () => {
    const current = transport('e1-train', 'train', '12785 Kacheguda Bengaluru Express', T);
    expect(repeatedOption(base(current), { stages: [transport('a', 'train', '17603 Kacheguda Express', T)] }, 'e1-train')).toBeNull();
    expect(repeatedOption(base(current), { stages: [transport('b', 'train', '12785 Kacheguda Bengaluru Express', '2030-03-04T07:00:00+05:30')] }, 'e1-train')).toBeNull();
    expect(repeatedOption(base(current), { stages: [transport('c', 'flight', '12785 Kacheguda Bengaluru Express', T)] }, 'e1-train')).toBeNull();
  });

  it('the stage kept under its own id is left to replanErrors ("came back unchanged")', () => {
    const current = transport('e1-train', 'train', '12785 Kacheguda Bengaluru Express', T);
    expect(repeatedOption(base(current), { stages: [current] }, 'e1-train')).toBeNull();
  });
});
