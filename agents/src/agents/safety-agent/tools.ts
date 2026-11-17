import { destinationSafetyService } from './services/destination-safety.service.js';
import { emergencyContactsService } from './services/emergency-contacts.service.js';
import { scamIntelligenceService } from './services/scam-intelligence.service.js';
import { SafetyInput, SafetyOutput } from './schemas.js';
import { EmergencyContact, ScamReport } from './types.js';

export async function assessDestinationSafetyTool(
  input: SafetyInput,
  userId?: string,
): Promise<SafetyOutput> {
  return await destinationSafetyService.assessDestination(input, userId);
}

export async function getEmergencyContactsTool(
  country: string,
  city?: string,
  nationality?: string,
): Promise<{ contacts: EmergencyContact[]; immediateActionNotice?: string }> {
  return await emergencyContactsService.getContactsForDestination(country, city, nationality);
}

export async function getTouristScamsTool(country: string, city?: string): Promise<ScamReport[]> {
  return await scamIntelligenceService.getScamsForDestination(country, city);
}
