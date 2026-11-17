import { config } from '../shared/config.js';
import { connectMongoDB, disconnectMongoDB } from '../shared/mongoose.js';
import { migrateEvents } from './events.js';

async function main(): Promise<void> {
  await connectMongoDB(config.MONGODB_URL);
  const report = await migrateEvents();
  process.stdout.write(`trips: ${report.checked} checked, ${report.updated} given events from criticalEvents, ${report.skipped.length} skipped (no place to pin them to)\n`);
  for (const id of report.skipped) process.stdout.write(`  skipped: ${id}\n`);
}

main()
  .then(() => disconnectMongoDB())
  .catch(async (err: unknown) => {
    process.stderr.write(`Event migration failed: ${err instanceof Error ? err.message : String(err)}\n`);
    await disconnectMongoDB();
    process.exit(1);
  });
