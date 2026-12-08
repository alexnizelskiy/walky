import {ico} from './icons.js';
import {safe} from './support-ui.js';

const timezone='Europe/Moscow';
const dayFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:timezone});
const dateFormat=new Intl.DateTimeFormat('ru-RU',{timeZone:timezone,dateStyle:'medium'});
const monthFormat=new Intl.DateTimeFormat('ru-RU',{timeZone:timezone,month:'long',year:'numeric'});
const notificationDate=new Intl.DateTimeFormat('ru-RU',{timeZone:timezone,day:'numeric',month:'long'});
const timeFormat=new Intl.DateTimeFormat('ru-RU',{timeZone:timezone,timeStyle:'short'});
const currency=new Intl.NumberFormat('ru-RU',{style:'currency',currency:'RUB',minimumFractionDigits:0});
const cash=amount=>currency.format(amount/100);
const day=timestamp=>dayFormat.format(timestamp);
const filters={all:'Все',credit:'Начисления',deduction:'Удержания',payout:'Вывод',bonus:'Бонусы'};
const names={credit:'Начисление',deduction:'Удержание',payout:'Вывод средств',bonus:'Бонус за приглашение'};
const symbols={credit:'wallet',deduction:'minus',payout:'send',bonus:'gift'};
const shift=(date,delta)=>new Date(Date.parse(date+'T00:00:00Z')+delta*86400000).toISOString().slice(0,10);

export function fitProfileText(view){
  const labels=[...view.querySelectorAll([
    '.profile-heading h1 span',
    '.profile-subhead h1',
    '.profile-tile > span',
    '.profile-feature > span > :is(strong,small)',
    '.profile-view .row > span:nth-child(2) > :is(strong,small)',
    '.academy-hero > span > :is(strong,small)'
  ].join(','))];
  const range=document.createRange();
  function fit(){
    if(!view.isConnected)return;
    for(const label of labels){
      label.style.removeProperty('font-size');
      label.setAttribute('data-fit-text','');
    }
    for(const label of labels){
      const available=label.getBoundingClientRect().width;
      if(!available)continue;
      range.selectNodeContents(label);
      const natural=range.getBoundingClientRect().width;
      if(natural<=available)continue;

      const base=parseFloat(getComputedStyle(label).fontSize);
      const minimum=Math.min(base,Math.max(12,base*.65));
      let size=Math.max(minimum,Math.floor(base*available/natural*10)/10);
      label.style.fontSize=size+'px';
      if(range.getBoundingClientRect().width>available&&size>minimum){
        size=Math.max(minimum,size-.5);
        label.style.fontSize=size+'px';
      }
      if(range.getBoundingClientRect().width>available)label.dataset.fitText='wrap';
    }
  }
  fit();
  document.fonts?.ready.then(fit);
  const observer=new ResizeObserver(fit);
  observer.observe(view);
  return ()=>observer.disconnect();
}

