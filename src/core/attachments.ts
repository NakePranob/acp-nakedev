import * as path from 'node:path';
import type { ContentBlock } from '@agentclientprotocol/sdk';
import * as vscode from 'vscode';
import {
  guessMimeType,
  isTextLikePath,
  type AttachCapabilities,
  type AttachmentKind,
  type PendingAttachment,
} from './attachmentUtils';

export type { AttachCapabilities, AttachmentKind, PendingAttachment } from './attachmentUtils';
export {
  guessMimeType,
  isTextLikePath,
  resolveAttachCapabilities,
  summarizeAttachments,
} from './attachmentUtils';

function relativePathForUri(uri: vscode.Uri, cwd: string): string {
  const full = uri.fsPath;
  if (full.startsWith(cwd + path.sep) || full === cwd) {
    return path.relative(cwd, full);
  }
  const folders = vscode.workspace.workspaceFolders ?? [];
  for (const folder of folders) {
    const root = folder.uri.fsPath;
    if (full.startsWith(root + path.sep) || full === root) {
      return path.relative(root, full);
    }
  }
  return full;
}

function classifyKind(mimeType: string, filePath: string, hint?: AttachmentKind): AttachmentKind {
  if (hint) {
    return hint;
  }
  if (mimeType.startsWith('image/')) {
    return 'image';
  }
  if (mimeType.startsWith('audio/')) {
    return 'audio';
  }
  if (isTextLikePath(filePath, mimeType)) {
    return 'text-file';
  }
  return 'binary-file';
}

export async function createAttachmentFromUri(
  uri: vscode.Uri,
  cwd: string,
  hint?: AttachmentKind,
): Promise<PendingAttachment> {
  const stat = await vscode.workspace.fs.stat(uri);
  const filePath = uri.fsPath;
  const mimeType = guessMimeType(filePath);
  const kind = classifyKind(mimeType, filePath, hint);
  const label = path.basename(filePath);
  const rel = relativePathForUri(uri, cwd);

  const base: PendingAttachment = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    kind,
    label,
    mimeType,
    path: rel,
    size: stat.size,
  };

  const bytes = await vscode.workspace.fs.readFile(uri);
  if (kind === 'text-file') {
    return base;
  }

  return {
    ...base,
    data: Buffer.from(bytes).toString('base64'),
  };
}

export function createImageAttachment(mimeType: string, data: string, label = 'image'): PendingAttachment {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    kind: 'image',
    label,
    mimeType,
    data,
    path: label,
    size: Math.ceil((data.length * 3) / 4),
  };
}

async function readTextFile(uri: vscode.Uri): Promise<string> {
  const openDoc = vscode.workspace.textDocuments.find((doc) => doc.uri.fsPath === uri.fsPath);
  if (openDoc) {
    return openDoc.getText();
  }
  return Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf-8');
}

function resolveUri(filePath: string, cwd: string): vscode.Uri {
  const resolved = path.isAbsolute(filePath) ? filePath : path.join(cwd, filePath);
  return vscode.Uri.file(resolved);
}

export async function attachmentToContentBlock(
  attachment: PendingAttachment,
  cwd: string,
  caps: AttachCapabilities,
): Promise<ContentBlock | null> {
  const uri = resolveUri(attachment.path, cwd);

  switch (attachment.kind) {
    case 'image': {
      if (!caps.image || !attachment.data) {
        return resourceLinkBlock(attachment, uri);
      }
      return {
        type: 'image',
        mimeType: attachment.mimeType,
        data: attachment.data,
        uri: uri.toString(),
      };
    }
    case 'audio': {
      if (!caps.audio || !attachment.data) {
        return resourceLinkBlock(attachment, uri);
      }
      return {
        type: 'audio',
        mimeType: attachment.mimeType,
        data: attachment.data,
      };
    }
    case 'text-file': {
      if (!caps.textFile) {
        return resourceLinkBlock(attachment, uri);
      }
      try {
        const text = await readTextFile(uri);
        return {
          type: 'resource',
          resource: {
            uri: uri.toString(),
            mimeType: attachment.mimeType || 'text/plain',
            text,
          },
        };
      } catch {
        return resourceLinkBlock(attachment, uri);
      }
    }
    case 'binary-file': {
      if (caps.textFile && attachment.data) {
        return {
          type: 'resource',
          resource: {
            uri: uri.toString(),
            mimeType: attachment.mimeType,
            blob: attachment.data,
          },
        };
      }
      return resourceLinkBlock(attachment, uri);
    }
    default:
      return null;
  }
}

function resourceLinkBlock(attachment: PendingAttachment, uri: vscode.Uri): ContentBlock {
  return {
    type: 'resource_link',
    name: attachment.label,
    title: attachment.label,
    uri: uri.toString(),
    mimeType: attachment.mimeType,
    size: attachment.size,
  };
}

export async function attachmentsToContentBlocks(
  attachments: PendingAttachment[],
  cwd: string,
  caps: AttachCapabilities,
): Promise<ContentBlock[]> {
  const blocks: ContentBlock[] = [];
  for (const attachment of attachments) {
    const block = await attachmentToContentBlock(attachment, cwd, caps);
    if (block) {
      blocks.push(block);
    }
  }
  return blocks;
}
