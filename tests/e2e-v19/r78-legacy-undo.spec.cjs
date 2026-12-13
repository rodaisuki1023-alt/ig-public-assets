// 第78回 (Work R77 High): "復元する前の状態に戻す" when older versions of the app share the origin. Each case opens
// unmodified older builds (E2E_LEGACY_ROOT, built from the pinned commits like the legacy CI part) next to this
// version, drives both through their real screens, and compares every authoritative store (journal state / applied /
// log, photo store, localStorage) before and after. Synthetic data only.
//
// Rule under test: an undo copy is used only when it is proven to be the copy of the restore it undoes and the
// history that goes with it is proven; otherwise the undo is refused with nothing changed (data, history, photos,
// copy, post record, log) and the sheet offers the on-device recovery file.
const { test, expect } = require('@playwright/test');
const { open, go, baseState, KEY, HISTORY, appConfirm } = require('./helpers.cjs');
const { stopRenderer, stopWebProcess } = require('./renderer-stop.cjs');

const APP = '/ig-public-assets/preview-baby-v19/';
const PHOTO_DB = 'atokorePreviewProductPhotosV19';
const OLD = ['8fe7787', 'a055ecb', '0087bda', '2fff45e', '176a938'];
const IDB_OLD = OLD.filter(v => v !== '8fe7787');            // versions whose restore commits through the journal
const fixture = { items: [{ id: 71, name: '合成初期在庫', cat: '食料品', qty: 5, unit: '個' }], buys: [], routines: [] };
const file = (name, qty, title, extra = {}) => ({ app: 'atokore', format: 2, data: { ...fixture, items: [{ ...fixture.items[0], name, qty }] },
  history: title === null ? undefined : [{ title, type: 'stock', detail: '合成データ' }], photos: [], ...extra });
const NEW_FILE = file('合成最新版在庫', 13, '最新版の復元ファイル内履歴');
const OLD_FILE = file('合成旧版在庫', 27, '旧版の復元ファイル内履歴');
const NEW_FILE_2 = file('合成最新版在庫2', 41, '最新版の2回目の履歴');

