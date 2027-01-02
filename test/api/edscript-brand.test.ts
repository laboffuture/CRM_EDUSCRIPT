import { beforeAll, describe, expect, it } from 'vitest';
import { setup, USERS, type TestCtx } from '../helpers/app';
import { Repo } from '../../src/lib/db';
import { docHtml, invoicePdf, loadBillingDoc, receiptPdf } from '../../src/domain/billing-docs';
import { DEFAULT_EMAIL_TEMPLATES } from '../../src/domain/email-templates';

let t: TestCtx;
beforeAll(async () => { t = await setup(); });

describe('EDSCRIPT name', () => {
  it('saved settings and templates carry it, student ID format unchanged', async () => {
    const [row] = await t.sql<{ data: string }>("SELECT data FROM settings WHERE key='cfg'");
    expect(row.data).not.toMatch(/Lab of Future|Welcome to LOF/);
    const cfg = JSON.parse(row.data);
    expect(cfg.general.org).toBe('EDSCRIPT');
    expect(cfg.general.studentFmt).toBe('LOF-YY-000001');
    expect(JSON.stringify(DEFAULT_EMAIL_TEMPLATES)).not.toContain('Lab of Future');
  });

  it('invoice and receipt show the name, the logo and the branch details', async () => {
    const [p] = await t.sql<{ id: string }>("SELECT id FROM docs WHERE type='payment' LIMIT 1");
    const d = (await loadBillingDoc(new Repo(t.env.DB, 'test'), p.id))!;
    expect(d.from.name).toBe('EDSCRIPT');
    expect(d.from.lines.length).toBeGreaterThan(0);
    for (const kind of ['invoice', 'receipt'] as const) expect(docHtml(d, kind, '/edscript-logo.png')).not.toContain('Lab of Future');
    for (const pdf of [await invoicePdf(d), await receiptPdf(d)]) expect(new TextDecoder('latin1').decode(pdf.slice(0, 5))).toBe('%PDF-');
  });

  it('still signs in the seeded administrator', async () => { expect(await t.login(USERS.admin)).toBeTruthy(); });
});
