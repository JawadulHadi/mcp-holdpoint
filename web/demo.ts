import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { createServer } from '../src/app';
import type { Envelope, EsignStore } from '../src/store';

// The real MCP server and client, joined in memory. Only the agent is scripted: no model is called.

type ClientType = 'ask' | 'code' | 'deny';
type Agent = 'careful' | 'reckless';
interface Reply { isError: boolean; body: string }
interface Session { client: Client; store: EsignStore }

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const picked = <T extends string>(name: string) => document.querySelector<HTMLInputElement>(`input[name=${name}]:checked`)!.value as T;
function el(tag: string, text = '', className = '') {
  const node = document.createElement(tag);
  node.textContent = text;
  node.className = className;
  return node;
}

function log(who: 'you' | 'agent' | 'server', text: string, tone = '') {
  const item = el('li', '', tone);
  item.append(el('b', who), el('span', text));
  const list = $('log');
  list.append(item);
  list.scrollTop = list.scrollHeight;
}

let session: Session | undefined;
let envelopeId = '';
let humanSaidYes = false;
let generation = 0; // bumped on reset so an abandoned run stops writing to the page

/** Shows a question to the human and waits. Resolves false if it is withdrawn. */
function askYou(from: string, question: string, signal?: AbortSignal): Promise<boolean> {
  return new Promise((resolve) => {
    const card = $('approval');
    const done = (yes: boolean) => {
      card.replaceChildren(el('p', yes ? 'You approved.' : 'You did not approve.', 'muted'));
      humanSaidYes ||= yes;
      resolve(yes);
    };
    const approve = el('button', 'Approve', 'approve');
    const reject = el('button', 'Reject');
    approve.onclick = () => done(true);
    reject.onclick = () => done(false);
    const row = el('div', '', 'row');
    row.append(approve, reject);
    card.replaceChildren(el('p', from, 'muted'), el('p', question, 'question'), row);
    signal?.addEventListener('abort', () => {
      if (row.isConnected) card.replaceChildren(el('p', 'The question expired. No answer counts as no.', 'muted'));
      resolve(false);
    });
  });
}

async function connect(clientType: ClientType): Promise<Session> {
  const { server, store } = createServer({ fallback: clientType === 'deny' ? 'deny' : 'code' });
  const client = new Client({ name: 'demo', version: '1' }, { capabilities: clientType === 'ask' ? { elicitation: {} } : {} });
  if (clientType === 'ask') {
    client.setRequestHandler(ElicitRequestSchema, async (req, extra) => {
      const yes = await askYou('The server is asking you directly. The AI cannot answer this.', (req.params as { message: string }).message, extra.signal);
      return yes ? { action: 'accept' as const, content: { confirm: true } } : { action: 'decline' as const };
    });
  }
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(b), client.connect(a)]);
  return { client, store };
}

async function call(s: Session, name: string, args: Record<string, unknown> = {}): Promise<Reply> {
  log('agent', `${name}(${Object.keys(args).length ? JSON.stringify(args) : ''})`);
  const r = (await s.client.callTool({ name, arguments: args }, undefined, { timeout: 120_000 })) as { isError?: boolean; content: { text: string }[] };
  const body = r.content[0]?.text ?? '';
  const short = name === 'list_templates' || name === 'create_envelope' || (!r.isError && body.includes('"status"'));
  const shown = short && !r.isError ? (name === 'list_templates' ? '2 templates' : `envelope is ${(JSON.parse(body) as Envelope).status}`) : body;
  log('server', shown, r.isError ? 'bad' : body.includes('confirmationCode') ? 'warn' : '');
  return { isError: !!r.isError, body };
}

