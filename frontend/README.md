# 🌍 Tavira — Intelligent Travel Companion & Planner

Tavira is a modern, minimalist mobile travel companion built with **React Native** and **Expo**. It combines AI-driven trip planning, live group GPS tracking, an interactive visited-places world map, smart turn-by-turn journey directions, a comprehensive travel wallet, and a Reddit-style travel community.

---

## 🎨 Design Philosophy & Aesthetic

Tavira follows a clean, minimalist design aesthetic:
- **Warm Cream**: A calm, organic background canvas that reduces eye strain and provides a premium look.
- **Crisp White**: Elevated card surfaces, search inputs, and modal sheets with subtle hairline borders.
- **Chocolate Light Brown**: Refined primary brand accent for active tabs, journey lines, and action buttons.
- **Deep Dark Brown**: Satisfying tactile feedback when buttons and interactive pills are pressed.
- **Espresso Charcoal Typography**: High-contrast, legible headings and metadata built with Bricolage Grotesque and Manrope.

---

## ✨ Key Features

### 1. 🗺️ Interactive World & Travel Maps
- **Visited Places Pinpointing**: Pinpoints visited global destinations with custom pulsing markers and flag badges.
- **Full World Zoom Out**: Wide-angle map projection allowing zoom-out to view the entire globe.
- **Map Capture & Share**: Export high-resolution snapshots of your visited destinations and share directly across social channels or messaging apps.
- **Turn-by-Turn Journey Polyline**: Visualizes the active travel route connecting your origin, transit stops, and final destinations.

### 2. 📡 Live Group & Family GPS Tracking
- **Real-Time Member Location**: Live tracking of group and family members on an interactive map.
- **Status & Battery Metrics**: Displays live battery levels, online/offline status, safety state, and dynamic distance calculations.
- **Member Management**: Add new travel companions via phone/invite code and easily remove members with a single tap.
- **Live SOS Alerting**: Quick-access emergency broadcast to all circle members.

### 3. 💬 Reddit-Style Travel Community
- **Channel Categorization**: Dedicated travel sub-communities such as `t/SoloTravel`, `t/BudgetTrips`, `t/HiddenGems`, `t/FoodJourneys`, and `t/TravelHacks`.
- **Engagement Mechanics**: Upvoting, saving posts, commenting threads, author badge levels, and destination tagging.
- **Minimalist Discussion Cards**: Clean white surface cards with subtle hairline borders, clear typography, and inline destination tags.

### 4. 🧭 "My Journey" & Smart Direction Sequencer
- **Real-Time Turn-by-Turn Guidance**: Contextual steps synchronizing flight, train, taxi, and walking legs with your actual booking timeline.
- **Live Departure Countdown**: Real-time counter for upcoming flights and trains.
- **Platform & Gate Intelligence**: Highlights live terminal, gate, coach, and seat numbers directly in the journey cards.

### 5. 👝 All-in-One Travel Wallet
- **Tickets & Boarding Passes**: Digital boarding passes for flights and trains with simulated barcode/QR verification.
- **Booking Vouchers**: Hotel reservations and airport chauffeur cab confirmations.
- **Identity Cards & Visas**: Secure local storage for verified Aadhaar cards, Driving Licenses, and Multi-Entry Tourist E-Visas.

### 6. 🎙️ AI Voice & Natural Language Trip Planner
- **Natural Language Input**: Speak or type your trip ideas (e.g., *"Plan a 4-day weekend trip to Goa on a ₹15,000 budget"*).
- **Socket.IO Execution**: Connects to the Tavira Fastify backend for live agent progress streaming (`agent.execution.updated`).
- **Offline Demo Fallback**: Works offline out-of-the-box with comprehensive demo trips (Chennai visa trip and Araku weekend).

---

## 🚀 Quick Start

