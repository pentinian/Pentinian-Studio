import { parseDay, clock12, type Day } from '../worklog/parse';
import { splitWhy } from '../window/reason';
import { topicsFor } from './guide';
import { FILED_MARK } from './rules';
import type { Caller, Entry, Note, ProjectData } from './types';

// The seven things a client's Claude can do through the connector.
//
// Each tool answers in one block of compact text, written to be read by a model
// and passed on to a person: dates as "Tuesday, December 15", hours as numbers,
// each piece of work with its reason and what it was for, links as full URLs, and
// the Window's address on every day so the person can go and look for themselves.
//
// The text says only what the Window says. The day is read with the Window's own
// parser (lib/worklog/parse.ts) and the reason with its own splitter
// (lib/window/reason.ts), so the two can never describe one day differently; a
// body the parser cannot place goes out as its raw text, the way the Window shows
// it. A request's state uses the Window's own words (Console.tsx, STATUS).

export type ToolResult = { content: { type: 'text'; text: string }[]; isError?: boolean };

export type FiledNote = { title: string; body: string };

export type ToolContext = {
  caller: Caller;
  data: ProjectData;
  /** Tell the studio a request arrived, the way app/api/console-note does. Never throws. */
  notify: (note: FiledNote) => Promise<void>;
  now: number;
  /** The Studio's address, no trailing slash. */
  site: string;
};

/** A refusal the person should hear: wrong input, a cap, a missing row. */
export class Plain extends Error {}

const STUDIO_TZ = 'America/Los_Angeles';
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_RANGE = 92;
const DETAIL_DAYS = 14;
const MAX_BODY = 8000;
const MAX_TITLE = 120;
const DAILY_CAP = 20;

// The Window's own words for a request's state (app/window/Console.tsx, STATUS).
const STATUS: Record<string, string> = {
  open: 'Open', doing: 'In hand', done: 'Done', declined: 'Not doing', none: '',
};
const STATUS_ARG: Record<string, string> = { open: 'open', in_hand: 'doing', done: 'done', not_doing: 'declined' };

const KIND_LINE: Record<string, string> = {
  request: 'Request', question: 'Question', problem: 'Problem', recording: 'Recording',
};

// ------------------------------------------------------------------- dates

