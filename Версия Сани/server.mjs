import {createServer} from 'node:http';
import {mkdirSync,writeFileSync,renameSync,readdirSync,readFileSync} from 'node:fs';
import {pbkdf2,randomBytes,timingSafeEqual,createHash} from 'node:crypto';
import {promisify} from 'node:util';
import {gzip} from 'node:zlib';
import {actions} from './game-actions.mjs';
import {sqliteStorage} from './sqlite-storage.mjs';
import {html,client,game,normalizeLoginName,matchingAccounts,createRegisteredPlayer,removePlayerAccounts,reconcileCycleRecords,installTrendProducts} from './engine.mjs';

const deriveKey=promisify(pbkdf2);
const dir = new URL(process.env.BPT_DATA_DIR || './data/', import.meta.url);
mkdirSync(dir,{recursive:true});
function provision(next, previous = {}) {
  for (const u of Object.values(next.users)) u.password = previous[u.id]?.password || (u.role==='player'&&validPasswordHash(u.password)?u.password:null) || randomBytes(15).toString('base64url');
}
function reset(previous) {
  const instance = game();
  instance.seed();
  const next = instance.snapshot();
  const matching=Object.fromEntries(Object.entries(previous||{}).filter(([id,user])=>user.role===next.users[id]?.role));
  provision(next, matching);
  return next;
}
function organizerAccounts(snapshot) {
  return Object.values(snapshot.users).filter(user=>user.role!=='player')
    .map(({id,role,name,password})=>({id,role,name,password}));
}
function organizerFile(next) {
  const pending=new URL('organizer.json.tmp',dir);
  writeFileSync(pending, JSON.stringify(organizerAccounts(next),null,2), {mode:0o600});
  renameSync(pending,new URL('organizer.json',dir));
}
const storage = process.env.BPT_STORAGE === 'sqlite' ? sqliteStorage : (await import('./storage.mjs')).storage;
const db = await storage(dir,reset);
let row = db.row;
let current = JSON.parse(row.snapshot);
if(!current.users.TENDER_ADMIN||Object.values(current.users).some(u=>u.role==='finance'&&!u.profession)){
  const next=structuredClone(current);
  for(const u of Object.values(next.users))if(u.role==='finance'){u.profession||='Финансист';u.level||='junior';}
  next.users.TENDER_ADMIN??={id:'TENDER_ADMIN',name:'Игротехник тендеров',role:'tender_admin',password:randomBytes(15).toString('base64url'),balance:0,inventory:{buildings:[],products:[]}};
  await db.commit(row.revision,JSON.stringify(next),false);
  row={revision:row.revision+1,snapshot:JSON.stringify(next)};current=next;
}
const reconciled=structuredClone(current);
reconcileCycleRecords(reconciled);
installTrendProducts(reconciled);
const initialFiles=extractAttachments(reconciled);
const reconciledSnapshot=JSON.stringify(reconciled);
if(reconciledSnapshot!==JSON.stringify(current)){
  await db.commit(row.revision,reconciledSnapshot,false,undefined,undefined,initialFiles);
  row={revision:row.revision+1,snapshot:reconciledSnapshot};current=reconciled;
}
organizerFile(current);
let baseline = row.revision;
const sections = new Map();
const users = new Map();
const recordVersions=new Map(['jobs','tenders','corporations','mediaRequests'].map(key=>[key,new Map()]));
const audienceVersions=new Map();
const sectionAudienceVersions=new Map();
const tenderTerms=new Map();
let queue = Promise.resolve();

function serialize(task) {
  const pending = queue.then(task);
  queue = pending.catch(() => {});
  return pending;
}

