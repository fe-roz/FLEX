// How much one return looks like each of terrain, a lead, vegetation and noise. Plain rules, all soft: every cue moves a
// score a little, no cue decides alone, and nothing here ever hides a point. The four scores add up to 1.
export type Cues = {
  h: number;            // height above the ground, straight up (m), NaN = no ground known here
  b: number;            // metres behind the rock face around it, NaN for a point that is not under the ground
  slope: number;        // tan of the ground slope
  level: number;        // cell size step the ground was read at (0 = finest)
  cls: number; rn: number; nr: number;
  dip: number;          // how far it lies under the lid of a hole in the ground (hollow.ts), square to the slope (m)
  hole: number;         // how deep that hole is
  pulses: number;       // other laser pulses that hit within reach of this point, below the ground
  lines: number;        // flight lines among them (this one included)
  pair: boolean;        // its only company is the very next or previous pulse of the same line: a known noise pattern
  pattern: boolean;     // its flight pass is scattering returns deep under the ground here and no other pass sees them
  chain: number;        // 0..1, how well the returns above it, in line with it, speak for it
  lonely: number;       // 0..1, 1 = nothing at all around it (points above the ground)
  dense: number;        // 0..1, 1 = the full point density is loaded here, so "alone" really means alone
};
export type Scores = [number, number, number, number]; // terrain, lead, vegetation, noise

const sm = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function perpendicular(h: number, slope: number) { return h / Math.sqrt(1 + slope * slope); }

/** How well the pulses around a return behind the ground speak for it. */
export function goodness(c: Cues) { return Math.min(1, (1 - Math.exp(-c.pulses / 2.2)) * (c.lines > 1 ? 1.2 : 1)); }

export function score(c: Cues, why?: string[]): Scores {
  let t = 0, l = 0, v = 0, n = 0;
  const noiseClass = c.cls === 7 || c.cls === 18;
  if (c.h !== c.h) {                                   // no ground to measure from: only the class and the company speak
    if (c.cls === 2) t = 1; else if (c.cls >= 3 && c.cls <= 6) v = 1; else if (noiseClass) { l = c.cls === 7 ? 0.25 : 0; n = 0.75; } else { t = 0.5; v = 0.5; }
    why?.push('No ground returns nearby to measure from');
    return norm(t, l, v, n);
  }
  const p = perpendicular(c.h, c.slope);
  const tol = 0.22 + 0.10 * Math.min(3, c.slope) + [0, 0.35, 1.5, 8][Math.max(0, c.level)];   // rough or coarsely known ground forgives more
  t = Math.exp(-((p / (tol * 1.6)) ** 2));
  v = sm(tol, tol + 0.9, p);
  const known = noiseClass ? 1 : sm(0.1, 0.55, c.dense);              // far away only a few points are loaded: too little to call a lead or noise
  const steep = sm(0.8, 1.8, c.slope), off = c.b === c.b ? c.b : 0;     // on steep rock a metre behind the face is still mostly face
  const deep = sm(0.6 + 0.4 * steep, 2.2 + 1.1 * steep, off - 0.35 * c.level), below = deep * known;
  if (c.b === c.b) { t = (1 - deep) + 0.5 * (deep - below); v = 0; }

  if (c.b === c.b && deep < 0.5) why?.push(off < 0.35 ? 'Under the ground read straight down, but on the rock face around it' : `Only ${off.toFixed(1)} m behind the rock face around it`);
  if (below > 0) {
    const own = goodness(c) * (c.pair ? 0.55 : 1), held = !c.pattern && c.chain > own, good = c.pattern ? 0.04 : Math.max(goodness(c), c.chain), pair = c.pair && !held;
    l += below * ((c.pattern ? 0 : 0.18) + 0.95 * good) * (pair ? 0.55 : 1);
    n += below * (1 - good) * (0.35 + 0.6 * c.dense) + (pair ? 0.45 * below : 0) + (noiseClass ? 0.06 * below : 0) + (c.pattern ? 0.5 * below : 0);
    if (deep >= 0.5) why?.push(`${off.toFixed(1)} m behind the ground or rock face`);
    if (c.pattern) why?.push('Its flight pass scatters returns deep under the ground here, and no other pass sees them: patterned noise');
    else why?.push(c.pulses ? `${c.pulses} other pulse${c.pulses > 1 ? 's' : ''} hit close by${c.lines > 1 ? `, from ${c.lines} flight lines` : ''}` : 'No other pulse hit close by');
    if (held) why?.push('Returns above it, in line up to the surface, belong to a real group: judged as part of the same feature');
    if (pair) why?.push('Its only company is the next pulse of the same line, a known noise pattern');
    if (c.dense < 0.6) why?.push('Not every point is loaded here yet, so "alone" is a weak clue');
  } else if (p > tol) why?.push(`${c.h.toFixed(1)} m above the ground`);
  else if (c.b !== c.b) why?.push('On the ground surface');

  const d = sm(.2, 1.1, c.dip) * sm(1.1, 2.4, c.hole) * (p < 1 ? 1 : 1 - sm(1, 2.5, p)) * (c.b > 0.5 ? 1 - Math.exp(-c.pulses / 2.2) : 1) * (c.pair ? 0.4 : 1);      // a lone return far down is not a hole
  if (d > 0 && !c.pattern) { l += 1.5 * d; t *= 1 - 0.85 * d; v *= 1 - 0.8 * d; why?.push(`It is ${c.dip.toFixed(1)} m down in a hole about ${c.hole.toFixed(0)} m deep, with higher ground close by on every side`); }

  if (c.lonely > 0 && p > 2) { n += 1.6 * c.lonely * c.dense * sm(2, 8, p); if (c.lonely > 0.5) why?.push('Nothing around it in the air'); }
  // the USGS class is a hint, never the answer
  if (c.cls === 2 && Math.abs(p) < 2) t += 0.25 * (1 - d);
  else if (c.cls >= 3 && c.cls <= 5 && p > 0) v += 0.2 * (1 - d);
  else if (c.cls === 18) { n += 2; why?.push('USGS calls it high noise (18)'); }
  else if (c.cls === 7) { if (p > -tol) n += 0.25; why?.push('USGS calls it low noise (7)'); }
  if (c.rn < c.nr) v += 0.12 * (p > tol ? 1 : 0);
  // on a cliff, "above the ground" is often just more rock: solid hits there are shared between terrain and vegetation
  const cliff = sm(1, 2.2, c.slope) * (c.nr === 1 ? 0.65 : 0.4);
  if (cliff > 0.05 && v > 0 && p > tol) { t += v * cliff; v *= 1 - cliff; why?.push('Steep face: rock and plants are hard to tell apart here'); }
  return norm(t, l, v, n);
}
function norm(t: number, l: number, v: number, n: number): Scores { const s = t + l + v + n || 1; return [t / s, l / s, v / s, n / s]; }
