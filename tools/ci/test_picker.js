// Finds which test files a change can affect, from the code itself: a test needs every repo file it names
// (require, import, a path or file name in quotes), and every file those files name in turn.
// Nothing to keep up to date by hand: a new test or a new file is picked up as it is.
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const CODE = /\.(js|mjs|py|html)$/;
const VIEWER = 'viewer_build/viewer.html', VIEWER_LIBS = 'viewer_build/libs/';
const NOT_OURS = /^PotreeCopied\/|\.min\.js$/;       // other people's code: a test can need it, but it is not read
// A change here can affect any test, so everything runs.
const AFFECTS_ALL = /^(tools\/ci\/|tools\/run_tests\.js$|\.github\/workflows\/|package(-lock)?\.json$)/;

const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\n').filter(Boolean);
const repoFiles = () => git('ls-files', '--cached', '--others', '--exclude-standard').filter(file => fs.existsSync(path.join(ROOT, file)));

/** The code without its comments: a file named in a comment is not a file that is used. */
function withoutComments(file, code) {
  if (file.endsWith('.py')) return code.replace(/^\s*("""|''')[^]*?\1/, '').replace(/^\s*#.*$/gm, '');
  return code.replace(/^\s*\/\*[^]*?\*\/\s*$/gm, '').replace(/^\s*\/\/.*$/gm, '').replace(/<!--[^]*?-->/g, '');
}

/** Names in the code that could be repo files. A test needs every file it names; other code only what it loads or runs. */
function namesIn(file, code) {
  const names = new Set();
  const add = (pattern, ending = '') => { for (const [, name] of code.matchAll(pattern)) names.add(name + ending); };
  const anyFile = /([\w-]+(?:\.[\w-]+)*\.(?:js|mjs|py|html|css|vs|fs|kt|kts|json))\b/g;

  if (file.startsWith('tools/') || isTest(file)) {
    add(anyFile);
    add(/\bimport\s+(\w+)/g, '.py');                    // Python inside a JavaScript test
  }
  if (/\.m?js$/.test(file)) {
    add(/(?:\brequire\(|\bfrom\s|\bimport\s?\(?)\s*['"][./][^'"]*?([\w.-]+)\.m?js['"]/g, '.js');
    add(/\brequire\(\s*['"][./][^'"]*?([\w-]+)['"]/g, '.js');
    add(/['"/]([\w-]+\.py)['"]/g);                       // the scripts it runs
  }
  if (file.endsWith('.html')) add(/<script\b[^>]*\bsrc="(?!https?:)[^"]*?([\w.-]+\.m?js)"/g);     // index.html loads most of the desktop app
  if (file.endsWith('.py')) {
    add(/^\s*(?:from|import)\s+(\w+)/gm, '.py');
    add(/['"/]([\w-]+\.(?:py|html))['"]/g);          // the scripts it runs, the viewer it fills in
    for (const [, list] of code.matchAll(/^\s*import\s+(\w+(?:\s*,\s*\w+)+)/gm)) list.split(',').forEach(name => names.add(name.trim() + '.py'));
  }
  return names;
}

/** { file: Set of the repo files it names }, for files that may be deleted by now. A name shared by several files stands for all of them. */
function readLinks(files) {
  const byName = new Map();
  for (const file of files) {
    const name = path.basename(file);
    byName.set(name, [...(byName.get(name) || []), file]);
  }
  const links = new Map();
  for (const file of files) {
    const uses = new Set();
    if (CODE.test(file) && !NOT_OURS.test(file) && fs.existsSync(path.join(ROOT, file))) {
      const code = withoutComments(file, fs.readFileSync(path.join(ROOT, file), 'utf8'));
      for (const name of namesIn(file, code)) (byName.get(name) || []).forEach(used => uses.add(used));
    }
    if (file === VIEWER) files.filter(lib => lib.startsWith(VIEWER_LIBS)).forEach(lib => uses.add(lib));
    links.set(file, uses);
  }
  return links;
}

/** Every file a test needs, itself included. Other tests are left out: a test never runs because of another test. */
function filesNeededBy(test, links) {
  const needed = new Set([test]), queue = [test];
  while (queue.length) {
    for (const file of links.get(queue.pop()) || []) {
      if (needed.has(file) || isTest(file)) continue;
      needed.add(file);
      queue.push(file);
    }
  }
  return needed;
}

const isTest = file => /^(tools\/|tools\/flexfield_tests\/)?test_[^/]+\.(js|mjs|py)$/.test(file) || /^tools\/browser_menu\/check_[^/]+\.js$/.test(file) || /^tools\/iphone_tests\/.*\.test\.js$/.test(file);

module.exports = { ROOT, AFFECTS_ALL, git, repoFiles, readLinks, filesNeededBy, isTest };
