// Made-up things of every kind around a place, to try everything without any real data.
import type { Item, P3, Store } from '../core/model';
import { readPlt } from './survey';
export async function examples(make: Store['make'], mid: P3, heights: (at: Float64Array) => Promise<{ z: Float32Array }>): Promise<Item[]> {
  const kx = 1 / (111320 * Math.cos(mid[1] * Math.PI / 180)), ky = 1 / 111320, at = (x: number, y: number, h: number | null = null): P3 => [mid[0] + x * kx, mid[1] + y * ky, h], z = (await heights(new Float64Array([mid[0], mid[1]]))).z[0], from = 'Examples', F = 1 / .3048;
  // a made-up cave: a shaft, a passage that turns and drops, and a side branch
  const P: [string, number, number, number, number[]][] = [['A1', 0, 0, 0, [1, 1, 1, 1]], ['A2', 1, 2, -14, [2, 6, 1, 2]], ['A3', 14, 9, -17, [2, 3, 1, 3]], ['A4', 31, 7, -21, [4, 5, 2, 3]], ['A5', 47, 18, -23, [6, 8, 2, 5]], ['A6', 60, 34, -31, [2, 3, 1, 2]], ['A7', 78, 41, -38, [1, 2, 1, 1]]], B: typeof P = [['A5', 47, 18, -23, [6, 8, 2, 5]], ['B1', 58, 6, -25, [2, 2, 1, 2]], ['B2', 74, -4, -24, [3, 4, 1, 2]], ['B3', 80, -22, -29, [1, 1, 1, 1]]];
  const row = (c: string, p: any[]) => `${c} ${((p[2] as number) * F).toFixed(2)} ${((p[1] as number) * F).toFixed(2)} ${((p[3] as number) * F).toFixed(2)} S${p[0]} P ${p[4].map((v: number) => (v * F).toFixed(1)).join(' ')} I 0`, plt = ['NMAIN D 6 1 2020 CMade-up main passage', ...P.map((p, i) => row(i ? 'D' : 'M', p)), 'NSIDE D 6 2 2020 CMade-up side passage', ...B.map((p, i) => row(i ? 'D' : 'M', p)), ';LEAD\tB3\t{"d":"Too tight, air blowing out"}', ';LEAD\tA7\t{"d":"Climb up, not done"}'].join('\n');
  const cave = readPlt(plt, { anchor: { station: 'A1', lon: mid[0], lat: mid[1], h: z } });
  return [make('cave', { name: 'Example Cave', from, data: cave }),
    make('polygon', { name: 'Example room', from, pts: [at(41, 12, z - 25), at(50, 10, z - 25), at(56, 18, z - 25), at(51, 26, z - 25), at(42, 23, z - 25)], data: { tall: 7 } }),
    make('point', { name: 'S: Example small', from, pts: [at(-20, 12)], data: { size: 'S' } }), make('point', { name: 'M: Example medium', from, pts: [at(-34, -8)], data: { size: 'M' } }), make('point', { name: 'L: Example large, in the air', from, pts: [at(-10, 40, z + 12)], data: { size: 'L' } }), make('point', { name: 'Example gear chest', from, pts: [at(-4, -6)], data: { chest: ['2 ropes', '1 drill'] } }),
    make('track', { name: 'Example trail', from, pts: [at(-120, -60), at(-90, -30), at(-55, -34), at(-30, -18), at(-2, -3)] }), make('area', { name: 'Example area', from, pts: [at(-100, 20), at(-60, 80), at(20, 75), at(5, 25), at(-50, 10)] }),
    make('shape', { name: 'Example shaft', from, pts: [at(30, -45, z - 12)], data: { form: 'tube', size: [5, 5, 16], turn: 0 } }), make('shape', { name: 'Example block', from, pts: [at(55, -50)], data: { form: 'box', size: [8, 5, 4], turn: 25 } })];
}
