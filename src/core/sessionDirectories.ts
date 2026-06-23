export function additionalRootsBesides(cwd: string, roots: readonly string[]): string[] {
  return roots.filter((path) => path !== cwd);
}

export function sessionDirectoryParamsFromRoots(
  cwd: string,
  roots: readonly string[],
): {
  cwd: string;
  additionalDirectories: string[];
} {
  const extra = additionalRootsBesides(cwd, roots);
  return {
    cwd,
    additionalDirectories: extra.length ? extra : [],
  };
}
