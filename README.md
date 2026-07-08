# Web App Explorer Service

Local Node.js/TypeScript service that explores public SPAs with Playwright Chromium and an OpenAI Responses API tool loop.

Docker support exists, but the current development flow is local-first.

## Client

Open `http://localhost:3000` in a browser. The client lets you create a run, watch the SSE timeline, see screenshots as they arrive, and open the final report.

## API

- `POST /runs` creates an exploration run.
- `GET /runs` lists saved runs.
- `GET /runs/:runId/events` streams Server-Sent Events.
- `GET /runs/:runId/report` returns the final report.
- `GET /runs/:runId/screenshots/:filename` serves screenshots.

Example:

```bash
curl -X POST http://localhost:3000/runs \
  -H 'content-type: application/json' \
  -d '{"url":"https://example.com","description":"Example landing page","maxSteps":10,"maxScreens":4}'
```

Then stream events:

```bash
curl -N http://localhost:3000/runs/run_.../events
```

## Local Development

```bash
npm install
npm run setup:browsers
npm run dev
```

`setup:browsers` uses `PLAYWRIGHT_BROWSERS_PATH=0`, so Chromium is installed into the project dependency tree instead of the user-level Playwright cache.

If you run `src/index.ts` directly from WebStorm, use the project root as the working directory when possible. The server also resolves `public/` relative to the entrypoint, so the client should still be served even if WebStorm chooses a different working directory.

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

Optional environment variables:

- `OPENAI_MODEL`, default `gpt-5.5`
- `PORT`, default `3000`
- `RUN_DATA_DIR`, default `data/runs`
- `DATABASE_PATH`, default `data/runs.sqlite`
- `PUBLIC_BASE_URL`, default empty

## Local Testing

```bash
npm run typecheck
npm test
```

The app writes screenshots/reports to `data/runs` and stores run metadata/events in local SQLite at `data/runs.sqlite` by default.

## Docker

Not the focus right now, but kept available for later.

```bash
docker build -t web-app-explorer .
docker run --rm -p 3000:3000 -e OPENAI_API_KEY="$OPENAI_API_KEY" web-app-explorer
```
