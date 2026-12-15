// App del monitoreador — QUE NO SE DUPLIQUEN LOS MONITOREOS.
//
// El caso real: el teléfono manda el monitoreo, el servidor lo guarda, pero la
// respuesta nunca vuelve (se cortó la señal justo ahí). El teléfono cree que
// falló y lo deja en la cola. Cuando vuelve la señal lo manda de nuevo.
//
// Sin protección, eso crea un monitoreo fantasma: el mismo lote contado dos
// veces en los informes. La app se protege mandando un `client_submit_id`
// único por envío; si el servidor ya lo tiene, responde 409 y el teléfono tira
// ese ítem de la cola en vez de insertarlo otra vez.
//
// OJO: esto depende de que la tabla `monitoreos` tenga un índice único sobre
// `client_submit_id`. Si ese índice no existe, el servidor nunca responde 409
// y los duplicados entran igual, por más que la app esté bien.
import { chromium } from "playwright";
const LANZAR = process.env.PW_CHROME ? { executablePath: process.env.PW_CHROME } : {};
const BASE = process.env.BASE_URL || "http://localhost:8098";
const fails=[],ok=[];const chk=(c,m)=>(c?ok:fails).push(m);

const iso = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
const HOY = iso(new Date());

const ESTRUCTURA = [
  { empresa_nombre:"AGROCORSI", campo_nombre:"INTIGUATANA", lote_nombre:"LOTE 1" },
];

// Un monitoreo que quedó esperando en el teléfono, como lo deja la app.
const EN_COLA = [{
  empresa:"AGROCORSI", campo:"INTIGUATANA", lote:"LOTE 1", cultivo:"Soja",
  fecha:HOY, hora:"09:30", isocas:3,
  _submitId:"1765000000000_abc123", client_submit_id:"1765000000000_abc123",
  _queued_at: Date.now(), _tempId: 1765000000000,
}];

const b = await chromium.launch(LANZAR);

// `respuesta` decide qué contesta el servidor al POST: "ok" o "duplicado".
const abrir = async (respuesta) => {
  const ctx = await b.newContext({ viewport:{ width:430, height:900 } });
  const p = await ctx.newPage();
  const errs=[]; p.on("pageerror", e => errs.push(String(e)));
  const intentos = [];
  const json = d => ({ status:200, contentType:"application/json", body:JSON.stringify(d) });
  await p.route("**", r => r.request().url().startsWith(BASE) ? r.continue() : r.fulfill(json([])));
  await p.route("**/auth/v1/**", r => r.fulfill(json({access_token:"t",refresh_token:"r",expires_at:9e9,user:{id:"u1",email:"t@t.com"}})));
  await p.route("**/rest/v1/**", r => r.fulfill(json([])));
  await p.route("**/rest/v1/estructura_lotes**", r => r.fulfill(json(ESTRUCTURA)));
  await p.route("**/rest/v1/monitoreos**", async r => {
    if (r.request().method() !== "POST") return r.fulfill(json([]));
    const body = JSON.parse(r.request().postData() || "[]");
    intentos.push(...(Array.isArray(body) ? body : [body]));
    if (respuesta === "duplicado") {
      // Lo que devuelve Postgres cuando choca con un índice único.
      return r.fulfill({ status:409, contentType:"application/json",
        body: JSON.stringify({ code:"23505", message:'duplicate key value violates unique constraint "monitoreos_client_submit_id_key"' }) });
    }
    return r.fulfill({ status:201, contentType:"application/json", body: JSON.stringify([{ id: 777 }]) });
  });
  await p.addInitScript(cola => {
    localStorage.setItem("agro_monitor_session", JSON.stringify({access_token:"t",refresh_token:"r",expires_at:9999999999,user:{id:"u1",email:"t@t.com"}}));
    localStorage.setItem("agro_monitor_queue", cola);
  }, JSON.stringify(EN_COLA));
  await p.goto(BASE, { waitUntil:"networkidle" });
  await p.waitForTimeout(4000);
  const cola = await p.evaluate(() => {
    try { return JSON.parse(localStorage.getItem("agro_monitor_queue")) || []; } catch { return []; }
  });
  return { ctx, p, errs, intentos, cola };
};

// ── 1) El servidor dice que ya lo tiene: se descarta, no se reinserta ──────
{
  const { ctx, errs, intentos, cola } = await abrir("duplicado");
  chk(intentos.length >= 1, `el teléfono reintenta lo que quedó en la cola (${intentos.length})`);
  chk((intentos[0]||{}).client_submit_id === "1765000000000_abc123",
      `manda el identificador del envío, que es lo que deja al servidor reconocerlo (${(intentos[0]||{}).client_submit_id})`);
  chk(cola.length === 0,
      `si el servidor contesta "ya lo tengo", el teléfono lo saca de la cola y no insiste (${cola.length} en la cola)`);
  chk(errs.length === 0, "sin errores de JavaScript" + (errs.length ? " → " + errs.slice(0,2).join(" ‖ ") : ""));
  await ctx.close();
}

// ── 2) El servidor lo acepta: también se saca de la cola, una sola vez ─────
{
  const { ctx, errs, intentos, cola } = await abrir("ok");
  chk(intentos.length === 1, `cuando entra bien, se manda una sola vez (${intentos.length})`);
  chk(cola.length === 0, `y la cola queda vacía (${cola.length})`);
  const m = intentos[0] || {};
  chk(m.lote === "LOTE 1" && m.cultivo === "Soja",
      `y llega con sus datos (${m.lote} · ${m.cultivo})`);
  // Los campos internos del teléfono no tienen que viajar a la base.
  chk(!("_submitId" in m) && !("_tempId" in m) && !("_queued_at" in m),
      `sin los campos internos del teléfono (${Object.keys(m).filter(k=>k.startsWith("_")).join(", ") || "ninguno"})`);
  chk(errs.length === 0, "sin errores de JavaScript" + (errs.length ? " → " + errs.slice(0,2).join(" ‖ ") : ""));
  await ctx.close();
}

await b.close();
console.log("\n✓ PASA ("+ok.length+")"); ok.forEach(o => console.log("   "+o));
if (fails.length) { console.log("\n✗ FALLA ("+fails.length+")"); fails.forEach(f => console.log("   "+f)); process.exit(1); }
console.log("\nTODO OK");
