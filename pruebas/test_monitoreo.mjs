// App del monitoreador — CARGA DE UN MONITOREO.
//
// Es lo que hace el monitoreador todo el día en el campo. Verifica el camino
// completo: elegir empresa → campo → lote → cultivo, cargar plagas, enviar, y
// que lo que llega a la base sea lo que se cargó.
//
// También el caso que más duele: SIN SEÑAL. Ahí el monitoreo tiene que quedar
// guardado en el teléfono y salir solo cuando vuelve la señal. Si eso falla se
// pierde un día de recorrida y nadie se entera hasta el otro día.
import { chromium } from "playwright";
// PW_CHROME permite usar un Chromium ya instalado (CI, contenedores).
const LANZAR = process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {};
const BASE = process.env.BASE_URL || "http://localhost:8098";
const fails=[],ok=[];const chk=(c,m)=>(c?ok:fails).push(m);

const ESTRUCTURA = [
  { empresa_nombre:"AGROCORSI", campo_nombre:"INTIGUATANA", lote_nombre:"LOTE 1" },
  { empresa_nombre:"AGROCORSI", campo_nombre:"INTIGUATANA", lote_nombre:"LOTE 3" },
  { empresa_nombre:"BERTOLI VARRONE", campo_nombre:"KAKUY", lote_nombre:"KAKUY" },
];

const b = await chromium.launch(LANZAR);

// Abre la app como un celular. `offline` corta solo las llamadas a monitoreos,
// que es lo que pasa en el campo: el teléfono cree que hay señal pero no sale.
const abrir = async ({ offline = false } = {}) => {
  const ctx = await b.newContext({ viewport:{ width:430, height:900 } });
  const p = await ctx.newPage();
  const errs=[]; p.on("pageerror", e => errs.push(String(e)));
  const enviados = [];
  const json = d => ({ status:200, contentType:"application/json", body:JSON.stringify(d) });
  await p.route("**", r => r.request().url().startsWith(BASE) ? r.continue() : r.fulfill(json([])));
  await p.route("**/auth/v1/**", r => r.fulfill(json({access_token:"t",refresh_token:"r",expires_at:9e9,user:{id:"u1",email:"t@t.com"}})));
  await p.route("**/rest/v1/**", r => r.fulfill(json([])));
  await p.route("**/rest/v1/estructura_lotes**", r => r.fulfill(json(ESTRUCTURA)));
  await p.route("**/rest/v1/monitoreos**", async r => {
    if (offline) return r.abort("internetdisconnected");
    if (r.request().method() === "POST") {
      const body = JSON.parse(r.request().postData() || "[]");
      enviados.push(...(Array.isArray(body) ? body : [body]));
      return r.fulfill({ status:201, contentType:"application/json",
                         body: JSON.stringify([{ id: 900 + enviados.length }]) });
    }
    return r.fulfill(json([]));
  });
  await p.addInitScript(() => {
    localStorage.setItem("agro_monitor_session", JSON.stringify({access_token:"t",refresh_token:"r",expires_at:9999999999,user:{id:"u1",email:"t@t.com"}}));
  });
  await p.goto(BASE, { waitUntil:"networkidle" });
  await p.waitForTimeout(1500);
  return { ctx, p, errs, enviados };
};

// Los desplegables de esta app no son <select>: son divs que se abren al
// tocarlos. Para elegir hay que tocar el campo y después la opción.
//
// OJO: las etiquetas de los campos obligatorios llevan un asterisco
// ("Empresa *"), así que se busca por el principio del texto y no por el
// texto exacto.
const elegir = async (p, etiqueta, opcion) => {
  await p.evaluate(([et]) => {
    const lab = [...document.querySelectorAll("div")]
      .find(d => d.children.length === 0 &&
                 (d.innerText||"").trim().replace(/\s*\*$/,"").toLowerCase() === et.toLowerCase());
    const caja = lab && lab.parentElement && lab.parentElement.querySelector("div[style*='cursor']");
    if (caja) caja.click();
  }, [etiqueta]);
  await p.waitForTimeout(350);
  await p.evaluate(([op]) => {
    const d = [...document.querySelectorAll("div")]
      .filter(x => x.children.length === 0 && (x.innerText||"").trim() === op).pop();
    if (d) d.click();
  }, [opcion]);
  await p.waitForTimeout(350);
};

const textoDe = async p => (await p.locator("body").innerText()).replace(/\s+/g," ");

