// A stand-in for a Potree point cloud's profile request that behaves as the real one does (PotreeCopied
// ProfileRequest.js), for tests without Potree: an octree-like chain of nodes, a queue the request pops one node from
// per update(), a node not yet loaded is loaded and put back as the same queue entry, and a served node's whole
// subtree is walked into the queue again each time. That last habit is what hands a node d levels down over
// 2^(d-1) times unless the caller stops it (section-math.js serveOnce).
//
//   const pc = fakeProfileCloud('Cloud A', levels)      levels: [[ [x, y, z, class], … ] per level], one node a level
//   pc.getPointsInProfile(profile, null, { onProgress, onFinish, onCancel }) → request with update(), cancel()
//   pc.served: how many times each level's node was handed over
// Positions come back less pc.position, as Potree's do. Made-up returns only.
'use strict';
module.exports = function fakeProfileCloud(name, levels, { position = { x: 0, y: 0, z: 0 }, zs = 1 } = {}) {
  const pc = { name, position, matrixWorld: { elements: Object.assign(new Array(16).fill(0), { 10: zs }) }, profileRequests: [], served: levels.map(() => 0) };
  let root = null;
  for (let l = levels.length - 1; l >= 0; l--) root = { level: l, loaded: false, pts: levels[l], children: root ? [root] : [] };
  pc.getPointsInProfile = (profile, maxDepth, cb) => {
    const [a, b] = profile.points, half = profile.width / 2;
    const inside = p => p[0] >= Math.min(a.x, b.x) && p[0] <= Math.max(a.x, b.x) && Math.abs(p[1] - a.y) <= half;
    const req = { pointcloud: pc,
      priorityQueue: { content: [], push(e) { this.content.push(e); }, pop() { return this.content.shift(); }, size() { return this.content.length; } },
      traverse(node) { const stack = node.children.slice(); while (stack.length) { const n = stack.pop(); req.priorityQueue.push({ node: n, weight: 1 }); n.children.forEach(c => stack.push(c)); } },
      finish(how) { const i = pc.profileRequests.indexOf(req); if (i >= 0) pc.profileRequests.splice(i, 1); how({ request: req }); },
      cancel() { req.finish(cb.onCancel); },
      update() {
        const q = req.priorityQueue;
        if (q.size()) {
          const el = q.pop(), node = el.node;
          if (!node.loaded) { node.loaded = true; q.push(el); }           // Potree: node.load(), the same entry back in the queue
          else {
            pc.served[node.level]++;
            const part = node.pts.filter(inside);
            if (part.length) {
              const pos = new Float32Array(part.length * 3), classification = new Uint8Array(part.length);
              part.forEach((p, i) => { pos[i * 3] = p[0] - position.x; pos[i * 3 + 1] = p[1] - position.y; pos[i * 3 + 2] = p[2] * zs - position.z; classification[i] = p[3]; });
              cb.onProgress({ request: req, points: { segments: [{ points: { numPoints: part.length, data: { position: pos, classification } } }] } });
            }
            req.traverse(node);                                            // every served node walks its subtree in again
          }
        }
        if (!q.size()) req.finish(cb.onFinish);
      } };
    req.priorityQueue.push({ node: root, weight: Infinity });
    pc.profileRequests.push(req);
    return req;
  };
  return pc;
};
