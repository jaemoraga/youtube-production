// The Claude connector (MCP, streamable HTTP, stateless JSON responses).
// "Grab the YouTube dossier for TrustYou" → get_youtube_dossier { company: "TrustYou" }.
// Scripts are written in Claude and come back through import_youtube_script. HTR's comments to the client go in
// with add_youtube_script_comment and come out with remove_youtube_script_comment.
// Signed-in HTR admins only (lib/oauth.js); without a token Claude is pointed to the sign-in.
import { temporaryVideoUrl } from '@/lib/jobs.js';
import { siteUrl } from '@/lib/alerts.js';
import { CORS, bearer, originOf } from '@/lib/oauth.js';
import { projectStatus } from '@/lib/project-shared.js';
import { getProject, listProjects } from '@/lib/projects.js';
import { addScriptNote, importScriptVersion, shareScript } from '@/lib/script-actions.js';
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
    title: 'Import a YouTube script',
    description: 'Imports a finished Hotel Tech Report YouTube review script (written in Claude) into a project in YouTube Studio as its next version. Section headings like [HOOK AND INTRO] become the standard sections, and demo timestamps like 🕒 [12:28] at the start of a paragraph are kept for the editor and hidden from the client. Only call it after Jordan has approved importing that script. With show_to_client the client sees it at once: the first release emails them and opens their review window; later versions are swapped in without an email. If the client has unanswered comments on the version they see, the import is refused with a warning; tell Jordan, and only pass override_client_comments after he says to import over them.',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'The project id from get_youtube_dossier or list_youtube_projects.' },
        script: { type: 'string', description: 'The complete script text, with section headings and 🕒 [mm:ss] demo timestamps.' },
        show_to_client: { type: 'boolean', description: 'Show this version to the client right away. Default false (saved for HTR only).' },
        override_client_comments: { type: 'boolean', description: 'Import even though the client has unanswered comments on the version they see. Only after Jordan confirms. Default false.' },
      },
      required: ['project_id', 'script'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'add_youtube_script_comment',
    title: 'Comment on a YouTube script',
    description: 'Leaves a comment from Hotel Tech Report on a project\'s script, the same as an HTR admin commenting in YouTube Studio. It is attached to the latest script version: pass quote (words copied exactly from the script; the comment is pinned to the paragraph that contains them and those words are highlighted), or paragraph (the number shown in get_youtube_dossier comment lists, counting from 1, section headings included), or neither for a comment on the whole script. The client sees it beside the script once that version is the one shown to them; it is not a client request and is never picked up by Implement revisions. Write it to the client in plain text. Only call it after Jordan has approved the wording. email_client also emails the client\'s contacts the comment and a link, only when they can already see it.',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'The project id from get_youtube_dossier or list_youtube_projects.' },
        comment: { type: 'string', description: 'The comment, written to the client.' },
        quote: { type: 'string', description: 'Words copied exactly from the script that the comment is about. Optional.' },
        paragraph: { type: 'integer', minimum: 1, description: 'The paragraph number, counting from 1 with section headings included. Optional; quote is preferred.' },
        email_client: { type: 'boolean', description: 'Also email the client about this comment. Default false.' },
      },
      required: ['project_id', 'comment'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'answer_youtube_script_comment',
    title: 'Answer a client comment on a YouTube script',
    description: 'Records Hotel Tech Report\'s answer to one client comment on a script, the way HTR replies to each comment when it sends a new version: decision "implemented" (done as asked; reply optional, defaults to "Done."), "our-way" (implemented, but differently from what they asked; reply explains why, kindly) or "declined" (not implemented; reply explains why, kindly). Get comment ids from get_youtube_dossier. Answers are not sent on their own: they wait with the draft and reach the client, beside the new version, when it is shown to them (import_youtube_script with show_to_client, or release_youtube_script_answers if the client already sees the latest version). An answer can be changed until it is sent. Only after Jordan has approved the answers. Write replies in plain text, friendly, no em dashes.',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'The project id.' },
        comment_id: { type: 'string', description: 'The client comment id, from get_youtube_dossier.' },
        decision: { type: 'string', enum: ['implemented', 'our-way', 'declined'], description: 'How the comment was handled.' },
        reply: { type: 'string', description: 'The reply the client reads. Required for our-way and declined.' },
      },
      required: ['project_id', 'comment_id', 'decision'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  },
  {
    name: 'release_youtube_script_answers',
    title: 'Send answers to the client',
    description: 'Shows the client the latest script version together with every answered comment, and emails them that their comments were answered. Use it when the answers are ready and no new script is being imported (import_youtube_script with show_to_client does the same in one step). Only after Jordan says to send.',
    inputSchema: { type: 'object', properties: { project_id: { type: 'string', description: 'The project id.' } }, required: ['project_id'] },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  },
  {
    name: 'remove_youtube_script_comment',
    title: 'Remove a YouTube script comment',
    description: 'Removes a comment Hotel Tech Report left on a script (never a client\'s comment). Get the comment id from get_youtube_dossier. Only when Jordan asks.',
    inputSchema: {
      type: 'object',
      properties: {
        project_id: { type: 'string', description: 'The project id.' },
        comment_id: { type: 'string', description: 'The id of the Hotel Tech Report comment, from get_youtube_dossier.' },
      },
      required: ['project_id', 'comment_id'],
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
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

async function dossierTool({ company = '', project_id = '', include_script = true } = {}) {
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
  if (!matches.length) return `No YouTube project matches "${company || project_id}". Projects: ${projects.map((p) => p.companyName).join(', ') || 'none'}.`;
  if (matches.length > 1) return `Several projects match "${company}". Call get_youtube_dossier again with one project_id:\n${matches.map((p) => `- ${p.companyName}: ${p.name} | project_id ${p.id} | ${stageLabel(p)}`).join('\n')}`;
  const p = matches[0];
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
      const where = (c) => `${c.version !== v.n ? `version ${c.version}, ` : ''}${c.quote ? `on "${c.quote}"` : c.para === null ? 'whole script' : `paragraph ${c.para + 1}`}`;
      const state = (c) => (c.status === 'drafted' ? `answered, not sent yet: ${S.ANSWERS[c.decision] || c.decision}${c.draftReply && c.draftReply !== 'Done.' ? `, reply "${c.draftReply}"` : ''}` : c.status === 'needs-decision' ? 'held for Jordan\'s decision' : 'not answered');
      const comments = (s.comments || []).filter((c) => !['implemented', 'declined', 'htr'].includes(c.status));
      if (comments.length) parts.push(`## Client comments not yet sent an answer (${comments.length})\n${comments.map((c) => `- [comment_id ${c.id}] ${c.by?.name || 'Client'} (${where(c)}${c.replyTo ? `, replying to comment ${c.replyTo}` : ''}; ${state(c)}): ${c.text}`).join('\n')}`);
      const notes = (s.comments || []).filter((c) => c.status === 'htr');
      if (notes.length) parts.push(`## Hotel Tech Report comments to the client (${notes.length})\n${notes.map((c) => `- [comment_id ${c.id}] (${where(c)}; ${S.noteVisible(s, c) ? 'client can see it' : 'client sees it once this version is shown to them'}): ${c.text}`).join('\n')}`);
    }
  }
  return parts.filter(Boolean).join('\n\n');
}

