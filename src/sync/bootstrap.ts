// Builds the branch-scoped CRM state the screens run on (same shape as the approved prototype).
import { Repo } from '../lib/db';
import { branchIdEditable } from '../domain/branch-rename';
import { oppLinksAllowed } from '../domain/workflows';
import { can, inList } from '../lib/auth';
import { sha256Hex } from '../lib/crypto';
import { TYPE_TO_COLLECTION } from '../lib/indexing';
import type { Env, User } from '../types';
import { ACTIVE_INTEGRATIONS, modeFor, missingSecrets } from '../integrations/base';
import { gupshupTemplateIds } from '../integrations/gupshup';
import { cfgDefaults } from '../domain/terms';
import { DEFAULT_EMAIL_TEMPLATES, EMAIL_PLACEHOLDERS, EMAIL_TPL_CATEGORIES } from '../domain/email-templates';
import { MAIL_IN_DEFAULTS, MAIL_OUT_DEFAULTS } from '../domain/mail';
import { mailAutoSettings } from '../domain/mail-send';
import { SMTP_DEFAULTS } from '../integrations/smtp';
import { sandboxLmsRecords, sandboxPaymentRecords } from '../domain/easebuzz-payments';
import { uatCheckoutBranches } from '../domain/uat-policy';
import { leadScopeSql } from '../lib/auth';

const rows = async (env: Env, sql: string, binds: unknown[]) =>
  ((await env.DB.prepare(sql).bind(...binds).all<{ data: string }>()).results || []).map((r) => JSON.parse(r.data));

interface ScopedQuery { where: string; binds: unknown[]; order: string; limit?: number }

/** Which business records a user may see. The full load and the background refresh both read through this. */
function scopedQueries(user: User, perms: any): Record<string, ScopedQuery> {
  const sc = user.scope;
  // Test records are visible to System Administrators only (Testing console); everyone else sees business data
  const T = user.role === 'System Administrator' ? '' : ' AND is_test=0';
  const S = inList(sc);
  const newest = 'created_at DESC, rowid DESC';
  const oldest = 'created_at ASC, rowid ASC';
  const leadScope = leadScopeSql(user);
  const leadIds = `SELECT id FROM docs WHERE type='lead'${T} AND ${leadScope}`;
  const stuIds = `SELECT id FROM docs WHERE type='student'${T} AND (branch IN (${S}) OR id IN (SELECT ref1 FROM docs WHERE type='enrollment'${T} AND branch IN (${S})))`;
  const enrIds = `SELECT id FROM docs WHERE type='enrollment'${T} AND ref1 IN (${stuIds})`;
  const two = [...sc, ...sc];
  return {
    leads: { where: `type='lead'${T} AND ${leadScope}`, binds: sc, order: newest },
    opps: { where: `type='opp'${T} AND branch IN (${S})`, binds: sc, order: newest },
    tasks: { where: `type='task'${T} AND ref1 IN (${leadIds})`, binds: sc, order: oldest },
    calls: { where: `type='call'${T} AND ref1 IN (${leadIds})`, binds: sc, order: 'at DESC' },
    comms: { where: `type='comm'${T} AND ref1 IN (${leadIds})`, binds: sc, order: oldest },
    students: { where: `type='student'${T} AND id IN (${stuIds})`, binds: two, order: oldest },
    enr: { where: `type='enrollment'${T} AND ref1 IN (${stuIds})`, binds: two, order: oldest },
    ...(can(perms, user, 'payments', 'V') ? { pay: { where: `type='payment'${T} AND ref2 IN (${stuIds})`, binds: two, order: oldest } } : {}),
    ms: { where: `type='moodle_sync'${T} AND ref1 IN (${enrIds})`, binds: two, order: oldest },
    refunds: { where: `type='refund'${T} AND ref1 IN (${enrIds})`, binds: two, order: oldest },
    approvals: { where: `type='approval'${T} AND (branch IN (${S}) OR owner=? OR json_extract(data,'$.payload.to') IN (${S}))`, binds: [...sc, user.id, ...sc], order: newest },
    notifs: { where: `type='notification'${T} AND (branch IS NULL OR branch IN (${S}))`, binds: sc, order: 'at DESC', limit: 300 },
    audit: can(perms, user, 'audit_logs', 'V')
      ? { where: "type='audit'", binds: [], order: 'at DESC, rowid DESC', limit: 1000 }
      : { where: `type='audit' AND (ref1 IN (${leadIds}) OR json_extract(data,'$.by')=?)`, binds: [...sc, user.name], order: 'at DESC', limit: 500 },
  };
}

/** Older API-created enrolments can have an outbox entry without the browser's ms pointer.
 *  Expose their actual purchase status in the enrolment list without changing stored history. */
