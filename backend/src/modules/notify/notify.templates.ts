import type { CheckInKind } from '../checkins/checkins.model.js';
import type { CheckInAlertParams } from './notify.model.js';

const KIND_LABEL: Record<CheckInKind, string> = { ok: 'OK', delayed: 'delayed', need_help: 'need help', sos: 'SOS' };

const IST = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function kindLabel(kind: CheckInKind): string {
  return KIND_LABEL[kind];
}

export function istStamp(when: Date): string {
  return `${IST.format(when)} IST`;
}

export function mapsLink(lat: number, lng: number): string {
  return `https://maps.google.com/?q=${lat.toFixed(5)},${lng.toFixed(5)}`;
}

export function checkInAlertText(p: CheckInAlertParams): string {
  return `${p.name} checked in: ${p.kind} at ${p.at}. Last known location: ${p.mapsLink ?? 'not available'}`;
}
