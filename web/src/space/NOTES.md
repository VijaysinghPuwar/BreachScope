# Space view (3D)

Zoom out past the globe in 3D: Earth and Moon, the Solar System, nearby stars, the Milky Way, nearby galaxies, and the edge of the observable universe. You can fly to any planet or major moon.

## Files

- `data.ts`: every object, with its distance, source, and placement (orbital elements, sky coordinates, or moon period).
- `astro.ts`: astronomy maths in float64.
  - Planet positions use Kepler's equation on JPL elements.
  - The Moon uses the Astronomical Almanac formula.
  - Earth's rotation uses sidereal time.
  - Sky coordinates (RA/Dec) are converted to 3D.
- `world.ts`: where everything is on a given date.
- `scale.ts`: zoom maths (`outer` = log10 of camera distance in metres), scale names, formatting.
- `engine.ts`: the three.js scene, the zoom and the flights, labels and picking.
- `rig.ts`: the camera. Beside the Earth it copies the map's; further out it turns level with the planets, then with the Milky Way.
- `stage.ts`: keeps one engine for the session, and builds it before it is needed.
- `pictures.ts` and `assets/`: photo maps of the planets and moons, photographs of galaxies.
- `galaxy.ts`: turns the picture of the Milky Way into 60,000 stars with height, and unpacks 27,000 galaxies and quasars from the Sloan survey.
- `materials.ts`: soft points, orbits that fade behind their planet, Saturn's rings with the planet's shadow.
- `particles.ts`: seeded point clouds for the belts and galaxy clusters.
- `textures.ts`: draws the bodies without a usable photo map (Europa, Titan, Phobos, Deimos) and Saturn's rings.
- `textures.worker.ts` and `work.ts`: do that drawing and sampling in a worker, or in idle time where there is none.
- `SpaceView.tsx`: the React shell (controls, cards, time, keyboard). Without WebGL it shows only a message and the way back.

The Earth, the stars and the band of the Milky Way come from `../earth`, the same code the map uses.

## How it works

- **One scene from 10 km to 10^27 m.** The GPU uses float32, which only keeps about 7 significant digits. So each frame, positions are computed in float64 relative to what the camera looks at, then divided by the camera distance. The GPU only sees numbers near 1. The camera sits at distance 1 and only turns.
- **Zoom is a log.** `outer` is log10 of the camera distance. Wheel, keys and pinch add to it. Easing is time-based, so it takes the same time on a slow device.
- **What the camera looks at drifts with zoom.** Close in, it is the focused body. Further out it is the Sun, then the Galactic Centre (`targetFor`).
- **Real positions.**
  - Planets come from JPL elements for the shown date, checked in tests against the 2024 perihelion, the 2024 equinox and the 2025 Mars opposition.
  - The Moon is placed for the shown date.
  - Earth is turned to the real time of day.
  - Stars and galaxies sit at their J2000 sky coordinates at their quoted distance.
- **Honest about the rest.** Each scale has a caption that says what is measured and what is not: the Milky Way from outside is an artist's impression, the belt dots are illustrative, and small galaxies are enlarged.
- **Never a black disc.** A flight picks an angle that shows the sunlit side with a little of the night, because from Earth's side the outer planets would otherwise be shown at random.
- **Render on demand.** A frame is drawn only when something changes. The loop stops when the view is still.
- **One engine, kept.** Its canvas is put on the page for a visit and taken off after it, and it does nothing in between. If the browser takes the graphics context away, a new one is built.

## Keeping it smooth

- **Ready before it is needed.** A few seconds after the map is up, and only with a graphics card and a good connection, the code is loaded, the shaders are compiled, the pictures go to the graphics card in quiet moments and one frame is drawn out of sight. Leaving Earth then takes one frame.
- **Everything else on demand.** A planet's picture is fetched when it comes into view, the Milky Way when the zoom passes the nearest stars.
- **No shader recompiles.** Every textured material starts with a 1x1 blank map, so swapping in the real texture reuses the compiled shader.
- **The Milky Way point cloud** is built in the worker and only shown once the view is galaxy sized, so the camera never flies through it.
- **The page hears about it eight times a second.** React updates the labels list and the date at that pace, and once more when the view rests.
- **Camera hand-over.** The camera slides from the focus to the Sun, or from the Sun to the Galactic Centre, only while the gap between them is 0.6 to 0.15 of the camera distance. Both stay on screen, so the view never passes through empty space (`handoverRange`).

## Tests

- `astro.test.ts`: Kepler solver, real events, Moon distance range, frames, world placement.
- `space.test.ts`: scale thresholds, data checks, formatting.
- `rig.test.ts`: starts as an exact copy of the map's camera, never jumps, and comes back to where it left.
- `galaxy.test.ts`: the survey and the Milky Way land where the sky maths says.
- `e2e/space.spec.ts`: runs `/space` at four sizes, with and without reduced motion. It covers keyboard, wheel, fly to Jupiter, the card with its source, time controls, cards closing when their object leaves the scale, a lost graphics context, axe, and no console errors.
- `e2e/journeys.spec.ts`: one zoom from the map into space and back, by wheel, button and the Back key.
