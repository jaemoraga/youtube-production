// What happens around the ladder after the checklist: the emails each stage change sends, and the clock
// that runs the review windows (reminders, closing on expiry). Every client email goes through
// sendTracked so it lands in the project's audit trail.
import { adminAlert, siteUrl } from './alerts.js';
import { EDITOR_EMAILS } from './config.js';
import { notify } from './email.js';
import { getLog, sendTracked } from './notifications.js';
import { applyAction, getProject, listProjects, saveProject } from './projects.js';
import { getScript } from './script.js';
import { FINAL_PASS_REMINDER_DAYS, WINDOWS, WINDOW_LABEL, activeWindow, closeWindow, dueReminder, finalPassOpen, markReminder, stageOf, windowExpired } from './stages.js';
import { companyContacts } from './users.js';

const clientUrl = (p) => `${siteUrl()}/client-submission/youtube/p/${p.id}`;
const adminUrl = (p) => `${siteUrl()}/admin/projects/${p.id}`;
const editorUrl = (p) => `${siteUrl()}/editor/p/${p.id}`;
const sign = (text) => `Hi,\n\n${text}\n\nHotel Tech Report`;

// "Tuesday, December 1 at 5:00 PM Pacific". Deadlines are set in Los Angeles time in the emails; the
// page shows the same moment in the reader's own time zone.
export const whenText = (iso) => new Date(iso).toLocaleString('en-US', { timeZone: 'America/Los_Angeles', weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' Pacific';

const dayWord = (n) => (n < 1 ? `${Math.round(n * 24)} hours` : n === 1 ? '1 day' : `${n} days`);

// Tell the editor (and HTR) something is theirs to do.
export const editorAlert = ({ subject, text }) => notify({ to: [...new Set([...EDITOR_EMAILS, ...(process.env.NOTIFY_EMAILS || 'jordan@hoteltechreport.com').split(',').map((s) => s.trim()).filter(Boolean)])], subject, text });

const toClient = async (p, kind, subject, text, window = null) => sendTracked(p, { to: await companyContacts(p.company), subject, text: sign(text), kind, window });

// The release email for a window (also the first "reminder" of its schedule).
export async function announceWindow(p, key) {
  const w = p[key].window;
  const closes = whenText(w.deadline);
  if (key === 'script') {
    await toClient(p, 'script.release', `Your script is ready to review: ${p.name}`,
      `The script for ${p.name} is ready for your review.\n\nYou have until ${closes}. Open it and click Comment under any paragraph you want changed. Comments save as you go. To bring in colleagues on your company email domain, use the Teammates button at the top of the script page: each person signs in with their own email and a one-time code, so we know who wrote each comment. For anyone outside your company, reply to this email and we'll add them.\n\nEverything saved by ${closes} comes to us automatically. If your team finishes early, click "We're finished" to send your edits right away. If the script is good as it is, approve it.\n\n${clientUrl(p)}/script`, 'script');
  } else if (key === 'v1') {
    await toClient(p, 'v1.release', `Your first cut is ready: ${p.name}`,
      `The first cut of ${p.name} is ready for your feedback.\n\nWatch it and leave every comment directly on the video (the link is on your project page). When all your feedback is in, click "My feedback is complete" on your project page.\n\nThe feedback window closes ${closes}. After that we move to the next cut with the feedback we have.\n\n${clientUrl(p)}`, 'v1');
  } else if (key === 'v2') {
    await toClient(p, 'v2.release', `Your final cut is ready: ${p.name}`,
      `The updated cut of ${p.name} is ready. This is the final round of feedback.\n\nWatch it and leave any last comments on the video, then click "My feedback is complete" on your project page.\n\nThis window is shorter: it closes ${closes}. After that the video is finalized.\n\n${clientUrl(p)}`, 'v2');
  }
}

async function sendReminder(p, key, threshold) {
  const w = p[key].window;
  const closes = whenText(w.deadline);
  const final = key === 'script' && w.final;
  const what = final ? 'approve the script or leave final changes' : key === 'script' ? 'add your script edit requests' : key === 'v1' ? 'leave your feedback on the first cut' : 'leave your final feedback';
  const where = key === 'script' ? `${clientUrl(p)}/script` : clientUrl(p);
  const last = threshold <= 1;
  await toClient(p, `${key}.reminder.${threshold}`, `${last ? 'Last call' : 'Reminder'}: ${dayWord(threshold)} left to ${what}: ${p.name}`,
    `${last ? 'This is the last reminder. ' : ''}You have ${dayWord(threshold)} left to ${what} for ${p.name}. The window closes ${closes}.\n\n${final ? 'With no new comments by then, the script locks for filming as it stands.' : key === 'script' ? 'Every comment saved by then comes to us automatically. With no comments, we film the script as it stands.' : key === 'v1' ? 'If we do not hear from you by then, we cut the next version with the feedback we have.' : 'If we do not hear from you by then, the video is finalized as it is.'}\n\n${where}`, key);
}

async function announceClosed(p, key) {
  const label = WINDOW_LABEL[key];
  if (key === 'script') {
    // Comments the client saved but never sent still count: the deadline sends them.
    const open = ((await getScript(p.id).catch(() => null))?.comments || []).filter((c) => c.status === 'open').length;
    if (open) {
      await toClient(p, 'script.closed', `Script review closed: ${p.name}`, `The script review window for ${p.name} has closed. We received your ${open === 1 ? 'comment' : `${open} comments`} and are working ${open === 1 ? 'it' : 'them'} into the script. We'll reply to each one.\n\n${clientUrl(p)}`, key);
      await adminAlert({ subject: `${p.companyName}: script window closed with ${open} ${open === 1 ? 'comment' : 'comments'}`, text: `The client's ${label} window on ${p.name} closed with ${open} saved ${open === 1 ? 'comment' : 'comments'}.\n\nOpen the script and click Implement revisions:\n${adminUrl(p)}/script` });
      return;
    }
    await toClient(p, 'script.closed', `Script review closed: ${p.name}`, `The script review window for ${p.name} has closed. We are moving ahead to filming with the script as it stands.\n\n${clientUrl(p)}`, key);
    await adminAlert({ subject: `Script window closed: ${p.companyName}`, text: `The client's ${label} window on ${p.name} closed without a response. The project is now in Script revisions; lock the script to move to Shooting.\n\n${adminUrl(p)}` });
  } else {
    await toClient(p, `${key}.closed`, `Feedback window closed: ${p.name}`, `The ${label} window for ${p.name} has closed. ${key === 'v1' ? 'We are cutting the next version with the feedback we have.' : 'We are finalizing the video.'}\n\n${clientUrl(p)}`, key);
    await editorAlert({ subject: `${key === 'v1' ? 'V1' : 'Final'} feedback window closed: ${p.companyName}`, text: `The client's ${label} window on ${p.name} closed. ${key === 'v1' ? 'Whatever feedback is on the video is all there will be; cut V2 and submit its link on the editor page.' : 'Implement any final feedback on the video and mark the project complete.'}\n\n${editorUrl(p)}` });
  }
}

// Emails for a stage change made through the API. before/after are stage keys; a is the action.
export async function announce(p, who, before, after, a) {
  if (before === after && !['window.extend', 'footage.set', 'cut.set', 'cut.return', 'confirm.answer'].includes(a.type)) return;
  switch (a.type) {
    case 'script.stamp':
      if (a.event === 'released' && after === 'script-client') await announceWindow(p, 'script');
      if (a.event === 'requests') await adminAlert({ subject: `${p.companyName}: script edit requests are in`, text: `${who.name} at ${p.companyName} sent their edit requests on the script for ${p.name}. The review window is closed.\n\nOpen the script and click Implement revisions:\n${adminUrl(p)}/script` });
      if (a.event === 'locked' && who.role !== 'client') await toClient(p, 'script.locked', `Script locked for filming: ${p.name}`, `Your edit requests on the script for ${p.name} have been worked in and the script is now locked for filming. We will let you know when the first cut is ready.\n\n${clientUrl(p)}`);
      break;
    case 'footage.set':
      if (before !== 'editing') await editorAlert({ subject: `Raw footage ready to edit: ${p.companyName}`, text: `The raw footage for ${p.name} is attached. The script, brand materials and editing guide are on the editor page.\n\nFootage: ${p.footage.url}\n\nWhen the first cut is up, submit its Frame.io link on the editor page. Hotel Tech Report reviews it before it goes to the client.\n\n${editorUrl(p)}` });
      break;
    case 'cut.set':
    case 'cut.approve': {
      const round = a.round === 'v2' ? 'v2' : 'v1';
      if (after === `${round}-client` && before !== after) await announceWindow(p, round);
      if (a.type === 'cut.approve') await editorAlert({ subject: `${round === 'v2' ? 'Final cut (V2)' : 'First cut (V1)'} approved: ${p.companyName}`, text: `Hotel Tech Report approved the ${round === 'v2' ? 'final' : 'first'} cut of ${p.name}${before !== after ? ' and sent it to the client. You are emailed when their feedback is in or their window closes' : '; the client now sees the new link'}.\n\n${editorUrl(p)}` });
      if (a.type === 'cut.set' && who.role === 'editor' && p[round]?.pending) await adminAlert({ subject: `${round === 'v2' ? 'Final cut (V2)' : 'First cut (V1)'} waiting for your approval: ${p.companyName}`, text: `The editor submitted the ${round === 'v2' ? 'final' : 'first'} cut of ${p.name}. The client cannot see it and their feedback window has not started.\n\n${p[round].pending.url}\n\nWatch it, then approve it or send it back from the project page:\n${adminUrl(p)}` });
      break;
    }
    case 'cut.return': {
      const round = a.round === 'v2' ? 'v2' : 'v1';
      const r = p[round]?.returned;
      await editorAlert({ subject: `${round === 'v2' ? 'Final cut (V2)' : 'First cut (V1)'} sent back: ${p.companyName}`, text: `Hotel Tech Report reviewed the ${round === 'v2' ? 'final' : 'first'} cut of ${p.name} and it is not going to the client yet.${r?.note ? `\n\nNotes: ${r.note}` : ''}\n\nWhen the new cut is up, submit its Frame.io link on the editor page.\n\n${editorUrl(p)}` });
      break;
    }
    case 'cut.done':
      await editorAlert({ subject: `${a.round === 'v2' ? 'Final' : 'V1'} feedback is in: ${p.companyName}`, text: `${who.name} at ${p.companyName} says all their feedback on the ${a.round === 'v2' ? 'final' : 'first'} cut of ${p.name} is on the video.\n\n${p[a.round].url}\n\n${a.round === 'v1' ? 'Cut V2 and submit its link on the editor page; Hotel Tech Report reviews it before it goes to the client.' : 'Implement the final feedback and mark the project complete.'}\n\n${editorUrl(p)}` });
      break;
    case 'window.close':
      await announceClosed(p, a.window);
      break;
    case 'window.extend':
      // Nothing goes out unless HTR asks for a fresh reminder with the new date.
      if (a.notifyClient) {
        const key = a.window;
        const what = key === 'script' ? 'add your script edit requests' : key === 'v1' ? 'leave your feedback on the first cut' : 'leave your final feedback';
        await toClient(p, `${key}.reminder.manual`, `Reminder: ${what} by ${whenText(p[key].window.deadline)}: ${p.name}`, `A quick reminder that the window to ${what} for ${p.name} closes ${whenText(p[key].window.deadline)}.\n\n${key === 'script' ? `${clientUrl(p)}/script` : clientUrl(p)}`, key);
      }
      break;
    case 'confirm.open':
      await announceFinalPass(p);
      await adminAlert({ subject: `Final pass sent: ${p.companyName}`, text: `${p.companyName} has until ${whenText(p.script.confirm.deadline)} to confirm ${p.script.confirm.items.length} item${p.script.confirm.items.length === 1 ? '' : 's'} on ${p.name}. Anything unanswered then comes out of the script.\n\n${adminUrl(p)}` });
      break;
    case 'confirm.answer':
      if (who.role === 'client') {
        const x = p.script.confirm.items.find((i) => i.id === a.id);
        const left = p.script.confirm.items.filter((i) => !i.answer).length;
        await adminAlert({ subject: `${p.companyName} answered a final-pass item${left ? ` (${left} to go)` : ' (all answered)'}`, text: `${who.name} at ${p.companyName} answered:\n\n${x.question}\n\n${x.answer}\n\n${left ? `${left} item${left === 1 ? '' : 's'} still unanswered.` : 'Every item is answered. Work them in, mark each one, and close the final pass.'}\n\n${adminUrl(p)}` });
      }
      break;
    case 'confirm.close':
      await announceFinalPassClosed(p);
      break;
    case 'complete':
      await toClient(p, 'complete', `Your video is complete: ${p.name}`, `${p.name} is complete. Thank you for working with us on it.${p.finalUrl ? `\n\n${p.finalUrl}` : ''}\n\n${clientUrl(p)}`);
      await adminAlert({ subject: `Project complete: ${p.companyName}`, text: `${p.name} was marked complete${who.role === 'editor' ? ' by the editor' : ''}.\n\n${adminUrl(p)}` });
      break;
    default: break;
  }
}

// The clock. Called by the cron route; safe to run as often as you like.
// For every live project with an open window: send the reminder that is due, or close the window if the
// deadline has passed and tell everyone who needs to know.
// The 24-hour final round ran out. With nothing outstanding (no new, held or unsent comments), the script
// locks for filming by itself, and the client and HTR are told. With comments, the window just closes and
// HTR works them in, then locks.
const PENDING_COMMENTS = ['open', 'needs-decision', 'drafted'];
export async function lockFinal(p, now = Date.now()) {
  if (p.script?.lockedAt || !p.script?.window?.final) return false;
  const s = await getScript(p.id).catch(() => null);
  if (!s?.shared || (s.comments || []).some((c) => PENDING_COMMENTS.includes(c.status))) return false;
  const clock = { role: 'admin', email: 'clock', name: 'The 24-hour clock' };
  const r = await applyAction(p, clock, { type: 'script.stamp', event: 'locked', text: 'final round ran out' });
  Object.assign(p, r.project);
  // The editing guide is built from the locked script (loaded lazily: it needs next/server).
  await import('./guide-refresh.js').then((m) => m.scheduleGuideRefresh(p, clock)).catch(() => {});
  await toClient(p, 'script.locked', `Script locked for filming: ${p.name}`, `The 24-hour final review of the script for ${p.name} has ended, and the script is now locked for filming as it stands. We will let you know when the first cut is ready.\n\n${clientUrl(p)}`, 'script').catch(() => {});
  await adminAlert({ subject: `Script locked for filming: ${p.companyName}`, text: `The 24-hour final round on ${p.name} ran out with nothing outstanding, so the script locked itself. Next: shoot, then attach the raw footage.\n\n${adminUrl(p)}` }).catch(() => {});
  return true;
}

// Pages call this as they load, so a final round that ran out is locked even before the clock gets to it.
export async function settleFinal(p) {
  if (p?.script?.window?.final && !p.script.lockedAt && windowExpired(p.script.window)) await lockFinal(p).catch(() => false);
  return p;
}

// ---------- the final pass ----------
const itemList = (items, show) => items.map((x, i) => `${i + 1}. ${x.question}${show(x)}`).join('\n\n');
const quote = (x) => (x.line ? `\n   The line: "${x.line}"` : '');

async function announceFinalPass(p) {
  const c = p.script.confirm;
  const n = c.items.length;
  const closes = whenText(c.deadline);
  await toClient(p, 'confirm.open', `Final pass: ${n === 1 ? '1 item' : `${n} items`} to confirm by ${closes}: ${p.name}`,
    `The script for ${p.name} is locked for filming. Before we shoot, we need you to confirm ${n === 1 ? 'one thing' : `${n} things`}.\n\nThis is a final pass. The script is closed to new edits and requests, and the only thing we can take now is your answer to ${n === 1 ? 'the item' : 'each item'} below.\n\nThe deadline is ${closes}. If we have your answer by then, we work it into the script. If we don't, we take out the line it affects and film without it.\n\n${itemList(c.items, (x) => `${quote(x)}\n   Without an answer: ${x.fallback}`)}\n\nAnswer each one on your project page:\n${clientUrl(p)}`);
}

async function remindFinalPass(p) {
  const c = p.script.confirm;
  const open = c.items.filter((x) => !x.answer);
  if (!open.length) return;
  await toClient(p, 'confirm.reminder', `Last call: final pass closes ${whenText(c.deadline)}: ${p.name}`,
    `The final pass on ${p.name} closes ${whenText(c.deadline)}. We still need your answer to:\n\n${itemList(open, (x) => `${quote(x)}\n   Without an answer: ${x.fallback}`)}\n\nAfter the deadline, unanswered lines come out of the script.\n\n${clientUrl(p)}`);
}

async function announceFinalPassClosed(p) {
  const c = p.script.confirm;
  const answered = c.items.filter((x) => x.answer);
  const missing = c.items.filter((x) => !x.answer);
  const parts = [];
  if (answered.length) parts.push(`Answered, and being worked into the script:\n\n${itemList(answered, () => '')}`);
  if (missing.length) parts.push(`Not answered by the deadline, so the line comes out of the script:\n\n${itemList(missing, (x) => `${quote(x)}\n   What happens: ${x.fallback}`)}`);
  await toClient(p, 'confirm.closed', `Final pass closed: ${p.name}`, `The final pass on the script for ${p.name} has closed.\n\n${parts.join('\n\n')}\n\nThe script is locked and goes to filming. We will let you know when the first cut is ready.\n\n${clientUrl(p)}`);
  await adminAlert({ subject: `Final pass closed: ${p.companyName} (${missing.length ? `${missing.length} line${missing.length === 1 ? '' : 's'} to pull` : 'all answered'})`, text: `The final pass on ${p.name} closed ${c.closedBy === 'clock' ? 'on the clock' : 'early'}.\n\n${answered.length ? `Work these answers in:\n\n${itemList(answered, (x) => `\n   Answer: ${x.answer}`)}\n\n` : ''}${missing.length ? `No answer, apply the fallback:\n\n${itemList(missing, (x) => `${quote(x)}\n   ${x.fallback}`)}\n\n` : ''}Then import the updated script and mark each item on the project page.\n\n${adminUrl(p)}` });
}

// The clock's part: one reminder 3 hours out, then close on the deadline and say what comes out.
async function tickFinalPass(p, now) {
  const c = p.script?.confirm;
  if (!c?.deadline || c.closedAt || p.footage?.url) return null;
  if (!finalPassOpen(c, now)) {
    p.script = { ...p.script, confirm: { ...c, closedAt: new Date(now).toISOString(), closedBy: 'clock' } };
    (p.log ||= []).push({ at: new Date(now).toISOString(), type: 'confirm.closed', text: 'final pass closed by the clock' });
    await saveProject(p);
    await announceFinalPassClosed(p);
    return 'closed';
  }
  if (!c.reminded && (Date.parse(c.deadline) - now) / 86400000 <= FINAL_PASS_REMINDER_DAYS) {
    p.script = { ...p.script, confirm: { ...c, reminded: new Date(now).toISOString() } };
    await saveProject(p);
    await remindFinalPass(p);
    return 'reminder';
  }
  return null;
}

export async function tick(now = Date.now()) {
  const out = { reminders: 0, closed: 0, errors: 0 };
  for (const p of await listProjects()) {
    try {
      const fp = await tickFinalPass(p, now);
      if (fp === 'closed') out.closed++; else if (fp === 'reminder') out.reminders++;
      const act = activeWindow(p, now);
      // The clock reads the window straight off the project, not the stage, so a closed-but-unstamped
      // window still gets stamped and announced.
      for (const key of ['script', 'v1', 'v2']) {
        const w = p[key]?.window;
        if (!w?.deadline || w.closedAt) continue;
        if (windowExpired(w, now)) {
          if (key === 'script' && w.final && await lockFinal(p, now)) { out.locked = (out.locked || 0) + 1; continue; }
          const stamp = key === 'script' ? { requestsAt: p.script.requestsAt || null } : { };
          p[key] = { ...p[key], ...stamp, window: closeWindow(w, 'clock', new Date(now).toISOString()) };
          (p.log ||= []).push({ at: new Date(now).toISOString(), type: 'window.closed', text: `${WINDOW_LABEL[key]} window closed by the clock` });
          await saveProject(p);
          await announceClosed(p, key);
          out.closed++;
          continue;
        }
        if (act?.key !== key) continue;
        const due = dueReminder(key, w, now);
        if (due === null) continue;
        p[key] = { ...p[key], window: markReminder(key, w, due, new Date(now).toISOString()) };
        (p.log ||= []).push({ at: new Date(now).toISOString(), type: 'reminder', text: `${dayWord(due)} left in the ${WINDOW_LABEL[key]} window` });
        await saveProject(p);
        await sendReminder(p, key, due);
        out.reminders++;
      }
    } catch (e) { console.error('tick failed', p.id, e); out.errors++; }
  }
  return out;
}

// Projects that existed before the ladder: bring the script dates over from scripts/<id>.json once.
export async function syncScriptStamps(p, script, who) {
  if (!script || p.script?.lockedAt) return p;
  let cur = p;
  const stamp = async (event, text = '') => { const r = await applyAction(cur, who, { type: 'script.stamp', event, text }); cur = r.project; };
  if (script.versions?.length && !cur.script?.draftAt) await stamp('draft');
  // A script shared before the ladder existed gets a window from today (no release email; the reminders still run).
  if (script.shared && !cur.script?.releasedAt) await stamp('released');
  if (script.client?.submittedAt && !cur.script?.requestsAt && cur.script?.window && !cur.script.window.closedAt) { cur.script = { ...cur.script, requestsAt: script.client.submittedAt, window: closeWindow(cur.script.window, 'client', script.client.submittedAt) }; await saveProject(cur); }
  if (script.client?.approvedAt && !cur.script?.lockedAt) await stamp('locked');
  return cur;
}

export { WINDOWS, getLog, getProject, stageOf };
