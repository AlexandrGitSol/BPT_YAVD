import assert from 'node:assert/strict';
import test from 'node:test';
import {spawn} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,sep} from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {game,createRegisteredPlayer} from '../engine.mjs';
import {readFile} from 'node:fs/promises';
import {runInNewContext} from 'node:vm';

test('HTTP tender actions, delta compatibility and concurrent players',async t=>{
  const count=2;
  const dir=await mkdtemp(join(tmpdir(),'bpt-sync-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const engine=game();engine.seed();
  const db=engine.snapshot();
  const ids=Array.from({length:count},(_,i)=>createRegisteredPlayer(db,'Player '+i,'test',Object.keys(db.corporations)[i]).id);
  db.users.TENDER_ADMIN.password='test';
  db.users.ADMIN.password='test';
  db.users.CUSTOM={id:'CUSTOM',name:'Finance',role:'finance',corpId:db.users[ids[0]].corpId,password:'test'};
  db.mediaRequests.med1={id:'med1',ownerId:ids[0],status:'rejected',text:'PRIVATE',attachment:{name:'hello.txt',size:5,data:'aGVsbG8='}};
  Object.assign(db.cycles,{running:true,current:1,endsAt:Date.now()+3600000});
  for(let i=0;i<100;i++)db.tenders['t'+i]={id:'t'+i,cycle:1,status:'open',amount:100,applicants:[]};
  const sqlite=new DatabaseSync(join(dir,'sanya.sqlite'));
  sqlite.exec('CREATE TABLE bpt_game(id INTEGER PRIMARY KEY,revision INTEGER,snapshot TEXT)');
  sqlite.prepare('INSERT INTO bpt_game VALUES(1,1,?)').run(JSON.stringify(db));sqlite.close();
  const proc=spawn(process.execPath,['server.mjs'],{cwd:fileURLToPath(new URL('../',import.meta.url)),
    env:{...process.env,BPT_STORAGE:'sqlite',BPT_HOST:'127.0.0.1',PORT:'0',BPT_DATA_DIR:pathToFileURL(dir+sep).href},
    stdio:['ignore','pipe','inherit']});
  try{
    const [opening]=await Promise.race([once(proc.stdout,'data'),once(proc,'exit').then(()=>{throw Error('server exited');})]);
    const port=Number(opening.toString().trim().split(' ').at(-1));
    const base='http://127.0.0.1:'+port+'/api/';
    const clients=[];
    async function request(client,path,data){
      return fetch(base+path,{headers:{cookie:client?.cookie||'','content-type':'application/json'},
        method:data?'POST':'GET',body:data?JSON.stringify(data):undefined});
    }
    for(const id of ids){
      const login=await request(null,'login',{id,password:'test'});
      assert.equal(login.status,200);
      const {revision}=await login.json();
      clients.push({id,revision,cookie:login.headers.get('set-cookie').split(';')[0]});
    }
    const payload=(c,i,operationId)=>({name:'applyTender',args:['t'+i],fields:{},view:{},actor:c.id,revision:c.revision,compact:true,operationId});
    const mine=await (await request(clients[0],'state')).json();
    const theirs=await (await request(clients[1],'state')).json();
    assert.deepEqual(mine.db.mediaRequests.med1.attachment,{name:'hello.txt',size:5});
    assert.equal(theirs.db.mediaRequests.med1,undefined);
    assert.equal(await (await request(clients[0],'media-attachment/med1')).text(),'hello');
    assert.equal((await request(clients[1],'media-attachment/med1')).status,404);
    const original=clients[0].revision;
    const first=clients.slice(0,2).map((c,i)=>payload(c,0,'first-'+i));
    await Promise.all(first.map(async (data,i)=>{
      const response=await request(clients[i],'action',data);assert.equal(response.status,200);
      assert.ok((await response.json()).patches.tenders.put.t0);
    }));
    const retry=await request(clients[0],'action',first[0]);
    assert.equal((await retry.json()).patches.tenders.put.t0.applicants.length,2);
    const query='state?actor='+clients[0].id+'&revision='+original;
    const legacy=await (await request(clients[0],query)).json();
    const compact=await (await request(clients[0],query+'&compact=1')).json();
    assert.equal(Object.keys(legacy.db.tenders).length,100);
    assert.deepEqual({...db.tenders,...compact.patches.tenders.put},legacy.db.tenders);
    console.log('Tender update bytes (JSON)',Buffer.byteLength(JSON.stringify(legacy)),Buffer.byteLength(JSON.stringify(compact)));
    {
      const browserDB=structuredClone(db);
      const context={DB:browserDB,state:{user:browserDB.users[ids[0]],page:'tenders'},getNav:()=>[{id:'tenders'}],compact};
      const online=await readFile(new URL('../online.js',import.meta.url),'utf8');
      runInNewContext(online+'\napplyGame(compact)',context);
      assert.deepEqual(browserDB.tenders,legacy.db.tenders);
      const template=Object.values(db.jobs).find(j=>j.isTemplate&&j.profession===db.users[ids[0]].profession&&j.level==='junior');
      const job=await request(clients[0],'action',{...first[0],name:'takeJob',args:[template.id],operationId:'take-job',revision:compact.revision});
      const accepted=await job.json();
      assert.equal(Object.keys(accepted.patches.jobs.put).length,1);
      const other=await (await request(clients[1],'state?compact=1&actor='+ids[1]+'&revision='+compact.revision)).json();
      assert.equal(other.patches?.jobs,undefined);
      assert.equal(other.db.jobs,undefined);
      const login=await request(null,'login',{id:'TENDER_ADMIN',password:'test'});
      const admin={cookie:login.headers.get('set-cookie').split(';')[0]};
      const revised=await request(admin,'action',{...first[0],actor:'TENDER_ADMIN',operationId:'price',name:'manageTender',
        revision:(await login.json()).revision,args:['t0',false],fields:{'price-t0':{value:'200',checked:false}}});
      assert.equal((await revised.json()).patches.tenders.put.t0.amount,200);
      const stale=await request(clients[1],'action',{...first[1],operationId:'stale-price'});
      assert.equal(stale.status,409);
      const full=await (await request(clients[0],'state')).json();
      assert.equal(full.delta,false);
      assert.equal(full.db.tenders.t0.applicants.length,2);
      const adminLogin=await request(null,'login',{id:'ADMIN',password:'test'});
      const superadmin={cookie:adminLogin.headers.get('set-cookie').split(';')[0]};
      const loginState=await adminLogin.json();
      const backup=await (await request(superadmin,'export')).json();
      assert.equal(backup.mediaRequests.med1.attachment.data,'aGVsbG8=');
      const removed=await request(superadmin,'action',{...first[0],actor:'ADMIN',operationId:'remove-attachment',
        revision:loginState.revision,name:'removeMediaAttachment',args:['med1'],answer:{type:'confirm',message:'Убрать вложение из обработанной заявки?',value:true}});
      const removedState=await removed.json();
      assert.equal(removedState.db.mediaRequests.med1.attachment,undefined);
      const reset=await request(superadmin,'reset',{revision:removedState.revision,full:true,phrase:'НАЧАТЬ НОВУЮ ПАРТИЮ'});
      assert.equal(reset.status,200);
      const fresh=(await reset.json()).db;
      assert.equal(fresh.users.CUSTOM.corpId,db.users.CUSTOM.corpId);
      assert.ok(fresh.corporations[db.users.CUSTOM.corpId].members.includes('CUSTOM'));
      assert.equal(fresh.users[ids[0]],undefined);
    }
  }finally{
    if(proc.exitCode===null){const exited=once(proc,'exit');proc.kill();await exited;}
  }
});
