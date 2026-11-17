# JOURNEY AI Engine — API Contracts

## Base URLs

- REST Base URL: `http://localhost:8000`
- API v1 Prefix: `http://localhost:8000/api/v1`
- WebSocket Base URL: `ws://localhost:8000/api/v1`

---

## 1. Diagnostics & Health

### `GET /health`
Liveness probe to confirm that the server process is responsive.

**Response (200 OK):**
```json
{
  "status": "ok",
  "appName": "journey-ai-engine",
  "environment": "development",
  "timestamp": "2026-11-09T12:00:00.000Z"
}
```

### `GET /ready`
Readiness probe inspecting databases (MongoDB, Redis) and external provider health.

**Response (200 OK / 503 Service Unavailable):**
```json
{
  "status": "ready",
  "appName": "journey-ai-engine",
  "environment": "development",
  "timestamp": "2026-11-09T12:00:00.000Z",
  "dependencies": {
    "mongodb": {
      "status": "connected",
      "database": "journey"
    },
    "redis": {
      "status": "connected"
    }
  },
  "providers": {
    "gemini": { "status": "unconfigured" },
    "maps": { "status": "unconfigured" },
    "weather": { "status": "unconfigured" },
    "government_advisories": { "status": "unconfigured" },
    "transport": { "status": "unconfigured" },
    "translation": { "status": "unconfigured" },
    "notifications": { "status": "unconfigured" }
  }
}
```

---

## 2. Agent Management & Execution

### `GET /api/v1/agents`
Lists metadata for all six registered specialized agents.

**Response (200 OK):**
```json
{
  "totalAgents": 6,
  "agents": [
    {
      "agentName": "safety_agent",
      "description": "Assesses destination safety, government advisories, and emergency services.",
      "supportedIntents": ["safety_inquiry", "emergency_assistance", "health_advisory"],
      "isAvailable": true,
      "inputSchemaName": "SafetyAgentInput",
      "outputSchemaName": "SafetyAgentOutput"
    }
  ]
}
```

### `GET /api/v1/agents/health`
Health and readiness inspection for all registered agents.

**Response (200 OK):**
```json
{
  "status": "scaffold_active",
  "totalAgents": 6,
  "agents": {
    "safety_agent": {
      "agentName": "safety_agent",
      "status": "not_implemented",
      "description": "Assesses destination safety, government advisories, and emergency services.",
      "supportedIntents": ["safety_inquiry", "emergency_assistance", "health_advisory"],
      "runtime": "typescript_scaffold"
    }
  }
}
```

### `POST /api/v1/agents/execute`
Executes a user query through the LangGraph agent orchestration workflow.

**Request Body:**
```json
{
  "userId": "usr_123",
  "sessionId": "sess_456",
  "query": "Is Madrid safe to walk around tonight?",
  "targetAgent": null,
  "userContext": {
    "city": "Madrid",
    "preferredLanguage": "en"
  },
  "tripContext": {}
}
```

