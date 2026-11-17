import { todayIst } from '../providers/live/ist.js';

export interface DemoDates {
  chennai: { startDate: string; endDate: string; deadline: string };
  araku: { startDate: string; endDate: string };
}

export function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
}

export function nextFriday(today: string): string {
  const weekday = new Date(`${today}T00:00:00Z`).getUTCDay();
  return addDays(today, ((5 - weekday + 7) % 7) || 7);
}

export function demoDates(today: string = todayIst()): DemoDates {
  const interview = addDays(today, 2);
  const friday = nextFriday(today);
  return {
    chennai: { startDate: addDays(interview, -1), endDate: interview, deadline: `${interview}T10:00:00+05:30` },
    araku: { startDate: friday, endDate: addDays(friday, 2) },
  };
}
