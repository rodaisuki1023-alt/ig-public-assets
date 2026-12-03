// Local stand-in for the parts of Supabase the trial uses, for browser tests only:
//   POST /auth/v1/otp, /auth/v1/verify, /auth/v1/token?grant_type=refresh_token, /auth/v1/logout
//   POST /rest/v1/rpc/<function>   (runs the real migration SQL in PGlite as the signed-in user)
// Test helpers: GET /__test/otp?email=…, POST /__test/reset, POST /__test/sql (read-only checks).
// Wire format follows Supabase Auth (GoTrue) and PostgREST closely enough for the client; real
// Supabase behaviour (email delivery, token format, rate limits) is NOT verified by this emulator.
const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const gatewayModule=import('../../supabase/functions/_shared/photo-gateway-handler.mjs');
const photoProposal=fs.readFileSync(path.join(__dirname,'../../supabase/proposals/atokore-photo-gateway-v50.sql'),'utf8');
// v51 draft shopping assignments (isolated emulator only; the real project does not have them).
const assignmentProposal=fs.readFileSync(path.join(__dirname,'../../supabase/proposals/atokore-buy-assignment-v51.sql'),'utf8');
const prepShareProposal=fs.readFileSync(path.join(__dirname,'../../supabase/proposals/atokore-prep-share-v51.sql'),'utf8');
const undoWindowProposal=fs.readFileSync(path.join(__dirname,'../../supabase/proposals/atokore-purchase-undo-window-v51.sql'),'utf8');
const { createDb, call, asRole } = require('./pg.cjs');

