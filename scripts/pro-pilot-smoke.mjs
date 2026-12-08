import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {randomBytes,randomUUID,scryptSync} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {once} from 'node:events';
import {setTimeout as wait} from 'node:timers/promises';

const keepRunning=process.argv.includes('--serve');
const directory=await mkdtemp(join(tmpdir(),'walky-pilot-'));
const corePort=process.env.PILOT_CORE_PORT||'4180',proPort=process.env.PILOT_PRO_PORT||'4181';
const core='http://127.0.0.1:'+corePort,pro='http://127.0.0.1:'+proPort;
const origin=(url,path)=>url+path;
const env={PATH:process.env.PATH,WALKY_PGLITE_DIR:directory,NEXT_TELEMETRY_DISABLED:'1',WALKY_PRO_URL:pro,WALKY_REFERRAL_TARGET:'1',WALKY_REFERRAL_DAYS:'14',WALKY_REFERRAL_AMOUNT:'300'};
const actors=Object.fromEntries(['owner','other','worker','rival','admin','sponsor'].map(name=>[name,randomBytes(32).toString('hex')]));
const jobs={paid:randomUUID(),cancel:randomUUID()};
const password=keepRunning?'WalkyDemo-'+randomBytes(4).toString('hex'):'test-login-'+randomBytes(4).toString('hex');
const salt=randomBytes(16).toString('hex');
const hash=salt+':'+scryptSync(password,salt,64).toString('hex');
const processes=[];
function start(command,args,options){
  const child=spawn(command,args,{...options,stdio:['ignore','pipe','pipe']});
  let log='';
  child.stdout.on('data',chunk=>{log+=chunk;});
  child.stderr.on('data',chunk=>{log+=chunk;});
  return {child,get log(){return log;}};
}
async function request(url,path,actor,data,method){
  const response=await fetch(origin(url,path),{
    method:method||(data?'POST':'GET'),
    headers:{...(actor?{cookie:'walky_session='+actors[actor]}:{}),...(data?{'Content-Type':'application/json'}:{})},
    body:data?JSON.stringify(data):undefined
  });
  const value=await response.json();
  return {status:response.status,...value};
}
async function ready(url,path,server){
  for(let attempt=0;attempt<120;attempt++){
    try{await fetch(url+path);return;}catch{if(server.child.exitCode!==null)break;await wait(250);}
  }
  throw new Error(server.log);
}
try{
  const seed=start(process.execPath,['--experimental-strip-types','--input-type=module','-e',`
    import {query} from './lib/db.ts';
    const {actors,jobs,hash}=JSON.parse(process.env.WALKY_FIXTURE);
    for(const [id,token] of Object.entries(actors)){
      const role=id==='admin'?'admin':['worker','rival','sponsor'].includes(id)?'executor':'client';
      await query("INSERT INTO users(id,name,role,email,password_hash) VALUES($1,$2,$3,$4,$5)",[id,'Демо '+id,role,id+'@walky.test',hash]);
      if(role==='executor')await query("INSERT INTO sitter_applications(id,user_id,data,status) VALUES($1,$1,'{}','approved')",[id]);
      await query("INSERT INTO sessions(token,user_id,expires_at) VALUES($1,$2,now()+interval '1 day')",[token,id]);
    }
    const data={kind:'pet_vygul',service:'vygul',title:'Тестовый выгул',street:'Точный тестовый адрес',
      pet:{name:'Демо собака'},city:'Ростов-на-Дону'};
    for(const id of Object.values(jobs))await query("INSERT INTO bookings(id,user_id,paid,total,data) VALUES($1,'owner',true,900,$2)",[id,JSON.stringify(data)]);
  `],{env:{...env,WALKY_FIXTURE:JSON.stringify({actors,jobs,hash})}});
  const [seedCode]=await once(seed.child,'exit');
  assert.equal(seedCode,0,seed.log);
  const prepared=start(process.execPath,['scripts/build-pro.mjs'],{env});
  assert.equal((await once(prepared.child,'exit'))[0],0,prepared.log);
  const main=start(process.execPath,['node_modules/next/dist/bin/next','dev','--hostname','127.0.0.1','--port',corePort],{env});
  processes.push(main.child);
  await ready(core,'/api/auth/me',main);
  const workerApp=start(process.execPath,['server.mjs'],{cwd:new URL('../pro-app/',import.meta.url),
    env:{...env,PORT:proPort,WALKY_DB:':memory:',WALKY_SUPPORT_KEY:'smoke-local',WALKY_CORE_URL:core}});
  processes.push(workerApp.child);
  await ready(pro,'/api/map-config',workerApp);

  const login=await fetch(core+'/api/auth/login',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'worker@walky.test',password})
  });
  assert.equal(login.status,200);
  assert.match(login.headers.get('set-cookie')||'',/walky_session=[a-f0-9]{64}/);
  actors.worker=login.headers.get('set-cookie').match(/walky_session=([a-f0-9]{64})/)[1];

  const embedded=await request(core,'/api/pro/state','worker');
  assert.equal(embedded.live,true);
  assert.equal(embedded.portal,'/cabinet');
  const launch=await fetch(core+'/pro');
  assert.equal(launch.status,200);
  assert.match(await launch.text(),/src="\/walky-pro\/app.js"/);
  assert.equal((await fetch(core+'/walky-pro/domain.mjs')).status,200);
  const proState=actor=>request(pro,'/api/state',actor);
  assert.equal((await proState()).status,401);
  assert.equal((await proState('owner')).status,403);
  assert.equal((await proState('worker')).jobs.length,0);
  const district='Кировский';
  for(const executorId of ['worker','rival']){
    const response=await request(core,'/api/pro/pilot/access','admin',{executorId,district,service:'vygul'});
    assert.equal(response.status,200,JSON.stringify(response));
  }
  const publish=bookingId=>request(core,'/api/pro/pilot/jobs','admin',{
    bookingId,district,lat:47.2268,lng:39.7248,publicLat:47.23,publicLng:39.73,fee:540,
    startAt:new Date(Date.now()+1800000).toISOString(),endAt:new Date(Date.now()+3600000).toISOString()
  });
  const created=await request(core,'/api/bookings','owner',{total:900,data:{service:'vygul',title:'Неоплаченный тест'}});
  assert.equal(created.status,200,JSON.stringify(created));
  assert.equal((await publish(created.id)).status,409);
  for(const bookingId of Object.values(jobs))assert.equal((await publish(bookingId)).status,200);
  if(keepRunning){
    console.log(`Пилот на тестовых данных. Кабинет: ${core}/cabinet. Walky Pro: ${pro}/. Исполнитель: worker@walky.test. Клиент: owner@walky.test. Оператор: admin@walky.test. Пароль для тестовых аккаунтов: ${password}`);
    await new Promise(resolve=>{process.once('SIGINT',resolve);process.once('SIGTERM',resolve);});
  }else{
  const referral=await request(pro,'/api/referrals','sponsor');
  assert.match(referral.code,/^[A-F0-9]{10}$/);
  assert.equal((await request(pro,'/api/referrals/link','sponsor',{code:referral.code})).status,422);
  for(const actor of ['worker','rival']){
    assert.equal((await request(pro,'/api/referrals/link',actor,{code:referral.code})).status,200);
    assert.equal((await request(pro,'/api/referrals/link',actor,{code:referral.code})).status,422);
  }
  const act=(id,action,actor,data={})=>request(pro,`/api/jobs/${id}/${action}`,actor,data);
  const before=(await proState('worker')).jobs.find(job=>job.id===jobs.paid);
  assert.equal(before.address,district);
  assert.equal(before.lat,47.23);
  assert.equal(before.client,'');
  const race=await Promise.all(['worker','rival'].map(actor=>act(jobs.paid,'reserve',actor)));
  assert.deepEqual(race.map(result=>result.status).sort(),[200,409],JSON.stringify(race));
  const winner=race[0].status===200?'worker':'rival';
  const loser=winner==='worker'?'rival':'worker';
  assert.equal((await proState(winner)).jobs.find(job=>job.id===jobs.paid).address,'Точный тестовый адрес');
  assert.equal((await proState(loser)).jobs.some(job=>job.id===jobs.paid),false);
  assert.equal((await act(jobs.cancel,'reserve',winner)).status,409);
  assert.equal((await act(jobs.cancel,'reserve',loser)).status,200);
  assert.equal((await request(core,'/api/bookings/'+jobs.cancel,'owner',null,'DELETE')).status,200);
  assert.equal((await proState(loser)).unread,1);
  assert.equal((await act(jobs.paid,'start',winner)).status,200);
  const incident=await act(jobs.paid,'incident',winner,{message:'Тестовое обращение по заданию'});
  assert.equal(incident.status,200);
  assert.equal((await request(pro,'/api/incidents',loser)).items.length,0);
  assert.equal((await request(core,'/api/pro/pilot/incident','admin',{incidentId:incident.id,resolution:'Тестовый ответ оператора'})).status,200);
  assert.equal((await request(pro,'/api/incidents',winner)).items[0].resolution,'Тестовый ответ оператора');
  const point={id:randomUUID(),lat:47.227,lng:39.72,time:Date.now()};
  const points={points:[point,{...point,id:randomUUID(),lng:39.7202,time:point.time+1000}]};
  for(let attempt=0;attempt<2;attempt++){
    const recorded=await act(jobs.paid,'points',winner,points);
    assert.equal(recorded.points.length,2,JSON.stringify(recorded));
    assert.ok(recorded.meters>0);
  }
  const report={checks:['yes','no','na'],note:'Тест завершён'};
  assert.equal((await act(jobs.paid,'finish',winner,report)).status,200);
  assert.equal((await act(jobs.paid,'finish',winner,report)).status,200);
  assert.equal((await request(core,'/api/pro/report/'+jobs.paid,'owner')).report.note,report.note);
  assert.equal((await request(core,'/api/pro/report/'+jobs.paid,'other')).status,404);
  assert.equal((await request(core,'/api/pro/notifications','owner')).items.some(item=>item.title.includes('готов')),true);
  assert.equal((await request(core,'/api/bookings','owner')).bookings.find(item=>item.id===jobs.paid).proReport,true);
  const receipt={bookingId:jobs.paid,url:'https://lknpd.nalog.ru/api/v1/receipt/test-pilot/test-record/print'};
  assert.equal((await request(pro,'/api/receipts',winner,receipt)).status,409);
  const proof={bookingId:jobs.paid,transferRef:'TEST-CONFIRMED-TRANSFER'};
  assert.equal((await request(core,'/api/pro/pilot/payout','admin',proof)).status,200);
  assert.equal((await request(core,'/api/pro/pilot/payout','admin',proof)).status,409);
  assert.equal((await request(pro,'/api/receipts',loser,receipt)).status,409);
  assert.equal((await request(pro,'/api/receipts',winner,receipt)).status,200);
  assert.equal((await proState(winner)).account.receipts[0].verified,false);
  assert.equal((await request(core,'/api/pro/pilot/receipt','admin',{bookingId:jobs.paid})).status,200);
  assert.equal((await proState(winner)).account.receipts[0].verified,true);
  const wallet=(await proState(winner)).account.operations;
  assert.equal(wallet.reduce((sum,operation)=>sum+operation.amount,0),0);
  assert.equal(wallet.length,2);
  assert.equal((await request(pro,'/api/referrals/claim',winner,{})).claimed,0);
  assert.equal((await request(core,'/api/pro/pilot/referral','admin',{inviteeId:winner})).status,200);
  const claims=await Promise.all([request(pro,'/api/referrals/claim',winner,{}),request(pro,'/api/referrals/claim','sponsor',{})]);
  assert.equal(claims.reduce((total,claim)=>total+claim.claimed,0),30000);
  assert.equal((await request(pro,'/api/referrals',winner)).received,30000);
  assert.equal((await request(pro,'/api/referrals','sponsor')).received,30000);
  console.log('Пилот проверен: вход, допуск, бронь, приватность, отмена, повторная отправка GPS, отчёт, уведомления чеки, обращения, учёт выплаты и реферальные начисления.');
  }
} finally {
  for(const child of processes)child.kill();
  await Promise.all(processes.map(child=>child.exitCode===null&&child.signalCode===null?once(child,'exit'):Promise.resolve()));
  await rm(directory,{recursive:true,force:true});
}