**Response (200 OK):**
```json
{
  "userId": "usr_123",
  "sessionId": "sess_456",
  "intent": "safety_inquiry",
  "targetAgent": "safety_agent",
  "targetAgents": ["safety_agent"],
  "executedAgents": ["safety_agent"],
  "executionMode": "single",
  "executionStatus": "success",
  "agentOutputs": {
    "safety_agent": {
      "agentName": "safety_agent",
      "status": "success",
      "result": {
        "agentName": "safety_agent",
        "destination": {
          "country": "Spain",
          "city": "Madrid"
        },
        "overallRisk": {
          "level": "MODERATE",
          "confidence": "high",
          "explanation": "Exercise Increased Caution: Multiple official sources indicate moderate risks primarily related to opportunistic street crime in tourist areas."
        },
        "governmentAdvisories": [
          {
            "sourceCountry": "US",
            "sourceName": "US Department of State — Bureau of Consular Affairs",
            "advisoryLevel": "Level 2: Exercise Increased Caution",
            "summary": "Exercise increased caution in Spain due to terrorism and street crime in tourist areas.",
            "isOfficial": true,
            "isStale": false
          }
        ],
        "emergencyContacts": [
          {
            "type": "police",
            "name": "Policía Nacional",
            "number": "091",
            "isOfficial": true
          }
        ],
        "scamWarnings": [
          {
            "scamName": "Distraction Pickpocketing (Spill / Bird Poop / Map Assistance)",
            "howItOperates": "Accomplice distracts while thief steals valuables in crowded tourist plazas.",
            "warningSigns": ["Unexpected liquid sprayed on jacket", "Strangers invading personal space"]
          }
        ],
        "recommendations": [
          "Be alert in crowded areas such as Puerta del Sol and Gran Vía.",
          "Keep travel documents and primary funds in hotel safes; carry photocopies or digital backups."
        ],
        "sources": [
          "US Department of State — Bureau of Consular Affairs: https://travel.state.gov/content/travel/en/traveladvisories/traveladvisories/spain-travel-advisory.html"
        ],
        "limitations": []
      },
      "confidence": 0.95,
      "sources": [
        "US Department of State — Bureau of Consular Affairs: https://travel.state.gov/content/travel/en/traveladvisories/traveladvisories/spain-travel-advisory.html"
      ],
      "warnings": [],
      "requiresUserAction": false
    }
  },
  "finalResponse": "Safe travel advisory for Madrid, Spain...",
  "errors": []
}
```

---

## 3. Real-Time Multimodal Voice Sessions

### `POST /api/v1/voice/sessions`
Initializes a new conversational voice session.

**Request Body:**
```json
{
  "userId": "usr_123",
  "language": "en-US",
  "voiceName": "Puck"
}
```

**Response (201 Created):**
```json
{
  "sessionId": "voice_sess_a1b2c3d4e5f6",
  "userId": "usr_123",
  "status": "active",
  "createdAt": "2026-11-09T12:00:00.000Z",
  "lastActiveAt": "2026-11-09T12:00:00.000Z",
  "turnCount": 0,
  "language": "en-US",
  "metadata": {
    "voiceName": "Puck"
  }
}
```

### `GET /api/v1/voice/sessions/:sessionId`
Retrieves state for an active voice session.

### `DELETE /api/v1/voice/sessions/:sessionId`
Closes and cleans up an active voice session.

### `WebSocket /api/v1/voice/ws/:sessionId`
Duplex streaming endpoint for real-time 16-bit linear PCM mono audio packets.

---

## 4. Travel Safety API Endpoints (Phase 4)

### `POST /api/v1/safety/assess`
Performs a comprehensive, multi-source destination safety assessment across government advisories, neighborhood risks, tourist scams, and verified emergency contacts.

#### Request Contract & Normalization Rules:
- **`destination`**: Required. Supports either:
  1. **Canonical String**: A non-empty location string (e.g., `"Paris, France"`, `"Tokyo, Japan"`).
  2. **Structured Destination Object**: Validated against `StructuredDestinationSchema`:
     ```json
     {
       "country": "France",
       "city": "Paris",
       "area": "Montmartre"
     }
     ```
     At least one of `city`, `country`, `area`, or `name` must be provided. The API boundary normalizes structured objects into a canonical destination string (e.g. `"Paris, Montmartre, France"`) and populates `country`, `city`, and `area` if not already provided at the root level.
- **`travelerProfile.travelMode`**: Optional.
  - **Canonical Enum Values**: `"public_transit"`, `"walking"`, `"rental_car"`, `"rideshare"`.
  - **Backward-Compatibility Alias**: `"public_transport"` is automatically normalized to `"public_transit"`.

