import { build } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs/promises';
import assert from 'node:assert/strict';
const out = path.dirname(fileURLToPath(import.meta.url));
const result = { scope: 'Actual React components with isolated synthetic transport only; no real DB/API, no port or product writes', cases: [] };
await build({ configFile: false, root: out, cacheDir: path.join(out, 'vite-cache'),
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [react()], logLevel: 'error',
  build: { outDir: path.join(out, 'bundle'), emptyOutDir: false, minify: false,
    lib: { entry: path.join(out, 'component-probe.tsx'), name: 'AuditProbe', formats: ['iife'], fileName: () => 'audit.js' } } });
const script = await fs.readFile(path.join(out, 'bundle/audit.js'), 'utf8');
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.route('**/*', route => route.request().url() === 'https://audit.synthetic.invalid/'
    ? route.fulfill({ contentType: 'text/html', body: '<!doctype html><html lang="vi"><body><div id="root"></div></body></html>' })
    : route.abort());
  await page.goto('https://audit.synthetic.invalid/');
  await page.addScriptTag({ content: script });
  console.log(JSON.stringify({ initialization_errors: errors }));
  await page.evaluate(() => window.audit.mount('candidate'));
  await page.waitForTimeout(300);
  console.log(JSON.stringify({ candidate_mount_errors: errors, body: await page.locator('body').innerText(), calls: await page.evaluate(() => window.audit.calls) }));
  const duplicateSection = page.getByRole('region', { name: 'Rà soát hồ sơ có liên hệ trùng' });
  await duplicateSection.waitFor({ state: 'visible' });
  assert.match(await duplicateSection.innerText(), /SYNTHETIC Withdrawn duplicate name/);
  const oldLists = await page.evaluate(() => window.audit.calls.filter(row => row.method === 'list').length);
  await page.evaluate(() => window.audit.withdrawDuplicate());
  await page.waitForFunction(old => window.audit.calls.filter(row => row.method === 'list').length > old, oldLists);
  await page.waitForFunction(() => document.querySelector('.candidate-table')?.textContent.includes('Đã rút lại'));
  const expected = await page.evaluate(() => window.audit.expectedDuplicates());
  const visible = await duplicateSection.innerText();
  assert.deepEqual(expected.items, []);
  assert.match(visible, /SYNTHETIC Withdrawn duplicate name/);
  const candidateCase = { id: 'DUPLICATE_WITHDRAWAL_REFRESH', observed_bug: true,
    expected_current_duplicates: expected, rendered_after_successful_focus_refresh: visible,
    calls: await page.evaluate(() => window.audit.calls), js_errors: [...errors] };
  result.cases.push(candidateCase);
  await fs.writeFile(path.join(out, 'duplicate-probe-result.json'), JSON.stringify(candidateCase, null, 2) + '\n', { flag: 'wx' });
  await page.screenshot({ path: path.join(out, 'duplicate-after-withdrawal.png'), fullPage: true });

  await page.evaluate(() => window.audit.mount('accounts'));
  const more = page.getByRole('button', { name: 'Tải thêm tài khoản', exact: true });
  await more.waitFor({ state: 'visible' });
  await more.click();
  await page.getByRole('button', { name: 'Sửa synthetic-second-page', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Sửa tài khoản synthetic-second-page', exact: true });
  await dialog.getByLabel('Vai trò', { exact: true }).selectOption('admin');
  await dialog.getByRole('button', { name: 'Lưu tài khoản', exact: true }).click();
  await page.waitForTimeout(100);
  console.log(JSON.stringify({ account_submit_errors: errors, dialog: await dialog.innerText() }));
  await dialog.getByRole('button', { name: 'Đọc bản hiện tại', exact: true }).waitFor({ state: 'visible' });
  await dialog.getByRole('button', { name: 'Đọc bản hiện tại', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('.staff-accounts-table-wrap')?.textContent.includes('synthetic-auditor-admin') && !document.querySelector('.staff-accounts-table-wrap')?.textContent.includes('synthetic-second-page'));
  assert.equal(await dialog.getByRole('button', { name: 'Dùng phiên bản hiện tại', exact: true }).count(), 0);
  assert.equal(await dialog.getByRole('button', { name: 'Lưu tài khoản', exact: true }).isDisabled(), true);
  let paginationBlocked = false;
  try { await more.click({ timeout: 700 }); } catch { paginationBlocked = true; }
  assert.equal(paginationBlocked, true);
  result.cases.push({ id: 'SECOND_PAGE_STAFF_CONFLICT', observed_bug: true,
    draft_role_retained: await dialog.getByLabel('Vai trò', { exact: true }).inputValue(),
    latest_revision_control_count: 0, save_disabled: true,
    outer_pagination_blocked_by_modal: paginationBlocked,
    dialog_text: await dialog.innerText(), calls: await page.evaluate(() => window.audit.calls), js_errors: [...errors] });
  await page.screenshot({ path: path.join(out, 'account-second-page-conflict.png'), fullPage: true });
  await page.close();
} finally { await browser.close(); }
await fs.writeFile(path.join(out, 'component-probe-results.json'), JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ scope: result.scope, cases: result.cases.map(({ id, observed_bug, js_errors }) => ({ id, observed_bug, js_errors })) }, null, 2));