async function commit(next,archive=false,id,result) {
  const files=extractAttachments(next);
  const snapshot = JSON.stringify(next);
  if (!archive && snapshot === row.snapshot) return;
  const organizerChanged=JSON.stringify(organizerAccounts(next))!==JSON.stringify(organizerAccounts(current));
  await db.commit(row.revision,snapshot,archive,id,result,files);
  if(organizerChanged){
    try{organizerFile(next);}
    catch(error){console.error('Не удалось обновить organizer.json',error.code);}
  }
  row = {snapshot,revision:row.revision+1};
  if (archive || Object.keys(current.users).some(key=>!Object.hasOwn(next.users,key))) {
    baseline = row.revision;
    sections.clear();
    users.clear();
    audienceVersions.clear();
    sectionAudienceVersions.clear();
    tenderTerms.clear();
    for(const versions of recordVersions.values())versions.clear();
    current=next;
    return;
  }
  for (const key of Object.keys(next)) {
    const versions=recordVersions.get(key);
    if(!versions){
      if(JSON.stringify(next[key])!==JSON.stringify(current[key]))sections.set(key,row.revision);
      continue;
    }
    const before=current[key]||{},after=next[key]||{};
    for(const id of new Set([...Object.keys(before),...Object.keys(after)])){
      const old=before[id],item=after[id];
      if(JSON.stringify(old)===JSON.stringify(item))continue;
      if(old&&((key==='jobs'&&(!item||old.takenBy!==item.takenBy||old.isTemplate!==item.isTemplate))||
        (key==='mediaRequests'&&(!item||old.ownerId!==item.ownerId||(old.status==='approved'&&item.status!=='approved'))))){
        sectionAudienceVersions.set(key,row.revision);
      }
      versions.set(id,row.revision);
      sections.set(key,row.revision);
      if(key==='tenders'&&(!old||!item||['amount','status','cycle','duplicateOf'].some(k=>old[k]!==item[k])))tenderTerms.set(id,row.revision);
    }
    if(versions.size>4096){
      baseline=row.revision;
      for(const revisions of recordVersions.values())revisions.clear();
      tenderTerms.clear();
    }
  }
  for (const [key,user] of Object.entries(next.users)) {
    const previous=current.users[key];
    if(previous&&['role','corpId','serviceId'].some(field=>previous[field]!==user[field]))audienceVersions.set(key,row.revision);
    if(JSON.stringify(user)!==JSON.stringify(previous))users.set(key,row.revision);
  }
  current = next;
}

const sessions = new Map();
const attempts = new Map();
const maxBody = 16 * 1024 * 1024;
const maxMediaFile = 2 * 1024 * 1024;
const maxMediaStorage = 8 * 1024 * 1024;
const maxActionBody = Math.ceil(maxMediaFile/3)*4 + 256*1024;

function mediaFile(value) {
  if(typeof value?.name!=='string'||typeof value?.data!=='string'||
    value.data.length>Math.ceil(maxMediaFile/3)*4)return null;
  const name=value.name.replace(/[\x00-\x1f\x7f/\\]/g,'_').trim().slice(0,160);
  const bytes=Buffer.from(value.data,'base64');
  if(!name||!bytes.length||bytes.length>maxMediaFile||bytes.toString('base64')!==value.data)return null;
  return {name,data:value.data,size:bytes.length};
}

