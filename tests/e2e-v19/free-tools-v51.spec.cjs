// v51 第14回: the isolated drafts in a real browser — free SEO tools (packing list to print, diaper days and
// order date) and the demand validation mocks (明日の保育園準備, 補充のお知らせ, 14-day record).
// Each page must work at 320-430px with 44px targets, keep everything on the phone and send nothing.
const { test, expect } = require('@playwright/test');
const BASE = '/drafts/';
const PACK = BASE + 'atokore-tools-v51/hoikuen-mochimono/', DIAPER = BASE + 'atokore-tools-v51/omutsu-nokori/';
const OUTING = BASE + 'atokore-tools-v51/odekake-mochimono/';   // 第29回
const MILK = BASE + 'atokore-tools-v51/milk-nokori/', SIBLINGS = BASE + 'atokore-tools-v51/kyoudai-junbi/';   // 第32回
const VAL = BASE + 'atokore-validation-v51/';

async function visit(page, url) {
  page.__errors = []; page.__foreign = [];
  page.on('pageerror', e => page.__errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') page.__errors.push(m.text()); });
  page.on('request', r => { const u = new URL(r.url()); if (u.origin !== new URL(page.url() === 'about:blank' ? r.url() : page.url()).origin) page.__foreign.push(r.url()); });
  await page.goto(url);
}
// No sideways scrolling; every visible control is at least 44px high (and buttons 44px wide).
const layout = page => page.evaluate(() => ({
  overflow: document.documentElement.scrollWidth - innerWidth,
  small: [...document.querySelectorAll('button, input:not([type=checkbox]):not([type=radio]), select')].filter(e => {
    const r = e.getBoundingClientRect(); if (!r.width || !r.height || getComputedStyle(e).visibility === 'hidden') return false;
    return r.height < 43.5 || (e.tagName === 'BUTTON' && r.width < 43.5);
  }).map(e => e.textContent || e.getAttribute('aria-label') || e.id),
}));

for (const width of [320, 393, 430]) {
  test(`free tools and mocks fit ${width}px with 44px targets`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    for (const url of [PACK, DIAPER, OUTING, MILK, SIBLINGS, VAL, VAL + 'junbi/', VAL + 'hoju/']) {
      await visit(page, url);
      if (url === VAL + 'junbi/' || url === VAL + 'hoju/') await page.getByRole('button', { name: '例で試す' }).click();   // 第32回: exact (kyoudai-junbi/ also ends with junbi/)
      expect(await layout(page), url).toEqual({ overflow: 0, small: [] });
    }
  });
}

test('packing list: example list, an item for every day, a second child, an event, the day and week lists, saved on the phone', async ({ page }) => {
  await visit(page, PACK);
  const first = await page.locator('#outDate').inputValue();
  const weekday = await page.evaluate(d => new Date(d + 'T00:00:00Z').getUTCDay(), first);
  expect(weekday).toBeGreaterThanOrEqual(1); expect(weekday).toBeLessThanOrEqual(5);
  await expect(page.locator('#dayItems li', { hasText: 'おむつ' })).toContainText('例');
  await page.fill('#dayNew', '水筒'); await page.click('#dayAdd');
  await page.fill('#dayNew', '水筒'); await page.click('#dayAdd');
  await expect(page.locator('#dayStatus')).toContainText('もう入っています');
  await expect(page.locator('#dayOut')).toContainText('水筒');
  await page.fill('#kidName', '下の子'); await page.click('#kidAdd');
  await expect(page.locator('#kidTabs [role=tab]')).toHaveCount(2);
  await expect(page.locator('#dayItems')).toContainText('水筒');                 // copied from the first child
  // An event for the second child on the shown date adds rows for that child only.
  await page.fill('#evDate', first); await page.getByRole('button', { name: '例：プール' }).click(); await page.click('#evAdd');
  const lists = page.locator('#dayOut ul.items');
  await expect(lists.nth(1)).toContainText('水着'); await expect(lists.nth(0)).not.toContainText('水着');
  await expect(lists.nth(1).locator('li', { hasText: '水着' })).toContainText('プール');
  await expect(page.locator('#weekOut table')).toHaveCount(2);
  // Printing the day hides the editors and the week table; printing the week hides the day list.
  await page.evaluate(() => { window.print = () => {}; });
  await page.click('#printDay'); await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#tableSection')).toBeHidden(); await expect(page.locator('#dayItems')).toBeHidden(); await expect(page.locator('#dayOut')).toBeVisible();
  await page.evaluate(() => { document.body.dataset.print = 'week'; });
  await expect(page.locator('#daySection')).toBeHidden(); await expect(page.locator('#weekOut')).toBeVisible();
  await page.emulateMedia({ media: 'screen' });
  await page.click('#copyDay'); await expect(page.locator('#dayStatus')).toContainText(/コピー/);
  await page.reload();
  await expect(page.locator('#kidTabs [role=tab]')).toHaveCount(2);
  await expect(page.locator('#evList')).toContainText('プール');
  expect(page.__errors).toEqual([]); expect(page.__foreign).toEqual([]);
});

