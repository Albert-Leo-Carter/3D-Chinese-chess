#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const enginePath = path.join(root, 'assets', 'sound-engine.js');
const htmlPath = path.join(root, 'sound-lab.html');
const START = '<!-- SOUND_ENGINE_START -->';
const END = '<!-- SOUND_ENGINE_END -->';

function syncSoundLab({ check = false } = {}) {
  const source = fs.readFileSync(enginePath, 'utf8').trim();
  const html = fs.readFileSync(htmlPath, 'utf8');
  const start = html.indexOf(START);
  const end = html.indexOf(END);
  if (start < 0 || end < 0 || end < start) {
    throw new Error(`试听页缺少 ${START} / ${END} 标记`);
  }
  const blockStart = start + START.length;
  const before = html.slice(0, blockStart);
  const after = html.slice(end);
  const replacement = `\n    <script>\n${source}\n    </script>\n    `;
  const updated = before + replacement + after;
  const current = html.slice(blockStart, end);
  const expected = replacement;
  if (check) return current === expected;
  if (current !== expected) fs.writeFileSync(htmlPath, updated, 'utf8');
  return true;
}

if (require.main === module) {
  const check = process.argv.includes('--check');
  if (check && !syncSoundLab({ check: true })) {
    console.error('sound-lab.html 内联引擎与 assets/sound-engine.js 不一致，请运行 node tools/sync-sound-lab.js');
    process.exitCode = 1;
  } else {
    syncSoundLab();
    console.log(check ? '试听页内联声音引擎一致。' : '已同步试听页内联声音引擎。');
  }
}

module.exports = { syncSoundLab, START, END };
