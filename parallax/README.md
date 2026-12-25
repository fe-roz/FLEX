# Parallax

A test app: one 3D view that goes from the whole Earth to the LiDAR points under a cliff, with simple versions of FLEX's features around it. It shares nothing with FLEX except one file it reads (`viewer_build/libs/flexlib.js`, FLEX's own rules for project history), and FLEX does not use anything in here. Deleting this folder removes it completely.

## Build and open

    cd parallax && npm install && npm run build

This makes `dist/Parallax.html`, one file with everything in it. Open it in Chrome. `npm run check` checks the types.

## Rules

- **A project opens as a copy.** The browser hands over the files to read and gives no way to write, so a project folder cannot change. What is made in Parallax is kept in that browser (IndexedDB) and leaves it only through Save.
- **No LiDAR point is dropped.** Noise and deep points are read in full in the squares around you. Farther away points are thinned by distance, and the status line says how far the full read goes. Colors never hide points; the height filter starts open.
- **Z, X and C put a point exactly where the camera is.**
- **What leaves the computer:** requests for LiDAR and map tiles of the area in view (USGS and AWS, Esri), a place search when "Search places online" is pressed, a forecast when its button is pressed.

## Where things are

| Folder | What |
|---|---|
| `src/core` | `model.ts`: one structure for everything (points, tracks, areas, underground polygons, caves, shapes, maps, pictures, documents), one store, one undo. `commands.ts`: one table that the keys, the search and the key list read. |
| `src/view` | The Earth (`globe.ts`), points and drawing (`view.ts`), moving (`controls.ts`), drawing of items (`features.ts`). |
| `src/lidar` | Reading USGS and local LiDAR, ground, and the four scores: terrain, lead, vegetation, noise. Runs in workers. |
| `src/io` | Files in and out, FLEX projects, surveys, the walking route. |
| `src/ui` | Search, side view, overview map, document reader, styles. |
| `test` | `smooth.cjs`: frame times on a real graphics card. `save.ts` saves the points of an area to a file, `lit.ts` scores them without a browser, `area.ts` prints how an area is scored, `again.ts` and `pass-by.ts` check that leaving a place and coming back changes no color. |

A new kind of thing needs an entry in `KINDS` and a drawer in `features.ts`. Lists, saving, undo, search and selecting then work for it.

## Not here yet

Phone, CalTopo, trips, surface surveys, offline maps, jobs on another computer, control points of caves, choosing an area to analyze and reviewing its leads one by one.
