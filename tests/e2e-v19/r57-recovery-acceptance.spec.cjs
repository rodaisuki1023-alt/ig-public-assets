const { test, expect } = require('@playwright/test');
const fs = require('node:fs/promises');
const { APP, seed, open, go, baseState, KEY, appConfirm } = require('./helpers.cjs');

const wal = KEY + ':wal:r57-fixture';
const state = baseState();
const cache = JSON.stringify(state, null, 2);
const log = JSON.stringify({
  tab: 'r57-fixture', at: 1700000000000,
  ops: [{ id: 'synthetic-r57', c: 'items', r: '2', t: 'add', f: 'qty', d: 1 }],
});
const previous = { [KEY]: cache, [wal]: log };
const label = '復旧調査用データを保存（復元用ではありません）';
const backupFile = { app: 'atokore', format: 2, data: baseState({ items: [] }) };

async function setup(page, entries, expectReady) {
  await open(page, entries, { receiptExperimental: false });
  expect(await page.evaluate(() => AtokoreJournal.ready)).toBe(expectReady);
}
async function openBackup(page) {
  await go(page, 'premium');
  await page.locator('#atkBackupCard').click();
  await expect(page.getByRole('heading', { name: 'データのバックアップ' })).toBeVisible();
}
// 第59回: the load delay is made at the test server (a really slow network), not by intercepting the request in the
// browser, so both engines meet the same situation. The page keeps loading everything before the held script.
const site = 'http://127.0.0.1:' + process.env.E2E_PORT + '/__e2e/';
async function serverHold(file) {
  const call = async step => { const r = await fetch(site + step + '?file=' + encodeURIComponent(file)); if (!r.ok) throw Error(step + ' ' + r.status); return r.text(); };
  await call('hold');
  return {
    reached: () => expect.poll(() => call('held'), { timeout: 30000 }).toBe('1'),
    release: () => call('release'),
  };
}
function readOriginals(page) {
  return page.evaluate(seeds => Object.fromEntries(seeds.map(key => [key, localStorage.getItem(key)])), Object.keys(previous));
}

test('ambiguous recovery exports exact originals through a native download and refuses normal import', async ({ page, context }, info) => {
  const safe = await context.browser().newContext({
    baseURL: info.project.use.baseURL, acceptDownloads: true,
  });
  try {
    await setup(page, { ...previous, r57SyntheticUnrelated: 'exclude-this' }, false);
    await openBackup(page);
    // 第61回: the page's own save-stopped warning says the same; the sheet's explanation is the one checked here.
    await expect(page.locator('#sheet').getByText(/サイトデータを消したり/)).toBeVisible();
    const button = page.getByRole('button', { name: label, exact: true });
    await expect(button).toBeVisible();
    await page.screenshot({ path: info.outputPath('recovery-sheet.png') });
    await expect(button).not.toHaveAttribute('aria-busy', 'true');
    const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
    expect(file.suggestedFilename()).toMatch(/^atokore-recovery-\d{8}\.json$/);
    const filename = info.outputPath(file.suggestedFilename());
    await file.saveAs(filename);
    expect(JSON.parse(await fs.readFile(filename, 'utf8'))).toEqual({
      app: 'atokore-journal-recovery', format: 1,
      entries: Object.entries(previous).map(([key, raw]) => ({ key, raw })),
      // 第79回 (R79-3): the store is not open here, so the file says the authoritative part is missing, and so does the screen.
      journalMissing: { reason: 'not-open' },
    });
    await expect(page.getByRole('status').filter({ hasText: '復旧調査用ファイルを作成しました' })).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: '確定済みの最新の内容は入っていません' })).toBeVisible();
    expect(await readOriginals(page)).toEqual(previous);
    const healthy = await safe.newPage();
    await setup(healthy, { [KEY]: state }, true);
    const before = await healthy.evaluate(() => AtokoreJournal.readStored());
    await openBackup(healthy);
    await expect(healthy.getByRole('button', { name: label, exact: true })).toHaveCount(0);
    await healthy.locator('.atk-backup-file').setInputFiles(filename);
    await expect(healthy.getByText('あとこれのバックアップファイルではありません')).toBeVisible();
    await expect(healthy.locator('#atkConfirm')).toBeHidden();
    expect(await healthy.evaluate(() => AtokoreJournal.readStored())).toEqual(before);
    await healthy.screenshot({ path: info.outputPath('normal-restore-rejection.png') });
    expect(page.__errors).toEqual([]);
    expect(healthy.__errors).toEqual([]);
  } finally {
    await safe.close();
  }
});

