# Pulse Circle — Knowledge Transfer Document

**Audience:** New developers joining the project
**Purpose:** Quickly understand the game's design, systems, and architecture without reading code

---

## 1. Game Concept

Pulse Circle is a **circular timing-based reflex game** designed for mobile and PWA play.

### Core Loop
- A bright **pointer** rotates continuously around a circular ring
- A glowing **target arc** appears at a random position on the ring
- The player **taps and holds** to charge, then **releases** when the pointer is over the arc
- A perfect release scores points; missing the arc costs a life
- After 3 misses, the run ends

### Win/Loss
- There is no fixed end. The goal is to score as high as possible before losing all lives.
- Difficulty (pointer speed, arc size) scales with **player level**, not with run duration.

### Player Progression
- Successful hits grant **XP** which raises the **player level**
- Levels map to **ranks**: F → E → D → C → B → A → S
- Higher levels unlock new **auras** (cosmetic skins for the arc + pointer glow)

---

## 2. Gameplay States

The game cycles through **5 visual states** every 8–15 seconds. Each state changes how the pointer or arc behaves, forcing the player to adapt.

| State | Effect | Visual Cue |
|-------|--------|-----------|
| **NORMAL** | Default rotation, normal speed | Cyan ring |
| **REVERSE** | Pointer rotates the opposite direction | Red screen tint |
| **BURST** | Pointer speed pulses up and down rapidly | Pulsing orange overlay + shockwave |
| **SHRINK** | Target arc gradually shrinks to half size | Purple ring |
| **DECOY** | A second fake arc appears; player must hit the real one | Flickering orange decoy + scanline glitch |

State transitions trigger:
- A full-screen colour flash
- A large state-name popup ("BURST", "DECOY", etc.)
- The HUD indicator updates colour to match the new state

### Awakened Mode
After **5 consecutive perfect hits**, the player enters **Awakened Mode**:
- Score multiplier ×2
- Pointer speed +40%
- Arc shrinks by 15% (harder)
- Golden particle effects
- Banner: "🔥 AWAKENED 🔥"
- Lost on first miss

---

## 3. Player System

Pulse Circle is **anonymous-by-default**. There is no sign-up, no email, no password.

### Player Identity
- On first visit, a unique handle is generated locally, e.g. `NeonAura#4721` or `VoidPulse#9013`
- Handle is built from a fixed adjective list (`Neon, Solar, Void, Lunar, Prism, Storm, Flux, Apex`) + noun list (`Aura, Blade, Nova, Shift, Core, Pulse, Ring, Arc`) + 4-digit number
- Stored permanently in `localStorage` under key `aura2_playerName`
- Reused on every subsequent visit from the same browser/device

### Persisted Player Data (localStorage)
All keys prefixed with `aura2_`:

| Key | Stores |
|-----|--------|
| `aura2_playerName` | Generated handle (string) |
| `aura2_level` | Current level (number, starts at 1) |
| `aura2_xp` | XP within current level |
| `aura2_bestScore` | Lifetime personal best score |
| `aura2_selectedAura` | ID of currently equipped aura |
| `aura2_scores` | Top 5 personal scores (array) |
| `aura2_mission` | Today's daily mission state (object with date key + progress) |

### Why localStorage instead of accounts?
- Zero friction onboarding — players can play instantly
- Works fully offline (matches the PWA design)
- Each device = one identity, which is acceptable for a casual reflex game

---

## 4. Leaderboard System

There are **two leaderboards** that work together:

### Local Leaderboard
- Top 5 personal scores from this browser
- Stored in `aura2_scores` localStorage array
- Always available, even offline

### Global Leaderboard
- Top 10 scores across **all players worldwide**
- Fetched from the API server on home screen load
- Submitted on every game over
- Player's own scores are highlighted with a gold star (★)

### Submission Flow
1. Player loses all lives → `gameOver()` triggers
2. Score is saved to local storage immediately
3. Score is also POSTed to `/api/leaderboard` with `{ name, score }`
4. Submission is **fire-and-forget** — failure is silent so offline play still works
5. Next time the home screen loads, the new global rankings appear

### Anti-cheat (basic)
- Server validates score is a number between 0 and 1,000,000
- Server sanitizes player names (alphanumeric + `#` + `-` only, max 20 chars)
- Server keeps only top 100 entries; oldest/lowest are discarded
- No client-signed validation — this is a casual game, not competitive

---

## 5. Backend (Express API + JSON file)

