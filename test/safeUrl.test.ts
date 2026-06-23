import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { isSafeExternalUrl } from '../src/utils/safeUrl';

describe('isSafeExternalUrl', () => {
  it('allows http and https', () => {
    assert.equal(isSafeExternalUrl('https://example.com'), true);
    assert.equal(isSafeExternalUrl('http://localhost:3000/path'), true);
  });

  it('rejects javascript and file URLs', () => {
    assert.equal(isSafeExternalUrl('javascript:alert(1)'), false);
    assert.equal(isSafeExternalUrl('file:///etc/passwd'), false);
    assert.equal(isSafeExternalUrl('not-a-url'), false);
  });
});
