import { config } from '../shared/config.js';
import { connectMongoDB, disconnectMongoDB } from '../shared/mongoose.js';
import { migratePhones } from './phones.js';

async function main(): Promise<void> {
  await connectMongoDB(config.MONGODB_URL);
  const report = await migratePhones();
  for (const [name, part] of Object.entries(report)) {
    process.stdout.write(`${name}: ${part.checked} checked, ${part.updated} updated, ${part.invalid.length} not normalisable, ${part.conflicts.length} conflicts\n`);
    for (const id of part.invalid) process.stdout.write(`  not normalisable: ${id}\n`);
    for (const id of part.conflicts) process.stdout.write(`  conflict (another row already has the normalised phone): ${id}\n`);
  }
}

main()
  .then(() => disconnectMongoDB())
  .catch(async (err: unknown) => {
    process.stderr.write(`Phone migration failed: ${err instanceof Error ? err.message : String(err)}\n`);
    await disconnectMongoDB();
    process.exit(1);
  });
