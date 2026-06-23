import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderMarkdown } from '../src/ui/markdown';

describe('renderMarkdown', () => {
  it('renders headings and code blocks', () => {
    const html = renderMarkdown('## Title\n\n`code`');
    assert.match(html, /<h2>Title<\/h2>/);
    assert.match(html, /<code>code<\/code>/);
  });

  it('renders links', () => {
    const html = renderMarkdown('[docs](https://example.com)');
    assert.match(html, /<a href="https:\/\/example\.com"/);
    assert.match(html, /rel="noopener noreferrer"/);
  });

  it('strips script tags', () => {
    const html = renderMarkdown('<script>alert(1)</script>\n\nHello');
    assert.doesNotMatch(html, /<script/i);
    assert.match(html, /Hello/);
  });
});
