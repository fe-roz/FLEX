// client/src/modules/cave-ground.js: how deep a cave is below the ground. Made-up ground, no globe.
//   node tools/test_cave_ground.js
'use strict';
const assert = require('node:assert/strict');
const { test } = require('node:test');
const { planGroundGrid, gridHeight, gridCovers, gridFromLidar, depthBelowGround, binLidarGround, mergeLidarGround } = require('../client/src/modules/cave-ground.js');

/** A grid of 4 by 4 nodes, 10 m apart, on ground that climbs 1 m for each 10 m east. */
const slope = () => ({
  e0: 0, n0: 0, cell: 10, nx: 4, ny: 4, nodes: 16, mask: new Uint8Array(16).fill(1),
  h: Float32Array.from({ length: 16 }, (_, k) => 100 + k % 4),
});
// Degrees stand for metres, and a world point is its own east, north and height.
const FLAT_WORLD = { at: (e, n, h) => ({ e, n, h }), carto: (longitude, latitude) => ({ longitude, latitude }) };
global.window = { Cesium: {
  Cartesian3: class { static fromDegrees(x, y, z, _, out) { return Object.assign(out, { x, y, z }); } },
  Math: { toDegrees: value => value },
} };

test('the grid covers the cave and its margin, and a long thin cave leaves the rest empty', () => {
  const diagonal = Array.from({ length: 101 }, (_, i) => [i * 20, i * 20]).flat();
  const grid = planGroundGrid(diagonal, { margin: 60 });
  assert.ok(gridCovers(grid, 0, 0) && gridCovers(grid, 2000, 2000) && gridCovers(grid, 1000, 1050));
  assert.ok(!gridCovers(grid, 2000, 0) && !gridCovers(grid, -500, 0));
  assert.ok(grid.nodes < grid.nx * grid.ny / 4);
  assert.equal(planGroundGrid([]), null);
});

test('a cave spread over 200 km does not get a grid that fills the memory', () => {
  const grid = planGroundGrid([0, 0, 200000, 200000]);
  assert.ok(grid.nx * grid.ny < 2.1e6, `${grid.nx} x ${grid.ny}`);
});

test('ground between the nodes, next to a hole and off the grid', () => {
  const grid = slope();
  assert.ok(Math.abs(gridHeight(grid, 15, 12) - 101.5) < 1e-6);
  grid.h[1] = NaN;
  assert.ok(Math.abs(gridHeight(grid, 5, 1) - 100 - 0.05 / 0.55) < 1e-4, 'the other three corners, by how near they are');
  grid.h.fill(NaN);
  assert.ok(Number.isNaN(gridHeight(grid, 5, 5)));
  assert.ok(Number.isNaN(gridHeight(slope(), -1, 5)) && Number.isNaN(gridHeight(slope(), 5, 31)));
});

test('depth counts down from the ground: negative above it', () => {
  const grid = { ...slope(), frame: FLAT_WORLD };
  assert.equal(depthBelowGround(grid, 10, 10, 81), 20);
  assert.equal(depthBelowGround(grid, 10, 10, 106), -5);
  assert.ok(Number.isNaN(depthBelowGround(grid, 500, 10, 81)));
});

test('LiDAR ground: only points classed as ground count, and the terrain stays where there are none', async () => {
  const grid = { ...slope(), nx: 8, ny: 4, nodes: 32, mask: new Uint8Array(32).fill(1), h: new Float32Array(32).fill(100) };
  const unmoved = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const points = [[0, 0, 90, 2], [1, 1, 92, 2], [0, 0, 130, 5], [0, 0, 10, 7]];      // two ground, a tree, noise far below
  const cloud = { zScale: 1, toLonLat: (x, y) => [x, y], toScene: (lon, lat) => [lon, lat],
    nodes: [{ pos: points.flatMap(point => point.slice(0, 3)), cls: points.map(point => point[3]), m: unmoved }] };
  const { sum, cnt, points: used } = await binLidarGround(grid, FLAT_WORLD, [cloud]);
  assert.equal(used, 2);

  const { grid: merged, share } = mergeLidarGround(grid, sum, cnt);
  assert.deepEqual([merged.h[0], merged.h[2], merged.h[3]], [91, 91, 100], 'the mean, also up to two cells away, then the terrain');
  assert.ok(gridFromLidar(merged, 0, 0) && !gridFromLidar(merged, 70, 0));
  assert.equal(share, 9 / 32);
  assert.equal(grid.h[0], 100, 'the terrain grid itself is unchanged');
});
