import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const sourceDir = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(sourceDir, 'attempt-02');
await fs.mkdir(out, { recursive: false });
const report = { auditor_uuid: '3bf71e74-7a65-4fcd-9577-a0de6ab69870', source_digest: 'bafa854936a2a74cd7ff1d15cda82164af0edb36989652c9e86f50f4446a5801',
  scope: 'Actual React components with isolated synthetic in-memory transports. No DB, API, listening service or product writes.', cases: [], browser_closed: false };
await build({ configFile: false, root: out, cacheDir: path.join(out, 'vite-cache'),
  define: { 'process.env.NODE_ENV': '"production"' }, plugins: [react()], logLevel: 'error',
  build: { outDir: path.join(out, 'bundle'), emptyOutDir: false, minify: false,
    lib: { entry: path.join(sourceDir, 'component-afterfix.tsx'), name: 'AuditProbeAfterfix', formats: ['iife'], fileName: () => 'audit.js' } } });
const script = await fs.readFile(path.join(out, 'bundle/audit.js'), 'utf8');
const browser = await chromium.launch({ headless: true });
let failure;
try {
  for (const width of [1280,1024]) {
    for (const kind of ['withdrawn-duplicate', 'duplicate-transport-failure', 'second-page-conflict']) {
      const page = await browser.newPage({ viewport: { width, height: width === 1280 ? 800 : 768 } });
      page.setDefaultTimeout(5000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.route('**/*', route => route.request().url() === 'https://audit.synthetic.invalid/'
        ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="vi"><body><div id="root"></div></body></html>' }) : route.abort());
      await page.goto('https://audit.synthetic.invalid/');
      await page.addScriptTag({ content: script });
      await page.evaluate(mode => window.audit.mount(mode), kind === 'second-page-conflict' ? 'accounts' : 'candidate');
      const row = { kind, width, status: 'running' };
      report.cases.push(row);
      if (kind !== 'second-page-conflict') {
        const suggestions = page.getByRole('region', { name: 'Rà soát hồ sơ có liên hệ trùng', includeHidden: true });
        await suggestions.waitFor({ state: 'visible' });
        assert.match(await suggestions.innerText(), /SYNTHETIC Withdrawn duplicate name/);
        await page.getByRole('button', { name: 'Sửa ứng viên', exact: true }).click();
        const draft = page.getByLabel('Email', { exact: true });
        await draft.fill('preserved-auditor-draft@synthetic.example.invalid');
        const oldReads = await page.evaluate(() => window.audit.calls.filter(row => row.method === 'duplicates').length);
        await page.evaluate(kind => kind === 'withdrawn-duplicate' ? window.audit.withdrawDuplicate() : window.audit.failDuplicateRefresh(), kind);
        await page.waitForFunction(old => window.audit.calls.filter(row => row.method === 'duplicates').length > old, oldReads);
        if (kind === 'withdrawn-duplicate') await page.waitForFunction(() => !document.body.textContent.includes('SYNTHETIC Withdrawn duplicate name'));
        else await suggestions.waitFor({state: 'detached'});
        assert.equal(await draft.inputValue(), 'preserved-auditor-draft@synthetic.example.invalid');
        if (kind === 'withdrawn-duplicate') {
          await page.waitForFunction(() => document.querySelector('.candidate-table')?.textContent.includes('Đã rút lại'));
          const expected = await page.evaluate(() => window.audit.expectedDuplicates());
          assert.deepEqual(expected.items, []);
          Object.assign(row, { current_duplicates_empty: true, old_private_name_absent: true, list_redacted: true, draft_preserved: true });
        } else {
          await page.waitForFunction(() => document.body.textContent.includes('Chưa nhận được kết quả từ dịch vụ'));
          assert.equal(await suggestions.count(), 0);
          Object.assign(row, { old_private_name_absent: true, suggestions_cleared_on_transport_error: true, draft_preserved: true });
        }
      } else {
        await page.getByRole('button', { name: 'Tải thêm tài khoản', exact: true }).click();
        await page.getByRole('button', { name: 'Sửa synthetic-second-page', exact: true }).click();
        const dialog = page.getByRole('dialog', { name: 'Sửa tài khoản synthetic-second-page', exact: true });
        await dialog.getByLabel('Vai trò', { exact: true }).selectOption('admin');
        await dialog.getByRole('button', { name: 'Lưu tài khoản', exact: true }).click();
        await dialog.getByRole('button', { name: 'Đọc bản hiện tại', exact: true }).click();
        const load = dialog.getByRole('button', { name: 'Tải thêm để tìm tài khoản này', exact: true });
        await load.waitFor({ state: 'visible' });
        await load.focus(); await page.keyboard.press('Enter');
        const current = dialog.getByRole('button', { name: 'Dùng phiên bản hiện tại', exact: true });
        await current.waitFor({ state: 'visible' });
        assert.equal(await dialog.getByLabel('Vai trò', { exact: true }).inputValue(), 'admin');
        await current.click();
        assert.equal(await dialog.getByRole('button', { name: 'Lưu tài khoản', exact: true }).isDisabled(), false);
        await page.screenshot({ path: path.join(out, `${kind}-${width}-recovered.png`), fullPage: true });
        await dialog.getByRole('button', { name: 'Lưu tài khoản', exact: true }).click();
        await dialog.waitFor({ state: 'detached' });
        const writes = await page.evaluate(() => window.audit.calls.filter(row => row.method === 'POST'));
        assert.deepEqual(writes.map(row => row.expected_revision), [1,2]);
        assert.deepEqual(writes.map(row => row.role), ['admin','admin']);
        assert.notEqual(writes[0].key, writes[1].key);
        Object.assign(row, { modal_keyboard_pagination: true, draft_role_preserved: true, committed_synthetic_revised_request: true, writes });
      }
      assert.deepEqual(errors, []);
      Object.assign(row, { status: 'passed', javascript_errors: errors, calls: await page.evaluate(() => window.audit.calls) });
      await page.screenshot({ path: path.join(out, `${kind}-${width}.png`), fullPage: true });
      await page.close();
      console.log(JSON.stringify({ kind, width, status: row.status }));
    }
  }
} catch (error) { failure = error; report.failure = String(error?.stack ?? error); }
finally { await browser.close(); report.browser_closed = true;
  await fs.writeFile(path.join(out, 'component-afterfix-results.json'), JSON.stringify(report,null,2)+'\n', { flag: 'wx' }); }
if (failure) throw failure;
console.log(JSON.stringify({ passed: report.cases.length, browser_closed: report.browser_closed }));
