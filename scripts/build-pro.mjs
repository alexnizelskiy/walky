import { cp, mkdir, readFile, writeFile } from 'node:fs/promises';

const source=new URL('../pro-app/',import.meta.url);
const target=new URL('../public/walky-pro/',import.meta.url);
const prefix='/walky-pro/';
await mkdir(target,{recursive:true});
await cp(new URL('public/',source),target,{
  recursive:true,
  filter:path=>!/(?:^|[/\\])support-admin[.]/.test(path)
});
await cp(new URL('domain.mjs',source),new URL('domain.mjs',target));
for(const name of ['index.html','offer.html','app.js','profile.js','academy.js','map.js','trip.js']){
  const file=new URL(name,target);
  let text=await readFile(file,'utf8');
  text=text.replace(/(["'])\/(?!\/)((?:[\w-]+\.)+(?:js|mjs|json|html|css|svg|png|webmanifest))(?=["'])/g, '$1'+prefix+'$2')
    .replace('src="/service-', 'src="'+prefix+'service-')
    .replace('src="/${img}', 'src="'+prefix+'${img}');
  if(name==='app.js'){
    text=text.replace("fetch('/api/'+path", "fetch('/api/pro/'+path")
      .replace("escape(error.login||'/')", "escape(error.login||'/pro')");
  }
  if(name==='profile.js')text=text.replace("new URL('/',location.href)", "new URL('/pro',location.href)");
  await writeFile(file,text);
}
const file=new URL('manifest.webmanifest',target);
const manifest=JSON.parse(await readFile(file,'utf8'));
manifest.id='/pro';
manifest.start_url='/pro';
manifest.icons.forEach(icon=>{icon.src=prefix+icon.src.slice(1);});
await writeFile(file,JSON.stringify(manifest));