// ── 1) Con señal: el monitoreo sale y llega completo ───────────────────────
{
  const { ctx, p, errs, enviados } = await abrir();
  let t = await textoDe(p);
  chk(/en l[íi]nea/i.test(t), "arranca mostrando que hay señal");

  await elegir(p, "Empresa", "AGROCORSI");
  await elegir(p, "Campo", "INTIGUATANA");
  await elegir(p, "Lote", "LOTE 3");
  // La etiqueta del cultivo es larga: "Cultivo que está monitoreando *".
  await elegir(p, "Cultivo que está monitoreando", "Soja");
  t = await textoDe(p);
  chk(/AGROCORSI/.test(t) && /INTIGUATANA/.test(t) && /LOTE 3/.test(t),
      "se puede elegir empresa, campo y lote");

  // Los campos del lote salen de estructura_lotes, no de una lista escrita a
  // mano: INTIGUATANA tiene dos lotes y KAKUY no es de esta empresa.
  chk(!/KAKUY/.test(t), "no ofrece lotes de otra empresa");

  const enviar = p.locator('button:has-text("Enviar"), button:has-text("Guardar")').first();
  chk(await enviar.count() > 0, "está el botón de enviar");
  await enviar.evaluate(el => el.click());
  await p.waitForTimeout(2500);

  t = await textoDe(p);
  chk(/Monitoreo enviado/i.test(t), `avisa que se envió (${t.slice(0,90)})`);
  chk(enviados.length === 1, `llegó un monitoreo a la base (${enviados.length})`);
  const m = enviados[0] || {};
  chk(m.empresa === "AGROCORSI", `con su empresa (${m.empresa})`);
  chk(m.campo === "INTIGUATANA", `su campo (${m.campo})`);
  chk(m.lote === "LOTE 3", `su lote (${m.lote})`);
  chk(/soja/i.test(m.cultivo || ""), `y su cultivo (${m.cultivo})`);
  chk(!!m.fecha, `con la fecha puesta (${m.fecha})`);
  chk(errs.length === 0, "sin errores de JavaScript" + (errs.length ? " → " + errs.slice(0,2).join(" ‖ ") : ""));
  await ctx.close();
}

// ── 2) Sin señal: queda guardado en el teléfono ────────────────────────────
let colaGuardada = null;
{
  const { ctx, p, errs, enviados } = await abrir({ offline:true });
  await elegir(p, "Empresa", "AGROCORSI");
  await elegir(p, "Campo", "INTIGUATANA");
  await elegir(p, "Lote", "LOTE 1");
  await elegir(p, "Cultivo que está monitoreando", "Maíz");
  await p.locator('button:has-text("Enviar"), button:has-text("Guardar")').first().evaluate(el => el.click());
  await p.waitForTimeout(2500);

  const t = await textoDe(p);
  chk(/Monitoreo enviado/i.test(t), "sin señal igual avisa que quedó tomado");
  chk(enviados.length === 0, "y no llegó nada a la base, como corresponde");

  colaGuardada = await p.evaluate(() => localStorage.getItem("agro_monitor_queue"));
  const cola = JSON.parse(colaGuardada || "[]");
  chk(cola.length === 1, `quedó guardado en el teléfono (${cola.length} en la cola)`);
  chk((cola[0]||{}).lote === "LOTE 1", `con el lote correcto (${(cola[0]||{}).lote})`);
  chk(errs.length === 0, "sin errores de JavaScript" + (errs.length ? " → " + errs.slice(0,2).join(" ‖ ") : ""));
  await ctx.close();
}

// ── 3) Vuelve la señal: la cola se manda sola ──────────────────────────────
{
  const { ctx, p, errs, enviados } = await abrir();
  // Se simula el teléfono que vuelve al pueblo con lo de ayer sin mandar.
  await p.evaluate(c => localStorage.setItem("agro_monitor_queue", c), colaGuardada);
  await p.reload({ waitUntil:"networkidle" });
  await p.waitForTimeout(4000);

  chk(enviados.length >= 1, `al volver la señal se manda sola (${enviados.length} enviado/s)`);
  chk((enviados[0]||{}).lote === "LOTE 1", `y es el que había quedado (${(enviados[0]||{}).lote})`);
  const crudo = await p.evaluate(() => localStorage.getItem("agro_monitor_queue"));
  const cola = (() => { try { return JSON.parse(crudo) || []; } catch { return []; } })();
  chk(cola.length === 0, `la cola queda vacía después de mandarla (${cola.length} · guardado: ${JSON.stringify(crudo)})`);
  chk(errs.length === 0, "sin errores de JavaScript" + (errs.length ? " → " + errs.slice(0,2).join(" ‖ ") : ""));
  await ctx.close();
}

await b.close();
console.log("\n✓ PASA ("+ok.length+")"); ok.forEach(o => console.log("   "+o));
if (fails.length) { console.log("\n✗ FALLA ("+fails.length+")"); fails.forEach(f => console.log("   "+f)); process.exit(1); }
console.log("\nTODO OK");
