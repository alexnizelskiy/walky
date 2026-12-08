export function coreApi({json,body,fail}){
  const configured=process.env.WALKY_CORE_URL;
  if(!configured)return null;
  const configuredUrl=new URL(configured);
  if(configuredUrl.origin!==configured.replace(/\/$/,'')||
    (configuredUrl.protocol!=='https:'&&!(configuredUrl.protocol==='http:'&&['localhost','127.0.0.1'].includes(configuredUrl.hostname)))){
    throw new Error('WALKY_CORE_URL must be an HTTPS origin or a local HTTP origin');
  }
  const origin=configuredUrl.origin;
  return async (req,res,path)=>{
    const direct=path.match(/^\/api\/(state|notifications|receipts|incidents|referrals(?:\/(?:link|claim))?|jobs\/[\w-]+\/(reserve|start|finish|cancel|points|incident))$/);
    if(!direct)throw fail(404,'Действие доступно в основном кабинете Walky');
    if(req.method!=='GET'&&req.method!=='POST')throw fail(405,'Метод недоступен');
    if(req.method==='POST'&&req.headers.origin&&new URL(req.headers.origin).host!==req.headers.host){
      throw fail(403,'Запрос отклонён');
    }
    const token=req.headers.cookie?.match(/(?:^|; )walky_session=([a-f0-9]{64})(?:;|$)/)?.[1];
    if(!token)return json(res,{error:'Войдите в Walky',login:origin+'/cabinet'},401);
    let response,result;
    const payload=req.method==='POST'?JSON.stringify(await body(req,32000)):undefined;
    try{
      response=await fetch(origin+'/api/pro/'+direct[1],{
        method:req.method,body:payload,redirect:'error',signal:AbortSignal.timeout(10000),
        headers:{Cookie:'walky_session='+token,...(payload?{'Content-Type':'application/json'}:{})}
      });
      result=await response.json();
    }catch{throw fail(502,'Основной сервер Walky временно недоступен');}
    if(response.ok&&direct[1]==='state'){
      result.live=true;
      result.portal=origin+'/cabinet';
    }
    if(response.status===401||response.status===403)result.login=origin+'/cabinet';
    return json(res,result,response.status);
  };
}
