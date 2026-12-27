# Hackathon geo

Hackathon prototype that compares driving, public transport, and walking routes in the browser, then estimates trip cost and CO₂ from vehicle data and published emission factors.

The main screen uses the Google Maps JavaScript API for directions. A second page, `/dashboard`, aggregates a static trip log and shows mileage, cost, duration, and emissions.

## What the app does

- Looks up a start point and destination and draws the selected route on a map.
- Requests driving, transit, and walking directions from Google Maps.
- Lets the user pick a sample employee profile and a car from local JSON files.
- Estimates car cost from distance, vehicle efficiency, and a fixed Czech fuel/electricity price table.
- Estimates trip CO₂ from distance, fuel type, and vehicle segment factors in `public/data/emissions.json`.
- Marks lower-emission options in the comparison list.
- Saves a selected trip through `POST /api/save-trip` when the caller is authenticated.
- Shows a vehicle report dashboard with filters for period, driver, and car model.

This is a demo, not a fleet-management product. Profiles, cars, and historical trips are sample data.

## Architecture and stack

| Layer | Implementation |
| --- | --- |
| App | Next.js 15 App Router, React 18, TypeScript |
| UI | Tailwind CSS, small local UI primitives |
| Maps | `@googlemaps/js-api-loader`, Google Maps Directions in the browser |
| Data | JSON files under `public/data/` and `data/` |
| Auth for APIs | Shared secret `API_ROUTE_SECRET` (`x-api-secret` or `Authorization: Bearer`) or a Firebase ID token |
| Optional server routes | OpenAI, Anthropic, Replicate, and Deepgram handlers under `src/app/api/` |

Important paths:

- `src/app/page.tsx` — routing UI
- `src/app/dashboard/page.tsx` — trip report dashboard
- `src/components/GoogleMapsRouting.tsx` — map, route comparison, cost and CO₂ estimates
- `src/app/api/save-trip/route.ts` — authenticated trip writer
- `src/lib/apiProtect.ts` — API auth, rate limits, payload checks
- `src/middleware.ts` — applies those checks to `/api/*`

The dashboard reads `public/data/all-trips.json`. `POST /api/save-trip` writes `data/all-trips.json` and `data/last-trip.json` on the server filesystem. Those two trip logs are separate in this prototype.

## Run locally

Requirements: Node.js 18.18+ and npm.

```bash
npm install
cp .env.example .env.local
```

Set at least `NEXT_PUBLIC_GOOGLE_MAPS_API_KEY`. Restrict that browser key by HTTP referrer in Google Cloud.

Protected API routes fail closed unless `API_ROUTE_SECRET` or `NEXT_PUBLIC_FIREBASE_PROJECT_ID` is set. Send the shared secret as `x-api-secret`. Do not put `API_ROUTE_SECRET` in a `NEXT_PUBLIC_` variable.

```bash
npm run dev
```

- Routing UI: http://localhost:3000
- Dashboard: http://localhost:3000/dashboard

Production build:

```bash
npm run build
npm start
```

Checks used in this repo:

```bash
npx tsc --noEmit
npm run lint
npx tsx scripts/test-api-protect.ts
```

`scripts/test-api-protect.ts` expects a completed `npm run build` because it starts `next start` and asserts that unauthenticated `POST /api/save-trip` returns `401`.

## API protection

Every `/api/*` route, including `/api/save-trip`, requires the same authorization. Unauthenticated requests receive `401`. If neither the shared secret nor a Firebase project ID is configured, the routes return `503`.

`POST /api/save-trip` also:

- Accepts only the known trip fields, as strings, with length limits
- Rejects unknown keys, non-object bodies, and control characters
- Caps the on-disk trip log at 500 records
- Limits request bodies to 8 KB

Provider keys stay on the server. `/api/deepgram` does not return `DEEPGRAM_API_KEY`; an authenticated client receives a short-lived Deepgram token instead.

If this repository was ever deployed, or if a Maps key was committed, rotate credentials in the Deepgram, OpenAI, Anthropic, Replicate, and Google Cloud consoles. See [SECURITY.md](./SECURITY.md).

## Limits

- Google Maps must load in the browser; routing does not work without a valid Maps key and network access.
- Cost and CO₂ figures are estimates from local tables, not live energy prices or measured vehicle telemetry.
- Public transport cost uses a simple distance formula, with a separate train multiplier.
- Sample users and cars are hardcoded JSON, not a real directory or fleet database.
- Saving a trip writes local JSON files. That does not work on read-only or serverless filesystems, and the dashboard does not automatically read the file written by the API.
- The trip log is capped at 500 records.
- Optional AI routes are leftover template endpoints. They are unused by the routing and dashboard pages.
- There is no production database, user account system on the main pages, or multi-tenant isolation.
