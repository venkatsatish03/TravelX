import { describe, it, expect, beforeEach } from 'vitest';
import { repositoryContainer, RepositoryContainer } from '../../src/data/container/container.js';
import { ITripRepository } from '../../src/data/interfaces/trip-repository.interface.js';
import { ITrip } from '../../src/data/models/trip.types.js';
import { OwnershipError, ValidationError } from '../../src/shared/errors/agent.error.js';

describe('JSON-Backed Repositories & Dependency Injection Container', () => {
  beforeEach(() => {
    repositoryContainer.resetAll();
  });

  const authUser1 = {
    userId: 'usr_test_nizampet_01',
    email: 'venkat.reddy@journey-test.com',
    role: 'TRAVELER' as const,
    consentedScopes: [],
    timezone: 'Asia/Kolkata',
    preferredCurrency: 'INR'
  };

  const authUser2 = {
    userId: 'usr_test_family_02',
    email: 'priya.sharma@journey-test.com',
    role: 'TRAVELER' as const,
    consentedScopes: [],
    timezone: 'Asia/Kolkata',
    preferredCurrency: 'INR'
  };

  const adminAuth = {
    userId: 'usr_test_admin_04',
    email: 'admin@journey-platform.com',
    role: 'ADMIN' as const,
    consentedScopes: ['*'],
    timezone: 'UTC',
    preferredCurrency: 'INR'
  };

  it('loads test data from JSON fixtures for travelers and destinations', async () => {
    const traveler = await repositoryContainer.travelerRepository.getById('usr_test_nizampet_01');
    expect(traveler).not.toBeNull();
    expect(traveler?.name).toBe('Venkat Reddy');
    expect(traveler?.profile.dietaryRestrictions).toContain('VEGETARIAN');

    const destination = await repositoryContainer.destinationRepository.getById('dst_chennai_in');
    expect(destination).not.toBeNull();
    expect(destination?.name).toBe('Chennai');
    expect(destination?.advisoryLevel).toBe('LEVEL_1_NORMAL');
    expect(destination?.tags).toContain('DIPLOMATIC');
  });

  it('queries places with dietary and accessibility filtering', async () => {
    const places = await repositoryContainer.placeRepository.search({
      destinationId: 'dst_chennai_in',
      dietaryRestrictions: ['VEGETARIAN']
    });

    expect(places.length).toBeGreaterThan(0);
    const saravanaBhavan = places.find((p) => p.placeId === 'plc_saravana_bhavan_anna_salai');
    expect(saravanaBhavan).toBeDefined();
    expect(saravanaBhavan?.category).toBe('FOOD');
    expect(saravanaBhavan?.dietaryCompatibility).toContain('VEGETARIAN');
  });

  it('enforces multi-user isolation on trip access', async () => {
    // User 1 accesses their own trip -> Succeeds
    const trip1 = await repositoryContainer.tripRepository.getById('trp_nizampet_chennai_visa_01', {
      authContext: authUser1
    });
    expect(trip1).not.toBeNull();
    expect(trip1?.userId).toBe('usr_test_nizampet_01');

    // User 2 attempts to access User 1's trip -> Fails with OwnershipError
    await expect(
      repositoryContainer.tripRepository.getById('trp_nizampet_chennai_visa_01', {
        authContext: authUser2
      })
    ).rejects.toThrow(OwnershipError);

    // Admin attempts to access User 1's trip -> Succeeds (Admin bypass)
    const adminTripAccess = await repositoryContainer.tripRepository.getById('trp_nizampet_chennai_visa_01', {
      authContext: adminAuth
    });
    expect(adminTripAccess).not.toBeNull();
  });

  it('filters trips by user in listByUser', async () => {
    const user1Trips = await repositoryContainer.tripRepository.listByUser('usr_test_nizampet_01', {
      authContext: authUser1
    });
    expect(user1Trips.length).toBeGreaterThan(0);
    expect(user1Trips.every((t) => t.userId === 'usr_test_nizampet_01')).toBe(true);
  });

  it('supports dependency injection and overriding repository implementations', async () => {
    const mockTripRepo: ITripRepository = {
      async getById(tripId: string) {
        return {
          tripId,
          userId: 'usr_mock_01',
          title: 'Injected Mock Trip',
          status: 'PLANNING',
          origin: { address: 'Mock Origin' },
          destination: { name: 'Mock Destination', countryCode: 'IN' },
          dateRange: { startDate: '2026-11-20', endDate: '2026-11-25' },
          party: { adults: 1, children: 0, elderly: 0 },
          constraints: { currency: 'INR', dietaryRestrictions: [], mobilityNeeds: [], preferredTransitModes: [], avoidTransitModes: [] },
          participantUserIds: ['usr_mock_01']
        } as ITrip;
      },
      async listByUser() {
        return [];
      },
      async save(trip: ITrip) {
        return trip;
      }
    };

    const customContainer = new RepositoryContainer({
      tripRepository: mockTripRepo
    });

    const trip = await customContainer.tripRepository.getById('test_injected');
    expect(trip?.title).toBe('Injected Mock Trip');
    expect(trip?.userId).toBe('usr_mock_01');

    // Default container remains unaffected
    const defaultTrip = await repositoryContainer.tripRepository.getById('trp_nizampet_chennai_visa_01');
    expect(defaultTrip?.title).toContain('US Visa Consular Appointment');
  });

  it('handles budget and expenses calculation correctly', async () => {
    const budget = await repositoryContainer.budgetRepository.getByTripId('trp_nizampet_chennai_visa_01');
    expect(budget).not.toBeNull();
    expect(budget?.totalBudgetLimit).toBe(15000);

    const expenses = await repositoryContainer.expenseRepository.listByTripId('trp_nizampet_chennai_visa_01');
    expect(expenses.length).toBeGreaterThan(0);
    const totalCommitted = expenses
      .filter((e) => e.state === 'COMMITTED_BOOKING' || e.state === 'SETTLED_EXPENSE')
      .reduce((sum, e) => sum + e.baseAmount, 0);

    expect(totalCommitted).toBe(8050); // 3200 (flight) + 4500 (hotel) + 350 (food)
  });

  it('prevents ownership hijacking when updating existing records', async () => {
    const existingTrip = await repositoryContainer.tripRepository.getById('trp_nizampet_chennai_visa_01');
    expect(existingTrip).not.toBeNull();

    // Attacker attempts to change trip owner to usr_attacker
    const hijackedTrip: ITrip = {
      ...existingTrip!,
      userId: 'usr_attacker'
    };

    await expect(
      repositoryContainer.tripRepository.save(hijackedTrip)
    ).rejects.toThrow(OwnershipError);
  });

  it('enforces that admin bypass requires explicit wildcard or admin:access scope', async () => {
    // Admin user without admin:access scope
    const unscopedAdmin = {
      userId: 'usr_admin_unscoped',
      email: 'admin_no_scope@journey-test.com',
      role: 'ADMIN' as const,
      consentedScopes: ['USER_READ'],
      timezone: 'UTC',
      preferredCurrency: 'INR'
    };

    await expect(
      repositoryContainer.tripRepository.getById('trp_nizampet_chennai_visa_01', {
        authContext: unscopedAdmin
      })
    ).rejects.toThrow(OwnershipError);
  });

  it('validates entity schema on save and rejects malformed records', async () => {
    const malformedTrip = {
      tripId: 'trp_malformed_01',
      userId: 'usr_test_nizampet_01',
      title: 'Missing dates and party',
      status: 'INVALID_STATUS'
    } as unknown as ITrip;

    await expect(
      repositoryContainer.tripRepository.save(malformedTrip)
    ).rejects.toThrow(ValidationError);
  });
});

