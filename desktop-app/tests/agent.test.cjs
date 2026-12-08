const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const main = fs.readFileSync(path.join(__dirname, '../main.cjs'), 'utf8');
const preload = fs.readFileSync(path.join(__dirname, '../preload.cjs'), 'utf8');
const integration = fs.readFileSync(path.join(__dirname, '../integration.js'), 'utf8');

test('chat uses real provider streaming and supports cancellation', () => {
  assert.match(main, /api\/models\/qwen\/stream/);
  assert.match(main, /stream:\s*true/);
  assert.match(main, /response\.output_text\.delta/);
  assert.match(main, /provider:stream-update/);
  assert.match(preload, /cancelChatStream/);
  assert.match(integration, /chatStream\(/);
});

test('Agent mode has guarded workspace, terminal, web, and package tools', () => {
  for (const tool of ['list_files', 'read_file', 'search_workspace', 'write_file', 'run_terminal', 'web_search', 'read_url', 'search_libraries']) {
    assert.ok(main.includes(`- ${tool} `), `missing prompt for ${tool}`);
  }
  assert.match(main, /register\('agent:tool'/);
  assert.match(integration, /bridge\.runAgentTool\(call\)/);
  assert.match(main, /showMessageBox\(mainWindow[\s\S]*?تأكيد كتابة ملف من وضع Agent/);
  assert.match(main, /executeConfirmedCommand\(input\.command\)/);
  assert.match(main, /registry\.npmjs\.org/);
  assert.match(main, /pypi\.org/);
});

test('web search is routed through Genisi tools API and agent calls are iterated with a limit', () => {
  assert.match(main, /api\/tools\/web-search/);
  assert.match(main, /api\/tools\/read-url/);
  assert.match(integration, /while \(agentMode\)/);
  assert.match(integration, /toolTurns >= 8/);
});
