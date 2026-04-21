# Workspace

## Overview

pnpm workspace monorepo using TypeScript. Each package manages its own dependencies.

## Stack

- **Monorepo tool**: pnpm workspaces
- **Node.js version**: 24
- **Package manager**: pnpm
- **TypeScript version**: 5.9
- **API framework**: Express 5
- **Database**: PostgreSQL + Drizzle ORM
- **Validation**: Zod (`zod/v4`), `drizzle-zod`
- **API codegen**: Orval (from OpenAPI spec)
- **Build**: esbuild (CJS bundle)

## Artifacts

### Aura Circle Game (`artifacts/aura-game`)
- Kind: web, Preview: `/`
- Pure HTML/CSS/JS game (no React/Vite processing) served via Vite's static `public/` folder
- Files: `public/index.html` shell → `public/style.css`, `public/script.js`
- PWA: `public/manifest.json`, `public/service-worker.js`, `public/icon-192.svg`, `public/icon-512.svg`
- Global leaderboard calls `/api/leaderboard` (proxied to API server)
- Player identity: random handle stored in localStorage (`aura2_playerName`)

### API Server (`artifacts/api-server`)
- Kind: api, Paths: `/api`
- Express 5, TypeScript, Pino logging
- Global leaderboard: `GET /api/leaderboard`, `POST /api/leaderboard`
- Leaderboard persisted to `artifacts/api-server/data/leaderboard.json` (top 100 entries)

## Key Commands

- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- `pnpm --filter @workspace/api-spec run codegen` — regenerate API hooks and Zod schemas from OpenAPI spec
- `pnpm --filter @workspace/db run push` — push DB schema changes (dev only)
- `pnpm --filter @workspace/api-server run dev` — run API server locally

See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details.
