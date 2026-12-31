const path=require('path');const root=process.argv[2],out=process.argv[3];
const {_electron}=require(path.join(root,'node_modules/playwright-core'));
(async()=>{
 const app=await _electron.launch({executablePath:path.join(root,'node_modules/electron/dist/electron.exe'),args:[root,'--user-data-dir='+path.join(out,'ud'+Date.now())],timeout:30000});
 try{
 const p=await app.firstWindow();const logs=[];p.on('console',m=>logs.push(m.type()+': '+m.text()));p.on('pageerror',e=>logs.push('ERR '+e.message));
 await p.waitForSelector('.sheet use');await p.waitForTimeout(150);
 const s=n=>p.screenshot({path:path.join(out,n+'.png')});
 await s('1-inicio');await p.click('#print');await p.waitForTimeout(150);await s('5-verificando');await p.keyboard.press('Escape');
 await p.click('#add');await p.keyboard.type('Barra de Proteína Crocante sabor Amendoim 12 unidades');
 await p.fill('[data-field=brand]','Hero Nutrition');await p.fill('[data-field=price]','1299,9');await p.fill('[data-field=qty]','30');await p.press('[data-field=qty]','Tab');
 await p.waitForTimeout(150);await s('2-lista');
 await p.click('#settings summary');await p.evaluate(()=>document.querySelector('.panel-scroll').scrollTo(0,9999));await p.click('#next');await p.waitForTimeout(700);await s('3-ajustes');
 await p.click('#print');await p.waitForSelector('#print-go:not([disabled])',{timeout:15000});await s('4-imprimir');
 console.log(logs.join('\n')||'sem erros', await p.textContent('#sum-main'), await p.textContent('#sum-detail'));
 }finally{await app.close();}
})().catch(e=>{console.error(e);process.exit(1)});
