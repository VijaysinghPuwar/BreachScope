<p align="center"><img src="docs/logo-mark.svg" width="56" height="56" alt=""></p>
<h1 align="center">BreachScope</h1>

<p align="center">
  A live globe of cyber threats reported by public security feeds.<br>
  Every record says who reported it, when, and how precise its location is.
</p>

<p align="center"><a href="https://breachscope-live.vercel.app"><b>Open the live site</b></a></p>

<p align="center">
  <img src="docs/globe.gif" width="880" alt="The BreachScope globe turning once, from city lights at night into daylight, with reported addresses as coloured dots">
</p>

## What you see

- **Reported threats.** Botnet servers, scanning addresses, exploited vulnerabilities and data breaches. A record is a report, not an attack we watched happen.
- **Honest places.** An address sits at its approximate city. If only the country is known, the country is shaded. Vulnerabilities and breaches have no place, so they stay in the feed and off the map.
- **A source for everything.** Each record shows its provider, licence, times and confidence, with a link to check it.
- **What is not working.** Failing and switched-off feeds are named. In an outage the last records stay, with their age.

<p align="center">
  <img src="docs/screenshot.png" width="640" alt="The console with the feed on the left and an open record on the right">
  <img src="docs/screenshot-mobile.png" width="185" alt="The same globe and feed on a phone">
</p>

The Earth is NASA imagery, lit from where the Sun is right now. Drag to turn it. Zoom in to street names, or keep zooming out: past the planets at their real positions, the Milky Way, and 27,000 surveyed galaxies and quasars.

<p align="center">
  <img src="docs/space.gif" width="880" alt="Zooming out from Earth past the Solar System and the Milky Way to the edge of the observable universe">
</p>

## Feeds

| Feed | What it adds | Licence | Needs |
|---|---|---|---|
| [Feodo Tracker](https://feodotracker.abuse.ch) | Botnet control servers | CC0 | |
| [SANS DShield](https://isc.sans.edu) | Addresses scanning the internet | CC BY-NC-SA 4.0 | |
| [CISA KEV](https://www.cisa.gov/known-exploited-vulnerabilities-catalog) | Vulnerabilities being exploited | CC0 | |
| [Have I Been Pwned](https://haveibeenpwned.com/PwnedWebsites) | Disclosed breaches | CC BY 4.0 | |
| [ThreatFox](https://threatfox.abuse.ch) | Malware indicators | CC0 | `ABUSECH_AUTH_KEY` |
| [URLhaus](https://urlhaus.abuse.ch) | Addresses that host malware | CC0 | `ABUSECH_AUTH_KEY` |
| [Cloudflare Radar](https://radar.cloudflare.com) | Attack traffic between countries | CC BY-NC 4.0 | `CLOUDFLARE_API_TOKEN` |

Both keys are free. Without its key a feed is listed as off.

## How it works

```mermaid
flowchart LR
    F["Public feeds"] -->|"only when due"| A["Go API on Vercel<br/>places addresses with DB-IP"]
    A -->|"one snapshot"| C["CDN cache, 2 min"]
    C -->|"poll every minute"| B["React, MapLibre, three.js"]
```

- **Visitors never add load to the feeds.** Each feed has a minimum interval of 5 to 60 minutes, and everyone shares one cached snapshot.
- **An unchanged snapshot is not sent again.** The API answers `304` and the page redraws nothing.
- **One Earth, two views.** The map and the space view share a renderer and a camera, so zooming out from the globe never cuts to another scene.

Each folder has a `NOTES.md` with the reasons behind it.

| Path | Contents |
|---|---|
| `pkg/feeds` | One parser per feed, and the schedule |
| `pkg/geoip`, `pkg/httpapi` | City lookup and API routes |
| `pkg/store`, `pkg/stream` | Optional Postgres history and event stream. The live site does not need them |
| `web/src/map`, `web/src/earth`, `web/src/space` | Map, shared Earth and sky, space view |
| `infra/azure` | Optional honeypot sensor |

## Run it

Needs Docker and Node 24.

```sh
sh scripts/fetch-geo.sh          # free DB-IP databases, no account
docker compose up -d --build     # API on :8080
cd web && npm ci && npm run dev  # http://localhost:5173
```

## Test it

```sh
go test -race ./...              # needs Go 1.26, and Docker for Postgres
cd web && npm test && npm run build
npx playwright install chromium firefox webkit && npm run test:e2e
```

## Credits

Locations by [DB-IP Lite](https://db-ip.com) (CC BY 4.0). Maps by OpenFreeMap, © OpenStreetMap contributors, and Natural Earth. Pictures from NASA, ESA/Hubble, ESO, Solar System Scope, the Sloan survey and the HYG catalogue, each [listed with its licence](https://breachscope-live.vercel.app/about#sources).

A non-commercial project. An address identifies a network, not a person.
