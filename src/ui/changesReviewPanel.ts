import * as path from 'node:path';
import * as vscode from 'vscode';

export interface ReviewedChange {
  path: string;
  oldText: string;
  newText: string;
  addedLines: number;
  removedLines: number;
  undone?: boolean;
  languageId?: string;
  oldHighlightedLines?: string[];
  newHighlightedLines?: string[];
}

interface ReviewHandlers {
  onOpenDiff: (change: ReviewedChange) => Promise<void>;
  onOpenFile: (filePath: string) => Promise<void>;
  onUndoFile: (change: ReviewedChange) => Promise<void>;
}

export class ChangesReviewPanel {
  private static current: ChangesReviewPanel | null = null;

  static createOrShow(
    extensionUri: vscode.Uri,
    title: string,
    changes: ReviewedChange[],
    handlers: ReviewHandlers,
  ): ChangesReviewPanel {
    if (ChangesReviewPanel.current) {
      ChangesReviewPanel.current.panel.reveal(vscode.ViewColumn.Beside);
      ChangesReviewPanel.current.update(title, changes);
      ChangesReviewPanel.current.handlers = handlers;
      return ChangesReviewPanel.current;
    }

    const panel = vscode.window.createWebviewPanel(
      'acpChangesReview',
      title,
      vscode.ViewColumn.Beside,
      {
        enableScripts: true,
        retainContextWhenHidden: true,
        localResourceRoots: [extensionUri],
      },
    );

    ChangesReviewPanel.current = new ChangesReviewPanel(panel, title, changes, handlers);
    return ChangesReviewPanel.current;
  }

  private constructor(
    private readonly panel: vscode.WebviewPanel,
    private title: string,
    private changes: ReviewedChange[],
    private handlers: ReviewHandlers,
  ) {
    this.panel.onDidDispose(() => {
      if (ChangesReviewPanel.current === this) {
        ChangesReviewPanel.current = null;
      }
    });

    this.panel.webview.onDidReceiveMessage(async (message) => {
      const index = Number(message.index);
      const change = Number.isInteger(index) ? this.changes[index] : undefined;
      if (!change) {
        return;
      }

      if (message.type === 'open-diff') {
        await this.handlers.onOpenDiff(change);
        return;
      }
      if (message.type === 'open-file') {
        await this.handlers.onOpenFile(change.path);
        return;
      }
      if (message.type === 'undo-file') {
        await this.handlers.onUndoFile(change);
      }
    });

    this.render();
  }

  update(title: string, changes: ReviewedChange[]): void {
    this.title = title;
    this.changes = changes;
    this.render();
  }

  markUndone(paths: string[]): void {
    const set = new Set(paths);
    let updated = false;
    this.changes = this.changes.map((change) => {
      if (!set.has(change.path) || change.undone) {
        return change;
      }
      updated = true;
      return { ...change, undone: true };
    });
    if (updated) {
      this.render();
    }
  }