// Keep bytes out of the hot snapshot. Historical snapshots can still resolve their content hashes.
function extractAttachments(snapshot) {
  const files=[];
  for(const entry of Object.values(snapshot.mediaRequests||{})){
    const attachment=entry.attachment;
    if(typeof attachment?.data!=='string')continue;
    const bytes=Buffer.from(attachment.data,'base64');
    const key=createHash('sha256').update(bytes).digest('hex');
    entry.attachment={key,name:attachment.name,size:bytes.length};
    files.push([key,bytes]);
  }
  return files;
}
function canReadMediaFile(request,user) {
  return request.ownerId===user.id||['superadmin','media_admin'].includes(user.role);
}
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
function publicState(session, since, actor, compact=false) {
  const userId = session.target || session.id;
  const u = current.users[userId];
  const delta = actor === userId && Number.isSafeInteger(since) && since >= baseline && since <= row.revision && !(audienceVersions.get(userId)>since);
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
  const visibleRecord=(key,entry)=> key==='mediaRequests'
    ? entry.status==='approved'||canReadMediaFile(entry,u)
    : key!=='jobs'||!['player','finance'].includes(u.role)||entry.isTemplate||entry.takenBy===userId;
  const projectRecord=(key,entry)=>{
    if(key!=='mediaRequests')return entry;
    const {attachment,...rest}=entry;
    if(attachment&&canReadMediaFile(entry,u))rest.attachment={name:attachment.name,size:attachment.size};
    return rest;
  };
  const patches={};
  if(delta&&compact)for(const [key,versions] of recordVersions){
    if(!state[key]||sectionAudienceVersions.get(key)>since)continue;
    const put=Object.create(null),remove=[];
    for(const [id,revision] of versions){
      if(revision<=since)continue;
      const item=state[key][id];
      if(item&&visibleRecord(key,item))put[id]=projectRecord(key,item);
      else if(!item)remove.push(id);
    }
    if(Object.keys(put).length||remove.length)patches[key]={put,remove};
    delete state[key];
  }
  if(state.mediaRequests)state.mediaRequests=Object.fromEntries(Object.entries(state.mediaRequests)
    .filter(([,entry])=>visibleRecord('mediaRequests',entry))
    .map(([id,entry])=>[id,projectRecord('mediaRequests',entry)]));
  if(state.mayorAppeals && !['superadmin','administration_admin'].includes(u.role)) state.mayorAppeals=state.mayorAppeals.filter(a=>a.fromId===userId);
  if (state.notifications) state.notifications = state.notifications.filter(n=>n.userId ? [u.id,u.corpId,u.serviceId].includes(n.userId) : !['Поступление из банка','Начисление инвестору'].includes(n.title));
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
  return {revision:row.revision,userId,adminId:session.target ? session.id : null,delta,db:state,patches};
}
function validPasswordHash(value){
  return value&&typeof value==='object'&&typeof value.salt==='string'&&value.salt.length<=80&&/^[a-f0-9]{64}$/.test(value.digest);
}
async function passwordMatches(actual, supplied) {
  if(validPasswordHash(actual)){
    const digest=await deriveKey(supplied,actual.salt,120000,32,'sha256');
    return timingSafeEqual(digest,Buffer.from(actual.digest,'hex'));
  }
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
    const input = post ? await body(req, path === '/api/import' ? maxBody : path === '/api/action' ? maxActionBody : undefined) : {};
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
      const organizer=input.mode==='organizer';
      const legacy=input.name===undefined;
      const name=normalizeLoginName(organizer||legacy?input.id:input.name);
      const password=input.password;
      if(!name||name.length>120||typeof password!=='string'||!password.length||password.length>256)return send(res,400,{error:'Введите имя и пароль'});
      const key=req.socket.remoteAddress+'|'+name.toLocaleLowerCase('ru');
      const attempt=attempts.get(key);
      if(attempt?.count>=12)return send(res,429,{error:'Повторите вход через несколько минут'});
      const byId=Object.hasOwn(current.users,name.toUpperCase()) ? [current.users[name.toUpperCase()]] : [];
      let candidates=organizer||legacy ? byId : matchingAccounts(current.users,name);
      if(organizer) candidates=candidates.filter(u=>u.role!=='player');
      if(input.mode==='player') candidates=candidates.filter(u=>u.role==='player');
      let user;
      for(const candidate of candidates)if(await passwordMatches(candidate.password,password)){user=candidate;break;}
      if(!user){
        if(attempts.size<10000||attempt)attempts.set(key,{count:(attempt?.count||0)+1,since:attempt?.since||Date.now()});
        if(organizer||legacy)return send(res,401,{error:'Неверный ID или пароль'});
        if(!name.includes(' '))return send(res,400,{error:'Для регистрации введите имя и фамилию через пробел'});
        const corpId=input.corpId;
        if(typeof corpId!=='string'||!Object.hasOwn(current.corporations,corpId)){
          const corporations=Object.values(current.corporations).map(({id,name})=>({id,name}));
          return send(res,200,{chooseCorporation:true,corporations});
        }
        if(candidates.length&&input.createSeparate!==true)return send(res,200,{confirmSeparate:true});
        const next=structuredClone(current),salt=randomBytes(16).toString('hex');
        const digest=(await deriveKey(password,salt,120000,32,'sha256')).toString('hex');
        user=createRegisteredPlayer(next,name,{salt,digest},corpId);
        await commit(next);
      }
      const id=user.id;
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
    if(req.method==='GET'&&path.startsWith('/api/media-attachment/')){
      const id=path.slice('/api/media-attachment/'.length);
      const entry=Object.hasOwn(current.mediaRequests,id)&&current.mediaRequests[id];
      const user=current.users[session.target||session.id];
      const file=entry&&canReadMediaFile(entry,user)&&entry.attachment;
      const bytes=file?.key&&await db.attachment(file.key);
      if(!bytes)return send(res,404,{error:'Файл не найден'});
      const disposition=encodeURIComponent(file.name.toWellFormed()).replace(/['()*]/g,char=>'%'+char.charCodeAt(0).toString(16));
      res.setHeader('Content-Disposition',"attachment; filename*=UTF-8''"+disposition);
      res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");
      return send(res,200,Buffer.from(bytes),'application/octet-stream');
    }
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
      return send(res,200,publicState(session,since,actor,url.searchParams.get("compact")==="1"));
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
      const snapshot=structuredClone(current);
      for(const entry of Object.values(snapshot.mediaRequests)){
        if(!entry.attachment?.key)continue;
        const {key,name,size}=entry.attachment;
        const bytes=await db.attachment(key);
        if(!bytes)throw Error('Missing media attachment');
        entry.attachment={name,size,data:Buffer.from(bytes).toString('base64')};
      }
      return send(res,200,snapshot);
    }
    if (!post || !['/api/action','/api/import','/api/reset'].includes(path)) return send(res,404,{error:'Страница не найдена'});
    if (path !== '/api/action' && !admin) return send(res,403,{error:'Доступ запрещён'});
    const actor = session.target || session.id;
    const reply = () => publicState(session,input.revision,input.actor,input.compact===true);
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
    const tenderId=Array.isArray(input.args)&&input.args[0];
    const application=operation&&input.name==='applyTender'&&typeof tenderId==='string'&&
      Number.isSafeInteger(input.revision)&&input.revision>=baseline&&input.revision<row.revision&&
      !(sections.get('cycles')>input.revision)&&!(audienceVersions.get(actor)>input.revision)&&!(tenderTerms.get(tenderId)>input.revision);
    if (input.revision !== row.revision && !transfer && !application) return send(res,409,{error:'Партия обновилась. Проверьте данные и повторите действие.',state:publicState(session)});
    if (path === '/api/reset') {
      const full=input.full===true;
      if (input.phrase !== (full?'НАЧАТЬ НОВУЮ ПАРТИЮ':'УДАЛИТЬ ИГРОКОВ')) return send(res,400,{error:'Введите фразу подтверждения'});
      const next=full?reset(current.users):structuredClone(current);
      if(full){
        for(const user of Object.values(current.users)){
          if(user.role==='player')continue;
          const previous=next.users[user.id];
          const {id,name,role,password,serviceId}=user;
          const corpId=Object.hasOwn(next.corporations,user.corpId)?user.corpId:null;
          next.users[id]={balance:0,inventory:{buildings:[],products:[]},achievements:[],activeLoans:[],
            ...(previous?.role===role?previous:{}),id,name,role,password,corpId,serviceId:serviceId||null};
          for(const corp of Object.values(next.corporations))corp.members=corp.members.filter(member=>member!==id);
          if(corpId)next.corporations[corpId].members.push(id);
        }
      } else removePlayerAccounts(next);
      await commit(next,true);
      for(const [key,entry] of sessions){
        if(!Object.hasOwn(next.users,entry.id))sessions.delete(key);
        else if(entry.target&&!Object.hasOwn(next.users,entry.target))entry.target=null;
      }
      return send(res,200,publicState(session));
    }
    if (path === '/api/import') {
      validateBackup(input.db);
      const initializer = game();
      const merged = {...initializer.snapshot(),...input.db};
      const instance = game(JSON.stringify(merged));
      instance.migrate();
      const next = instance.snapshot();
      for(const entry of Object.values(next.mediaRequests)){
        if(!entry.attachment)continue;
        const file=mediaFile(entry.attachment);
        if(!file)return send(res,400,{error:'Повреждённое вложение в копии партии'});
        entry.attachment=file;
      }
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
    delete fields.validatedMediaAttachment;
    if(name==='submitMediaRequest'&&input.attachment!==undefined){
      const file=mediaFile(input.attachment);
      if(!file)return send(res,400,{error:'Файл должен быть непустым и размером до 2 МБ'});
      const stored=Object.values(current.mediaRequests).reduce((total,request)=>total+(request.attachment?.size||0),0);
      if(stored+file.size>maxMediaStorage)return send(res,413,{error:'Хранилище вложений Медиа заполнено'});
      fields.validatedMediaAttachment={value:JSON.stringify(file),checked:false};
    }
    const instance = game(row.snapshot,{name,args,fields,view,answer,userId:session.target || session.id});
    const result = instance.run();
    if (result.question) return send(res,200,result);
    const next = instance.snapshot();
    if (name === 'addUser') provision(next,current.users);
    const removedAttachment=name==="removeMediaAttachment" && current.mediaRequests[args[0]]?.attachment && !next.mediaRequests[args[0]]?.attachment;
    await commit(next,Boolean(removedAttachment),operation,result);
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