export function createProfile({state,show,redraw,request,card,row,button,settingsView,academy,notify,inviteCode}){
  let screen='home',kind='all',period='month',range,posts,referrals;
  let inbox,noticeKind='all';
  const noticeKinds={all:'Все',order:'Задания',balance:'Баланс',receipt:'Чеки',news:'Новости'};
  const data=()=>state().account??{operations:[],receipts:[]};
  const completed=()=>state().jobs.filter(job=>job.status==='done').sort((a,b)=>b.finished-a.finished);
  const weekly=()=>{
    const today=day(Date.now());
    const weekday=(new Date(today+'T00:00:00Z').getUTCDay()+6)%7;
    const start=shift(today,-weekday);
    return data().operations.filter(op=>day(op.created)>=start&&day(op.created)<=today&&op.kind==='credit').reduce((n,op)=>n+op.amount,0);
  };
  function navigate(next){
    screen=next;redraw();window.scrollTo(0,0);
  }
  function section(title,contents,back='home',extra=''){
    return `<main class="profile-view"><header class="profile-subhead"><button data-action="account:${back}" aria-label="Назад">${ico('back',23)}</button><h1>${title}</h1>${extra}</header>${contents}</main>`;
  }
  function tile(icon,title,action){
    return `<button class="profile-tile" data-action="${action}">${ico(icon,26)}<span>${title}</span></button>`;
  }
  function empty(img,title,caption){
    return `<div class="profile-empty"><img src="/${img}" alt="" width="90" height="90"><h2>${title}</h2><p class="muted">${caption}</p></div>`;
  }
  function dates(){
    const today=day(Date.now());
    if(period==='week')return [shift(today,-6),today];
    if(period==='month')return [today.slice(0,7)+'-01',today];
    return range;
  }
  function inPeriod(timestamp){
    const date=day(timestamp);
    const [start,end]=dates();
    return date>=start&&date<=end;
  }
  const periodName=()=>period==='week'?'Последние 7 дней':period==='month'?monthFormat.format(Date.now()):range.join(' — ');
  function periodButton(){
    return `<button class="ledger-period" data-action="accountPeriod">${ico('calendar',18)} ${safe(periodName())}</button>`;
  }
  function periodSheet(){
    show(`<h1>Выберите период</h1>${row('calendar','Последние 7 дней','setPeriod:week')}${row('calendar','Текущий месяц','setPeriod:month')}<form data-form="accountRange"><div class="date-fields"><label>С<input name="from" type="date" value="${dates()[0]}" required></label><label>По<input name="to" type="date" value="${dates()[1]}" required></label></div><button class="primary">Показать период</button></form>`);
  }
  function operationDetails(id){
    const op=data().operations.find(entry=>String(entry.id)===id);
    if(!op)return;
    const title=names[op.kind];
    show(`<div class="profile-info"><img src="/payout-info.png" alt=""><h1>${title}</h1><p class="muted">${dateFormat.format(op.created)} · ${timeFormat.format(op.created)}</p><strong>${cash(op.amount)}</strong><p>${safe(op.note)}</p>${op.jobId?button('Открыть отчёт','job:'+op.jobId,'secondary'):''}</div>`);
  }
  function balance(){
    const operations=data().operations.filter(op=>inPeriod(op.created));
    const visible=operations.filter(op=>kind==='all'||op.kind===kind);
    const total=operations.filter(op=>op.kind==='credit').reduce((n,op)=>n+op.amount,0);
    let previous='';
    const history=visible.map(op=>{
      const current=day(op.created),label=current===day(Date.now())?'Сегодня':dateFormat.format(op.created);
      const group=current===previous?'':`<h3>${label}</h3>`;previous=current;
      return group+`<button class="operation" data-action="accountOperation:${op.id}"><span class="operation-icon">${ico(symbols[op.kind],20)}</span><span>${names[op.kind]}<small>${safe(op.note)}</small></span><span class="operation-value ${op.kind}">${op.amount>0?'+':''}${cash(op.amount)}<small>${timeFormat.format(op.created)}</small></span></button>`;
    }).join('');
    return section('Баланс',`<div class="balance-hero"><strong>${cash(weekly())}</strong><span>Заработано за эту неделю</span></div>
      <section class="profile-panel ledger"><div class="ledger-title"><h2>История операций</h2>${periodButton()}</div>
      <div class="filters ledger-filters">${Object.entries(filters).map(([key,title])=>`<button aria-pressed="${kind===key}" class="filter" data-action="accountFilter:${key}">${title}</button>`).join('')}</div>
      ${(kind==='all'||kind==='credit')&&operations.length?`<div class="ledger-sum">Всего начислений <strong>${cash(total)}</strong></div>`:''}
      ${history||empty('wallet-empty.png','Операций пока нет','Выберите другой период или тип операции.')}</section>`,'home',
      `<button data-action="accountInfo" aria-label="Как рассчитывается баланс">${ico('info',22)}</button>`);
  }
  function docs(){
    return section('Документы',`<div class="profile-document-list">
      ${row('wallet','Реквизиты','account:details')}
      ${row('fileCheck','Акты об оказании услуг','account:acts')}
      ${row('file','Оферта на выполнение услуг','account:offer')}
      ${row('receipt','Чеки самозанятых','account:receipts')}
      ${row('user','Лицевой счёт НПД','account:npd')}
    </div>`);
  }
  function acts(){
    const groups=Map.groupBy(completed(),job=>day(job.finished).slice(0,7));
    return section('Акты об оказании услуг',`<div class="profile-document-list">${[...groups].map(([key,items])=>row('fileCheck',monthFormat.format(items[0].finished),'accountAct:'+key,'Черновик')).join('')||'<p class="muted">Акты появятся после выполнения заданий.</p>'}</div>`,'docs');
  }
  function act(month){
    const jobs=completed().filter(job=>day(job.finished).startsWith(month+'-'));
    if(!jobs.length)return;
    show(`<h1>Акт об оказании услуг</h1><p class="muted">Черновик за ${monthFormat.format(jobs[0].finished)}</p><p>Исполнитель: ${safe(state().profile.name||'Укажите имя в профиле')}</p>
      <p>Заказчик: реквизиты оператора Walky подлежат заполнению.</p><table class="act-table"><thead><tr><th>Задание</th><th>Дата</th><th>Сумма</th></tr></thead><tbody>${jobs.map(job=>`<tr><td>№ ${job.id} · ${safe(job.title)} · ${safe(job.pet)}</td><td>${dateFormat.format(job.finished)}</td><td>${cash(job.pay*100)}</td></tr>`).join('')}</tbody></table>
      <p><strong>Итого ${cash(jobs.reduce((sum,job)=>sum+job.pay*100,0))}</strong></p><p class="muted">Документ сформирован по завершённым заданиям и ожидает согласования и подписей сторон.</p>`);
  }
  function receipts(){
    const account=data();
    const pending=account.receiptOrders??[];
    const form=state().live
      ? pending.length?`<form data-form="accountReceipt"><label>Заказ с подтверждённой выплатой<select name="bookingId" required><option value="">Выберите заказ</option>${pending.map(order=>`<option value="${safe(order.id)}">№ ${safe(order.id.slice(0,8))} · ${cash(order.amount)}</option>`).join('')}</select></label><label>Ссылка на чек ФНС<input name="url" type="url" required></label><button class="primary">Передать чек на проверку</button></form>`
        :'<p class="muted">Нет подтверждённых выплат, для которых нужно приложить чек.</p>'
      :'<form data-form="accountReceipt"><label>Ссылка на чек ФНС<input name="url" type="url" required></label><label>Сумма, ₽<input name="amount" inputmode="decimal" required></label><button class="primary">Добавить чек</button></form>';
    return section('Чеки самозанятых',`<section class="profile-document-list"><p class="muted">Добавьте ссылку на чек, который уже сформирован в «Мой налог».</p>
      ${account.receipts.map(receipt=>`<a class="row route-link" href="${safe(receipt.url)}" rel="noopener noreferrer" target="_blank"><span class="row-icon">${ico('receipt')}</span><span><strong>${cash(receipt.amount)}</strong><small>${state().live?(receipt.verified?'Проверен оператором':'На проверке'):'Добавлен '+dateFormat.format(receipt.created)}</small></span>${ico('arrow',17)}</a>`).join('')}
      ${form}</section>`,'docs');
  }
  function statistics(){
    const jobs=completed().filter(job=>inPeriod(job.finished));
    return section('Статистика',`<section class="profile-panel"><div class="ledger-title"><h2>Выполненные задания</h2>${periodButton()}</div><div class="metrics"><div><strong>${jobs.length}</strong><small>Завершено</small></div><div><strong>${cash(jobs.reduce((sum,job)=>sum+job.pay*100,0))}</strong><small>Вознаграждение</small></div></div><div class="job-list">${jobs.map(card).join('')||'<p class="muted">За этот период заданий нет.</p>'}</div></section>`);
  }
  function news(){
    return section('Новости',`<div class="profile-news">${posts?.length?posts.map(post=>`<article><img src="${post.hasImage?'/api/news/'+post.id+'/image':'/news-cover.png'}" alt="" loading="lazy"><div><small>${dateFormat.format(post.created)}</small><h2>${safe(post.title)}</h2><p>${safe(post.body)}</p></div></article>`).join(''):posts?empty('news-cover.png','Новостей пока нет','Здесь появятся публикации Walky.'):'<p class="muted">Загружаем новости…</p>'}</div>`);
  }
  function referralRules(){
    if(!referrals?.rules)return;
    const {target,days,amount}=referrals.rules;
    show(`<h1>Как получить бонус</h1><ol class="referral-rules"><li>Отправьте другу ссылку или код.</li><li>Друг укажет код при первой регистрации.</li><li>После ${target} выполненных заданий за ${days} дней каждый сможет получить по ${cash(amount)}${state().live?' после проверки приглашения оператором':' в демо'}.</li></ol><p class="muted">Бонус добавляется в историю операций. ${state().live?'Сумма отражается в балансе.':'Это тестовые условия программы.'}</p>${button('Понятно','close')}`);
  }
  function referralView(){
    const contents=!referrals?'<p class="muted">Загружаем приглашения…</p>':referrals.enabled===false?
      '<section class="profile-panel"><h2>Приглашения пока закрыты</h2><p class="muted">Условия программы для исполнителей появятся после утверждения.</p></section>':!referrals.code?
      `<div class="profile-panel"><h2>Получите код приглашения</h2><p class="muted">Сначала заполните анкету исполнителя.</p>${button('Открыть анкету','profile')}</div>`:
      `<section class="profile-panel">
        <div class="referral-code"><div><strong>${safe(referrals.code)}</strong><p class="muted">Друг введёт этот код при регистрации.</p></div><button data-action="referralCopy:code" aria-label="Скопировать код">${ico('copy',22)}</button></div>
        ${button('Скопировать ссылку','referralCopy:link','secondary')}
        <div class="metrics"><div><strong>${referrals.invites.filter(item=>!item.inbound).length}</strong><small>Приглашено</small></div><div><strong>${cash(referrals.received)}</strong><small>${state().live?'Начислено':'Получено'}</small></div></div>
      </section>
      ${state().live&&!referrals.inbound?`<section class="profile-panel"><form data-form="referralLink"><label>Код пригласившего
        <input name="code" maxlength="10" required value="${safe(inviteCode.slice(0,10))}" autocapitalize="characters"></label>
        <button class="secondary">Применить код</button></form></section>`:''}
      ${referrals.invites.map(item=>`<article class="profile-panel referral-card"><h2>${safe(item.name)}</h2><progress max="${item.target??referrals.rules.target}" value="${item.completed}"></progress>
        <div><span>${({paid:state().live?'Бонус начислен':'Бонус получен',ready:'Бонус доступен',expired:'Срок истёк',progress:'До '+dateFormat.format(item.deadline)})[item.status]}</span><strong>${item.completed} из ${item.target??referrals.rules.target}</strong></div></article>`).join('')||'<p class="muted referral-none">Пока нет приглашений.</p>'}
      ${referrals.invites.some(item=>item.status==='ready')?button('Получить бонус','referralClaim'):''}`;
    return section('Реферальная программа',contents,'home',referrals?.rules?`<button aria-label="Условия приглашения" data-action="referralRules">${ico('info',22)}</button>`:'');
  }
  function notificationList(){
    if(!inbox)return section('Уведомления','<p class="muted" role="status">Загружаем уведомления…</p>');
    const visible=inbox.filter(item=>noticeKind==='all'||item.kind===noticeKind);
    const groups=Map.groupBy(visible,item=>day(item.created));
    const filters=Object.entries(noticeKinds).filter(([key])=>key==='all'||(state().live?key==='order':key!=='order')).map(([key,label])=>{
      const unread=inbox.filter(item=>item.unread&&(key==='all'||item.kind===key)).length;
      return `<button class="filter" data-action="notificationFilter:${key}" aria-pressed="${key===noticeKind}">${label}${unread?` <b>${unread}</b>`:''}</button>`;
    }).join('');
    const messages=[...groups].map(([,items])=>`<section class="notification-group"><h2>${notificationDate.format(items[0].created)}</h2>
      ${items.map(item=>`<article class="notification-item" data-unread="${item.unread}">
        <button class="notification-open" data-action="notificationOpen:${item.id}">
          <time datetime="${new Date(item.created).toISOString()}">${timeFormat.format(item.created)}</time>
          ${item.unread?'<span class="sr-only">Непрочитанное</span>':''}
          <strong>${safe(item.title)}</strong><span class="notification-excerpt">${safe(item.body)}</span>
        </button>
        <button class="notification-dismiss" data-action="notificationDismiss:${item.id}" aria-label="Скрыть уведомление: ${safe(item.title)}">${ico('close',17)}</button>
      </article>`).join('')}</section>`).join('');
    return section('Уведомления',`<div class="notification-toolbar">
      <div class="filters" role="group" aria-label="Тип уведомлений">${filters}</div>
      <button class="notification-read" data-action="notificationReadAll" ${visible.some(item=>item.unread)?'':'disabled'}>Прочитать все</button>
      </div>${messages||`<div class="notifications-empty">${ico('bell',28)}<h2>Уведомлений пока нет</h2></div>`}`);
  }
  function setInbox(items){
    inbox=items;
    state().unread=items.filter(item=>item.unread).length;
  }
  async function updateInbox(action,id){
    const {items}=await request('notifications',{action,id,kind:noticeKind==='all'?'':noticeKind});
    setInbox(items);
    redraw();
  }
  async function openNotice(id){
    const item=inbox?.find(entry=>entry.id===id);
    if(!item)return;
    if(item.unread)await updateInbox('read',id);
    show(`<div class="notification-detail"><p class="muted">${dateFormat.format(item.created)} · ${timeFormat.format(item.created)}</p>
      <h1>${safe(item.title)}</h1>${item.amount!=null?`<strong>${cash(item.amount)}</strong>`:''}<p>${safe(item.body)}</p>
      ${item.operationId?button('Открыть операцию','accountOperation:'+item.operationId,'secondary'):''}
      ${item.url?`<a class="secondary profile-link" href="${safe(item.url)}" target="_blank" rel="noopener">Открыть чек ${ico('arrow',18)}</a>`:''}</div>`);
  }
  function view(){
    const profile=state().profile;
    const details=data().details;
    if(state().live&&['details','news'].includes(screen)){
      return section(({details:'Реквизиты',docs:'Документы',news:'Новости',referrals:'Реферальная программа'})[screen],
        `<section class="profile-panel"><p>${screen==='referrals'?'Денежные бонусы исполнителей в пилоте ещё не доступны.':'Данные и настройки аккаунта доступны в основном кабинете.'}</p><a class="secondary profile-link" href="${safe(state().portal)}">Открыть кабинет Walky</a></section>`);
    }
    if(screen.startsWith('lesson-')){
      const lesson=academy.lesson(screen.slice(7));
      if(lesson)return section(lesson.title,lesson.html,'academy');
    }
    switch(screen){
      case 'notifications':return notificationList();
      case 'settings':return section('Настройки',settingsView());
      case 'referrals':return referralView();
      case 'academy':return section('Учебный центр',academy.center());
      case 'trainer':return section('Первый заказ',academy.trainer(),'academy');
      case 'balance':return balance();
      case 'stats':return statistics();
      case 'news':return news();
      case 'docs':return docs();
      case 'details':return section('Реквизиты',`<section class="profile-document-list"><dl class="details-list"><dt>Получатель</dt><dd>${safe(profile.name||'Не указан')}</dd><dt>БИК</dt><dd>${safe(details?.bic||'Не указан')}</dd><dt>Номер счёта</dt><dd>${safe(profile.payment||'Не указан')}</dd><dt>Банк</dt><dd>${safe(details?.bank||'Не указан')}</dd><dt>Корреспондентский счёт</dt><dd>${safe(details?.correspondent||'Не указан')}</dd></dl><p class="muted">В демо номера счетов сохраняются в маскированном виде.</p>${button('Редактировать','profile','secondary')}</section>`,'docs');
      case 'acts':return acts();
      case 'offer':return section('Оферта',`<section class="profile-info profile-panel"><img src="/offer-art.png" alt=""><h2>Оферта на выгул и передержку</h2><p class="muted">Проект условий для исполнителей Walky.</p><a class="secondary profile-link" href="/offer.html">Ознакомиться ${ico('arrow',18)}</a></section>`,'docs');
      case 'receipts':return receipts();
      case 'npd':return section('Лицевой счёт НПД',`<section class="profile-document-list"><p class="muted">Актуальные начисления, остаток вычета и задолженность доступны в кабинете ФНС.</p><a class="secondary profile-link" href="https://lknpd.nalog.ru/" target="_blank" rel="noopener noreferrer">Открыть «Мой налог» ${ico('arrow',18)}</a></section>`,'docs');
      default:return `<main class="profile-view profile-home"><section class="profile-panel profile-name">
        <div class="profile-heading"><h1><button data-action="profile"><span>${safe(profile.name||'Профиль')}</span>${ico('arrow',18)}</button></h1>
        <button class="notification-bell" data-action="account:notifications" aria-label="Уведомления${state().unread?`, непрочитанных: ${state().unread}`:''}">${ico('bell',23)}${state().unread?`<span aria-hidden="true">${Math.min(state().unread,99)}${state().unread>99?'+':''}</span>`:''}</button></div>
        ${row('user','Анкета исполнителя','profile',profile.payment?'Реквизиты добавлены':'Добавить данные для выплат')}</section>
        <button class="profile-panel profile-feature" data-action="account:balance">${ico('wallet',29)}<span><strong class="profile-week">${cash(weekly())}</strong><small>Заработано за эту неделю</small></span>${ico('arrow',19)}</button>
        <button class="profile-panel profile-feature" data-action="account:news">${ico('news',27)}<span><strong>Новости</strong><small>Публикации Walky для исполнителей</small></span>${ico('arrow',19)}</button>
        <section class="profile-panel profile-useful"><h2>Полезное</h2><div class="profile-tiles">${tile('file','Документы','account:docs')}${tile('stats','Статистика','account:stats')}${tile('heart','Избранное','favorites')}</div></section>
        <section class="profile-panel profile-resources">
          ${row('gift','Реферальная программа','account:referrals','Код приглашения и бонусы')}
          ${row('learn','Учебный центр','account:academy','Первый заказ и правила работы')}
          ${row('settings','Настройки','settings','Тема и параметры карты')}
        </section>
      </main>`;
    }
  }
  return {
    view,reset(){screen='home';},
    async open(next){
      if(next==='notifications'){noticeKind='all';setInbox((await request('notifications')).items);}
      if(next==='trainer')academy.reset();
      navigate(next);
      if(next==='referrals'){referrals=await request('referrals');if(screen===next)redraw();}
      if(next==='news'&&!state().live){
        const result=await request('news');
        posts=result.posts;
        if(screen==='news')redraw();
      }
    },
    openNotice,updateInbox,
    setNoticeKind(value){noticeKind=value;redraw();},
    setFilter(value){kind=value;redraw();},
    setPeriod(value){period=value;redraw();},
    setRange(from,to){
      if(!from||!to||from>to)throw Error('Проверьте даты начала и окончания периода');
      period='custom';range=[from,to];redraw();
    },
    async reloadReferrals(){if(screen==='referrals'){referrals=await request('referrals');redraw();}},
    referralRules,
    async copyReferral(type){
      const code=referrals?.code;
      if(!code)return;
      const url=new URL('/',location.href);
      url.searchParams.set('invite',code);
      const value=type==='link'?url.href:code;
      try{await navigator.clipboard.writeText(value);notify(type==='link'?'Ссылка скопирована':'Код скопирован');}
      catch{show(`<h1>Приглашение</h1><label>Скопируйте ${type==='link'?'ссылку':'код'}<input readonly value="${safe(value)}"></label>`);}
    },
    async linkReferral(code){
      await request('referrals/link',{code});
      referrals=await request('referrals');redraw();notify('Код приглашения применён');
    },
    async claimReferral(refresh){
      const result=await request('referrals/claim',{});
      await refresh();
      referrals=await request('referrals');
      redraw();
      notify(result.claimed?`Начислено ${cash(result.claimed)}`:'Доступных бонусов пока нет');
    },
    periodSheet,operationDetails,act,
    info(){show(`<div class="profile-info"><img src="/payout-info.png" alt=""><h1>Как рассчитывается баланс</h1><p>На главной показаны начисления за выполненные задания с понедельника по московскому времени. В истории отдельно видны начисления, удержания и зарегистрированные выводы.</p><p class="muted">${state().live?'После выполнения задания появляется начисление. Вывод отражается после подтверждения банковского перевода оператором.':'Локальная версия ведёт учёт операций. Банковские переводы оформляются вне приложения.'}</p></div>`);}
  };
}
