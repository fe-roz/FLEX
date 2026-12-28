#!/usr/bin/env python3
"""Every hillshade FLEX makes from heights is lit from the north-west: a hill looks like a hill and a pit like a pit.
Lit from the other side, the eye turns the two around. Made-up ground: a round hill and a round pit.
The hillshades drawn in JavaScript: tools/test_terrain_tiles.js (terrain) and tools/browser_menu/check_map_layers.js
(an added height file).

    python3 tools/test_hillshade_light.py
"""
import os
import sys

import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'))
import area_maps                    # noqa: E402
import export_terrain as et         # noqa: E402
import route_cost                   # noqa: E402
import veg_shapes                   # noqa: E402

passed = failed = 0


def check(label, good, info=''):
    global passed, failed
    if good:
        passed += 1
    else:
        failed += 1
        print('FAIL', label, info)


N, CELL = 120, 1.0
east = np.arange(N) - N / 2 + 0.5
E, Nth = np.meshgrid(east, east)                      # row 0 = south
HILL = np.where(np.hypot(E, Nth) < 45, 45 - np.hypot(E, Nth), 0) * 0.5
GROUND = {'hill': HILL, 'pit': -HILL}                 # south-up


def sides(img):
    """Mean brightness on the north-west and the south-east side of the middle, of a picture with north up."""
    img = np.asarray(img, dtype=float)
    if img.ndim == 3:
        img = img[..., 0]
    h, w = img.shape
    a, b, c, d = [int(round(f * h)) for f in (0.32, 0.38, 0.62, 0.68)]
    return img[a:b, a:b].mean(), img[c:d, c:d].mean()


def lidar(z):
    """The hillshade of a phone map, from points: one a cell, through the export's own gridding."""
    grid = et.UtmGrid(500000.0, 4000000.0, 500000.0 + N, 4000000.0 + N, 14)
    x, y = 500000.0 + N / 2 + E.ravel(), 4000000.0 + N / 2 + Nth.ravel()
    return et.build_lidar_hillshade(x, y, z.ravel(), grid, float(N * N), progress=lambda m: None)[0]


def terrain(z):
    grid = et.UtmGrid(500000.0, 4000000.0, 500000.0 + N, 4000000.0 + N, 14)
    return et.dem_hillshade(z.T.astype(np.float32), CELL, grid, progress=lambda m: None)[0]


WAYS = {
    'phone map, from the LiDAR': lidar,
    'phone map, from the terrain': terrain,
    'area maps and the ridgewalking export (Process)': lambda z: area_maps.slope_shade(z, CELL)[1][::-1] * 255,
    'route pictures': lambda z: route_cost._hillshade(z[::-1].astype(np.float32), CELL),
    'vegetation preview': lambda z: veg_shapes.hillshade(z[::-1], CELL) * 255,
}
for name, way in WAYS.items():
    for shape, z in GROUND.items():
        nw, se = sides(way(z))
        lit = nw > se + 15 if shape == 'hill' else se > nw + 15
        check(f'{name}: a {shape} looks like a {shape}', lit, f'north-west side {nw:.0f}, south-east side {se:.0f}')

print(f'{passed} passed, {failed} failed')
sys.exit(1 if failed else 0)
