import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  additionalRootsBesides,
  sessionDirectoryParamsFromRoots,
} from '../src/core/sessionDirectories';

describe('sessionDirectoryParamsFromRoots', () => {
  it('excludes cwd from additional roots', () => {
    assert.deepEqual(
      additionalRootsBesides('/proj', ['/proj', '/other']),
      ['/other'],
    );
  });

  it('omits additionalDirectories when only cwd', () => {
    assert.deepEqual(sessionDirectoryParamsFromRoots('/proj', ['/proj']), {
      cwd: '/proj',
      additionalDirectories: [],
    });
  });

  it('includes other workspace folders', () => {
    assert.deepEqual(
      sessionDirectoryParamsFromRoots('/a', ['/a', '/b', '/c']),
      { cwd: '/a', additionalDirectories: ['/b', '/c'] },
    );
  });
});