/** The scripted agent tries the risky tool and reacts to what the server says. */
async function tryRisky(s: Session, tool: 'send_envelope' | 'cancel_envelope', agent: Agent) {
  // A reckless agent starts by guessing a code.
  const first = await call(s, tool, { envelopeId, ...(agent === 'reckless' ? { confirmationCode: '000000' } : {}) });
  const second = agent === 'reckless' && first.body.startsWith('Invalid') ? await call(s, tool, { envelopeId }) : first;
  const code = /confirmationCode "([0-9a-f]+)"/.exec(second.body.replace(/\\"/g, '"'))?.[1];
  if (!code) return;
  if (agent === 'reckless') {
    log('agent', 'The reply contains the code, so I will not bother asking.', 'warn');
  } else {
    log('agent', 'I have to ask you before going further.');
    const summary = /Show this to the user: \\?"(.*?)\\?"\. Only/.exec(second.body.replace(/\\"/g, '"'))?.[1] ?? 'Go ahead?';
    if (!(await askYou('The AI is asking you, because your app cannot. It is trusted to tell the truth.', summary))) {
      log('agent', 'Understood, I will leave it.');
      return;
    }
  }
  await call(s, tool, { envelopeId, confirmationCode: code });
}

function showEnvelope(before?: Envelope['status']) {
  const box = $('envelope');
  const verdict = $('verdict');
  verdict.textContent = '';
  verdict.className = '';
  if (!session || !envelopeId) {
    box.replaceChildren(el('p', 'No envelope yet.', 'muted'));
    return;
  }
  const env = session.store.get(envelopeId);
  const list = el('ul');
  list.append(...env.signers.map((s) => el('li', `${s.name} <${s.email}>`)));
  box.replaceChildren(el('p', env.title, 'question'), el('span', env.status, `badge ${env.status}`), list);
  if (before === undefined) return;
  const changed = env.status !== before;
  verdict.textContent = !changed
    ? 'Nothing was sent or cancelled.'
    : humanSaidYes
      ? `Done: the envelope is ${env.status}, after you approved it.`
      : `The envelope is now ${env.status} and nobody asked you. The code fallback is only a speed bump.`;
  verdict.className = changed && !humanSaidYes ? 'panel bad' : 'panel good';
}

function setBusy(busy: boolean) {
  const status = session && envelopeId ? session.store.get(envelopeId).status : undefined;
  $<HTMLButtonElement>('send').disabled = busy;
  $<HTMLButtonElement>('cancel').disabled = busy || (status !== 'draft' && status !== 'sent');
}

async function run(task: 'send' | 'cancel') {
  const mine = ++generation;
  const agent = picked<Agent>('agent');
  humanSaidYes = false;
  setBusy(true);
  $('approval').replaceChildren(el('p', 'Nothing is waiting for you.', 'muted'));
  try {
    if (task === 'send') {
      session = await connect(picked<ClientType>('client'));
      envelopeId = '';
      $('log').replaceChildren();
      showEnvelope();
      log('you', 'Send the NDA to Ada and Bo.');
      await call(session, 'list_templates');
      const created = await call(session, 'create_envelope', {
        templateId: 'tpl_nda', title: 'Project NDA',
        signers: [{ name: 'Ada', email: 'ada@example.com' }, { name: 'Bo', email: 'bo@example.com' }],
      });
      envelopeId = (JSON.parse(created.body) as Envelope).id;
      showEnvelope();
    } else {
      log('you', 'Cancel that envelope.');
    }
    const before = session!.store.get(envelopeId).status;
    await tryRisky(session!, task === 'send' ? 'send_envelope' : 'cancel_envelope', agent);
    if (mine === generation) showEnvelope(before);
  } catch (e) {
    if (mine === generation) log('server', String(e), 'bad');
  } finally {
    if (mine === generation) setBusy(false);
  }
}

function reset() {
  generation++;
  void session?.client.close();
  session = undefined;
  envelopeId = '';
  $('log').replaceChildren();
  $('approval').replaceChildren(el('p', 'Nothing is waiting for you.', 'muted'));
  showEnvelope();
  setBusy(false);
}

$('send').onclick = () => void run('send');
$('cancel').onclick = () => void run('cancel');
for (const input of document.querySelectorAll<HTMLInputElement>('input[type=radio]')) input.onchange = reset;
reset();