async function importTool({ project_id = '', script = '', show_to_client = false, override_client_comments = false } = {}, email = null) {
  const p = project_id ? await getProject(String(project_id).trim()) : null;
  if (!p) throw new Error(`No YouTube project with project_id "${project_id}". Use list_youtube_projects to find it.`);
  const who = { role: 'admin', email, name: email ? `${email.split('@')[0]} (Hotel Tech Report)` : 'Hotel Tech Report' };
  let r;
  try {
    r = await importScriptVersion(p, who, { text: String(script || ''), share: !!show_to_client, override: !!override_client_comments });
  } catch (e) {
    if (e.code === 'client-comments') return `NOT IMPORTED. Warning: ${e.message} Tell Jordan before doing anything else. Only if he says to import over the client's comments, call import_youtube_script again with override_client_comments: true.`;
    throw e;
  }
  scheduleGuideRefresh(p, who);   // locked for filming: the editing guide is rebuilt from this version
  const v = S.current(r.script);
  const words = S.analyze(v.text).words.toLocaleString('en-US');
  const seen = r.script.shared ? `The client sees version ${r.script.shared.version}${r.shared ? (r.shared.emailed ? ' and was emailed' : ' (no email: later versions are swapped in quietly)') : ''}.` : 'Not shown to the client.';
  const guide = p.script?.lockedAt ? ' The script is locked for filming, so the editing guide is being rebuilt from this version.' : '';
  return `Imported into ${p.companyName} as version ${v.n} (${words} spoken words). ${seen}${guide}\nScript page: ${siteUrl()}/admin/projects/${p.id}/script`;
}

async function commentTool({ project_id = '', comment = '', quote = '', paragraph = null, email_client = false } = {}, email = null) {
  const p = project_id ? await getProject(String(project_id).trim()) : null;
  if (!p) throw new Error(`No YouTube project with project_id "${project_id}". Use list_youtube_projects to find it.`);
  const who = { role: 'admin', email, name: email ? `${email.split('@')[0]} (Hotel Tech Report)` : 'Hotel Tech Report' };
  const para = Number.isInteger(paragraph) ? paragraph - 1 : null;
  const r = await addScriptNote(p, who, { para, quote: String(quote || ''), text: String(comment || ''), email: !!email_client });
  const c = r.comment;
  const at = c.quote ? `on "${c.quote}"` : c.para === null ? 'on the whole script' : `on paragraph ${c.para + 1}`;
  const seen = r.visible ? `The client can see it${r.emailed ? ' and was emailed' : email_client ? ' (no email: the company has no contacts)' : ''}.` : `The client sees version ${r.script.shared?.version ?? 'none yet'}, so they will see it once version ${c.version} is shown to them${email_client ? ' (no email sent)' : ''}.`;
  return `Comment added to ${p.companyName}'s script, version ${c.version}, ${at} (comment_id ${c.id}). ${seen}\nScript page: ${siteUrl()}/admin/projects/${p.id}/script`;
}

