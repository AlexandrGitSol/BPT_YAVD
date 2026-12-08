import test from 'node:test';
import assert from 'node:assert/strict';
import {game,createRegisteredPlayer,removePlayerAccounts,matchingAccounts,reconcileCycleRecords} from '../engine.mjs';
import {invalidNumber} from '../game-actions.mjs';

function initial() {
  const g = game();
  g.seed();
  const db=g.snapshot();
  for(const id of ['PLAYER1','C1-P03']){
    const user=createRegisteredPlayer(db,id,'test');
    const generated=user.id;delete db.users[generated];user.id=id;db.users[id]=user;
    const c=db.corporations[user.corpId];c.members[c.members.indexOf(generated)]=id;
  }
  return structuredClone(db);
}

test('opening a cycle releases its tenders once, including in an older party',()=>{
  const db=initial();
  assert.equal(Object.keys(db.tenders).length,0);
  const started=act(db,'startCycle',[]);
  assert.equal(Object.keys(started.tenders).length,10);
  db.tenders=structuredClone(started.tenders);
  assert.equal(Object.keys(act(db,'startCycle',[]).tenders).length,10);
});

test('legacy tender applications survive reconciliation and reset archives unpaid loans',()=>{
  const db=initial();
  db.tenders={
    a:{id:'a',cycle:1,poolId:1,status:'open',applicants:[{playerId:'PLAYER1'}]},
    b:{id:'b',cycle:1,poolId:1,status:'done'}
  };
  db.loans.loan={userId:'PLAYER1',remaining:125,status:'active'};
  reconcileCycleRecords(db);
  reconcileCycleRecords(db);
  assert.equal(db.tenders.a.duplicateOf,'b');
  assert.equal(db.tenders.b.applicants.length,1);
  removePlayerAccounts(db);
  assert.equal(db.loans.loan.status,'archived');
  assert.equal(db.loans.loan.archivedBalance,125);
});

function act(db,name,args,values={},userId='ADMIN',view={}) {
  const fields = Object.fromEntries(Object.entries(values).map(([key,value])=>[key,{value,checked:false}]));
  const g = game(JSON.stringify(db),{userId,name,args,fields,view});
  g.run();
  return g.snapshot();
}

test('tender pays the corporation exactly once, and stays submitted on failure',()=>{
  const db = initial();
  const corp = Object.keys(db.corporations)[0];
  db.tenders.test = {id:'test',status:'submitted',assignedCorpId:corp,amount:500,title:'Проект'};
  const approve = data=>act(data,'manageTender',['test',true],{'price-test':'500','winner-test':data.tenders.test.assignedCorpId});
  const paid = approve(db);
  assert.equal(paid.corporations[corp].balance,db.corporations[corp].balance+500);
  assert.equal(paid.tenders.test.status,'done');
  assert.deepEqual(approve(paid),paid);
  db.tenders.test.assignedCorpId='missing';
  assert.deepEqual(approve(db),db);
});

test('grant cannot be paid twice',()=>{
  const db = initial();
  db.services.s2.balance=1000;
  db.projects.test={id:'test',corpId:Object.keys(db.corporations)[0],grant:100};
  const paid=act(db,'payGrant',['test']);
  assert.equal(paid.services.s2.balance,900);
  assert.deepEqual(act(paid,'payGrant',['test']),paid);
});

test('invalid amounts never truncate or turn into zero',()=>{
  for (const value of ['', '-2','0','1e3','2.125','9999999999999999']) {
    assert.ok(invalidNumber('playerBankTransfer',[],{playerBankAmount:{value}}));
  }
  assert.equal(invalidNumber('doPlayerTransfer',[],{transferAmount:{value:'2.15'}}),undefined);
  assert.equal(invalidNumber('playerBankTransfer',[],{playerBankAmount:{value:'2.15'}}),undefined);
  const db=initial();
  assert.deepEqual(act(db,'saveSettings',[],{}),db);
  assert.deepEqual(act(db,'setBankRate',[],{newRate:'1e2'}),db);
});

test('bank transfers between personal and corporate accounts preserve cents',()=>{
  let db=initial();
  db.users.PLAYER1.balance=100;
  for(const [from,to] of [['PLAYER1','c1'],['c1','c2'],['c2','PLAYER1']]){
    const balance=id=>(db.users[id]||db.corporations[id]).balance;
    const before=[balance(from),balance(to)];
    db=act(db,'performBankTransfer',[],{bankSource:from,bankRecipient:to,bankTransferAmount:'21.75',bankTransferPurpose:'Оплата'},'BANK_ADMIN');
    assert.deepEqual([balance(from),balance(to)],[before[0]-21.75,before[1]+21.75]);
  }
});

