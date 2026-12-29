import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';

/** What to do when the client cannot ask the human directly (no elicitation support). */
export type Fallback = 'code' | 'deny';

/** Issues single-use codes for the fallback. A code is bound to one action on one target. */
export interface CodeStore {
  issueCode(action: string, targetId: string): string;
  checkCode(action: string, targetId: string, code: string): boolean;
}

export interface HoldRequest {
  action: string; // tool name
  targetId: string;
  summary: string; // what the human is asked
  code?: string; // the tool's confirmationCode argument, used by the code fallback only
  signal?: AbortSignal; // the tool call's signal, so a call the agent gave up on never runs
}

export interface ToolResult {
  [key: string]: unknown;
  content: { type: 'text'; text: string }[];
  isError?: boolean;
}

export const text = (data: unknown): ToolResult => ({ content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
export const fail = (message: string): ToolResult => ({ content: [{ type: 'text', text: message }], isError: true });

/**
 * A hold point: `run` happens only after a human says yes. With elicitation the client shows the
 * question to the person directly, so the model cannot answer for them. The code fallback is only a
 * speed bump, because the model receives the code and can call the tool again by itself. Use 'deny'
 * if your client lacks elicitation and the action must be human-only.
 */
export function createHoldPoint(server: McpServer, codes: CodeStore, fallback: Fallback = 'code') {
  async function askHuman(summary: string, signal?: AbortSignal): Promise<boolean> {
    try {
      const res = await server.server.elicitInput(
        {
          message: summary,
          requestedSchema: {
            type: 'object',
            properties: { confirm: { type: 'boolean', title: 'Approve this action?' } },
            required: ['confirm'],
          },
        },
        { signal },
      );
      return res.action === 'accept' && res.content?.confirm === true;
    } catch {
      return false; // fail closed: timeout, cancellation or a broken prompt
    }
  }

  return async function hold({ action, targetId, summary, code, signal }: HoldRequest, run: () => ToolResult): Promise<ToolResult> {
    if (server.server.getClientCapabilities()?.elicitation) {
      const approved = await askHuman(summary, signal);
      return approved && !signal?.aborted ? run() : fail('The human did not approve. Nothing was changed.');
    }
    if (fallback === 'deny') return fail('This client cannot ask the human for approval, so the action is blocked.');
    if (!code) {
      return text({
        done: false,
        awaiting: 'human approval',
        instruction: `Show this to the user: "${summary}". Only if they explicitly approve, call ${action} again with confirmationCode "${codes.issueCode(action, targetId)}".`,
      });
    }
    return codes.checkCode(action, targetId, code) ? run() : fail('Invalid or expired confirmation code. Nothing was changed.');
  };
}
