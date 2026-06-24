import * as vscode from 'vscode';

type ShikiModule = typeof import('shiki');
type Highlighter = Awaited<ReturnType<ShikiModule['createHighlighter']>>;
type BundledLanguage = import('shiki').BundledLanguage;

let highlighterPromise: Promise<Highlighter> | null = null;

async function getHighlighter(): Promise<Highlighter> {
  if (!highlighterPromise) {
    highlighterPromise = import('shiki').then(({ createHighlighter }) =>
      createHighlighter({
        themes: ['dark-plus', 'light-plus'],
        langs: [
          'ts',
          'tsx',
          'js',
          'jsx',
          'json',
          'css',
          'html',
          'md',
          'yaml',
          'yml',
          'bash',
          'shell',
          'diff',
          'plaintext',
        ],
      }),
    );
  }
  return highlighterPromise;
}

function shikiTheme(): 'dark-plus' | 'light-plus' {
  return vscode.window.activeColorTheme.kind === vscode.ColorThemeKind.Light
    ? 'light-plus'
    : 'dark-plus';
}

function normalizeLanguage(languageId: string): BundledLanguage | 'plaintext' {
  const normalized = languageId.toLowerCase();
  if (normalized === 'typescript') return 'ts';
  if (normalized === 'typescriptreact') return 'tsx';
  if (normalized === 'javascript') return 'js';
  if (normalized === 'javascriptreact') return 'jsx';
  if (normalized === 'shellscript') return 'bash';
  if (normalized === 'jsonc') return 'json';
  if (normalized === 'markdown') return 'md';
  if (normalized === 'plaintext') return 'plaintext';
  return normalized as BundledLanguage;
}

export async function highlightLines(text: string, languageId: string): Promise<string[]> {
  const lines = text ? text.split('\n') : [];
  if (!lines.length) {
    return [];
  }

  const highlighter = await getHighlighter();
  const normalizedLanguage = normalizeLanguage(languageId || 'plaintext');
  const highlighted = highlighter.codeToTokens(text, {
    lang: normalizedLanguage,
    theme: shikiTheme(),
  });

  return highlighted.tokens.map((line) => {
    if (!line.length) {
      return '';
    }
    return line
      .map((token) => `<span style="color:${token.color}">${escapeHtml(token.content)}</span>`)
      .join('');
  });
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}