test('storage is preserved after refused change, valid backup and reload on the affected tab', async ({ page }) => {
  await setup(page, previous, false);
  await go(page, 'stock');
  await page.evaluate(() => adj(2, 1));
  await expect(page.locator('#atkSafetyBanner')).toContainText('保存できませんでした');
  expect(await readOriginals(page)).toEqual(previous);
  await openBackup(page);
  await page.locator('.atk-backup-file').setInputFiles({
    name: 'synthetic-normal-backup.json', mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backupFile)),
  });
  await appConfirm(page, true);
  await expect(page.locator('#atkSafetyBanner')).toContainText('復元を止めています');
  expect(await readOriginals(page)).toEqual(previous);
  await page.reload();
  expect(await page.evaluate(() => AtokoreJournal.ready)).toBe(false);
  expect(await readOriginals(page)).toEqual(previous);
});

test('uncertain cache cannot be exported as a regular restorable backup', async ({ page }) => {
  await setup(page, previous, false);
  await openBackup(page);
  const primary = page.getByRole('button', { name: 'バックアップファイルを保存', exact: true });
  await expect(primary).toBeDisabled({ timeout: 3000 });
  let downloads = 0;
  page.on('download', () => downloads++);
  await primary.dispatchEvent('click');
  await expect(page.getByRole('status').filter({ hasText: '通常のバックアップは作成できません' })).toBeVisible();
  expect(downloads).toBe(0);
  expect(await readOriginals(page)).toEqual(previous);
});

test('healthy state still exports a restorable regular backup', async ({ page }, info) => {
  await setup(page, { [KEY]: state }, true);
  await openBackup(page);
  const primary = page.getByRole('button', { name: 'バックアップファイルを保存', exact: true });
  await expect(primary).toBeEnabled();
  const [download] = await Promise.all([page.waitForEvent('download'), primary.click()]);
  const filename = info.outputPath(download.suggestedFilename());
  await download.saveAs(filename);
  const value = JSON.parse(await fs.readFile(filename, 'utf8'));
  expect(value.app).toBe('atokore');
  expect(value.data).toMatchObject(state);
});

