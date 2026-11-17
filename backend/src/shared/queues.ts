import { Queue, UnrecoverableError, Worker } from 'bullmq';
import type { Redis } from 'ioredis';
import { logger } from './logger.js';
import { getRedis } from './redis.js';

export interface AgentRunJob {
  executionId: string;
}

type AgentRunHandler = (job: AgentRunJob) => Promise<void>;

const QUEUE_NAME = 'agent-run';

let queue: Queue<AgentRunJob> | undefined;
let inProcessHandler: AgentRunHandler | undefined;

function agentRunQueue(connection: Redis): Queue<AgentRunJob> {
  queue ??= new Queue<AgentRunJob>(QUEUE_NAME, { connection });
  return queue;
}

async function runInProcess(job: AgentRunJob): Promise<void> {
  if (!inProcessHandler) {
    logger.error({ job }, 'agent-run job enqueued before startAgentRunner was called');
    return;
  }
  try {
    await inProcessHandler(job);
  } catch (err) {
    logger.error({ err, job }, 'agent-run job failed');
  }
}

export async function enqueueAgentRun(job: AgentRunJob): Promise<void> {
  const connection = getRedis();
  if (!connection) {
    setImmediate(() => void runInProcess(job));
    return;
  }
  await agentRunQueue(connection).add(QUEUE_NAME, job, {
    attempts: 2,
    backoff: { type: 'fixed', delay: 5000 },
    removeOnComplete: 100,
  });
}

export function startAgentRunner(handler: AgentRunHandler): void {
  const connection = getRedis();
  if (!connection) {
    inProcessHandler = handler;
    return;
  }
  const worker = new Worker<AgentRunJob>(QUEUE_NAME, async (job) => handler(job.data), { connection, concurrency: 2 });
  worker.on('failed', (job, err) => logger.error({ err, jobId: job?.id, data: job?.data }, 'agent-run job failed'));
}

export interface SmsJob {
  notificationId: string;
}

export interface JobAttempt {
  attempt: number;
  maxAttempts: number;
}

export class PermanentJobError extends Error {}

type SmsHandler = (job: SmsJob, attempt: JobAttempt) => Promise<void>;

const SMS_QUEUE_NAME = 'notify-sms';
export const SMS_MAX_ATTEMPTS = 4;
export const smsRetry = { baseDelayMs: 5000 };

let smsQueue: Queue<SmsJob> | undefined;
let inProcessSmsHandler: SmsHandler | undefined;

function notifySmsQueue(connection: Redis): Queue<SmsJob> {
  smsQueue ??= new Queue<SmsJob>(SMS_QUEUE_NAME, { connection });
  return smsQueue;
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function runSmsInProcess(job: SmsJob): Promise<void> {
  if (!inProcessSmsHandler) {
    logger.error({ job }, 'notify-sms job enqueued before startSmsWorker was called');
    return;
  }
  for (let attempt = 1; attempt <= SMS_MAX_ATTEMPTS; attempt += 1) {
    try {
      await inProcessSmsHandler(job, { attempt, maxAttempts: SMS_MAX_ATTEMPTS });
      return;
    } catch (err) {
      if (err instanceof PermanentJobError || attempt === SMS_MAX_ATTEMPTS) {
        logger.error({ err, job }, 'notify-sms job failed');
        return;
      }
      await wait(smsRetry.baseDelayMs * 2 ** (attempt - 1));
    }
  }
}

export async function enqueueSms(job: SmsJob): Promise<void> {
  const connection = getRedis();
  if (!connection) {
    setImmediate(() => void runSmsInProcess(job));
    return;
  }
  await notifySmsQueue(connection).add(SMS_QUEUE_NAME, job, {
    jobId: job.notificationId,
    attempts: SMS_MAX_ATTEMPTS,
    backoff: { type: 'exponential', delay: smsRetry.baseDelayMs },
    removeOnComplete: 100,
  });
}

export function startSmsWorker(handler: SmsHandler): void {
  const connection = getRedis();
  if (!connection) {
    inProcessSmsHandler = handler;
    return;
  }
  const worker = new Worker<SmsJob>(
    SMS_QUEUE_NAME,
    async (job) => {
      try {
        await handler(job.data, { attempt: job.attemptsMade + 1, maxAttempts: job.opts.attempts ?? SMS_MAX_ATTEMPTS });
      } catch (err) {
        if (err instanceof PermanentJobError) throw new UnrecoverableError(err.message);
        throw err;
      }
    },
    { connection, concurrency: 4 },
  );
  worker.on('failed', (job, err) => logger.error({ err, jobId: job?.id }, 'notify-sms job failed'));
}

const HEAL_QUEUE_NAME = 'heal-watch';

let healTimer: NodeJS.Timeout | undefined;
let healRunning = false;

async function tickOnce(handler: () => Promise<unknown>): Promise<void> {
  if (healRunning) return;
  healRunning = true;
  try {
    await handler();
  } catch (err) {
    logger.error({ err }, 'heal-watch tick failed');
  } finally {
    healRunning = false;
  }
}

/**
 * Runs the auto-heal watcher every `intervalSec`. With REDIS_URL it is a BullMQ repeat job (one tick per interval across
 * every API process); without it, an in-process interval. A tick that is still going when the next is due is skipped.
 */
export async function startHealWatcher(handler: () => Promise<unknown>, intervalSec: number): Promise<void> {
  const connection = getRedis();
  if (!connection) {
    if (healTimer) clearInterval(healTimer);
    healTimer = setInterval(() => void tickOnce(handler), intervalSec * 1000);
    healTimer.unref();
    return;
  }
  const healQueue = new Queue(HEAL_QUEUE_NAME, { connection });
  await healQueue.upsertJobScheduler('heal-watch-every', { every: intervalSec * 1000 }, { name: HEAL_QUEUE_NAME, opts: { removeOnComplete: 10, removeOnFail: 50 } });
  const worker = new Worker(HEAL_QUEUE_NAME, async () => tickOnce(handler), { connection, concurrency: 1 });
  worker.on('failed', (job, err) => logger.error({ err, jobId: job?.id }, 'heal-watch job failed'));
}

export function stopHealWatcher(): void {
  if (healTimer) clearInterval(healTimer);
  healTimer = undefined;
}