#### Example 1: Canonical String Request
```json
{
  "destination": "Paris, France",
  "country": "France",
  "city": "Paris",
  "area": "Montmartre",
  "timeOfDay": "night",
  "checkAdvisories": true,
  "travelerProfile": {
    "travelerType": "solo",
    "hasChildren": false,
    "nationality": "US",
    "plannedNightTravel": true,
    "travelMode": "public_transit"
  }
}
```

#### Example 2: Structured Destination Object & Alias Request
```json
{
  "destination": {
    "country": "France",
    "city": "Paris",
    "area": "Montmartre"
  },
  "timeOfDay": "night",
  "travelerProfile": {
    "travelerType": "solo",
    "travelMode": "public_transport"
  }
}
```

#### Successful Response (200 OK):
```json
{
  "status": "success",
  "data": {
    "agentName": "safety_agent",
    "assessmentId": "65e8a1f8b7e2c91a4f001234",
    "status": "success",
    "destination": {
      "country": "France",
      "city": "Paris",
      "area": "Montmartre"
    },
    "overallRisk": {
      "level": "MODERATE",
      "confidence": "high",
      "explanation": "Exercise Increased Caution: Multiple official sources indicate elevated vigilance due to terrorism advisories and persistent tourist-targeted pickpocketing."
    },
    "governmentAdvisories": [
      {
        "sourceCountry": "US",
        "sourceName": "US Department of State — Bureau of Consular Affairs",
        "destinationCountry": "France",
        "advisoryLevel": "Level 2: Exercise Increased Caution",
        "summary": "Exercise increased caution in France due to terrorism and civil unrest.",
        "detailsUrl": "https://travel.state.gov/content/travel/en/traveladvisories/traveladvisories/france-travel-advisory.html",
        "publishedAt": "2026-01-15T00:00:00.000Z",
        "updatedAt": "2026-01-15T00:00:00.000Z",
        "isOfficial": true,
        "isStale": false
      }
    ],
    "neighborhoodAssessments": [
      {
        "areaName": "Montmartre",
        "city": "Paris",
        "country": "France",
        "riskLevel": "MODERATE",
        "knownHazards": [
          "Aggressive street vendors and bracelet/string scam rings on the Sacré-Cœur steps.",
          "Pickpocketing syndicates operating around Anvers and Abbesses metro stations."
        ],
        "dayVsNightDifferences": "During daylight hours, the primary risk is non-violent distraction theft. At night, quiet unlit alleys on the north side of the hill carry increased mugging risk.",
        "saferCorridors": [
          "Use the Montmartre funicular instead of crowded pedestrian stairs.",
          "Stay along Rue des Abbesses and Rue Lepic for populated, well-lit nighttime transit."
        ]
      }
    ],
    "emergencyContacts": [
      {
        "type": "police",
        "name": "Police Secours",
        "number": "17",
        "isOfficial": true,
        "verifiedAt": "2026-01-01T00:00:00.000Z",
        "notes": "Emergency police dispatch across France"
      },
      {
        "type": "helpline",
        "name": "European Emergency Number",
        "number": "112",
        "isOfficial": true,
        "verifiedAt": "2026-01-01T00:00:00.000Z",
        "notes": "Multilingual general emergency line accessible free of charge from any mobile phone"
      }
    ],
    "scamWarnings": [
      {
        "scamName": "Petition / Fake Charity Clipboard Scam",
        "howItOperates": "Perpetrators approach asking for petition signatures while accomplices pickpocket valuables.",
        "warningSigns": ["Unsolicited individuals waving clipboards near Eiffel Tower, Louvre, or Montmartre"],
        "typicalLocations": ["Eiffel Tower grounds", "Sacré-Cœur steps"],
        "preventionSteps": ["Maintain a firm 'Non, merci' and walk away without slowing down."],
        "victimActionSteps": ["File a complaint at the nearest Commissariat de Police or online via pre-plainte-en-ligne.gouv.fr."],
        "sources": ["Paris Prefecture de Police Tourist Guide"]
      }
    ],
    "recommendations": [
      "Keep digital and physical copies of passport and vital documents separate from originals.",
      "Stay in well-lit, populated thoroughfares during nighttime travel.",
      "Pre-load offline emergency contacts: Police 17, European Emergency 112.",
      "Public Transit Precaution: Stand away from subway platform edges and maintain physical hand contact with zipped bags during door opening and closing."
    ],
    "sources": [
      "US Department of State — Bureau of Consular Affairs: https://travel.state.gov/content/travel/en/traveladvisories/traveladvisories/france-travel-advisory.html",
      "Paris Prefecture de Police Tourist Guide"
    ],
    "limitations": [],
    "lastCheckedAt": "2026-11-09T12:00:00.000Z"
  }
}
```