test('packing list: an unreadable save is never overwritten', async ({ page }) => {
  await page.addInitScript(() => { if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1'); localStorage.setItem('atokoreToolsDaycareV2', '{"v":9}'); } });
  await visit(page, PACK);
  await expect(page.locator('#dayStatus')).toContainText('保存しません');
  await page.fill('#dayNew', '水筒'); await page.click('#dayAdd');
  expect(await page.evaluate(() => localStorage.getItem('atokoreToolsDaycareV2'))).toBe('{"v":9}');
});

test('diaper days: total, days left, order date; same day and late cases; input errors explained', async ({ page }) => {
  await visit(page, DIAPER);
  await page.click('#go'); await expect(page.locator('#out')).toContainText('袋の数');
  await page.fill('#bags', '2'); await page.fill('#perBag', '60'); await page.fill('#loose', '10'); await page.fill('#perDay', '6');
  await page.click('#go');
  await expect(page.locator('#out')).toContainText('あと約21日'); await expect(page.locator('#out')).toContainText('合計130枚');
  await expect(page.locator('#out')).toContainText('届くまでの日数');
  await page.fill('#lead', '2'); await page.fill('#spare', '2'); await page.click('#go');
  const expected = await page.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 17); return (d.getMonth() + 1) + '月' + d.getDate() + '日までに注文'; });
  await expect(page.locator('#out')).toContainText(expected);
  await page.fill('#lead', '19'); await page.click('#go'); await expect(page.locator('#out')).toContainText('今日が注文の目安日');
  await page.fill('#lead', '30'); await page.click('#go'); await expect(page.locator('#out')).toContainText('目安日を過ぎています');
  await page.fill('#lead', '1.5'); await page.click('#go'); await expect(page.locator('#out')).toContainText('0〜60の整数');
  expect(page.__errors).toEqual([]); expect(page.__foreign).toEqual([]);
});

test('tomorrow\'s preparation mock: next school day, shortage only added on a tap, reads the list tool read-only', async ({ page }) => {
  await visit(page, PACK);                                         // the free tool's list on this phone
  await page.fill('#dayNew', '水筒'); await page.click('#dayAdd');
  const tool = await page.evaluate(() => localStorage.getItem('atokoreToolsDaycareV2'));
  await visit(page, VAL + 'junbi/');
  await expect(page.locator('#sum')).toContainText('まず下の');
  await page.getByRole('button', { name: '持ち物リストのツールから読み込む' }).click();
  await expect(page.locator('#sum')).toContainText('水筒');
  expect(await page.evaluate(() => localStorage.getItem('atokoreToolsDaycareV2'))).toBe(tool);
  await page.getByRole('button', { name: '例で試す' }).click();
  await expect(page.locator('#sum')).toContainText('おむつ：明日 5枚 使う予定／今 3枚');
  await expect(page.locator('#buyList')).toContainText('まだありません');      // nothing added by itself
  await page.getByRole('button', { name: '2枚を買い物候補に入れる' }).click();
  await expect(page.locator('#buyList')).toContainText('おむつ 2枚');
  await expect(page.locator('#sum')).toContainText('買い物候補に入っています');
  await expect(page.locator('#sum')).toContainText('おしりふき：明日 2パック 使う予定／今 0パック');   // both children's wipes
  // An unknown amount is asked about, never guessed.
  await page.getByLabel('おしりふきの今ある数').fill(''); await page.getByLabel('おしりふきの今ある数').blur();
  await expect(page.locator('#sum')).toContainText('今ある数が分からない物が1件');
  // A tick is kept for that date only; the page counts its openings for the 14-day record.
  await page.locator('#sum input[type=checkbox]').first().check(); await page.reload();
  await expect(page.locator('#sum input[type=checkbox]').first()).toBeChecked();
  const rec = await page.evaluate(() => JSON.parse(localStorage.getItem('atokoreValidationV2')));
  expect(Object.values(rec.days)[0]).toMatchObject({ junbi: 2, added: 1 });
  expect(page.__errors).toEqual([]); expect(page.__foreign).toEqual([]);
});

