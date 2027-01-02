// Background refresh: GET /bootstrap?since=<cursor> sends only what changed. Whatever happens in between, the screens
// must end up exactly as after a full load – so these tests run the browser's own merge code and compare the two.
import { readFileSync } from 'node:fs';
import { describe, it, expect, beforeEach } from 'vitest';
import { setup, USERS, doc, type TestCtx } from '../helpers/app';
import { cron } from '../../src/jobs';
import { COLLECTIONS, SETTINGS_KEYS } from '../../src/lib/indexing';

const source = readFileSync(new URL('../../frontend/src/api/load.js', import.meta.url), 'utf8');

/** The browser's load.js with the screens around it replaced by stand-ins. */
function browser(fetchBoot: (path: string) => Promise<any>) {
  const make = new Function('req', 'COLL', 'SETTINGS', `
    let S = null, SERVER, NOW, TODAY = '2026-12-28', BASE, busy = false, saves = 0, snap = {}, unsaved = [];
    const seed = () => ({ route: {}, saved: {} }), LS = { get: () => null }, stopLmsPolling = () => {}, watchLmsCall = () => {};
    const logLmsCallChange = () => {}, wizReconcileStudent = () => {}, ownBranchFilter = (b) => b, makeSeq = (s) => s;
    const userIsTyping = () => false, refreshPaymentLinkProgress = () => {}, safeRender = () => {};
    const diff = () => ({ changes: unsaved, settings: [] });
    const takeSnap = () => { snap = {}; for (const c of Object.keys(COLL)) snap[c] = new Map(S[c].map((d) => [d.id, JSON.stringify(d)])); };
    ${source}
    return {
      open: async () => applyBootstrap(await req('GET', '/bootstrap'), false),
      reload, state: () => S, snap: () => snap, cursor: () => loadCursor,
      edit: (x) => { unsaved = x; }, saved: () => { saves++; },
    };`);
  return make((_m: string, path: string) => fetchBoot(path), COLLECTIONS, SETTINGS_KEYS);
}

let t: TestCtx;
beforeEach(async () => { t = await setup(); });

async function open(email: string) {
  const token = await t.login(email);
  const answers: any[] = [];
  const get = async (path: string) => {
    const r = await t.call('GET', '/api/v1' + path, { token });
    expect(r.status).toBe(200);
    answers.push(r.body);
    return r.body;
  };
  const b = browser(get);
  await b.open();
  return { ...b, answers, last: () => answers[answers.length - 1], full: () => t.call('GET', '/api/v1/bootstrap', { token }).then((r) => r.body) };
}
type Screen = Awaited<ReturnType<typeof open>>;

async function expectSameAsFullLoad(s: Screen) {
  const full = await s.full(), S = s.state();
  for (const coll of Object.keys(COLLECTIONS)) {
    const list = full.data[coll];
    // notifications and audit are capped on a full load; a refresh may hold a few older ones as well
    const have = ['notifs', 'audit'].includes(coll) ? S[coll].slice(0, list.length) : S[coll];
    expect(have.map((d: any) => d.id), coll + ' order').toEqual(list.map((d: any) => d.id));
    expect(have, coll).toEqual(list);
    for (const d of S[coll]) expect(s.snap()[coll].get(d.id)).toBe(JSON.stringify(d));
  }
  expect(S.checkoutPayments).toEqual(full.data.checkoutPayments);
  expect(S.checkoutLms).toEqual(full.data.checkoutLms);
  expect(S.seq).toEqual(full.seq);
}
const newLead = async (branch: string, n: number, email = USERS.admin) => {
  const r = await t.call('POST', '/api/v1/leads', { token: await t.login(email), body: { student: `Refresh Kid ${n}`, parent: `Refresh Parent ${n}`, phone: `+971 55 88800${n}0`, branch, prog: 'ROB', src: 'Manual' } });
  expect(r.status).toBe(201);
  return r.body;
};
const isDelta = (b: any) => !b.data && !b.unchanged;

