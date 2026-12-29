import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { Fallback, ToolResult, createHoldPoint, fail, text } from './gate';
import { EsignStore, StoreError } from './store';

export interface ServerOptions {
  store?: EsignStore;
  fallback?: Fallback;
  devTools?: boolean;
}

/** The server without a transport, so it runs over stdio, in tests and in the browser demo. */
export function createServer(opts: ServerOptions = {}) {
  const store = opts.store ?? new EsignStore();
  const server = new McpServer({ name: 'holdpoint', version: '0.2.0' });
  const hold = createHoldPoint(server, store, opts.fallback);

  const handle = async (fn: () => Promise<ToolResult> | ToolResult) => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof StoreError) return fail(e.message);
      throw e;
    }
  };

  server.registerTool('list_templates', {
    title: 'List templates', description: 'List available document templates.',
    annotations: { readOnlyHint: true },
  }, async () => text(store.listTemplates()));

  server.registerTool('create_envelope', {
    title: 'Create draft envelope',
    description: 'Create a DRAFT envelope from a template. Nothing is sent to signers until send_envelope is approved by a human.',
    inputSchema: {
      templateId: z.string().min(1),
      title: z.string().min(1).max(120),
      signers: z.array(z.object({ name: z.string().min(1).max(80), email: z.string().email().max(120) })).min(1).max(5),
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  }, async (args) => handle(() => text(store.createDraft(args))));

  server.registerTool('get_status', {
    title: 'Get envelope status', description: 'Get status and per-signer progress of an envelope.',
    inputSchema: { envelopeId: z.string() }, annotations: { readOnlyHint: true, idempotentHint: true },
  }, async ({ envelopeId }) => handle(() => text(store.get(envelopeId))));

  server.registerTool('send_envelope', {
    title: 'Send envelope for signature',
    description: 'Send a draft to its signers. Requires explicit human approval. Never invent or guess a confirmation code.',
    inputSchema: { envelopeId: z.string(), confirmationCode: z.string().optional() },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ envelopeId, confirmationCode }, extra) => handle(() => {
    const env = store.get(envelopeId);
    if (env.status !== 'draft') return fail(`envelope is ${env.status}, only drafts can be sent`);
    const summary = `Send "${env.title}" to ${env.signers.map((s) => s.email).join(', ')}?`;
    return hold(
      { action: 'send_envelope', targetId: envelopeId, summary, code: confirmationCode, signal: extra.signal },
      () => text(store.send(envelopeId)),
    );
  }));

  server.registerTool('cancel_envelope', {
    title: 'Cancel envelope', description: 'Cancel a draft or sent envelope. Requires explicit human approval.',
    inputSchema: { envelopeId: z.string(), confirmationCode: z.string().optional() },
    annotations: { readOnlyHint: false, destructiveHint: true },
  }, async ({ envelopeId, confirmationCode }, extra) => handle(() => {
    const env = store.get(envelopeId);
    const summary = `Cancel "${env.title}" (${env.status})? Signers will no longer be able to sign.`;
    return hold(
      { action: 'cancel_envelope', targetId: envelopeId, summary, code: confirmationCode, signal: extra.signal },
      () => text(store.cancel(envelopeId)),
    );
  }));

  if (opts.devTools) {
    server.registerTool('simulate_signing', {
      title: 'Dev: simulate a signature', description: 'Development only. Marks a signer as signed.',
      inputSchema: { envelopeId: z.string(), email: z.string().email() },
    }, async ({ envelopeId, email }) => handle(() => text(store.simulateSigned(envelopeId, email))));
  }

  return { server, store };
}