test('refill reminder mock: reason shown, unknown amount asks to check, snooze / add / off quiet it; no real notification', async ({ page }) => {
  await page.addInitScript(() => { window.__notified = 0; window.Notification = function () { window.__notified++; }; });
  await visit(page, VAL + 'hoju/');
  await page.getByRole('button', { name: '例で試す' }).click();
  const cards = page.locator('#cards .card');
  await expect(cards).toHaveCount(2);
  await expect(cards.nth(0)).toContainText('おしりふき：あと約2日'); await expect(cards.nth(0)).toContainText('届くまで2日＋余裕1日＝3日以内');
  await expect(cards.nth(1)).toContainText('粉ミルク：残りを確認してください');
  await cards.nth(0).getByRole('button', { name: '明日もう一度' }).click();
  await expect(page.locator('#cards')).toContainText('にもう一度');
  await expect(page.locator('#cards .card.notify')).toHaveCount(0);
  // Changing the amount clears the snooze; then the item goes on the list and stays quiet.
  await page.getByLabel('おしりふきの今ある量').fill('0'); await page.getByLabel('おしりふきの今ある量').blur();
  await page.locator('#cards .card.notify').getByRole('button', { name: '買い物候補に入れる' }).click();
  await expect(page.locator('#buyList')).toContainText('おしりふき'); await expect(page.locator('#cards')).toContainText('買い物候補に入れ済み');
  await page.getByLabel('粉ミルクの今ある量').fill('300'); await page.getByLabel('粉ミルクの今ある量').blur();
  await page.getByLabel('粉ミルクの1日に使う量').fill('100'); await page.getByLabel('粉ミルクの1日に使う量').blur();
  await expect(page.locator('#cards .card.notify')).toContainText('粉ミルク：あと約3日');
  await page.locator('#cards .card.notify').getByRole('button', { name: 'この物は知らせない' }).click();
  await expect(page.locator('#cards')).toContainText('今日のお知らせはありません');
  expect(await page.evaluate(() => window.__notified)).toBe(0);
  expect(page.__errors).toEqual([]); expect(page.__foreign).toEqual([]);
});

