import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DEFAULT_AGENTS } from '../src/core/agent/defaultAgents.ts';

test('package.json acp.agents default matches DEFAULT_AGENTS', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8'));
  const configured = pkg.contributes.configuration.properties['acp.agents'].default;
  assert.deepEqual(configured, DEFAULT_AGENTS);
});
