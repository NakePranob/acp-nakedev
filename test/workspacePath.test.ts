import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isPathUnderRoots } from '../src/core/pathRoots';

describe('isPathUnderRoots', () => {
  it('accepts paths under listed roots', () => {
    assert.equal(isPathUnderRoots('/proj/src/app.ts', ['/proj', '/other']), true);
  });

  it('rejects paths outside roots', () => {
    assert.equal(isPathUnderRoots('/etc/passwd', ['/proj']), false);
  });

  it('matches exact root path', () => {
    assert.equal(isPathUnderRoots('/proj', ['/proj']), true);
  });
});
