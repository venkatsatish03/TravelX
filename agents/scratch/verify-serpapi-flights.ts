import dotenv from 'dotenv';
dotenv.config();

import { serpApiFlightSearchProvider } from '../src/integrations/transport/serpapi-flight-search.provider.js';

async function main() {
  console.log('=== SERPAPI GOOGLE FLIGHTS VERIFICATION ===\n');

  const isConfigured = serpApiFlightSearchProvider.isConfigured();
  console.log(`1. Provider Configured: ${isConfigured ? 'YES (Key Loaded)' : 'NO (NOT_CONFIGURED)'}`);

  const searchRequest = {
    origin: 'HYD',
    destination: 'DEL',
    departureDate: '2026-12-15',
    tripType: 'ONE_WAY' as const,
    adults: 1,
    cabinClass: 'ECONOMY' as const,
    currency: 'INR',
    nonStop: true,
  };

  console.log('2. Executing Search:', JSON.stringify(searchRequest, null, 2));
  console.log('---');

  try {
    const res = await serpApiFlightSearchProvider.searchFlights(searchRequest);

    console.log(`3. Search Outcome:`);
    console.log(`   - Success: ${res.success}`);
    console.log(`   - Provider: ${res.provider}`);
    console.log(`   - Search Status: ${res.searchStatus}`);
    console.log(`   - Booking Status: ${res.bookingStatus}`);
    console.log(`   - Total Flights Found: ${res.totalResults}`);

    if (res.priceInsights) {
      console.log(`   - Lowest Price: ₹${res.priceInsights.lowestPrice?.toLocaleString('en-IN')}`);
      console.log(`   - Price Level: ${res.priceInsights.priceLevel}`);
    }

    if (res.warnings && res.warnings.length > 0) {
      console.log(`   - Warnings:`);
      res.warnings.forEach((w) => console.log(`     • ${w}`));
    }

    if (res.flights && res.flights.length > 0) {
      console.log(`\n4. Sample Flight Results (${Math.min(3, res.flights.length)} of ${res.flights.length}):`);
      res.flights.slice(0, 3).forEach((flt, idx) => {
        console.log(`   [Flight #${idx + 1}]`);
        console.log(`     • Airline: ${flt.airline.name} (${flt.flightNumber || 'N/A'})`);
        console.log(`     • Route: ${flt.departure.airportCode} (${flt.departure.time}) ➔ ${flt.arrival.airportCode} (${flt.arrival.time})`);
        console.log(`     • Duration: ${flt.duration.formatted} | Stops: ${flt.stops}`);
        console.log(`     • Price: ${flt.price.formatted} (${flt.priceStatus})`);
        console.log(`     • Booking Link: ${flt.bookingUrl ? 'Available (Google Flights Handoff)' : 'None'}`);
        console.log(`     • Carbon: ${flt.carbonEmissions ? `${flt.carbonEmissions.differencePercent}% route diff` : 'N/A'}`);
      });
    }

    console.log('\n=== VERIFICATION FINISHED SUCCESSFULLY ===');
  } catch (err: any) {
    console.error('Execution Error:', err?.message || err);
  }
}

main();