  private render(): void {
    this.panel.title = this.title;
    const totalAdded = this.changes.reduce((sum, change) => sum + change.addedLines, 0);
    const totalRemoved = this.changes.reduce((sum, change) => sum + change.removedLines, 0);
    const rows = this.changes
      .map((change, index) => {
        const fileName = path.basename(change.path);
        const undoneClass = change.undone ? ' undone' : '';
        const undoLabel = change.undone ? 'Undone' : 'Undo file';
        const disabled = change.undone ? ' disabled' : '';
        const preview = renderPreviewDiff(change);
        return `
          <details class="row${undoneClass}" ${index === 0 ? 'open' : ''}>
            <summary class="row-head">
              <div class="row-main">
                <div class="name">${escapeHtml(change.path)}</div>
                <div class="meta">
                  <span class="plus">+${change.addedLines}</span>
                  <span class="minus">-${change.removedLines}</span>
                  <span class="file">${escapeHtml(fileName)}</span>
                </div>
              </div>
              <div class="actions">
                <button data-type="open-diff" data-index="${index}">Review</button>
                <button data-type="open-file" data-index="${index}">Open</button>
                <button data-type="undo-file" data-index="${index}"${disabled}>${undoLabel}</button>
              </div>
            </summary>
            <div class="preview">${preview}</div>
          </details>
        `;
      })
      .join('');

    this.panel.webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <style>
    :root { color-scheme: light dark; }
    body {
      margin: 0;
      padding: 20px;
      background: var(--vscode-editor-background);
      color: var(--vscode-foreground);
      font: 13px/1.45 var(--vscode-font-family);
    }
    .summary {
      display: flex;
      align-items: baseline;
      gap: 12px;
      margin-bottom: 16px;
      font-size: 13px;
    }
    .summary strong { font-size: 20px; font-weight: 600; }
    .plus { color: #3fb950; }
    .minus { color: #ff7b96; }
    .list {
      border: 1px solid var(--vscode-panel-border);
      border-radius: 12px;
      overflow: hidden;
    }
    .row {
      border-top: 1px solid var(--vscode-panel-border);
    }
    .row:first-child { border-top: 0; }
    .row.undo,
    .row.undone { opacity: 0.72; }
    .row-head {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      gap: 16px;
      padding: 14px 16px;
      cursor: pointer;
      list-style: none;
    }
    .row-head::-webkit-details-marker {
      display: none;
    }
    .name {
      font-size: 14px;
      font-weight: 500;
      word-break: break-word;
    }
    .meta {
      display: flex;
      gap: 10px;
      margin-top: 6px;
      color: var(--vscode-descriptionForeground);
      flex-wrap: wrap;
    }
    .actions {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .preview {
      padding: 0 16px 16px;
    }
    .diff {
      border: 1px solid var(--vscode-panel-border);
      border-radius: 10px;
      overflow: hidden;
      background: color-mix(in srgb, var(--vscode-editor-background) 78%, transparent);
      font: 12px/1.45 var(--vscode-editor-font-family);
    }
    .diff-grid {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
    .diff-col {
      min-width: 0;
    }
    .diff-col + .diff-col {
      border-left: 1px solid var(--vscode-panel-border);
    }
    .diff-head {
      padding: 8px 10px;
      font-size: 11px;
      color: var(--vscode-descriptionForeground);
      border-bottom: 1px solid var(--vscode-panel-border);
      background: color-mix(in srgb, var(--vscode-editor-background) 55%, transparent);
    }
    .diff-line {
      display: grid;
      grid-template-columns: 38px 20px minmax(0, 1fr);
      gap: 10px;
      padding: 0 10px;
      white-space: pre-wrap;
      word-break: break-word;
    }
    .diff-line.added,
    .diff-line.added-empty {
      background: color-mix(in srgb, #3fb950 16%, transparent);
    }
    .diff-line.removed,
    .diff-line.removed-empty {
      background: color-mix(in srgb, #ff7b96 14%, transparent);
    }
    .diff-line.context {
      background: transparent;
    }
    .diff-sign {
      color: var(--vscode-descriptionForeground);
      user-select: none;
    }
    .diff-line-no {
      color: var(--vscode-descriptionForeground);
      text-align: right;
      user-select: none;
    }
    .diff-text.empty {
      opacity: 0.45;
    }
    mark.removed-inline,
    mark.added-inline {
      padding: 0;
      border-radius: 2px;
      color: inherit;
    }
    mark.removed-inline {
      background: color-mix(in srgb, #ff7b96 28%, transparent);
    }
    mark.added-inline {
      background: color-mix(in srgb, #3fb950 26%, transparent);
    }
    .empty-preview {
      padding: 14px 16px;
      color: var(--vscode-descriptionForeground);
      border: 1px dashed var(--vscode-panel-border);
      border-radius: 10px;
    }
    .diff-fold {
      width: 100%;
      display: grid;
      grid-template-columns: 58px minmax(0, 1fr);
      gap: 10px;
      padding: 0 10px;
      color: var(--vscode-descriptionForeground);
      background: color-mix(in srgb, var(--vscode-editor-background) 55%, transparent);
      border: 0;
      border-top: 1px dashed var(--vscode-panel-border);
      border-bottom: 1px dashed var(--vscode-panel-border);
      text-align: left;
      cursor: pointer;
    }
    .diff-fold:hover {
      background: color-mix(in srgb, var(--vscode-list-hoverBackground) 72%, transparent);
    }
    .diff-fold-count {
      text-align: right;
      user-select: none;
    }
    .diff-fold-text {
      font-style: italic;
    }
    .diff-fold[aria-expanded="true"] .diff-fold-text::after {
      content: " shown";
    }
    .diff-hidden {
      display: none;
    }
    .diff-hidden.is-expanded {
      display: block;
    }
    button {
      border: 1px solid var(--vscode-panel-border);
      border-radius: 999px;
      padding: 6px 10px;
      background: transparent;
      color: var(--vscode-foreground);
      font: inherit;
      cursor: pointer;
    }
    button:hover:enabled {
      background: var(--vscode-list-hoverBackground);
    }
    button:disabled {
      opacity: 0.6;
      cursor: default;
    }
  </style>
</head>
<body>
  <div class="summary">
    <strong>${this.changes.length} files</strong>
    <span class="plus">+${totalAdded}</span>
    <span class="minus">-${totalRemoved}</span>
  </div>
  <div class="list">${rows}</div>
  <script>
    const vscode = acquireVsCodeApi();
    document.addEventListener('click', (event) => {
      const button = event.target.closest('button[data-type]');
      if (button) {
        event.preventDefault();
        event.stopPropagation();
        vscode.postMessage({
          type: button.dataset.type,
          index: Number(button.dataset.index),
        });
        return;
      }

      const fold = event.target.closest('[data-fold-id]');
      if (!fold) return;
      event.preventDefault();
      const foldId = fold.dataset.foldId;
      if (!foldId) return;
      const expanded = fold.getAttribute('aria-expanded') === 'true';
      const next = String(!expanded);
      document
        .querySelectorAll('[data-fold-id="' + foldId + '"]')
        .forEach((node) => node.setAttribute('aria-expanded', next));
      document
        .querySelectorAll('[data-fold-group="' + foldId + '"]')
        .forEach((node) => node.classList.toggle('is-expanded', !expanded));
    });
  </script>
</body>
</html>`;
  }
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

function renderPreviewDiff(change: ReviewedChange): string {
  const beforeLines = limitLines(change.oldText);
  const afterLines = limitLines(change.newText);
  const beforeHighlighted = limitHighlighted(change.oldHighlightedLines, beforeLines.length);
  const afterHighlighted = limitHighlighted(change.newHighlightedLines, afterLines.length);

  if (!beforeLines.length && !afterLines.length) {
    return '<div class="empty-preview">No inline preview available for this change.</div>';
  }

  const pairs = pairDiffLines(beforeLines, afterLines, beforeHighlighted, afterHighlighted);
  const rows = foldContextRows(pairs);
  const before = rows.map((row) => renderBeforeRow(row)).join('');
  const after = rows.map((row) => renderAfterRow(row)).join('');

  return `<div class="diff"><div class="diff-grid"><div class="diff-col"><div class="diff-head">Before</div>${before}</div><div class="diff-col"><div class="diff-head">After</div>${after}</div></div></div>`;
}

function renderDiffLine(
  sign: string,
  line: string,
  cls: string,
  lineNo?: number,
  isHtml = false,
): string {
  const content = line
    ? isHtml
      ? line
      : escapeHtml(line)
    : ' ';
  return `<div class="diff-line ${cls}"><span class="diff-line-no">${lineNo ?? ''}</span><span class="diff-sign">${escapeHtml(sign || ' ')}</span><span class="diff-text${line ? '' : ' empty'}">${content}</span></div>`;
}

function limitLines(text: string, max = 20): string[] {
  if (!text) {
    return [];
  }
  const lines = text.split('\n');
  if (lines.length <= max) {
    return lines;
  }
  return [...lines.slice(0, max), `... ${lines.length - max} more lines`];
}

interface DiffPair {
  before: string;
  after: string;
  beforeHtml?: string;
  afterHtml?: string;
  beforeLineNo?: number;
  afterLineNo?: number;
  kind: 'context' | 'added' | 'removed' | 'changed';
}

interface FoldMarker {
  kind: 'fold';
  id: string;
  count: number;
  rows: DiffPair[];
}

type PreviewRow = DiffPair | FoldMarker;

function renderBeforePair(pair: DiffPair): string {
  if (pair.kind === 'context') {
    return renderDiffLine(' ', pair.beforeHtml ?? pair.before, 'context', pair.beforeLineNo, Boolean(pair.beforeHtml));
  }
  if (pair.kind === 'added') {
    return renderDiffLine('', '', 'removed-empty');
  }
  if (pair.kind === 'changed') {
    const diff = diffInline(
      pair.before,
      pair.after,
      pair.beforeHtml,
      pair.afterHtml,
    );
    return renderDiffLine('~', diff.beforeHtml, 'removed changed-inline', pair.beforeLineNo, true);
  }
  return renderDiffLine('-', pair.beforeHtml ?? pair.before, 'removed', pair.beforeLineNo, Boolean(pair.beforeHtml));
}

function renderAfterPair(pair: DiffPair): string {
  if (pair.kind === 'context') {
    return renderDiffLine(' ', pair.afterHtml ?? pair.after, 'context', pair.afterLineNo, Boolean(pair.afterHtml));
  }
  if (pair.kind === 'removed') {
    return renderDiffLine('', '', 'added-empty');
  }
  if (pair.kind === 'changed') {
    const diff = diffInline(
      pair.before,
      pair.after,
      pair.beforeHtml,
      pair.afterHtml,
    );
    return renderDiffLine('~', diff.afterHtml, 'added changed-inline', pair.afterLineNo, true);
  }
  return renderDiffLine('+', pair.afterHtml ?? pair.after, 'added', pair.afterLineNo, Boolean(pair.afterHtml));
}

function pairDiffLines(
  beforeLines: string[],
  afterLines: string[],
  beforeHighlighted: string[],
  afterHighlighted: string[],
): DiffPair[] {
  const beforeLength = beforeLines.length;
  const afterLength = afterLines.length;
  const lcs: number[][] = Array.from({ length: beforeLength + 1 }, () =>
    Array<number>(afterLength + 1).fill(0),
  );

  for (let beforeIndex = beforeLength - 1; beforeIndex >= 0; beforeIndex--) {
    for (let afterIndex = afterLength - 1; afterIndex >= 0; afterIndex--) {
      if (beforeLines[beforeIndex] === afterLines[afterIndex]) {
        lcs[beforeIndex][afterIndex] = lcs[beforeIndex + 1][afterIndex + 1] + 1;
      } else {
        lcs[beforeIndex][afterIndex] = Math.max(
          lcs[beforeIndex + 1][afterIndex],
          lcs[beforeIndex][afterIndex + 1],
        );
      }
    }
  }

  const pairs: DiffPair[] = [];
  let beforeIndex = 0;
  let afterIndex = 0;
  let beforeLineNo = 1;
  let afterLineNo = 1;

  while (beforeIndex < beforeLength && afterIndex < afterLength) {
    if (beforeLines[beforeIndex] === afterLines[afterIndex]) {
      pairs.push({
        before: beforeLines[beforeIndex],
        after: afterLines[afterIndex],
        beforeHtml: beforeHighlighted[beforeIndex],
        afterHtml: afterHighlighted[afterIndex],
        beforeLineNo,
        afterLineNo,
        kind: 'context',
      });
      beforeIndex++;
      afterIndex++;
      beforeLineNo++;
      afterLineNo++;
      continue;
    }

    const removeScore = lcs[beforeIndex + 1][afterIndex];
    const addScore = lcs[beforeIndex][afterIndex + 1];

    if (removeScore === addScore) {
      pairs.push({
        before: beforeLines[beforeIndex],
        after: afterLines[afterIndex],
        beforeHtml: beforeHighlighted[beforeIndex],
        afterHtml: afterHighlighted[afterIndex],
        beforeLineNo,
        afterLineNo,
        kind: 'changed',
      });
      beforeIndex++;
      afterIndex++;
      beforeLineNo++;
      afterLineNo++;
      continue;
    }

    if (removeScore > addScore) {
      pairs.push({
        before: beforeLines[beforeIndex],
        after: '',
        beforeHtml: beforeHighlighted[beforeIndex],
        beforeLineNo,
        kind: 'removed',
      });
      beforeIndex++;
      beforeLineNo++;
      continue;
    }

    pairs.push({
      before: '',
      after: afterLines[afterIndex],
      afterHtml: afterHighlighted[afterIndex],
      afterLineNo,
      kind: 'added',
    });
    afterIndex++;
    afterLineNo++;
  }

  while (beforeIndex < beforeLength) {
    pairs.push({
      before: beforeLines[beforeIndex],
      after: '',
      beforeHtml: beforeHighlighted[beforeIndex],
      beforeLineNo,
      kind: 'removed',
    });
    beforeIndex++;
    beforeLineNo++;
  }

  while (afterIndex < afterLength) {
    pairs.push({
      before: '',
      after: afterLines[afterIndex],
      afterHtml: afterHighlighted[afterIndex],
      afterLineNo,
      kind: 'added',
    });
    afterIndex++;
    afterLineNo++;
  }

  return pairs;
}

function foldContextRows(pairs: DiffPair[]): PreviewRow[] {
  const rows: PreviewRow[] = [];
  let index = 0;
  let foldId = 0;

  while (index < pairs.length) {
    if (pairs[index].kind !== 'context') {
      rows.push(pairs[index]);
      index++;
      continue;
    }

    let end = index;
    while (end < pairs.length && pairs[end].kind === 'context') {
      end++;
    }

    const run = pairs.slice(index, end);
    if (run.length > 6) {
      rows.push(...run.slice(0, 2));
      rows.push({
        kind: 'fold',
        id: `fold-${foldId++}`,
        count: run.length - 4,
        rows: run.slice(2, -2),
      });
      rows.push(...run.slice(-2));
    } else {
      rows.push(...run);
    }
    index = end;
  }

  return rows;
}

function renderBeforeRow(row: PreviewRow): string {
  if (row.kind === 'fold') {
    return renderFoldRow(row.id, row.count) + row.rows.map((pair) => renderHiddenBeforePair(row.id, pair)).join('');
  }
  return renderBeforePair(row);
}

function renderAfterRow(row: PreviewRow): string {
  if (row.kind === 'fold') {
    return renderFoldRow(row.id, row.count) + row.rows.map((pair) => renderHiddenAfterPair(row.id, pair)).join('');
  }
  return renderAfterPair(row);
}

function renderFoldRow(id: string, count: number): string {
  return `<button type="button" class="diff-fold" data-fold-id="${id}" aria-expanded="false"><span class="diff-fold-count">...</span><span class="diff-fold-text">${count} unchanged line${count === 1 ? '' : 's'} hidden</span></button>`;
}

function renderHiddenBeforePair(id: string, pair: DiffPair): string {
  return `<div class="diff-hidden" data-fold-group="${id}">${renderBeforePair(pair)}</div>`;
}

function renderHiddenAfterPair(id: string, pair: DiffPair): string {
  return `<div class="diff-hidden" data-fold-group="${id}">${renderAfterPair(pair)}</div>`;
}

function diffInline(
  before: string,
  after: string,
  beforeHtml?: string,
  afterHtml?: string,
): { beforeHtml: string; afterHtml: string } {
  if (beforeHtml || afterHtml) {
    return {
      beforeHtml: beforeHtml || escapeHtml(before),
      afterHtml: afterHtml || escapeHtml(after),
    };
  }
  const prefixLength = sharedPrefixLength(before, after);
  const beforeRest = before.slice(prefixLength);
  const afterRest = after.slice(prefixLength);
  const suffixLength = sharedSuffixLength(beforeRest, afterRest);

  const beforePrefix = before.slice(0, prefixLength);
  const afterPrefix = after.slice(0, prefixLength);
  const beforeChanged = before.slice(prefixLength, before.length - suffixLength);
  const afterChanged = after.slice(prefixLength, after.length - suffixLength);
  const beforeSuffix = suffixLength ? before.slice(before.length - suffixLength) : '';
  const afterSuffix = suffixLength ? after.slice(after.length - suffixLength) : '';

  return {
    beforeHtml:
      escapeHtml(beforePrefix) +
      wrapChanged(beforeChanged, 'removed-inline') +
      escapeHtml(beforeSuffix),
    afterHtml:
      escapeHtml(afterPrefix) +
      wrapChanged(afterChanged, 'added-inline') +
      escapeHtml(afterSuffix),
  };
}

function sharedPrefixLength(left: string, right: string): number {
  const max = Math.min(left.length, right.length);
  let index = 0;
  while (index < max && left[index] === right[index]) {
    index++;
  }
  return index;
}

function sharedSuffixLength(left: string, right: string): number {
  const max = Math.min(left.length, right.length);
  let index = 0;
  while (index < max && left[left.length - 1 - index] === right[right.length - 1 - index]) {
    index++;
  }
  return index;
}

function wrapChanged(value: string, cls: string): string {
  if (!value) {
    return '';
  }
  return `<mark class="${cls}">${escapeHtml(value)}</mark>`;
}

function limitHighlighted(lines: string[] | undefined, textLineCount: number, max = 20): string[] {
  const source = lines ?? [];
  if (source.length <= max && source.length === textLineCount) {
    return source;
  }
  if (source.length === 0) {
    return [];
  }
  if (source.length <= max) {
    return source;
  }
  return [...source.slice(0, max), escapeHtml(`... ${source.length - max} more lines`)];
}
