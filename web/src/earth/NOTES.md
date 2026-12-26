# The Earth and the sky

One WebGL2 renderer draws the Earth, its air, the stars and the Milky Way. The map runs it inside MapLibre's own frame and the space view runs it inside three.js, so both show the same picture and one can hand over to the other.

| File          | What it does                                                                       |
| ------------- | ---------------------------------------------------------------------------------- |
| `renderer.ts` | Draws the sky, the Earth, and the glowing beams and dots of the map's places       |
| `shaders.ts`  | The GLSL: daylight, dusk, city lights, air, stars                                  |
| `view.ts`     | One description of a camera, in Earth radii, that the map and the space view share |
| `sun.ts`      | Where the Sun and the stars are at a given moment                                  |
| `imagery.ts`  | Loads NASA's pictures in three sizes, decoded in `decode.worker.ts`                |
| `decode.ts`   | Splits a picture into full-size brightness and quarter-size colour                 |
| `stars.ts`    | Unpacks the star catalogue                                                         |

`npm run imagery` builds everything in `assets/` (and `../space/assets/`) from public sources. The files are committed, so a normal build downloads nothing. Makers and licences are in `../data/credits.ts` and on the About page. `stars.bin` comes from the HYG catalogue and is, like it, CC BY-SA 4.0.

## Why it works this way

- **Day and night are real.** The Sun's place comes from the Astronomical Almanac formula for the shown moment. A test checks it against the space view's own planet positions.
- **Pictures arrive in steps.** First 2048 pixels round the Earth (160 kB), then 4096, and 8192 only where the screen can show it. Phones stop at 4096. Slow or metered connections, and devices that draw without a graphics card, stop at 2048.
- **A third of the memory.** Eyes see detail in brightness, not in colour, so colour is kept at a quarter of the size.
- **No stalls.** Pictures are decoded in a worker and go to the graphics card a strip at a time (`feed`). Without a graphics card they go in one piece, because there one more frame costs more than all the strips. Browsers do not always admit to having no graphics card, so `lib/device.ts` also reads the renderer's name.
- **The drawn map comes first.** Pictures are asked for once it is up, so on a slow line they never hold it back.
- **A sky that holds up.** The Milky Way is toned before it is compressed, not in the shader, and sampled smoothly, because it is stretched several times over.
- **No picture, no problem.** If a download fails, or a graphics driver refuses a shader, the drawn map is still there.
- **Records stay the brightest thing.** Seas, land and the Milky Way are darkened and calmed so a dot is never lost on them.
- **The edge stays exact from far away.** Whether a ray hits the globe is worked out with a cross product. The usual quadratic loses its digits long before the Moon.
