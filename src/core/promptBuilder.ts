import * as path from 'node:path';
import type { ContentBlock } from '@agentclientprotocol/sdk';
import * as vscode from 'vscode';

const AT_PATTERN = /@([^\s@]+)/g;

async function readFileContext(filePath: string, cwd: string): Promise<ContentBlock | null> {
  const resolved = path.isAbsolute(filePath) ? filePath : path.join(cwd, filePath);
  const uri = vscode.Uri.file(resolved);

  try {
    const openDoc = vscode.workspace.textDocuments.find((doc) => doc.uri.fsPath === uri.fsPath);
    const content = openDoc
      ? openDoc.getText()
      : Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf-8');

    return {
      type: 'resource',
      resource: {
        uri: uri.toString(),
        mimeType: 'text/plain',
        text: content,
      },
    };
  } catch {
    return null;
  }
}

export async function buildPromptBlocks(text: string, cwd: string): Promise<ContentBlock[]> {
  const blocks: ContentBlock[] = [];
  const seen = new Set<string>();

  for (const match of text.matchAll(AT_PATTERN)) {
    const ref = match[1];
    if (seen.has(ref)) {
      continue;
    }
    seen.add(ref);

    const resource = await readFileContext(ref, cwd);
    if (resource) {
      blocks.push(resource);
    }
  }

  blocks.push({ type: 'text', text });
  return blocks;
}

export async function listContextFiles(): Promise<string[]> {
  const files = await vscode.workspace.findFiles('**/*', '**/{node_modules,.git,dist}/**', 200);
  const folders = vscode.workspace.workspaceFolders ?? [];
  const roots = folders.map((f) => f.uri.fsPath);

  return files
    .map((uri) => {
      const full = uri.fsPath;
      for (const root of roots) {
        if (full.startsWith(root)) {
          return path.relative(root, full);
        }
      }
      return full;
    })
    .sort((a, b) => a.localeCompare(b));
}