#### Validation Error Response (400 Bad Request):
When an invalid request payload is sent, the API returns a structured validation error with field-specific diagnostics:
```json
{
  "error": "Validation failed",
  "code": "VALIDATION_ERROR",
  "message": "Invalid request body provided for safety assessment",
  "details": {
    "formErrors": [],
    "fieldErrors": {
      "destination": [
        "Destination must be a non-empty string or a structured object with at least one of: city, country, area, name"
      ],
      "travelerProfile": [
        "Invalid travel mode. Allowed values: 'public_transit' (or 'public_transport'), 'walking', 'rental_car', 'rideshare'"
      ]
    }
  },
  "fieldErrors": [
    {
      "field": "destination",
      "message": "Destination must be a non-empty string or a structured object with at least one of: city, country, area, name",
      "code": "invalid_union"
    },
    {
      "field": "travelerProfile.travelMode",
      "message": "Invalid travel mode. Allowed values: 'public_transit' (or 'public_transport'), 'walking', 'rental_car', 'rideshare'",
      "code": "custom"
    }
  ],
  "timestamp": "2026-11-09T12:00:00.000Z"
}
```
```json
{
  "status": "success",
  "data": {
    "agentName": "safety_agent",
    "assessmentId": "65e8a1f8b7e2c91a4f001234",
    "status": "success",
    "destination": {
      "country": "France",
      "city": "Paris",
      "area": "Montmartre"
    },
    "overallRisk": {
      "level": "MODERATE",
      "confidence": "high",
      "explanation": "Exercise Increased Caution: Multiple official sources indicate elevated vigilance due to terrorism advisories and persistent tourist-targeted pickpocketing."
    },
    "governmentAdvisories": [
      {
        "sourceCountry": "US",
        "sourceName": "US Department of State — Bureau of Consular Affairs",
        "destinationCountry": "France",
        "advisoryLevel": "Level 2: Exercise Increased Caution",
        "summary": "Exercise increased caution in France due to terrorism and civil unrest.",
        "detailsUrl": "https://travel.state.gov/content/travel/en/traveladvisories/traveladvisories/france-travel-advisory.html",
        "publishedAt": "2026-01-15T00:00:00.000Z",
        "updatedAt": "2026-01-15T00:00:00.000Z",
        "isOfficial": true,
        "isStale": false
      }
    ],
    "neighborhoodAssessments": [
      {
        "areaName": "Montmartre",
        "city": "Paris",
        "country": "France",
        "riskLevel": "MODERATE",
        "knownHazards": [
          "Aggressive street vendors and bracelet/string scam rings on the Sacré-Cœur steps.",
          "Pickpocketing syndicates operating around Anvers and Abbesses metro stations."
        ],
        "dayVsNightDifferences": "During daylight hours, the primary risk is non-violent distraction theft. At night, quiet unlit alleys on the north side of the hill carry increased mugging risk.",
        "saferCorridors": [
          "Use the Montmartre funicular instead of crowded pedestrian stairs.",
          "Stay along Rue des Abbesses and Rue Lepic for populated, well-lit nighttime transit."
        ]
      }
    ],
    "emergencyContacts": [
      {
        "type": "police",
        "name": "Police Secours",
        "number": "17",
        "isOfficial": true,
        "verifiedAt": "2026-01-01T00:00:00.000Z",
        "notes": "Emergency police dispatch across France"
      },
      {
        "type": "helpline",
        "name": "European Emergency Number",
        "number": "112",
        "isOfficial": true,
        "verifiedAt": "2026-01-01T00:00:00.000Z",
        "notes": "Multilingual general emergency line accessible free of charge from any mobile phone"
      }
    ],
    "scamWarnings": [
      {
        "scamName": "Petition / Fake Charity Clipboard Scam",
        "howItOperates": "Perpetrators approach asking for petition signatures while accomplices pickpocket valuables.",
        "warningSigns": ["Unsolicited individuals waving clipboards near Eiffel Tower, Louvre, or Montmartre"],
        "typicalLocations": ["Eiffel Tower grounds", "Sacré-Cœur steps"],
        "preventionSteps": ["Maintain a firm 'Non, merci' and walk away without slowing down."],
        "victimActionSteps": ["File a complaint at the nearest Commissariat de Police or online via pre-plainte-en-ligne.gouv.fr."],
        "sources": ["Paris Prefecture de Police Tourist Guide"]
      }
    ],
    "recommendations": [
      "Keep digital and physical copies of passport and vital documents separate from originals.",
      "Stay in well-lit, populated thoroughfares during nighttime travel.",
      "Pre-load offline emergency contacts: Police 17, European Emergency 112."
    ],
    "sources": [
      "US Department of State — Bureau of Consular Affairs: https://travel.state.gov/content/travel/en/traveladvisories/traveladvisories/france-travel-advisory.html",
      "Paris Prefecture de Police Tourist Guide"
    ],
    "limitations": [],
    "lastCheckedAt": "2026-11-09T12:00:00.000Z"
  }
}
```