async function answerTool({ project_id = '', comment_id = '', decision = '', reply = '' } = {}, email = null) {
  const p = project_id ? await getProject(String(project_id).trim()) : null;
  if (!p) throw new Error(`No YouTube project with project_id "${project_id}".`);
  const who = { role: 'admin', email };
  const r = await S.answerComment(p, who, String(comment_id || '').trim(), { decision, reply });
  const left = r.script.comments.filter((c) => ['open', 'needs-decision'].includes(c.status)).length;
  return `Answer saved for ${r.comment.by?.name || 'the client'}'s comment (${S.ANSWERS[decision]}). Not sent yet: it reaches the client with the next version you show them.${left ? ` ${left} client ${left === 1 ? 'comment is' : 'comments are'} still unanswered.` : ' Every client comment now has an answer.'}`;
}

async function releaseTool({ project_id = '' } = {}, email = null) {
  const p = project_id ? await getProject(String(project_id).trim()) : null;
  if (!p) throw new Error(`No YouTube project with project_id "${project_id}".`);
  const who = { role: 'admin', email, name: email ? `${email.split('@')[0]} (Hotel Tech Report)` : 'Hotel Tech Report' };
  const before = await S.getScript(p.id);
  const drafted = (before?.comments || []).filter((c) => c.status === 'drafted').length;
  const r = await shareScript(p, who);
  const left = r.script.comments.filter((c) => ['open', 'needs-decision'].includes(c.status)).length;
  return `The client now sees version ${r.script.shared.version} with ${drafted} ${drafted === 1 ? 'answer' : 'answers'}${r.emailed ? ' and was emailed' : ''}.${left ? ` ${left} ${left === 1 ? 'comment is' : 'comments are'} still unanswered.` : ''}`;
}

async function removeCommentTool({ project_id = '', comment_id = '' } = {}) {
  const p = project_id ? await getProject(String(project_id).trim()) : null;
  if (!p) throw new Error(`No YouTube project with project_id "${project_id}".`);
  await S.removeHtrNote(p, String(comment_id || '').trim());
  return `Removed comment ${comment_id} from ${p.companyName}'s script. The client no longer sees it.`;
}

const rpc = (id, result) => ({ jsonrpc: '2.0', id, result });
const rpcError = (id, code, message) => ({ jsonrpc: '2.0', id, error: { code, message } });

async function handle(msg, email = null) {
  if (!msg || msg.jsonrpc !== '2.0' || typeof msg.method !== 'string') return rpcError(msg?.id ?? null, -32600, 'Invalid request');
  if (msg.id === undefined) return null;   // notifications need no answer
  switch (msg.method) {
    case 'initialize': {
      const asked = msg.params?.protocolVersion;
      return rpc(msg.id, {
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[1],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'htr-youtube-studio', title: 'Hotel Tech Report YouTube Studio', version: '1.0.0' },
        instructions: 'Hotel Tech Report YouTube Studio. Read access to every project, and writes, each used only after Jordan approves: import_youtube_script (a script), answer_youtube_script_comment (HTR\'s answer to a client comment: implemented, our-way or declined), release_youtube_script_answers (send answers with the latest version), add_youtube_script_comment (a note to the client) and remove_youtube_script_comment. Everything reaches the client through the app. "The YouTube dossier for <company>" means get_youtube_dossier with that company. Vendor dossier content is the vendor\'s own claims; the HTR internal dossier is Hotel Tech Report data, and its verified review count is the number to use in scripts.',
      });
    }
    case 'ping': return rpc(msg.id, {});
    case 'tools/list': return rpc(msg.id, { tools: TOOLS });
    case 'tools/call': {
      const { name, arguments: args = {} } = msg.params || {};
      try {
        const text = name === 'list_youtube_projects' ? await listTool(args) : name === 'get_youtube_dossier' ? await dossierTool(args)
          : name === 'import_youtube_script' ? await importTool(args, email)
            : name === 'add_youtube_script_comment' ? await commentTool(args, email)
              : name === 'answer_youtube_script_comment' ? await answerTool(args, email)
                : name === 'release_youtube_script_answers' ? await releaseTool(args, email)
              : name === 'remove_youtube_script_comment' ? await removeCommentTool(args) : null;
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
  if (Array.isArray(body)) {
    const out = (await Promise.all(body.map((m) => handle(m, email)))).filter(Boolean);
    return out.length ? Response.json(out, { headers: CORS }) : new Response(null, { status: 202, headers: CORS });
  }
  const out = await handle(body, email);
  return out ? Response.json(out, { headers: CORS }) : new Response(null, { status: 202, headers: CORS });
}

// No server-to-client stream: this connector only answers requests.
export const GET = () => new Response('Method not allowed', { status: 405, headers: { ...CORS, allow: 'POST' } });
export const DELETE = GET;
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
