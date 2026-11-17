# STAGE-LEVEL REPLANNING & HISTORICAL IMMUTABILITY

> **Tavira — Intelligent Travel Companion & Planner** — Multi-Agent Travel Intelligence Platform

---

## 1. Overview & Core Invariant

Stage-level replanning allows travelers to modify or remove an individual stage (e.g. switch to a cheaper transport option, choose train over flight, or cancel an event) without regenerating the entire trip from scratch.

> **CRITICAL INVARIANT — STRICT HISTORICAL IMMUTABILITY:**
> For any replan targeting stage index `targetIdx`:
> **All stages from `0` to `targetIdx - 1` MUST REMAIN ENTIRELY UNTOUCHED.**
> Their identifiers, timestamps, selected transport options, locations, and costs are frozen and verified by deep structural equality assertion before the new version is persisted.

---

## 2. Replan Actions

```mermaid
flowchart TD
    A[Replan Request: stageId, action, hint] --> B[Retrieve Base Journey]
    B --> C[Locate targetIdx]
    C --> D[Snapshot Stages 0..targetIdx-1]
    D --> E{Action}
    E -->|ALTERNATIVE| F[Find Alternative Option / Mode / Stay]
    E -->|REMOVE| G[Delete Stage & Bridge Transport]
    F --> H[Shift Downstream Timestamps & Buffers]
    G --> H
    H --> I[Re-number Monotonic Sequences 1..N]
    I --> J{Assert Immutability 0..targetIdx-1}
    J -->|Pass| K[Increment Version: N -> N+1]
    J -->|Fail| L[Abort with CRITICAL_IMMUTABILITY_VIOLATION]
    K --> M[Persist New Version in MongoDB & Memory]
```

### Action A: `ALTERNATIVE`
- **Transport**: Selects alternative carrier, timing, or mode (e.g. flight &rarr; train or economy &rarr; direct).
- **Overnight Stay**: Selects an alternative hotel or boutique accommodation matching traveler's hint.
- **Event**: Re-evaluates schedule or venue notes.
- **Timing Delta**: Calculates duration variance and shifts downstream stage departure times to maintain realistic connection buffers.

### Action B: `REMOVE`
- **Event Stage**: Removes the event and seamlessly bridges transport:
  - If previous transport was Origin &rarr; Event, and next transport was Event &rarr; Destination, computes direct transit from Origin &rarr; Destination.
- **Overnight Stage**: Removes unnecessary overnight buffer when traveler wants a same-day turnaround.

---

## 3. Auditing & Version Metadata (`ReplanMetadata`)

Every replan produces an audit record:
```json
{
  "journeyId": "jrn_1794637202236_btm93",
  "previousVersion": 1,
  "newVersion": 2,
  "targetStageId": "stg_3_sin_kul",
  "action": "ALTERNATIVE",
  "hint": "prefer train or road route",
  "preservedStageIds": ["stg_1_hyd_sin", "stg_2_event_sin"],
  "modifiedStageIds": ["stg_3_sin_kul", "stg_4_event_kul"],
  "removedStageIds": [],
  "immutabilityVerified": true,
  "reason": "prefer train or road route",
  "timestamp": "2026-11-14T06:20:02.246Z"
}
```
All historical versions (`v1`, `v2`, `v3`...) are preserved in MongoDB and queryable via `/api/v1/journeys/:journeyId/versions`.

