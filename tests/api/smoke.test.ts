import { describe, expect, it } from 'vitest';
import { setup, maDraftAbc, maSignEfast, appRow } from '../helpers.js';

describe('smoke', () => {
  it('health, đăng nhập', async () => {
    const c = setup();
    expect((await c.call('GET', '/api/health')).body.ok).toBe(true);
    expect((await c.as('rm.hn', 'GET', '/api/me')).body.role).toBe('RM');
    expect((await c.as('0912345789', 'GET', '/api/me')).body.kind).toBe('MA');
  });
  it('MA Xanh đến active', async () => {
    const c = setup();
    const code = await maDraftAbc(c);
    const r = await maSignEfast(c, code);
    expect(r.callback.result.status).toBe('SIGNED');
    expect(appRow(c, code).status).toBe('cho_vtb');
    const s = await c.as('bgd.hn', 'POST', `/api/mm/applications/${code}/bank-sign`, {});
    expect(s.status, JSON.stringify(s.body)).toBe(200);
    expect(appRow(c, code).status).toBe('active');
  });
});
