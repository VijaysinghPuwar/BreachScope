// Who made the pictures and catalogues behind the globe and the space view.
// scripts/build-imagery.mjs downloads them and makes the smaller copies we serve.

/** Name and maker, what it is used for, licence, site, address. */
export type Credit = readonly [
  source: string,
  use: string,
  licence: string,
  site: string,
  url: string,
];

export const pictureCredits: readonly Credit[] = [
  [
    'NASA Blue Marble and Black Marble, from NASA GIBS',
    'The Earth by day and its lights at night (2016)',
    'Free to use',
    'nasa-gibs.github.io',
    'https://nasa-gibs.github.io/gibs-api-docs/',
  ],
  [
    'NASA Scientific Visualization Studio, Deep Star Maps 2020',
    'The Milky Way in the sky',
    'Free to use',
    'svs.gsfc.nasa.gov',
    'https://svs.gsfc.nasa.gov/4851',
  ],
  [
    'NASA Scientific Visualization Studio, Moon Kit',
    'The Moon, from Lunar Reconnaissance Orbiter',
    'Free to use',
    'svs.gsfc.nasa.gov',
    'https://svs.gsfc.nasa.gov/4720',
  ],
  [
    'HYG star catalogue 4.1, David Nash',
    '8,920 stars: place, distance, brightness, colour',
    'CC BY-SA 4.0',
    'astronexus.com',
    'https://www.astronexus.com/projects/hyg',
  ],
  [
    'Sloan Digital Sky Survey, data release 18',
    '27,000 galaxies and quasars',
    'Free to use',
    'sdss.org',
    'https://www.sdss.org/dr18/',
  ],
  [
    'Solar System Scope, from NASA data',
    'The Sun, Mercury, Venus, Mars, Jupiter, Saturn, Uranus and Neptune. Neptune recoloured after Irwin et al. 2024',
    'CC BY 4.0',
    'solarsystemscope.com',
    'https://www.solarsystemscope.com/textures/',
  ],
  [
    'NASA, JHUAPL, SwRI, JPL-Caltech, LPI and USGS',
    'Pluto, Triton, Io and Callisto. Parts no spacecraft has seen are filled with nearby colours',
    'Public domain',
    'photojournal.jpl.nasa.gov',
    'https://photojournal.jpl.nasa.gov/',
  ],
  [
    'Björn Jónsson, from NASA pictures',
    'Ganymede',
    'Free with credit',
    'bjj.mmedia.is',
    'https://bjj.mmedia.is/',
  ],
  [
    'NASA/JPL-Caltech/ESO/R. Hurt',
    'The Milky Way from above, an artist’s impression',
    'CC BY 4.0',
    'eso.org',
    'https://www.eso.org/public/images/eso1339g/',
  ],
  [
    'NASA, ESA and the Hubble Heritage Team (STScI/AURA); S. Beckwith (STScI) for M51; K. D. Kuntz and others for M101',
    'Photographs of M51, M81, M82, M101, M104 and NGC 1300',
    'CC BY 4.0',
    'esahubble.org',
    'https://esahubble.org/images/',
  ],
  [
    'ESO; ESO/VMC Survey (Magellanic Clouds); ESO/J. Emerson/VISTA (NGC 253); Chris Mihos/ESO (M87)',
    'Photographs of the Magellanic Clouds, M33, M87, NGC 253, NGC 6822 and Centaurus A',
    'CC BY 4.0',
    'eso.org',
    'https://www.eso.org/public/outreach/copyright/',
  ],
  [
    'Adam Evans',
    'Photograph of Andromeda (M31)',
    'CC BY 2.0',
    'commons.wikimedia.org',
    'https://commons.wikimedia.org/wiki/File:Andromeda_Galaxy_(with_h-alpha).jpg',
  ],
];