> **Note:** This project does **not** currently use Supabase. The leaderboard runs on a self-hosted Express server with JSON file persistence. If you want to migrate to Supabase later, see "Migrating to Supabase" below.

### Current Architecture
- **Server:** `artifacts/api-server` — Node.js + Express 5 + TypeScript
- **Persistence:** Single JSON file at `artifacts/api-server/data/leaderboard.json`
- **Routing:** Replit's path-based proxy routes `/api/*` to the API server, `/` to the game

### Endpoints

#### `GET /api/leaderboard`
Returns the top 10 scores worldwide, sorted descending.

Response:
```
[
  { "name": "NeonAura#4721", "score": 1240 },
  { "name": "VoidPulse#9013", "score": 980 },
  ...
]
```

#### `POST /api/leaderboard`
Submits a new score.

Request body:
```
{ "name": "NeonAura#4721", "score": 540 }
```

Response:
```
{ "position": 7 }
```

### Data Lifecycle
- On server start: read JSON file into memory
- On submission: append to in-memory array, sort, trim to top 100, write to disk
- On read: sort in-memory array, return top 10

### Migrating to Supabase (future option)
If you want to swap the backend for Supabase:
1. Create a `leaderboard` table with columns: `id`, `name`, `score`, `created_at`
2. Replace the file read/write in `routes/leaderboard.ts` with Supabase client calls
3. Add `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` to environment secrets
4. The frontend (`script.js`) needs **no changes** — the `/api/leaderboard` contract stays the same

---

## 6. Mobile-First Design

Pulse Circle is built **mobile-first** and packaged as both a PWA and a native Android app.

### Touch Input
- Tap-and-hold to charge, release to fire — works identically on touch and mouse
- `touchstart` / `touchend` events with `preventDefault()` to block scroll
- `touch-action: none` on the canvas to disable pinch-zoom and pull-to-refresh
- A "hold ring" pulses around the arena while the player is charging

### Responsive Layout
- The canvas resizes to fit the screen: `min(92% viewport width, 68% viewport height, 520px)`
- All UI text uses `clamp()` for fluid font scaling
- Vertical-only layout with portrait orientation lock on Android

### Performance Targets
- 60 FPS even on mid-range Android devices
- Single `requestAnimationFrame` loop per game session — properly cancelled on game over
- Lightweight particle system (max ~25 active particles)
- No external libraries — pure HTML/CSS/JS keeps bundle under 50 KB

### PWA Setup
- `manifest.json` declares fullscreen display mode, dark theme colour, app name
- `service-worker.js` caches all core files for offline play
- After first load, the game works with no network at all (only the global leaderboard requires connection)
- Installable on Android via Chrome's "Add to Home Screen"

### Native Android Wrapper (Capacitor)
- App ID: `com.auracircle.game`
- Built into a Play Store-ready AAB via `./gradlew bundleRelease`
- `MainActivity.java` enables immersive fullscreen (status bar + nav bar hidden)
- `AndroidManifest.xml` locks portrait orientation and keeps screen on during play
- See `ANDROID_BUILD.md` for the full Play Store submission walkthrough

---

## 7. File Map (where to find what)

| Concern | File |
|---------|------|
| Game HTML structure | `artifacts/aura-game/index.html` |
| All visual styling | `artifacts/aura-game/public/style.css` |
| All game logic | `artifacts/aura-game/public/script.js` |
| PWA manifest | `artifacts/aura-game/public/manifest.json` |
| Offline cache | `artifacts/aura-game/public/service-worker.js` |
| API server entry | `artifacts/api-server/src/app.ts` |
| Leaderboard endpoints | `artifacts/api-server/src/routes/leaderboard.ts` |
| Capacitor config | `artifacts/aura-game/capacitor.config.json` |
| Android project | `artifacts/aura-game/android/` |
| Play Store guide | `artifacts/aura-game/ANDROID_BUILD.md` |

---

## 8. Quick Glossary

- **Aura** — Cosmetic colour skin for the arc and pointer (Default, Blue, Red, Lightning)
- **Arc** — The glowing target zone the player must hit
- **Awakened** — Bonus mode after 5-streak: ×2 score, faster pointer
- **Decoy** — Fake second arc that appears in DECOY state
- **Streak** — Consecutive perfect hits without missing
- **Rank** — Letter grade (F–S) tied to player level
- **Mission** — Daily challenge that rewards bonus XP when completed

---

*Last updated: April 2026*
