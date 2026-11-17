import type { MapPoint, Stage } from '../shared/contracts/journey.js';
import type { TripEvent } from '../shared/contracts/trip.js';

const NIZAMPET: MapPoint = { name: 'Nizampet, Hyderabad', lat: 17.39, lng: 78.49 };
const HYD_STATION: MapPoint = { name: 'Hyderabad Central', lat: 17.4, lng: 78.5 };
const CHENNAI_STATION: MapPoint = { name: 'Chennai Central', lat: 13.09, lng: 80.28 };
const CHENNAI: MapPoint = { name: 'Chennai', lat: 13.08, lng: 80.27 };

function at(day: string, time: string): string {
  return `${day}T${time}:00+05:30`;
}

function minutes(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / 60000);
}

export function journeyStages(day: string, next: string, event?: TripEvent): Stage[] {
  const stages: Omit<Stage, 'order' | 'durationMin'>[] = [
    { id: 'to-station', kind: 'commute', mode: 'cab', title: 'Cab to Hyderabad Central', subtitle: 'Book on the day', from: NIZAMPET, to: HYD_STATION, startAt: at(day, '16:30'), endAt: at(day, '17:10'), amount: 380, valueState: 'estimate', locked: false, extras: [{ id: 'chai', kind: 'break', title: 'Chai at the station', durationMin: 15, amount: 30, valueState: 'estimate' }], handoffUrl: 'https://example.test/cab' },
    { id: 'train', kind: 'transport', mode: 'train', title: '12760 Charminar Exp', subtitle: '3A', from: HYD_STATION, to: CHENNAI_STATION, startAt: at(day, '18:00'), endAt: at(next, '06:45'), amount: 1675, valueState: 'quote', locked: false, extras: [], handoffUrl: 'https://example.test/irctc', source: { name: 'RailRadar', retrievedAt: at(day, '09:00') } },
    { id: 'stay', kind: 'stay', title: 'Sample Hotel', subtitle: 'Egmore', from: CHENNAI_STATION, to: CHENNAI_STATION, startAt: at(next, '07:00'), endAt: at(next, '09:00'), amount: 2400, valueState: 'quote', locked: false, extras: [] },
    { id: 'to-event', kind: 'commute', mode: 'auto', title: 'Auto to the venue', subtitle: '', from: CHENNAI_STATION, to: event?.place ?? CHENNAI, startAt: at(next, '09:00'), endAt: at(next, '09:25'), amount: null, valueState: 'unknown', locked: false, extras: [] },
  ];
  if (event) {
    const end = new Date(Date.parse(event.at) + 3600000).toISOString();
    stages.push({ id: 'event', kind: 'event', title: event.label, subtitle: event.placeText, startAt: event.at, endAt: end, amount: null, valueState: 'unknown', locked: true, extras: [], event: { label: event.label, at: event.at, place: event.place, kind: 'fixed' } });
  }
  return stages.map((stage, i) => ({ ...stage, order: i + 1, durationMin: minutes(stage.startAt, stage.endAt) }));
}
