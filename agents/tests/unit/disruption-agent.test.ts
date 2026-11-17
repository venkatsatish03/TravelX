/**
 * Unit Test Suite for Disruption Agent and all core domain services.
 */

import { describe, expect, it } from 'vitest';
import { DisruptionAgent } from '../../src/agents/disruption-agent/agent.js';
import { alternativeRouteService } from '../../src/agents/disruption-agent/services/alternative-route.service.js';
import { connectionRiskService } from '../../src/agents/disruption-agent/services/connection-risk.service.js';
import { disruptionMonitorService } from '../../src/agents/disruption-agent/services/disruption-monitor.service.js';
import { flightMonitorService } from '../../src/agents/disruption-agent/services/flight-monitor.service.js';
import { itineraryImpactService } from '../../src/agents/disruption-agent/services/itinerary-impact.service.js';
import { disruptionNotificationService } from '../../src/agents/disruption-agent/services/notification.service.js';
import { recoveryAssistantService } from '../../src/agents/disruption-agent/services/recovery-assistant.service.js';
import { strikeMonitorService } from '../../src/agents/disruption-agent/services/strike-monitor.service.js';
import { trainMonitorService } from '../../src/agents/disruption-agent/services/train-monitor.service.js';
import { weatherDisruptionService } from '../../src/agents/disruption-agent/services/weather-disruption.service.js';
import { Itinerary } from '../../src/agents/disruption-agent/types.js';
import { DelayCalculator } from '../../src/agents/disruption-agent/utils/delay-calculator.js';
import { SourceValidator } from '../../src/agents/disruption-agent/utils/source-validator.js';
import { AgentExecutionStatus } from '../../src/config/constants.js';
import { createInitialState } from '../../src/orchestration/state.js';