test('14-day record: explicit start on day 0, days 1-14 with no carried-over answers, blank time cleared, stop and erase need two presses', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-01T21:00:00+09:00'));
  await visit(page, VAL);
  await expect(page.locator('#dayInfo')).toContainText('まだ始めていません');
  await expect(page.locator('#todaySection')).toBeHidden();
  await page.click('#begin'); await expect(page.locator('#preMsg')).toContainText('3つに答えて');
  await page.getByLabel('紙・メモに書いている').check(); await page.locator('input[name=preForgot][value="1〜2回"]').check(); await page.locator('input[name=preMissed][value="0回"]').check();
  await page.fill('#preMinutes', '15'); await page.click('#begin');
  await expect(page.locator('#dayInfo')).toContainText('今日が0日目（2026-12-01）');
  await expect(page.locator('#preSection')).toBeHidden(); await expect(page.locator('#todaySection')).toBeHidden();
  // Day 1: answer, then the next day starts with nothing selected.
  await page.clock.setFixedTime(new Date('2026-12-02T21:00:00+09:00')); await page.reload();
  await expect(page.locator('#dayInfo')).toContainText('1日目／14日（いつもどおりの週）');
  await page.locator('input[name=forgot][value="なし"]').check(); await page.fill('#minutes', '12'); await page.getByLabel('使わなかった').check();
  await page.click('#saveDay'); await expect(page.locator('#dayMsg')).toHaveText('保存しました。');
  await page.fill('#minutes', ''); await page.click('#saveDay');                     // a cleared time is "no answer"
  await expect(page.locator('#preview')).toContainText('1日目 2026-12-02 / 準備画面:0回 / 補充画面:0回 / 買い物候補へ:0件 / 忘れ物:なし / 買い忘れ:未回答 / 準備の分:未回答');
  await page.clock.setFixedTime(new Date('2026-12-10T21:00:00+09:00'));
  await visit(page, VAL + 'hoju/'); await visit(page, VAL);                          // day 9 (the mock week): one opening
  await expect(page.locator('#dayInfo')).toContainText('9日目／14日（模擬画面を使う週）');
  expect(await page.locator('input[name=forgot]:checked').count()).toBe(0);
  await page.locator('input[name=forgot][value="登園なし"]').check(); await page.click('#saveDay');
  await expect(page.locator('#preview')).toContainText('事前:今の準備=紙 / 準備の分=15 / 直近2週の忘れ物=1〜2回 / 直近2週の買い忘れ=0回');
  await expect(page.locator('#preview')).toContainText('1〜7日目（いつもどおり）: 経過7日中 回答1日・未回答6日・登園なし0日');
  await expect(page.locator('#preview')).toContainText('8〜14日目（模擬画面）: 経過2日中 回答1日・未回答1日・登園なし1日 / 準備画面を使った日0日（0回） / 補充画面を使った日1日（1回）');
  await expect(page.locator('#finalSection')).toBeHidden();
  await page.clock.setFixedTime(new Date('2026-12-15T21:00:00+09:00')); await page.reload();
  await expect(page.locator('#finalSection')).toBeVisible();
  await page.click('#saveFinal'); await expect(page.locator('#finalMsg')).toContainText('4つの質問');
  // 第30回: three separate price questions; all must be answered (分からない is an answer) and each is kept apart.
  await page.getByLabel('補充のお知らせ').check(); await expect(page.locator('#priceText')).toContainText('税込の想定');
  for (const n of ['p330', 'y3300', 'p398']) await expect(page.locator(`input[name=${n}]`)).toHaveCount(3);
  await page.locator('input[name=p330][value="使う"]').check(); await page.click('#saveFinal');
  await expect(page.locator('#finalMsg')).toContainText('4つの質問');
  await page.locator('input[name=y3300][value="分からない"]').check(); await page.locator('input[name=p398][value="使わない"]').check(); await page.click('#saveFinal');
  await expect(page.locator('#preview')).toContainText('最終:続けたい機能=補充 / 月330円=使う / 年3300円=分からない / 月398円=使わない');
  // 第32回: the saved date of the answer and the export date are in the record, so the totals can check them.
  await expect(page.locator('#preview')).toContainText('月398円=使わない / 回答日=2026-12-15 / 理由=');
  await expect(page.locator('#preview')).toContainText('今日:14日目 / 出力日:2026-12-15');
  await page.reload(); await expect(page.locator('input[name=y3300][value="分からない"]')).toBeChecked();
  await page.selectOption('#stopReason', '忙しい');
  await page.click('#stop'); await expect(page.locator('#outMsg')).toContainText('もう一度押して');
  await page.click('#stop'); await expect(page.locator('#dayInfo')).toContainText('14日目に途中でやめました');
  await expect(page.locator('#todaySection')).toBeHidden(); await expect(page.locator('#preview')).toContainText('途中でやめた:14日目（忙しい）');
  await page.click('#erase'); await expect(page.locator('#outMsg')).toContainText('もう一度押して');
  expect(await page.evaluate(() => localStorage.getItem('atokoreValidationV2'))).not.toBeNull();
  await page.click('#erase'); await expect(page.locator('#outMsg')).toHaveText('消しました。');
  expect(await page.evaluate(() => localStorage.getItem('atokoreValidationV2'))).toBeNull();
  expect(page.__errors).toEqual([]); expect(page.__foreign).toEqual([]);
});

test('packing list on a weekend: the day list and the week table show the coming week', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-28T10:00:00+09:00'));        // a Saturday
  await visit(page, PACK);
  await expect(page.locator('#outDate')).toHaveValue('2026-11-30');
  await expect(page.locator('#wkLabel')).toHaveText('11/30からの週');
  await page.clock.setFixedTime(new Date('2026-12-02T10:00:00+09:00'));        // a Wednesday: its own week
  await page.reload();
  await expect(page.locator('#wkLabel')).toHaveText('11/30からの週');
  await expect(page.locator('#outDate')).toHaveValue('2026-12-03');
});

