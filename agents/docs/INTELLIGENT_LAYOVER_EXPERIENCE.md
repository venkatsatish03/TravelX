# INTELLIGENT MULTIMODAL LAYOVER EXPERIENCE
## TAVIRA — INTELLIGENT TRAVEL COMPANION & PLANNER — ARCHITECTURE & SPECIFICATION

> **Critical Architecture Rule:** Zero 14th agent created. This entire capability is engineered by extending the existing 13 autonomous travel agents (`booking_agent`, `safety_agent`, `local_discovery_agent`, `itinerary_agent`, `personalization_agent`, `disruption_agent`, `travel_companion_agent`), their tools, shared Zod contracts, and React frontend components.

---

## 1. Executive Summary & Capabilities

Modern multi-leg travel often forces travelers into long, stressful, or unproductive layovers across airports, central railway junctions, ferry terminals, and intermodal connection points. The **Intelligent Multimodal Layover Experience** transforms dead transit time into structured, safe, and enriching travel experiences.

### Key Capabilities
1. **Multimodal Journey Ingestion:**
   - Evaluates multi-segment itineraries across flights, trains, intercity buses, ferries, and mixed transit (e.g. Flight to Train at Delhi or Tokyo).
2. **Deterministic Connection Buffer Engine:**
   - Computes realistic minimum operational buffers: terminal transfers, security checkpoints, international immigration/customs, baggage re-check (self-transfers), and boarding gate closure lead times.
3. **Usable Free Time Formula:**
   $$\text{Usable Free Time} = \text{Scheduled Layover} - (\text{Transfer} + \text{Security} + \text{Immigration} + \text{Baggage} + \text{Boarding})$$
4. **Safety & Regulatory Feasibility Gate:**
   - Determines whether a traveler can safely leave the hub concourse (`SAFE_TO_EXPLORE`, `CAUTION`, `STAY_NEAR_HUB`, `DO_NOT_LEAVE_HUB`).
   - Assesses international transit visa exemptions, border clearances, and calculates a strict return-to-hub deadline (`returnToHubBy`).
5. **Grounded OpenStreetMap Place Discovery:**
   - Discovers real physical venues (zero mock places, zero fake ratings) categorized into:
     - **Dietary Dining:** Vegetarian, Vegan, Halal, Indian, Gluten-Free.
     - **Emergency & Medical:** Strictly distinguishes 24/7 Emergency Departments / Trauma Centers from Outpatient Clinics and Pharmacies.
     - **Sights & Attractions:** Verified museums and monuments within transit reach.
     - **Hub Facilities:** In-terminal quiet lounges, sleeping pods, showers, and luggage storage.
6. **Chronological Layover Timeline:**
   - Step-by-step itinerary detailing arrival deboarding, transit to venues, meal breaks, return transit, and departure security clearance.

---

## 2. Multi-Agent Collaboration Matrix (Zero 14th Agent)

The Intelligent Multimodal Layover Experience is orchestrated across 7 existing agents:

| Existing Agent | Functional Layover Responsibility | Data Sources / Providers |
|---|---|---|
| **Booking Agent** (`booking_agent`) | Parses multi-segment journeys, identifies connections, detects hub types, terminal changes, and self-transfers. | SerpApi Google Flights, Amadeus, Search Provider |
| **Safety Agent** (`safety_agent`) | Evaluates border control, visa exemptions, crime risk around hubs, and enforces feasibility thresholds. | UK FCDO, MEA India, US State Dept, Consular Rules |
| **Local Discovery Agent** (`local_discovery_agent`) | Queries live OpenStreetMap Overpass & Nominatim for dining, attractions, and medical facilities. | OpenStreetMap Overpass API, Nominatim |
| **Itinerary Agent** (`itinerary_agent`) | Generates chronological day plans with arrival buffers, excursion times, and `returnToHubBy` deadlines. | OSRM Routing Engine, Travel Pace Engine |
| **Personalization Agent** (`personalization_agent`) | Injects traveler dietary rules (veg, halal), walking tolerance, and pace without stereotyping. | Traveler Profile DNA, In-Memory Context |
| **Disruption Agent** (`disruption_agent`) | Detects incoming flight delays, airport congestion, and warns when buffers become critical. | NOAA METAR Weather, Open-Meteo Alerts |
| **Travel Companion** (`travel_companion_agent`) | Advises on concourse navigation, transit card rules (e.g. Suica, Oyster), and local tipping customs. | Consular Etiquette DB, Transit Feeds |

---

## 3. Operational Buffer Standards & Formulas

| Transit Condition | Transfer Buffer | Security Buffer | Immigration Buffer | Baggage Buffer | Boarding Buffer | Total Min Buffer |
|---|---|---|---|---|---|---|
| **Domestic Flight (Same Terminal)** | 15 min | 40 min | 0 min | 0 min | 30 min | **85 min** |
| **Domestic Flight (Terminal Change)** | 35 min | 40 min | 0 min | 0 min | 30 min | **105 min** |
| **International Flight (Arrival)** | 20 min | 60 min | 45 min | 0 min | 30 min | **155 min** |
| **International Self-Transfer** | 35 min | 60 min | 45 min | 45 min | 30 min | **215 min** |
| **Train to Train (Same Station)** | 10 min | 10 min | 0 min | 0 min | 15 min | **35 min** |
| **Train to Train (Station Change)** | 60 min | 15 min | 0 min | 0 min | 15 min | **90 min** |
| **Intermodal (Flight &rarr; Train)** | 90 min | 20 min | 0 min | 0 min | 15 min | **125 min** |

