import * as path from 'node:path';
import type { PromptCapabilities } from '@agentclientprotocol/sdk';
import type { AgentSpawnConfig } from './agent/types';

export type AttachmentKind = 'image' | 'audio' | 'text-file' | 'binary-file';

export interface PendingAttachment {
  id: string;
  kind: AttachmentKind;
  label: string;
  mimeType: string;
  /** Base64 payload for image/audio/binary embedded resources. */
  data?: string;
  /** Workspace-relative or absolute path for display and resource links. */
  path: string;
  size: number;
}

export interface AttachCapabilities {
  image: boolean;
  audio: boolean;
  textFile: boolean;
  binaryFile: boolean;
}

const TEXT_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs',
  '.json', '.md', '.mdx', '.txt', '.yaml', '.yml',
  '.css', '.scss', '.html', '.xml', '.svg',
  '.py', '.go', '.rs', '.java', '.kt', '.swift',
  '.sh', '.bash', '.zsh', '.sql', '.toml',
  '.vue', '.svelte', '.astro', '.graphql',
]);

const MIME_BY_EXT: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.bmp': 'image/bmp',
  '.svg': 'image/svg+xml',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.pdf': 'application/pdf',
  '.zip': 'application/zip',
};

export function guessMimeType(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

export function isTextLikePath(filePath: string, mimeType: string): boolean {
  const ext = path.extname(filePath).toLowerCase();
  if (TEXT_EXTENSIONS.has(ext)) {
    return true;
  }
  return mimeType.startsWith('text/') || mimeType.includes('json') || mimeType.includes('xml');
}

export function resolveAttachCapabilities(
  agent: AgentSpawnConfig,
  promptCaps: PromptCapabilities | null | undefined,
  connected: boolean,
): AttachCapabilities {
  if (connected && promptCaps) {
    const embedded = Boolean(promptCaps.embeddedContext);
    return {
      image: Boolean(promptCaps.image),
      audio: Boolean(promptCaps.audio),
      textFile: embedded,
      binaryFile: true,
    };
  }

  if (!connected && agent.hermesCompat) {
    return { image: true, audio: false, textFile: true, binaryFile: true };
  }

  return { image: false, audio: false, textFile: false, binaryFile: false };
}

export function summarizeAttachments(attachments: PendingAttachment[]): string {
  if (!attachments.length) {
    return '';
  }
  const labels = attachments.map((a) => {
    if (a.kind === 'image') {
      return `[image: ${a.label}]`;
    }
    if (a.kind === 'audio') {
      return `[audio: ${a.label}]`;
    }
    return `[@${a.path}]`;
  });
  return labels.join(' ');
}
