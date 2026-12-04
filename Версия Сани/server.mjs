import {createServer} from 'node:http';
import {mkdirSync,writeFileSync,readdirSync,readFileSync} from 'node:fs';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {gzip} from 'node:zlib';
import {actions} from './game-actions.mjs';
import {storage} from './storage.mjs';
import {html,client,game} from './engine.mjs';

const dir = new URL(process.env.BPT_DATA_DIR || './data/', import.meta.url);
mkdirSync(dir,{recursive:true});
function provision(next, previous = {}) {
  for (const u of Object.values(next.users)) u.password = previous[u.id]?.password || randomBytes(15).toString('base64url');
}
function reset(previous) {
  const instance = game();
  instance.seed();
  const next = instance.snapshot();
  provision(next, previous);
  return next;
}
function organizerFile(next) {
  writeFileSync(new URL('organizer.json', dir), JSON.stringify(
    Object.values(next.users).filter(u => ['ADMIN','PLAYER1','C1-P03','C5-P07'].includes(u.id))
      .map(({id, name, password}) => ({id, name, password})), null, 2), {mode:0o600});
}
const db = await storage(dir,reset);
let row = db.row;
let current = JSON.parse(row.snapshot);
organizerFile(current);
let baseline = row.revision;
const sections = new Map();
const users = new Map();
let queue = Promise.resolve();

function serialize(task) {
  const pending = queue.then(task);
  queue = pending.catch(() => {});
  return pending;
}

async function commit(next,archive=false,id,result) {
  const snapshot = JSON.stringify(next);
  if (!archive && snapshot === row.snapshot) return;
  await db.commit(row.revision,snapshot,archive,id,result);
  row = {snapshot,revision:row.revision+1};
  if (archive || Object.keys(current.users).some(key=>!Object.hasOwn(next.users,key))) {
    baseline = row.revision;
    sections.clear();
    users.clear();
  }
  for (const key of Object.keys(next)) {
    if (JSON.stringify(next[key]) !== JSON.stringify(current[key])) sections.set(key,row.revision);
  }
  for (const [key,user] of Object.entries(next.users)) {
    if (JSON.stringify(user) !== JSON.stringify(current.users[key])) users.set(key,row.revision);
  }
  current = next;
}

const sessions = new Map();
const attempts = new Map();
const maxBody = 16 * 1024 * 1024;
function send(res, status, data, type = 'application/json; charset=utf-8') {
  const payload = type.startsWith('application/json') ? JSON.stringify(data) : data;
  const compress = payload.length>2048 && /(?:^|,)\s*gzip\s*(?:,|$)/i.test(res.req.headers['accept-encoding'] || '');
  res.writeHead(status, {...(compress ? {'Content-Encoding':'gzip'} : {}),'Vary':'Accept-Encoding','Content-Type':type, 'Cache-Control':'no-store',
    'X-Content-Type-Options':'nosniff', 'X-Frame-Options':'DENY', 'Referrer-Policy':'no-referrer'});
  if (compress) gzip(payload,{level:1},(err,bytes)=>err ? res.destroy() : res.end(bytes));
  else res.end(payload);
}
async function body(req, limit = 256 * 1024) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) throw Object.assign(new Error('Требуется JSON'), {status:415});
  const chunks = [];
  let length = 0;
  for await (const chunk of req) {
    length += chunk.length;
    if (length > limit) throw Object.assign(new Error('Файл слишком большой'), {status:413});
    chunks.push(chunk);
  }
  const json = JSON.parse(Buffer.concat(chunks).toString());
  if (!json || typeof json !== 'object' || Array.isArray(json)) throw new SyntaxError();
  return json;
}
function publicState(session, since, actor) {
  const userId = session.target || session.id;
  const u = current.users[userId];
  const delta = actor === userId && Number.isSafeInteger(since) && since >= baseline && since <= row.revision;
  const state = delta
    ? Object.fromEntries(Object.entries(current).filter(([key])=>sections.get(key)>since))
    : {...current};
  if (state.users) {
    const ids = delta ? [...users.keys()].filter(id=>users.get(id)>since) : Object.keys(current.users);
    state.users = Object.fromEntries(ids.map(id=>{
      const {password,...publicUser} = current.users[id];
      return [id,publicUser];
    }));
  }
  if (state.notifications) state.notifications = state.notifications.filter(n=>!n.userId || n.userId===userId);
  if (['player','finance'].includes(u.role)) {
    const related = new Set([userId,u.corpId,u.serviceId,'SYS'].filter(Boolean));
    if (state.transactions) state.transactions = state.transactions.filter(t=>
      related.has(t.from)||related.has(t.to)||t.citywide===true||t.scope==='city');
    const filter = (key,test)=>{
      if (state[key]) state[key]=Object.fromEntries(Object.entries(state[key]).filter(([,value])=>test(value)));
    };
    filter('offers',o=>o.toId===userId||o.fromId===userId);
    filter('jobs',j=>j.isTemplate||j.takenBy===userId);
    filter('interviews',i=>i.playerId===userId);
  }
  return {revision:row.revision,userId,adminId:session.target ? session.id : null,delta,db:state};
}
function passwordMatches(actual, supplied) {
  if (typeof actual !== 'string' || typeof supplied !== 'string') return false;
  const a = Buffer.from(actual), b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a,b);
}
function setCookie(req, res, token, age) {
  const secure = req.socket.encrypted || req.headers['x-forwarded-proto'] === 'https';
  res.setHeader('Set-Cookie', `bpt_session=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}`);
}
const validId = /^[\p{L}\p{N}_-]{1,80}$/u;
function validateBackup(data) {
  if (!data.users || !data.settings || !data.cycles || !data.corporations || !data.services ||
    !Object.values(data.users).some(u => u?.role === 'superadmin')) throw new SyntaxError();
  function inspect(value, depth = 0) {
    if (depth > 40) throw new SyntaxError();
    if (!value || typeof value !== 'object') return;
    for (const [k,v] of Object.entries(value)) {
      if (['__proto__','constructor','prototype'].includes(k)) throw new SyntaxError();
      if (/^(id|ownerId|userId|corpId|buildingId|serviceId|assignedCorpId|winnerCorpId)$/.test(k) &&
        v !== null && typeof v !== 'number' && (typeof v !== 'string' || !validId.test(v))) throw new SyntaxError();
      inspect(v, depth+1);
    }
  }
  inspect(data);
  if (Array.isArray(data.users) || !Object.entries(data.users).every(([id,u]) => validId.test(id) && u?.id === id)) throw new SyntaxError();
}
const fontDir = new URL('./fonts/',import.meta.url);
const fonts = new Map(readdirSync(fontDir).filter(name=>/\.(woff2|css)$/.test(name))
  .map(name=>['/fonts/'+name,readFileSync(new URL(name,fontDir))]));