### Feasibility Status Thresholds
- **`SAFE_TO_EXPLORE`**: Usable free time $\ge 210$ minutes ($3.5$ hours), low risk, entry/visa permitted. Safe for city center excursions and leisurely dining.
- **`CAUTION`**: Usable free time between $120$ and $210$ minutes ($2$ to $3.5$ hours). Brief excursions within 3–5 km or on direct rail links permitted.
- **`STAY_NEAR_HUB`**: Usable free time between $45$ and $120$ minutes. Traveler must remain in or immediately adjacent to the hub concourse.
- **`DO_NOT_LEAVE_HUB`**: Usable free time $\le 45$ minutes, or international transit without visa waiver, or extreme tight connection risk. Traveler must proceed directly to departure gate.

---

## 4. Grounded Medical Distinction & Ethics

To protect traveler health, the Layover Discovery engine enforces strict medical facility classification based on verified OpenStreetMap tags:

1. **`EMERGENCY_DEPT` / `HOSPITAL`:**
   - Tagged `amenity=hospital` with `emergency=yes`.
   - 24/7 full-capability trauma and emergency medical care. Includes emergency direct dial phone.
2. **`CLINIC`:**
   - Tagged `amenity=clinic` or `amenity=doctors`.
   - Walk-in outpatient care, routine illness treatment, minor injuries. Not for life-threatening trauma.
3. **`PHARMACY`:**
   - Tagged `amenity=pharmacy`.
   - Prescription dispensing and OTC travel medications.

---

## 5. API Specification

### Endpoint: `POST /api/v1/layover/detect`
**Request:**
```json
{
  "journeySegments": [
    {
      "segmentId": "leg-1",
      "transportMode": "FLIGHT",
      "operator": "IndiGo",
      "serviceNumber": "6E 501",
      "origin": { "name": "BLR", "code": "BLR" },
      "destination": { "name": "BOM", "code": "BOM", "terminal": "T1" },
      "departureTime": "2026-11-20T08:00:00Z",
      "arrivalTime": "2026-11-20T09:40:00Z",
      "durationMinutes": 100
    },
    {
      "segmentId": "leg-2",
      "transportMode": "FLIGHT",
      "operator": "IndiGo",
      "serviceNumber": "6E 502",
      "origin": { "name": "BOM", "code": "BOM", "terminal": "T2" },
      "destination": { "name": "DEL", "code": "DEL" },
      "departureTime": "2026-11-20T14:40:00Z",
      "arrivalTime": "2026-11-20T17:00:00Z",
      "durationMinutes": 140
    }
  ]
}
```

**Response (HTTP 200):**
Returns `totalConnections: 1`, buffer breakdown (`totalBufferMinutes: 105`), `usableFreeTimeMinutes: 195`, `riskLevel: "MEDIUM"`, and risk factors `["TERMINAL_CHANGE"]`.

### Endpoint: `POST /api/v1/layover/plan`
**Request:**
Includes `journeySegments` and optional `userPreferencesOverride` (`dietary: ["Vegetarian"]`, `budget: "MODERATE"`).

**Response (HTTP 200):**
Returns full `LayoverExperienceResponse` conforming to Zod schema, including `connection`, `safety`, `recommendations` (`food`, `medical`, `attractions`, `facilities`), `itinerary` (`items`, `returnToHubBy`), and `appliedPreferences`.

---

## 6. Frontend User Experience (Tavira Design System)

The frontend integrates the Layover Experience into `BookingCenterPage.tsx` via `LayoverExperienceModal.tsx`:
- **Trigger:** Flights returned by Google Flights (SerpApi) featuring 1 or more layovers display an interactive **"⏱️ Plan Layover"** action button.
- **Visual Palette:**
  - Teal Foundation: `colors.bg` (`#0E2A2F`), `colors.surface` (`#16393F`), `colors.surface2` (`#1D4A50`)
  - Cream & Sand Typography: `colors.cream` (`#F6EFE3`), `colors.sand` (`#EADFCB`)
  - Accent Action: `colors.marigold` (`#F4B23E`)
  - Feasibility Indicators: Mint (`#7ED8B9`) for Safe, Coral (`#FF8B72`) for Caution / Do Not Leave
- **Interactive Tabs:**
  - **Chronological Plan:** Timeline showing arrival buffer &rarr; activity/lounge &rarr; meal &rarr; return transit &rarr; boarding.
  - **Dietary Dining:** OSM-grounded restaurants with dietary tags (Vegetarian, Halal).
  - **Medical & Emergency:** Badged hospital emergency departments vs outpatient clinics.
  - **Hub Amenities:** Sleeping pods, luggage storage, and transit lounges.

