/** Built-in ACP agent presets (mirrors ACP Client defaults; Hermes is separate). */
export interface DefaultAgentEntry {
  id: string;
  displayName: string;
  command: string;
  args: string[];
  hermesCompat?: boolean;
  forwardMcp?: boolean;
  env?: Record<string, string>;
}

export const DEFAULT_AGENTS: DefaultAgentEntry[] = [
  {
    id: 'github-copilot',
    displayName: 'GitHub Copilot',
    command: 'npx',
    args: ['@github/copilot-language-server@latest', '--acp'],
    forwardMcp: true,
  },
  {
    id: 'claude-code',
    displayName: 'Claude Code',
    command: 'npx',
    args: ['@agentclientprotocol/claude-agent-acp@latest'],
    forwardMcp: true,
  },
  {
    id: 'gemini-cli',
    displayName: 'Gemini CLI',
    command: 'npx',
    args: ['@google/gemini-cli@latest', '--experimental-acp'],
    forwardMcp: true,
  },
  {
    id: 'qwen-code',
    displayName: 'Qwen Code',
    command: 'npx',
    args: ['@qwen-code/qwen-code@latest', '--acp', '--experimental-skills'],
    forwardMcp: true,
  },
  {
    id: 'auggie-cli',
    displayName: 'Auggie CLI',
    command: 'npx',
    args: ['@augmentcode/auggie@latest', '--acp'],
    env: { AUGMENT_DISABLE_AUTO_UPDATE: '1' },
    forwardMcp: true,
  },
  {
    id: 'qoder-cli',
    displayName: 'Qoder CLI',
    command: 'npx',
    args: ['@qoder-ai/qodercli@latest', '--acp'],
    forwardMcp: true,
  },
  {
    id: 'codex-cli',
    displayName: 'Codex CLI',
    command: 'npx',
    args: ['@zed-industries/codex-acp@latest'],
    forwardMcp: true,
  },
  {
    id: 'opencode',
    displayName: 'OpenCode',
    command: 'npx',
    args: ['opencode-ai@latest', 'acp'],
    forwardMcp: true,
  },
  {
    id: 'openclaw',
    displayName: 'OpenClaw',
    command: 'npx',
    args: ['openclaw', 'acp'],
    forwardMcp: true,
  },
  {
    id: 'kiro-cli',
    displayName: 'Kiro CLI',
    command: 'kiro-cli',
    args: ['acp'],
    forwardMcp: true,
  },
];