const server = createServer(async (req,res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname;
    if (req.method === 'GET' && fonts.has(path)) {
      const css = path.endsWith('.css');
      res.writeHead(200,{'Content-Type':css ? 'text/css' : 'font/woff2',
        'Cache-Control':css ? 'no-cache' : 'public, max-age=31536000, immutable'});
      return res.end(fonts.get(path));
    }
    if (req.method === 'GET' && path === '/') return send(res,200,html,'text/html; charset=utf-8');
    if (req.method === 'GET' && path === '/game.js') return send(res,200,client,'text/javascript; charset=utf-8');
    if (req.method === 'GET' && path === '/health') return send(res,200,{ok:true});
    const post = req.method === 'POST';
    if (post && req.headers['sec-fetch-site'] === 'cross-site') return send(res,403,{error:'Доступ запрещён'});
    const input = post ? await body(req, path === '/api/import' ? maxBody : undefined) : {};
    if (post) return await serialize(()=>handle(req,res,url,path,post,input));
    return await handle(req,res,url,path,post,input);
  } catch (error) {
    if (error instanceof SyntaxError) return send(res,400,{error:'Некорректный JSON или формат базы'});
    console.error(error);
    return send(res,error.status || 500,{error:error.status ? error.message : 'Операцию не удалось выполнить'});
  }
});