describe('refresh with only the changes', () => {
  it('answers "unchanged" when nothing was written', async () => {
    const s = await open(USERS.priya);
    await s.reload(false);
    expect(s.last().unchanged).toBe(true);
    await expectSameAsFullLoad(s);
  });

  it('matches a full load for every role after everyday work', async () => {
    const screens: Screen[] = [];
    for (const email of Object.values(USERS)) screens.push(await open(email));
    await newLead('KRM', 1);
    await newLead('SPC', 2);
    // edits made by SQL (background jobs), without version or updated_at
    await t.sql("UPDATE docs SET data=json_set(data,'$.notes','edited') WHERE type='lead' AND id IN (SELECT id FROM docs WHERE type='lead' ORDER BY id LIMIT 5)");
    await t.sql("UPDATE docs SET data=json_set(data,'$.err','x') WHERE type='moodle_sync'");
    await t.sql("UPDATE docs SET data=json_set(data,'$.instNotified',json('[1]')) WHERE type='enrollment'");
    for (const s of screens) {
      await s.reload(false);
      expect(isDelta(s.last())).toBe(true);
      await expectSameAsFullLoad(s);
      await s.reload(false);
      expect(s.last().unchanged).toBe(true);
    }
  });

  it('matches after new records of every kind, including an enrolment linked only through its LMS call', async () => {
    const enr = (await t.sql<any>("SELECT data FROM docs WHERE type='enrollment' AND branch='KRM' LIMIT 1")).map((r) => JSON.parse(r.data))[0];
    await t.sql("UPDATE docs SET data=json_remove(data,'$.ms') WHERE type='enrollment' AND id=?", enr.id);
    await t.sql("DELETE FROM docs WHERE type='moodle_sync' AND ref1=?", enr.id);
    const screens = [await open(USERS.admin), await open(USERS.hassan), await open(USERS.priya)];
    const now = new Date().toISOString();
    const add = (type: string, id: string, d: any, branch: string | null, ref1: string | null, ref2: string | null = null) =>
      t.sql('INSERT INTO docs (type,id,branch,status,ref1,ref2,at,data) VALUES (?,?,?,?,?,?,?,?)', type, id, branch, d.status ?? null, ref1, ref2, now, JSON.stringify({ id, ...d }));
    const lead = (await t.sql<any>("SELECT id FROM docs WHERE type='lead' AND branch='KRM' LIMIT 1"))[0].id;
    await add('moodle_sync', 'MS-900', { enr: enr.id, stu: enr.stu, op: 'enrol', status: 'Completed', last: now, attempts: 1 }, 'KRM', enr.id, enr.stu);
    await add('student', 'LOF-26-900001', { first: 'New', last: 'Kid', branch: 'KRM', status: 'Active' }, 'KRM', null);
    await add('enrollment', 'EN-26-9001', { stu: 'LOF-26-900001', branch: 'KRM', status: 'Active' }, 'KRM', 'LOF-26-900001');
    await add('refund', 'RF-26-9001', { enr: enr.id, status: 'Pending', at: now }, 'KRM', enr.id);
    for (const [type, id] of [['task', 'T-9001'], ['call', 'CL-9001'], ['comm', 'CM9001']]) await add(type, id, { lead, at: now, due: now, status: 'Pending' }, 'KRM', lead);
    await add('notification', 'N9001', { branch: 'KRM', text: 'hello', at: now }, 'KRM', null);
    for (const s of screens) {
      await s.reload(false);
      expect(isDelta(s.last())).toBe(true);
      expect(s.state().enr.find((e: any) => e.id === enr.id).ms).toBe('MS-900');
      await expectSameAsFullLoad(s);
    }
  });

  it('never sends records, or ids, of another branch', async () => {
    const s = await open(USERS.priya); // Al Karama only
    const other = (await t.sql<any>("SELECT id FROM docs WHERE type='lead' AND branch='SPC' LIMIT 1"))[0].id;
    await t.sql("UPDATE docs SET data=json_set(data,'$.notes','private') WHERE type='lead' AND id=?", other);
    await s.reload(false);
    expect(isDelta(s.last())).toBe(true);
    expect(JSON.stringify(s.last())).not.toContain(other);
    expect(JSON.stringify(s.last())).not.toContain('private');
  });

  it('loads everything again when access may have changed', async () => {
    const lead = (await t.sql<any>("SELECT id FROM docs WHERE type='lead' AND branch='KRM' LIMIT 1"))[0].id;
    const stu = (await t.sql<any>("SELECT id FROM docs WHERE type='student' AND branch='SPC' LIMIT 1"))[0].id;
    const steps: [string, () => Promise<unknown>][] = [
      ['lead moved away', () => t.sql("UPDATE docs SET branch='SPC', data=json_set(data,'$.branch','SPC') WHERE type='lead' AND id=?", lead)],
      ['lead deleted', () => t.sql("DELETE FROM docs WHERE type='lead' AND id=?", lead)],
      ['student of another branch enrolled here', () => t.sql("INSERT INTO docs (type,id,branch,ref1,data) VALUES ('enrollment','EN-26-9002','KRM',?,?)", stu, JSON.stringify({ id: 'EN-26-9002', stu, branch: 'KRM' }))],
      ['settings', () => t.setCfg((cfg) => { cfg.sla.mins = 77; })],
      ['staff branches', () => t.sql("UPDATE docs SET data=json_set(data,'$.extra',json('[\"SPC\"]')) WHERE type='staff' AND id='S01'")],
      ['server configuration', async () => { t.env.EASEBUZZ_ENV = 'test'; }],
    ];
    const s = await open(USERS.priya);
    for (const [name, change] of steps) {
      await change();
      await s.reload(false);
      expect(s.last().data, name).toBeTruthy();
      await expectSameAsFullLoad(s);
    }
    expect(s.state().cfg.sla.mins).toBe(77);
  });

  it('loads everything for an unknown, foreign or expired cursor and after a very large change', async () => {
    const s = await open(USERS.priya);
    const token = await t.login(USERS.priya);
    const other = await open(USERS.fatima);
    for (const cursor of ['x', '999999999-0123456789abcdef', other.cursor()])
      expect((await t.call('GET', '/api/v1/bootstrap?since=' + cursor, { token })).body.data).toBeTruthy();
    await t.sql("UPDATE docs SET data=json_set(data,'$.x',1) WHERE type='lead'");
    await t.sql("UPDATE doc_changes SET at='2020-01-01T00:00:00.000Z'");
    await cron(t.env, () => undefined);
    await s.reload(false);
    expect(s.last().data).toBeTruthy();
    await expectSameAsFullLoad(s);
    await t.sql(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<600)
      INSERT INTO docs (type,id,branch,data) SELECT 'lead','BIG-'||i,'KRM',json_object('id','BIG-'||i,'branch','KRM') FROM n`);
    await s.reload(false);
    expect(s.last().data).toBeTruthy();
    await expectSameAsFullLoad(s);
  });

  it('keeps the position when old entries are removed, so idle screens stay on small refreshes', async () => {
    await newLead('KRM', 3);
    await cron(t.env, () => undefined);
    const s = await open(USERS.priya);
    await t.sql("UPDATE doc_changes SET at='2020-01-01T00:00:00.000Z'");
    await cron(t.env, () => undefined);
    expect((await t.sql<any>('SELECT COUNT(*) n FROM doc_changes'))[0].n).toBeGreaterThan(0);
    await s.reload(false);
    expect(s.last().data).toBeUndefined();
    await expectSameAsFullLoad(s);
  });

  it('does not overwrite an edit made while the refresh was under way, and catches up afterwards', async () => {
    const s = await open(USERS.priya);
    await newLead('KRM', 4);
    const before = s.cursor(), count = s.state().leads.length;
    let wait = s.reload(false);
    s.edit([{ coll: 'leads' }]);
    await wait;
    expect(s.cursor()).toBe(before);
    s.edit([]);
    wait = s.reload(false);
    s.saved(); // a save finished meanwhile
    await wait;
    expect(s.cursor()).toBe(before);
    await s.reload(false);
    expect(s.state().leads.length).toBe(count + 1);
    await expectSameAsFullLoad(s);
  });

  it('replaces everything after a failed save, and counts records without the log entries', async () => {
    const s = await open(USERS.admin);
    s.state().leads[0].notes = 'not accepted by the server';
    await s.reload(true);
    expect(s.last().data).toBeTruthy();
    await expectSameAsFullLoad(s);
    const n = (await t.sql<any>("SELECT COUNT(*) n FROM docs WHERE type NOT IN ('audit','branch') AND (branch='KRM' OR json_extract(data,'$.branch')='KRM')"))[0].n;
    const r = await t.call('POST', '/api/v1/admin/branches/rename', { token: await t.login(USERS.admin), body: { from: 'KRM', to: 'KRX' } });
    expect(r.body.records).toBe(n);
    expect(await doc(t, 'branch', 'KRX')).toBeTruthy();
  });
});
