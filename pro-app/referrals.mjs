import {randomBytes} from 'node:crypto';

const rules={target:3,days:14,amount:30000};
const interval=rules.days*86400000;
export function referralStore({db,one,all,update,fail}){
  db.exec(`
    CREATE TABLE IF NOT EXISTS referral_codes (worker TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE);
    CREATE TABLE IF NOT EXISTS referrals (id INTEGER PRIMARY KEY, inviter TEXT NOT NULL, invitee TEXT NOT NULL UNIQUE, created INTEGER NOT NULL);
    CREATE INDEX IF NOT EXISTS referrals_inviter ON referrals(inviter);
    CREATE TABLE IF NOT EXISTS referral_rewards (referral INTEGER NOT NULL, worker TEXT NOT NULL, amount INTEGER NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(referral,worker));
  `);
  function codeFor(worker){
    let code=one('SELECT code FROM referral_codes WHERE worker=?',worker)?.code;
    while(!code){
      const candidate=randomBytes(5).toString('hex').toUpperCase();
      update('INSERT OR IGNORE INTO referral_codes(worker,code) VALUES(?,?)',worker,candidate);
      code=one('SELECT code FROM referral_codes WHERE worker=?',worker)?.code;
    }
    return code;
  }
  function register(worker,code){
    if(!code)return;
    if(one('SELECT name FROM workers WHERE id=?',worker)?.name)throw fail(409,'Код можно указать только при первой регистрации');
    const inviter=one('SELECT r.worker FROM referral_codes r JOIN workers w ON r.worker=w.id WHERE r.code=? AND w.name<>\'\'',code)?.worker;
    if(!inviter||inviter===worker)throw fail(400,'Проверьте код приглашения');
    update('INSERT INTO referrals(inviter,invitee,created) VALUES(?,?,?)',inviter,worker,Date.now());
  }
  function entries(worker){
    return all(`SELECT r.id,r.created,r.invitee,r.inviter,w.name,
      (SELECT count(*) FROM assignments WHERE worker=r.invitee AND status='done'
       AND finished BETWEEN r.created AND r.created+?) AS completed,
      (SELECT amount FROM referral_rewards WHERE referral=r.id AND worker=?) AS reward
      FROM referrals r JOIN workers w ON w.id=r.invitee
      WHERE inviter=? OR invitee=? ORDER BY r.id DESC`,interval,worker,worker,worker).map(entry=>{
        const inbound=entry.invitee===worker;
        const status=entry.reward?'paid':entry.completed>=rules.target?'ready':Date.now()>entry.created+interval?'expired':'progress';
        return {id:entry.id,inbound,created:entry.created,deadline:entry.created+interval,completed:Math.min(entry.completed,rules.target),
          name:inbound?'Вы зарегистрировались по приглашению':(entry.name.trim().split(/\s+/)[0]||'Исполнитель'),status,reward:entry.reward??0};
      });
  }
  function state(worker){
    const invites=entries(worker);
    return {rules,code:one('SELECT name FROM workers WHERE id=?',worker)?.name?codeFor(worker):null,invites,
      received:invites.reduce((sum,entry)=>sum+entry.reward,0)};
  }
  function claim(worker){
    let amount=0;
    db.exec('BEGIN IMMEDIATE');
    try{
      for(const entry of entries(worker).filter(entry=>entry.status==='ready')){
        const result=update('INSERT OR IGNORE INTO referral_rewards(referral,worker,amount,created) VALUES(?,?,?,?)',entry.id,worker,rules.amount,Date.now());
        amount+=result.changes*rules.amount;
      }
      db.exec('COMMIT');
    }catch(error){db.exec('ROLLBACK');throw error;}
    return amount;
  }
  return {register,state,claim};
}
