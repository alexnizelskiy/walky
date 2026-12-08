import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createGpsUploader} from './public/gps-queue.js';

test('GPS queue drains sequentially and keeps unconfirmed points after a disconnect',async()=>{
  let queue=Array.from({length:205},(_,id)=>({id}));
  let disconnected=true;
  const received=[];
  const flush=createGpsUploader({
    read:()=>queue,
    write:(_id,points)=>{queue=points;},
    send:async(_id,batch)=>{
      if(batch[0].id===100&&disconnected)throw Error('offline');
      received.push(...batch.map(point=>point.id));
      if(batch[0].id===0)queue.push({id:205});
      return batch.length;
    }
  });
  const first=flush('walk');
  assert.equal(flush('walk'),first);
  await assert.rejects(first,/offline/);
  assert.equal(queue.length,106);
  disconnected=false;
  assert.equal(await flush('walk'),6);
  assert.deepEqual(received,Array.from({length:206},(_,id)=>id));
  assert.equal(queue.length,0);
});
