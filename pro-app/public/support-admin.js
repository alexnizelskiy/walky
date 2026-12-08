import {postsHtml,safe,supportRequest} from './support-ui.js';
const app=document.querySelector('#operator');
const api=(path,data)=>supportRequest('admin/'+path,data);
let selected,busy=false,loginRequired=false,view='support';
function status(message){
  const output=app.querySelector('[role=status]');
  if(output)output.textContent=message;
}
function login(){
  loginRequired=true;
  app.innerHTML='<h1>Поддержка Walky</h1><form data-form="login"><label>Ключ оператора<input type="password" name="key" required></label><button class="primary">Войти</button></form><p role="status"></p>';
}
const tabs=`<div class="filters"><button class="filter" data-view="support">Диалоги</button><button class="filter" data-view="profile">Новости и операции</button></div>`;
async function accountView(){
  const {people,news}=await api('account');
  if(view!=='profile')return;
  app.innerHTML=`<h1>Профили Walky</h1>${tabs}<p role="status"></p><div class="operator-layout">
    <section><h2>Публикация новости</h2><form data-form="news"><label>Заголовок<input name="title" maxlength="120" required></label>
    <label>Текст<textarea name="body" maxlength="6000" required></textarea></label><label>Изображение до 2 МБ<input name="file" type="file" accept="image/png,image/jpeg,image/webp"></label><button class="primary">Опубликовать</button></form>
    <div class="job-list">${news.map(post=>`<article class="panel"><strong>${safe(post.title)}</strong></article>`).join('')}</div></section>
    <section><h2>История расчётов</h2><p class="muted">Запись операции в демо. Деньги через эту форму не переводятся.</p>
    ${people.length?`<form data-form="operations"><label>Исполнитель<select name="workerId" required>${people.map(person=>`<option value="${person.id}">${safe(person.name)} · № ${person.id} · остаток ${(person.balance/100).toLocaleString('ru-RU')} ₽</option>`).join('')}</select></label>
    <label>Тип<select name="kind"><option value="payout">Зарегистрированный вывод</option><option value="deduction">Удержание</option></select></label>
    <label>Сумма, ₽<input name="amount" inputmode="decimal" required></label><label>Основание<input name="note" maxlength="180" required></label><button class="primary">Записать операцию</button></form>`:'<p class="muted">Зарегистрированных исполнителей пока нет.</p>'}
    </section></div>`;
}
async function refresh(){
  try{
    if(view==='profile'){await accountView();return;}
    const {threads}=await api('threads');
    if(!app.querySelector('.operator-queue')){
      app.innerHTML=`<h1>Поддержка Walky</h1>${tabs}<p role="status"></p><div class="operator-layout"><aside class="operator-queue"></aside><section class="operator-detail"></section></div>`;
    }
    const queue=app.querySelector('.operator-queue');
    const queueHtml='<h2>Очередь сообщений</h2>'+ (threads.map(t=>`<button data-thread="${t.id}" class="row"><span><strong>${safe(t.subject||t.name||'Исполнитель')} · № ${t.id}</strong><small>${t.status==='closed'?'Закрыто':t.subject?'Обращение':'Диалог'} · ${safe(t.preview||'Вложение')}</small></span></button>`).join('')||'<p class="muted">Сообщений пока нет.</p>');
    if(queue.dataset.html!==queueHtml){queue.innerHTML=queueHtml;queue.dataset.html=queueHtml;}
    if(!selected)return;
    const id=selected;
    const {thread,posts}=await api('threads/'+id);
    if(id!==selected)return;
    const detail=app.querySelector('.operator-detail');
    const key=`${id}:${thread.status}:${thread.subject}`;
    if(detail.dataset.key!==key){
      detail.dataset.key=key;
      detail.innerHTML=`<h2>${safe(thread.subject||'Диалог')} · № ${id}</h2><div class="operator-posts"></div>${thread.status==='closed'?'<p>Закрыто</p>':`
        <form data-form="reply"><label>Ответ<textarea name="message" maxlength="2000" required></textarea></label><button class="primary">Отправить ответ</button></form>
        ${thread.subject?'':`<form data-form="ticket"><label>Тема обращения<input name="subject" maxlength="120" required></label><button class="secondary">Создать обращение</button></form>`}
        <button class="secondary operator-close" data-close>Закрыть диалог</button>`}`;
    }
    const log=detail.querySelector('.operator-posts');
    const html=postsHtml(posts,true);
    if(log.dataset.html!==html){log.innerHTML=html;log.dataset.html=html;log.scrollTop=log.scrollHeight;}
  }catch(error){if(error.status===401)login();else status(error.message);}
}
app.addEventListener('click',async event=>{
  const target=event.target.closest('[data-thread],[data-close],[data-view]');
  if(!target||busy)return;
  if(target.dataset.view){view=target.dataset.view;await refresh();return;}
  if(target.dataset.thread){selected=Number(target.dataset.thread);await refresh();return;}
  busy=true;
  try{await api(`threads/${selected}/close`,{});await refresh();}
  catch(error){status(error.message);}finally{busy=false;}
});
app.addEventListener('submit',async event=>{
  event.preventDefault();
  if(busy)return;
  busy=true;
  const form=event.target;
  const action=form.dataset.form;
  try{
    const data=Object.fromEntries(new FormData(form));
    if(action==='news'){
      const photo=data.file;
      delete data.file;
      if(photo.size){
        if(photo.size>2097152)throw Error('Размер изображения должен быть до 2 МБ');
        data.file=await new Promise((resolve,reject)=>{
          const reader=new FileReader();
          reader.onerror=()=>reject(Error('Не удалось прочитать изображение'));
          reader.onload=()=>resolve({type:photo.type,data:String(reader.result).split(',')[1]});
          reader.readAsDataURL(photo);
        });
      }
    }
    const route=['login','news','operations'].includes(action)?action:`threads/${selected}/${action}`;
    await api(route,data);
    loginRequired=false;form.reset();await refresh();
    if(action==='news'||action==='operations')status(action==='news'?'Новость опубликована':'Операция записана');
  }catch(error){status(error.message);}finally{busy=false;}
});
setInterval(()=>{if(view==='support'&&!busy&&!loginRequired&&!document.hidden)refresh();},4000);
await refresh();
