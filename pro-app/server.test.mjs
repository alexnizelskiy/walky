import {test} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {createServer} from 'node:net';
import {setTimeout} from 'node:timers/promises';

test('registration, exclusive booking, GPS, public report, support and boarding',async t=>{
  const probe=createServer();
  await new Promise(resolve=>probe.listen(0,'127.0.0.1',resolve));
  const port=probe.address().port;
  await new Promise(resolve=>probe.close(resolve));
  const process=spawn(globalThis.process.execPath,['server.mjs'],{cwd:new URL('.',import.meta.url),env:{...globalThis.process.env,WALKY_DB:':memory:',WALKY_SUPPORT_KEY:'isolated-test-key',PORT:String(port)}});
  t.after(()=>process.kill());
  let error='';
  process.stderr.on('data',data=>{error+=data;});
  const base='http://127.0.0.1:'+port;
  for(let i=0;;i++){
    try {await fetch(base);break;}catch{if(i===49)throw Error(error);}
    await setTimeout(40);
  }
  function browser(){
    let cookie;
    return async (path,body)=>{
      const headers={};
      if(cookie) headers.cookie=cookie;
      if(body!==undefined)headers['content-type']='application/json';
      const res=await fetch(base+'/api/'+path,{method:body===undefined?'GET':'POST',headers,body:JSON.stringify(body)});
      cookie=res.headers.get('set-cookie')?.split(';')[0]??cookie;
      return {status:res.status,...await res.json()};
    };
  }
  const worker=browser(),other=browser(),client=browser();
  assert.equal((await worker('state')).jobs.length,5);
  assert.equal((await worker('jobs/1/reserve',{})).status,403);
  const profile={name:'Тестовый Исполнитель',inn:'0'.repeat(12),bic:'0'.repeat(9),account:'0'.repeat(16)+'1234',correspondent:'0'.repeat(20),bank:'Демо',npd:true};
  assert.equal((await worker('profile',profile)).status,200);
  assert.equal((await other('profile',profile)).status,200);
  const race=await Promise.all([worker('jobs/1/reserve',{}),other('jobs/1/reserve',{})]);
  assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
  const owner=race[0].status===200?worker:other;
  const outsider=owner===worker?other:worker;
  assert.equal((await outsider('jobs/1/start',{})).status,404);
  assert.equal((await owner('jobs/1/start',{})).status,200);
  assert.equal((await owner('jobs/1/point',{lat:47.227,lng:39.72,accuracy:75})).accepted,false);
  assert.equal((await owner('jobs/1/point',{lat:47.227,lng:39.72,accuracy:9})).accepted,true);
  await setTimeout(1800);
  const sample=await owner('jobs/1/point',{lat:47.22709,lng:39.72,accuracy:9});
  assert.ok(sample.meters>9);
  assert.equal((await owner('jobs/1/finish',{})).status,400);
  const result=await owner('jobs/1/finish',{checks:['yes','no','na'],note:'Всё спокойно'});
  assert.equal((await owner('jobs/1/finish',{})).token,result.token);
  const report=await client('reports/'+result.token);
  assert.equal(report.pet,'Луна');
  assert.equal(report.points.length,2);
  assert.equal(report.report.note,'Всё спокойно');
  assert.equal(report.worker,undefined);
  assert.equal((await owner('jobs/3/reserve',{})).status,200);
  assert.equal((await owner('jobs/3/cancel',{})).status,200);
  assert.equal((await owner('jobs/3/reserve',{})).status,200);
  assert.equal((await owner('jobs/3/start',{})).status,200);
  assert.equal((await owner('jobs/3/finish',{checks:['yes','yes','yes','yes']})).status,200);
  assert.equal((await owner('messages',{topic:'Поддержка',message:'Тест'})).status,200);
  assert.equal((await owner('state')).messages.length,1);
  assert.equal((await outsider('state')).messages.length,0);
  const operator=browser();
  assert.equal((await outsider('support/admin/threads')).status,401);
  const started=await owner('support/threads',{message:'Проверьте заказ',file:{
    name:'photo.png',type:'image/png',data:'iVBORw0KGgo='
  }});
  assert.equal(started.status,200);
  const thread='support/threads/'+started.id;
  const adminThread='support/admin/threads/'+started.id;
  assert.equal((await outsider(thread)).status,404);
  assert.equal((await operator('support/admin/login',{key:'isolated-test-key'})).status,200);
  assert.equal((await operator('support/admin/threads')).threads[0].id,started.id);
  assert.equal((await operator(adminThread+'/reply',{message:'Запросили уточнение'})).status,200);
  assert.equal((await operator(adminThread+'/ticket',{subject:'Проверка заказа'})).status,200);
  const visible=(await owner(thread));
  assert.equal(visible.thread.subject,'Проверка заказа');
  assert.equal(visible.posts[1].body,'Запросили уточнение');
  assert.equal(visible.posts[0].filename,'photo.png');
  assert.equal((await outsider('support/attachment?id='+visible.posts[0].id)).status,404);
  assert.equal((await owner('support/threads')).threads[0].subject,'Проверка заказа');
  assert.equal((await operator(adminThread+'/close',{})).status,200);
  assert.equal((await owner(thread+'/reply',{message:'Ещё вопрос'})).status,409);
  assert.notEqual((await owner('support/threads',{message:'Новый вопрос'})).id,started.id);

  const account=(await owner('state')).account;
  assert.equal(account.operations.length,2);
  assert.equal(account.operations.find(entry=>entry.jobId===1).amount,65000);
  assert.equal(account.details.bic,'000000000');
  assert.equal(account.details.correspondent,'•••• 0000');
  assert.equal((await outsider('state')).account.operations.length,0);
  assert.equal((await outsider('support/admin/account')).status,401);
  const managersView=await operator('support/admin/account');
  const person=managersView.people.find(worker=>worker.balance>0);
  assert.equal(person.balance,250000);
  assert.deepEqual(Object.keys(person).sort(),['balance','id','name']);
  const payout={workerId:person.id,kind:'payout',amount:'600,50',note:'Тестовая запись вывода'};
  assert.equal((await operator('support/admin/operations',payout)).status,200);
  assert.equal((await operator('support/admin/operations',{...payout,amount:'2500'})).status,409);
  assert.equal((await owner('state')).account.operations.find(entry=>entry.kind==='payout').amount,-60050);
  assert.equal((await owner('account/receipt',{url:'https://example.org/a',amount:'600'})).status,400);
  const receipt={url:'https://lknpd.nalog.ru/api/v1/receipt/000000000000/test/print',amount:'600'};
  assert.equal((await owner('account/receipt',receipt)).status,200);
  assert.equal((await owner('account/receipt',receipt)).status,200);
  assert.equal((await owner('state')).account.receipts.length,1);
  assert.equal((await outsider('state')).account.receipts.length,0);
  const published=await operator('support/admin/news',{title:'Новая прогулка',body:'Тестовая публикация',file:{type:'image/png',data:'iVBORw0KGgo='}});
  assert.equal(published.status,201);
  assert.equal((await client('news')).posts[0].hasImage,1);
  const image=await fetch(base+'/api/news/'+published.id+'/image');
  assert.equal(image.headers.get('content-type'),'image/png');
  assert.ok((await image.arrayBuffer()).byteLength);

  const inbox=await owner('notifications');
  assert.equal(inbox.items.length,5);
  assert.equal((await owner('state')).unread,5);
  assert.deepEqual((await outsider('notifications')).items.map(item=>item.kind),['news']);
  const receiptNotice=inbox.items.find(item=>item.kind==='receipt');
  assert.equal((await owner('notifications',{action:'read',id:receiptNotice.id})).items.find(item=>item.id===receiptNotice.id).unread,false);
  assert.equal((await owner('state')).unread,4);
  assert.equal((await owner('notifications',{action:'readAll',kind:'balance'})).items.filter(item=>item.unread).length,1);
  const newsId='news-'+published.id;
  assert.equal((await owner('notifications',{action:'dismiss',id:newsId})).items.some(item=>item.id===newsId),false);
  assert.equal((await outsider('notifications')).items[0].unread,true);
  assert.equal((await owner('state')).unread,0);

  const inviteCode=(await owner('referrals')).code;
  const recruit=browser();
  assert.match(inviteCode,/^[A-F0-9]{10}$/);
  assert.equal((await owner('profile',{...profile,referral:inviteCode})).status,409);
  assert.equal((await recruit('profile',{...profile,name:'Новый Исполнитель',referral:inviteCode})).status,200);
  assert.equal((await owner('referrals')).invites[0].status,'progress');
  assert.equal((await owner('referrals/claim',{})).claimed,0);
  for(const id of [2,4,5]){
    assert.equal((await recruit(`jobs/${id}/reserve`,{})).status,200);
    assert.equal((await recruit(`jobs/${id}/start`,{})).status,200);
    assert.equal((await recruit(`jobs/${id}/finish`,{checks:['yes','no','na']})).status,200);
  }
  assert.equal((await owner('referrals')).invites[0].status,'ready');
  assert.equal((await recruit('referrals')).invites[0].inbound,true);
  const claims=await Promise.all([owner('referrals/claim',{}),owner('referrals/claim',{})]);
  assert.equal(claims.reduce((total,claim)=>total+claim.claimed,0),30000);
  assert.equal((await recruit('referrals/claim',{})).claimed,30000);
  assert.equal((await recruit('referrals/claim',{})).claimed,0);
  assert.equal((await owner('state')).account.operations.filter(entry=>entry.kind==='bonus').length,1);
  assert.equal((await outsider('referrals')).invites.length,0);

});
