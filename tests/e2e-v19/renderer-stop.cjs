// The affected crash cases each have one app page. OS-level SIGKILL works while the renderer is
// paused in an IndexedDB transaction or in photo activation, even if CDP Page.crash cannot run.
async function stopRenderer(page) {
  const session = await page.context().browser().newBrowserCDPSession();
  try {
    const { processInfo } = await session.send('SystemInfo.getProcessInfo');
    const renderers = processInfo.filter(p => p.type === 'renderer');
    if (!renderers.length) throw Error('No Chromium renderer process reported');
    const crashed = page.waitForEvent('crash', { timeout: 15000 });
    for (const { id } of renderers) {
      try { process.kill(id, 'SIGKILL'); } catch (e) { if (e.code !== 'ESRCH') throw e; }
    }
    await crashed;
  } finally { await session.detach(); }
}
// WebKit has no CDP process list. On Linux the WPEWebProcess of this test's browser is identified
// uniquely by walking /proc parent links up to this worker process (the browser is its descendant),
// so parallel test runs cannot be confused. SIGKILL then ends the page without unload handlers,
// the same forced end a real WebKit process stop produces; storage already committed survives.
const fs = require('node:fs');
function parentPid(pid) {
  try { const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); return Number(s.slice(s.lastIndexOf(')') + 2).split(' ')[1]); } catch { return 0; }
}
function isDescendantOfSelf(pid) {
  let cur = pid;
  for (let i = 0; i < 16 && cur > 1; i++) { cur = parentPid(cur); if (cur === process.pid) return true; if (!cur) break; }
  return false;
}
async function stopWebProcess(page) {
  if (process.platform !== 'linux') throw Error('WebKit process stop needs Linux /proc');
  const ids = [];
  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const cmd = fs.readFileSync(`/proc/${entry}/cmdline`, 'utf8');
      if (/WPEWebProcess/.test(cmd) && isDescendantOfSelf(Number(entry))) ids.push(Number(entry));
    } catch { /* process exited while scanning */ }
  }
  if (!ids.length) throw Error('No WPEWebProcess of this test browser found');
  const crashed = page.waitForEvent('crash', { timeout: 15000 });
  for (const id of ids) { try { process.kill(id, 'SIGKILL'); } catch (e) { if (e.code !== 'ESRCH') throw e; } }
  await crashed;
}
module.exports = { stopRenderer, stopWebProcess };
