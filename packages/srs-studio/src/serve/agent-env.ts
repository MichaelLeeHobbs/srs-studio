import { SrsError } from '@srs-studio/core';

// Variables coding agents set in the shells they run. The owner's decisions come only from the client, so
// `serve` refuses to start inside such a shell. A speed bump, not proof: an agent can unset them.
export const AGENT_ENV_VARS = [
  // Claude Code
  'CLAUDECODE',
  'CLAUDE_CODE_ENTRYPOINT',
  // OpenAI Codex CLI
  'CODEX_SANDBOX',
  'CODEX_SANDBOX_NETWORK_DISABLED',
  // Gemini CLI
  'GEMINI_CLI',
  // Cursor's agent
  'CURSOR_AGENT',
] as const;

export function agentEnvVar(env: Readonly<Record<string, string | undefined>>): string | null {
  return AGENT_ENV_VARS.find((name) => (env[name] ?? '') !== '') ?? null;
}

export function assertNotAgentShell(env: Readonly<Record<string, string | undefined>>): void {
  const found = agentEnvVar(env);
  if (found === null) return;
  throw new SrsError(
    'agent-environment',
    `srs-studio serve records the owner's decisions, so it will not start where ${found} is set (a coding agent's shell). Run it in your own terminal.`,
  );
}
