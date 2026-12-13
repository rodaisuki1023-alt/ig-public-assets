/* v51 第20回 (local): output folders of the publish/trial builders (第19回 review). A builder never deletes or
 * overwrites an existing folder: the output must be new, must not sit inside (or contain) its input or the
 * repository's sources, and a failed build leaves nothing that could be mistaken for a candidate. The work is
 * done in a private ".partial-" folder next to the output and renamed only when every check has passed. */
const fs = require('node:fs');
const path = require('node:path');

const REPO = path.resolve(__dirname, '..', '..');
const inside = (child, parent) => { const r = path.relative(parent, child); return r === '' || (!r.startsWith('..') && !path.isAbsolute(r)); };
// The real location (symbolic links resolved) of a path that may not exist yet: its nearest existing ancestor, resolved,
// plus the rest. A link that leads into the repository or the input is then seen as inside it (第20回 review).
function real(p) {
  let base = path.resolve(p), rest = [];
  while (!fs.existsSync(base) && path.dirname(base) !== base) { rest.unshift(path.basename(base)); base = path.dirname(base); }
  return path.join(fs.realpathSync(base), ...rest);
}

/** Returns {problems} or {work, commit(), abort()}; inputs are folders the output must stay clear of. */
function freshOut(out, inputs = []) {
  const target = path.resolve(out), problems = [];
  let isLink = false; try { isLink = fs.lstatSync(target).isSymbolicLink(); } catch (_) {}
  if (fs.existsSync(target) || isLink) problems.push('the output folder already exists (choose a new one; nothing is overwritten): ' + out);
  const where = real(target), repo = fs.realpathSync(REPO);
  for (const [p, label] of [[repo, 'the repository'], ...inputs.map(x => [real(x), 'the input'])])
    if (inside(where, p) || inside(p, where)) problems.push('the output must be outside ' + label + ': ' + out);
  if (!fs.existsSync(path.dirname(target))) problems.push('the parent folder does not exist: ' + path.dirname(target));
  if (problems.length) return { problems };
  const work = target + '.partial-' + process.pid + '-' + Date.now();
  fs.mkdirSync(work);
  return {
    problems, work,
    commit() { fs.renameSync(work, target); return target; },
    abort() { fs.rmSync(work, { recursive: true, force: true }); },   // only the private folder made above
  };
}
module.exports = { freshOut, REPO };
