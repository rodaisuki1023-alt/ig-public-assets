// 第61回: an in-memory stand-in for AtokoreJournal's whole-state API (local-journal-v51.js wholeTx), for JSDOM unit tests
// of data-safety-v19.js. It keeps the same rules as the real transaction — the revision must match, an operation id
// is applied once, nothing is written unless everything is, the undo copy and the post-commit record are written
// with the state — so the page logic can be checked without IndexedDB. Real IndexedDB behaviour (abort, quota, crash)
// is checked in the browser (tests/e2e-v19/r61-restore-safety.spec.cjs). `fail` injects a refusal at the commit.
function journalStub(w, initial, { undo = null, fail = null } = {}) {
  const clone = v => JSON.parse(JSON.stringify(v));
  const db = { rev: 1, data: clone(initial), undo: undo ? clone(undo) : null, post: null, applied: new Set(), revoked: new Set() };
  db.history = JSON.parse(w.localStorage.getItem('atokoreHistoryV1') || '[]');
  const listeners = new Set();
  const calls = { restore: 0, undo: 0, finish: 0 };
  const err = code => Object.assign(new Error(code), { code });
  function adopt(next) { w.items = next.items; w.buys = next.buys; w.routines = next.routines;
    try { w.localStorage.setItem('atokoreTrialV4', JSON.stringify(next)); } catch (e) { /* the display copy only */ } }
  function whole(kind, { opId, data, ifRev, undoId, undo: u, post, history }) {
    if (db.applied.has(opId)) return { already: true, rev: db.rev, data: clone(db.data) };
    if (db.revoked.has(opId)) throw err('revoked');
    if (typeof fail === 'function') { const code = fail(kind); if (code) throw err(code); }
    if (db.post) throw err('post-pending');
    if (db.rev !== ifRev) throw err('conflict');
    if (kind === 'undo' && (!db.undo || db.undo.opId !== undoId)) throw err('no-undo');
    const before = clone(db.data), prior = db.undo;
    db.rev += 1; db.applied.add(opId);
    db.data = kind === 'restore' ? clone(data) : clone(prior.data);
    if (kind === 'restore') {
      db.undo = { ...clone(u), opId, data: before, historyV68: clone(db.history) };
      if (Array.isArray(history)) db.history = clone(history);
    } else {
      if (Array.isArray(prior.historyV68)) db.history = clone(prior.historyV68);
      db.undo = null;
    }
    db.post = kind === 'restore' ? { ...clone(post), kind, opId } : { kind, opId, undoOf: prior.opId, photos: prior.photos === 'none' ? 'none' : 'undo', ...(prior.historyCaptured ? { history: prior.history ?? null } : {}) };
    adopt(clone(db.data));
    return { rev: db.rev, data: clone(db.data), post: clone(db.post) };
  }
  const api = {
    ready: Promise.resolve(true), active: () => true, failed: () => false, initializing: () => false, pendingCount: () => 0,
    committedRev: () => db.rev, committedData: () => clone(db.data), capture: () => true,
    history: () => clone(db.history),
    wholeRev: async () => db.rev,
    restoreWhole: async req => { calls.restore++; return whole('restore', req); },
    undoWhole: async req => { calls.undo++; return whole('undo', req); },
    readWholeMeta: async () => ({ undo: db.undo ? clone(db.undo) : null, post: db.post ? clone(db.post) : null, rev: db.rev }),
    // 第78回: the real journal judges the copy before the confirmation (undoCheck) and again in the commit. The stub's
    // copies are its own (history captured) or an imported older copy (history kept); the IndexedDB judgement itself
    // is checked in the browser (tests/e2e-v19/r78-legacy-undo.spec.cjs).
    // 第79回: the undo-copy rule of this round, as the real journal declares it (data-safety refuses an undo without it).
    undoRule: 79,
    undoCheck: async () => {
      if (!db.undo) return { ok: false, code: 'no-undo' };
      const basis = Array.isArray(db.undo.historyV68) ? 'snapshot' : 'keep';
      return { ok: true, kind: basis === 'snapshot' ? 'v78' : 'legacy-ls', basis, opId: db.undo.opId, at: db.undo.at ?? null, data: clone(db.undo.data),
        historySeq: 1, historyCount: basis === 'snapshot' ? db.undo.historyV68.length : db.history.length };
    },
    // 第63回: the journal's answer whether an operation's staged photos may be removed (the real settleStage).
    settleStage: async (opId, { revoke = false } = {}) => {
      if (db.applied.has(opId)) return db.post && db.post.opId === opId ? 'keep' : 'finished';
      if (db.revoked.has(opId)) return 'revoked';
      if (!revoke) return 'uncommitted';
      db.revoked.add(opId); return 'revoked';
    },
    finishPost: async opId => { calls.finish++; if (db.post && db.post.opId === opId) { db.post = null; return true; } return false; },
    importUndo: async record => { if (db.undo || db.post) return false; db.undo = clone(record); return true; },
    onChange: f => { listeners.add(f); return () => listeners.delete(f); },
  };
  return { api, db, calls };
}
function photoStub() {
  const calls = { stage: 0, activate: 0, undo: 0, discard: 0 };
  return { calls, api: { parsePhotos: x => x || [], countPhotos: async () => 0,
    stageRestore: async () => { calls.stage++; }, activateRestore: async () => { calls.activate++; return 'done'; },
    undoRestorePhotos: async () => { calls.undo++; return 'done'; }, acceptMissingPhotos: async () => 'accepted',
    // 第63回: staged sets are listed and removed per operation only (there is no "remove every staged set" any more).
    listStages: async () => [], discardStage: async () => { calls.discard++; return 1; } } };
}
module.exports = { journalStub, photoStub };
