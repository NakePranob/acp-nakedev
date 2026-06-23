import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  guessMimeType,
  isTextLikePath,
  resolveAttachCapabilities,
  summarizeAttachments,
  type PendingAttachment,
} from '../src/core/attachmentUtils';

describe('attachments', () => {
  it('guesses mime types from extension', () => {
    assert.equal(guessMimeType('photo.png'), 'image/png');
    assert.equal(guessMimeType('track.mp3'), 'audio/mpeg');
    assert.equal(guessMimeType('doc.pdf'), 'application/pdf');
  });

  it('detects text-like paths', () => {
    assert.equal(isTextLikePath('src/app.ts', 'application/octet-stream'), true);
    assert.equal(isTextLikePath('data.bin', 'application/octet-stream'), false);
  });

  it('resolves attach capabilities for Hermes offline', () => {
    const caps = resolveAttachCapabilities({ id: 'hermes', displayName: 'Hermes', command: 'hermes', args: ['acp'], hermesCompat: true }, null, false);
    assert.equal(caps.image, true);
    assert.equal(caps.textFile, true);
  });

  it('summarizes attachment labels', () => {
    const items: PendingAttachment[] = [
      { id: '1', kind: 'image', label: 'a.png', mimeType: 'image/png', path: 'a.png', size: 10 },
      { id: '2', kind: 'text-file', label: 'b.ts', mimeType: 'text/plain', path: 'b.ts', size: 20 },
    ];
    assert.match(summarizeAttachments(items), /\[image: a\.png\]/);
    assert.match(summarizeAttachments(items), /\[@b\.ts\]/);
  });
});
