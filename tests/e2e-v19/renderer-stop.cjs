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
module.exports = { stopRenderer };
