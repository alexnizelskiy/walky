import {services} from '/domain.mjs';
import {attachMap,configureTiles} from './map.js';
import {createGpsUploader} from './gps-queue.js';
import {planTrip} from './trip.js';
import {ico} from './icons.js';
import {mountSheet,mountBookingSwipe} from './sheet.js';
import {mountSupport} from './support-ui.js';
import {createProfile,fitProfileText} from './profile.js';
import {createAcademy} from './academy.js';
import {effectiveTheme,revealTheme,settingsScreen,watchSystemTheme} from './preferences.js';

const app=document.querySelector('#app');
const dialog=document.querySelector('#dialog');
const toast=document.querySelector('#toast');
const dismissSheet=mountSheet(dialog);
const escape=value=>String(value??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const money=value=>value.toLocaleString('ru-RU')+' ₽';
const km=value=>(value/1000).toLocaleString('ru-RU',{minimumFractionDigits:2,maximumFractionDigits:2});
const duration=value=>{const s=Math.floor(Math.max(0,value)/1000);return `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;};
const nav=[['map','Карта'],['tasks','Задания'],['chat','Чаты'],['user','Профиль']];
const statuses={active:'Активные',reserved:'Забронированные',done:'Завершённые'};
let state={jobs:[],profile:{},messages:[]},page='map',filter='all',tab='active',mode='map',selected,position,watch,watchJob,watchSending=false,gps='',busy=false,backToJob,stopMap;
const mapView={},routeViews={};
let stopDialogMap,stopTripMap,stopRoute,returnToTrip;
let locationMode=localStorage.getItem('walky-position-mode')==='manual'?'manual':'auto';
let manualPoint=JSON.parse(localStorage.getItem('walky-manual-point')||'null');
if(locationMode==='manual'&&manualPoint)mapView.center=manualPoint;
let choosingPoint=false;
let favoriteOnly=false;
const favorites=JSON.parse(localStorage.getItem('walky-favorites')||'{}');
const isFavorite=job=>!!((job.petId&&favorites['pet:'+job.petId])||(job.clientId&&favorites['client:'+job.clientId]));
let settings={theme:'dark',cluster:true,marker:1,...JSON.parse(localStorage.getItem('walky-settings')||'{}')};
settings.marker=Math.max(.25,Math.min(1,Number(settings.marker)||1));
const inviteCode=new URL(location.href).searchParams.get('invite')??'';
function theme(){
  const mode=effectiveTheme(settings);
  document.documentElement.dataset.theme=mode;
  document.querySelector('meta[name=theme-color]').content=mode==='dark'?'#171a1d':'#fff';
}
function saveSettings(){localStorage.setItem('walky-settings',JSON.stringify(settings));}
async function chooseTheme(value){
  if(settings.theme===value)return;
  if(value!=='system')settings.manualTheme=value;
  const previous=effectiveTheme(settings);
  settings.theme=value;saveSettings();
  const next=effectiveTheme(settings);
  const apply=()=>{theme();render();};
  if(previous===next)apply();
  else await revealTheme(apply,next,app.querySelector(`[data-action="themeChoice:${value}"]`)??app.querySelector('[data-setting="system"]'));
}
watchSystemTheme(()=>{
  if(settings.theme==='system')revealTheme(theme,effectiveTheme(settings));
});
theme();
async function request(path,data){
  const res=await fetch('/api/'+path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const result=await res.json();
  if(!res.ok)throw Object.assign(Error(result.error),{login:result.login,status:res.status});
  return result;
}
async function refresh(){state=await request('state');}
function notify(text){
  (dialog.open?dialog:document.body).append(toast);
  toast.textContent=text;toast.classList.add('visible');
  clearTimeout(notify.timeout);notify.timeout=setTimeout(()=>toast.classList.remove('visible'),3500);
}
function mapBlock(extra='',controls=true){
  return `<div class="map ${extra}"><div class="map-surface"></div><div class="map-overlay"></div>${controls?`<div class="map-controls"><div><button data-map-locate aria-label="Моё местоположение">${ico('navigation')}</button><button data-map-north aria-label="Север вверх">${ico('compass')}</button><button data-action="refresh" aria-label="Обновить задания">${ico('refresh')}</button></div></div>`:''}<div class="attribution"><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a></div></div>`;
}
const brand=`<img class="walky-logo" src="/walky-logo.svg" alt="Walky">`;
const iconButton=(icon,label,action,on=false)=>`<button class="dock-icon" data-action="${action}" aria-label="${label}" aria-pressed="${on}">${ico(icon,22)}</button>`;
const button=(label,action,style='primary')=>`<button class="${style}" data-action="${action}">${label}</button>`;
function card(job){
  return `<button class="job-card ${selected===job.id?'picked':''}" data-action="job:${job.id}">
    <span class="avatar ${job.tone}"><img src="/service-${job.type}.png" alt=""></span>
    <span class="job-info"><span class="job-name">${escape(job.pet)}<small>${escape(job.breed)}</small></span><span class="job-location">${ico('pin',14)} ${escape(job.address)}</span></span>
    <strong class="price">${money(job.pay)}</strong>
    <span class="job-meta"><span class="type ${job.type}">${ico(services[job.type].icon,14)} ${escape(job.title)}</span><span>${ico('clock',14)} ${job.date?new Date(job.date).toLocaleDateString('ru-RU',{day:'numeric',month:'short',timeZone:'Europe/Moscow'})+' · ':''}${escape(job.time)} · ${escape(job.duration)}</span>${ico('arrow',15)}</span>
  </button>`;
}
function empty(icon,title,description,action,label){
  return `<div class="empty"><span class="empty-icon">${ico(icon,28)}</span><h2>${title}</h2><p>${description}</p>${action?button(label,action,'secondary'):''}</div>`;
}
function section(title,contents){return `<section class="page-section"><h1>${title}</h1>${contents}</section>`;}
function row(icon,title,action,subtitle=''){
  return `<button class="row" data-action="${action}"><span class="row-icon">${ico(icon)}</span><span><strong>${title}</strong>${subtitle?`<small>${subtitle}</small>`:''}</span>${ico('arrow',17)}</button>`;
}
function shell(content){
  return `<div class="shell"><div class="main">${content}</div><nav class="navigation" aria-label="Разделы приложения">${nav.map(([key,label])=>`<button data-action="nav:${key}" aria-label="${label}" ${key===page?'aria-current="page"':''}>${ico(key,25)}</button>`).join('')}</nav></div>`;
}
const jobById=id=>state.jobs.find(job=>String(job.id)===String(id));
function openJobs(){return state.jobs.filter(j=>j.status==='open'&&(filter==='all'||j.type===filter)&&(!favoriteOnly||isFavorite(j)));}
function reportContent(job,standalone=false){
  const labels={yes:'Да',no:'Нет',na:'Не требовалось'};
  return `<div class="report"><span class="type ${job.type}">${ico(services[job.type].icon,15)} ${escape(job.title)}</span><h1>Отчёт · ${escape(job.pet)}</h1><div class="metrics"><div><strong>${duration(job.finished-job.started)}</strong><small>Время ухода</small></div>${job.type==='walk'?`<div><strong>${km(job.meters)} км</strong><small>Дистанция по GPS</small></div>`:''}</div>
    ${job.points?.length?mapBlock('route-map',false):job.type==='walk'?'<p class="muted">GPS-трек отсутствует</p>':''}
    <div class="check-results">${services[job.type].checks.map((check,i)=>`<p><span>${check}</span><strong>${labels[job.report.checks[i]]}</strong></p>`).join('')}</div>
    ${job.report.note?`<p class="note">${escape(job.report.note)}</p>`:''}
    ${standalone||state.live?'':button('Скопировать ссылку для клиента','share:'+job.token)}</div>`;
}
function taskPane(){
  const jobs=state.jobs.filter(job=>job.status===tab);
  if(jobs.length)return `<div class="job-list tasks-list">${jobs.map(card).join('')}</div>`;
  return '<div class="tasks-empty"><img src="/tasks-empty.png" width="100" height="100" alt=""><h2>Нет заданий</h2><button data-action="nav:map">Выберите их на карте</button></div>';
}
let stopSupport,stopProfileText,incidents=[];
function incidentsView(){
  return `<div class="job-list">${incidents.map(item=>`<article class="profile-panel"><h2>Обращение по заданию № ${escape(item.booking_id)}</h2>
      <p>${escape(item.message)}</p><p class="muted">${item.resolution?escape(item.resolution):'Ожидает ответа оператора'}</p></article>`).join('')
      || '<p class="muted">Обращений пока нет. Сообщить о проблеме можно из карточки задания.</p>'}</div>`;
}
function render(){
  stopSupport?.();stopSupport=null;
  stopProfileText?.();stopProfileText=null;
  stopMap?.();stopMap=null;
  const available=openJobs();
  let body;
  if(page==='map'){
    const geo=`<button class="city" data-action="location" aria-haspopup="dialog">Геопозиция:<strong>${locationMode==='auto'?'Авто':'Вручную'}</strong>${ico('down',15)}</button>`;
    const filterButton=iconButton('filter','Фильтры','filters',filter!=='all');
    const favoriteButton=iconButton('heart','Избранное','favorites',favoriteOnly);
    if(mode==='map'){
      body=`<main class="discovery">
        <h1 class="sr-only">Карта заданий</h1>
        ${mapBlock('task-map',!choosingPoint)}
        <div class="map-header">${choosingPoint?'<span class="city">Переместите точку на карте</span>':geo}</div>
        ${choosingPoint?`<div class="center-pin" aria-hidden="true">${ico('pin',38)}</div><div class="map-dock point-dock">${button('Отмена','manualCancel','secondary')}${button('Выбрать точку','manualSave')}</div>`:`
        <div class="map-dock dock-actions">${favoriteButton}
          <button class="map-list-button" data-action="mode:list"><span>Доступные задания</span><b>${available.length}</b></button>
          ${filterButton}
        </div>`}
      </main>`;
    }else{
      body=section('Доступные задания',`<div class="list-tools">${button(ico('map',18)+' На карту','mode:map','secondary')}${favoriteButton}${filterButton}</div><div class="job-list">${available.map(card).join('')||empty('map','Здесь пока нет заданий','Попробуйте изменить фильтры.','reset','Сбросить фильтры')}</div>`);
    }
  } else if(page==='tasks'){
    body=`<main class="tasks-screen">
      <header class="tasks-header">
        <div class="tasks-title"><h1>Задания</h1><button class="tasks-search-button" data-action="taskSearch" aria-label="Поиск заданий">${ico('search',25)}</button></div>
        <div class="task-tabs" data-selected="${tab}" role="group" aria-label="Статус задания">${['active','reserved'].map(key=>`<button aria-pressed="${tab===key}" data-action="tab:${key}">${statuses[key]}</button>`).join('')}</div>
      </header>
      <div class="task-pane">${taskPane()}</div>
    </main>`;
  } else if(page==='chat'){
    body=state.live?section('Поддержка',incidentsView()):'<main id="support-screen" class="support-screen"></main>';
  } else {
    body=accountProfile.view();
  }
  app.innerHTML=shell(body);
  if(page==='user'){
    stopProfileText=fitProfileText(app.querySelector('.profile-view'));
    academy.bind(app,()=>academy.next());
  }
  if(page==='chat'&&!state.live)stopSupport=mountSupport(document.querySelector('#support-screen'),show,dismissSheet,notify);
  if(page==='map'&&mode==='map')stopMap=attachMap(app.querySelector('.task-map'),{jobs:choosingPoint?[]:available,position:choosingPoint?null:locationMode==='manual'?manualPoint:position,selected,onSelect:openJob,onLocate:()=>locate(),view:mapView,markerSize:settings.marker,cluster:settings.cluster});
  syncTracking();
}
function releaseDialogMaps(){
  stopDialogMap?.();stopDialogMap=null;
  stopTripMap?.();stopTripMap=null;
  stopRoute?.();stopRoute=null;
}
function show(content,fullMap=false){
  releaseDialogMaps();
  dialog.classList.toggle('trip-dialog',fullMap);
  document.body.append(toast);
  dialog.innerHTML=`<div class="sheet-grip" aria-hidden="true"><span></span></div><button class="close" data-action="close" aria-label="Закрыть">${ico('close')}</button>${content}`;
  if(!dialog.open)dialog.showModal();
  const heading=dialog.querySelector('h1');
  if(heading){heading.id='dialog-title';dialog.setAttribute('aria-labelledby',heading.id);}
  else dialog.removeAttribute('aria-labelledby');
  dialog.scrollTop=0;
}
function openJob(id){
  const job=jobById(id);
  if(!job)return;
  selected=job.id;
  if(job.status==='done'){
    show(reportContent(job));
    stopDialogMap=attachMap(dialog.querySelector('.route-map'),{points:job.points});
    return;
  }
  const active=job.status==='active';
  const condition=job.type==='walk'?'Выгул на поводке':'Уход по инструкции владельца';
  show(`<div class="detail"><span class="type ${job.type}">${ico(services[job.type].icon,15)} ${escape(job.title)}</span>
    <h1>${escape(job.pet)} <span class="detail-pet">${ico(services[job.type].icon,25)}</span></h1><p class="muted">${escape(job.breed)} · Задание № ${job.id}</p>
    <div class="metrics"><div><strong>${money(job.pay)}</strong><small>Вознаграждение</small></div><div><strong>${job.time}</strong><small>Начало · ${job.duration}</small></div></div>
    <h2>${state.live&&job.status==='open'?'Район задания':'Место встречи'}</h2><p>${ico('pin',17)} ${escape(job.address)}${job.address===job.area?'':', '+escape(job.area)}</p>
    <div class="job-mini-map">
      ${mapBlock('mini-map',false)}
      <button class="mini-map-open" data-action="route:${job.id}"><span>${ico('route',18)} Открыть маршрут ${ico('arrow',16)}</span></button>
    </div>
    ${job.petId&&job.clientId?`<div class="favorite-choices">${favoriteChoice('pet',job)}${favoriteChoice('client',job)}</div>`:''}
    ${job.phone&&/^[+0-9 ()-]{7,25}$/.test(job.phone)?`<p><a href="tel:${escape(job.phone.replace(/[^+0-9]/g,''))}">${escape(job.client||'Позвонить клиенту')}</a></p>`:''}
    <h2>Условия и комментарий клиента</h2><p>${condition}. ${escape(job.notes)}</p>
    ${state.live&&job.status!=='open'?button('Сообщить о проблеме','incident:'+job.id,'secondary'):''}
    ${active?`<div class="metrics"><div><strong data-timer="${job.started}">${duration(Date.now()-job.started)}</strong><small>Прошло</small></div>${job.type==='walk'?`<div><strong id="distance">${km(job.meters)} км</strong><small>По маршруту</small></div>`:''}</div>
      ${job.type==='walk'?`<p class="muted" id="gps">${escape(gps||'Ожидаем GPS. Держите приложение открытым во время прогулки.')}</p>${mapBlock('route-map',false)}`:''}
      <form data-form="finish:${id}"><h2>Как всё прошло</h2>${services[job.type].checks.map((check,i)=>`<label class="check"><span>${check}</span><select name="${i}" required><option value="">Выбрать</option><option value="yes">Да</option><option value="no">Нет</option><option value="na">Не требовалось</option></select></label>`).join('')}<label>Комментарий для клиента<textarea name="note" maxlength="2000" rows="3"></textarea></label><button class="primary">Завершить и создать отчёт</button></form>`
      :job.status==='reserved'?`<div class="detail-actions">${button(services[job.type].action,'jobaction:start:'+id)} ${button('Отменить бронь','jobaction:cancel:'+id,'secondary')}</div>`
      :`<div class="detail-actions"><div class="booking-swipe" data-booking><span><strong>Забронировать</strong><small>Проведите вправо</small></span><button type="button" aria-label="Забронировать за ${money(job.pay)}">${ico('forward',23)}</button></div></div>`}</div>`);
  stopDialogMap=attachMap(dialog.querySelector('.mini-map'),{destination:job,view:{center:job,zoom:16},interactive:false});
  const booking=dialog.querySelector('[data-booking]');
  if(booking)mountBookingSwipe(booking,()=>run(()=>actions.jobaction('reserve',id)));
  if(active&&job.type==='walk')drawRoute(job);
}
function drawRoute(job){
  stopRoute?.();
  const map=dialog.querySelector('.route-map');
  if(!map)return;
  const view=routeViews[job.id]??={};
  if(job.points.length)view.center=job.points.at(-1);
  stopRoute=attachMap(map,{points:job.points,position:job.points.at(-1),view});
}
let lastQueued,lastUploadAttempt=0;
const queueKey=id=>'walky-gps:'+state.profile.id+':'+id;
function pendingPoints(id){
  try{return JSON.parse(localStorage.getItem(queueKey(id))||'[]');}catch{return [];}
}
function writePoints(id,points){
  if(points.length)localStorage.setItem(queueKey(id),JSON.stringify(points));
  else localStorage.removeItem(queueKey(id));
}
const flushGps=createGpsUploader({
  read:pendingPoints,write:writePoints,
  send:(id,points)=>request(`jobs/${id}/points`,{points})
});
async function uploadPoints(job){
  if(!navigator.onLine)throw Error('Нет связи. GPS-точки сохранены на устройстве.');
  const data=await flushGps(job.id);
  const current=jobById(job.id);
  if(data&&current?.status==='active'){
    Object.assign(current,data);
    if(dialog.open&&selected===job.id&&dialog.querySelector('#distance')){
      dialog.querySelector('#distance').textContent=km(current.meters)+' км';
      drawRoute(current);
    }
  }
}
function updatePendingGps(job){
  const count=pendingPoints(job.id).length;
  if(count)gps=`Ожидают отправки: ${count}. GPS-точки сохранены на устройстве.`;
  else if(!navigator.onLine)gps='Нет связи. Полученные GPS-точки сохраняются на устройстве.';
  else gps='GPS включён. Держите приложение открытым.';
  updateGps();
}
function resumePointUpload(){
  const job=state.live&&state.jobs.find(item=>item.id===watchJob);
  if(!job||!pendingPoints(job.id).length)return;
  uploadPoints(job).then(()=>updatePendingGps(job),()=>updatePendingGps(job));
}
window.addEventListener('online',resumePointUpload);
window.addEventListener('offline',()=>{
  const job=state.live&&state.jobs.find(item=>item.id===watchJob);
  if(job){gps='Нет связи. Полученные GPS-точки сохраняются на устройстве.';updateGps();}
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)resumePointUpload();});
setInterval(resumePointUpload,15000);
function syncTracking(){
  const job=state.jobs.find(j=>j.status==='active'&&j.type==='walk');
  if(watchJob===job?.id)return;
  if(watch!=null) navigator.geolocation.clearWatch(watch);
  watch=null;watchJob=job?.id;lastQueued=0;lastUploadAttempt=0;
  if(!job)return;
  if(state.live)resumePointUpload();
  if(!navigator.geolocation){gps='Геолокация недоступна на этом устройстве.';return;}
  watch=navigator.geolocation.watchPosition(async ({coords})=>{
    if(watchJob!==job.id)return;
    if(state.live){
      try{
        const time=Date.now();
        if(coords.accuracy<=50&&(!lastQueued||time-lastQueued>=2000)){
          const queued=pendingPoints(job.id);
          if(queued.length>=5000)throw Error('GPS');
          writePoints(job.id,[...queued,{id:crypto.randomUUID(),lat:coords.latitude,lng:coords.longitude,time}]);
          lastQueued=time;
        }
      }catch{gps='Не удалось сохранить GPS-точку на устройстве.';updateGps();return;}
      if(!navigator.onLine||Date.now()-lastUploadAttempt<5000){
        if(!navigator.onLine)updatePendingGps(job);
        return;
      }
      lastUploadAttempt=Date.now();
      try{
        await uploadPoints(job);
        gps=coords.accuracy>50?'Слабый сигнал GPS. Ждём более точную позицию.':'GPS включён. Держите приложение открытым.';
      }catch{updatePendingGps(job);return;}
      updateGps();return;
    }
    if(watchSending)return;
    watchSending=true;
    try{
      const data=await request(`jobs/${job.id}/point`,{lat:coords.latitude,lng:coords.longitude,accuracy:coords.accuracy});
      const current=state.jobs.find(j=>j.id===job.id);
      if(data.accepted&&current?.status==='active'){
        Object.assign(current,data);
        if(dialog.open&&selected===job.id&&dialog.querySelector('#distance')){
          dialog.querySelector('#distance').textContent=km(current.meters)+' км';
          drawRoute(current);
        }
      }
      gps=coords.accuracy>50?'Слабый сигнал GPS. Ждём более точную позицию.':'GPS включён. Держите приложение открытым.';
    }catch{gps='Точка не записалась. Проверяем соединение при следующем обновлении GPS.';}
    finally{watchSending=false;updateGps();}
  },error=>{gps=error.code===1?'Разрешите геолокацию в настройках браузера.':'Не удалось определить позицию. GPS продолжит поиск.';updateGps();},{enableHighAccuracy:true,maximumAge:0,timeout:15000});
}
function updateGps(){const label=dialog.querySelector('#gps');if(label) label.textContent=gps;}
function locate(forceAuto=false){
  if(!forceAuto&&locationMode==='manual'&&manualPoint){mapView.center=manualPoint;render();return;}
  locationMode='auto';localStorage.setItem('walky-position-mode','auto');
  dialog.close();
  const geoLabel=document.querySelector('[data-action=location] strong');if(geoLabel)geoLabel.textContent='Авто';
  if(!navigator.geolocation){notify('Геолокация недоступна');return;}
  const control=document.querySelector('[data-map-locate]');
  if(control?.disabled)return;
  if(control){control.disabled=true;control.setAttribute('aria-busy','true');}
  navigator.geolocation.getCurrentPosition(({coords})=>{
    position={lat:coords.latitude,lng:coords.longitude,accuracy:coords.accuracy};mapView.center=position;mapView.zoom=14;
    dialog.close();page='map';mode='map';render();
  },error=>{
    if(control){control.disabled=false;control.removeAttribute('aria-busy');}
    notify(error.code===1?'Разрешите доступ к геолокации или выберите точку вручную.':'Не удалось определить местоположение. Попробуйте ещё раз.');
  },{timeout:10000});
}
const field=(label,key,length)=>`<label>${label}<input name="${key}" inputmode="numeric" pattern="[0-9]{${length}}" maxlength="${length}" required></label>`;
function profile(){
  show(`<h1>Анкета исполнителя</h1><p class="muted">Используйте вымышленные реквизиты. Сохраняются имя, банк, БИК и окончания счетов.</p><form data-form="profile">
    <label>Имя и фамилия<input name="name" value="${escape(state.profile.name)}" required minlength="3" maxlength="100"></label>
    ${field('ИНН','inn',12)}${field('БИК','bic',9)}<label>Банк<input name="bank" required maxlength="100"></label>
    ${!state.profile.name?`<label>Код приглашения <small>Если вас пригласили</small><input name="referral" value="${escape(inviteCode.slice(0,10))}" maxlength="10" autocomplete="off" autocapitalize="characters"></label>`:''}
    ${field('Номер счёта','account',20)}${field('Корреспондентский счёт','correspondent',20)}
    <label class="inline"><input name="npd" type="checkbox" required> Тестовое подтверждение статуса самозанятого</label><button class="primary">Сохранить анкету</button></form>`);
}
function favoriteChoice(type,job){
  const key=type+':'+job[type+'Id'];
  return iconButton('heart',('Избранное: '+job[type]),`favorite:${type}:${job.id}`,!!favorites[key]).replace('</button>',`<span>${escape(job[type])}</span></button>`);
}
function favoritePanel(){
  const entries=Object.entries(favorites);
  show(`<h1>Избранное</h1><label class="inline"><input type="checkbox" data-favorite-only ${favoriteOnly?'checked':''}> Только задания от избранных</label>
    ${entries.map(([key,favorite])=>row('heart',escape(favorite.label),'removeFavorite:'+key,(key.startsWith('pet:')?'Питомец':'Клиент')+' · убрать из избранного')).join('')||'<p class="muted">Добавьте питомца или клиента через сердечко в карточке задания.</p>'}
    ${button('Показать задания','close','primary')}`);
}
function routePanel(job,locationError=''){
  const origin=locationMode==='manual'?manualPoint:position;
  const destination=`${job.lat},${job.lng}`;
  const start=origin?`${origin.lat},${origin.lng}`:'';
  const yandex=new URLSearchParams({mode:'routes',rtt:'pd',rtext:start+'~'+destination});
  show(`<section class="trip-screen">
    ${mapBlock('trip-map',false)}
    <header class="trip-header">${button(ico('back',22),'job:'+job.id,'secondary trip-back').replace('<button ','<button aria-label="К заданию" ')}<h1>Маршрут</h1></header>
    <div class="trip-info">
      <h2>${state.live&&job.status==='open'?'Район задания':'Место встречи'}</h2><p>${escape(job.address)}${job.address===job.area?'':', '+escape(job.area)}</p>
      <strong class="trip-estimate" role="status">${origin?'Строим маршрут…':escape(locationError||'Укажите точку отправления')}</strong>
      ${origin?'':`<div class="trip-start">${button('Моя геопозиция','tripLocate:'+job.id,'secondary')}${button('Выбрать на карте','tripManual:'+job.id,'secondary')}</div>`}
      <a href="https://yandex.ru/maps/?${escape(yandex)}" target="_blank" rel="noopener">Открыть в Яндекс Картах</a>
    </div>
  </section>`,true);
  dialog.querySelector('.trip-back').focus();
  const map=dialog.querySelector('.trip-map');
  stopTripMap=attachMap(map,{destination:job,view:{center:job,zoom:16}});
  if(!origin)return;
  planTrip(origin,job).then(trip=>{
    if(!dialog.open||!map.isConnected)return;
    stopTripMap?.();
    stopTripMap=attachMap(map,{points:trip.points,destination:job,wayfinding:true,direct:trip.direct});
    const distance=trip.meters<1000?`${Math.round(trip.meters/10)*10} м`:`${km(trip.meters)} км`;
    const minutes=Math.max(1,Math.ceil(trip.meters/75));
    dialog.querySelector('.trip-estimate').textContent=trip.direct?`≈ ${distance} по прямой`:`≈ ${distance} · ${minutes} мин по схеме улиц`;
  });
}
function locateForTrip(id,control){
  const job=jobById(id);
  if(!job)return;
  if(!navigator.geolocation){routePanel(job,'Геопозиция недоступна');return;}
  control.disabled=true;
  dialog.querySelector('.trip-estimate').textContent='Определяем геопозицию…';
  navigator.geolocation.getCurrentPosition(({coords})=>{
    if(!control.isConnected||!dialog.open)return;
    position={lat:coords.latitude,lng:coords.longitude,accuracy:coords.accuracy};
    routePanel(job);
  },()=>{
    if(control.isConnected&&dialog.open)routePanel(job,'Не удалось определить геопозицию');
  },{timeout:10000});
}
function taskSearchResults(value){
  const words=value.toLocaleLowerCase('ru-RU').replaceAll('ё','е').trim().split(/\s+/).filter(Boolean);
  const items=state.jobs.filter(job=>{
    if(!statuses[job.status])return false;
    const searchable=[job.id,job.address,job.area,job.client,job.pet,job.breed,job.title,statuses[job.status]]
      .join(' ').toLocaleLowerCase('ru-RU').replaceAll('ё','е');
    return words.every(word=>searchable.includes(word));
  });
  return items.length?items.map(job=>`<article class="search-task"><small>${statuses[job.status]} · № ${job.id}</small>${card(job)}</article>`).join(''):
    `<p class="muted">${words.length?'Ничего не найдено. Проверьте номер или измените запрос.':'Здесь появятся ваши активные, забронированные и завершённые задания.'}</p>`;
}
const academy=createAcademy({row,button,render});
const accountProfile=createProfile({state:()=>state,show,redraw:render,request,card,row,button,settingsView:()=>settingsScreen(settings),academy,notify,inviteCode});
const actions={
  async nav(value){
    if(value==='user'){accountProfile.reset();await refresh();}
    if(value==='chat'&&state.live)incidents=(await request('incidents')).items;
    choosingPoint=false;page=value;if(value==='map')mode='map';
    dialog.close();render();window.scrollTo(0,0);
  },
  mode(value){mode=value;render();window.scrollTo(0,0);},
  filters(){show(`<h1>Фильтры</h1><div class="filters">${[['all','Все задания'],['walk','Выгулы'],['stay','Передержки']].map(([key,label])=>`<button class="filter" aria-pressed="${filter===key}" data-action="filter:${key}">${label}</button>`).join('')}</div>`);},
  filter(value){filter=value;render();dialog.close();},
  favorites:favoritePanel,
  favorite(type,id){
    const job=jobById(id);
    if(!job)return;
    const key=type+':'+job[type+'Id'];
    if(favorites[key])delete favorites[key];else favorites[key]={label:job[type]};
    localStorage.setItem('walky-favorites',JSON.stringify(favorites));render();openJob(job.id);
  },
  removeFavorite(type,id){
    delete favorites[type+':'+id];
    localStorage.setItem('walky-favorites',JSON.stringify(favorites));render();favoritePanel();
  },
  route(id){const job=jobById(id);if(job)routePanel(job);},
  tripLocate(id){locateForTrip(id,dialog.querySelector('[data-action="tripLocate:'+id+'"]'));},
  tripManual(id){returnToTrip=id;actions.manual();},
  async refresh(){await refresh();render();notify('Список заданий обновлён');},
  tab(value){
    if(tab===value)return;
    const tabs=app.querySelector('.task-tabs');
    const pane=app.querySelector('.task-pane');
    if(!tabs||!pane)return;

    const direction=value==='reserved'?1:-1;
    tab=value;
    tabs.dataset.selected=tab;
    for(const control of tabs.querySelectorAll('button')){
      control.setAttribute('aria-pressed',String(control.dataset.action===`tab:${tab}`));
    }
    pane.getAnimations().forEach(animation=>animation.cancel());
    pane.innerHTML=taskPane();
    if(!matchMedia('(prefers-reduced-motion: reduce)').matches){
      pane.animate([
        {opacity:.55,transform:`translateX(${12*direction}px)`},
        {opacity:1,transform:'translateX(0)'}
      ],{duration:190,easing:'ease-out'});
    }
  },
  taskSearch(){
    show(`<h1>Поиск заданий</h1><label class="sr-only" for="task-query">Поиск по заданиям</label><input id="task-query" type="search" placeholder="Номер, адрес, клиент или питомец" autocomplete="off"><div class="job-list tasks-search-results" id="task-search-results" aria-live="polite">${taskSearchResults('')}</div>`);
    dialog.querySelector('#task-query').focus();
  },
  reset(){filter='all';favoriteOnly=false;render();},
  incident(id){
    show(`<h1>Сообщить о проблеме</h1><form data-form="incident:${escape(id)}"><label>Что произошло<textarea name="message" rows="4" required minlength="5" maxlength="2000"></textarea></label><button class="primary">Передать оператору</button></form>`);
  },
  job(value){openJob(value);},
  close(){dismissSheet();},
  profile(){if(state.live){location.assign(state.portal);return;}profile();},
  location(){
    const options=[['auto','navigation','Авто','locate','По местоположению устройства'],['manual','pin','Вручную','manual','Выбрать точку на карте']];
    show(`<h1>Режим геопозиции</h1><div class="geo-options">${options.map(([value,icon,label,action,note])=>`<button class="row" data-action="${action}" aria-pressed="${locationMode===value}"><span class="row-icon">${ico(icon)}</span><span><strong>${label}</strong><small>${note}</small></span>${ico(locationMode===value?'check':'arrow',18)}</button>`).join('')}</div>`);
  },
  locate(){locate(true);},
  manual(){
    if(manualPoint)mapView.center=manualPoint;
    choosingPoint=true;dialog.close();page='map';mode='map';render();
  },
  manualCancel(){
    choosingPoint=false;render();
    if(returnToTrip){const id=returnToTrip;returnToTrip=null;actions.route(id);}
  },
  manualSave(){
    manualPoint=mapView.center;locationMode='manual';choosingPoint=false;
    localStorage.setItem('walky-position-mode','manual');
    localStorage.setItem('walky-manual-point',JSON.stringify(manualPoint));
    render();
    if(returnToTrip){const id=returnToTrip;returnToTrip=null;actions.route(id);}
    notify('Геопозиция сохранена');
  },
  account(value){return accountProfile.open(value);},
  notificationFilter(value){accountProfile.setNoticeKind(value);},
  notificationOpen(id){return accountProfile.openNotice(id);},
  notificationDismiss(id){return accountProfile.updateInbox('dismiss',id);},
  notificationReadAll(){return accountProfile.updateInbox('readAll');},
  accountFilter(value){accountProfile.setFilter(value);},
  accountOperation(id){accountProfile.operationDetails(id);},
  accountAct(month){accountProfile.act(month);},
  accountInfo(){accountProfile.info();},
  accountPeriod(){accountProfile.periodSheet();},
  setPeriod(value){dialog.close();accountProfile.setPeriod(value);},
  settings(){return accountProfile.open('settings');},
  themeChoice(value){return chooseTheme(value);},
  language(){show(`<h1>Язык</h1><p>${ico('check',19)} Русский</p><p class="muted">Интерфейс сейчас доступен на русском.</p>`);},
  academyNext(){academy.next();},
  academyBack(){academy.back();},
  academyReset(){academy.reset();render();},
  referralRules(){accountProfile.referralRules();},
  referralCopy(type){return accountProfile.copyReferral(type);},
  referralClaim(){return accountProfile.claimReferral(refresh);},
  async share(token){
    const url=new URL('/report/'+token,location.href).href;
    try{await navigator.clipboard.writeText(url);notify('Ссылка скопирована');}
    catch{show(`<h1>Ссылка на отчёт</h1><label>Отчёт для клиента<input readonly value="${escape(url)}"></label>`);}
  },
  async jobaction(action,id){
    const job=jobById(id);
    if(action==='reserve'&&!state.live&&!state.profile.payment){backToJob=Number(id);profile();return;}
    await request(`jobs/${id}/${action}`,{});
    await refresh();
    page='tasks';tab=action==='start'?'active':'reserved';render();
    if(action==='cancel')dialog.close();else openJob(job.id);
    notify({reserve:'Задание забронировано',start:'Задание начато',cancel:'Бронь отменена'}[action]);
  }
};
async function run(operation,quiet=false){
  if(busy)return;
  busy=true;
  try{await operation();}catch(error){if(!quiet)notify(error.message||'Не удалось выполнить действие');}finally{busy=false;}
}
document.addEventListener('click',e=>{
  if(e.target===dialog){const rect=dialog.getBoundingClientRect();if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)dismissSheet();return;}
  const target=e.target.closest('[data-action]');
  if(!target)return;
  const [action,...args]=target.dataset.action.split(':');
  run(()=>actions[action](...args));
});
dialog.addEventListener('close',()=>{if(!dialog.open){document.body.append(toast);releaseDialogMaps();}});
dialog.addEventListener('input',e=>{
  if(e.target.id==='task-query')dialog.querySelector('#task-search-results').innerHTML=taskSearchResults(e.target.value);
});
document.addEventListener('input',e=>{
  if(e.target.matches('[data-setting=marker]')){
    settings.marker=Number(e.target.value);
    e.target.closest('label').querySelector('output').textContent=settings.marker.toFixed(2).replace('.',',');
    saveSettings();
  }
});
document.addEventListener('change',e=>{
  if(e.target.matches('[data-setting=system]'))run(()=>chooseTheme(e.target.checked?'system':settings.manualTheme||'dark'));
  if(e.target.matches('[data-setting=cluster]')){settings.cluster=e.target.checked;saveSettings();}
  if(e.target.matches('[data-favorite-only]')){favoriteOnly=e.target.checked;render();}
});
setInterval(()=>{
  if(document.hidden||dialog.open||choosingPoint||busy||page!=='map')return;
  run(async()=>{
    const before=openJobs().map(job=>job.id).join(',');
    await refresh();
    if(page==='map'&&!dialog.open&&!choosingPoint&&before!==openJobs().map(job=>job.id).join(','))render();
  },true);
},30000);
document.addEventListener('submit',e=>{
  const form=e.target;
  const [action,value]=(form.dataset.form||'').split(':');
  if(!action)return;
  e.preventDefault();
  const data=Object.fromEntries(new FormData(form));
  run(async()=>{
    if(action==='accountRange'){
      accountProfile.setRange(data.from,data.to);dialog.close();
    }else if(action==='accountReceipt'){
      await request(state.live?'receipts':'account/receipt',data);await refresh();render();notify('Чек добавлен');
    }else if(action==='referralLink'){
      await accountProfile.linkReferral(data.code);
    }else if(action==='incident'){
      await request(`jobs/${value}/incident`,data);
      incidents=(await request('incidents')).items;dialog.close();page='chat';render();notify('Обращение передано оператору');
    }else if(action==='profile'){
      await request('profile',data);await refresh();render();dialog.close();
      await accountProfile.reloadReferrals();
      if(inviteCode)history.replaceState(null,'',location.pathname);
      if(backToJob){const id=backToJob;backToJob=null;openJob(id);}
      notify('Анкета сохранена');
    }else if(action==='finish'){
      const job=jobById(value);
      if(state.live&&job?.type==='walk'){
        if(pendingPoints(job.id).length)await uploadPoints(job);
      }
      await request(`jobs/${value}/finish`,{checks:data,note:data.note});await refresh();
      page='tasks';tab='active';render();openJob(value);notify('Отчёт готов');
    }
  });
});
setInterval(()=>{
  const timer=document.querySelector('[data-timer]');
  if(timer)timer.textContent=duration(Date.now()-Number(timer.dataset.timer));
},1000);
try{
  const config=request('map-config').catch(()=>({}));
  if(location.pathname.startsWith('/report/')){
    const report=await request('reports/'+location.pathname.split('/').at(-1));
    app.innerHTML=`<main class="standalone">${brand}${reportContent(report,true)}</main>`;
    configureTiles((await config).tilesKey);
    attachMap(app.querySelector('.route-map'),{points:report.points});
  }else{
    app.innerHTML='<main class="standalone"><p>Загружаем задания…</p></main>';
    await refresh();configureTiles((await config).tilesKey);render();
    if(inviteCode&&state.live){page='user';await accountProfile.open('referrals');}
    else if(inviteCode&&!state.profile.name)profile();
    if(locationMode==='auto'&&navigator.permissions){
      navigator.permissions.query({name:'geolocation'}).then(permission=>{
        if(permission.state==='granted'&&page==='map'&&!choosingPoint&&locationMode==='auto'&&!position&&!dialog.open)locate();
      }).catch(()=>{});
    }
  }
}catch(error){
  app.innerHTML=`<main class="standalone"><h1>Walky Pro</h1><p>${escape(error.message)}</p><a href="${escape(error.login||'/')}">${error.login?'Перейти в кабинет Walky':'Повторить'}</a></main>`;
}
