// Makes the made-up maps the tests import, with the exporter's own generator.
// Kept between runs in work/ (ignored by git); delete it to make them again.
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const WORK = path.join(__dirname, 'work');
const GENERATOR = path.join(__dirname, '..', 'make_synthetic_export.py');
// Real exports also carry a manifest, which the generator leaves out.
const ADD_MANIFEST = 'import sys; sys.path.insert(0, sys.argv[1]); import export_update; export_update.add_manifest(sys.argv[2])';
const MAPS = {
  small: ['--name', 'Cave Ridge', '--docs', '--inventories'],
  tiled: ['--name', 'Tiled Ridge', '--extent-km', '12'],
};

for (const [folder, options] of Object.entries(MAPS)) {
  const out = path.join(WORK, folder);
  if (fs.existsSync(path.join(out, 'caves.json'))) continue;
  const python = process.env.PYTHON || 'python3';
  execFileSync(python, [GENERATOR, out, ...options], { stdio: 'inherit' });
  const zip = path.join(WORK, `FLEX-${options[1].replace(' ', '-')}.zip`);
  execFileSync(python, ['-c', ADD_MANIFEST, path.join(__dirname, '..', '..'), zip], { stdio: 'inherit' });
}
