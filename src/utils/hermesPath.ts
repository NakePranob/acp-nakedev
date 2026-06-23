import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import * as vscode from 'vscode';
import { log } from './logger';

const CANDIDATE_PATHS = [
  join(homedir(), '.local', 'bin', 'hermes'),
  '/opt/homebrew/bin/hermes',
  '/usr/local/bin/hermes',
];

export function augmentPath(pathValue: string | undefined): string {
  const home = homedir();
  const extra = [
    join(home, '.local', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    process.env.NVM_BIN,
    process.env.HOME ? join(process.env.HOME, '.nvm', 'current', 'bin') : undefined,
  ].filter((entry): entry is string => Boolean(entry));

  const parts = new Set([...extra, ...(pathValue?.split(':') ?? [])].filter(Boolean));
  return Array.from(parts).join(':');
}

export function resolveHermesPath(configuredPath = 'hermes'): string {
  const configured = configuredPath.trim() || 'hermes';

  if (configured.includes('/') && existsSync(configured)) {
    return configured;
  }

  const pathEnv = augmentPath(process.env.PATH);
  const which = spawnSync('which', [configured], {
    encoding: 'utf-8',
    env: { ...process.env, PATH: pathEnv },
  });
  if (which.status === 0) {
    const resolved = which.stdout.trim();
    if (resolved && existsSync(resolved)) {
      return resolved;
    }
  }

  for (const candidate of CANDIDATE_PATHS) {
    if (existsSync(candidate)) {
      log(`Resolved hermes via candidate path: ${candidate}`);
      return candidate;
    }
  }

  return configured;
}

/** Resolve a non-Hermes agent executable (no Hermes-specific candidate paths). */
export function resolveAgentCommand(command: string, hermesCompat: boolean): string {
  if (hermesCompat) {
    return resolveHermesPath(command);
  }

  const trimmed = command.trim();
  if (!trimmed) {
    return trimmed;
  }

  if (trimmed.includes('/') && existsSync(trimmed)) {
    return trimmed;
  }

  const binary = trimmed.split(/\s+/)[0] ?? trimmed;
  const pathEnv = augmentPath(process.env.PATH);
  const which = spawnSync('which', [binary], {
    encoding: 'utf-8',
    env: { ...process.env, PATH: pathEnv },
  });
  if (which.status === 0) {
    const resolved = which.stdout.trim();
    if (resolved && existsSync(resolved)) {
      return resolved;
    }
  }

  return trimmed;
}

export function getAgentSpawnEnv(): NodeJS.ProcessEnv {
  return {
    ...process.env,
    PATH: augmentPath(process.env.PATH),
    HOME: process.env.HOME ?? homedir(),
  };
}

/** @deprecated Use getAgentSpawnEnv */
export const getHermesSpawnEnv = getAgentSpawnEnv;

export async function ensureHermesConfigured(): Promise<string> {
  const config = vscode.workspace.getConfiguration('hermes');
  const configured = config.get<string>('path', 'hermes');
  const resolved = resolveHermesPath(configured);

  if (!existsSync(resolved)) {
    throw new Error(
      `Cannot find Hermes at "${resolved}". Install Hermes or set "hermes.path" ` +
        `(try ${CANDIDATE_PATHS[0]}).`,
    );
  }

  if (resolved !== configured) {
    log(`Using Hermes executable: ${resolved}`);
  }

  return resolved;
}