test('outing checklist (第29回): age examples marked 例, own rows survive an age change and a reload, checks, copy; nothing sent', async ({ page }) => {
  // 第31回: WebKit has no clipboard permission to grant, so the copied text is recorded by a stand-in for
  // navigator.clipboard.writeText (installed before the page loads) and checked the same way in every browser.
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { window.__copied = String(t); } } }));
  await page.setViewportSize({ width: 393, height: 852 });
  await visit(page, OUTING);
  await expect(page.locator('#items li')).toHaveCount(1);
  await page.getByRole('button', { name: '0〜5か月' }).click();
  await expect(page.getByRole('button', { name: '0〜5か月' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#items')).toContainText('マイナ保険証または資格確認書');
  expect(await page.locator('#items li').count()).toBe(await page.locator('#items .example').count());
  await page.fill('#newItem', '日焼け止め'); await page.press('#newItem', 'Enter');
  await expect(page.locator('#status')).toContainText('1件追加しました');
  await page.getByRole('checkbox', { name: '日焼け止め' }).check();
  await expect(page.locator('#count')).toHaveText(/^1\/\d+$/);
  await page.getByRole('button', { name: '3歳〜' }).click();
  await expect(page.locator('#items')).not.toContainText('おしりふき');
  await page.reload();
  await expect(page.getByRole('checkbox', { name: '日焼け止め' })).toBeChecked();
  await expect(page.getByRole('button', { name: '3歳〜' })).toHaveAttribute('aria-pressed', 'true');
  await page.click('#copy');
  await expect(page.locator('#status')).toContainText('コピーしました');
  const text = await page.evaluate(() => window.__copied);
  expect(text.split('\n')[0]).toBe('お出かけの持ち物（3歳〜）'); expect(text).toContain('☑ 日焼け止め');
  await page.getByRole('button', { name: '日焼け止めを削除' }).click();
  await expect(page.locator('#items')).not.toContainText('日焼け止め');
  expect(await layout(page)).toEqual({ overflow: 0, small: [] });
  expect(page.__errors).toEqual([]); expect(page.__foreign).toEqual([]);
});

test('outing checklist: an unreadable save is never overwritten', async ({ page }) => {
  await visit(page, OUTING);
  await page.evaluate(() => localStorage.setItem('atokoreToolsOutingV1', '{"v":9}'));
  await page.reload();
  await expect(page.locator('#status')).toContainText('読めない');
  await page.getByRole('button', { name: '1〜2歳' }).click();
  expect(await page.evaluate(() => localStorage.getItem('atokoreToolsOutingV1'))).toBe('{"v":9}');
});
test('diaper days (第31回): bags for a month from the same daily use and bag size; errors explained', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await visit(page, DIAPER);
  await page.click('#goMonth'); await expect(page.locator('#outMonth')).toHaveClass(/error/);
  await page.fill('#perDay', '6.5'); await page.fill('#perBag', '60'); await page.fill('#mDays', '31'); await page.click('#goMonth');
  await expect(page.locator('#outMonth')).toHaveText('4袋（202枚・31日分）');
  await page.fill('#mDays', '40'); await page.click('#goMonth'); await expect(page.locator('#outMonth')).toContainText('28〜31');
  expect(await layout(page)).toEqual({ overflow: 0, small: [] });
  expect(page.__errors).toEqual([]); expect(page.__foreign).toEqual([]);
});

test('milk (第32回): days left, order date and cans for a month from the family\'s own amounts; no amount is suggested; nothing sent', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { window.__copied = String(t); } } }));
  await page.clock.setFixedTime(new Date('2026-11-20T10:00:00+09:00'));   // day shown without a leading zero (12月9日)
  await visit(page, MILK);
  await page.click('#go'); await expect(page.locator('#out')).toHaveClass(/error/);
  await page.fill('#cans', '2'); await page.fill('#canGrams', '800'); await page.fill('#opened', '300'); await page.fill('#perFeed', '20'); await page.fill('#feeds', '5');
  await page.click('#go');
  await expect(page.locator('#out')).toContainText('あと約19日（12月9日ごろまで）'); await expect(page.locator('#out')).toContainText('30日分は3,000g＝約4缶');
  await page.fill('#lead', '2'); await page.fill('#spare', '1'); await page.click('#go'); await expect(page.locator('#out')).toContainText('までに注文すると間に合う目安です');
  await page.fill('#lead', '25'); await page.click('#go'); await expect(page.locator('#out')).toContainText('目安日を過ぎています');
  await page.click('#copy'); expect(await page.evaluate(() => window.__copied)).toMatch(/^粉ミルク：手元1900g、あと約19日/);
  expect(await layout(page)).toEqual({ overflow: 0, small: [] }); expect(page.__errors).toEqual([]); expect(page.__foreign).toEqual([]);
});

