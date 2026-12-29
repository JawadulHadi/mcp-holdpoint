#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { createServer } from './app';

export { createServer, type ServerOptions } from './app';
export { createHoldPoint, type CodeStore, type Fallback, type HoldRequest } from './gate';

async function main() {
  const env = process.env;
  const { server } = createServer({
    // The ESIGN_ names are still read so an older "deny" config cannot silently become weaker.
    fallback: [env.HOLDPOINT_FALLBACK, env.ESIGN_FALLBACK].includes('deny') ? 'deny' : 'code',
    devTools: env.HOLDPOINT_DEV_TOOLS === '1' || env.ESIGN_DEV_TOOLS === '1',
  });
  await server.connect(new StdioServerTransport());
  console.error('mcp-holdpoint running on stdio'); // stdout is reserved for the protocol
}

if (require.main === module) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
