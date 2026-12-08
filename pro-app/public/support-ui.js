import {ico} from './icons.js';

export const safe=value=>String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
export async function supportRequest(path,data){
  const res=await fetch('/api/support/'+path,data===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data)});
  const result=await res.json();
  if(!res.ok)throw Object.assign(Error(result.error),{status:res.status});
  return result;
}
const date=new Intl.DateTimeFormat('ru-RU',{dateStyle:'short',timeStyle:'short',timeZone:'Europe/Moscow'});
export function postsHtml(posts,operator=false){
  return posts.map(post=>`<article class="chat-bubble ${(post.author==='operator')===operator?'chat-own':''}">
    <small>${post.author==='operator'?'Поддержка':operator?'Исполнитель':'Вы'} · ${date.format(post.created)}</small>
    ${post.body?`<p>${safe(post.body)}</p>`:''}
    ${post.filename?`<a href="/api/support/${operator?'admin/':''}attachment?id=${post.id}">${ico('paperclip',15)} ${safe(post.filename)}</a>`:''}
  </article>`).join('');
}
const attachmentTypes='image/png,image/jpeg,image/webp,application/pdf';
const emptyChat=(title,text)=>`<div class="support-empty"><img src="/chats-empty.png" alt="" width="116" height="78"><h2>${title}</h2><p>${text}</p></div>`;
const statusLabel=thread=>thread.status==='closed'?'Закрыто':thread.subject?'На рассмотрении':'Открыто';
const heading=(name,back)=>`<header class="support-heading">${back?`<button data-support="${back}" aria-label="Назад">${ico('back',23)}</button>`:''}<h1>${name}</h1></header>`;
const menuRow=(icon,label,action,count='')=>`<button class="support-row" data-support="${action}"><span class="support-icon">${ico(icon,23)}</span><strong>${label}</strong>${count?`<b>${count}</b>`:''}${ico('arrow',18)}</button>`;