test.describe('older versions and this version restore and undo on one origin', () => {
  test.beforeAll(() => { if (!process.env.E2E_LEGACY_ROOT) throw Error('E2E_LEGACY_ROOT (pinned legacy builds) is required for this spec'); });
  test.use({ serviceWorkers: 'block' });

  async function pages(context) {
    await context.addInitScript(fx => {
      window.ATOKORE_HOUSEHOLD_CONFIG = null; window.ATOKORE_RECEIPT_EXPERIMENTAL = false;
      if (localStorage.getItem('atokorePreviewTrialV19') === null) localStorage.setItem('atokorePreviewTrialV19', JSON.stringify(fx));
    }, fixture);
    return context;
  }
  async function load(page, url) {
    page.__errors = page.__errors || [];
    if (!page.__wired) { page.__wired = true; page.on('pageerror', e => page.__errors.push(String(e))); page.on('dialog', d => d.type() === 'beforeunload' ? d.accept() : d.dismiss()); }
    await page.goto(url, { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.AtokoreDataSafety && !!window.AtokoreJournal && !!document.getElementById('atkBackupCard'));
    await page.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked?.(); });
  }
  const oldUrl = v => '/legacy-r68/' + v + '/';
  // Polls an async condition in the page (waitForFunction is not used with async predicates).
  const until = (page, fn, arg) => expect.poll(() => page.evaluate(fn, arg), { timeout: 15000 }).toBe(true);
  // Every authoritative copy, raw (read on any page of the origin).
  const raw = page => page.evaluate(async ({ KEY, HISTORY, PHOTO_DB }) => {
    const openDb = (name, up) => new Promise((ok, no) => { const r = indexedDB.open(name, 1); r.onupgradeneeded = () => up && up(r.result); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const all = (db, store) => new Promise((ok, no) => { const out = []; const c = db.transaction(store).objectStore(store).openCursor(); c.onsuccess = () => { const x = c.result; if (!x) { ok(out); return; } out.push([x.key, x.value && x.value.bytes ? Array.from(x.value.bytes) : x.value]); x.continue(); }; c.onerror = () => no(c.error); });
    const j = await openDb(KEY + ':journal-v51');
    const out = {};
    try { out.state = await all(j, 'state'); out.applied = await all(j, 'applied'); out.log = await all(j, 'log'); } finally { j.close(); }
    const p = await openDb(PHOTO_DB, db => db.createObjectStore('photos'));
    try { out.photos = await all(p, 'photos'); } finally { p.close(); }
    out.ls = Object.fromEntries(Object.keys(localStorage).filter(k => (k.startsWith(KEY) || k.startsWith(HISTORY)) && !k.startsWith(KEY + ':jsum')).sort().map(k => [k, localStorage.getItem(k)]));
    return out;
  }, { KEY, HISTORY, PHOTO_DB });
  const view = r => {
    const st = Object.fromEntries(r.state);
    const main = st.main, undo = st.undo || null, rec = st['history-v68'];
    const data = undo ? (undo.state78 || undo.data) : null;
    return { rev: main.rev, qty: main.data.items[0]?.qty, undoQty: data ? data.items[0]?.qty : null, undoOp: undo ? undo.opId : null,
      post: st.post || null, history: rec ? rec.entries.map(e => e.title) : null, legacyUndo: r.ls[KEY + 'BeforeRestore'] ?? null };
  };
  async function restoreUi(page, f) {
    await page.evaluate(() => go('premium'));
    await page.locator('#atkBackupCard').click();
    await page.locator('.atk-backup-file').setInputFiles({ name: 'synthetic.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(f)) });
    await page.locator('#atkConfirm .atk-confirm-primary').click();
    await until(page, async q => (await AtokoreJournal.readStored()).items[0]?.qty === q, (f.data || f.backup.data).items[0].qty);
    await until(page, async () => !(await AtokoreJournal.readWholeMeta?.())?.post);
  }
  async function openSheet(page) {
    await page.evaluate(() => { closeM?.(); go('premium'); });
    await page.locator('#atkBackupCard').click();
    await expect(page.locator('.atk-backup-undo, .atk-undo-unproven').first()).toBeVisible();
  }
  async function undoUi(page) {
    await openSheet(page);
    await page.locator('.atk-backup-undo').click();
    await expect(page.locator('#atkConfirm')).toBeVisible();
    const text = await page.locator('#atkConfirm').innerText();
    await appConfirm(page, true);
    await expect(page.locator('#atkSafetyBanner')).toContainText('復元前の状態に戻しました（保存を確定しました）');
    await until(page, async () => !(await AtokoreJournal.readWholeMeta()).post);
    return text;
  }
  // A refused undo: the sheet explains it, offers the recovery file, and nothing at all changes.
  async function refusedUi(page, code) {
    const before = await raw(page);
    await openSheet(page);
    await expect(page.locator('.atk-backup-undo')).toHaveCount(0);
    const note = page.locator('#atkUndoUnproven');
    await expect(note).toContainText(code);
    await expect(note).toContainText('今のデータ・操作履歴・写真・控えはそのまま残しています');
    await expect(note, 'the recovery file says it is not a restore file and holds no photos').toContainText('復元用のファイルではありません。写真は含みません');
    const save = page.locator('.atk-undo-recovery');
    const box = await save.boundingBox();
    expect(box.height).toBeGreaterThanOrEqual(44);
    // 第79回: the journal part is being read while the button is busy; a tap then writes nothing.
    await expect(save).not.toHaveAttribute('aria-busy', 'true');
    const [download] = await Promise.all([page.waitForEvent('download'), save.click()]);
    const body = JSON.parse(require('node:fs').readFileSync(await download.path(), 'utf8'));
    expect(body.app).toBe('atokore-journal-recovery');
    expect(body.journal.undoCopy).not.toBeNull();
    expect(await page.evaluate(t => { try { AtokoreDataSafety.parseBackup(t); return 'parsed'; } catch (e) { return 'refused'; } }, JSON.stringify(body))).toBe('refused');
    await expect(page.locator('.atk-undo-recovery-status')).toContainText('復旧調査用ファイルを作成しました');
    expect(await raw(page)).toEqual(before);
    return body;
  }

  // ---- A. new restore → OLD restore → new undo (Work R77 High) ------------------------------------------------
  for (const v of OLD) test(`A ${v}: new restore, old restore, new undo — history of this version is never lost`, async ({ browser }, info) => {
    const context = await pages(await browser.newContext({ ...info.project.use, serviceWorkers: 'block' }));
    try {
      const old = await context.newPage(), now = await context.newPage();
      await load(old, oldUrl(v)); await load(now, APP);
      await restoreUi(now, NEW_FILE);
      const afterNew = view(await raw(now));
      expect(afterNew).toMatchObject({ qty: 13, history: ['最新版の復元ファイル内履歴'], undoQty: 5 });
      await old.reload({ waitUntil: 'load' }); await old.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked?.(); });
      await restoreUi(old, OLD_FILE);
      await now.reload({ waitUntil: 'load' }); await now.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked(); });
      const afterOld = view(await raw(now));
      console.log('EVIDENCE A ' + v + ' ' + JSON.stringify({ afterNew, afterOld }));
      expect(afterOld.qty).toBe(27);
      if (v === '8fe7787') {
        // This version's copy (5) and the older version's localStorage copy (13) disagree: never chosen silently.
        expect(afterOld).toMatchObject({ undoQty: 5, history: ['最新版の復元ファイル内履歴'] });
        expect(JSON.parse(afterOld.legacyUndo).data.items[0].qty).toBe(13);
        const body = await refusedUi(now, '古い版の画面で別の「復元前の控え」が作られ');
        expect(body.entries.some(e => e.key === KEY + 'BeforeRestore')).toBe(true);
        expect(view(await raw(now))).toEqual(afterOld);
      } else {
        const text = await undoUi(now);
        expect(text).toContain(v === '176a938' ? '操作履歴も、退避した時点の内容（1件）に戻ります' : '操作履歴は今のまま残ります（この復元では操作履歴は変わっていません）');
        const undone = view(await raw(now));
        console.log('EVIDENCE A-undone ' + v + ' ' + JSON.stringify(undone));
        expect(undone).toMatchObject({ qty: 13, undoOp: null, post: null, history: ['最新版の復元ファイル内履歴'] });
        expect(undone.rev).toBe(afterOld.rev + 1);
        // Used once: the sheet has nothing more to undo; a reload applies nothing again.
        await now.reload({ waitUntil: 'load' }); await now.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked(); });
        expect(view(await raw(now))).toEqual(undone);
      }
      expect(now.__errors).toEqual([]);
    } finally { await context.close(); }
  });

  // ---- B. OLD restore → new undo, history states 0 / 1 / many / explicitly cleared ------------------------------
  const states = { none: [], one: ['合成の履歴1'], many: ['合成の履歴3', '合成の履歴2', '合成の履歴1'], cleared: 'clear' };
  for (const v of IDB_OLD) for (const [name, entries] of Object.entries(states)) test(`B ${v} history ${name}: old restore then new undo keeps the history of the state it returns to`, async ({ browser }, info) => {
    const context = await pages(await browser.newContext({ ...info.project.use, serviceWorkers: 'block' }));
    try {
      const now = await context.newPage(), old = await context.newPage();
      await load(now, APP);
      if (entries === 'clear') {
        await now.evaluate(() => AtokoreHistory.add('消す前の履歴', 'synthetic'));
        await expect.poll(() => now.evaluate(async () => (await AtokoreJournal.readHistory()).entries.length)).toBe(1);
        expect(await now.evaluate(() => AtokoreJournal.changeHistory(null))).toBe(true);
      } else for (const t of [...entries].reverse()) await now.evaluate(t => AtokoreJournal.changeHistory({ title: t, type: 'other' }), t);
      const expected = entries === 'clear' ? [] : entries;
      await load(old, oldUrl(v));
      await restoreUi(old, OLD_FILE);
      await now.reload({ waitUntil: 'load' }); await now.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked(); });
      const before = view(await raw(now));
      expect(before.qty).toBe(27);
      await undoUi(now);
      const after = view(await raw(now));
      console.log('EVIDENCE B ' + v + ' ' + name + ' ' + JSON.stringify({ before, after }));
      expect(after).toMatchObject({ qty: 5, undoOp: null, post: null });
      // 176a938 captured this version's history with its copy; the others never wrote it, so it is kept as it is.
      expect(after.history).toEqual(expected);
    } finally { await context.close(); }
  });

  // ---- C. a history change of this version after the old restore: the copy's history is not provable → refused ----
  for (const v of ['a055ecb', '2fff45e']) test(`C ${v}: history added after the old restore — the undo is refused and nothing changes`, async ({ browser }, info) => {
    const context = await pages(await browser.newContext({ ...info.project.use, serviceWorkers: 'block' }));
    try {
      const now = await context.newPage(), old = await context.newPage();
      await load(now, APP); await load(old, oldUrl(v));
      await restoreUi(old, OLD_FILE);
      await now.reload({ waitUntil: 'load' }); await now.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked(); });
      await now.evaluate(() => AtokoreJournal.changeHistory({ title: '復元後に追加', type: 'other' }));
      await refusedUi(now, 'この控えに対応する操作履歴を確認できないため');
      // The commit itself refuses too (a stale or scripted request cannot bypass the screen).
      const r = await now.evaluate(async () => { const c = (await AtokoreJournal.readWholeMeta()).undo; const rev = await AtokoreJournal.wholeRev();
        try { await AtokoreJournal.undoWhole({ opId: 'r78-direct', undoId: c.opId, ifRev: rev, historyProtocol: 68, expect: { basis: 'keep' }, ifHistorySeq: (await AtokoreJournal.readHistory()).seq }); return 'committed'; } catch (e) { return e.code; } });
      expect(r).toBe('history-unproven');
    } finally { await context.close(); }
  });

  // ---- D. this version's copy is invisible to older versions (they cannot consume it) ---------------------------
  for (const v of OLD) test(`D ${v}: after a restore here, the older screen offers no undo; this version still undoes once`, async ({ browser }, info) => {
    const context = await pages(await browser.newContext({ ...info.project.use, serviceWorkers: 'block' }));
    try {
      const now = await context.newPage(), old = await context.newPage();
      await load(now, APP); await load(old, oldUrl(v));
      await restoreUi(now, NEW_FILE);
      await old.reload({ waitUntil: 'load' }); await old.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked?.(); });
      const before = await raw(now);
      await old.evaluate(() => go('premium')); await old.locator('#atkBackupCard').click();
      await old.waitForTimeout(400);
      await expect(old.locator('.atk-backup-undo')).toHaveCount(0);
      expect(await raw(now)).toEqual(before);
      await undoUi(now);
      expect(view(await raw(now))).toMatchObject({ qty: 5, undoOp: null, post: null, history: [] });
    } finally { await context.close(); }
  });

  // ---- E. the copy is replaced by an older restore WHILE this version's confirmation is open ---------------------
  for (const v of ['a055ecb', '176a938']) test(`E ${v}: copy swapped during the confirmation — refused, nothing changes`, async ({ browser }, info) => {
    const context = await pages(await browser.newContext({ ...info.project.use, serviceWorkers: 'block' }));
    try {
      const now = await context.newPage(), old = await context.newPage();
      await load(now, APP); await load(old, oldUrl(v));
      await restoreUi(now, NEW_FILE);
      await openSheet(now); await now.locator('.atk-backup-undo').click();
      await expect(now.locator('#atkConfirm')).toBeVisible();
      await old.reload({ waitUntil: 'load' }); await old.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked?.(); });
      await restoreUi(old, OLD_FILE);
      const before = await raw(now);
      await appConfirm(now, true);
      await expect(now.locator('#atkSafetyBanner')).toContainText('何も変更していません');
      expect(await raw(now)).toEqual(before);
      expect(view(before)).toMatchObject({ qty: 27 });
    } finally { await context.close(); }
  });

  // ---- F. OLD undo of its own restore, then this version restores and undoes ------------------------------------
  for (const v of IDB_OLD.filter(x => x !== '176a938')) test(`F ${v}: older restore and undo, then restore and undo here`, async ({ browser }, info) => {
    const context = await pages(await browser.newContext({ ...info.project.use, serviceWorkers: 'block' }));
    try {
      const now = await context.newPage(), old = await context.newPage();
      await load(now, APP); await load(old, oldUrl(v));
      await restoreUi(old, OLD_FILE);
      await old.evaluate(() => { closeM?.(); go('premium'); }); await old.locator('#atkBackupCard').click();
      await old.locator('.atk-backup-undo').click(); await old.locator('#atkConfirm .atk-confirm-primary').click();
      await until(old, async () => (await AtokoreJournal.readStored()).items[0]?.qty === 5);
      await until(old, async () => !(await AtokoreJournal.readWholeMeta()).post);
      await now.reload({ waitUntil: 'load' }); await now.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked(); });
      const h0 = view(await raw(now)).history;
      await restoreUi(now, NEW_FILE_2);
      await undoUi(now);
      expect(view(await raw(now))).toMatchObject({ qty: 5, undoOp: null, post: null, history: h0 });
    } finally { await context.close(); }
  });

  // ---- G. this version only: history-only update and a second tab during the confirmation -------------------------
  test('G new×new: another tab adds history while the confirmation is open — refused; then undo succeeds once', async ({ browser }, info) => {
    const context = await pages(await browser.newContext({ ...info.project.use, serviceWorkers: 'block' }));
    try {
      const a = await context.newPage(), b = await context.newPage();
      await load(a, APP); await load(b, APP);
      await restoreUi(a, NEW_FILE);
      await openSheet(a); await a.locator('.atk-backup-undo').click();
      await expect(a.locator('#atkConfirm')).toBeVisible();
      await b.evaluate(() => AtokoreJournal.changeHistory({ title: '確認中の追加', type: 'other' }));
      const before = await raw(a);
      await appConfirm(a, true);
      await expect(a.locator('#atkSafetyBanner')).toContainText('確認している間に、ほかの画面などで内容が保存されたため');
      expect(await raw(a)).toEqual(before);
      await undoUi(a);
      expect(view(await raw(a))).toMatchObject({ qty: 5, undoOp: null, post: null, history: [] });
    } finally { await context.close(); }
  });

  // ---- H. forced end of the page right after the undo commit of an older copy: finished once at the next start ----
  test('H a055ecb copy: the page is killed after the undo committed — the next start finishes it once', async ({ browser }, info) => {
    const context = await pages(await browser.newContext({ ...info.project.use, serviceWorkers: 'block' }));
    try {
      const now = await context.newPage(), old = await context.newPage();
      await load(now, APP); await load(old, oldUrl('a055ecb'));
      await now.evaluate(() => AtokoreJournal.changeHistory({ title: '最新版の履歴', type: 'other' }));
      await restoreUi(old, OLD_FILE);
      await old.close();
      await now.reload({ waitUntil: 'load' }); await now.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked(); });
      // Pause the photo step of the undo (after its commit), then end the page process.
      await now.evaluate(() => { const real = window.AtokoreProductPhotos; window.AtokoreProductPhotos = { ...real, undoRestorePhotos: () => new Promise(() => {}) }; });
      await openSheet(now); await now.locator('.atk-backup-undo').click(); await appConfirm(now, true);
      await until(now, async () => (await AtokoreJournal.readWholeMeta()).post?.kind === 'undo');
      const committed = view(await raw(now));
      expect(committed).toMatchObject({ qty: 5, undoOp: null, history: ['最新版の履歴'] });
      if (info.project.name === 'webkit') await stopWebProcess(now); else await stopRenderer(now);
      const again = await context.newPage(); await load(again, APP);
      await until(again, async () => !(await AtokoreJournal.readWholeMeta()).post);
      const finished = view(await raw(again));
      expect(finished).toMatchObject({ qty: 5, undoOp: null, post: null, history: ['最新版の履歴'], rev: committed.rev });
    } finally { await context.close(); }
  });

  // ---- I. IndexedDB refuses the undo commit of an older copy: nothing changes ------------------------------------
  test('I 0087bda copy: quota at the undo commit — nothing changes, the copy stays, a retry works', async ({ browser }, info) => {
    const context = await pages(await browser.newContext({ ...info.project.use, serviceWorkers: 'block' }));
    try {
      const now = await context.newPage(), old = await context.newPage();
      await load(now, APP); await load(old, oldUrl('0087bda'));
      await restoreUi(old, OLD_FILE);
      await now.reload({ waitUntil: 'load' }); await now.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked(); });
      const before = await raw(now);
      await now.evaluate(() => { const put = IDBObjectStore.prototype.put; window.__r78put = put;
        IDBObjectStore.prototype.put = function (v, k) { if (this.transaction.db.name.endsWith(':journal-v51') && k === 'main') throw new DOMException('synthetic quota', 'QuotaExceededError'); return put.apply(this, arguments); }; });
      await openSheet(now); await now.locator('.atk-backup-undo').click(); await appConfirm(now, true);
      await expect(now.locator('#atkSafetyBanner')).toContainText('何も変更していません');
      expect(await raw(now)).toEqual(before);
      await now.evaluate(() => { IDBObjectStore.prototype.put = window.__r78put; });
      await undoUi(now);
      expect(view(await raw(now))).toMatchObject({ qty: 5, undoOp: null, post: null });
    } finally { await context.close(); }
  });

  // ---- 第79回 (統括 R79-2): whole replacements after this version's restore --------------------------------------
  // After a restore here, a replace (the family sync's server view; also when it came with an ordinary edit) or ANY
  // commit of an older version (its log cannot tell a replace from an edit) supersedes the copy: refused, nothing
  // changes. An ordinary edit of this version stays undoable (control).
  const logsAfter = (r, rev) => r.log.map(([, e]) => e).filter(e => e.rev > rev);
  for (const withEdit of [false, true]) test(`J this version's replace${withEdit ? ' with an ordinary edit' : ''} after the restore — refused, nothing changes`, async ({ browser }, info) => {
    const context = await pages(await browser.newContext({ ...info.project.use, serviceWorkers: 'block' }));
    try {
      const now = await context.newPage(); await load(now, APP);
      await restoreUi(now, NEW_FILE);
      const restored = view(await raw(now));
      // The family sync's call: a whole state computed from the current view (synthetic server state, qty 33).
      await now.evaluate(async withEdit => { const v = AtokoreJournal.view(); const d = JSON.parse(JSON.stringify(v.data)); d.items[0].qty = 33;
        AtokoreJournal.replace(d, v.rev, v.has); if (withEdit) adj(71, 1); await AtokoreJournal.flush(); }, withEdit);
      await until(now, async q => { await AtokoreJournal.flush(); return (await AtokoreJournal.readStored()).items[0]?.qty === q; }, withEdit ? 34 : 33);
      const r = await raw(now);
      const later = logsAfter(r, restored.rev);
      console.log('EVIDENCE J ' + withEdit + ' ' + JSON.stringify(later));
      expect(later.some(e => e.replace === true && e.by === 78)).toBe(true);
      if (withEdit) expect(later.some(e => e.by === 78 && e.ops.length > 0)).toBe(true);
      await refusedUi(now, '家族共有の同期や古い版の画面などで全体の置き換えが行われたため');
      await now.reload({ waitUntil: 'load' }); await now.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked(); });
      await refusedUi(now, '家族共有の同期や古い版の画面などで全体の置き換えが行われたため');
      expect(now.__errors).toEqual([]);
    } finally { await context.close(); }
  });
  for (const v of OLD) for (const kind of ['edit', 'replace+edit']) test(`K ${v} ${kind} after this version's restore — any older commit is unprovable: refused, nothing changes`, async ({ browser }, info) => {
    const context = await pages(await browser.newContext({ ...info.project.use, serviceWorkers: 'block' }));
    try {
      const now = await context.newPage(), old = await context.newPage();
      await load(now, APP); await load(old, oldUrl(v));
      await restoreUi(now, NEW_FILE);
      const restored = view(await raw(now));
      await old.reload({ waitUntil: 'load' }); await old.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked?.(); });
      await old.evaluate(async kind => {
        if (kind !== 'edit') { const w = AtokoreJournal.view(); const d = JSON.parse(JSON.stringify(w.data)); d.items[0].qty = 33; AtokoreJournal.replace(d, w.rev, w.has); }
        adj(71, 1); await AtokoreJournal.flush(); }, kind);
      await until(old, async q => { await AtokoreJournal.flush(); return (await AtokoreJournal.readStored()).items[0]?.qty === q; }, kind === 'edit' ? 14 : 34);
      await now.reload({ waitUntil: 'load' }); await now.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked(); });
      const r = await raw(now), later = logsAfter(r, restored.rev);
      console.log('EVIDENCE K ' + v + ' ' + kind + ' ' + JSON.stringify(later));
      // The older commit carries no version mark; with a replace it looks exactly like an ordinary edit.
      expect(later.length).toBeGreaterThan(0);
      expect(later.every(e => e.by === undefined && !e.replace && !e.whole && e.ops.length > 0)).toBe(true);
      await refusedUi(now, '古い版の画面で保存された変更があり、全体の置き換えかどうかを確かめられないため');
      expect(now.__errors).toEqual([]);
      // 第79回 (R79-4): the older tab is closed and the app starts again: still refused, nothing changed.
      const kept = await raw(now);
      await old.close(); await now.close();
      const again = await context.newPage(); await load(again, APP);
      expect(await raw(again)).toEqual(kept);
      await refusedUi(again, '古い版の画面で保存された変更があり、全体の置き換えかどうかを確かめられないため');
      expect(again.__errors).toEqual([]);
    } finally { await context.close(); }
  });
  // ---- 第79回 (統括 R79-4): photos and partial backups with an older version's restore in between ----------------
  // A photo of the starting product; this version restores a file whose photos are complete (one photo) or a partial
  // backup (no photos); an older version restores a file with its own photo; this version undoes the older restore.
  // The photos after the undo are exactly those before the older restore (or the undo is refused with nothing changed).
  const jpeg = n => Buffer.from([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, n]).toString('base64');
  const photoView = r => r.photos.filter(([k]) => typeof k === 'string' && k.startsWith('[')).map(([k, v]) => [k, JSON.stringify(v)]).sort();
  const seedPhoto = page => page.evaluate(async ({ PHOTO_DB, key }) => {
    const db = await new Promise((ok, no) => { const r = indexedDB.open(PHOTO_DB, 1); r.onupgradeneeded = () => r.result.createObjectStore('photos'); r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    await new Promise((ok, no) => { const tx = db.transaction('photos', 'readwrite'); tx.objectStore('photos').put({ bytes: new Uint8Array([255, 216, 255, 224, 0, 16, 74, 70, 73, 70, 0, 1, 0]) }, key); tx.oncomplete = ok; tx.onerror = () => no(tx.error); });
    db.close();
  }, { PHOTO_DB, key: JSON.stringify(['71', '合成初期在庫', '個']) });
  const NEW_DATA = NEW_FILE.data;
  const newFiles = {
    complete: { app: 'atokore', format: 3, photoCompleteness: 'complete', photoCount: 1, data: NEW_DATA, history: NEW_FILE.history,
      photos: [{ id: '71', name: '合成最新版在庫', unit: '個', jpeg: jpeg(1) }] },
    partial: { app: 'atokore-partial-backup', format: 3, photoCompleteness: 'partial',
      backup: { app: 'atokore', format: 3, data: NEW_DATA, history: NEW_FILE.history, photos: [] } },
  };
  const OLD_PHOTO_FILE = { ...OLD_FILE, photos: [{ id: '71', name: '合成旧版在庫', unit: '個', jpeg: jpeg(2) }] };
  for (const v of IDB_OLD) for (const kind of ['complete', 'partial']) test(`N ${v} ${kind}: new restore, older restore with a photo, new undo — the photos are those before the older restore`, async ({ browser }, info) => {
    const context = await pages(await browser.newContext({ ...info.project.use, serviceWorkers: 'block' }));
    try {
      const old = await context.newPage(), now = await context.newPage();
      await load(old, oldUrl(v)); await load(now, APP);
      await seedPhoto(now);
      const start = photoView(await raw(now));
      await restoreUi(now, newFiles[kind]);
      const afterNew = await raw(now);
      await old.reload({ waitUntil: 'load' }); await old.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked?.(); });
      await restoreUi(old, OLD_PHOTO_FILE);
      await now.reload({ waitUntil: 'load' }); await now.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked(); });
      const afterOld = await raw(now);
      console.log('EVIDENCE N ' + v + ' ' + kind + ' ' + JSON.stringify({ start, afterNew: photoView(afterNew), afterOld: photoView(afterOld), undo: view(afterOld) }));
      expect(view(afterOld).qty).toBe(27);
      await openSheet(now);
      if (await now.locator('.atk-backup-undo').count()) {
        await undoUi(now);
        const undone = await raw(now);
        console.log('EVIDENCE N-undone ' + v + ' ' + kind + ' ' + JSON.stringify({ photos: photoView(undone), view: view(undone) }));
        expect(view(undone)).toMatchObject({ qty: 13, undoOp: null, post: null });
        expect(photoView(undone)).toEqual(photoView(afterNew));
        await now.reload({ waitUntil: 'load' }); await now.evaluate(async () => { await AtokoreJournal.ready; await AtokoreDataSafety.startChecked(); });
        expect(await raw(now)).toEqual(undone);
      } else {
        await now.evaluate(() => closeM?.());
        await refusedUi(now, '');
        expect(await raw(now)).toEqual(afterOld);
      }
      expect(now.__errors).toEqual([]);
    } finally { await context.close(); }
  });

  test('L control: an ordinary edit of this version after the restore — the undo is offered and works once', async ({ browser }, info) => {
    const context = await pages(await browser.newContext({ ...info.project.use, serviceWorkers: 'block' }));
    try {
      const now = await context.newPage(); await load(now, APP);
      await restoreUi(now, NEW_FILE);
      await now.evaluate(() => adj(71, 1));
      await until(now, async () => { await AtokoreJournal.flush(); return (await AtokoreJournal.readStored()).items[0]?.qty === 14; });
      expect(view(await raw(now)).qty).toBe(14);
      await undoUi(now);
      expect(view(await raw(now))).toMatchObject({ qty: 5, undoOp: null, post: null, history: [] });
    } finally { await context.close(); }
  });
});
