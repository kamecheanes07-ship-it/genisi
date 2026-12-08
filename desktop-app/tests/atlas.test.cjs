const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const prompts = require('../atlas-prompts.json');

test('Atlas desktop prompt bundle matches the active Genisi.web.app prompt source', () => {
  const webPrompt = fs.readFileSync(path.join(__dirname, '../../static/index.html'), 'utf8').replace(/\r\n/g, '\n');
  assert.equal(crypto.createHash('sha256').update(webPrompt).digest('hex'), prompts.sourceSha256);
  assert.match(prompts.atlasCore, /GENISI 4 ATLAS — UNIFIED FLAGSHIP INTELLIGENCE SYSTEM/);
  assert.match(prompts.thinkProtocol, /REASONING PROTOCOL/);
  assert.ok(prompts.playbooks.general);
  assert.ok(prompts.outputQualityGuard.length > 3000);
  assert.ok(prompts.filePrompt.includes('OFFICE FILE CREATION'));
  assert.ok(prompts.mediaPromptRefiners.image_gen && prompts.mediaPromptRefiners.video_gen);
});

test('Genisi AI launches the regular Genisi web app as its packaged entry point', () => {
  const main = fs.readFileSync(path.join(__dirname, '../web-main.cjs'), 'utf8');
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../package.json'), 'utf8'));
  assert.equal(pkg.main, 'web-main.cjs');
  assert.match(main, /https:\/\/genisi\.web\.app\//);
  assert.match(main, /window\.loadURL\(APP_URL\)/);
  assert.match(main, /nodeIntegration: false/);
  assert.match(main, /contextIsolation: true/);
});