async function handle(req,res,url,path,post,input) {
    const token = /(?:^|;\s*)bpt_session=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
    if (post && path === '/api/login') {
      const id = typeof input.id === 'string' ? input.id.trim().toUpperCase() : '';
      const key = req.socket.remoteAddress + '|' + id;
      const attempt = attempts.get(key);
      if (attempt?.count >= 12) return send(res,429,{error:'Повторите вход через несколько минут'});
      if (!Object.hasOwn(current.users,id) || !passwordMatches(current.users[id].password,input.password)) {
        if (attempts.size < 10000 || attempt) attempts.set(key,{count:(attempt?.count || 0)+1, since:attempt?.since || Date.now()});
        return send(res,401,{error:'Неверный ID или пароль'});
      }
      attempts.delete(key);
      sessions.delete(token);
      const session = {id, until:Date.now()+86400000};
      const nextToken = randomBytes(32).toString('base64url');
      sessions.set(nextToken,session);
      setCookie(req,res,nextToken,86400);
      return send(res,200,publicState(session));
    }
    const session = sessions.get(token);
    const identity = session && Object.hasOwn(current.users,session.id) && current.users[session.id];
    if (!identity || session.until < Date.now()) return send(res,401,{error:'Войдите в игру'});
    if (session.target && (!Object.hasOwn(current.users,session.target) || identity.role !== 'superadmin')) session.target = null;
    const admin = identity.role === 'superadmin' && !session.target;
    if (post && path === '/api/logout') {
      sessions.delete(token);
      setCookie(req,res,'',0);
      return send(res,200,{});
    }
    if (req.method === 'GET' && path === '/api/state') {
      const since = Number(url.searchParams.get('revision'));
      const actor = url.searchParams.get('actor');
      if (since === row.revision && (!actor || actor === (session.target || session.id))) {
        res.writeHead(204, {'Cache-Control':'no-store'}); return res.end();
      }
      return send(res,200,publicState(session,since,actor));
    }
    if (post && path === '/api/switch') {
      if (identity.role !== 'superadmin' || (input.target && (!Object.hasOwn(current.users,input.target) ||
        current.users[input.target].role === 'superadmin'))) return send(res,403,{error:'Доступ запрещён'});
      session.target = input.target || null;
      return send(res,200,publicState(session));
    }
    if (req.method === 'GET' && path === '/api/export') {
      if (!admin) return send(res,403,{error:'Доступ запрещён'});
      res.setHeader('Content-Disposition','attachment; filename="bpt_backup.json"');
      return send(res,200,current);
    }
    if (!post || !['/api/action','/api/import','/api/reset'].includes(path)) return send(res,404,{error:'Страница не найдена'});
    if (path !== '/api/action' && !admin) return send(res,403,{error:'Доступ запрещён'});
    const actor = session.target || session.id;
    const reply = () => publicState(session,input.revision,input.actor);
    let operation;
    if (path === '/api/action' && input.operationId) {
      if (!validId.test(input.operationId) || input.actor !== actor)
        return send(res,409,{error:'Обновите аккаунт',state:publicState(session)});
      operation = JSON.stringify([session.id,actor,input.operationId]);
      const previous = await db.previous(operation);
      if (previous) return send(res,200,{...previous,...reply()});
    }
    // Transfers have explicit accounts and amount; the engine rechecks funds.
    const transfer = operation && ['playerBankTransfer','doPlayerTransfer'].includes(input.name) && Number.isSafeInteger(input.revision) &&
      input.revision>=baseline && input.revision<row.revision &&
      !(sections.get('cycles')>input.revision);
    if (input.revision !== row.revision && !transfer) return send(res,409,{error:'Партия обновилась. Проверьте данные и повторите действие.',state:publicState(session)});
    if (path === '/api/reset') {
      if (input.phrase !== 'УДАЛИТЬ ДАННЫЕ') return send(res,400,{error:'Введите фразу подтверждения'});
      await commit(reset(current.users),true);
      return send(res,200,publicState(session));
    }
    if (path === '/api/import') {
      validateBackup(input.db);
      const initializer = game();
      const merged = {...initializer.snapshot(),...input.db};
      const instance = game(JSON.stringify(merged));
      instance.migrate();
      const next = instance.snapshot();
      provision(next,current.users);
      if (!Object.hasOwn(next.users, session.id) || next.users[session.id].role !== 'superadmin') {
        return send(res,400,{error:'В копии должен присутствовать текущий аккаунт организатора'});
      }
      await commit(next,true);
      return send(res,200,publicState(session));
    }
    const {name,args,fields,view,answer} = input;
    if (!actions.includes(name) || !Array.isArray(args) || args.length > 8 ||
      args.some(arg => arg !== null && !['string','number','boolean'].includes(typeof arg)) ||
      !fields || typeof fields !== 'object' || Array.isArray(fields) ||
      Object.values(fields).some(field => typeof field?.value !== 'string' || typeof field.checked !== 'boolean')) {
      return send(res,400,{error:'Некорректное действие'});
    }
    const instance = game(row.snapshot,{name,args,fields,view,answer,userId:session.target || session.id});
    const result = instance.run();
    if (result.question) return send(res,200,result);
    const next = instance.snapshot();
    if (name === 'addUser') provision(next,current.users);
    await commit(next,false,operation,result);
    return send(res,200,{...result,...reply()});
}

let expiring = false;
setInterval(() => {
  const due = () => current.cycles.running && Date.now() >= current.cycles.endsAt;
  if (expiring || !due()) return;
  expiring = true;
  serialize(async()=>{
    if (!due()) return;
    const instance = game(row.snapshot,{name:'$expire'});
    instance.run();
    await commit(instance.snapshot());
  }).catch(error=>console.error('Ошибка завершения цикла',error))
    .finally(()=>{expiring=false;});
},1000).unref();
setInterval(() => {
  const now = Date.now();
  for (const [key,value] of attempts) if (now-value.since > 300000) attempts.delete(key);
  for (const [key,value] of sessions) if (now > value.until) sessions.delete(key);
},60000).unref();
server.listen(Number(process.env.PORT || 31842),process.env.BPT_HOST || '0.0.0.0',() => {
  console.log('БПТ запущена на порту',server.address().port);
});