describe('Disruption Agent — Unit Test Suite', () => {
  // ==========================================
  // 1. Flight Monitoring
  // ==========================================
  describe('Flight Monitoring Service', () => {
    it('should normalize flight number and return structured flight status', async () => {
      const flight = await flightMonitorService.lookupFlight('NH 880');
      expect(flight).toBeDefined();
      expect(flight.flightNumber).toBe('NH880');
      expect(flight.airline).toContain('All Nippon Airways');
      expect(flight.sourceMetadata).toBeDefined();
      expect(['live', 'cached', 'unavailable']).toContain(flight.sourceMetadata.status);
    });

    it('should calculate delay in minutes correctly when actual differs from scheduled', () => {
      const scheduled = '2026-11-10T10:00:00.000Z';
      const actual = '2026-11-10T11:45:00.000Z';
      const delay = DelayCalculator.calculateDelayMinutes(scheduled, actual);
      expect(delay).toBe(105);
    });

    it('should return 0 delay when actual is on time or missing', () => {
      const scheduled = '2026-11-10T10:00:00.000Z';
      expect(DelayCalculator.calculateDelayMinutes(scheduled, scheduled)).toBe(0);
      expect(DelayCalculator.calculateDelayMinutes(scheduled, undefined)).toBe(0);
    });

    it('should query airport adverse weather via AviationWeather METAR', async () => {
      const metar = await flightMonitorService.checkAirportAdverseWeather('HND');
      if (metar) {
        expect(metar.airportIcao).toBeDefined();
        expect(metar.flightCategory).toBeDefined();
      }
    });
  });

  // ==========================================
  // 2. Train & Public Transit Monitoring
  // ==========================================
  describe('Train & Transit Monitoring Service', () => {
    it('should identify Indian Railways trains by 5-digit number and return operator metadata', async () => {
      const train = await trainMonitorService.lookupTransport('12951', 'train');
      expect(train.serviceId).toBe('12951');
      expect(train.operator).toContain('Indian Railways');
      expect(train.routeName).toContain('Rajdhani Express');
      expect(train.sourceMetadata.status).toBe('unavailable');
      expect(train.status).toBe('UNKNOWN');
      expect(train.delayMinutes).toBeNull();
      expect(train.platformOrTrack).toBeUndefined();
    });

    it('should identify international high-speed rail like Shinkansen', async () => {
      const transit = await trainMonitorService.lookupTransport('Shinkansen Nozomi 24', 'train');
      expect(transit.operator).toContain('JR');
      expect(transit.sourceMetadata.provider).toContain('JR Transit');
      expect(transit.status).toBe('UNKNOWN');
      expect(transit.delayMinutes).toBeNull();
    });

    it('should return structured unavailable status for unknown transit line without throwing', async () => {
      const transit = await trainMonitorService.lookupTransport('BUS-UNKNOWN-999', 'bus');
      expect(transit.status).toBe('UNKNOWN');
      expect(transit.delayMinutes).toBeNull();
      expect(transit.sourceMetadata.status).toBe('unavailable');
    });
  });

  // ==========================================
  // 3. Weather & Natural Disaster Disruptions
  // ==========================================
  describe('Weather Disruption Service', () => {
    it('should retrieve weather disruptions for configured destination', async () => {
      const disruptions = await weatherDisruptionService.getWeatherForLocation('Tokyo');
      expect(Array.isArray(disruptions)).toBe(true);
      if (disruptions.length > 0) {
        expect(disruptions[0].location).toContain('Tokyo');
        expect(disruptions[0].sourceMetadata.provider).toBe('OpenWeatherMap API');
      }
    });

    it('should query severe weather and seismic emergency alerts', async () => {
      const alerts = await weatherDisruptionService.getSevereWeatherAndEmergencyAlerts({
        airportCode: 'HND',
        minMagnitude: 6.0,
      });
      expect(Array.isArray(alerts)).toBe(true);
      for (const alert of alerts) {
        expect(alert.severity).toBeDefined();
        expect(alert.category).toBeDefined();
      }
    });

    it('should distinguish weather observation from confirmed transport disruption', () => {
      const metadata = SourceValidator.createMetadata({
        provider: 'OpenWeatherMap',
        status: 'live',
      });
      expect(metadata.status).toBe('live');
      expect(metadata.confidence).toBeGreaterThan(0.8);
    });
  });

  // ==========================================
  // 4. Strike & Operational Notices
  // ==========================================
  describe('Strike & Operational Disruption Service', () => {
    it('should query operational advisories matching region', async () => {
      const notices = await strikeMonitorService.getOperationalDisruptions('Paris');
      expect(Array.isArray(notices)).toBe(true);
      expect(notices.length).toBeGreaterThan(0);
      expect(notices[0].disruptionType).toBe('operational_restriction');
      expect(notices[0].affectedLocation).toContain('Paris');
    });
  });

  // ==========================================
  // 5. Connection & Missed Connection Risk
  // ==========================================
  describe('Connection Risk Evaluation Service', () => {
    it('should classify comfortable connection as LOW risk', () => {
      const inbound = {
        segmentId: 'seg-1',
        type: 'flight' as const,
        title: 'Flight A',
        scheduledStart: '2026-11-10T08:00:00Z',
        scheduledEnd: '2026-11-10T10:00:00Z',
        origin: 'HND',
        destination: 'KIX',
      };
      const outbound = {
        segmentId: 'seg-2',
        type: 'flight' as const,
        title: 'Flight B',
        scheduledStart: '2026-11-10T12:30:00Z',
        scheduledEnd: '2026-11-10T14:30:00Z',
        minimumConnectionTimeMinutes: 60,
      };

      const risk = connectionRiskService.evaluateConnection({
        inboundSegment: inbound,
        outboundSegment: outbound,
        inboundDelayMinutes: 0,
      });

      expect(risk.riskLevel).toBe('LOW');
      expect(risk.availableConnectionMinutes).toBe(150);
      expect(risk.isMissed).toBe(false);
    });

    it('should classify tight connection with terminal change as HIGH risk', () => {
      const inbound = {
        segmentId: 'seg-1',
        type: 'flight' as const,
        title: 'Flight A',
        scheduledStart: '2026-11-10T08:00:00Z',
        scheduledEnd: '2026-11-10T10:00:00Z',
        terminal: 'Terminal 1',
      };
      const outbound = {
        segmentId: 'seg-2',
        type: 'flight' as const,
        title: 'Flight B',
        scheduledStart: '2026-11-10T11:15:00Z',
        scheduledEnd: '2026-11-10T13:00:00Z',
        terminal: 'Terminal 3',
        minimumConnectionTimeMinutes: 60,
      };

      const risk = connectionRiskService.evaluateConnection({
        inboundSegment: inbound,
        outboundSegment: outbound,
        inboundDelayMinutes: 10,
      });

      // Available: 75 - 10 = 65m. Required with terminal change: 60 + 20 = 80m
      expect(risk.riskLevel).toBe('HIGH');
      expect(risk.terminalChange).toBe(true);
      expect(risk.reasons.some(r => r.includes('Minimum Connection Time'))).toBe(true);
    });

    it('should classify negative connection window as CRITICAL / Missed connection', () => {
      const inbound = {
        segmentId: 'seg-1',
        type: 'flight' as const,
        title: 'Flight A',
        scheduledStart: '2026-11-10T08:00:00Z',
        scheduledEnd: '2026-11-10T10:00:00Z',
      };
      const outbound = {
        segmentId: 'seg-2',
        type: 'flight' as const,
        title: 'Flight B',
        scheduledStart: '2026-11-10T11:00:00Z',
        scheduledEnd: '2026-11-10T13:00:00Z',
        ticketType: 'separate_ticket' as const,
      };

      const risk = connectionRiskService.evaluateConnection({
        inboundSegment: inbound,
        outboundSegment: outbound,
        inboundDelayMinutes: 90,
      });

      expect(risk.riskLevel).toBe('CRITICAL');
      expect(risk.isMissed).toBe(true);
      expect(risk.reasons.some(r => r.includes('Separate tickets'))).toBe(true);
    });
  });

  // ==========================================
  // 6. Itinerary Cascading Impact Analysis
  // ==========================================
  describe('Itinerary Cascading Impact Analysis', () => {
    const testItinerary: Itinerary = {
      itineraryId: 'itin-tokyo-osaka',
      userId: 'user-42',
      title: 'Tokyo to Osaka Trip',
      segments: [
        {
          segmentId: 'seg-flt-1',
          type: 'flight',
          title: 'Flight HYD -> HND',
          identifier: 'AI306',
          origin: 'HYD',
          destination: 'HND',
          scheduledStart: '2026-11-10T02:00:00Z',
          scheduledEnd: '2026-11-10T10:00:00Z',
          terminal: 'T3',
        },
        {
          segmentId: 'seg-flt-2',
          type: 'flight',
          title: 'Flight HND -> ITM',
          identifier: 'NH035',
          origin: 'HND',
          destination: 'ITM',
          scheduledStart: '2026-11-10T12:30:00Z',
          scheduledEnd: '2026-11-10T13:45:00Z',
          terminal: 'T2',
          minimumConnectionTimeMinutes: 70,
        },
        {
          segmentId: 'seg-trf-3',
          type: 'transfer',
          title: 'Itami Airport Shuttle to Hotel',
          scheduledStart: '2026-11-10T14:15:00Z',
          scheduledEnd: '2026-11-10T15:00:00Z',
          minimumConnectionTimeMinutes: 20,
        },
        {
          segmentId: 'seg-htl-4',
          type: 'hotel',
          title: 'Hotel Gracery Osaka Namba',
          scheduledStart: '2026-11-10T15:00:00Z',
          scheduledEnd: '2026-11-11T11:00:00Z',
          checkInDeadline: '2026-11-10T17:00:00Z',
        },
      ],
    };

    it('should report no disruptions for normal on-time itinerary', async () => {
      const impact = await itineraryImpactService.analyzeItinerary(testItinerary);
      expect(impact.hasDisruptions).toBe(false);
      expect(impact.missedConnections.length).toBe(0);
      expect(impact.overallUrgency).toBe('low');
    });

    it('should detect cascading consequences when primary inbound flight is delayed 90 minutes', async () => {
      const knownDelays = {
        'seg-flt-1': { delayMinutes: 90, reason: 'Air traffic congestion' },
      };

      const impact = await itineraryImpactService.analyzeItinerary(testItinerary, knownDelays);

      expect(impact.hasDisruptions).toBe(true);
      expect(impact.disruptedSegments).toContain('seg-flt-1');
      expect(impact.missedConnections.length).toBeGreaterThan(0);
      expect(['high', 'critical']).toContain(impact.overallUrgency);

      // Transfer impact verified
      expect(impact.transferImpact).toBeDefined();
      expect(impact.cascadeConsequences.length).toBeGreaterThan(1);
    });

    it('should detect cancelled flight and formulate critical urgency', async () => {
      const knownDelays = {
        'seg-flt-2': { delayMinutes: 0, isCancelled: true, reason: 'Technical maintenance' },
      };

      const impact = await itineraryImpactService.analyzeItinerary(testItinerary, knownDelays);
      expect(impact.hasDisruptions).toBe(true);
      expect(impact.overallUrgency).toBe('critical');
      expect(impact.cascadeConsequences.some(c => c.includes('CANCELLED'))).toBe(true);
    });
  });

  // ==========================================
  // 7. Alternative Recommendations Engine
  // ==========================================
  describe('Alternative Recommendations Engine', () => {
    it('should return multimodal alternatives comparing time, cost, reliability for near-term dates', async () => {
      const result = await alternativeRouteService.findAlternatives({
        origin: 'Tokyo',
        destination: 'Osaka',
        urgency: 'critical',
      });

      expect(result.alternatives.length).toBeGreaterThanOrEqual(2);

      const flightOpt = result.alternatives.find(a => a.type === 'flight');
      const trainOpt = result.alternatives.find(a => a.type === 'train');

      expect(flightOpt).toBeDefined();
      expect(trainOpt).toBeDefined();

      // Guardrail verification: never claim verified available without provider, never pre-authorize
      expect(flightOpt?.verifiedAvailability).toBe(false);
      expect(flightOpt?.bookingAuthorized).toBe(false);
      expect(flightOpt?.identifier).toBeUndefined();
      expect(trainOpt?.identifier).toBeUndefined();
    });

    it('should return unavailable for dates in distant future beyond provider schedule feeds', async () => {
      const result = await alternativeRouteService.findAlternatives({
        origin: 'Tokyo',
        destination: 'Osaka',
        departureDate: '2026-12-15',
      });

      expect(result.providerStatus).toBe('unavailable');
      expect(result.alternatives.length).toBe(0);
      expect(result.message).toContain(
        'Connected transit providers cannot supply future schedules',
      );
    });
  });

  // ==========================================
  // 8. Proactive Monitoring & Smart Notifications
  // ==========================================
  describe('Proactive Monitoring & Smart Notifications', () => {
    it('should deduplicate startMonitoring calls for same user, transport type, and identifier', async () => {
      const first = await disruptionMonitorService.startMonitoring({
        userId: 'test-user-dedup',
        transportType: 'flight',
        identifier: 'JL123',
        origin: 'HND',
        destination: 'ITM',
        checkIntervalMinutes: 15,
      });

      const second = await disruptionMonitorService.startMonitoring({
        userId: 'test-user-dedup',
        transportType: 'flight',
        identifier: 'JL123',
        origin: 'HND',
        destination: 'ITM',
        checkIntervalMinutes: 30,
      });

      expect(first.monitorId).toBe(second.monitorId);
      expect(second.status).toBe('ACTIVE');
      expect(second.checkIntervalMinutes).toBe(30);
    });

    it('should start monitoring a flight and support cancellation', async () => {
      const monitor = await disruptionMonitorService.startMonitoring({
        userId: 'test-user-123',
        transportType: 'flight',
        identifier: 'JL123',
        origin: 'HND',
        destination: 'ITM',
        checkIntervalMinutes: 15,
      });

      expect(monitor.monitorId).toBeDefined();
      expect(monitor.status).toBe('ACTIVE');

      const retrieved = await disruptionMonitorService.getMonitor(monitor.monitorId);
      expect(retrieved?.identifier).toBe('JL123');

      const stopped = await disruptionMonitorService.stopMonitoring(monitor.monitorId);
      expect(stopped).toBe(true);

      const afterStop = await disruptionMonitorService.getMonitor(monitor.monitorId);
      expect(afterStop?.status).toBe('CANCELLED');
    });

    it('should dispatch structured 5-point notification and suppress duplicates', async () => {
      const alert = {
        id: 'NOTIF-1',
        userId: 'user-77',
        whatChanged: 'Flight NH880 delayed by 45 mins',
        affectedPart: 'Flight NH880 Tokyo -> Osaka',
        urgency: 'medium' as const,
        whatShouldTravelerDo: 'Proceed directly to Gate 62 upon arrival',
        availableAlternativesSummary: 'Next flight NH037 at 14:00',
        dispatchedAt: new Date().toISOString(),
        channels: ['push' as const],
      };

      const firstSent = await disruptionNotificationService.dispatchDisruptionAlert(alert);
      expect(firstSent).toBe(true);

      // Duplicate alert with same signature should be safely suppressed
      const secondSent = await disruptionNotificationService.dispatchDisruptionAlert(alert);
      expect(secondSent).toBe(false);
    });
  });

  // ==========================================
  // 9. Recovery Assistant
  // ==========================================
  describe('Disruption Recovery Assistant', () => {
    it('should generate step-by-step recovery plan with user approval required', async () => {
      const plan = await recoveryAssistantService.createRecoveryPlan({
        userGoal: 'My connecting flight was cancelled. I need to reach Osaka tonight.',
        userLocation: 'Tokyo',
        authorizeBooking: false,
      });

      expect(plan.recoveryId).toBeDefined();
      expect(plan.steps.length).toBeGreaterThanOrEqual(3);
      expect(plan.recommendedOptions.length).toBeGreaterThan(0);
      expect(plan.requiresUserApproval).toBe(true);
      expect(plan.authorizationGranted).toBe(false);
      expect(plan.consequencesExplanation).toBeDefined();
    });
  });

  // ==========================================
  // 10. Agent Execution & Orchestration
  // ==========================================
  describe('DisruptionAgent Execution', () => {
    it('should execute flight disruption query and return SUCCESS', async () => {
      const agent = new DisruptionAgent();
      const state = createInitialState('user-1', 'sess-1', 'Is flight NH880 delayed?');
      state.intent = 'flight_disruption';

      const response = await agent.execute(state);
      expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
      expect(response.agentName).toBe('disruption_agent');
      expect(response.result).toBeDefined();
      expect(response.sources.length).toBeGreaterThan(0);
    });

    it('should execute weather disruption query and return observations', async () => {
      const agent = new DisruptionAgent();
      const state = createInitialState('user-1', 'sess-1', 'Severe weather warning for Tokyo');
      state.intent = 'weather_disruption';
      state.tripContext = { destination: 'Tokyo' };

      const response = await agent.execute(state);
      expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
      expect(response.result).toBeDefined();
    });

    it('should execute train disruption query and return status', async () => {
      const agent = new DisruptionAgent();
      const state = createInitialState('user-1', 'sess-1', 'Track train 12951');
      state.intent = 'train_disruption';
      state.tripContext = { trainNumber: '12951' };

      const response = await agent.execute(state);
      expect(response.status).toBe(AgentExecutionStatus.SUCCESS);
      expect(response.result).toBeDefined();
    });
  });
});
