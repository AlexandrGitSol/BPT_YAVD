import test from 'node:test';
import assert from 'node:assert/strict';
import {game} from '../engine.mjs';
import {invalidNumber} from '../game-actions.mjs';

function initial() {
  const g = game();
  g.seed();
  return g.snapshot();
}

function act(db,name,args,values={}) {
  const fields = Object.fromEntries(Object.entries(values).map(([key,value])=>[key,{value,checked:false}]));
  const g = game(JSON.stringify(db),{userId:'ADMIN',name,args,fields,view:{}});
  g.run();
  return g.snapshot();
}

test('tender pays the corporation exactly once, and stays submitted on failure',()=>{
  const db = initial();
  const corp = Object.keys(db.corporations)[0];
  db.tenders.test = {id:'test',status:'submitted',assignedCorpId:corp,amount:500,title:'Проект'};
  const approve = data=>act(data,'approveTender',['test',true]);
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
  assert.ok(invalidNumber('doPlayerTransfer',[],{transferAmount:{value:'2.15'}}));
  assert.equal(invalidNumber('playerBankTransfer',[],{playerBankAmount:{value:'2.15'}}),undefined);
  const db=initial();
  assert.deepEqual(act(db,'saveSettings',[],{}),db);
  assert.deepEqual(act(db,'setBankRate',[],{newRate:'1e2'}),db);
});
