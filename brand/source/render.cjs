const { chromium } = require('playwright'); const fs=require('fs');
(async()=>{const b=await chromium.launch();const dir=process.argv[2];
for(const f of fs.readdirSync(dir).filter(f=>f.endsWith('.svg'))){
 const s=fs.readFileSync(dir+'/'+f,'utf8');const m=s.match(/width="(\d+)" height="(\d+)"/);
 const p=await b.newPage({viewport:{width:+m[1],height:+m[2]},deviceScaleFactor:2});
 await p.setContent(`<html><body style="margin:0;background:#fff">${s}</body></html>`);
 await p.screenshot({path:dir+'/'+f.replace('.svg','.png'),omitBackground:false});await p.close();}
await b.close();})();
