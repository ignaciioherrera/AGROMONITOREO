// ── CORREDOR DE PRUEBAS ────────────────────────────────────────────────────
// Levanta la app compilada (dist/) en un servidor local, corre cada prueba
// contra ella y devuelve 1 si alguna falla, para que subir_todo.bat frene
// antes de pushear.
//
// Uso:  npm test            (compila antes:  npm run build)
//       node pruebas/correr.mjs
//
// Las pruebas NO tocan Supabase: cada una intercepta las llamadas y responde
// con datos inventados. Se puede correr sin internet y sin riesgo de ensuciar
// la base.
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const RAIZ = path.join(AQUI, "..");
// Vite deja la compilación en dist/ y Create React App en build/.
const DIST = [path.join(RAIZ, "dist"), path.join(RAIZ, "build")]
  .find(d => fs.existsSync(path.join(d, "index.html"))) || path.join(RAIZ, "dist");

if (!fs.existsSync(path.join(DIST, "index.html"))) {
  console.error("\n✗ No está compilada la app. Corré primero:  npm run build\n");
  process.exit(1);
}

const TIPOS = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript",
  ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml",
  ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon", ".webmanifest": "application/manifest+json",
};

const servidor = http.createServer((req, res) => {
  let rel = decodeURIComponent((req.url || "/").split("?")[0]);
  if (rel === "/") rel = "/index.html";
  const archivo = path.join(DIST, path.normalize(rel).replace(/^([/\\])+/, ""));
  // Una SPA: lo que no existe se sirve como index.html
  const final = fs.existsSync(archivo) && fs.statSync(archivo).isFile()
    ? archivo : path.join(DIST, "index.html");
  res.writeHead(200, { "Content-Type": TIPOS[path.extname(final)] || "application/octet-stream" });
  fs.createReadStream(final).pipe(res);
});

await new Promise(r => servidor.listen(0, "127.0.0.1", r));
const PUERTO = servidor.address().port;
const BASE_URL = `http://localhost:${PUERTO}`;

const pedidas = process.argv.slice(2);
const pruebas = fs.readdirSync(AQUI)
  .filter(f => f.startsWith("test_") && f.endsWith(".mjs"))
  .filter(f => !pedidas.length || pedidas.some(p => f.includes(p)))
  .sort();

console.log(`\n  ${pruebas.length} prueba(s) contra ${BASE_URL}\n`);

const correr = (archivo) => new Promise(resolve => {
  const t0 = Date.now();
  const hijo = spawn(process.execPath, [path.join(AQUI, archivo)],
    { env: { ...process.env, BASE_URL }, cwd: RAIZ });
  let salida = "";
  hijo.stdout.on("data", d => { salida += d; });
  hijo.stderr.on("data", d => { salida += d; });
  hijo.on("close", code => resolve({ archivo, code, salida, seg: ((Date.now() - t0) / 1000).toFixed(0) }));
});

// Todo lo que sale por pantalla queda también en pruebas/ultimo.log, para
// poder mirar después qué falló sin estar delante de la ventana.
const LOG = path.join(AQUI, "ultimo.log");
const registro = [`corrida ${new Date().toLocaleString()}`, `node ${process.version}`, `base ${BASE_URL}`, ""];
const anotar = (t) => { registro.push(t); };

const resultados = [];
for (const p of pruebas) {
  process.stdout.write(`  ${p.padEnd(30)} `);
  const r = await correr(p);
  resultados.push(r);
  console.log(r.code === 0 ? `OK   (${r.seg}s)` : `FALLA (${r.seg}s)`);
  anotar(`${p}  ${r.code === 0 ? "OK" : "FALLA"}  (${r.seg}s)`);
  anotar(r.salida.trimEnd());
  anotar("");
  if (r.code !== 0) console.log(r.salida.split("\n").map(l => "       " + l).join("\n"));
}

servidor.close();
try { fs.writeFileSync(LOG, registro.join("\n")); } catch {}

const fallaron = resultados.filter(r => r.code !== 0);
console.log("\n  ───────────────────────────────────────");
if (fallaron.length) {
  console.log(`  ✗ ${fallaron.length} de ${resultados.length} fallaron: ${fallaron.map(r => r.archivo).join(", ")}`);
  console.log("  ───────────────────────────────────────\n");
  process.exit(1);
}
console.log(`  ✓ las ${resultados.length} pasaron`);
console.log("  ───────────────────────────────────────\n");