### `GET /api/v1/safety/advisories?country=:country`
Retrieves verified government travel advisories from all registered official authorities for a specified country.

**Query Parameters:**
- `country` (string, required): e.g. `France`, `Japan`, `Germany`.

**Response (200 OK):**
```json
{
  "status": "success",
  "data": {
    "destinationCountry": "France",
    "totalAdvisories": 4,
    "advisories": [
      {
        "sourceCountry": "US",
        "sourceName": "US Department of State — Bureau of Consular Affairs",
        "advisoryLevel": "Level 2: Exercise Increased Caution",
        "summary": "Exercise increased caution in France due to terrorism and civil unrest.",
        "detailsUrl": "https://travel.state.gov/content/travel/en/traveladvisories/traveladvisories/france-travel-advisory.html",
        "isOfficial": true,
        "isStale": false
      }
    ],
    "conflicts": [],
    "staleSources": [],
    "failedProviders": []
  }
}
```

### `GET /api/v1/safety/emergency-contacts?country=:country&city=:city&nationality=:nationality`
Retrieves verified, official emergency service numbers and embassy contacts.

**Query Parameters:**
- `country` (string, required): e.g. `Japan`.
- `city` (string, optional): e.g. `Tokyo`.
- `nationality` (string, optional): e.g. `US`, `IN`, `GB`.

**Response (200 OK):**
```json
{
  "status": "success",
  "data": {
    "country": "Japan",
    "city": "Tokyo",
    "totalContacts": 3,
    "contacts": [
      {
        "type": "police",
        "name": "Japan Police Emergency (Keisatsu)",
        "number": "110",
        "isOfficial": true,
        "verifiedAt": "2026-01-01T00:00:00.000Z",
        "notes": "English-speaking operators available in major prefectures"
      },
      {
        "type": "ambulance",
        "name": "Ambulance & Fire Emergency (Shobou)",
        "number": "119",
        "isOfficial": true,
        "verifiedAt": "2026-01-01T00:00:00.000Z",
        "notes": "Emergency medical dispatch"
      }
    ],
    "immediateActionNotice": null
  }
}
```
