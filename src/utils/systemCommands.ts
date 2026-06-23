/** ACP slash/meta commands that should not appear as user chat bubbles. */
export function isSystemSlashCommand(text: string): boolean {
  const trimmed = text.trim();
  return /^\/model(\s+\S+)?$/i.test(trimmed);
}
