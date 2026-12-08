const defaultCenter={lat:47.227,lng:39.732};
const TILE=256;
const osmTileUrl=(zoom,x,y)=>`https://tile.openstreetmap.org/${zoom}/${x}/${y}.png`;
let tilesKey='';
export function configureTiles(key){tilesKey=key||'';}
const localMap=fetch('/rostov-map.json').then(res=>res.json()).catch(()=>null);
const mapStyles={
  water:['#aecbd7',1],river:['#a4c5d5',9],park:['#c3d9b8',1],
  residential:['#faf9f1',1.2],unclassified:['#f9f8eb',1.6],
  tertiary:['#fff8df',2.4],secondary:['#f9e3b5',3],primary:['#f4d398',4]
};
function drawLocalMap(canvas,features,w,h,origin,zoom){
  const ratio=window.devicePixelRatio||1;
  canvas.width=w*ratio;canvas.height=h*ratio;
  canvas.style.width=w+'px';canvas.style.height=h+'px';
  const ctx=canvas.getContext('2d');ctx.scale(ratio,ratio);
  ctx.lineJoin='round';ctx.lineCap='round';
  for(const [kind,[color,width]] of Object.entries(mapStyles)){
    ctx.beginPath();
    for(const [type,points] of features){
      if(type!==kind)continue;
      points.forEach(([lat,lng],i)=>{
        const p=project({lat,lng},zoom);
        if(i===0)ctx.moveTo(p.x-origin.x,p.y-origin.y);
        else ctx.lineTo(p.x-origin.x,p.y-origin.y);
      });
    }
    ctx.lineWidth=width*Math.max(0.7,Math.min(3,2**((zoom-13)/2)));
    if(kind==='water'||kind==='park'){ctx.fillStyle=color;ctx.fill();}
    else{ctx.strokeStyle=color;ctx.stroke();}
  }
}
function project({lat,lng},z) {
  const size=TILE*2**z;
  const sin=Math.sin(Math.max(-85,Math.min(85,lat))*Math.PI/180);
  return {x:(lng+180)/360*size,y:(0.5-Math.log((1+sin)/(1-sin))/(4*Math.PI))*size};
}
function unproject({x,y},z){
  const size=TILE*2**z;
  return {lng:x/size*360-180,lat:Math.atan(Math.sinh(Math.PI*(1-2*y/size)))*180/Math.PI};
}
export function attachMap(el,{jobs=[],points=[],position,selected,onSelect,onLocate,view={},markerSize=1,cluster=false,interactive=true,wayfinding=false,direct=false,destination}){
  if(!el)return;
  let zoom=view.zoom??(points.length?(wayfinding?17:16):el.clientWidth<375?12:13);
  let center=project(view.center??points.at(-1)??defaultCenter,zoom);
  if(!view.center&&points.length>1){
    for(;zoom>=3;zoom--){
      const projected=points.map(point=>project(point,zoom));
      const boundaries=projected.reduce((bounds,p)=>({
        left:Math.min(bounds.left,p.x),right:Math.max(bounds.right,p.x),
        top:Math.min(bounds.top,p.y),bottom:Math.max(bounds.bottom,p.y)
      }),{left:Infinity,right:-Infinity,top:Infinity,bottom:-Infinity});
      center={x:(boundaries.left+boundaries.right)/2,y:(boundaries.top+boundaries.bottom)/2};
      if(zoom===3||((boundaries.right-boundaries.left)<el.clientWidth-48&&(boundaries.bottom-boundaries.top)<el.clientHeight-48))break;
    }
  }
  let bearing=view.bearing??0;
  const surface=el.querySelector('.map-surface');
  const overlay=el.querySelector('.map-overlay');
  const attribution=el.querySelector('.attribution');
  const compass=el.querySelector('[data-map-north]');
  const fallback=document.createElement('canvas');
  fallback.className='local-map';surface.append(fallback);
  let features,disposed=false;
  const key=tilesKey;
  if(key&&attribution&&!attribution.querySelector('[data-2gis]')){
    const credit=document.createElement('a');
    credit.dataset['2gis']='';credit.href='https://2gis.ru/';credit.target='_blank';credit.rel='noopener';credit.textContent='© 2ГИС';
    attribution.prepend(credit,document.createTextNode(' · '));
  }
  localMap.then(data=>{if(disposed||!el.isConnected||!data)return;features=data;draw();});
  const tileNodes=new Map();
  const status=document.createElement('span');
  status.className='map-status';status.textContent='Загружаем подложку карты…';
  el.append(status);
  function updateTiles(){
    const tiles=[...tileNodes.values()];
    const loaded=tiles.some(img=>img.complete&&img.naturalWidth);
    const failed=tiles.some(img=>img.hidden);
    const localCoverage=features&&zoom>=12&&center.x>=project({lat:47.207,lng:39.68},zoom).x&&center.x<=project({lat:47.2465,lng:39.7725},zoom).x&&center.y>=project({lat:47.2465,lng:39.68},zoom).y&&center.y<=project({lat:47.207,lng:39.7725},zoom).y;
    status.hidden=loaded&&!failed;
    status.textContent=localCoverage?'OpenStreetMap · схема улиц':failed?'Подложка частично недоступна':'Загружаем подложку карты…';
  }
  function draw(){
    const viewportWidth=el.clientWidth,viewportHeight=el.clientHeight;
    if(!viewportWidth||!viewportHeight)return;
    const angle=bearing*Math.PI/180;
    const cos=Math.abs(Math.cos(angle)),sin=Math.abs(Math.sin(angle));
    const w=Math.ceil(viewportWidth*cos+viewportHeight*sin),h=Math.ceil(viewportWidth*sin+viewportHeight*cos);
    for(const layer of [surface,overlay]){
      layer.style.inset=`${(viewportHeight-h)/2}px auto auto ${(viewportWidth-w)/2}px`;
      layer.style.width=w+'px';layer.style.height=h+'px';
      layer.style.transform=`rotate(${bearing}deg)`;
    }
    if(compass)compass.style.setProperty('--bearing',bearing+'deg');
    const origin={x:center.x-w/2,y:center.y-h/2};
    const screen=p=>({x:p.x-origin.x,y:p.y-origin.y});
    const wanted=new Set();
    for(let x=Math.floor(origin.x/TILE);x<=Math.floor((origin.x+w)/TILE);x++){
      for(let y=Math.floor(origin.y/TILE);y<=Math.floor((origin.y+h)/TILE);y++){
        const count=2**zoom;
        if(y<0||y>=count)continue;
        const key=`${zoom}/${x}/${y}`;
        wanted.add(key);
        if(!tileNodes.has(key)){
          const img=new Image();
          img.alt='';img.draggable=false;img.className='tile';
          img.referrerPolicy='strict-origin-when-cross-origin';
          const tileX=((x%count)+count)%count;
          const fallbackUrl=osmTileUrl(zoom,tileX,y);
          img.onload=updateTiles;
          img.onerror=()=>{
            if(key&&img.src!==fallbackUrl){img.src=fallbackUrl;return;}
            img.hidden=true;updateTiles();
          };
          const source=key&&zoom<=18?`https://tile0.maps.2gis.com/v2/tiles/online_sd/${zoom}/${tileX}/${y}.png?key=${encodeURIComponent(key)}`:fallbackUrl;
          img.src=source;
          surface.append(img);tileNodes.set(key,img);
        }
        const img=tileNodes.get(key);
        const p=screen({x:x*TILE,y:y*TILE});
        img.style.transform=`translate(${Math.round(p.x)}px,${Math.round(p.y)}px)`;
      }
    }
    for(const [key,img] of tileNodes)if(!wanted.has(key)){img.remove();tileNodes.delete(key);}
    if(features)drawLocalMap(fallback,features,w,h,origin,zoom);
    updateTiles();
    overlay.replaceChildren();
    function place(node,location){
      const p=screen(project(location,zoom));
      node.style.left=p.x+'px';node.style.top=p.y+'px';overlay.append(node);
    }
    if(points.length){
      const canvas=document.createElement('canvas');
      const ratio=window.devicePixelRatio||1;
      canvas.width=w*ratio;canvas.height=h*ratio;
      canvas.style.width=w+'px';canvas.style.height=h+'px';overlay.append(canvas);
      const ctx=canvas.getContext('2d');ctx.scale(ratio,ratio);
      ctx.beginPath();
      points.forEach((point,i)=>{
        const p=screen(project(point,zoom));
        if(!i||point.segment)ctx.moveTo(p.x,p.y);else ctx.lineTo(p.x,p.y);
      });
      ctx.lineJoin='round';ctx.lineCap='round';ctx.lineWidth=9;ctx.strokeStyle='#fff';ctx.stroke();
      ctx.lineWidth=5;ctx.strokeStyle=wayfinding?'#d66b29':'#227451';
      if(direct)ctx.setLineDash([7,8]);
      ctx.stroke();
      for(const point of wayfinding?[points[0]]:[points[0],points.at(-1)]){
        const node=document.createElement('span');node.className='route-dot';place(node,point);
      }
    }
    if(destination){
      const marker=document.createElement('span');
      marker.className='trip-destination';
      marker.style.setProperty('--pin-bearing',-bearing+'deg');
      place(marker,destination);
    }
    if(position){
      if(Number.isFinite(position.accuracy)&&position.accuracy>0){
        const centerPoint=project(position,zoom);
        const edge=project({...position,lat:position.lat+position.accuracy/111195},zoom);
        const circle=document.createElement('span');
        circle.className='location-accuracy';
        circle.style.setProperty('--accuracy-diameter',`${Math.max(14,2*Math.abs(centerPoint.y-edge.y))}px`);
        place(circle,position);
      }
      const dot=document.createElement('span');
      dot.className='location-dot';
      place(dot,position);
    }
    const groups=[];
    for(const job of jobs){
      const p=project(job,zoom);
      const group=cluster&&groups.find(g=>Math.hypot(g.p.x-p.x,g.p.y-p.y)<52);
      if(group) group.jobs.push(job);else groups.push({p,jobs:[job]});
    }
    for(const group of groups){
      const [job]=group.jobs;
      const button=document.createElement('button');
      button.type='button';
      button.className=`pin ${job.type} ${selected===job.id?'selected':''}`;
      button.style.setProperty('--pin-scale',markerSize);
      button.style.setProperty('--pin-bearing',-bearing+'deg');
      button.textContent=group.jobs.length>1?`${group.jobs.length} задания`:`${job.pay.toLocaleString('ru-RU')} ₽`;
      button.setAttribute('aria-label',group.jobs.length>1?'Приблизить группу заданий':`${job.pet}, ${button.textContent}`);
      button.onclick=()=>{
        if(group.jobs.length>1&&zoom<19){center=project(job,zoom);scale(1);}
        else onSelect?.(job.id);
      };
      place(button,job);
    }
    view.center=unproject(center,zoom);view.center.lng=((view.center.lng+180)%360+360)%360-180;view.zoom=zoom;view.bearing=bearing;
  }
  function scale(direction){
    const next=Math.max(3,Math.min(19,zoom+direction));
    center=project(unproject(center,zoom),next);zoom=next;draw();
  }
  const touches=new Map();
  let gesture;
  function geometry(){
    const [a,b]=touches.values();
    return {span:Math.hypot(b.x-a.x,b.y-a.y),angle:Math.atan2(b.y-a.y,b.x-a.x)*180/Math.PI};
  }
  function pan(dx,dy){
    const angle=-bearing*Math.PI/180;
    center.x+=dx*Math.cos(angle)-dy*Math.sin(angle);
    center.y=Math.max(0,Math.min(TILE*2**zoom,center.y+dx*Math.sin(angle)+dy*Math.cos(angle)));
    draw();
  }
  const listeners=new AbortController();
  if(interactive){
    surface.onpointerdown=e=>{
      if(e.button!==0)return;
      touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
      surface.setPointerCapture(e.pointerId);
      if(touches.size===2)gesture={...geometry(),zoom,bearing};
    };
    surface.onpointermove=e=>{
      const last=touches.get(e.pointerId);
      if(!last)return;
      touches.set(e.pointerId,{x:e.clientX,y:e.clientY});
      if(touches.size===1){pan(last.x-e.clientX,last.y-e.clientY);return;}
      if(touches.size!==2||!gesture)return;
      const {span,angle}=geometry();
      bearing=(gesture.bearing+angle-gesture.angle)%360;
      const target=Math.max(3,Math.min(19,gesture.zoom+Math.round(Math.log2(Math.max(span,1)/Math.max(gesture.span,1)))));
      if(target!==zoom)scale(target-zoom);else draw();
    };
    surface.onpointerup=surface.onpointercancel=surface.onlostpointercapture=e=>{
      touches.delete(e.pointerId);
      if(touches.size<2)gesture=undefined;
    };
    surface.addEventListener('wheel',e=>{
      e.preventDefault();
      if(e.shiftKey){bearing=(bearing+Math.sign(e.deltaY)*12)%360;draw();}
      else if(e.deltaY)scale(-Math.sign(e.deltaY));
    },{passive:false,signal:listeners.signal});
    surface.tabIndex=0;
    surface.setAttribute('role','region');
    surface.setAttribute('aria-label','Перемещение по карте');
    surface.onkeydown=e=>{
      const directions={ArrowLeft:[-32,0],ArrowRight:[32,0],ArrowUp:[0,-32],ArrowDown:[0,32]};
      if(directions[e.key]){e.preventDefault();pan(...directions[e.key]);}
      else if(e.key==='+'||e.key==='-'){e.preventDefault();scale(e.key==='+'?1:-1);}
    };
    compass?.addEventListener('click',()=>{bearing=0;draw();},{signal:listeners.signal});
    el.querySelector('[data-map-locate]')?.addEventListener('click',()=>onLocate?.(),{signal:listeners.signal});
  }
  const observer=new ResizeObserver(()=>{if(!el.isConnected)observer.disconnect();else draw();});
  observer.observe(el);
  draw();
  return ()=>{
    disposed=true;listeners.abort();observer.disconnect();status.remove();
    if(interactive){
      surface.onpointerdown=surface.onpointermove=surface.onpointerup=null;
      surface.onpointercancel=surface.onlostpointercapture=surface.onkeydown=null;
    }
    surface.replaceChildren();overlay.replaceChildren();
  };
}