test('siblings (第32回): per-child and shared items, home count, short vs check, a third child, saved on the phone, copy', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { window.__copied = String(t); } } }));
  await visit(page, SIBLINGS);
  await expect(page.locator('#out')).toContainText('■ 家にある数を確認');
  await expect(page.locator('#items .example')).toHaveCount(5);
  await page.getByLabel('おむつ：家にある数').fill('3'); await page.getByLabel('おむつ：家にある数').press('Tab');
  await expect(page.locator('#out')).toContainText('□ おむつ あと2（必要5・家に3）');
  await page.fill('#kidName', '真ん中'); await page.click('#kidAdd');
  await expect(page.locator('#kids b')).toHaveCount(3);
  await page.getByRole('button', { name: 'おしりふき：共用（押すと一人ずつ）' }).click();
  await expect(page.getByRole('button', { name: 'おしりふき：一人ずつ（押すと共用）' })).toBeVisible();
  await page.fill('#newItem', '水筒'); await page.press('#newItem', 'Enter'); await expect(page.locator('#msg')).toContainText('水筒を追加しました');
  await page.reload();
  await expect(page.locator('#kids b')).toHaveCount(3); await expect(page.locator('#items')).toContainText('水筒');
  await page.click('#copy'); expect(await page.evaluate(() => window.__copied)).toMatch(/^きょうだいの持ち物（上の子・下の子・真ん中）/);
  await page.getByRole('button', { name: '上の子を外す' }).click();   // 3 -> 2: the two left cannot be removed (at least two)
  await expect(page.getByRole('button', { name: '下の子を外す' })).toBeDisabled(); await expect(page.getByRole('button', { name: '真ん中を外す' })).toBeDisabled();
  await expect(page.locator('#out')).toContainText('きょうだいの持ち物（下の子・真ん中）');
  expect(await layout(page)).toEqual({ overflow: 0, small: [] }); expect(page.__errors).toEqual([]); expect(page.__foreign).toEqual([]);
});

test('siblings: an unreadable save is never overwritten', async ({ page }) => {
  await visit(page, SIBLINGS);
  await page.evaluate(() => localStorage.setItem('atokoreToolsSiblingsV1', '{"v":7}'));
  await page.reload(); await expect(page.locator('#msg')).toContainText('読めない');
  await page.fill('#newItem', '帽子'); await page.click('#addItem');
  expect(await page.evaluate(() => localStorage.getItem('atokoreToolsSiblingsV1'))).toBe('{"v":7}');
});

// ---- 第35回: Work / Muse round 34 findings ----
const stubClipboard = page => page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async t => { window.__copied = String(t); } } }));

test('diaper (第35回): the numbers are kept on the phone with the saved time, 0 differs from blank, no old result is shown, clear needs two presses', async ({ page }) => {
  await page.setViewportSize({ width: 393, height: 852 });
  await page.clock.setFixedTime(new Date('2026-12-01T09:05:00+09:00'));
  await visit(page, DIAPER);
  await page.fill('#bags', '2'); await page.fill('#perBag', '60'); await page.fill('#loose', '0'); await page.fill('#perDay', '6'); await page.click('#go');
  await expect(page.locator('#out')).toContainText('あと約20日');
  await page.clock.setFixedTime(new Date('2026-12-03T10:00:00+09:00')); await page.reload();   // same date in JST and UTC (the tools use the phone's date)
  for (const [id, v] of [['bags', '2'], ['perBag', '60'], ['loose', '0'], ['perDay', '6'], ['lead', '']]) await expect(page.locator('#' + id)).toHaveValue(v);
  await expect(page.locator('#saveNote')).toContainText('保存：12月1日 9:05'); await expect(page.locator('#saveNote')).toContainText('今の量に直してから');
  await expect(page.locator('#out')).toBeEmpty();                                      // an old result is never shown as today's
  await page.click('#go'); await expect(page.locator('#out')).toContainText('あと約20日（12月23日ごろまで）');   // same input, today's date
  await page.click('#clear'); await expect(page.locator('#clear')).toHaveText('もう一度押すと消します');
  expect(await page.evaluate(() => localStorage.getItem('atokoreToolsDiaperV1'))).not.toBeNull();
  await page.click('#clear'); await expect(page.locator('#saveNote')).toContainText('入力を消しました');
  expect(await page.evaluate(() => localStorage.getItem('atokoreToolsDiaperV1'))).toBeNull();
  await expect(page.locator('#bags')).toHaveValue(''); await expect(page.locator('#mDays')).toHaveValue('30');
  expect(page.__errors).toEqual([]); expect(page.__foreign).toEqual([]);
});