function linkPurchaseCalls(enr: any[], ms: any[]) {
  const purchaseCalls = new Map(ms.filter((m) => m.op !== 'cancel').map((m) => [m.enr, m.id]));
  for (const e of enr) if (!e.ms && purchaseCalls.has(e.id)) e.ms = purchaseCalls.get(e.id);
}

async function checkoutRecords(env: Env, user: User, perms: any) {
  const [checkoutPayments, checkoutLms] = await Promise.all([
    can(perms, user, 'payments', 'V') || can(perms, user, 'payments', 'C') ? sandboxPaymentRecords(env, user.scope) : [],
    can(perms, user, 'enrollments', 'V') ? sandboxLmsRecords(env, user.scope) : [],
  ]);
  return { checkoutPayments, checkoutLms };
}

// ---------------------------------------------------------------- background refresh (migrations/0017_change_log.sql)
const DELTA_MAX = 500; // more changed records than this: a full load is simpler and about as fast

/** Changes when the user's access or the server's configuration does, so the screens then load everything again. */
const accessKey = async (env: Env, user: User) =>
  (await sha256Hex(JSON.stringify([user, Object.entries(env).filter(([, v]) => typeof v === 'string').sort()]))).slice(0, 16);

async function changeHead(env: Env) {
  const r = await env.DB.prepare('SELECT MIN(seq) first, MAX(seq) last FROM doc_changes').first<{ first: number | null; last: number | null }>();
  return { first: r?.first ?? 1, last: r?.last ?? 0 };
}

/** Only what changed since `since` (the cursor of the previous load); everything when that cannot be told safely. */
export async function refresh(env: Env, repo: Repo, user: User, perms: any, since: string) {
  const full = () => bootstrap(env, repo, user, perms);
  const m = /^(\d{1,15})-([0-9a-f]{16})$/.exec(since);
  const key = await accessKey(env, user);
  if (!m || m[2] !== key) return full();
  const from = +m[1];
  // Read before the records: anything written meanwhile is simply sent again next time
  const head = await changeHead(env);
  if (from > head.last || from < head.first - 1) return full();
  const cursor = `${head.last}-${key}`;
  if (from === head.last) return { cursor, unchanged: true as const, seq: await repo.peekAll() };

  const changed = (await env.DB.prepare(
    "SELECT type, id, MAX(op='I') AS created FROM doc_changes WHERE seq>? AND seq<=? GROUP BY type, id ORDER BY type='*' DESC LIMIT ?",
  ).bind(from, head.last, DELTA_MAX + 1).all<{ type: string; id: string; created: number }>()).results || [];
  if (changed.length > DELTA_MAX || changed.some((c) => c.type === '*')) return full();

  const ids: Record<string, Set<string>> = {}, created: Record<string, string[]> = {};
  for (const c of changed) {
    const coll = TYPE_TO_COLLECTION[c.type];
    if (!coll) continue;
    (ids[coll] ||= new Set()).add(c.id);
    if (c.created) (created[coll] ||= []).push(c.id);
  }
  const queries = scopedQueries(user, perms);
  const read = async (coll: string) => {
    const q = queries[coll];
    return q && ids[coll]?.size
      ? rows(env, `SELECT data FROM docs WHERE ${q.where} AND id IN (SELECT value FROM json_each(?)) ORDER BY ${q.order}`, [...q.binds, JSON.stringify([...ids[coll]])])
      : [];
  };
  const data: Record<string, any[]> = {};
  data.ms = await read('ms');
  for (const call of data.ms) (ids.enr ||= new Set()).add(call.enr); // the enrolment list shows its call
  for (const coll of Object.keys(queries)) if (coll !== 'ms') data[coll] = await read(coll);
  const unlinked = data.enr.filter((e) => !e.ms).map((e) => e.id);
  if (unlinked.length) {
    const q = queries.ms;
    linkPurchaseCalls(data.enr, await rows(env, `SELECT data FROM docs WHERE ${q.where} AND ref1 IN (SELECT value FROM json_each(?)) ORDER BY ${q.order}`, [...q.binds, JSON.stringify(unlinked)]));
  }
  const docs = Object.fromEntries(Object.entries(data).filter(([, list]) => list.length));
  // Only ids of records this user receives
  const fresh = Object.fromEntries(Object.entries(docs).map(([coll, list]) => {
    const made = new Set(created[coll]);
    return [coll, list.filter((d) => made.has(d.id)).map((d) => d.id)];
  }));
  return { cursor, changes: docs, created: fresh, ...(await checkoutRecords(env, user, perms)), seq: await repo.peekAll() };
}

