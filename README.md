<p align="center">
  <img src="docs/logo-mark.svg" width="88" height="88" alt="BreachScope logo">
</p>

<h1 align="center">BreachScope</h1>

<p align="center">
  A live map of cyber threats reported by public security feeds, honest about where every record came from.<br>
  <a href="https://breachscope-live.vercel.app"><b>Open the live site</b></a>
</p>

<p align="center">
  <img src="docs/screenshot.png" alt="BreachScope console: a dark globe with reported addresses at their cities, the feed on the left and an open record with its source on the right" width="900">
</p>

**In one sentence:** a Go API reads seven free threat-intelligence feeds, places every reported IP at its city, and a React and MapLibre front end shows the result on a globe, with the source, licence and location accuracy on every record. It runs for $0 a month.

## Try it in one minute

1. **Open the [live site](https://breachscope-live.vercel.app)** and select any dot. The record shows what was reported (for example a botnet control server), who reported it, when, under what licence, and how precise the location is.
2. **Open the feed** from the top bar to see every record. Press `J` and `K` to step through them.
3. **Filter by data type** in the top bar: Traffic stats, Indicators, Exploited CVEs, Breaches.
4. **Search** for an IP, ASN, CVE, country or malware family with `Cmd K`.
5. **Replay** the last 24 hours, or open the timeline and select a bar.
6. **Open Reports** for exploited vulnerabilities and breaches, and **Status** for the health of each feed. **Guide** gives a short tour of the controls.
7. **Keep zooming out** past the globe. Without a cut you leave Earth for the Solar System with real planet positions, then the Milky Way, then 27,000 surveyed galaxies.

## How it works

```mermaid
flowchart LR
    FEEDS["<b>Public feeds</b><br/>free<br/><br/>Feodo Tracker · SANS DShield<br/>CISA KEV · Have I Been Pwned<br/>Cloudflare Radar (token)<br/>ThreatFox · URLhaus (key)"]
    HP["<b>Cowrie honeypot</b><br/>Azure VM, optional"]

    subgraph Vercel["Vercel, Hobby plan, $0"]
        API["<b>Go function</b><br/>chi router<br/>GET /api/live"]
        GEO[("DB-IP Lite<br/>compiled in")]
        CDN{{"<b>CDN cache</b><br/>s-maxage 120 s<br/>stale-while-revalidate 600 s"}}
        API -- "IP to city" --> GEO
        API -- "snapshot, gzipped once" --> CDN
    end

    subgraph Browser["Browser"]
        APP["<b>React 18 + TypeScript</b><br/>MapLibre GL flat and globe<br/>three.js space view, lazy"]
    end

    FEEDS -- "conditional GET,<br/>min interval per feed" --> API
    HP -. "Ed25519-signed JSON" .-> API
    CDN -- "poll every 60 s, ETag" --> APP
```

**Why it is built this way**

- **One upstream fetch, however many visitors.** Each feed has a minimum refresh interval and is fetched with conditional GETs. The API response is cached by the CDN, so a spike in visitors never turns into a spike in requests to the feed operators. A test proves 20 simultaneous visitors cause one upstream request.
- **Encode once, serve many.** The snapshot is serialised and gzipped once per refresh (1.4 MB to 175 KB), not once per request.
- **Location stays honest.** DB-IP Lite gives a city with no published accuracy, and the panel says exactly that. When only the country is known, the country is shaded instead of a dot being drawn at its centre.
- **Lines only when both ends are exact.** Feeds name single addresses, so they are points. The only arcs come from our own honeypot, where we know both the attacker's address and our sensor.

### What happens on one page view

```mermaid
sequenceDiagram
    autonumber
    participant B as Browser
    participant C as Vercel CDN
    participant F as Go function
    participant U as Public feeds

    B->>C: GET /api/live
    alt cached copy is fresh (under 120 s)
        C-->>B: snapshot from cache
    else stale or missing
        C->>F: GET /api/live
        F->>U: conditional GET, only feeds past their interval
        U-->>F: new records or 304 Not Modified
        F->>F: normalise, place IPs with DB-IP, encode and gzip
        F-->>C: snapshot + ETag
        C-->>B: snapshot
    end
    loop every 60 s
        B->>C: GET /api/live (If-None-Match)
        C-->>B: 304, or a new snapshot to merge
    end
```

### What a visitor sees

```mermaid
flowchart TD
    A[Land on the site] --> E[Console: usable at once]
    E --> C{First visit?}
    C -- yes --> D[One-line hint: Tour or Skip]
    D -- Tour --> T[Tour of the real controls]
    T --> E
    E --> F[Click a dot or a feed row]
    F --> G[Record panel: source, licence, times, confidence, location accuracy]
    E --> H[Reports: exploited CVEs and breaches]
    H -- Open in the console --> G
    E --> I[Status: health of each feed]
    E --> J[Zoom out past the globe: space view]
```

## What it does

- **Live map of reported threats.** C2 servers, malware hosts, scanning sources, exploited vulnerabilities and disclosed data breaches, read from public feeds and refreshed every few minutes. A record is a report, not an observed attack, and the page says so.
- **Accurate placement.** Every IP is placed at its city with DB-IP. If only the country is known, the country is shaded instead of a fake dot being drawn at its centre.
- **Provenance on every record.** Source, licence, timestamps, confidence and how precise the location is.
- **Clear about its own state.** Last contact with the server, the last update from a feed and failing feeds are shown separately. During an outage the last records stay on screen with their time, and nothing is invented.
- **The real Earth.** NASA's pictures by day and by night, lit by where the Sun is right now, with real stars behind it. Glows and beams show where records pile up.
- **Flat or globe, street-level detail.** Zoom from the whole planet down to street names, or out to the edge of the observable universe, in one movement.
- **Desktop, tablet and phone.** Keyboard navigation and reduced motion are supported. The full test suite runs in Chromium with automated accessibility checks, and the core journeys also run in Firefox and WebKit.

## Tech

| Area | Choice |
|---|---|
| Frontend | React 18, TypeScript, Vite, MapLibre GL (globe and flat), three.js, OpenFreeMap tiles |
| Backend | Go (chi, pgx), deployed as a Vercel function, also builds as a Docker image |
| Data | ThreatFox, URLhaus, Feodo Tracker, SANS DShield, CISA KEV, Have I Been Pwned, Cloudflare Radar, DB-IP Lite |
| Database | Postgres 16 schema with cursor paging and a resumable SSE stream (ready for the next stage) |
| Testing | Go race tests with Testcontainers, Vitest, Playwright with axe from 320 to 2560 pixels wide, load and soak tests |
| Hosting | Vercel and GitHub Actions, $0 a month |

## Repository layout

| Path | What is there |
|---|---|
| `api/index.go` | Vercel entry point. Wraps the same router the Docker image runs |
| `pkg/feeds` | One file per source: fetch, rate limit, normalise. Includes the signed honeypot reader |
| `pkg/geoip` | DB-IP Lite lookups, compiled into the binary for Vercel |
| `pkg/httpapi` | Routes: `/api/live`, `/api/healthz`, and the database-backed `/api/events` and `/api/stream` |
| `pkg/store`, `pkg/stream`, `pkg/db` | Postgres schema, cursor paging and the resumable SSE stream |
| `cmd/` | Local API server, migration tool and an SSE soak checker |
| `web/src` | React app: `components/` UI, `map/` MapLibre layers, `earth/` the Earth and sky both views share, `space/` three.js view, `lib/` data hooks |
| `web/e2e` | Playwright suites: core journeys in three engines, layouts, accessibility, first visit, outages, space view, 30-poll soak |
| `infra/azure` | Terraform and a one-command Cloud Shell script for the optional honeypot |

Each module has a short `NOTES.md` explaining how it works and why.

## Engineering highlights

- **Polite to data providers.** Each feed has a minimum refresh interval, requests use conditional GETs and identify the project, and the API response is CDN-cached, so visitor traffic never multiplies upstream traffic.
- **Fast under load.** In a local load test the API served 20,000 requests at 200 concurrent with zero errors and zero data races.
- **No lost events.** The SSE stream resumes from `Last-Event-ID`. A test drops the connection at random points while four writers insert events, then checks nothing is missing or duplicated.
- **Cheap to keep open.** An unchanged snapshot is answered with a `304`, which the page takes as contact without redrawing anything. The map redraws only when something on it changes.
- **Stable in the browser.** A soak test runs 30 heavy polls (about 7,500 new events) with constant interaction across all breakpoints: no errors and flat memory.
- **Signed sensor data.** The honeypot's export is signed with Ed25519, and the API only accepts records that verify against the embedded public key.

## Run it locally

```sh
sh scripts/fetch-geo.sh          # DB-IP databases (free, no account)
docker compose up -d --build     # API on :8080
cd web && npm ci && npm run dev
```

Open http://localhost:5173.

ThreatFox and URLhaus need a free `ABUSECH_AUTH_KEY` from [auth.abuse.ch](https://auth.abuse.ch) since October 2026. Cloudflare Radar needs a `CLOUDFLARE_API_TOKEN`. Without its key, a feed is shown as off. Every variable is listed in `.env.example`.

## Tests

```sh
go vet ./... && staticcheck ./... && go test -race ./...   # Docker needed for the Postgres tests
cd web && npm run typecheck && npm run lint && npm run format:check && npm test && npm run build
npx playwright install chromium firefox webkit && npm run test:e2e
```

## Data and licences

ThreatFox, URLhaus and Feodo Tracker (abuse.ch, CC0) · SANS ISC DShield (CC BY-NC-SA 4.0) · Cloudflare Radar (CC BY-NC 4.0) · CISA KEV (CC0) · Have I Been Pwned (CC BY 4.0) · DB-IP Lite (CC BY 4.0) · Natural Earth (public domain) · OpenFreeMap and © OpenStreetMap contributors · Earth and sky pictures from NASA, ESA/Hubble, ESO, Solar System Scope, the Sloan survey, the HYG catalogue and others, each named with its licence on the [About page](https://breachscope-live.vercel.app/about#sources).

Non-commercial project. IP location identifies a network, not a person. Arcs between places are only drawn when a source names both ends.
