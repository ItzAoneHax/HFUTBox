// Rasterize the native adaptive layers and web icon from one vector master.
const {chromium} = require('playwright');
const fs = require('node:fs'), path = require('node:path');
const root = path.resolve(__dirname,'..');
const master = fs.readFileSync(path.join(root,'android/launcher.svg'),'utf8');
const native = 'android/res/mipmap/ic_launcher';
(async () => {
  const browser = await chromium.launch({channel:process.env.HX_BROWSER || 'msedge'});
  try {
    const p = await browser.newPage();
    await p.setContent('<style>*{margin:0}svg{display:block}</style>'+master);
    async function draw(file,size,layer,view,round) {
      await p.setViewportSize({width:size,height:size});
      await p.evaluate(({layer,view,round}) => {
        const svg = document.querySelector('svg');
        svg.setAttribute('viewBox',view);
        svg.style.borderRadius = round;
        svg.querySelector('#background').style.display = ['fg','mono'].includes(layer)?'none':'';
        svg.querySelector('#mark').style.display = layer === 'bg'?'none':'';
        svg.querySelector('#bookmark').style.display = layer === 'mono'?'none':'';
        svg.querySelector('#mark').style.filter = layer === 'mono'?'brightness(0) invert(1)':'';
      }, {layer,view,round});
      await p.screenshot({path:path.join(root,file+'.png'),omitBackground:true});
    }
    for (const layer of ['fg','mono','bg']) await draw(native+'_'+layer,432,layer,'0 0 108 108','0');
    await draw(native,192,'legacy','15 15 78 78','24%');
    await draw('favicon',128,'legacy','15 15 78 78','24%');
    await draw('docs/preview/launcher',384,'legacy','15 15 78 78','24%');
    await draw('docs/preview/round',192,'adaptive','18 18 72 72','50%');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1});
