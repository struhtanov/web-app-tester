# Web App Explorer Service

Local Node.js/TypeScript service that explores public SPAs with Playwright Chromium and the OpenAI Responses API.

Docker support exists, but the current development flow is local-first.

The repo is split into two workspace packages:

- `server/`: Express API, Playwright automation, OpenAI integration, SQLite run storage.
- `client/`: Vite + React + Tailwind UI with shadcn-style components.

## Client

Open `http://localhost:3000` in a browser. The client lets you create a run, watch the SSE chat stream, see screenshots as they arrive, and open the final report.

## API

- `POST /runs` creates an exploration run.
- `GET /runs` lists saved runs.
- `GET /runs/:runId/events` streams Server-Sent Events.
- `GET /runs/:runId/report` returns the final report.
- `GET /runs/:runId/screenshots/:filename` serves screenshots.

`POST /runs` accepts:

```json
{
  "url": "https://example.com",
  "description": "Optional context for the agent",
  "maxSteps": 50,
  "maxScreens": 8,
  "agentMode": "computer"
}
```

Defaults and limits:

- `maxSteps`: default `50`, range `1..80`
- `maxScreens`: default `8`, range `1..30`
- `agentMode`: `"computer"` (default) or `"legacy"`

Example:

```bash
curl -X POST http://localhost:3000/runs \
  -H 'content-type: application/json' \
  -d '{"url":"https://example.com","description":"Example landing page","maxSteps":10,"maxScreens":4,"agentMode":"computer"}'
```

Then stream events:

```bash
curl -N http://localhost:3000/runs/run_.../events
```

## Agent Modes

- `computer` (default): screenshot-first loop using OpenAI built-in `computer` actions.
- `legacy`: custom Playwright tool loop (`observe_page`, `click`, `type`, `press`, `scroll`, etc.).

If your selected model does not support the `computer` tool, use `agentMode: "legacy"` or switch to a model that supports computer use.

## Local Development

```bash
npm install
npm run setup:browsers
npm run dev
```

`setup:browsers` uses `PLAYWRIGHT_BROWSERS_PATH=0`, so Chromium is installed into the project dependency tree instead of the user-level Playwright cache.

`npm run dev` builds the client once, starts the Express server from the `server` workspace, and serves `client/dist`. For client-only UI work, run `npm run client:dev` and keep the server running on port `3000`; Vite proxies API calls to Express.

If you run `server/src/index.ts` directly from WebStorm, use the repository root as the working directory when possible. The server resolves the workspace root and serves `client/dist` by default.

Set `OPENAI_API_KEY` before running real explorations:

```bash
OPENAI_API_KEY=... npm run dev
```

You can also put it in a project-local `.env` file:

```bash
OPENAI_API_KEY=...
```

The server uses `dotenv` to read `.env.local` and `.env` from the project root. Real environment variables still win over `.env` values.

For a compiled local run:
There is no transpiled output in the native TypeScript setup; `start` runs the source with Node's type stripping.

```bash
npm run build
OPENAI_API_KEY=... npm start
```

`npm start` has a `prestart` hook that builds the Vite client before launching the server.

Optional environment variables:

- `OPENAI_MODEL`, default `gpt-5.5`
- `PORT`, default `3000`
- `RUN_DATA_DIR`, default `data/runs`
- `DATABASE_PATH`, default `data/runs.sqlite`
- `PUBLIC_BASE_URL`, default empty

## Local Testing

```bash
npm run check
npm test
```

The app writes screenshots/reports to `data/runs` and stores run metadata/events in local SQLite at `data/runs.sqlite` by default.

## Docker

Not the focus right now, but kept available for later.

```bash
docker build -t web-app-explorer .
docker run --rm -p 3000:3000 -e OPENAI_API_KEY="$OPENAI_API_KEY" web-app-explorer
```
