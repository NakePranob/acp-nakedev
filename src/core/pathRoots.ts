import * as path from 'node:path';

export function isPathUnderRoots(filePath: string, roots: string[]): boolean {
  const resolved = path.resolve(filePath);
  const normalized = roots.filter(Boolean).map((root) => path.resolve(root));

  return normalized.some(
    (root) => resolved === root || resolved.startsWith(`${root}${path.sep}`),
  );
}