test('diaper / milk (第35回): an unreadable save is never overwritten; a storage that refuses still lets the calculation work', async ({ page }) => {
  await visit(page, DIAPER);
  await page.evaluate(() => localStorage.setItem('atokoreToolsDiaperV1', '{"v":9}'));
  await page.reload(); await expect(page.locator('#saveNote')).toContainText('読めないため');
  await page.fill('#bags', '1'); await page.fill('#perBag', '30'); await page.fill('#perDay', '5'); await page.click('#go');
  await expect(page.locator('#out')).toContainText('あと約6日');
  expect(await page.evaluate(() => localStorage.getItem('atokoreToolsDiaperV1'))).toBe('{"v":9}');
  await page.addInitScript(() => { Storage.prototype.setItem = function () { throw new Error('QuotaExceededError'); }; });
  await visit(page, MILK);
  await page.fill('#cans', '1'); await page.fill('#canGrams', '800'); await page.fill('#perFeed', '20'); await page.fill('#feeds', '5'); await page.click('#go');
  await expect(page.locator('#out')).toContainText('あと約8日'); await expect(page.locator('#saveNote')).toContainText('保存できませんでした');
});

test('milk (第35回): restored after a reload with the saved time; the reset clears it; still no amount is suggested', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-01T20:30:00+09:00'));
  await visit(page, MILK);
  await page.fill('#cans', '2'); await page.fill('#canGrams', '800'); await page.fill('#opened', '300'); await page.fill('#perFeed', '20'); await page.fill('#feeds', '5'); await page.click('#go');
  await page.reload();
  await expect(page.locator('#opened')).toHaveValue('300'); await expect(page.locator('#saveNote')).toContainText('保存：12月1日 20:30');
  await page.click('#go'); await expect(page.locator('#out')).toContainText('あと約19日');
  await page.click('#clear'); await page.click('#clear'); await expect(page.locator('#cans')).toHaveValue('');
  await expect(page.locator('main')).not.toContainText(/飲ませる量は|ml\/kg/);
});

test('diaper (第35回): print shows the conditions, the result and the working, without the buttons', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-01T09:00:00+09:00'));
  await page.addInitScript(() => { window.print = () => { window.__printed = (window.__printed | 0) + 1; }; });
  await visit(page, DIAPER);
  await page.fill('#bags', '2'); await page.fill('#perBag', '60'); await page.fill('#perDay', '6'); await page.fill('#lead', '2'); await page.click('#go');
  await page.click('#print'); expect(await page.evaluate(() => window.__printed)).toBe(1);
  await expect(page.locator('#printDate')).toContainText('計算日：2026-12-01');
  await page.emulateMedia({ media: 'print' });
  await expect(page.locator('#go')).toBeHidden(); await expect(page.locator('nav.more')).toBeHidden(); await expect(page.locator('.cta')).toBeHidden();
  await expect(page.locator('#out')).toBeVisible(); await expect(page.locator('#printDate')).toBeVisible();
  await expect(page.locator('.formula')).toBeVisible(); await expect(page.locator('#bags')).toBeVisible();
  await page.emulateMedia({ media: 'screen' }); await expect(page.locator('#printDate')).toBeHidden();
});

