import { eventsOf } from '../modules/trips/trips.service.js';
import { Trip } from '../shared/models.js';

export interface EventMigrationReport {
  checked: number;
  updated: number;
  skipped: string[];
}

export async function migrateEvents(): Promise<EventMigrationReport> {
  const report: EventMigrationReport = { checked: 0, updated: 0, skipped: [] };
  const trips = await Trip.find({ 'criticalEvents.0': { $exists: true }, $or: [{ events: { $exists: false } }, { events: { $size: 0 } }] }).exec();
  for (const trip of trips) {
    report.checked += 1;
    const events = eventsOf(trip);
    if (!events.length) {
      report.skipped.push(String(trip._id));
      continue;
    }
    const at = events.map((e) => ({ ...e, at: new Date(e.at) }));
    const result = await Trip.updateOne({ _id: trip._id, $or: [{ events: { $exists: false } }, { events: { $size: 0 } }] }, { $set: { events: at } }).exec();
    report.updated += result.modifiedCount;
  }
  return report;
}
