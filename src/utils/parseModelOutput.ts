export function parseModelCommandOutput(text: string): {
  model: string | null;
  provider: string | null;
} {
  const switched = text.match(/Model switched to:\s*(\S+)/i)?.[1]?.trim();
  const current = text.match(/Current model:\s*(\S+)/i)?.[1]?.trim();
  const provider = text.match(/Provider:\s*(\S+)/i)?.[1]?.trim() ?? null;
  return {
    model: switched ?? current ?? null,
    provider,
  };
}
