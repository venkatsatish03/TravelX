import { now as clockNow } from '../../shared/clock.js';
const IST_OFFSET_MS = 330 * 60 * 1000;

export function istIso(date: string, time: string, addDays = 0): string {
  const [hh = '00', mm = '00'] = time.split(':');
  const base = Date.parse(`${date}T${hh.padStart(2, '0')}:${mm.padStart(2, '0')}:00+05:30`);
  return toIst(new Date(base + addDays * 86400000));
}

export function toIst(when: Date): string {
  return `${new Date(when.getTime() + IST_OFFSET_MS).toISOString().slice(0, 19)}+05:30`;
}

export function istClock(iso: string): string {
  return toIst(new Date(iso)).slice(11, 16);
}

export function istDate(iso: string): string {
  return toIst(new Date(iso)).slice(0, 10);
}

export function minutesBetween(fromIso: string, toIso: string): number {
  return Math.round((Date.parse(toIso) - Date.parse(fromIso)) / 60000);
}

export function durationLabel(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m`;
}

export function todayIst(now: Date = clockNow()): string {
  return toIst(now).slice(0, 10);
}

export function daysBetween(fromDate: string, toDate: string): number {
  return Math.round((Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86400000);
}