test('tap targets (第35回): every link, button and check row on the 5 tools is at least 44px; a whole nursery row ticks its box', async ({ page }) => {
  const small = () => page.evaluate(() => [...document.querySelectorAll('a[href], button, input')].map(e => (e.type === 'checkbox' || e.type === 'radio') ? (e.closest('label') || e) : e)
    .filter(e => { const r = e.getBoundingClientRect(); return r.width && r.height && getComputedStyle(e).visibility !== 'hidden' && (r.height < 43.5 || ((['A', 'BUTTON', 'LABEL'].includes(e.tagName) || e.type === 'checkbox') && r.width < 43.5)); })
    .map(e => e.tagName + ' ' + (e.getAttribute('aria-label') || e.textContent || '').trim().slice(0, 20)));
  for (const width of [320, 375, 393, 430]) {
    await page.setViewportSize({ width, height: 800 });
    for (const url of [PACK, OUTING, DIAPER, MILK, SIBLINGS]) {
      await visit(page, url);
      if (url === OUTING) await page.getByRole('button', { name: '1〜2歳' }).click();
      expect(await small(), url + ' @' + width).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), url + ' @' + width).toBe(0);
      // 第36回: an inline link's box depends on its font's height. Re-check in a font whose height is 1em (IPA Gothic is in the
      // CI image), which is where a fixed padding first fell to 40px; a machine with only taller fonts would not see it.
      await page.addStyleTag({ content: 'body{font-family:"IPAGothic","IPAPGothic",sans-serif!important}' });
      expect(await small(), url + ' @' + width + ' in a 1em font').toEqual([]);
    }
  }
  await visit(page, PACK);
  const box = page.getByRole('checkbox', { name: 'おむつを準備済みにする' });
  await page.locator('#dayOut label.check', { hasText: 'おむつ' }).locator('.name').click();
  await expect(box).toBeChecked();
});

test('14-day record (第35回): the page follows the JST date while open — day 13 to 14 shows the final questions; typed answers are kept', async ({ page }) => {
  await page.clock.install({ time: new Date('2026-12-01T10:00:00+09:00') });
  await visit(page, VAL);
  await page.getByLabel('紙・メモに書いている').check(); await page.locator('input[name=preForgot][value="1〜2回"]').check(); await page.locator('input[name=preMissed][value="0回"]').check(); await page.click('#begin');
  await page.clock.setSystemTime(new Date('2026-12-14T23:59:30+09:00')); await page.reload();
  await expect(page.locator('#dayInfo')).toContainText('13日目／14日'); await expect(page.locator('#finalSection')).toBeHidden();
  await page.fill('#minutes', '9');                                                  // typed, not saved
  await page.clock.runFor(60_000);                                                   // past 00:00 JST, page left open
  await expect(page.locator('#dayInfo')).toContainText('14日目／14日');
  await expect(page.locator('#finalSection')).toBeVisible();
  await expect(page.locator('#minutes')).toHaveValue('9');                           // not wiped
  await expect(page.locator('#dayMsg')).toContainText('日付が変わりました（今日は14日目です）');
  await page.click('#saveDay'); await expect(page.locator('#preview')).toContainText('14日目 2026-12-15');
  // Day 14 -> the period ends while the page is in the background, then comes back.
  await page.clock.runFor(24 * 3600_000);
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(page.locator('#dayInfo')).toContainText('14日間が終わりました');
  expect(page.__errors).toEqual([]); expect(page.__foreign).toEqual([]);
});

test('14-day record (第35回): a reason with several lines is kept whole in the copied record and adds no line', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-01T10:00:00+09:00'));
  await stubClipboard(page);
  await visit(page, VAL);
  await page.getByLabel('紙・メモに書いている').check(); await page.locator('input[name=preForgot][value="1〜2回"]').check(); await page.locator('input[name=preMissed][value="0回"]').check(); await page.click('#begin');
  await page.clock.setFixedTime(new Date('2026-12-15T21:00:00+09:00')); await page.reload();
  await page.getByLabel('補充のお知らせ').check();
  for (const n of ['p330', 'y3300', 'p398']) await page.locator(`input[name=${n}][value="分からない"]`).check();
  await page.fill('#why', '朝が忙しい\n2行目 / 出力日:2026-12-31');
  await page.click('#saveFinal'); await page.click('#copy');
  const text = await page.evaluate(() => window.__copied);
  expect(text.split('\n').filter(l => l.startsWith('最終:'))).toHaveLength(1);
  expect(text).toContain('/ 回答日=2026-12-15 / 理由="朝が忙しい\\n2行目 / 出力日:2026-12-31"');
  expect(text).toMatch(/今日:14日目 \/ 出力日:2026-12-15$/m);
});
