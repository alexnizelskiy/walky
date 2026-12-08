export function createGpsUploader({read,write,send}){
  const active=new Map();
  return function flush(id){
    if(active.has(id))return active.get(id);
    const task=Promise.resolve().then(async()=>{
      let result;
      for(let batch=read(id).slice(0,100);batch.length;batch=read(id).slice(0,100)){
        const sent=new Set(batch.map(point=>point.id));
        result=await send(id,batch);
        write(id,read(id).filter(point=>!sent.has(point.id)));
      }
      return result;
    }).finally(()=>active.delete(id));
    active.set(id,task);
    return task;
  };
}
