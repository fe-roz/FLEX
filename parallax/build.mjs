// Builds everything into one page that opens without a server: dist/Parallax.html
import { build } from 'esbuild';
import fs from 'node:fs';
const common = { bundle: true, minify: true, format: 'iife', target: 'chrome115', loader: { '.wasm': 'binary' }, write: false, logLevel: 'warning', define: { 'process.env.NODE_ENV': '"production"' }, external: ['fs', 'path', 'crypto', 'url', 'module', 'node:*'] };
const text = async f => (await build({ ...common, entryPoints: [f] })).outputFiles[0].text;
const strip = s => s.replace(/<\/script/gi, '<\\/script');
const font = p => fs.readFileSync(p).toString('base64');
const dec = await text('src/lidar/decode.ts'), brain = await text('src/lidar/brain-worker.ts');
const main = (await build({ ...common, entryPoints: ['src/main.ts'], define: { ...common.define, __DECODE__: JSON.stringify(dec), __BRAIN__: JSON.stringify(brain) } })).outputFiles[0].text;
const css = fs.readFileSync('src/ui/style.css', 'utf8').replace('__F400__', font('src/ui/jbm400.woff2')).replace('__F600__', font('src/ui/jbm600.woff2'));
let html = fs.readFileSync('src/index.html', 'utf8');
html = html.replace('/*CSS*/', () => css).replace('/*JS*/', () => strip(main));
fs.mkdirSync('dist', { recursive: true }); fs.writeFileSync('dist/Parallax.html', html);
console.log('built', (html.length / 1e6).toFixed(2), 'MB');
