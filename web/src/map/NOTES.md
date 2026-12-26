# Map

`MapCanvas.tsx` owns one MapLibre map for flat and globe. React decides what should be on it; small modules do the work, so each can be tested without a GPU.

| File            | What it does                                                                   |
| --------------- | ------------------------------------------------------------------------------ |
| `style.ts`      | Sources and base layers: countries, borders, labels, streets from OpenFreeMap  |
| `types.ts`      | Record layers, colours and sizes by severity                                   |
| `detail.ts`     | City, water and road names once zoomed in                                      |
| `camera.ts`     | The opening view for a given projection and free area                          |
| `pick.ts`       | Which records a click or a tap means                                           |
| `arrivals.ts`   | Ripples for records that arrived in the last poll                              |
| `arcFlow.ts`    | The moving trail on arcs                                                       |
| `drawing.ts`    | Hands the map its data, and hides line layers that are empty                   |
| `earthLayer.ts` | NASA's Earth, the sky and the beams, as layers inside the map (see `../earth`) |
| `places.ts`     | Records grouped by city, for glows and beams                                   |
| `exit.ts`       | Leaving for the space view and landing again                                   |

## Why it works this way

- **The map does not wait for streets.** Countries come from our own file, so the map is ready even when the tile server is not.
- **The camera belongs to the visitor.** It refits to the window until they move it. After that, opening a record, a panel or another page never changes it. Only "Show on map" and "Reset view" do.
- **Many records share one city.** DB-IP places addresses at a city's centre, so dots stack. A click on a stack lists every record there, and a finger also gets near neighbours.
- **Effects are separate.** Records, arcs, selection, hover and layers each have their own source and effect. Moving the pointer or receiving a `304` does not touch the records.
- **Nothing runs while nothing moves.** Ripples and arc trails stop their own frame loop, and do not start under reduced motion.
- **Pictures from afar, streets close up.** Between zoom 4.6 and 6.2 NASA's pictures give way to the street map. If they fail to download, the drawn map is still there underneath.
- **Nothing unseen is drawn.** MapLibre outlines every tile twice a frame for each source with a visible line layer, even an empty one, so empty line layers are hidden. The drawn land and sea are left out while the pictures cover them. Together they were more than half the work of a frame.
- **Glow and beams count records.** A city with more records gets a wider glow and a taller beam. They fade out close up, where the dots do that better.
- **Zooming out never stops.** The globe shrinks to a little under its opening size, and the very next notch goes on in the space view, which starts from an exact copy of the map's camera. While the two pictures blend, the covered map follows along. Zooming back in lands the same way. "Back to map" returns to the view the visitor left. The zoom buttons alone never leave Earth, and the flat map, which is another picture, asks for a new gesture first.
- **A lost graphics context recovers.** The style and the records are put back when the browser restores it. If WebGL is missing, the feed and search still work.

## Honest drawing

Only a record with city coordinates gets a dot. A country-only record shades the country. A pair of countries is not drawn. An arc needs two exact ends, which only our own sensor provides.
