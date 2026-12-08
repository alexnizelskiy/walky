import {ico} from './icons.js';
const systemTheme=matchMedia('(prefers-color-scheme: dark)');
export const effectiveTheme=settings=>settings.theme==='system'?(systemTheme.matches?'dark':'light'):settings.theme;
export function watchSystemTheme(callback){systemTheme.addEventListener('change',callback);}

export async function revealTheme(apply,next,trigger){
  if(!document.startViewTransition||matchMedia('(prefers-reduced-motion: reduce)').matches){
    apply();
    return;
  }
  const bounds=trigger?.getBoundingClientRect();
  const x=bounds?bounds.left+bounds.width/2:innerWidth/2;
  const y=bounds?bounds.top+bounds.height/2:0;
  const r=Math.hypot(Math.max(x,innerWidth-x),Math.max(y,innerHeight-y));
  const root=document.documentElement;
  root.dataset.themeTransition=next;
  try{
    const transition=document.startViewTransition(apply);
    await transition.ready;
    const open=`circle(${r}px at ${x}px ${y}px)`,closed=`circle(0px at ${x}px ${y}px)`;
    root.animate({clipPath:next==='dark'?[closed,open]:[open,closed]},{
      duration:450,easing:'cubic-bezier(.45,0,.55,1)',fill:'both',
      pseudoElement:next==='dark'?'::view-transition-new(root)':'::view-transition-old(root)'
    });
    await transition.finished;
  }catch{apply();}
  finally{delete root.dataset.themeTransition;}
}

export function settingsScreen(settings){
  return `<section class="preferences">
    <h2>Тема</h2>
    <div class="theme-choices" role="group" aria-label="Тема приложения">
      ${[['light','Светлая'],['dark','Тёмная']].map(([value,label])=>`<button data-action="themeChoice:${value}" aria-pressed="${settings.theme===value}">
      <span class="theme-sample sample-${value}" aria-hidden="true"><i></i><i></i><i></i></span><strong>${label}</strong></button>`).join('')}
    </div>
    <label class="preference-row"><span>Как в системе</span><input type="checkbox" class="preference-switch" data-setting="system" ${settings.theme==='system'?'checked':''}></label>
    <h2>Карта и язык</h2>
    <label class="preference-row"><span>Кластеризация</span><input type="checkbox" class="preference-switch" data-setting="cluster" ${settings.cluster?'checked':''}></label>
    <button class="preference-row" data-action="language"><span>Язык<small>Русский</small></span>${ico('arrow',18)}</button>
    <label class="preference-scale"><span>Масштаб иконок на карте <output>${settings.marker.toFixed(2).replace('.',',')}</output></span>
      <input type="range" data-setting="marker" min=".25" max="1" step=".05" value="${Math.max(.25,Math.min(1,settings.marker))}">
      <span class="scale-labels"><span>0,25</span><span>1,00</span></span></label>
  </section>`;
}