const port = Number(process.env.E2E_HH_PORT || 4720);
let db, codes, tokens, refresh, oauth, dropPush, guests, failHistory, photos;
let photoEvents=[];
let undoResponseHold;
let resetInProgress;
async function resetDatabase() {
  const next = await createDb();
  try {
    for (const proposal of [photoProposal, assignmentProposal, prepShareProposal, undoWindowProposal]) await next.exec(proposal);
  // Every household in this local emulator is a synthetic test household: put it on the drafts'
  // server-side trial allowlist (a real project adds only named QA households, by hand).
    await next.exec(`CREATE FUNCTION atokore_private.emulator_trial_v51() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $f$
    BEGIN INSERT INTO atokore_private.trial_households_v51(household_id,label) VALUES(NEW.id,'QA emulator') ON CONFLICT DO NOTHING; RETURN NEW; END $f$;
    CREATE TRIGGER emulator_trial_v51 AFTER INSERT ON atokore_private.households FOR EACH ROW EXECUTE FUNCTION atokore_private.emulator_trial_v51();`);
  } catch (error) {
    await next.close();
    throw error;
  }
  const previous = db;
  db = next;
  codes = new Map(); tokens = new Map(); refresh = new Map(); oauth = new Map(); dropPush = new Map(); guests = new Set(); failHistory=false;photos=new Map();photoEvents=[];undoResponseHold=null;
  if (previous) await previous.close();
}
function reset() {
  if (!resetInProgress) resetInProgress = resetDatabase().finally(() => { resetInProgress = null; });
  return resetInProgress;
}
const uidFor = email => { const h = crypto.createHash('sha256').update(String(email).toLowerCase()).digest('hex'); return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`; };
function session(uid, email) {
  const access = 'emu.' + crypto.randomBytes(16).toString('hex'), r = 'emr.' + crypto.randomBytes(16).toString('hex');
  tokens.set(access, uid); refresh.set(r, { uid, email });
  return { access_token: access, token_type: 'bearer', expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: r, user: { id: uid, email, is_anonymous:guests.has(uid) } };
}
function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'apikey, authorization, content-type, x-client-info, cache-control', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' });
  res.end(body === undefined ? '' : JSON.stringify(body));
}
const readBody = req => new Promise(resolve => { let s = ''; req.on('data', c => { s += c; }); req.on('end', () => { try { resolve(s ? JSON.parse(s) : {}); } catch (e) { resolve(null); } }); });

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (req.method === 'OPTIONS') return send(res, 204);
  const binary=url.pathname.startsWith('/storage/v1/object/');
  const body = req.method === 'POST' ? (binary?await new Promise(resolve=>{const parts=[];req.on('data',c=>parts.push(c));req.on('end',()=>resolve(Buffer.concat(parts)))}):await readBody(req)) : {};
  if (body === null) return send(res, 400, { code: 'PGRST102', message: 'invalid JSON' });
  try {
    if (url.pathname === '/__test/photo-events') return send(res,200,photoEvents.slice(-100));
    if (url.pathname === '/__test/health') return send(res, db && !resetInProgress ? 200 : 503, { ok: !!db && !resetInProgress });
    if (url.pathname === '/__test/reset') {
      res.setHeader('Connection', 'close');
      await reset();
      return send(res, 200, { ok: true });
    }
    if (resetInProgress) await resetInProgress;
    if (url.pathname === '/__test/hold-undo-response') {
      if (req.method === 'POST') undoResponseHold = { attempts: 0, committed: false, disconnected: false };
      return send(res, 200, undoResponseHold);
    }
    if (url.pathname === '/__test/history-failure') { failHistory=body.enabled===true;return send(res,200,{enabled:failHistory}); }
    if (url.pathname === '/__test/otp') return send(res, 200, { code: codes.get(String(url.searchParams.get('email')).toLowerCase()) || null });
    if (url.pathname === '/__test/sql') return send(res, 200, (await db.query(body.sql)).rows);
    if (url.pathname === '/__test/drop-push') {
      const uid=uidFor(body.email||url.searchParams.get('email'));
      const fault=dropPush.get(uid)||{enabled:false,attempts:0};
      if(req.method==='POST'){fault.enabled=body.enabled===true;dropPush.set(uid,fault)}
      return send(res,200,fault);
    }
    if (url.pathname === '/auth/v1/authorize') {
      const redirect = new URL(url.searchParams.get('redirect_to'));
      const challenge = url.searchParams.get('code_challenge');
      if (url.searchParams.get('provider') !== 'google' || url.searchParams.get('code_challenge_method') !== 's256' || !/^[A-Za-z0-9_-]{43}$/.test(challenge || '') ||
          !['127.0.0.1', 'localhost'].includes(redirect.hostname) || redirect.pathname !== '/ig-public-assets/preview-baby-v19/' || !redirect.searchParams.has('atokore_auth')) return send(res, 400, { message: 'invalid test authorize request' });
      const code = crypto.randomUUID();
      oauth.set(code, { challenge, email: 'google@example.test' });
      redirect.searchParams.set('code', code);
      // Real HTTP redirect: WebKit cannot simulate a 302 with Playwright route.fulfill().
      res.writeHead(302, { Location: redirect.href, 'Cache-Control': 'no-store' }); res.end(); return;
    }
    if (req.headers.apikey !== 'emu-anon-key') return send(res, 401, { message: 'Invalid API key' });
    // Local-only mock of the POST gateway; not the general production implementation.
    if(binary)return send(res,403,{error:'denied'});
    if(url.pathname==='/functions/v1/atokore-photo-gateway'&&req.method==='POST'){
      const {createPhotoGatewayHandler}=await gatewayModule;
      const handle=createPhotoGatewayHandler({
        verifySession:async token=>{const id=tokens.get(token);return id?{id}:null},
        checkCurrentAccess:async({userId,path,operation})=>{
          // The handler validated the exact path and operation before this call.
          const rows=await asRole(db,userId,"select public.hh_photo_access('"+path+"','"+operation+"') as ok");
          return rows[0]?.ok===true;
        },
        readObject:async name=>{if(!photos.has(name))throw Error('not found');return Uint8Array.from(photos.get(name))},
        writeObject:async(name,bytes)=>{if(photos.has(name))throw Error('exists');photos.set(name,Uint8Array.from(bytes))},
        removeObject:async name=>{photos.delete(name)},
        newFileId:()=>crypto.randomUUID()
      });
      const result=await handle({...body,accessToken:String(req.headers.authorization||'').replace(/^Bearer /,'')});
      photoEvents.push({operation:body.operation,status:result.status,error:result.error||null,
        path:result.path||body.path||null,recordId:body.recordId||null});
      if(photoEvents.length>200)photoEvents.shift();
      if(result.bytes){res.writeHead(result.status,{'Content-Type':'image/jpeg','Cache-Control':'private, no-store, max-age=0','Access-Control-Allow-Origin':'*'});res.end(result.bytes);return}
      return send(res,result.status,{...(result.path?{path:result.path}:{}),...(result.deleted?{deleted:true}:{}),...(result.error?{error:result.error}:{})});
    }
    if (url.pathname === '/auth/v1/signup') {
      if(body.email||body.password)return send(res,400,{message:'Only guest signup is simulated'});
      const uid=crypto.randomUUID();guests.add(uid);return send(res,200,session(uid,''));
    }
    if (url.pathname === '/auth/v1/otp') {
      const email = String(body.email || '').trim().toLowerCase();
      if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return send(res, 400, { code: 'validation_failed', msg: 'Unable to validate email address' });
      codes.set(email, String(crypto.randomInt(0, 1e6)).padStart(6, '0'));
      return send(res, 200, {});
    }
    if (url.pathname === '/auth/v1/verify') {
      const email = String(body.email || '').trim().toLowerCase();
      if (body.type !== 'email' || !codes.get(email) || codes.get(email) !== String(body.token)) return send(res, 403, { code: 'otp_expired', msg: 'Token has expired or is invalid' });
      codes.delete(email);
      return send(res, 200, session(uidFor(email), email));
    }
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'refresh_token') {
      const r = refresh.get(body.refresh_token);
      if (!r) return send(res, 400, { code: 'refresh_token_not_found', msg: 'Invalid Refresh Token' });
      refresh.delete(body.refresh_token);
      return send(res, 200, session(r.uid, r.email));
    }
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'pkce') {
      const attempt = oauth.get(body.auth_code); oauth.delete(body.auth_code);
      if (!attempt || crypto.createHash('sha256').update(String(body.code_verifier || '')).digest('base64url') !== attempt.challenge) return send(res, 400, { message: 'invalid PKCE exchange' });
      return send(res, 200, session(uidFor(attempt.email), attempt.email));
    }
    if (url.pathname === '/auth/v1/logout') { tokens.delete(String(req.headers.authorization || '').replace(/^Bearer /, '')); return send(res, 204); }
    const m = url.pathname.match(/^\/rest\/v1\/rpc\/([a-z0-9_]+)$/);
    if (m && req.method === 'POST') {
      const token = String(req.headers.authorization || '').replace(/^Bearer /, '');
      const uid = tokens.get(token) || null;
      if (token && token !== 'emu-anon-key' && !uid) return send(res, 401, { code: 'PGRST301', message: 'JWT expired' });
      // Real connection failure, after CORS preflight succeeds, before SQL can apply the push.
      // This avoids browser-specific request-interception behaviour in offline/retry tests.
      const fault=dropPush.get(uid);
      if(m[1]==='hh_push'&&fault?.enabled){fault.attempts++;res.destroy();return}
      if(m[1]==='hh_changes'&&failHistory)return send(res,503,{message:'history unavailable'});
      const hold = m[1] === 'hh_undo_purchases' ? undoResponseHold : null;
      const suppressAnswer = hold && ++hold.attempts === 1;
      if (suppressAnswer) res.once('close', () => { hold.disconnected = !res.writableFinished; });
      try {
        const result = await call(db, uid, m[1], body, {is_anonymous:guests.has(uid)});
        // Commit the real emulator transaction, then leave the HTTP answer pending
        // until the test closes the tab. No browser interception or replay.
        if (suppressAnswer) { hold.committed = true; return; }
        return send(res, 200, result);
      }
      catch (e) { return send(res, e.code === '42501' ? 403 : e.code === '42883' ? 404 : 400, { code: e.code, message: e.message }); }
    }
    return send(res, 404, { message: 'not found' });
  } catch (e) {
    if (url.pathname === '/__test/reset') console.error('Household test database reset failed:', e);
    return send(res, 500, { message: String(e.message || e) });
  }
});
// Test infrastructure (#118 CI: POST /__test/reset ended in "socket hang up" once, before any test step).
// Node closes an idle keep-alive socket after 5 s; a client that reuses it at that moment gets exactly this
// error. Keep idle sockets longer than any pause between tests, and write every connection-level failure to
// stderr (Playwright prints a web server's stderr) so the next occurrence says what happened.
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.on('clientError', (err, socket) => { console.error('[emulator] clientError', err && err.code, String(err && err.message || err)); try { socket.destroy(); } catch (_) {} });
server.on('request', (req, res) => { const t = Date.now(); res.on('close', () => { if (!res.writableFinished) console.error('[emulator] closed before the answer', req.method, req.url, (Date.now() - t) + 'ms'); }); });
process.on('uncaughtException', e => console.error('[emulator] uncaught', e && e.stack || e));
process.on('unhandledRejection', e => console.error('[emulator] unhandled', e && e.stack || e));
server.listen(port, '127.0.0.1', async () => { await reset(); console.log(`household emulator on http://127.0.0.1:${port}`); });
