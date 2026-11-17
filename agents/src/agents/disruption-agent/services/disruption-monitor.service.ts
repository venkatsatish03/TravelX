/**
 * Proactive Disruption Monitoring Service.
 * Implements BullMQ + Redis background queues with graceful in-memory timer fallback.
 */

import { ConnectionOptions, Queue, Worker } from 'bullmq';
import { getLogger } from '../../../core/logger.js';
import { redisManager } from '../../../database/redis.js';
import { flightDataProvider } from '../providers/flight-data.provider.js';
import { trainTransportProvider } from '../providers/train-transport.provider.js';
import {
  monitoringRepository,
  MonitoringRepository,
} from '../repositories/monitoring.repository.js';
import { MonitoredJourney } from '../types.js';
import { DelayCalculator } from '../utils/delay-calculator.js';
import {
  disruptionNotificationService,
  DisruptionNotificationService,
} from './notification.service.js';

const logger = getLogger('DisruptionMonitorService');

export class DisruptionMonitorService {
  private queue: Queue | null = null;
  private worker: Worker | null = null;
  private inMemoryTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly repo: MonitoringRepository = monitoringRepository,
    private readonly notificationService: DisruptionNotificationService = disruptionNotificationService,
  ) {
    this.initializeQueue();
  }

  private initializeQueue(): void {
    if (redisManager.isConnected()) {
      try {
        const client = redisManager.getClient();
        if (client) {
          this.queue = new Queue('journey-disruption-monitoring', {
            connection: client as unknown as ConnectionOptions,
          });

          this.worker = new Worker(
            'journey-disruption-monitoring',
            async job => {
              const { monitorId } = job.data as { monitorId: string };
              await this.checkSingleMonitor(monitorId);
            },
            { connection: client as unknown as ConnectionOptions },
          );

          logger.info('BullMQ disruption monitoring queue initialized with Redis.');
          return;
        }
      } catch (err) {
        logger.warn(`Failed to initialize BullMQ: ${(err as Error).message}`);
      }
    }

    // In-memory fallback ticker every 60 seconds
    logger.info('Starting in-memory fallback ticker for disruption monitoring.');
    this.inMemoryTimer = setInterval(() => {
      this.checkAllActiveMonitors().catch(err => {
        logger.debug(`Error during in-memory monitor cycle: ${(err as Error).message}`);
      });
    }, 60000);

    if (typeof this.inMemoryTimer.unref === 'function') {
      this.inMemoryTimer.unref();
    }
  }

  async startMonitoring(params: {
    userId: string;
    transportType: 'flight' | 'train' | 'bus' | 'itinerary';
    identifier: string;
    date?: string;
    origin?: string;
    destination?: string;
    checkIntervalMinutes?: number;
    itineraryId?: string;
  }): Promise<MonitoredJourney> {
    const normIdentifier = params.identifier.trim().toUpperCase();
    const interval = params.checkIntervalMinutes ?? 30;

    // Deduplication policy: if an existing monitor exists for (userId, transportType, identifier, date),
    // update and reactivate it to ACTIVE rather than creating duplicate records
    const existing = await this.repo.findByUserAndIdentifier(
      params.userId,
      params.transportType,
      normIdentifier,
      params.date,
    );

    if (existing) {
      existing.status = 'ACTIVE';
      existing.checkIntervalMinutes = interval;
      if (params.origin) existing.origin = params.origin;
      if (params.destination) existing.destination = params.destination;
      if (params.itineraryId) existing.itineraryId = params.itineraryId;
      if (params.date) existing.date = params.date;
      existing.expiresAt = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
      await this.repo.save(existing);
      await this.checkSingleMonitor(existing.monitorId);
      return existing;
    }

    const monitorId = `MON-${params.transportType.toUpperCase()}-${normIdentifier}-${Date.now()}`;
    const journey: MonitoredJourney = {
      monitorId,
      userId: params.userId,
      itineraryId: params.itineraryId,
      transportType: params.transportType,
      identifier: normIdentifier,
      date: params.date,
      origin: params.origin,
      destination: params.destination,
      status: 'ACTIVE',
      checkIntervalMinutes: interval,
      alertsDispatchedCount: 0,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 48 * 3600 * 1000).toISOString(),
    };

    await this.repo.save(journey);
    await this.checkSingleMonitor(monitorId);
    return journey;
  }

  async stopMonitoring(monitorId: string): Promise<boolean> {
    const journey = await this.repo.findById(monitorId);
    if (!journey) return false;

    journey.status = 'CANCELLED';
    await this.repo.save(journey);
    return true;
  }

  async getMonitor(monitorId: string): Promise<MonitoredJourney | null> {
    return this.repo.findById(monitorId);
  }

  async listMonitors(
    userId?: string,
    page = 1,
    limit = 20,
    status?: string,
  ): Promise<{ items: MonitoredJourney[]; total: number }> {
    return this.repo.list(userId, page, limit, status);
  }

  async checkSingleMonitor(monitorId: string): Promise<void> {
    const journey = await this.repo.findById(monitorId);
    if (!journey || journey.status !== 'ACTIVE') return;

    // Check expiration
    if (new Date(journey.expiresAt).getTime() < Date.now()) {
      journey.status = 'COMPLETED';
      await this.repo.save(journey);
      return;
    }

    const nowIso = new Date().toISOString();
    journey.lastCheckedAt = nowIso;

    let currentStatus = journey.lastKnownStatus ?? 'ON_TIME';
    let currentDelay = journey.lastKnownDelayMinutes ?? 0;
    let changeDetected = false;

    if (journey.transportType === 'flight') {
      const flight = await flightDataProvider.lookupFlight(journey.identifier, journey.date);
      if (flight.scheduledDeparture && (flight.actualDeparture || flight.estimatedDeparture)) {
        currentDelay = DelayCalculator.calculateDelayMinutes(
          flight.scheduledDeparture,
          flight.actualDeparture || flight.estimatedDeparture || undefined,
        );
      }
      currentStatus = flight.status;

      if (
        currentStatus !== journey.lastKnownStatus ||
        Math.abs(currentDelay - (journey.lastKnownDelayMinutes ?? 0)) >= 15
      ) {
        changeDetected = true;
      }
    } else if (journey.transportType === 'train' || journey.transportType === 'bus') {
      const transit = await trainTransportProvider.lookupTransport(
        journey.identifier,
        journey.transportType as 'train' | 'bus',
        journey.origin,
        journey.destination,
      );
      currentStatus = transit.status;
      currentDelay = transit.delayMinutes ?? 0;

      if (
        currentStatus !== journey.lastKnownStatus ||
        Math.abs(currentDelay - (journey.lastKnownDelayMinutes ?? 0)) >= 10
      ) {
        changeDetected = true;
      }
    }

    journey.lastKnownStatus = currentStatus;
    journey.lastKnownDelayMinutes = currentDelay;

    if (
      changeDetected &&
      (currentStatus === 'DELAYED' || currentStatus === 'CANCELLED' || currentDelay >= 30)
    ) {
      journey.alertsDispatchedCount += 1;
      const urgency =
        currentStatus === 'CANCELLED' ? 'critical' : currentDelay >= 60 ? 'high' : 'medium';

      await this.notificationService.dispatchDisruptionAlert({
        id: `ALERT-${journey.monitorId}-${Date.now()}`,
        userId: journey.userId,
        monitorId: journey.monitorId,
        whatChanged: `${journey.transportType.toUpperCase()} ${journey.identifier} status changed to ${currentStatus} (${currentDelay} min delay).`,
        affectedPart: `${journey.transportType} ${journey.identifier}`,
        urgency,
        whatShouldTravelerDo:
          currentStatus === 'CANCELLED'
            ? 'Contact operating carrier desk or request agent rebooking assistance.'
            : 'Check gate displays and monitor connection times.',
        availableAlternativesSummary:
          'Backup routes and alternative flights ready in Disruption Recovery tab.',
        dispatchedAt: nowIso,
        channels: ['push'],
      });
    }

    await this.repo.save(journey);
  }

  async checkAllActiveMonitors(): Promise<void> {
    const active = await this.repo.findActive();
    for (const monitor of active) {
      await this.checkSingleMonitor(monitor.monitorId);
    }
  }

  destroy(): void {
    if (this.inMemoryTimer) {
      clearInterval(this.inMemoryTimer);
      this.inMemoryTimer = null;
    }
    if (this.worker) {
      this.worker.close().catch(() => {});
    }
    if (this.queue) {
      this.queue.close().catch(() => {});
    }
  }
}

export const disruptionMonitorService = new DisruptionMonitorService();
