import mongoose from 'mongoose';

let isConnected = false;

export async function connectMongoDB(uri?: string): Promise<void> {
  if (isConnected) return;

  const mongoUri = [uri, process.env['MONGODB_URI'], process.env['MONGODB_URL']]
    .map((v) => v?.trim())
    .find((v): v is string => Boolean(v));
  if (!mongoUri) {
    throw new Error('MONGODB_URI or MONGODB_URL environment variable is not set');
  }

  const dbName = process.env['MONGODB_DB']?.trim() || undefined;

  await mongoose.connect(mongoUri, {
    ...(dbName ? { dbName } : {}),
    serverSelectionTimeoutMS: 5000,
    socketTimeoutMS: 45000,
    maxPoolSize: 20,
    minPoolSize: 5,
  });

  isConnected = true;
  console.log(`[MongoDB] Connected to Atlas (db: ${mongoose.connection.name})`);

  mongoose.connection.on('error', (err) => {
    console.error('[MongoDB] Connection error:', err);
  });

  mongoose.connection.on('disconnected', () => {
    isConnected = false;
    console.warn('[MongoDB] Disconnected');
  });
}

export async function disconnectMongoDB(): Promise<void> {
  if (!isConnected) return;
  await mongoose.disconnect();
  isConnected = false;
}

export async function checkMongoHealth(): Promise<boolean> {
  try {
    return mongoose.connection.readyState === 1;
  } catch {
    return false;
  }
}

export { mongoose };

