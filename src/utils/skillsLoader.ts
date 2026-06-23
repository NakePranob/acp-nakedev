import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { log, logError } from './logger';

const execFileAsync = promisify(execFile);

export interface SkillEntry {
  name: string;
  description: string;
}

let cache: { at: number; skills: SkillEntry[] } | null = null;
const CACHE_TTL_MS = 5 * 60 * 1000;

/** Parse `hermes skills list --enabled-only` table output into skill names. */
function parseSkillsTable(stdout: string): SkillEntry[] {
  const skills: SkillEntry[] = [];
  for (const line of stdout.split('\n')) {
    const match = line.match(/^\s*│\s+([a-z0-9][a-z0-9-]*)\s+│/i);
    if (!match) {
      continue;
    }
    const name = match[1];
    if (name === 'Name' || name === '━━━━') {
      continue;
    }
    skills.push({
      name,
      description: 'Hermes skill — mention in prompt or type /' + name,
    });
  }
  return skills;
}

export async function listHermesSkills(hermesCommand: string): Promise<SkillEntry[]> {
  const now = Date.now();
  if (cache && now - cache.at < CACHE_TTL_MS) {
    return cache.skills;
  }

  try {
    const { stdout } = await execFileAsync(
      hermesCommand,
      ['skills', 'list', '--enabled-only'],
      { timeout: 30_000, maxBuffer: 4 * 1024 * 1024 },
    );
    const skills = parseSkillsTable(stdout);
    cache = { at: now, skills };
    log(`Loaded ${skills.length} Hermes skills for autocomplete`);
    return skills;
  } catch (error) {
    logError('Failed to list Hermes skills', error);
    return cache?.skills ?? [];
  }
}

export function invalidateSkillsCache(): void {
  cache = null;
}
