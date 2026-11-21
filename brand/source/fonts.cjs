const fs=require('fs'),opentype=require('opentype.js'),{chromium}=require('playwright');
const out=(process.argv[2]||'font-options')+'/';fs.mkdirSync(out,{recursive:true});
const mark=fs.readFileSync(__dirname+'/out/a-colors/logo-a-6-highlighter-mono.svg','utf8').replace(/^<svg[^>]*>/,'').replace(/<\/svg>\s*$/,'');
const F=[['caveat','Caveat Bold (current)','caveat-latin-700'],['kalam','Kalam Bold','kalam-latin-700'],['patrick-hand','Patrick Hand','patrick-hand-latin-400'],['gochi-hand','Gochi Hand','gochi-hand-latin-400'],['architects-daughter','Architects Daughter','architects-daughter-latin-400'],['indie-flower','Indie Flower','indie-flower-latin-400'],['permanent-marker','Permanent Marker','permanent-marker-latin-400'],['nanum-pen-script','Nanum Pen Script','nanum-pen-script-latin-400']];
const W=540;
function txt(font,s,x,yTop,target){let p=font.getPath(s,0,0,100),bb=p.getBoundingBox();const k=target/(bb.x2-bb.x1);
 p=font.getPath(s,0,0,100*k);bb=p.getBoundingBox();return {d:`<path transform="translate(${(x-bb.x1).toFixed(1)} ${(yTop-bb.y1).toFixed(1)})" d="${p.toPathData(2)}" fill="#111111"/>`,h:bb.y2-bb.y1,k};}
const cards=[];
for(const [slug,name,file] of F){
 const font=opentype.loadSync(__dirname+`/node_modules/@fontsource/${slug}/files/${file}-normal.woff`);
 const a=txt(font,'Commonplace',470,95,W);
 const bk=font.getPath('Book',0,0,100*a.k).getBoundingBox();
 const b=txt(font,'Book',474,95+a.h+28,(bk.x2-bk.x1));
 const uy=95+a.h+28+b.h+18;
 const svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1060 440" width="1060" height="440"><svg x="20" y="30" width="420" height="380" viewBox="46 112 420 380">${mark}</svg>${a.d}${b.d}<path d="M472 ${uy} Q680 ${uy-12} 880 ${uy+2}" stroke="#FFF04D" stroke-width="10" fill="none" stroke-linecap="round"/></svg>\n`;
 fs.writeFileSync(out+`logo-with-name-${slug}.svg`,svg);cards.push([name,svg]);}
const h='<html><body style="margin:0;background:#eee;font:600 20px sans-serif"><div style="display:grid;grid-template-columns:1fr 1fr;gap:18px;padding:22px">'+cards.map(([n,s],i)=>`<div style="background:#fff;border-radius:12px;padding:10px 14px"><div style="color:#555">${i+1}. ${n}</div>${s.replace('width="1060" height="440"','width="560" height="232"')}</div>`).join('')+'</div></body></html>';
(async()=>{const b=await chromium.launch();const p=await b.newPage({viewport:{width:1230,height:600},deviceScaleFactor:2});await p.setContent(h);await p.screenshot({path:out+'font-options-overview.png',fullPage:true});await b.close();})();