### Prerequisites
- [Node.js](https://nodejs.org/) (v18 or later recommended)
- [Expo Go](https://expo.dev/go) app installed on your iOS or Android device

### Installation & Run

```bash
# 1. Install dependencies
npm install

# 2. Verify TypeScript types
npx tsc --noEmit

# 3. Start Expo development server
npx expo start
```

Scan the QR code with **Expo Go** (Android) or the **Camera app** (iOS), or press:
- `a` to run on Android Emulator
- `i` to run on iOS Simulator
- `w` to open in Web Browser

---

## 🔌 Demo Mode vs Backend API

### Default Demo Mode
With no `.env` configured, the app runs entirely offline using realistic data in `src/data/demo.ts`. Tap the avatar on Home to toggle between demo trips.

### Connecting to Fastify Backend
1. Copy the example environment file:
   ```bash
   cp .env.example .env
   ```
2. Set `EXPO_PUBLIC_API_URL` to your backend server URL (use your computer's LAN IP e.g. `http://192.168.1.5:3000` when testing on a physical phone).
3. Backend flows:
   - **Authentication**: `POST /v1/auth/demo-login`
   - **Trip Agent Streaming**: Socket.IO connection for real-time plan generation
   - **Plan Retrieval**: `GET /v1/trips/:id/plans`
   - **Option Pickers**: `GET /v1/trips/:id/options/:mode` (flights, trains, buses)
   - **Booking**: `POST /v1/trips/:id/plans/:planId/select`

---

## 📁 Project Architecture

```
tavira-frontEnd/
├── app/                              # Expo Router file-based screens
│   ├── (tabs)/                       # Main bottom tab navigator
│   │   ├── index.tsx                 # Home Screen (Hero, My Journey, Community, Wallet)
│   │   ├── trip.tsx                  # Trip Management & Itinerary Details
│   │   ├── live.tsx                  # Live Family/Group GPS & Circle Tracking
│   │   └── explore.tsx               # Explore Destinations & Interactive World Map
│   ├── _layout.tsx                   # Root layout, navigation stack & font loading
│   ├── speak.tsx                     # Voice & AI text trip creation modal
│   ├── plans.tsx                     # Plan comparison, step swapping & booking
│   ├── pick/[mode].tsx               # Transit pickers (flight, train, bus)
│   ├── approve.tsx                   # Booking review & approval sheet
│   └── destination/[id].tsx          # Destination details sheet
│
├── src/
│   ├── components/                   # Modular UI components
│   │   ├── TabBar.tsx                # Floating minimalist bottom tab bar
│   │   ├── LiveMap.tsx               # Live GPS circle tracking map
│   │   ├── MyTravelMapCard.tsx       # Home travel journey map with zoom controls
│   │   ├── TravelWorldMapCard.tsx    # Full world visited-places map with share
│   │   ├── PlanCard.tsx              # AI trip plan options
│   │   ├── LegCard.tsx               # Journey leg component
│   │   ├── UI.tsx                    # Core typography (T), Icon, Pill, Card
│   │   └── onboarding/               # First-time user onboarding carousel
│   │
│   ├── store/                        # Zustand global state stores
│   │   ├── trip.ts                   # Active trip, budget & plan selection
│   │   ├── family.ts                 # Group tracking members, safety status & SOS
│   │   ├── community.ts              # Travel discussions, channels & upvotes
│   │   └── wallet.ts                 # Tickets, boarding passes, IDs & vouchers
│   │
│   ├── theme.ts                      # Centralized design tokens (colors, fonts, radius)
│   ├── types.ts                      # TypeScript models and API contracts
│   └── data/demo.ts                  # Comprehensive offline mock datasets
│
├── scripts/
│   └── generate-excel.js             # Automated script to generate .xlsx and .csv palettes
│
├── package.json
└── tsconfig.json
```

---

## 🧪 Verification & Building

- **Type Checking**: Run `npx tsc --noEmit` to verify 100% clean TypeScript builds without errors.

---

## 📄 License
Private & Proprietary — Developed for the Tavira Travel Platform.
