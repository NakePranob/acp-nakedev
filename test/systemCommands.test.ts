import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isSystemSlashCommand } from '../src/utils/systemCommands';

describe('isSystemSlashCommand', () => {
  it('matches /model', () => {
    assert.equal(isSystemSlashCommand('/model'), true);
  });

  it('matches /model with id', () => {
    assert.equal(isSystemSlashCommand('/model deepseek-v4'), true);
  });

  it('ignores normal chat', () => {
    assert.equal(isSystemSlashCommand('hello /model'), false);
    assert.equal(isSystemSlashCommand('/help'), false);
  });
});
