import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseModelCommandOutput } from '../src/utils/parseModelOutput';

describe('parseModelCommandOutput', () => {
  it('parses switched model', () => {
    assert.deepEqual(parseModelCommandOutput('Model switched to: foo-bar'), {
      model: 'foo-bar',
      provider: null,
    });
  });

  it('parses current model and provider', () => {
    assert.deepEqual(
      parseModelCommandOutput('Current model: m1\nProvider: opencode-zen'),
      { model: 'm1', provider: 'opencode-zen' },
    );
  });
});