test('mayor replies to the author and pays from the municipal budget',()=>{
  let db=initial();
  db=act(db,'submitMayorAppeal',[],{mayorSubject:'Вопрос',mayorText:'Ответьте на вопрос'},'PLAYER1');
  const id=db.mayorAppeals.at(-1).id;
  db=act(db,'resolveMayorAppeal',[id,'answered'],{['reply-'+id]:'Ответ по обращению'},'ADMINISTRATION_ADMIN');
  assert.equal(db.mayorAppeals.at(-1).reply,'Ответ по обращению');
  assert.ok(db.notifications.some(n=>n.userId==='PLAYER1'&&n.text==='Ответ по обращению'));
  const before=db.services.s1.balance;
  db=act(db,'doPlayerTransfer',[],{fromAccount:'s1',toAccount:'c1',transferAmount:'11.25'},'ADMINISTRATION_ADMIN');
  assert.equal(db.services.s1.balance,before-11.25);
});

test('two players apply before the tender operator updates price and awards once',()=>{
  let db=initial();
  db.cycles.current=1;db.cycles.running=true;
  db.tenders.t={id:'t',cycle:1,title:'Проект',status:'open',amount:200,applications:[]};
  for(const id of ['PLAYER1','C1-P03','PLAYER1'])db=act(db,'applyTender',['t'],{},id);
  assert.equal(db.tenders.t.applicants.length,2);
  db=act(db,'manageTender',['t',false],{'price-t':'450'},'TENDER_ADMIN');
  assert.equal(db.tenders.t.amount,450);
  assert.equal(db.tenders.t.status,'open');
  const before=db.corporations.c2.balance;
  db=act(db,'manageTender',['t',true],{'price-t':'450','winner-t':'c2'},'TENDER_ADMIN');
  assert.equal(db.corporations.c2.balance,before+450);
});

test('purchase, placement and approved patent affect the selected building at settlement',()=>{
  let db=initial();
  db.patents={};db.mapTiles.forEach(t=>t.buildingId=null);
  const item=Object.values(db.shop.buildings)[0],player=db.users.PLAYER1;
  player.balance=item.price+100;
  db=act(db,'buyBuilding',[item.id],{},player.id);
  const request=db.purchaseRequests.at(-1);
  assert.equal(db.users.PLAYER1.balance,item.price+100);
  db=act(db,'reviewPurchase',[request.id,true],{},'CITYBUILD_ADMIN');
  const b=db.users.PLAYER1.inventory.buildings.at(-1);
  assert.equal(db.users.PLAYER1.balance,100);
  db=act(db,'requestBuildingPlacement',[b.id],{},player.id);
  const placement=db.placementApplications.at(-1);
  db=act(db,'reviewPlacementApplication',[placement.id,true],{},'CITYBUILD_ADMIN');
  assert.ok(db.mapTiles.some(t=>t.buildingId===b.id));
  db=act(db,'submitScienceApplication',[],{scienceTitle:'Патент',scienceDescription:'Технология'},player.id);
  const app=Object.values(db.scienceApplications).at(-1);
  db=act(db,'reviewScienceApplication',[app.id,true],{patentCorp:player.corpId,patentBuildingType:b.type,patentBuildingId:b.id,patentBuffPct:'20',patentPoints:'9',patentUntil:'3'},'SCIENCE_ADMIN');
  assert.equal(db.scienceApplications[app.id].status,'approved');
  db.cycles.current=1;db.cycles.running=true;
  const before=db.users.PLAYER1.balance;
  db=act(db,'endCycle',[]);
  assert.equal(db.users.PLAYER1.balance-before,Math.round(item.price*db.settings.buildingIncomePct/100*1.2));
});

test('unpaid interest becomes principal for the next cycle',()=>{
  let db=initial();
  db.users.PLAYER1.balance=0;
  db.loans.test={userId:'PLAYER1',amount:1000,rate:10,total:1000,remaining:1000,term:3,approvedCycle:0,status:'active',compound:true};
  db.mapTiles.forEach(t=>t.buildingId=null);
  for(const cycle of [1,2]){
    db.cycles.current=cycle;db.cycles.running=true;
    db=act(db,'endCycle',[]);
  }
  assert.equal(db.loans.test.remaining,1210);
  assert.equal(db.loans.test.interest,210);
});

test('new party has one staff account per role and keeps those accounts through player reset',()=>{
  const g=game();g.seed();
  const db=g.snapshot(),staff=Object.values(db.users);
  assert.equal(staff.length,16);
  assert.equal(new Set(staff.map(u=>u.role)).size,16);
  assert.ok(staff.every(u=>u.role!=='player'));
  const player=createRegisteredPlayer(db,'Анна Иванова','test');
  assert.equal(matchingAccounts(db.users,' анна   иванова ')[0].id,player.id);
  const c=db.corporations[player.corpId];c.budgetDelegate=player.id;
  const before=JSON.stringify(staff);
  removePlayerAccounts(db);
  assert.equal(JSON.stringify(Object.values(db.users)),before);
  assert.ok(!c.members.includes(player.id)&&!c.budgetDelegate);
  const restored=game(JSON.stringify(db));restored.migrate();
  assert.equal(Object.keys(restored.snapshot().users).length,16);
  assert.notEqual(createRegisteredPlayer(db,player.name,'again').id,player.id);
});