export function mountSupport(root,show,close,notify){
  let view='home',activeId=null,threads=[],photo,disposed=false,sending=false,revision=0;
  let polling=false;
  async function loadList(){
    const result=await supportRequest('threads');
    if(!disposed)threads=result.threads;
  }
  function draw(){
    if(disposed)return;
    const tickets=threads.filter(thread=>thread.subject);
    if(view==='home'){
      root.innerHTML=heading('Чаты')+`<div class="support-menu">${menuRow('headset','Поддержка','support')}${menuRow('ticket','Обращения','tickets',tickets.filter(t=>t.status==='open').length)}</div>`
        +emptyChat('Пока пусто','Здесь появятся чаты с клиентами');
    }else if(view==='tickets'){
      root.innerHTML=heading('Обращения','home')+(tickets.length?
        `<div class="support-menu">${tickets.map(t=>menuRow('ticket',`${safe(t.subject)} <small>№ ${t.id} · ${statusLabel(t)}</small>`,'ticket:'+t.id)).join('')}</div>`:
        emptyChat('Нет обращений','Если вопрос требует проверки, оператор создаст обращение из чата поддержки.'));
    }else{
      const ticket=threads.find(t=>t.id===activeId&&t.subject);
      root.innerHTML=heading(ticket?`Обращение № ${ticket.id}`:'Поддержка',view==='ticket'?'tickets':'home')+
        `<div class="chat-stream" aria-live="polite"></div><form class="chat-composer">
          <button type="button" class="chat-round" data-support="attachment" aria-label="Прикрепить файл">${ico('paperclip',22)}</button>
          <textarea name="message" rows="1" maxlength="2000" placeholder="Ваше сообщение" aria-label="Ваше сообщение"></textarea>
          <button class="chat-round chat-send" aria-label="Отправить сообщение">${ico('send',21)}</button>
          <div class="chat-file" hidden></div></form>`;
    }
  }
  async function loadConversation(){
    const generation=revision;
    const id=activeId;
    const result=id?await supportRequest('threads/'+id):null;
    if(disposed||generation!==revision||id!==activeId)return;
    const stream=root.querySelector('.chat-stream');
    if(!stream)return;
    const thread=result?.thread;
    const newMessage=!id||(thread?.status==='closed'&&view==='support');
    root.querySelector('.chat-composer').hidden=thread?.status==='closed'&&!newMessage;
    const banner=thread?.subject?`<p class="chat-status">${safe(thread.subject)} · ${statusLabel(thread)}</p>`:
      thread?.status==='closed'?'<p class="chat-status">Диалог закрыт. Новое сообщение начнёт новый диалог.</p>':'';
    const html=banner+(result?postsHtml(result.posts):'<p class="chat-bubble">Здравствуйте! Опишите ситуацию, и оператор Walky ответит здесь.</p>');
    if(stream.dataset.html!==html){
      const stick=stream.scrollHeight-stream.scrollTop-stream.clientHeight<70;
      stream.innerHTML=html;stream.dataset.html=html;
      if(stick)stream.scrollTop=stream.scrollHeight;
    }
  }
  async function navigate(next,id=null){
    if(sending)return;
    const token=++revision;
    view=next;activeId=id;photo=null;
    if(next==='support'){
      activeId=threads.find(t=>!t.subject&&t.status==='open')?.id??threads.find(t=>!t.subject)?.id??null;
    }
    draw();
    await loadList();
    if(disposed||revision!==token)return;
    if(next==='home'||next==='tickets')draw();
    else{
      if(next==='support'&&!activeId)activeId=threads.find(t=>!t.subject&&t.status==='open')?.id??null;
      await loadConversation();
    }
  }
  function attachment(){
    show(`<h1>Вложение</h1><div class="support-menu attachment-menu">${[['camera','Сделать фото','image/*','environment'],['image','Выбрать из галереи','image/*',''],['folder','Загрузить файл',attachmentTypes,'']].map(([icon,label,accept,capture])=>`<label class="support-row"><span class="support-icon">${ico(icon)}</span><strong>${label}</strong>${ico('arrow',18)}<input type="file" accept="${accept}" ${capture?`capture="${capture}"`:''} aria-label="${label}"></label>`).join('')}</div>`);
    for(const input of document.querySelectorAll('.attachment-menu input')){
      input.addEventListener('change',()=>{
        const file=input.files[0];
        if(!file)return;
        if(!attachmentTypes.split(',').includes(file.type)||file.size>2097152){notify('Выберите PNG, JPEG, WebP или PDF до 2 МБ');return;}
        photo=file;
        const chip=root.querySelector('.chat-file');
        if(chip){chip.hidden=false;chip.innerHTML=`${safe(file.name)} <button type="button" data-support="remove" aria-label="Убрать файл">${ico('close',17)}</button>`;}
        close();
      });
    }
  }
  root.addEventListener('click',event=>{
    const button=event.target.closest('[data-support]');
    if(!button)return;
    const [action,id]=button.dataset.support.split(':');
    if(action==='attachment'){attachment();return;}
    if(action==='remove'){photo=null;root.querySelector('.chat-file').hidden=true;return;}
    navigate(action,id?Number(id):null).catch(error=>notify(error.message));
  });
  root.addEventListener('submit',async event=>{
    event.preventDefault();
    if(sending)return;
    const form=event.target;
    const message=form.elements.message.value.trim();
    if(!message&&!photo)return;
    sending=true;
    const send=form.querySelector('.chat-send');
    send.disabled=true;
    try{
      const chosen=photo;
      const file=chosen?await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onerror=()=>reject(Error('Не удалось прочитать файл'));
        reader.onload=()=>resolve({name:chosen.name,type:chosen.type,data:String(reader.result).split(',')[1]});
        reader.readAsDataURL(chosen);
      }):undefined;
      const current=threads.find(t=>t.id===activeId);
      const endpoint=activeId&&current?.status!=='closed'?`threads/${activeId}/reply`:'threads';
      const result=await supportRequest(endpoint,{message,file});
      activeId=result.id;
      if(disposed)return;
      form.reset();photo=null;form.querySelector('.chat-file').hidden=true;
      await loadList();await loadConversation();
    }catch(error){if(!disposed)notify(error.message);}
    finally{sending=false;send.disabled=false;}
  });
  const timer=setInterval(async ()=>{
    if(disposed||polling||sending||document.hidden)return;
    polling=true;
    try{
      const before=JSON.stringify(threads);
      await loadList();
      if((view==='tickets'||view==='home')&&JSON.stringify(threads)!==before)draw();
      await loadConversation();
    }catch{}finally{polling=false;}
  },4000);
  navigate('home').catch(error=>notify(error.message));
  return ()=>{disposed=true;clearInterval(timer);};
}