const keyFmt = new Intl.DateTimeFormat('en-CA', { timeZone: STUDIO_TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
const clockFmt = new Intl.DateTimeFormat('en-US', { timeZone: STUDIO_TZ, hour: 'numeric', minute: '2-digit' });

/** The studio day an instant falls on, "YYYY-MM-DD". */
export const dayKey = (iso: string | number) => keyFmt.format(new Date(iso));

/** A YYYY-MM-DD that names a real date. */
function realDay(k: unknown): k is string {
  if (typeof k !== 'string' || !DAY.test(k)) return false;
  const d = new Date(`${k}T12:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === k;
}

const addDays = (k: string, n: number) => {
  const d = new Date(`${k}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const daysBetween = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86400000);

/** "Tuesday, December 15", with the year only when it is not this year. */
export function dayName(k: string, now: number): string {
  const d = new Date(`${k}T12:00:00Z`);
  const sameYear = k.slice(0, 4) === dayKey(now).slice(0, 4);
  return d.toLocaleDateString('en-US', {
    timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', ...(sameYear ? {} : { year: 'numeric' }),
  });
}

const clock = (iso: string | null) => (iso ? clockFmt.format(new Date(iso)) : '');
const hours = (h: number) => Math.round(h * 100) / 100;
const hoursWord = (h: number) => `${hours(h)} ${hours(h) === 1 ? 'hour' : 'hours'}`;

/** The instant range that covers studio days from..to, widened a day each side so
 *  an entry near the edge still lands on its studio day (as window-log does). */
const span = (from: string, to: string) => ({
  lo: new Date(Date.parse(`${from}T00:00:00Z`) - 86400000).toISOString(),
  hi: new Date(Date.parse(`${to}T00:00:00Z`) + 2 * 86400000).toISOString(),
});

// ------------------------------------------------------------------- days

type DayGroup = { key: string; entries: Entry[] };

function groupDays(entries: Entry[], from?: string, to?: string): DayGroup[] {
  const m = new Map<string, Entry[]>();
  for (const e of entries) {
    if (!e.started_at) continue;
    const k = dayKey(e.started_at);
    if ((from && k < from) || (to && k > to)) continue;
    const list = m.get(k) ?? [];
    list.push(e);
    m.set(k, list);
  }
  return [...m.entries()]
    .map(([key, es]) => ({ key, entries: es.sort((a, b) => Date.parse(a.started_at!) - Date.parse(b.started_at!)) }))
    .sort((a, b) => (a.key < b.key ? 1 : -1));
}

/** The day read into chunks, exactly when the Window would (Log.tsx, openParsed):
 *  one entry, in the day grammar. */
function chunked(g: DayGroup): Day | null {
  if (g.entries.length !== 1) return null;
  const d = parseDay(g.entries[0].eli5 ?? '');
  return d.chunks.length ? d : null;
}

const minutesOf = (g: DayGroup) => g.entries.reduce((n, e) => n + (e.minutes ?? 0), 0);

const isImage = (p: string) => /\.(png|jpe?g|webp|gif|svg|avif)$/i.test(p);

function extras(es: Entry[]): string[] {
  const out: string[] = [];
  const shots = es.flatMap((e) => e.shots ?? []);
  const pics = shots.filter(isImage).length;
  const docs = shots.length - pics;
  if (pics || docs) {
    const parts = [pics ? `${pics} ${pics === 1 ? 'picture' : 'pictures'}` : '', docs ? `${docs} ${docs === 1 ? 'file' : 'files'}` : '']
      .filter(Boolean).join(' and ');
    out.push(`Attached: ${parts}, on the Window under this day.`);
  }
  const links = [...new Set(es.flatMap((e) => e.links ?? []))];
  if (links.length) {
    out.push(`Links: ${links.join(' ')}`);
    out.push('(Links point where the thing lived when the note was written. Builds move, so some may no longer answer.)');
  }
  return out;
}

/** One line per day, for an overview. */
function dayLine(g: DayGroup, now: number): string {
  const d = chunked(g);
  const about = d?.purpose ?? g.entries.map((e) => e.title).filter(Boolean).join('; ');
  return `${dayName(g.key, now)}: ${hoursWord(minutesOf(g) / 60)}${about ? `. ${about}` : ''}`;
}

/** A day in full, as the Window draws it when it is opened. */
export function dayText(g: DayGroup, ctx: Pick<ToolContext, 'now' | 'site'>): string {
  const out: string[] = [];
  const total = minutesOf(g) / 60;
  out.push(`${dayName(g.key, ctx.now)} (${g.key}). ${hoursWord(total)}.`);
  const d = chunked(g);
  if (d) {
    if (d.purpose) out.push(`Purpose: ${d.purpose}`);
    if (d.ran) out.push(`Worked ${clock12(d.ran.start)} to ${clock12(d.ran.end)}.`);
    if (d.totals?.jobs.length) {
      out.push(`By company: ${d.totals.jobs.map((j) => `${j.label} ${hours(j.hours)}`).join(', ')}.`);
    }
    const byReason = new Map<string, number>();
    for (const c of d.chunks) {
      if (!c.counted || c.hours == null) continue;
      const r = c.reason ?? 'No reason given';
      byReason.set(r, (byReason.get(r) ?? 0) + c.hours);
    }
    if (byReason.size) {
      out.push(`By reason: ${[...byReason.entries()].sort((a, b) => b[1] - a[1]).map(([r, h]) => `${r} ${hours(h)}`).join(', ')}.`);
    }
    for (const c of d.chunks) {
      const where = [c.company, c.placeLabel].filter(Boolean).join(', ');
      const h = c.hours == null ? '' : ` ${hoursWord(c.hours)}${c.parallel ? ', in parallel' : ''}.`;
      out.push(`* ${clock12(c.start)} to ${clock12(c.end)}${c.counted ? '' : ', not counted'}: ${c.title}${where ? ` (${where})` : ''}.${c.reason ? ` Reason: ${c.reason}.` : ''}${h}`);
      // The day grammar puts why it was needed first and what was done second.
      if (c.notes[0]) out.push(`  Why it was needed: ${c.notes[0]}`);
      if (c.notes[1]) out.push(`  What was done: ${c.notes[1]}`);
      for (const n of c.notes.slice(2)) out.push(`  ${n}`);
      if (c.items.length) out.push(`  Items: ${c.items.join('; ')}`);
    }
  } else {
    for (const e of g.entries) {
      const w = splitWhy(e.why);
      const len = e.minutes ? `, about ${hoursWord(e.minutes / 60)}` : '';
      out.push(`* ${clock(e.started_at) || 'Time not given'}${len}: ${e.title || 'Work'}${e.area ? ` (${e.area})` : ''}.${w.reason ? ` Reason: ${w.reason}.` : ''}`);
      if (w.sentence) out.push(`  Why it was needed: ${w.sentence}`);
      // A body the parser cannot place is given as written, never summarized.
      if (e.eli5) out.push(`  What happened: ${e.eli5}`);
    }
  }
  out.push(...extras(g.entries));
  out.push(`On the Window: ${ctx.site}/window (open ${dayName(g.key, ctx.now)} in the calendar).`);
  return out.join('\n');
}

/** Days, newest first: every day in full up to DETAIL_DAYS, and past that a line
 *  each for the rest so nothing in the range is silently left out. */
function daysText(groups: DayGroup[], ctx: ToolContext): string {
  const full = groups.slice(0, DETAIL_DAYS).map((g) => dayText(g, ctx)).join('\n\n');
  if (groups.length <= DETAIL_DAYS) return full;
  const rest = groups.slice(DETAIL_DAYS).map((g) => `* ${dayLine(g, ctx.now)}`).join('\n');
  return `${full}\n\nAlso in this range, in brief (ask work_log for a narrower range to read them in full):\n${rest}`;
}

// --------------------------------------------------------------- requests

function requestLine(n: Note, ctx: ToolContext): string {
  const st = STATUS[n.status] || n.status;
  const who = n.from_client ? 'filed by you' : 'from the studio';
  const when = n.created_at ? ` on ${dayName(dayKey(n.created_at), ctx.now)}` : '';
  const bits = [`* [${st || 'No state'}] ${n.title || '(no title)'}, ${who}${when}. Id: ${n.id}.`];
  if (n.url) bits.push(`  Link: ${n.url}`);
  if (n.shot) bits.push('  Has a screenshot (call request with this id for a link to it).');
  return bits.join('\n');
}

// ------------------------------------------------------------------- args

type Args = Record<string, unknown>;
const str = (a: Args, k: string) => (typeof a[k] === 'string' ? (a[k] as string) : undefined);

function needDay(a: Args, k: string): string | undefined {
  const v = a[k];
  if (v === undefined || v === null || v === '') return undefined;
  if (!realDay(v)) throw new Plain(`${k} must be a date written YYYY-MM-DD.`);
  return v;
}

const text = (t: string): ToolResult => ({ content: [{ type: 'text', text: t }] });

// ------------------------------------------------------------------ tools

const DATE = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' };

export const TOOLS = [
  {
    name: 'whats_new',
    title: 'What is new',
    description:
      'Call this first in a conversation, and whenever the person asks what has happened. Returns, in order: their requests that the studio has answered (In hand, Done or Not doing) and any filed since the date, then each day of work shown on their Window since the date, newest first, with hours, the purpose of the day, each piece of work with its reason and why it was needed, links, and the Window address. `since` is a date (YYYY-MM-DD), default 7 days ago, at most 92 days back.',
    inputSchema: { type: 'object', properties: { since: { ...DATE, description: 'Start date, YYYY-MM-DD. Default: 7 days ago.' } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'work_log',
    title: 'Work log',
    description:
      'The days of work shown on the person\'s Window between two dates, newest first: hours for the day, by company and by reason, then every piece of work with its time, reason, why it was needed, what was done, and links. Use it when they ask about a particular week or day. At most 92 days at a time. With no dates it returns the most recent 7 days that hold work.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { ...DATE, description: 'First day, YYYY-MM-DD.' },
        to: { ...DATE, description: 'Last day, YYYY-MM-DD.' },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'search',
    title: 'Search the work',
    description:
      'Search everything shown on the person\'s Window: every piece of work on every day, their requests, and the studio\'s guide. Use it to answer a question about how something was built or whether it exists, and ALWAYS before telling them something is missing. Returns the best matches, each with its day or request id. Words are matched loosely; try a second wording if the first finds nothing.',
    inputSchema: {
      type: 'object',
      properties: { words: { type: 'string', minLength: 1, maxLength: 200, description: 'What to look for, in plain words.' } },
      required: ['words'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'guide',
    title: 'Guide to the build',
    description:
      'The studio\'s plain words guide to this build. With no topic, returns the list of topics. With a topic (its name or slug), returns that topic in full. Use it when the person asks how a part of the build works. If the studio has not published a guide yet it says so; answer from search instead.',
    inputSchema: { type: 'object', properties: { topic: { type: 'string', maxLength: 120 } }, additionalProperties: false },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'send_to_studio',
    title: 'Send to the studio',
    description:
      'File something with the studio on the person\'s behalf. ONLY after they have agreed to send it. It lands on their Window under Requests as Open, and the studio sees it in its own list. kind: request (something they want), question (something the log could not answer), problem (something that seems broken), or recording (a longer thought kept whole). title: a short name for it. words: what they said, EXACTLY as they said it, never edited or summarized. note: your short note for the studio, saying what they asked, what exists today, what seems missing, and the smallest thing that would answer it. At most 8,000 characters in all and 20 filings a day per project. Returns the id to check on it later.',
    inputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['request', 'question', 'problem', 'recording'] },
        title: { type: 'string', minLength: 1, maxLength: 120 },
        words: { type: 'string', minLength: 1, description: 'Their words, exactly.' },
        note: { type: 'string', description: 'Your note for the studio.' },
      },
      required: ['kind', 'title', 'words', 'note'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  },
  {
    name: 'my_requests',
    title: 'Their requests',
    description:
      'Every request and recording on the person\'s Window, newest first, with its state in the Window\'s own words (Open, In hand, Done, Not doing), who filed it, the date, any link, whether it has a screenshot, and its id. Use it on a later visit to tell them what was answered. status filters by state; since (YYYY-MM-DD) keeps only those filed on or after a date.',
    inputSchema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['any', 'open', 'in_hand', 'done', 'not_doing'] },
        since: { ...DATE },
      },
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'request',
    title: 'One request',
    description:
      'One request in full, by its id: the title, its state, the date, the whole text (their words and the note, when it was filed through this connector), the link the studio attached, and a link to its screenshot good for one hour. Use it to give the person the studio\'s answer with its link and screenshot.',
    inputSchema: {
      type: 'object',
      properties: { id: { type: 'string', pattern: '^[0-9a-fA-F-]{36}$' } },
      required: ['id'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
] as const;

export type ToolName = (typeof TOOLS)[number]['name'];
export const isTool = (n: unknown): n is ToolName => TOOLS.some((t) => t.name === n);

async function whatsNew(a: Args, ctx: ToolContext): Promise<ToolResult> {
  const today = dayKey(ctx.now);
  let since = needDay(a, 'since') ?? addDays(today, -7);
  if (since > today) throw new Plain('since is in the future.');
  let clamped = '';
  if (daysBetween(since, today) > MAX_RANGE) {
    since = addDays(today, -MAX_RANGE);
    clamped = ` (held to ${MAX_RANGE} days back)`;
  }
  const out: string[] = [`What is new on the ${ctx.caller.projectName} Window since ${dayName(since, ctx.now)}${clamped}.`];

  const reqs = await ctx.data.requests();
  const answered = reqs.filter((n) => n.status !== 'open' && n.status !== 'none');
  const filed = reqs.filter((n) => n.status === 'open' && n.created_at && dayKey(n.created_at) >= since);
  out.push('', 'Requests');
  if (!answered.length && !filed.length) out.push('Nothing answered, and nothing filed in this time.');
  for (const n of answered) out.push(requestLine(n, ctx));
  for (const n of filed) out.push(requestLine(n, ctx));
  out.push('(The Window does not record when a request\'s state changed, so every answered request is listed. Tell the person only about ones they have not heard of.)');

  const { lo, hi } = span(since, today);
  const groups = groupDays(await ctx.data.shownEntries(lo, hi), since, today);
  out.push('', 'Work');
  if (!groups.length) {
    const newest = await ctx.data.newestShown();
    out.push(
      newest
        ? `No new days on the Window since ${dayName(since, ctx.now)}. The newest day it shows is ${dayName(dayKey(newest), ctx.now)}.`
        : 'The Window does not show any days of work yet.'
    );
  } else {
    out.push(daysText(groups, ctx));
  }
  return text(out.join('\n'));
}

async function workLog(a: Args, ctx: ToolContext): Promise<ToolResult> {
  let from = needDay(a, 'from');
  let to = needDay(a, 'to');
  if (!from && !to) {
    const newest = await ctx.data.newestShown();
    if (!newest) return text('The Window does not show any days of work yet.');
    to = dayKey(newest);
    from = addDays(to, -6);
  } else if (!from) from = addDays(to!, -6);
  else if (!to) to = addDays(from, 6);
  if (from! > to!) throw new Plain('from is after to.');
  if (daysBetween(from!, to!) > MAX_RANGE) throw new Plain(`At most ${MAX_RANGE} days at a time.`);

  const { lo, hi } = span(from!, to!);
  const groups = groupDays(await ctx.data.shownEntries(lo, hi), from, to);
  const head = `The ${ctx.caller.projectName} work log, ${dayName(from!, ctx.now)} to ${dayName(to!, ctx.now)}.`;
  if (!groups.length) {
    const newest = await ctx.data.newestShown();
    return text(`${head}\nNo days of work are shown on the Window in this range.${newest ? ` The newest day it shows is ${dayName(dayKey(newest), ctx.now)}.` : ''}`);
  }
  const total = groups.reduce((n, g) => n + minutesOf(g), 0) / 60;
  return text(`${head} ${groups.length} ${groups.length === 1 ? 'day' : 'days'}, ${hoursWord(total)}.\n\n${daysText(groups, ctx)}`);
}

const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'what', 'how', 'was', 'are', 'did', 'does', 'from', 'about', 'into', 'have', 'has', 'his', 'her', 'its', 'our', 'you', 'your', 'can', 'any']);

/** Words worth matching: lowercased, two letters or more, common words dropped. */
export function terms(words: string): string[] {
  const all = words.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);
  const kept = all.filter((w) => !STOP.has(w));
  return [...new Set(kept.length ? kept : all)];
}

async function search(a: Args, ctx: ToolContext): Promise<ToolResult> {
  const words = (str(a, 'words') ?? '').trim();
  if (!words) throw new Plain('words is required.');
  if (words.length > 200) throw new Plain('words is at most 200 characters.');
  const ts = terms(words);
  if (!ts.length) throw new Plain('Give at least one word of two letters or more.');
  const phrase = words.toLowerCase();

  type Hit = { score: number; when: string; text: string };
  const hits: Hit[] = [];
  const score = (hay: string) => {
    const h = hay.toLowerCase();
    const n = ts.filter((t) => h.includes(t)).length;
    return n ? n * 10 + (ts.length > 1 && h.includes(phrase) ? 5 : 0) : 0;
  };

  const entries = await ctx.data.allShown();
  for (const g of groupDays(entries)) {
    const d = chunked(g);
    const day = dayName(g.key, ctx.now);
    if (d) {
      for (const c of d.chunks) {
        const s = score([c.title, c.reason, c.company, ...c.lines].filter(Boolean).join(' '));
        if (!s) continue;
        const why = c.notes[0] ? ` Why it was needed: ${c.notes[0]}` : '';
        const done = c.notes[1] ? ` What was done: ${c.notes[1]}` : '';
        hits.push({ score: s, when: g.key, text: `* ${day} (${g.key}), ${clock12(c.start)} to ${clock12(c.end)}: ${c.title}.${c.reason ? ` Reason: ${c.reason}.` : ''}${why}${done}${c.items.length ? ` Items: ${c.items.join('; ')}` : ''}` });
      }
    } else {
      for (const e of g.entries) {
        const w = splitWhy(e.why);
        const s = score([e.title, e.area, e.why, e.eli5].filter(Boolean).join(' '));
        if (!s) continue;
        hits.push({ score: s, when: g.key, text: `* ${day} (${g.key}): ${e.title || 'Work'}.${w.reason ? ` Reason: ${w.reason}.` : ''}${w.sentence ? ` Why it was needed: ${w.sentence}` : ''}${e.eli5 ? ` What happened: ${e.eli5}` : ''}` });
      }
    }
  }

  for (const n of await ctx.data.requests()) {
    const s = score([n.title, n.body].filter(Boolean).join(' '));
    if (s) hits.push({ score: s, when: n.created_at ? dayKey(n.created_at) : '', text: `* Request [${STATUS[n.status] || n.status}] ${n.title || '(no title)'}. Id: ${n.id}.` });
  }
  for (const t of topicsFor(ctx.caller.project)) {
    const s = score(`${t.title} ${t.summary} ${t.body}`);
    if (s) hits.push({ score: s + 1, when: '9999', text: `* Guide topic "${t.title}" (${t.slug}): ${t.summary}` });
  }

  hits.sort((x, y) => y.score - x.score || (x.when < y.when ? 1 : -1));
  const top = hits.slice(0, 15);
  if (!top.length) {
    const days = groupDays(entries);
    const range = days.length ? ` The log on the Window runs from ${dayName(days[days.length - 1].key, ctx.now)} to ${dayName(days[0].key, ctx.now)}.` : '';
    return text(`Nothing on the Window matches "${words}".${range} Try other words before saying it is not there.`);
  }
  return text(`Matches for "${words}" on the Window, best first (${top.length} of ${hits.length}):\n${top.map((h) => h.text).join('\n')}\nWindow: ${ctx.site}/window`);
}

async function guide(a: Args, ctx: ToolContext): Promise<ToolResult> {
  const topics = topicsFor(ctx.caller.project);
  if (!topics.length) {
    return text('The studio has not published a guide for this project yet. Use search to answer from the work log.');
  }
  const want = (str(a, 'topic') ?? '').trim().toLowerCase();
  const list = topics.map((t) => `* ${t.title} (${t.slug}): ${t.summary}`).join('\n');
  if (!want) return text(`Guide topics:\n${list}`);
  const t = topics.find((x) => x.slug.toLowerCase() === want || x.title.toLowerCase() === want);
  if (!t) return text(`No guide topic called "${want}". The topics are:\n${list}`);
  return text(`${t.title}\n\n${t.body}`);
}

async function sendToStudio(a: Args, ctx: ToolContext): Promise<ToolResult> {
  const kind = str(a, 'kind');
  if (!kind || !KIND_LINE[kind]) throw new Plain('kind must be request, question, problem or recording.');
  const rawTitle = (str(a, 'title') ?? '').replace(/\s+/g, ' ').trim();
  if (!rawTitle) throw new Plain('title is required.');
  const words = str(a, 'words');
  if (words === undefined || !words.trim()) throw new Plain('words is required: their words, exactly.');
  const note = str(a, 'note');
  if (note === undefined) throw new Plain('note is required.');

  const title = rawTitle.slice(0, MAX_TITLE).trim();
  // Their words go in exactly as given: not trimmed, not reflowed.
  const body = [KIND_LINE[kind], '', 'His words:', words, '', 'Note from his Claude:', note.trim(), '', FILED_MARK].join('\n');
  if (body.length > MAX_BODY) {
    throw new Plain(`That is ${body.length.toLocaleString('en-US')} characters, over the ${MAX_BODY.toLocaleString('en-US')} a filing can hold. Split it into parts and file each.`);
  }

  const since = new Date(ctx.now - 86400000).toISOString();
  if ((await ctx.data.connectorFilingsSince(since)) >= DAILY_CAP) {
    throw new Plain(`${DAILY_CAP} things have been filed through the connector on this project in the last 24 hours, which is the most it takes in a day. Nothing new was filed. The person can still write on their Window under Requests.`);
  }

  const row = await ctx.data.fileRequest({ title, body });
  await ctx.notify({ title, body });
  return text(
    `Filed as a ${KIND_LINE[kind].toLowerCase()}: "${title}". It is on the ${ctx.caller.projectName} Window under Requests, marked Open: ${ctx.site}/window\nId: ${row.id}. Use request with this id on a later visit to see the studio's answer.`
  );
}

async function myRequests(a: Args, ctx: ToolContext): Promise<ToolResult> {
  const status = str(a, 'status') ?? 'any';
  if (status !== 'any' && !STATUS_ARG[status]) throw new Plain('status must be any, open, in_hand, done or not_doing.');
  const since = needDay(a, 'since');
  let rows = await ctx.data.requests();
  if (status !== 'any') rows = rows.filter((n) => n.status === STATUS_ARG[status]);
  if (since) rows = rows.filter((n) => n.created_at && dayKey(n.created_at) >= since);
  if (!rows.length) return text('No requests on the Window match.');
  const counts = Object.entries(
    rows.reduce<Record<string, number>>((m, n) => ({ ...m, [STATUS[n.status] || n.status]: (m[STATUS[n.status] || n.status] ?? 0) + 1 }), {})
  ).map(([k, v]) => `${v} ${k}`).join(', ');
  return text(`Requests on the ${ctx.caller.projectName} Window, newest first (${counts}):\n${rows.map((n) => requestLine(n, ctx)).join('\n')}\nWindow: ${ctx.site}/window (under Requests)`);
}

async function oneRequest(a: Args, ctx: ToolContext): Promise<ToolResult> {
  const id = str(a, 'id') ?? '';
  if (!UUID.test(id)) throw new Plain('id must be a request id, as my_requests gives it.');
  const n = await ctx.data.request(id);
  if (!n) throw new Plain('There is no request with that id on this Window.');
  const out: string[] = [];
  out.push(`${n.title || '(no title)'}`);
  out.push(`State: ${STATUS[n.status] || n.status || 'No state'}.`);
  out.push(`${n.from_client ? 'Filed by you' : 'From the studio'}${n.created_at ? ` on ${dayName(dayKey(n.created_at), ctx.now)}` : ''}.`);
  if (n.body) out.push('', n.body, '');
  if (n.url) out.push(`Link: ${n.url}`);
  if (n.shot) {
    const signed = await ctx.data.signShot(n.shot);
    if (signed) out.push(`Screenshot (this link works for one hour): ${signed}`);
  }
  out.push(`On the Window: ${ctx.site}/window (under Requests)`);
  return text(out.join('\n'));
}

const RUN: Record<ToolName, (a: Args, ctx: ToolContext) => Promise<ToolResult>> = {
  whats_new: whatsNew,
  work_log: workLog,
  search,
  guide,
  send_to_studio: sendToStudio,
  my_requests: myRequests,
  request: oneRequest,
};

/** Run one tool. A refusal or a failure is a result with isError, never a throw. */
export async function runTool(name: ToolName, args: unknown, ctx: ToolContext): Promise<ToolResult> {
  const a: Args = args && typeof args === 'object' && !Array.isArray(args) ? (args as Args) : {};
  try {
    return await RUN[name](a, ctx);
  } catch (e) {
    const said =
      e instanceof Plain
        ? e.message
        : 'The Window could not be reached just now, and nothing was changed. Try again in a minute.';
    return { content: [{ type: 'text', text: said }], isError: true };
  }
}
