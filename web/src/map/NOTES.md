# Map

`MapCanvas.tsx` owns one MapLibre map for flat and globe. React decides what should be on it; small modules do the work, so each can be tested without a GPU.

| File          | What it does                                                                  |
| ------------- | ----------------------------------------------------------------------------- |
| `style.ts`    | Sources and base layers: countries, borders, labels, streets from OpenFreeMap |
| `types.ts`    | Record layers, colours and sizes by severity                                  |
| `detail.ts`   | City, water and road names once zoomed in                                     |
| `camera.ts`   | The opening view for a given projection and free area                         |
| `pick.ts`     | Which records a click or a tap means                                          |
| `arrivals.ts` | Ripples for records that arrived in the last poll                             |
| `arcFlow.ts`  | The moving trail on arcs                                                      |

## Why it works this way

- **The map does not wait for streets.** Countries come from our own file, so the map is ready even when the tile server is not.
- **The camera belongs to the visitor.** It refits to the window until they move it. After that, opening a record, a panel or another page never changes it. Only "Show on map" and "Reset view" do.
- **Many records share one city.** DB-IP places addresses at a city's centre, so dots stack. A click on a stack lists every record there, and a finger also gets near neighbours.
- **Effects are separate.** Records, arcs, selection, hover and layers each have their own source and effect. Moving the pointer or receiving a `304` does not touch the records.
- **Nothing runs while nothing moves.** Ripples and arc trails stop their own frame loop, and do not start under reduced motion.
- **A lost graphics context recovers.** The style and the records are put back when the browser restores it. If WebGL is missing, the feed and search still work.

## Honest drawing

Only a record with city coordinates gets a dot. A country-only record shades the country. A pair of countries is not drawn. An arc needs two exact ends, which only our own sensor provides.
