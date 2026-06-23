import type { ContentBlock } from '@agentclientprotocol/sdk';
import {
  attachmentsToContentBlocks,
  summarizeAttachments,
  type AttachCapabilities,
  type PendingAttachment,
} from '../attachments';
import { buildPromptBlocks } from '../promptBuilder';

export async function buildPromptContent(
  text: string,
  attachments: PendingAttachment[],
  cwd: string,
  caps: AttachCapabilities,
): Promise<ContentBlock[]> {
  const trimmed = text.trim();
  const attachmentBlocks = await attachmentsToContentBlocks(attachments, cwd, caps);
  const prompt: ContentBlock[] = trimmed ? await buildPromptBlocks(trimmed, cwd) : [];

  const seenUris = new Set(
    prompt
      .filter((b) => b.type === 'resource' || b.type === 'resource_link')
      .map((b) => ('resource' in b && b.resource ? b.resource.uri : 'uri' in b ? b.uri : '')),
  );

  for (const block of attachmentBlocks) {
    const uri =
      block.type === 'resource'
        ? block.resource.uri
        : block.type === 'resource_link'
          ? block.uri
          : block.type === 'image' && block.uri
            ? block.uri
            : '';
    if (uri && seenUris.has(uri)) {
      continue;
    }
    if (uri) {
      seenUris.add(uri);
    }
    prompt.unshift(block);
  }

  if (!trimmed && attachments.length) {
    const summary = summarizeAttachments(attachments);
    const textBlock = prompt.find((b) => b.type === 'text');
    if (textBlock && textBlock.type === 'text' && !textBlock.text.trim()) {
      textBlock.text = summary;
    } else if (!textBlock) {
      prompt.push({ type: 'text', text: summary });
    }
  }

  return prompt;
}
