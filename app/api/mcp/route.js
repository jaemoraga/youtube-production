// The Claude connector (MCP, streamable HTTP, stateless JSON responses).
// "Grab the YouTube dossier for TrustYou" → get_youtube_dossier { company: "TrustYou" }.
// "Import this script for TrustYou" → import_youtube_script (a new version, never shown to the client).
// "Show it to the client" → share_youtube_script, which must name the version it means.
// Signed-in HTR admins only (lib/oauth.js); without a token Claude is pointed to the sign-in.
import { temporaryVideoUrl } from '@/lib/jobs.js';
import { siteUrl } from '@/lib/alerts.js';
import { CORS, bearer, originOf } from '@/lib/oauth.js';
import { projectStatus } from '@/lib/project-shared.js';
import { whoFromSession } from '@/lib/notify.js';
import { listProjects } from '@/lib/projects.js';
import * as R from '@/lib/script-release.js';
import { previewFormat } from '@/lib/script-format.js';
import * as S from '@/lib/script.js';
import { STAGE } from '@/lib/stages.js';
import { scheduleGuideRefresh } from '@/lib/guide-refresh.js';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;   // a locked script's editing guide is rebuilt after an import (scheduleGuideRefresh)

const PROTOCOLS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const TOOLS = [
  {
    name: 'list_youtube_projects',
    title: 'List YouTube projects',
    description: 'Lists Hotel Tech Report YouTube Studio client projects (sponsored long-form YouTube product reviews): company, product, project id, current stage and script status. Use it to find a project before fetching its dossier.',
    inputSchema: { type: 'object', properties: { include_complete: { type: 'boolean', description: 'Also list finished projects. Default false.' } } },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'get_youtube_dossier',
    title: 'Get a YouTube dossier',
    description: 'Gets everything for one client\'s Hotel Tech Report YouTube video: the vendor-filled sponsor dossier, HTR\'s internal dossier (ratings, verified review count, case studies, integrations), the demo video transcript with timestamps, the vendor website text, links to every brand file and demo video (valid 24 hours), and the current script with the version the client sees and any client comments. Use it when asked for a company\'s "YouTube dossier", script materials or research pack. Pass the company or product name as the user says it (for example "TrustYou" or "Jonas"); if several projects match, it lists them so you can pass project_id.',
    inputSchema: {
      type: 'object',
      properties: {
        company: { type: 'string', description: 'Company or product name, e.g. "TrustYou", "Jonas Hospitality", "chatlyn".' },
        project_id: { type: 'string', description: 'A project id from list_youtube_projects, when a company has more than one project.' },
        include_script: { type: 'boolean', description: 'Include the current script, the client-visible version and client comments. Default true.' },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false },
  },
  {
    name: 'import_youtube_script',
    title: 'Import a script into YouTube Studio',
    description: 'Puts a script written outside the app (in this chat, ChatGPT or a Google Doc) into a client\'s YouTube Studio project as its newest version, formatted the way the app shows scripts (section headings in [BRACKETS], one paragraph per line, 🕒 [mm:ss] demo timestamps kept for the editor and hidden from the client). It never shows anything to the client: the client keeps seeing the version they saw before until share_youtube_script is called. Pass the whole script as text, exactly as written; chat filler before the first section is dropped. Use preview: true first to check the sections found and the spoken word count without saving. Refused if the client already approved the script for filming or the app is writing a draft.',
    inputSchema: {
      type: 'object',
      properties: {
        company: { type: 'string', description: 'Company or product name, e.g. "TrustYou".' },
        project_id: { type: 'string', description: 'A project id from list_youtube_projects, when a company has more than one project.' },
        text: { type: 'string', description: 'The complete script.' },
        preview: { type: 'boolean', description: 'Only show how it would be formatted (sections found and missing, spoken words); save nothing. Default false.' },
      },
      required: ['text'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'share_youtube_script',
    title: 'Show a script version to the client',
    description: 'Shows the newest version of a project\'s script to the client and emails the client\'s contacts ("We\'ve updated the script", or the first-release email that opens their review window). Client-facing: only call it after the user has explicitly said to show this version to the client. version must be the newest version number (from import_youtube_script or get_youtube_dossier); if a newer one exists, nothing is shared.',
    inputSchema: {
      type: 'object',
      properties: {
        company: { type: 'string', description: 'Company or product name, e.g. "TrustYou".' },
        project_id: { type: 'string', description: 'A project id from list_youtube_projects, when a company has more than one project.' },
        version: { type: 'integer', description: 'The version number to show the client. Must be the newest version.' },
      },
      required: ['version'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true },
  },
];

const norm = (t) => String(t || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '');
const stageLabel = (p) => STAGE[projectStatus(p)]?.label || projectStatus(p);

async function listTool({ include_complete = false } = {}) {
  const all = (await listProjects()).filter((p) => include_complete || projectStatus(p) !== 'complete');
  if (!all.length) return 'No YouTube projects found.';
  const rows = await Promise.all(all.map(async (p) => {
    const s = await S.getScript(p.id).catch(() => null);
    const v = S.current(s);
    const script = !s ? 'no script yet' : s.status === 'running' ? 'being written' : `version ${v?.n ?? '?'}${s.shared ? `, client sees version ${s.shared.version}` : ', not shown to client'}${s.client?.approvedAt ? ', approved by client' : ''}`;
    return `- ${p.companyName}: ${p.internal?.htr?.name || p.name} | project_id ${p.id} | ${stageLabel(p)} | script: ${script}`;
  }));
  return `YouTube projects (${all.length}):\n${rows.join('\n')}`;
}

// One project from a company name or project id. Returns { p } or { message } explaining what to pass instead.
async function resolveProject({ company = '', project_id = '' }, tool) {
  const projects = await listProjects();
  let matches;
  if (project_id) matches = projects.filter((p) => p.id === String(project_id).trim());
  else {
    const q = norm(company);
    if (!q) throw new Error('Say which company: pass company (e.g. "TrustYou") or project_id.');
    const fields = (p) => [p.companyName, p.company, p.name, p.internal?.htr?.name, p.product].map(norm).filter(Boolean);
    matches = projects.filter((p) => fields(p).some((f) => f === q));
    if (!matches.length) matches = projects.filter((p) => fields(p).some((f) => f.includes(q) || q.includes(f)));
    const live = matches.filter((p) => projectStatus(p) !== 'complete');
    if (live.length) matches = live;
  }
  if (!matches.length) return { message: `No YouTube project matches "${company || project_id}". Projects: ${projects.map((p) => p.companyName).join(', ') || 'none'}.` };
  if (matches.length > 1) return { message: `Several projects match "${company}". Call ${tool} again with one project_id:\n${matches.map((p) => `- ${p.companyName}: ${p.name} | project_id ${p.id} | ${stageLabel(p)}`).join('\n')}` };
  return { p: matches[0] };
}

const clientSees = (s) => (s?.shared ? `The client sees version ${s.shared.version}.` : 'Nothing has been shown to the client yet.');

async function importTool({ company, project_id, text = '', preview = false } = {}, who) {
  if (String(text).trim().length < 200) throw new Error('Pass the whole script as text (it looks empty or too short).');
  const r = await resolveProject({ company, project_id }, 'import_youtube_script');
  if (r.message) return r.message;
  const { p } = r;
  const f = previewFormat(text);
  const shape = `${f.words.toLocaleString('en-US')} spoken words, ${f.paragraphs} paragraphs. Sections found: ${f.sections.join(', ') || 'none'}.${f.missing.length ? ` Missing sections: ${f.missing.join(', ')}.` : ''}`;
  if (preview) return `Preview only, nothing saved (${p.companyName}, project_id ${p.id}).\n${shape}\n\nAs it would be stored:\n\n${f.text}`;
  const before = S.current(await S.getScript(p.id).catch(() => null));
  const script = await R.importInto(p, text, who);
  const v = S.current(script);
  if (before && v.n === before.n) return `No change: that text matches version ${v.n} of the ${p.companyName} script. ${clientSees(script)}`;
  scheduleGuideRefresh(p, who);
  const guide = p.script?.lockedAt ? ' The script is locked for filming, so the editing guide is being rebuilt from this version.' : '';
  return `Imported into ${p.companyName} (${p.name}) as version ${v.n}. ${shape}\nNot shown to the client: ${clientSees(script).toLowerCase()} To show version ${v.n}, call share_youtube_script with version ${v.n} once the user says so.${guide}\nAdmin page: ${siteUrl()}/admin/projects/${p.id}/script`;
}

async function shareTool({ company, project_id, version } = {}, who) {
  const r = await resolveProject({ company, project_id }, 'share_youtube_script');
  if (r.message) return r.message;
  const { p } = r;
  const s = await S.getScript(p.id).catch(() => null);
  const v = S.current(s);
  if (!v) throw new Error(`${p.companyName} has no script yet.`);
  if (Number(version) !== v.n) throw new Error(`Nothing shared. The newest ${p.companyName} version is ${v.n}, not ${version}. Only the newest version can be shown; check it with get_youtube_dossier and call again with version ${v.n} if the user wants that one shown.`);
  if (s.client?.approvedAt) throw new Error('The client approved this script for filming, so it is locked.');
  if (s.shared?.version === v.n) return `Version ${v.n} is already the one the ${p.companyName} client sees. Nothing sent.`;
  const first = !p.script?.releasedAt;
  await R.shareLatest(p, who);
  const deadline = p.script?.window?.deadline ? new Date(p.script.window.deadline).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : null;
  return `Version ${v.n} is now shown to the ${p.companyName} client. ${first ? 'This was the first release, so their review window opened and they got the release email.' : 'Their contacts were emailed that the script was updated.'}${deadline ? ` Review deadline: ${deadline} Pacific.` : ''}`;
}

async function dossierTool({ company = '', project_id = '', include_script = true } = {}) {
  const r = await resolveProject({ company, project_id }, 'get_youtube_dossier');
  if (r.message) return r.message;
  const { p } = r;
  const m = await S.exportMaterials(p);
  const link = async (f) => `- ${f.name}${f.size ? ` (${Math.round(f.size / 1024)} KB)` : ''}: ${await temporaryVideoUrl(f.path, 24).catch(() => 'link unavailable')}`;
  const parts = [
    `Project: ${p.name} (project_id ${p.id}) · stage: ${stageLabel(p)}`,
    m.pack,
    m.files.length ? `## Brand files (${m.files.length}; links valid 24 hours)\n${(await Promise.all(m.files.map(link))).join('\n')}` : '## Brand files\nNone uploaded.',
    m.videos.length ? `## Demo video files (links valid 24 hours)\n${(await Promise.all(m.videos.map(link))).join('\n')}` : null,
  ];
  if (include_script !== false) {
    const s = await S.getScript(p.id).catch(() => null);
    const v = S.current(s);
    if (!v) parts.push('## Current script\nNo script yet.');
    else {
      const a = S.analyze(v.text);
      parts.push(`## Current script (version ${v.n}, ${v.source}, ${a.words} spoken words; ${s.shared ? `the client sees version ${s.shared.version}` : 'not shown to the client yet'}${s.client?.approvedAt ? '; approved by the client for filming' : ''})\nLines starting 🕒 [mm:ss] point to the demo video and are hidden from the client.\n\n${v.text}`);
      const comments = (s.comments || []).filter((c) => !['implemented', 'declined'].includes(c.status));
      if (comments.length) parts.push(`## Client comments not yet resolved (${comments.length})\n${comments.map((c) => `- ${c.by?.name || 'Client'}${c.quote ? ` on "${c.quote}"` : c.para === null ? ' (whole script)' : ` (paragraph ${c.para + 1})`}: ${c.text}`).join('\n')}`);
    }
  }
  return parts.filter(Boolean).join('\n\n');
}

const rpc = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

async function handle(msg, who) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg?.id ?? null, -32600, 'Invalid request');
  if (msg.id === undefined) return null;   // notifications need no answer
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion;
      return rpc(msg.id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'htr-youtube-studio', title: 'Hotel Tech Report YouTube Studio', version: '1.1.0' },
        instructions: 'Hotel Tech Report YouTube Studio. "The YouTube dossier for <company>" means get_youtube_dossier with that company. Vendor dossier content is the vendor\'s own claims; the HTR internal dossier is Hotel Tech Report data, and its verified review count is the number to use in scripts. import_youtube_script saves a script as the newest version without showing it to the client. share_youtube_script shows it to the client and emails them: call it only when the user has said to show that version to the client in this conversation.',
      });
    }
    case 'ping': return rpc(msg.id, {});
    case 'tools/list': return rpc(msg.id, { tools: TOOLS });
    case 'tools/call': {
      const { name, arguments: args = {} } = msg.params || {};
      try {
        const run = { list_youtube_projects: () => listTool(args), get_youtube_dossier: () => dossierTool(args), import_youtube_script: () => importTool(args, who), share_youtube_script: () => shareTool(args, who) }[name];
        const text = run ? await run() : null;
        if (text === null) return rpcError(msg.id, -32602, `Unknown tool: ${name}`);
        return rpc(msg.id, { content: [{ type: 'text', text }] });
      } catch (e) {
        return rpc(msg.id, { content: [{ type: 'text', text: e.message }], isError: true });
      }
    }
    default: return rpcError(msg.id, -32601, `Method not found: ${msg.method}`);
  }
}

export async function POST(request) {
  const email = bearer(request);
  if (!email) {
    const origin = originOf(request);
    return Response.json({ error: 'unauthorized', error_description: 'Sign in to Hotel Tech Report YouTube Studio.' }, {
      status: 401, headers: { ...CORS, 'www-authenticate': `Bearer resource_metadata="${origin}/.well-known/oauth-protected-resource", scope="dossiers:read"` },
    });
  }
  const body = await request.json().catch(() => undefined);
  if (body === undefined) return Response.json(rpcError(null, -32700, 'Parse error'), { status: 400, headers: CORS });
  const who = await whoFromSession({ r: 'admin', e: email });
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handle(m, who)))).filter(Boolean);
    return out.length ? Response.json(out, { headers: CORS }) : new Response(null, { status: 202, headers: CORS });
  }
  const out = await handle(body, who);
  return out ? Response.json(out, { headers: CORS }) : new Response(null, { status: 202, headers: CORS });
}

// No server-to-client stream: this connector only answers requests.
export const GET = () => new Response('Method not allowed', { status: 405, headers: { ...CORS, allow: 'POST' } });
export const DELETE = GET;
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