export async function bootstrap(env: Env, repo: Repo, user: User, perms: any) {
  const cursor = `${(await changeHead(env)).last}-${await accessKey(env, user)}`; // before reading any record
  const oldest = 'ORDER BY created_at ASC, rowid ASC';

  const [branches, programs, fees, discounts, staff] = await Promise.all(['branch', 'program', 'fee', 'discount', 'staff'].map((t) => rows(env, `SELECT data FROM docs WHERE type=? ${oldest}`, [t])));
  const [cfg, permsDoc, scope, fx, hist] = await Promise.all(['cfg', 'perms', 'scope', 'fx', 'hist'].map((k) => repo.setting(k)));

  const lists: Record<string, any[]> = {};
  for (const [coll, q] of Object.entries(scopedQueries(user, perms)))
    lists[coll] = await rows(env, `SELECT data FROM docs WHERE ${q.where} ORDER BY ${q.order}${q.limit ? ' LIMIT ' + q.limit : ''}`, q.binds);
  const { leads, opps, tasks, calls, comms, students, enr, pay = [], ms, refunds, approvals, notifs, audit } = lists;
  linkPurchaseCalls(enr, ms);
  const { checkoutPayments, checkoutLms } = await checkoutRecords(env, user, perms);

  const seq = await repo.peekAll();
  const integrations = Object.fromEntries(ACTIVE_INTEGRATIONS.map((k) => [k, modeFor(env, cfg, k)]));
  let gupshupTemplates: Record<string, string> = {};
  try { gupshupTemplates = gupshupTemplateIds(env.GUPSHUP_TEMPLATE_IDS); } catch {
    // A malformed mapping is reported by the Gupshup integration check.
  }

  // Staff contact details only for configuration roles (everyone else needs names and roles)
  const staffOut = can(perms, user, 'configuration', 'V') ? staff : staff.map((x: any) => (x.id === user.id ? x : { ...x, email: '', mobile: '' }));
  const cfgOut = structuredClone(cfg);
  if (cfgOut?.integ?.moodle) cfgOut.integ.moodle.token = '';
  // Settings added after go-live: show defaults until an administrator saves them
  const def = cfgDefaults(programs, branches);
  for (const k of ['targets', 'payTerms', 'payTermDefault', 'refund', 'lms'] as const) if (cfgOut[k] === undefined) cfgOut[k] = def[k];
  if (cfgOut.emailTpls === undefined) cfgOut.emailTpls = structuredClone(DEFAULT_EMAIL_TEMPLATES);
  cfgOut.mailOut = { ...MAIL_OUT_DEFAULTS, ...(cfgOut.mailOut || {}) };
  cfgOut.mailOut.smtp = can(perms, user, 'configuration', 'V') ? { ...SMTP_DEFAULTS, ...(cfgOut.mailOut.smtp || {}) } : undefined; // never the password
  cfgOut.mailIn = { ...structuredClone(MAIL_IN_DEFAULTS), ...(cfgOut.mailIn || {}) };
  cfgOut.mailAuto = mailAutoSettings(cfgOut);
  cfgOut.lms.packages ||= {};
  cfgOut.integ = cfgOut.integ || {};
  if (!cfgOut.integ.lms) cfgOut.integ.lms = def.lmsInteg;
  cfgOut.integ.pay ||= { on: false };
  cfgOut.integ.pay.provider = 'Easebuzz';
  cfgOut.integ.pay.mode = env.EASEBUZZ_ENV === 'prod' ? 'Production' : 'Test';
  cfgOut.integ.pay.webhook = env.APP_BASE_URL.replace(/\/+$/, '') + '/webhooks/easebuzz';
  for (const p of programs) if (!cfgOut.lms.programmes[p.id]) cfgOut.lms.programmes[p.id] = { track: '', credits: [] };
  // Counsellors see their own targets only
  if (user.role === 'Counsellor') cfgOut.targets = (cfgOut.targets || []).filter((t: any) => t.c === user.id);

  const response = {
    cursor,
    me: user,
    server: { env: env.APP_ENV, now: new Date().toISOString(), impersonation: env.ALLOW_IMPERSONATION === 'true', branchIdEdit: branchIdEditable(env) && user.role === 'System Administrator', integrations, lmsSecrets: missingSecrets(env, 'lms').length === 0,
      payments: { provider: 'easebuzz', inrProvider: 'easebuzz', supportedCurrencies: ['INR'], easebuzzSandbox: env.EASEBUZZ_ENV !== 'prod', oppLinks: oppLinksAllowed(env) },
      emailTemplates: { categories: EMAIL_TPL_CATEGORIES, placeholders: EMAIL_PLACEHOLDERS }, gupshupTemplates },
    data: { branches, programs, fees, discounts, staff: staffOut, cfg: cfgOut, perms: permsDoc, scope, fx, hist, leads, opps, tasks, calls, comms, students, enr, pay, checkoutPayments, checkoutLms, ms, refunds, approvals, notifs, audit },
    seq,
  };
  const checkoutBranches = user.role === 'System Administrator' ? uatCheckoutBranches(env, cfg, branches) : [];
  return {
    ...response,
    server: {
      ...response.server,
      payments: { ...response.server.payments, uatCheckoutBranches: checkoutBranches },
    },
  };
}
