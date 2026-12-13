import { chromium } from "playwright";
// PW_CHROME permite usar un Chromium ya instalado (CI, contenedores).
const LANZAR = process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {};
const BASE=process.env.BASE_URL || "http://localhost:8098";
const fails=[],ok=[];const chk=(c,m)=>(c?ok:fails).push(m);
const hoy = new Date();
const iso = (d)=>`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const HOY = iso(hoy), AYER = iso(new Date(Date.now()-864e5));

const ESTRUCTURA=[
  {empresa_nombre:"AGROCORSI",campo_nombre:"INTIGUATANA",lote_nombre:"LOTE 1"},
  {empresa_nombre:"AGROCORSI",campo_nombre:"SAN PEDRO",lote_nombre:"LOTE 1"},
  {empresa_nombre:"BERTOLI VARRONE",campo_nombre:"KAKUY",lote_nombre:"KAKUY"},
];
// la base arranca con una lluvia de ayer en INTIGUATANA
let LLUVIAS=[{id:1,empresa:"AGROCORSI",campo:"INTIGUATANA",fecha:AYER,mm:12,observacion:""}];

const b=await chromium.launch(LANZAR);

const abrir = async ({offline=false}={}) => {
  const ctx=await b.newContext({viewport:{width:430,height:900}});
  const p=await ctx.newPage();
  const errs=[]; p.on("pageerror",e=>errs.push(String(e)));
  const posts=[];
  await p.route("**",r=>r.request().url().startsWith(BASE)?r.continue():r.fulfill({status:200,contentType:"application/json",body:"[]"}));
  await p.route("**/auth/v1/**",r=>r.fulfill({status:200,contentType:"application/json",
    body:JSON.stringify({access_token:"t",refresh_token:"r",expires_at:9e9,user:{id:"u1",email:"t@t.com"}})}));
  await p.route("**/rest/v1/**",r=>r.fulfill({status:200,contentType:"application/json",body:"[]"}));
  await p.route("**/rest/v1/estructura_lotes**",r=>r.fulfill({status:200,contentType:"application/json",body:JSON.stringify(ESTRUCTURA)}));
  await p.route("**/rest/v1/lluvias_manuales**", async r => {
    const req = r.request();
    if (offline) return r.abort("internetdisconnected");
    if (req.method() === "POST") {
      const body = JSON.parse(req.postData() || "[]");
      posts.push(...body);
      body.forEach(row => {
        const i = LLUVIAS.findIndex(x => x.campo===row.campo && x.fecha===row.fecha);
        if (i >= 0) LLUVIAS[i] = {...LLUVIAS[i], ...row};
        else LLUVIAS.push({ id: Date.now()+LLUVIAS.length, ...row });
      });
      return r.fulfill({status:201,contentType:"application/json",body:"[]"});
    }
    if (req.method() === "PATCH") {
      const id = Number((req.url().match(/id=eq\.(\d+)/)||[])[1]);
      const body = JSON.parse(req.postData() || "{}");
      const i = LLUVIAS.findIndex(x => x.id === id);
      if (i >= 0) LLUVIAS[i] = {...LLUVIAS[i], ...body};
      return r.fulfill({status:204,body:""});
    }
    const campo = decodeURIComponent((req.url().match(/campo=eq\.([^&]+)/)||[])[1] || "");
    return r.fulfill({status:200,contentType:"application/json",
      body:JSON.stringify(LLUVIAS.filter(x=>!campo || x.campo===campo).sort((a,b)=>b.fecha.localeCompare(a.fecha)))});
  });
  await p.addInitScript(()=>{
    localStorage.setItem("agro_monitor_session",JSON.stringify({access_token:"t",refresh_token:"r",expires_at:9999999999,user:{id:"u1",email:"t@t.com"}}));
  });
  await p.goto(BASE,{waitUntil:"domcontentloaded"});
  await p.waitForTimeout(2500);
  return {ctx,p,errs,posts};
};

// ══ A) Carga normal ══
{
  const {ctx,p,errs,posts} = await abrir();
  const tabLluvias = p.locator('button:has-text("Lluvias")').first();
  chk(await tabLluvias.count() > 0, "hay una pestaña Lluvias en la barra de abajo");
  await tabLluvias.evaluate(el=>el.click());
  await p.waitForTimeout(1200);
  const txt0 = await p.locator("body").innerText();
  chk(/PLUVI[ÓO]METRO/i.test(txt0), "abre la pantalla de lluvia");

  // elegir AGROCORSI / INTIGUATANA
  const selects = p.locator("select");
  await selects.nth(0).selectOption({label:"AGROCORSI"}).catch(()=>{});
  await p.waitForTimeout(400);
  await selects.nth(1).selectOption({label:"INTIGUATANA"}).catch(()=>{});
  await p.waitForTimeout(1200);

  const txt1 = (await p.locator("body").innerText()).replace(/\s+/g," ");
  chk(/12 mm/.test(txt1), `muestra la carga de ayer del campo (${txt1.slice(0,0)||""}12 mm)`);

  // cargar 25 mm hoy
  await p.locator('input[type="number"]').first().fill("25");
  await p.waitForTimeout(300);
  await p.locator('button:has-text("GUARDAR LLUVIA")').click();
  await p.waitForTimeout(1500);

  const enviado = posts.find(x => x.fecha === HOY);
  chk(!!enviado, `manda la carga al servidor (${JSON.stringify(posts[0]||null)})`);
  chk(enviado && enviado.mm === 25 && enviado.campo === "INTIGUATANA" && enviado.empresa === "AGROCORSI",
      `con campo, empresa y mm correctos (${JSON.stringify(enviado||{})})`);
  const txt2 = (await p.locator("body").innerText()).replace(/\s+/g," ");
  chk(/25 mm/.test(txt2), "la carga nueva aparece en la lista");
  chk(/37 mm/.test(txt2), `el acumulado suma 12 + 25 = 37 (${(txt2.match(/\d+ mm/g)||[]).join(", ")})`);
  chk(errs.length===0,"A: sin errores de JavaScript"+(errs.length?" → "+errs.slice(0,2).join(" ‖ "):""));
  await ctx.close();
}

// ══ B) Aviso de que se pisa un valor ya cargado ══
{
  const {ctx,p,errs} = await abrir();
  await p.locator('button:has-text("Lluvias")').first().evaluate(el=>el.click());
  await p.waitForTimeout(1200);
  const selects = p.locator("select");
  await selects.nth(0).selectOption({label:"AGROCORSI"}).catch(()=>{});
  await p.waitForTimeout(400);
  await selects.nth(1).selectOption({label:"INTIGUATANA"}).catch(()=>{});
  await p.waitForTimeout(1200);
  await p.locator('input[type="date"]').first().fill(AYER);
  await p.waitForTimeout(600);
  const txt = (await p.locator("body").innerText()).replace(/\s+/g," ");
  chk(/ya tiene/.test(txt) && /se reemplaza/.test(txt), `avisa que ese día ya tiene un valor (${txt.includes("ya tiene")})`);
  chk(errs.length===0,"B: sin errores de JavaScript"+(errs.length?" → "+errs.slice(0,2).join(" ‖ "):""));
  await ctx.close();
}

// ══ C) Sin señal: queda en el teléfono ══
{
  const {ctx,p,errs} = await abrir({offline:true});
  await p.locator('button:has-text("Lluvias")').first().evaluate(el=>el.click());
  await p.waitForTimeout(1200);
  const selects = p.locator("select");
  await selects.nth(0).selectOption({label:"BERTOLI VARRONE"}).catch(()=>{});
  await p.waitForTimeout(400);
  await p.locator('input[type="number"]').first().fill("18");
  await p.waitForTimeout(300);
  await p.locator('button:has-text("GUARDAR LLUVIA")').click();
  await p.waitForTimeout(1500);
  const txt = (await p.locator("body").innerText()).replace(/\s+/g," ");
  chk(/Sin conexi[óo]n/.test(txt), `avisa que no hay señal (${txt.slice(0,0)}${/Sin conexi/.test(txt)})`);
  chk(/esperando se[ñn]al/.test(txt), "dice que queda esperando señal");
  const cola = await p.evaluate(()=>JSON.parse(localStorage.getItem("agro_lluvias_queue")||"[]"));
  chk(cola.length===1 && cola[0].mm===18 && cola[0].campo==="KAKUY",
      `la carga quedó guardada en el teléfono (${JSON.stringify(cola)})`);
  chk(errs.length===0,"C: sin errores de JavaScript"+(errs.length?" → "+errs.slice(0,2).join(" ‖ "):""));
  await ctx.close();
}

// ══ D) Vuelve la señal: la cola se manda sola ══
{
  const {ctx,p,errs,posts} = await abrir();
  await p.evaluate(([h])=>{
    localStorage.setItem("agro_lluvias_queue", JSON.stringify([{empresa:"BERTOLI VARRONE",campo:"KAKUY",fecha:h,mm:18,observacion:null,_queued_at:new Date().toISOString()}]));
  },[HOY]);
  await p.reload({waitUntil:"domcontentloaded"});
  await p.waitForTimeout(2500);
  await p.locator('button:has-text("Lluvias")').first().evaluate(el=>el.click());
  await p.waitForTimeout(2000);
  const cola = await p.evaluate(()=>JSON.parse(localStorage.getItem("agro_lluvias_queue")||"[]"));
  chk(cola.length===0, `al volver la señal la cola se vacía (quedaron ${cola.length})`);
  chk(posts.some(x=>x.mm===18 && x.campo==="KAKUY"), `y la carga llegó al servidor (${JSON.stringify(posts)})`);
  chk(errs.length===0,"D: sin errores de JavaScript"+(errs.length?" → "+errs.slice(0,2).join(" ‖ "):""));
  await ctx.close();
}

await b.close();
console.log("\n✓ PASA ("+ok.length+")");ok.forEach(o=>console.log("   "+o));
if(fails.length){console.log("\n✗ FALLA ("+fails.length+")");fails.forEach(f=>console.log("   "+f));process.exit(1);}
console.log("\nTODO OK");