for (const ambiguous of [true, false]) {
  test('normal backup and restore wait for journal startup: ' + (ambiguous ? 'ambiguous' : 'healthy'), async ({ page }) => {
    await page.addInitScript(() => {
      const get = IDBObjectStore.prototype.get;
      let waiting = true;
      IDBObjectStore.prototype.get = function (key) {
        const request = get.call(this, key);
        if (waiting && this.name === 'state' && this.transaction.mode === 'readonly') {
          waiting = false;
          Object.defineProperty(request, 'onsuccess', { set(listener) {
            request.addEventListener('success', event => {
              window.releaseRecoveryRead = () => listener.call(request, event);
            }, { once: true });
          } });
        }
        return request;
      };
    });
    await open(page, ambiguous ? previous : { [KEY]: cache }, { receiptExperimental: false });
    await page.waitForFunction(() => typeof window.releaseRecoveryRead === 'function');
    await openBackup(page);
    const primary = page.getByRole('button', { name: 'バックアップファイルを保存', exact: true });
    const restore = page.getByRole('button', { name: 'バックアップから復元', exact: true });
    await expect(primary).toBeDisabled();
    await expect(restore).toBeDisabled();
    await primary.dispatchEvent('click');
    await expect(page.getByRole('status').filter({ hasText: '保存データを確認中です' })).toBeVisible();
    await page.locator('.atk-backup-file').setInputFiles({
      name: 'synthetic-normal-backup.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(backupFile)),
    });
    await appConfirm(page, true);
    await expect(page.locator('#atkSafetyBanner')).toContainText('保存データを確認中です');
    expect(await page.evaluate(key => localStorage.getItem(key + 'BeforeRestore'), KEY)).toBeNull();
    expect(await readOriginals(page)).toEqual(ambiguous ? previous : { [KEY]: cache, [wal]: null });
    expect(await page.evaluate(() => {
      window.releaseRecoveryRead();
      return AtokoreJournal.ready;
    })).toBe(!ambiguous);
    if (ambiguous) {
      await expect(primary).toBeDisabled();
      await expect(restore).toBeDisabled();
      await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible();
      expect(await readOriginals(page)).toEqual(previous);
    } else {
      await expect(primary).toBeEnabled();
      const [file] = await Promise.all([page.waitForEvent('download'), primary.click()]);
      expect(file.suggestedFilename()).toMatch(/^atokore-backup-\d{8}\.json$/);
    }
  });
}

test('normal backup remains disabled until the journal script has loaded', async ({ page }) => {
  test.skip(!!process.env.E2E_BUNDLE, 'The standalone journal script is available only in the source build');
  const hold = await serverHold('local-journal-v51.js');
  try {
    await seed(page, previous);
    await page.goto(APP, { waitUntil: 'commit' });
    await hold.reached();
    // Everything before the held script has run: the data safety module and the backup card are there.
    await page.waitForFunction(() => typeof AtokoreDataSafety !== 'undefined' && typeof go === 'function' && !!document.getElementById('atkBackupCard'));
    if (page.context().browser().browserType().name() === 'webkit') await go(page, 'premium');
    else await page.locator('button[data-p="premium"]').click();
    if (page.context().browser().browserType().name() === 'webkit') await page.locator('#atkBackupCard').dispatchEvent('click');
    else await page.locator('#atkBackupCard').click();
    expect(await page.evaluate(() => typeof AtokoreJournal)).toBe('undefined');
    await expect(page.getByRole('button', { name: 'バックアップファイルを保存', exact: true })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'バックアップから復元', exact: true })).toBeDisabled();
    await page.evaluate(() => adj(2, 1));
    await expect(page.locator('#atkSafetyBanner')).toContainText('保存できませんでした');
    expect(await readOriginals(page)).toEqual(previous);
  } finally {
    await hold.release();
  }
  await expect(page.getByRole('button', { name: label, exact: true })).toBeVisible();
  expect(await readOriginals(page)).toEqual(previous);
});

test('inline stock controls cannot save before the data safety script loads', async ({ page }) => {
  test.skip(!!process.env.E2E_BUNDLE, 'The standalone data safety script is available only in the source build');
  const hold = await serverHold('data-safety-v19.js');
  try {
    await seed(page, previous);
    await page.goto(APP, { waitUntil: 'commit' });
    await hold.reached();
    await page.waitForFunction(() => typeof adj === 'function');
    expect(await page.evaluate(() => typeof AtokoreDataSafety)).toBe('undefined');
    await page.evaluate(() => adj(2, 1));
    expect(await readOriginals(page)).toEqual(previous);
    expect(await page.evaluate(() => items.find(item => item.id === 2).qty)).toBe(state.items[1].qty);
  } finally {
    await hold.release();
  }
  await page.waitForFunction(() => typeof AtokoreJournal !== 'undefined');
  expect(await page.evaluate(() => AtokoreJournal.ready)).toBe(false);
  expect(await readOriginals(page)).toEqual(previous);
});
