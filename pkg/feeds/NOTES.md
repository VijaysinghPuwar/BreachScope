# feeds: public threat feeds without a database

## What it does
`Hub.Snapshot` returns the latest events from the public feeds, merged and sorted newest first by the time each was observed, or else reported. `GET /api/live` serves it.

## The refresh rule
Each `Source` has a `MinInterval`. When a request arrives, any source whose last attempt is older than its interval is fetched again; the others are served from memory. Only one refresh runs at a time: twenty visitors arriving together share one upstream request (`TestHubIsPoliteToFeeds` proves this).

The refresh runs on its own context, not the visitor's. If the visitor leaves, the fetch still finishes and the next visitor gets fresh data.

## How we avoid being blocked
- Minimum intervals at or above each operator's guidance (URLhaus and ThreatFox exports update every 5 minutes, so we never fetch more often).
- A `User-Agent` with the project URL and a contact address. DShield asks for this.
- Conditional requests (`If-None-Match`, `If-Modified-Since`). A `304` costs the operator almost nothing.
- A failure keeps the last good data and is shown as the source's `last_error`. After a timeout or a server error the feed is asked again in 5 minutes (`retryAfter`). After a refusal such as `429` it waits its full interval.
- The API response carries `Cache-Control: s-maxage=120, stale-while-revalidate=600`. Vercel's CDN answers repeat visitors itself, so our function, and therefore the feeds, see a small fraction of page views.

## Feeds that need a key
abuse.ch answers keyless ThreatFox and URLhaus exports with `410 Gone` since October 2026. Set `ABUSECH_AUTH_KEY` (free, from auth.abuse.ch) to turn them on. Without it the source is `Disabled`: nothing is requested, and `/api/live` says why in `disabled`, so the site shows the feed as off instead of failing. The key is part of the export URL, so `publicError` removes the URL and the key from any error before it can reach a visitor.

Cloudflare Radar works the same way with `CLOUDFLARE_API_TOKEN`, which goes in a header. Vercel fixes environment variables when it deploys, so a variable removed today disappears from the site at the next deployment, not at once.

## Partial snapshots
On a cold start the first visitor waits for every feed, up to `liveWait`. If one is slow, the snapshot is served without it and marked `Partial`, which gives it a short cache time. The CDN then fetches the full one in the background, so nobody waits for the slow feed twice.

## Honest locations
- `locate` asks DB-IP for the IP. A city-level answer gets coordinates (`geo_method = dbip_city_lite`). A country-only answer gets the country code and no coordinates (`dbip_country`), and the map shades the country instead of drawing a fake point at its centre.
- DB-IP Lite does not publish an accuracy radius, so `geo_accuracy_km` is left empty rather than guessed.
- URLs and domains are not resolved to IPs. Resolving would contact infrastructure run by the people we are tracking, and the answer changes by resolver and time.

## Event ids
`uid(source, upstream id)` hashes the pair into a UUID-shaped string. The same record always has the same id, so the browser can merge polls without duplicates.
