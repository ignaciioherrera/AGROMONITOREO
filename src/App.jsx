// AGRO·MONITOR Monitoreador v2.3 — Buscador lote + BERTOLI VARRONE
import React, { useState, useRef, useEffect } from "react";

const hoyLocal = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const SUPABASE_URL = "https://izijmjntrpksmzuwvtle.supabase.co";
const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Iml6aWptam50cnBrc216dXd2dGxlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzM2MTQyNjAsImV4cCI6MjA4OTE5MDI2MH0.hsG0v5xmM81lCMU1VvwHETFp8C9Al4OPxoSyuyfY_ks";

const supabaseInsert = async (payload, tok) => {
  const authTok = tok || SUPABASE_KEY;
  const res = await fetch(`${SUPABASE_URL}/rest/v1/monitoreos`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "apikey": SUPABASE_KEY,
      "Authorization": `Bearer ${authTok}`,
      "Prefer": "return=minimal"
    },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error(await res.text());
};

// ── STORAGE DE FOTOS ──────────────────────────────────────────
const subirFoto = async (foto, monitoreoId, index) => {
  try {
    const base64 = foto.url.split(",")[1];
    const mimeType = foto.url.split(";")[0].split(":")[1] || "image/jpeg";
    const byteChars = atob(base64);
    const byteArr = new Uint8Array(byteChars.length);
    for (let i = 0; i < byteChars.length; i++) byteArr[i] = byteChars.charCodeAt(i);
    const blob = new Blob([byteArr], { type: mimeType });

    const ext = mimeType.includes("png") ? "png" : "jpg";
    const path = `monitoreos/${monitoreoId}/foto_${index + 1}.${ext}`;

    const res = await fetch(`${SUPABASE_URL}/storage/v1/object/fotos-monitoreo/${path}`, {
      method: "POST",
      headers: {
        "apikey": SUPABASE_KEY,
        "Authorization": `Bearer ${SUPABASE_KEY}`,
        "Content-Type": mimeType,
        "x-upsert": "true"
      },
      body: blob
    });

    const resText = await res.text();
    if (!res.ok) {
      console.error(`Error subiendo foto ${index + 1}:`, res.status, resText);
      return null;
    }
    const url = `${SUPABASE_URL}/storage/v1/object/public/fotos-monitoreo/${path}`;
    console.log(`Foto ${index + 1} subida OK:`, url);
    return url;
  } catch (e) {
    console.error("Error inesperado subiendo foto:", e);
    return null;
  }
};

const subirTodasLasFotos = async (fotos, monitoreoId) => {
  const urls = await Promise.all(fotos.map((f, i) => subirFoto(f, monitoreoId, i)));
  return urls.filter(Boolean);
};

// ── COMPRESIÓN DE FOTOS ──────────────────────────────────────
// Redimensiona a máx 1280px y JPEG 80%: ~5-10x más liviano,
// sincroniza mucho más rápido con poca señal.
const comprimirFoto = (file, maxDim = 1280, calidad = 0.8) => new Promise((resolve) => {
  try {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        let { width: w, height: h } = img;
        if (w > maxDim || h > maxDim) {
          const r = Math.min(maxDim / w, maxDim / h);
          w = Math.round(w * r); h = Math.round(h * r);
        }
        const canvas = document.createElement("canvas");
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext("2d");
        ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        const dataUrl = canvas.toDataURL("image/jpeg", calidad);
        URL.revokeObjectURL(url);
        // fallback: si por algún motivo quedó más pesada, usar original
        if (dataUrl.length > file.size * 1.4) {
          const reader = new FileReader();
          reader.onload = (ev) => resolve(ev.target.result);
          reader.readAsDataURL(file);
        } else resolve(dataUrl);
      } catch {
        const reader = new FileReader();
        reader.onload = (ev) => resolve(ev.target.result);
        reader.readAsDataURL(file);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      const reader = new FileReader();
      reader.onload = (ev) => resolve(ev.target.result);
      reader.readAsDataURL(file);
    };
    img.src = url;
  } catch {
    const reader = new FileReader();
    reader.onload = (ev) => resolve(ev.target.result);
    reader.readAsDataURL(file);
  }
});

const dataUrlABlob = (dataUrl) => {
  const [meta, b64] = dataUrl.split(",");
  const mime = meta.split(";")[0].split(":")[1] || "image/jpeg";
  const bytes = atob(b64);
  const arr = new Uint8Array(bytes.length);
  for (let i = 0; i < bytes.length; i++) arr[i] = bytes.charCodeAt(i);
  return new Blob([arr], { type: mime });
};

// ── ESTACION DE MUESTREO ─────────────────────────────────────
// Clave: empresa + campo + fecha → contador correlativo por jornada
const getEstacionKey = (empresa, campo, fecha) =>
  `agro_estacion_${empresa}_${campo}_${fecha}`.replace(/\s+/g, "_");

const getEstacionActual = (empresa, campo, fecha) => {
  try { return parseInt(localStorage.getItem(getEstacionKey(empresa, campo, fecha)) || "0"); }
  catch { return 0; }
};

const incrementarEstacion = (empresa, campo, fecha) => {
  const key = getEstacionKey(empresa, campo, fecha);
  const actual = getEstacionActual(empresa, campo, fecha);
  const siguiente = actual + 1;
  localStorage.setItem(key, String(siguiente));
  return siguiente;
};

// ── AUTH ──────────────────────────────────────────────────────
const authSignIn = async (email, password) => {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY },
    body: JSON.stringify({ email, password })
  });
  const data = await r.json();
  if (!r.ok) throw new Error(data.error_description || data.message || "Error al iniciar sesión");
  return data;
};

const authSignOut = async (token) => {
  await fetch(`${SUPABASE_URL}/auth/v1/logout`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` }
  });
};

// Renueva el access_token usando el refresh_token (los refresh tokens duran semanas)
const authRefreshSession = async (refreshToken) => {
  const r = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=refresh_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY },
    body: JSON.stringify({ refresh_token: refreshToken })
  });
  if (!r.ok) throw new Error("No se pudo renovar la sesión");
  return r.json();
};

// Renueva y guarda la sesión si el token está por vencer (< 5 min restantes)
// Devuelve el token válido (renovado o el mismo si sigue vigente)
const refreshSessionIfNeeded = async () => {
  const stored = getStoredSession();
  if (!stored?.refresh_token) return stored?.access_token || SUPABASE_KEY;
  // El JWT tiene exp en base64 — lo decodificamos para saber si está vencido
  try {
    const payload = JSON.parse(atob(stored.access_token.split(".")[1]));
    const expiresAt = payload.exp * 1000; // ms
    const fiveMin = 5 * 60 * 1000;
    if (Date.now() < expiresAt - fiveMin) {
      return stored.access_token; // todavía tiene más de 5 min de vida
    }
  } catch { /* si no se puede decodificar, refrescamos igual */ }
  // Token vencido o por vencer → renovar
  try {
    const newSession = await authRefreshSession(stored.refresh_token);
    storeSession({ ...stored, ...newSession });
    return newSession.access_token;
  } catch {
    // Sin señal → usar el token guardado (puede estar vencido, se manejará en la llamada)
    return stored.access_token || SUPABASE_KEY;
  }
};

// Fuerza un refresh del token ignorando el cache — para usar después de un 401
const forceRefreshSession = async () => {
  const stored = getStoredSession();
  if (!stored?.refresh_token) return null;
  try {
    const newSession = await authRefreshSession(stored.refresh_token);
    storeSession({ ...stored, ...newSession });
    return newSession.access_token;
  } catch {
    return null; // refresh_token también vencido → debe re-login
  }
};

const getStoredSession = () => {
  try { return JSON.parse(localStorage.getItem("agro_monitor_session") || "null"); } catch { return null; }
};
const storeSession = (s) => localStorage.setItem("agro_monitor_session", JSON.stringify(s));
const clearSession = () => localStorage.removeItem("agro_monitor_session");

function LoginScreen({ onLogin }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);

  const handleLogin = async () => {
    if (!email || !password) return;
    setLoading(true); setError(null);
    try {
      const session = await authSignIn(email, password);
      storeSession(session);
      onLogin(session);
    } catch (err) { setError(err.message); }
    setLoading(false);
  };

  return (
    <div style={{ minHeight: "100vh", background: "#f5f7f4", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'DM Sans', sans-serif", padding: 20 }}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;700&family=DM+Sans:wght@400;600;700&display=swap'); * { box-sizing: border-box; }`}</style>
      <div style={{ width: "100%", maxWidth: 380 }}>
        {/* Logo */}
        <div style={{ textAlign: "center", marginBottom: 32 }}>
          <div style={{ display: "inline-flex", flexDirection: "column", alignItems: "center", gap: 6 }}>
            <div style={{ fontFamily: "'DM Mono', monospace", fontSize: 22, color: "#2d7a47", fontWeight: 700, letterSpacing: 2 }}>◈ MONITOREO</div>
            <div style={{ fontFamily: "'DM Mono', monospace", fontSize: 10, color: "#94b09a", letterSpacing: 3 }}>PLANILLA DE CAMPO</div>
          </div>
        </div>

        <div style={{ background: "#fff", borderRadius: 20, border: "1.5px solid #dde8df", padding: 28, boxShadow: "0 4px 24px rgba(0,0,0,0.08)" }}>
          <div style={{ fontSize: 17, fontWeight: 700, color: "#1a2e1e", marginBottom: 4 }}>Hola, monitoreador 👋</div>
          <div style={{ fontSize: 13, color: "#94b09a", marginBottom: 24 }}>Ingresá para acceder a tu planilla</div>

          {error && (
            <div style={{ background: "#fee2e2", border: "1px solid #dc262630", borderRadius: 10, padding: "10px 14px", color: "#dc2626", fontSize: 13, marginBottom: 16 }}>
              {error}
            </div>
          )}

          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 11, color: "#5a7a60", fontFamily: "'DM Mono', monospace", marginBottom: 6, fontWeight: 600 }}>EMAIL</div>
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} onKeyDown={e => e.key === "Enter" && handleLogin()}
              placeholder="tu@email.com" autoFocus
              style={{ width: "100%", background: "#f8faf8", border: "1.5px solid #dde8df", borderRadius: 10, padding: "12px 14px", fontSize: 14, color: "#1a2e1e", outline: "none", fontFamily: "'DM Sans', sans-serif" }} />
          </div>
          <div style={{ marginBottom: 22 }}>
            <div style={{ fontSize: 11, color: "#5a7a60", fontFamily: "'DM Mono', monospace", marginBottom: 6, fontWeight: 600 }}>CONTRASEÑA</div>
            <input type="password" value={password} onChange={e => setPassword(e.target.value)} onKeyDown={e => e.key === "Enter" && handleLogin()}
              placeholder="••••••••"
              style={{ width: "100%", background: "#f8faf8", border: "1.5px solid #dde8df", borderRadius: 10, padding: "12px 14px", fontSize: 14, color: "#1a2e1e", outline: "none", fontFamily: "'DM Sans', sans-serif" }} />
          </div>
          <button onClick={handleLogin} disabled={loading || !email || !password}
            style={{ width: "100%", background: loading || !email || !password ? "#b8cebc" : "#2d7a47", border: "none", borderRadius: 14, padding: "15px", color: "#fff", fontSize: 14, fontWeight: 700, cursor: loading ? "not-allowed" : "pointer", fontFamily: "'DM Mono', monospace", letterSpacing: 1 }}>
            {loading ? "INGRESANDO..." : "INGRESAR"}
          </button>
        </div>

        <div style={{ textAlign: "center", marginTop: 20, fontSize: 11, color: "#94b09a", fontFamily: "'DM Mono', monospace" }}>
          Agro Monitoreo · v1.2
        </div>
      </div>
    </div>
  );
}

// ── OFFLINE QUEUE (localStorage para datos) ───────────────────
const QUEUE_KEY = "agro_monitor_queue";

const getQueue = () => {
  try { return JSON.parse(localStorage.getItem(QUEUE_KEY) || "[]"); }
  catch { return []; }
};
const saveQueue = (q) => localStorage.setItem(QUEUE_KEY, JSON.stringify(q));
const addToQueue = (payload) => {
  const q = getQueue();
  // Si ya hay un ítem con el mismo _submitId, no duplicar
  if (payload._submitId && q.some(item => item._submitId === payload._submitId)) return;
  q.push({ ...payload, _queued_at: new Date().toISOString(), _id: Date.now() });
  saveQueue(q);
};
const removeFromQueueBySubmitId = (submitId) => {
  if (!submitId) return;
  const q = getQueue().filter(item => item._submitId !== submitId);
  saveQueue(q);
};

// ── INDEXEDDB PARA FOTOS OFFLINE ──────────────────────────────
// localStorage no puede guardar imágenes — IndexedDB sí
const openPhotoDB = () => new Promise((resolve, reject) => {
  const req = indexedDB.open("agro_fotos_offline", 1);
  req.onupgradeneeded = e => e.target.result.createObjectStore("fotos", { keyPath: "tempId" });
  req.onsuccess = e => resolve(e.target.result);
  req.onerror = () => reject(req.error);
});

const idbSaveFotos = async (tempId, fotos) => {
  try {
    const db = await openPhotoDB();
    await new Promise((res, rej) => {
      const tx = db.transaction("fotos", "readwrite");
      tx.objectStore("fotos").put({ tempId, fotos });
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    });
  } catch(e) { console.warn("idbSaveFotos:", e); }
};

const idbGetFotos = async (tempId) => {
  try {
    const db = await openPhotoDB();
    return await new Promise((res, rej) => {
      const tx = db.transaction("fotos", "readonly");
      const req = tx.objectStore("fotos").get(tempId);
      req.onsuccess = () => res(req.result?.fotos || []);
      req.onerror = () => rej(req.error);
    });
  } catch { return []; }
};

const idbDeleteFotos = async (tempId) => {
  try {
    const db = await openPhotoDB();
    await new Promise((res, rej) => {
      const tx = db.transaction("fotos", "readwrite");
      tx.objectStore("fotos").delete(tempId);
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    });
  } catch(e) { console.warn("idbDeleteFotos:", e); }
};

// ── FOTOS PENDIENTES DE SUBIR ─────────────────────────────────
// Si el monitoreo se guardó pero las fotos no llegaron a subirse (señal
// mala en el campo), quedan acá y se reintentan solas. Antes se perdían:
// las fotos solo se guardaban cuando fallaba el INSERT, no cuando fallaba
// la SUBIDA — el insert salía bien, el catch no corría, y las fotos se
// descartaban dejando fotos_count sin fotos_urls.  (2026-09-25)
// ── COLA OFFLINE DE LLUVIAS ───────────────────────────────────
// El pluviómetro se lee a campo, donde muchas veces no hay señal. La carga
// queda guardada en el teléfono y se manda sola cuando vuelve la conexión,
// igual que los monitoreos.
const LLUVIAS_QUEUE_KEY = "agro_lluvias_queue";
const getLluviasQueue = () => {
  try { return JSON.parse(localStorage.getItem(LLUVIAS_QUEUE_KEY) || "[]"); }
  catch { return []; }
};
const saveLluviasQueue = (q) => { try { localStorage.setItem(LLUVIAS_QUEUE_KEY, JSON.stringify(q)); } catch {} };
const addLluviaToQueue = (row) => {
  // En la base hay un solo registro por campo y día. Acá se respeta lo mismo:
  // si ya hay una carga en cola para ese campo y esa fecha, se reemplaza.
  const q = getLluviasQueue().filter(x => !(x.campo === row.campo && x.fecha === row.fecha));
  q.push({ ...row, _queued_at: new Date().toISOString() });
  saveLluviasQueue(q);
};
const enviarLluvia = async (row, tok) => {
  const r = await fetch(`${SUPABASE_URL}/rest/v1/lluvias_manuales?on_conflict=campo,fecha`, {
    method: "POST",
    headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${tok}`, "Content-Type": "application/json",
               Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify([row]),
  });
  if (!r.ok) throw new Error(`${r.status} ${(await r.text()).slice(0,120)}`);
};
const flushLluviasQueue = async () => {
  const q = getLluviasQueue();
  if (!q.length) return 0;
  let tok;
  try { tok = await refreshSessionIfNeeded(); } catch { return 0; }
  const quedan = []; let enviadas = 0;
  for (const item of q) {
    const { _queued_at, ...row } = item;
    try { await enviarLluvia(row, tok); enviadas++; }
    catch { quedan.push(item); }   // sigue sin señal: se reintenta después
  }
  saveLluviasQueue(quedan);
  return enviadas;
};

const FOTOS_PEND_KEY = "agro_fotos_pendientes";
const getFotosPend = () => {
  try { return JSON.parse(localStorage.getItem(FOTOS_PEND_KEY) || "[]"); }
  catch { return []; }
};
const saveFotosPend = (q) => localStorage.setItem(FOTOS_PEND_KEY, JSON.stringify(q));
const addFotosPend = (monitoreoId, tempId) => {
  const q = getFotosPend();
  if (q.some(i => i.monitoreoId === monitoreoId)) return;
  q.push({ monitoreoId, tempId, _queued_at: new Date().toISOString() });
  saveFotosPend(q);
};

// Reintenta las fotos que quedaron pendientes. Subir es idempotente
// (x-upsert), así que se reintenta el lote completo sin riesgo.
const syncFotosPendientes = async (authTok) => {
  const q = getFotosPend();
  if (q.length === 0) return;
  const listos = [];
  for (const it of q) {
    try {
      const fotos = await idbGetFotos(it.tempId);
      if (fotos.length === 0) { listos.push(it.monitoreoId); continue; }
      const urls = await subirTodasLasFotos(fotos, it.monitoreoId);
      if (urls.length === 0) continue;   // sigue sin señal: se reintenta más tarde
      await fetch(`${SUPABASE_URL}/rest/v1/monitoreos?id=eq.${it.monitoreoId}`, {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          "apikey": SUPABASE_KEY,
          "Authorization": `Bearer ${authTok}`,
          "Prefer": "return=minimal"
        },
        body: JSON.stringify({ fotos_urls: urls, fotos_count: urls.length })
      });
      if (urls.length === fotos.length) {
        await idbDeleteFotos(it.tempId);
        listos.push(it.monitoreoId);
      }
    } catch (e) { console.warn("syncFotosPendientes:", e); }
  }
  if (listos.length > 0) {
    saveFotosPend(getFotosPend().filter(i => !listos.includes(i.monitoreoId)));
  }
};

// ── SYNC QUEUE con soporte de fotos offline ───────────────────
const syncQueue = async () => {
  const q = getQueue();
  if (q.length === 0 && getFotosPend().length === 0) return { sent: 0, error: null };
  // Renovar el token si está por vencer antes de intentar sincronizar
  const authTok = await refreshSessionIfNeeded();
  // Primero las fotos que quedaron colgadas de monitoreos ya guardados
  await syncFotosPendientes(authTok);
  if (q.length === 0) return { sent: 0, error: null };
  const pending = [...q];
  const sent = [];
  let lastError = null;
  for (const item of pending) {
    try {
      // client_submit_id NO se saca del payload: es lo que permite que un
      // reintento no inserte el monitoreo de nuevo. Antes se descartaba acá
      // y la columna quedaba vacía, así que el 409 de abajo nunca saltaba y
      // cada reintento creaba una fila más.  (2026-09-25)
      const { _queued_at, _id, _tempId, _submitId, client_submit_id, ...resto } = item;
      const payload = { ...resto, client_submit_id: client_submit_id || _submitId || null };
      // Insertar y obtener ID para poder subir fotos
      const res = await fetch(`${SUPABASE_URL}/rest/v1/monitoreos`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "apikey": SUPABASE_KEY,
          "Authorization": `Bearer ${authTok}`,
          "Prefer": "return=representation"
        },
        body: JSON.stringify(payload)
      });
      if (!res.ok) {
        if (res.status === 409) {
          // Ya existe en el servidor — idempotente, sacar de cola sin error
          console.warn("syncQueue: ítem ya existía (409), ignorando duplicado");
          sent.push(_id); // marcar como procesado para sacarlo de la cola
          continue;       // NO intentar parsear el body de error como array
        } else {
          const errText = await res.text();
          lastError = `HTTP ${res.status}: ${errText.slice(0, 300)}`;
          throw new Error(errText);
        }
      }
      const [insertado] = await res.json();
      const monitoreoId = insertado?.id;

      // Subir fotos guardadas offline si las hay
      if (_tempId && monitoreoId) {
        const fotosOffline = await idbGetFotos(_tempId);
        if (fotosOffline.length > 0) {
          const urls = await subirTodasLasFotos(fotosOffline, monitoreoId);
          if (urls.length > 0) {
            await fetch(`${SUPABASE_URL}/rest/v1/monitoreos?id=eq.${monitoreoId}`, {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                "apikey": SUPABASE_KEY,
                "Authorization": `Bearer ${authTok}`,
                "Prefer": "return=minimal"
              },
              body: JSON.stringify({ fotos_urls: urls, fotos_count: urls.length })
            });
          }
          // Solo se borran si subieron TODAS. Si faltó alguna, quedan
          // pendientes y se reintentan; antes se borraban igual y se perdían.
          if (urls.length === fotosOffline.length) {
            await idbDeleteFotos(_tempId);
          } else {
            addFotosPend(monitoreoId, _tempId);
          }
        }
      }
      sent.push(_id);
    } catch (e) {
      if (!lastError) lastError = e.message || String(e);
      break;
    }
  }
  if (sent.length > 0) saveQueue(q.filter(i => !sent.includes(i._id)));
  return { sent: sent.length, error: lastError };
};

const C = {
  bg: "#f5f7f4",
  surface: "#ffffff",
  card: "#ffffff",
  border: "#dde8df",
  borderStrong: "#b8cebc",
  accent: "#2d7a47",
  accentLight: "#e8f5ed",
  accentDark: "#1a5c32",
  warn: "#d97706",
  warnLight: "#fef3c7",
  danger: "#dc2626",
  dangerLight: "#fee2e2",
  text: "#1a2e1e",
  textDim: "#5a7a60",
  textFaint: "#94b09a",
  inputBg: "#f8faf8",
  sectionBg: "#eef4ef",
};

const FONT = `'DM Mono', 'Courier New', monospace`;
const SANS = `'DM Sans', 'Segoe UI', sans-serif`;

// ── ESTRUCTURA DINÁMICA DESDE SUPABASE (estructura_lotes) ────
// Fuente de verdad: tabla estructura_lotes, campaña 26/27.
// Se cachea en localStorage para funcionar sin señal a campo.
// EMPRESAS_FALLBACK solo se usa si nunca hubo conexión.
const ESTRUCTURA_CAMPANA = "2026/27";
const ESTRUCTURA_CACHE_KEY = "agro_estructura_2026_27";

const buildEmpresas = (rows) => {
  const map = {};
  rows.forEach(r => {
    const e = (r.empresa_nombre || "").trim(), c = (r.campo_nombre || "").trim(), l = (r.lote_nombre || "").trim();
    if (!e || !c || !l) return;
    if (!map[e]) map[e] = {};
    if (!map[e][c]) map[e][c] = new Set();
    map[e][c].add(l);
  });
  const cmp = (a, b) => a.localeCompare(b, "es", { numeric: true });
  return Object.keys(map).sort(cmp).map(e => ({
    empresa: e,
    campos: Object.keys(map[e]).sort(cmp).map(c => ({ campo: c, lotes: [...map[e][c]].sort(cmp) })),
  }));
};

const loadEstructuraCache = () => {
  try {
    const d = JSON.parse(localStorage.getItem(ESTRUCTURA_CACHE_KEY) || "null");
    return Array.isArray(d) && d.length ? d : null;
  } catch { return null; }
};

const fetchEstructuraLotes = async () => {
  // OJO: hay que mandar el TOKEN DE SESIÓN, no la anon key. Desde que se cerró
  // la RLS (23/08/2026) las policies de SELECT exigen rol `authenticated`: con la
  // anon key sola PostgREST devuelve 200 con [] — no un error. Como acá un array
  // vacío tiraba una excepción que el llamador se tragaba en silencio, la lista de
  // lotes quedaba congelada en el cache de localStorage y los lotes nuevos no
  // aparecían nunca en el celular. Eso era exactamente el síntoma reportado.
  const token = await refreshSessionIfNeeded();
  const res = await fetch(
    `${SUPABASE_URL}/rest/v1/estructura_lotes?select=empresa_nombre,campo_nombre,lote_nombre&campana=eq.${encodeURIComponent(ESTRUCTURA_CAMPANA)}&limit=2000`,
    { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${token}` } }
  );
  if (!res.ok) throw new Error(await res.text());
  const rows = await res.json();
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("estructura_lotes vacía (¿token sin permisos?)");
  const empresas = buildEmpresas(rows);
  try { localStorage.setItem(ESTRUCTURA_CACHE_KEY, JSON.stringify(empresas)); } catch { /* sin espacio */ }
  return empresas;
};

const EMPRESAS_FALLBACK = [
  { empresa: "IGNACIO HERRERA", campos: [
    { campo: "LASTRA", lotes: ["LASTRA 1","LASTRA 2","ZULEMA LASTRA"] },
  ]},
  { empresa: "AGROCORSI", campos: [
    { campo: "ANTONELLA", lotes: ["LOTE A1","LOTE A2"] },
    { campo: "MARTINEZ", lotes: ["1"] },
    { campo: "EL PAMPA", lotes: ["LOTE V1A","LOTE V1B","LOTE V2","LOTE V3","LOTE V4","LOTE V5","LOTE V6","LOTE V7","LOTE V8","LOTE V9","LOTE V10A","LOTE V10B","LOTE V11"] },
    { campo: "SAN PEDRO", lotes: ["LOTE 1","LOTE 2","LOTE 3","LOTE 4","LOTE 5","LOTE 6","LOTE 7","LOTE 8","LOTE 9","LOTE 10","LOTE 11A","LOTE 11B","LOTE 11C","LOTE 12"] },
    { campo: "LAS MARIAS", lotes: ["LAS MARIAS"] },
  ]},
  { empresa: "GREGORET HNOS", campos: [
    { campo: "GREGORET HNOS", lotes: ["SAN PABLO","FIORI","FIORI1","EL SUIZO","LA CUÑA","NORMA QUIROZ","CASTAÑO","LA PAMPITA","FIORI RICARDO","ANAYA","ROMAN","LA PERSEVERANCIA","ESTANCIA GREGORET"] },
  ]},
  { empresa: "FERNANDO PIGHIN 2", campos: [
    { campo: "LA LUNA", lotes: ["FERNANDO 1","FERNANDO 2","FERNANDO 3","FERNANDO 4","FERNANDO 5","FERNANDO 6","FERNANDO 7","FERNANDO 8"] },
    { campo: "EL PROGRESO", lotes: ["EL PROGRESO LOTE 1","EL PROGRESO LOTE 2A","EL PROGRESO LOTE 2B","EL PROGRESO LOTE 3","EL PROGRESO LOTE 4A","EL PROGRESO LOTE 4B","EL PROGRESO LOTE 5"] },
  ]},
  { empresa: "BERTOLI VARRONE", campos: [
    { campo: "TIERRAS DEL OESTE", lotes: ["TIERRAS DEL OESTE (TO1)","TIERRAS DEL OESTE (TO3/5)","TIERRAS DEL OESTE (TO4)","TIERRAS DEL OESTE (TO6)","TIERRAS DEL OESTE (TO7)","TIERRAS DEL OESTE (TO8-11-12)","TIERRAS DEL OESTE (TO9)","TIERRAS DEL OESTE (TO10)","TIERRAS DEL OESTE (TO13)","TIERRAS DEL OESTE (TO14)","TIERRAS DEL OESTE (TO15)"] },
    { campo: "QUEBRACHO", lotes: ["QUEBRACHO 1 (Q1)","QUEBRACHO 3 (Q3)","QUEBRACHO 4 (Q4)"] },
    { campo: "LA GRATITUD", lotes: ["LA GRATITUD 1 (LG1)","LA GRATITUD 2","LA GRATITUD 3","LA GRATITUD 4","LA GRATITUD 5","LA GRATITUD 6","LA GRATITUD 7"] },
    { campo: "LA PIAMONTESA", lotes: ["LA PIAMONTESA LP1","LA PIAMONTESA LP2"] },
    { campo: "LA JUANITA", lotes: ["LA JUANITA LJ1","LA JUANITA LJ2","LA JUANITA LJ3"] },
    { campo: "CARDOZO", lotes: ["BERTOLI CARDOZO"] },
    { campo: "FIORI", lotes: ["BERTOLI FIORI"] },
    { campo: "EL SIN QUERER", lotes: ["EL SIN QUERER 1","EL SIN QUERER 2","EL SIN QUERER 3"] },
    { campo: "URUNDAY", lotes: ["URUNDAY 4","URUNDAY 1","URUNDAY 2","URUNDAY 3","URUNDAY 5","URUNDAY 6","URUNDAY 7"] },
    { campo: "SANTA MARIA", lotes: ["SANTA MARIA 1 (SM1)","SANTA MARIA 2 (SM2)","SANTA MARIA 3 (SM3)","SANTA MARIA 4 (SM4)","SANTA MARIA 5"] },
    { campo: "PERALTA", lotes: ["PERALTA 1"] },
    { campo: "GOROSITO", lotes: ["GOROSITO1"] },
    { campo: "LOS CORDOBESES", lotes: ["LOS CORDOBESES 1","LOS CORDOBESES 2","LOS CORDOBESES 3 (LC3)","LOS CORDOBESES 4 (LC4)","LOS CORDOBESES 5 (LC5)","LOS CORDOBESES 13 (LC13)","LOS CORDOBESES 15 (LC15)"] },
    { campo: "JUVENCIO", lotes: ["JUVENCIO"] },
    { campo: "LEGUIZAMON", lotes: ["LEGUIZAMON (LE1)"] },
    { campo: "ETHEL VARGAS", lotes: ["ETEL VARGAS 1","ETEL VARGAS 2","ETHEL VARGAS 3"] },
    { campo: "ABRAHAM", lotes: ["ABRAHAM"] },
    { campo: "GAUTO", lotes: ["GAUTO"] },
    { campo: "DOMINGO LOPEZ", lotes: ["DOMINGO LOPEZ"] },
    { campo: "KAKUY", lotes: ["KAKUY"] },
    { campo: "PANAMBI", lotes: ["PANAMBI 1 (PA1)","PANAMBI 2 (PA2)"] },
    { campo: "LOS QUIMILES", lotes: ["CORDERO A","QUIMIL"] },
  ]},
  { empresa: "GOROSITO/SIGOTO/BERTOLI", campos: [
    { campo: "EL OCASO", lotes: ["1 ESTE","2 OESTE"] },
  ]},
  { empresa: "GOROSITO/PISTOLESI", campos: [
    { campo: "NENU", lotes: ["NENU"] },
  ]},
  { empresa: "GIANFRANCO BERTOLI", campos: [
    { campo: "TIERRAS DEL OESTE", lotes: ["LOTE 1","LOTE 2"] },
  ]},
  { empresa: "VACHETTA", campos: [
    { campo: "DON ALBINO", lotes: ["LOTE 1","LOTE 2"] },
  ]},
  { empresa: "BERTOLI/ALGOSERVICIOS/SEVILA", campos: [
    { campo: "DON NICOLA", lotes: ["LOTE 1","LOTE 2","LOTE 3","LOTE 4","LOTE 5","LOTE 6","LOTE 7","LOTE 8","LOTE 9","LOTE 10","LOTE 11","LOTE 12"] },
  ]},
];

const CULTIVOS = ["Maíz", "Soja", "Trigo", "Girasol", "Sorgo", "Otro"];
const ENFERMEDADES = ["Roya", "Mancha marrón", "Tizón", "Podredumbre", "Fusarium", "Esclerotinia", "Carbón", "Otra"];
const MALEZAS = ["Sorgo de alepo", "Gramón", "Ciperácea", "Verdolaga", "Yuyo colorado", "Rama negra", "Capín", "Otra"];

// Plantillas por cultivo — estadios y plagas relevantes
const PLANTILLAS_CULTIVO = {
  "Maíz": {
    estadios: ["V1","V2","V3","V4","V5","V6","V7","V8","V9","V10","V12","VT","R1","R2","R3","R4","R5","R6"],
    // Cogollero: principal isoca del maíz. Chicharrita: crítica (espiroplasma). Trips en V1-V4. Arañuelas en sequía.
    plagasRelevantes: ["cogollero","chicharrita","trips","aranhuelas"],
    enfermedadesRelevantes: ["Tizón","Carbón","Fusarium","Roya","Otra"],
  },
  "Soja": {
    estadios: ["V1","V2","V3","V4","V5","V6","R1","R2","R3","R4","R5","R6","R7","R8"],
    // Isocas (Anticarsia, Rachiplusia, Spodoptera) y chinches (Nezara, Piezodorus, Edessa): críticas.
    // Trips (Caliothrips), arañuelas (Tetranychus), caracol en zonas húmedas.
    plagasRelevantes: ["isocas","chinches","trips","aranhuelas","caracol","pulgones"],
    enfermedadesRelevantes: ["Roya","Mancha marrón","Tizón","Esclerotinia","Fusarium","Otra"],
  },
  "Trigo": {
    estadios: ["Macollaje","Encañazón","Espigazón","Antesis","Grano lechoso","Grano pastoso","Madurez"],
    // Pulgones: críticos (Schizaphis, Sitobion, Rhopalosiphum). Isocas (Agrotis, Pseudaletia). Trips.
    plagasRelevantes: ["pulgones","isocas","trips","aranhuelas"],
    enfermedadesRelevantes: ["Roya","Tizón","Fusarium","Mancha amarilla","Otra"],
  },
  "Girasol": {
    estadios: ["V2","V4","V6","V8","R1","R3","R5","R7","R9"],
    // Isocas críticas (Helicoverpa zea en capitulo). Trips en V1-V4. Arañuelas en sequía.
    plagasRelevantes: ["isocas","trips","aranhuelas","chinches"],
    enfermedadesRelevantes: ["Esclerotinia","Roya","Podredumbre","Otra"],
  },
  "Sorgo": {
    estadios: ["V3","V6","V9","Panojamiento","Floración","Grano lechoso","Madurez"],
    // Cogollero: crítico. Pulgones (Schizaphis, Rhopalosiphum): críticos. Chicharrita. Trips en inicio.
    plagasRelevantes: ["cogollero","pulgones","chicharrita","isocas","trips"],
    enfermedadesRelevantes: ["Carbón","Fusarium","Otra"],
  },
};

// Plantillas editables guardadas en localStorage por usuario
const getPlantillasGuardadas = () => {
  try { return JSON.parse(localStorage.getItem("agro_plantillas") || "{}"); }
  catch { return {}; }
};
const savePlantillas = (p) => localStorage.setItem("agro_plantillas", JSON.stringify(p));

const getPlantilla = (cultivo) => {
  const guardadas = getPlantillasGuardadas();
  return guardadas[cultivo] || PLANTILLAS_CULTIVO[cultivo] || null;
};

const inputBase = {
  width: "100%", background: C.inputBg, border: `1.5px solid ${C.border}`,
  borderRadius: 10, padding: "11px 12px", fontFamily: SANS, fontSize: 14,
  color: C.text, outline: "none", boxSizing: "border-box",
};

const SECTION = ({ title, icon, children, accent }) => (
  <div style={{ background: C.card, border: `1.5px solid ${accent ? C.accent + "40" : C.border}`, borderRadius: 16, overflow: "hidden", marginBottom: 14 }}>
    <div style={{ background: accent ? C.accentLight : C.sectionBg, padding: "12px 16px", borderBottom: `1px solid ${accent ? C.accent + "30" : C.border}`, display: "flex", alignItems: "center", gap: 10 }}>
      <span style={{ fontSize: 20 }}>{icon}</span>
      <span style={{ fontFamily: FONT, fontSize: 12, fontWeight: 700, color: accent ? C.accentDark : C.textDim, letterSpacing: 2 }}>{title}</span>
    </div>
    <div style={{ padding: "14px 16px" }}>{children}</div>
  </div>
);

const Label = ({ children }) => (
  <div style={{ fontFamily: SANS, fontSize: 12, color: C.textDim, fontWeight: 600, marginBottom: 5, marginTop: 2, letterSpacing: 0.3 }}>{children}</div>
);

const CustomSelect = ({ label, value, onChange, options, disabled, placeholder }) => {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ marginBottom: 12 }}>
      <Label>{label}</Label>
      <div
        onClick={() => !disabled && setOpen(!open)}
        style={{
          ...inputBase, display: "flex", justifyContent: "space-between", alignItems: "center",
          cursor: disabled ? "not-allowed" : "pointer",
          opacity: disabled ? 0.5 : 1,
          border: `1.5px solid ${value ? C.accent : C.border}`,
          color: value ? C.text : C.textFaint,
        }}
      >
        <span>{value || placeholder}</span>
        <span style={{ fontSize: 12, color: C.textFaint }}>{open ? "▲" : "▼"}</span>
      </div>
      {open && (
        <div style={{
          background: C.surface, border: `1.5px solid ${C.accent}`,
          borderRadius: 10, marginTop: 4, maxHeight: 220, overflowY: "auto",
          zIndex: 999, position: "relative", boxShadow: "0 4px 20px rgba(0,0,0,0.15)"
        }}>
          {options.map(opt => (
            <div key={opt} onClick={() => { onChange(opt); setOpen(false); }}
              style={{
                padding: "13px 16px", fontFamily: SANS, fontSize: 14,
                color: opt === value ? C.accent : C.text,
                background: opt === value ? C.accentLight : "transparent",
                borderBottom: `1px solid ${C.border}40`,
                fontWeight: opt === value ? 700 : 400,
              }}>
              {opt}
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const SearchSelect = ({ label, value, onChange, options, disabled, placeholder }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const inputRef = React.useRef();
  const filtered = options.filter(o => o.toLowerCase().includes(query.toLowerCase()));
  return (
    <div style={{ marginBottom: 12 }}>
      <Label>{label}</Label>
      <div
        onClick={() => { if (!disabled) { setOpen(true); setTimeout(() => inputRef.current?.focus(), 50); } }}
        style={{
          ...inputBase, display: "flex", justifyContent: "space-between", alignItems: "center",
          cursor: disabled ? "not-allowed" : "pointer",
          opacity: disabled ? 0.5 : 1,
          border: `1.5px solid ${value ? C.accent : C.border}`,
          color: value ? C.text : C.textFaint,
        }}
      >
        <span>{value || placeholder}</span>
        {value
          ? <span onClick={e => { e.stopPropagation(); onChange(""); setQuery(""); }} style={{ fontSize: 14, color: C.textFaint, padding: "0 2px", cursor: "pointer" }}>✕</span>
          : <span style={{ fontSize: 12, color: C.textFaint }}>🔍</span>
        }
      </div>
      {open && (
        <div style={{
          background: C.surface, border: `1.5px solid ${C.accent}`,
          borderRadius: 10, marginTop: 4, zIndex: 999, position: "relative",
          boxShadow: "0 4px 20px rgba(0,0,0,0.15)"
        }}>
          <div style={{ padding: "8px 10px", borderBottom: `1px solid ${C.border}` }}>
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={e => setQuery(e.target.value)}
              placeholder="Escribir para buscar..."
              style={{ width: "100%", background: C.inputBg, border: `1px solid ${C.border}`, borderRadius: 8, padding: "8px 12px", fontFamily: SANS, fontSize: 13, color: C.text, outline: "none", boxSizing: "border-box" }}
            />
          </div>
          <div style={{ maxHeight: 200, overflowY: "auto" }}>
            {filtered.length === 0
              ? <div style={{ padding: "14px 16px", fontFamily: SANS, fontSize: 13, color: C.textFaint }}>Sin resultados</div>
              : filtered.map(opt => (
                <div key={opt} onClick={() => { onChange(opt); setOpen(false); setQuery(""); }}
                  style={{
                    padding: "13px 16px", fontFamily: SANS, fontSize: 14,
                    color: opt === value ? C.accent : C.text,
                    background: opt === value ? C.accentLight : "transparent",
                    borderBottom: `1px solid ${C.border}40`,
                    fontWeight: opt === value ? 700 : 400,
                    cursor: "pointer",
                  }}>
                  {opt}
                </div>
              ))
            }
          </div>
          <div onClick={() => { setOpen(false); setQuery(""); }} style={{ padding: "10px 16px", borderTop: `1px solid ${C.border}`, fontFamily: SANS, fontSize: 12, color: C.textFaint, cursor: "pointer", textAlign: "center" }}>
            Cerrar
          </div>
        </div>
      )}
    </div>
  );
};

const NumInput = ({ label, unit, value, onChange, placeholder = "0" }) => (
  <div style={{ flex: 1 }}>
    <Label>{label}</Label>
    <div style={{ position: "relative" }}>
      <input type="number" inputMode="decimal" placeholder={placeholder} value={value} onChange={e => onChange(e.target.value)}
        style={{ width: "100%", background: C.inputBg, border: `1.5px solid ${C.border}`, borderRadius: 10, padding: "11px 12px", fontFamily: FONT, fontSize: 15, color: C.text, outline: "none", boxSizing: "border-box", paddingRight: unit ? 44 : 12 }} />
      {unit && <span style={{ position: "absolute", right: 10, top: "50%", transform: "translateY(-50%)", fontSize: 11, color: C.textFaint, fontFamily: FONT }}>{unit}</span>}
    </div>
  </div>
);

const TextArea = ({ label, value, onChange, placeholder }) => (
  <div>
    <Label>{label}</Label>
    <textarea rows={3} placeholder={placeholder} value={value} onChange={e => onChange(e.target.value)}
      style={{ width: "100%", background: C.inputBg, border: `1.5px solid ${C.border}`, borderRadius: 10, padding: "11px 12px", fontFamily: SANS, fontSize: 14, color: C.text, outline: "none", boxSizing: "border-box", resize: "none", lineHeight: 1.5 }} />
  </div>
);

const Toggle = ({ label, value, onChange, noBorder }) => (
  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 0", borderBottom: noBorder ? "none" : `1px solid ${C.border}` }}>
    <span style={{ fontFamily: SANS, fontSize: 14, color: C.text }}>{label}</span>
    <div onClick={() => onChange(!value)} style={{ width: 48, height: 26, borderRadius: 13, background: value ? C.accent : C.border, position: "relative", cursor: "pointer", transition: "background 0.2s", flexShrink: 0 }}>
      <div style={{ position: "absolute", top: 3, left: value ? 25 : 3, width: 20, height: 20, borderRadius: "50%", background: "#fff", transition: "left 0.2s", boxShadow: "0 1px 3px rgba(0,0,0,0.2)" }} />
    </div>
  </div>
);

const CheckGrid = ({ items, selected, onChange }) => (
  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
    {items.map(item => {
      const active = selected.includes(item);
      return (
        <div key={item} onClick={() => onChange(active ? selected.filter(x => x !== item) : [...selected, item])}
          style={{ padding: "7px 14px", borderRadius: 20, border: `1.5px solid ${active ? C.accent : C.border}`, background: active ? C.accentLight : C.inputBg, fontFamily: SANS, fontSize: 13, color: active ? C.accentDark : C.textDim, cursor: "pointer", fontWeight: active ? 600 : 400, transition: "all 0.15s" }}>
          {item}
        </div>
      );
    })}
  </div>
);


const ESPECIES = {
  isocas: [
    { nombre: "Anticarsia gemmatalis", comun: "Oruga de la soja", foto: "data:image/png;base64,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" },
    { nombre: "Rachiplusia nu", comun: "Oruga medidora", foto: "data:image/png;base64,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" },
    { nombre: "Spodoptera frugiperda", comun: "Oruga cogollera", foto: "data:image/png;base64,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" },
    { nombre: "Helicoverpa gelotopoeon", comun: "Bolillera", foto: "data:image/png;base64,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" },
  ],
  chinches: [
    { nombre: "Nezara viridula", comun: "Chinche verde", foto: "data:image/png;base64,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" },
    { nombre: "Piezodorus guildinii", comun: "Chinche de la alfalfa", foto: "data:image/png;base64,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" },
    { nombre: "Dichelops furcatus", comun: "Chinche de cuernitos", foto: "data:image/png;base64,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" },
    { nombre: "Edessa meditabunda", comun: "Alquinche chico", foto: "data:image/png;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/4gHYSUNDX1BST0ZJTEUAAQEAAAHIAAAAAAQwAABtbnRyUkdCIFhZWiAH4AABAAEAAAAAAABhY3NwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAQAA9tYAAQAAAADTLQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAlkZXNjAAAA8AAAACRyWFlaAAABFAAAABRnWFlaAAABKAAAABRiWFlaAAABPAAAABR3dHB0AAABUAAAABRyVFJDAAABZAAAAChnVFJDAAABZAAAAChiVFJDAAABZAAAAChjcHJ0AAABjAAAADxtbHVjAAAAAAAAAAEAAAAMZW5VUwAAAAgAAAAcAHMAUgBHAEJYWVogAAAAAAAAb6IAADj1AAADkFhZWiAAAAAAAABimQAAt4UAABjaWFlaIAAAAAAAACSgAAAPhAAAts9YWVogAAAAAAAA9tYAAQAAAADTLXBhcmEAAAAAAAQAAAACZmYAAPKnAAANWQAAE9AAAApbAAAAAAAAAABtbHVjAAAAAAAAAAEAAAAMZW5VUwAAACAAAAAcAEcAbwBvAGcAbABlACAASQBuAGMALgAgADIAMAAxADb/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0dHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh7/wAARCACiALsDASIAAhEBAxEB/8QAHAAAAgIDAQEAAAAAAAAAAAAABAYDBQACBwEI/8QAPBAAAgEDAwIEBAQEBQMFAQAAAQIDAAQRBRIhMUEGEyJRFDJhcSNCgZEHobHBFTNSYtEkcoI0Q+Hw8cL/xAAbAQACAwEBAQAAAAAAAAAAAAACAwABBAUGB//EACQRAAICAgMAAgIDAQAAAAAAAAABAhEDIQQSMRNBIlEFYXEV/9oADAMBAAIRAxEAPwD6Bi2td71baityyt+apYfLDFzLuZnNVOnXKQriVsD1ZYNnPP8AzVtbEgFSB+H1cNnmvjKVeHoHIjkZnAVWV84I+1eqPLEuSqqBnLLya3JjlLOMeYp4x0x9KimQSzZab8uFpsJURMH+KbzcNEQoGFyuwmiYpvLWRBkxkAbmfue2B1qMs6xBDIrhODmprdEGHQlmz0H2rXj5DTosr7y1lvPOsYfw7fYonZlwHZuoH2Fa67IdO0dpI5lmYmMBMEqi5wNo6Y7D70cvnAFYxKobDMNucmhryOScrBHvw8ysZGGdm3LZx9twrrYOQgXGzlP8QNDOuPaaEum/4jcWcm93ublo4Ldm5aV9nBG30hFDNx2HVe0zSNLgN3Be6xLeaa8nwSusSrBI4Y7ljYgSSFckbh6Uxya7bZOw2EWsSkxF5I5E2+jGMlh7krn6VX6Xu3W/xmmaY8lsxjtYrOIpHAowdqls7m+pGOtdjDlUkKmjg2reDrzTbjUrybVLSK7thtitEZ0mkYqQvmuSTjBz1x04HWkrVfC+o2VncS6jatZQxQRk4Tzm83HPCbsDHcmvpHxbo6XFtbQ3d/bWsru1zcSPDtmuWGCwwAAQBgZPH3rlVxbNdXckd9PLZWupExWAjjGYwDnzFw5zzkliP2rQtiZR0cYuEVWXyg5Uj5j1NRxu0TBlbkHinrU9KeO9nW+hkXf+HEtxCElZQcCTI6L3yeuc1R3OmFJpofhyGhy0u4jEa9nJHVf91VJaEOLLHw/4h8rbHc8Y4zTlp+sWNwoBkXNcuvJYIPKjiXflN5YDAwThQfuASKLScxRo4QhyMlfasmTjdgHZ2GCa2YqI5VP0o9HCrywANcZtNfuLcnYQRVgni29U8hcfzpP/ADW/Cro6xIVWRWDdq3F0oVhvUY965NqHjK5IiVQ2Q2XOe2OKFTxVdSJGHJDAMXO7rk0S/jJfYSyI6xdazBbxh5rpIgDgevGa51/EvUrO8mjZWJuU+XByCKX9S1ae+SON+i/Wqy5yTk9K3YOKsQM8lrR6gBXIrX4kjgdqkgZdpqFmTca1OCkK7M+2LlVWJYVILlsdOECjH9eaNsSZPLijIcqPUDxmtlgjuOiDB6k9P2oeeE2pnQHAKkNgjAOR3/U18yXi/wAO0WUMg2iWH1A9V9/rRloxNp5gjXcT+ZR2pdjkYyBMMoxhecdKttOmJHltJmM9vb7VZadBht2ZtjRoi9STzzWoIhQ5Kkg+lccE+9eiQsx2mQIrcnHJqC5DySk+X+E59LMPUKidF2RyyXPnGVnbfwDgYH6YrPiLr8RREJ2YEKGGcDPP2+9TxwqjJHIxDEZViOlaFj5ciRADkmVyOc/lH2xWnFkcWS7NLgQyQfCEthlCFOowvJ5781X2sEUOVVZEZXEalBuGD1PNENyg8vcjYzI5Py/RR7VrBI6GVlWNmx/ldVzjk108XKrwpxFvX9KTUtWjuHkNysJxL5QHnSx84j9lyc598Clq88MxXl9c6r4tWGxjhj229pE25reDp5e7sTxkCuixWkEbvLZoDM5DM2MAHvge9Uuu6Ja6zFIl3K0SIRnC7ixPY+wrr4OXfoLjZy/xxpEHiUW4062vBFLERdSSfhAiI8O5GSRt4C8VQ6b4OuvEFzaQ3MC6BoVixkVEf/qLmBQdxYnop7Mc9cV1H+I1l59jD4csZntLeWFXmMHGY0PqLSHpkfqap9NtDHaR3D2so1TWJitvAqkv8Mh2p5mflTaMn3zXRjOImUDinjuO+mEl8bBdOt55wbC1WRWZYlG1WP3XHNURjaKAI4IYcEHk11n+Jvg2G78StNDM12EQLBDDKqGKNfmGD8x3Z6HpikuXRreOa6e+trpLS1i3kq+2R8nAB3d+pbGcAE+1NTM2TGxPdcc+xqS4RoFLEEkx70/n/wAUyah4aezvrC3klE13dgXBsxGVeODbvBY9i3Zfbae9VXiK3mjmEEoXfHbrFIyNuUyhQZBnth2amrYhwf2B63H5V88IACxBBx77RmhF+tXPiJM65f8A4Zj/AOofCnqOelVrJgZq/BbiSWMLT3EcSqSXOMjmjvE8lu2pGK1iWOKFFjwoxkgcmifDMK2trd6zPwkI2Qj/AFOapbp2aVpH+Zjk/egi3JjpQSgQAbTkHitdmealVakC8UdCaPulISXJUMuVUPtHIxQctqkrgS7wM+oVvb37yXUqvuRMBy45IH0969nnaRj5UyvGjbWmVeu7qT9q+Y1pf4ds0mtookMzQyMPyMflUH+pqBQbZMLvAHrVyc5qW7aRkASZ5Ik4X2xUNzvmCyLGIY0UDBOc/WpVkCodSZSWeNhtxn3YnvRQuQ9pK4kAVGGS314/vVFJaXG9ZIvVGWwc9x75okEbWZ3BiK4kjYdXz/ToaEgwRHaEjfDfkOT1HUGt5YlQuxPLDI+o7VVPqVoq/DXl1Ha/hhVDkZZh345rx9asZLSS6S/tpFjkCyEygEY64z1pqhJ/RaYUESby0jUiZSCF+mOagWLyZA7AbWzjPJ571Uy+LPDnnBhqqBiPyIzMM8dqls/Eui3LiG3vWMjtgGSJlBGMd6ZHFlvSDTsLhV4LlsS4UcHJ5zRFxLCkKxqgdmP4gAxgfWql9X0iFvh/jBNJ6txC916jPv8AT3oF/EujxRGV7glSu5i3Bx24/nit2OOVfRdFtex2s0GPhPM3yIcON3Tp+lVupWwuhPdT2EzztEIh5Mm1gmeQD2zVfceONHt2G+WUoPSfSMKuM/z9qVb3+JurXZ8zTrKzjtAcRiUEuw+tdPFknFbF5Eoq2W/i7w3YnT4HttOuI3njleWR8SSQxgKNozxk4/fFCaLokN21hc6/saKzCJY6fJGJmWRiPLDSD5iTywPB6dqbPBvii28SZQBoJIINs1q5yc5yWH+3HOas5r2S0hAt2iSQygqwUfhjtgY9v61vx8n6YlRUlZyrxvb2+n3CwW1jcXXiPVo3MSKAZ94GfOkPRAuNoXp3PAFco1DTY7B7GwiuUuZY3CSGP1ee44di3TaFGM9ABmvoTxPb6jc36f4Xb2ggk024SOWU7Znu3lKBCeoUh936Uvat4MkhnFhcw6cIPKWGabyyTsGFECAckk+pj9QO1boZL8FTx0cX8dWUdrrVxFbsztvM9y5GSDIxKn7FcYpdht5JWjESEhn2p9a6R49s31HxTNDp+h6lCYroREx4dJEALB2UckAAj9q913wnJoPiKO3fy0sraJTCvyt6sHLA9+f5029Clhtibr8wt7W30a2ffbwDex/M0h7fpVFKATyMg8fc1b62biDV7iJ1WNxIVO0cfvQ1kq75LqQApbjK8fPIeFH96OGkJy25A1xCUZFY+rYFP0Ir1RkZqZkRRbST7yXBaRvYkn+3NDyAwyNEzHKnFExVn2lCYY5ZpxMTHngFQCR9OamEkSIVRNzk4Llcbq1u7OyuHQ+qDPDA9RQ8z6dG3l/Eu7MilFUqTleCw5746V80irS/w7IU11G0awMzGQMSyRpjAqQKqo8gifJ4AyPlx1qsVdrmcSR4Q5aSb8MDtg/WtZr+DTYJJrqcBEGHOep7BR3pkIOXhZLczkEQw7ghGduTx70vat4hgs2eGzfzbluNrDKqf7n+VVPiHxRJe27GSX4CwX5iG/Ec+2f7CkefxBE10fgY/JhaMsrysSzsvQDAzz+g+tb8H8a5flIitsaLgahKv+LXV4tu7zeSpeYeaXOOdvtyB7UA99pMK/HzpFfuWkjETy7QXGOGIGQckn67aUbjV5DNJIAGMjBlyclV9PBA+Y8VPoMSwztdwiH4sR/IiZEQKYGfYgAjgZ5PNdzHxYRW0NWP9l23ivTDiO2s2nTewIs1IV/T8oc/KBkgjnkcGgrjxHrjxIkMdraGMBQ7Eytx+3NRrZu8REY2xZBOBg7voKLtrAwqxEaMUBZo8ncVz+bAIQD68n2pyxwSGdVErBHrt/FLc3WsXPkofNfdhELbu2PzH96u9PsVnlFsY5pi4XcWGZiT3P8AoX+dDSSSS3KSR58gIVQBSNrdPSMEL9/51KUupFUNOYcAf5I2Fv8AuI5P61nnKKETzwi9MG8V2k0Gqf4aJCEiGRAo2rF77h3b6kk/QV6tuI7UJyO4HtU8VmNyxCIMT6uh5Pvn3q71OztoLBGjIYnhWJyxOOjAfJ9CetZZO2YeRleVi3a3F3ZXcd9YyvDdQcpIvc9x9sda7F4N1y38Sact2wUT27A3MeB+FIOjY7qa49OuyTaQRkDOepqbw/qV3o+rLe6eS0o4aMnCyr3Q/p09jQu60Kw5HF0ztM1rK0vxDxFQGR45VfoMgj7c/tj61GNFGk6XaaeJZLmSPdI1zu9c0pU+r7Zc9K20HUotS0Jbyxm32kqNkAcrwAyEHof+DRjTo8m+SVhIgVFLDnYP9PtxTMXLcNM6PW0JL2E2lzXVpbFbS+vm/BdMhLGBF4MjdWduTj3pR1nU9bu7rRrmeI6nDPGyyNLbqzzrCcMxA+VQcHPUkiumeL7GCezjS2kWe6vbjdCWyTGuTvc++BkZ7E0ONCt7byWEDp5FsYYVRTwhbdyO5JANbsXK7Mp4zhnjLRYf8Svb7VrdtPtFiRY7iJCfNlb8ip3b3oLxD4eh0nw1brNGd49bq7YmZ27bB1wP2ru0nhDTY0sl1CVJ4tPZ7pEuk4eRjyzEn8p6e1LnjzQPjPEPxbNdXd20i29jAqEQW+QCZSTjKDqT0J45roQlaMk8ezg2oW1z/h8Jmh8gSMZhnj09F/vRVlBpt3aR3F1vWZhhx9Rx/ami98Fa5rPii8tPKuEtIUIjvZoyYpWAOCWHZm9unSiptM8J+GZW0PVvjtQvrY4muLe3cxuW9XpOOg3Y/SmbEPGz6hntELE/D+dsbnnhv160uanZWAK5sDAyjCvGmCp6+kjn/wCaYbhlMysJDEyqxWUEqOOmc0DLNd7ZV88TGQetlGcD/mvm0Jv8aOqkJWuak+mxOt6ltPv9cR8ws4B+Xfn/AOmktdROratL5i3t7cRRkrDbAZ/8mPpRR1JPWqjx5qqap4m+IgkSG2eYo0xbEe4dye7H9jWuqeJA9mulx29pZSlhzbKVW7GcsAT6lz+YE16nicNRSk/stxKLxBa3clwq69rNssW5gtnbPu8vHduMGghc22mXKm5cGKRQVmibchx7N03e4xwaqdZnE91cXieVDNJNxb87do6BTweP9PB+9U9mhluQoZ8tJ5ax+WxLE+4rqdaQPyJDxYPa6nIbjegiy3lKckjjgn7+1XpglW0NyqsSGUHzFZcE/wD889s/arz+HPgx7fw2bC6aKzhnnAublphlJGA2oBn0Jjq3XINOFpovhmw1KBDNJqKqiO8yhk3MBzx1YEkDPfBpbyKiPkiXJp0du0gtLw6h5YUTSwQMI4M9NhYerOOpH2FGfAX0dq6zKYYXIEkce7ErDnc245Y/XpXRba7vXkW20nwzGJU3ormNUAwgz6fYbyAe+VNA3/hPW0bfqcMdssUMbuEnDFmf07SzYBAOdxByeKRJOXhlychtUIEtpIoLP09vce1G2mmu8W0hwoG5SB17Ek+1O+gadoF+LWM3du1zN8QY7bKZDZCquC3BxkgE012EHgO2JBu7RjuWKTZd7dg9iN3v1FTHxu7MfX7ZzTRPDklzqmnRMAIpboQyShcouR/M03/xG8IPpukxziZJrdJNqokWwgEcZx9e9Nfi7UdCsLKy1DT2t3W1vYmcWsowq5wcqM+/TFRfxG1fTZdFmizfSNJC5QRQHBAAPJPTHHPatc+NCMHYSdo+cNUEgmJclm3ck9hQsBAnU553cAVYakR5pLggkYINBWzYmMgXcEx3+tcdf0AnsbPAV7d2c2qeTueJohcSI7bUjEe7zG+5UgD61caz4xdJRb6RYwSocYlmUt5mDghVHb60k28kqpeXRkiJlHlPjg7ftWmlXQs7iGd7V72yjkUzQnIBCnnnr0zmkzxJ7OlhyJLZ0rwfcpqzza09xHbzhzbRwopYRKv5R/3E5pmUrIHbDq6jOQhyOfp0pB8GzwLLrVvbI7olwZoI1OD5ZHAyenTAq40fVW1e0tp1hubaKVmzHIwJAHvjjrSHkljejTLa0XJQ3FoFkSSZGBjCq49JJ4JHWpbS1jVo7+bc0Kx+VDbs20MR265P1+lA6bdPC0jtKsO445A6ewo8XEbsEmZ/L7Mp4UH2x0rZh50l6LcUBXlrCyyX9xCyKcSiAqV85hwqhQcLGPb83eltPD+sX6/G3OqW1tJOTJ5W5k2gnI9I6HGDinc2djIDIZmabduQ7sjP1FBXeix3FzJPcTT+a5y3luyrn6AcCupi5qaAeIbXTNvld5BG0hRg1R+J3Fh4Uv7qG3JkCEbs425wM/emS6EbAlMg4zheM/b3/WgNW05NV025sJGAiuYWidiecn5X/Q14rBD8ojOx80XWktHaPe2yQ6jbO2Lq3STMsbnOMtjABHtke5pTv/Mmka1ZwgQ+iO4yJIwOqgnOV9uo+oq80/xFfaBrdzp935ZeKYwvI5IIC8E+447YrzV5TrBeW20k7okDRzQBtywk9WAJU++SM17rGvxSCclQm6jHNInmu7SNnyjk7jgdM+4r3wzqFppesxX06mSJMrvUY8vI6+9E6rM1pfO8iKZCMMV9Jz2Jx3qovJpJViTLGOM8HYA4J45bqcYp0oJqjLL0+ovAHi7w2dB+BlkWZoZVlOzYCY+Sd3GT82OufViq+WX4S68vT7+K5tZYh5hkTC+WfUq88hl3HjsQa434A8RXOnC5hv7O1v8AT7iQTSW08Q3bgMb1f5oz9R1pofX9FkYj4PVLFC+N0dysy/RQrj98N+lY54n9A/E34Odxc6xd2qW099DHaxR7lVAFKhfQMEck5YgsOQNo6Cg57u6juZzcosxnCGVpArZ77lPY5XqPelI658Sv4N5cekF3QR7myOPkz6hgflOaKbVIC2IrlLuEqCsqIVxlc7SDyD9KROEkhE8M0WTXJijKAgK5yF64qS11IxuNiQ7WPIZMgH9KqzIJEypz34rTzV7gjis77R8Zmba0NEnii6axNpJdSzwKysYpG9I9Wcjflge2abfEeoW9zo81154C/DkLtmBmklcj0E/KyL1IGO1cmd2ZRzx9etWMF2RZTQocK3MjAtlh7N70Upyr0bGf40Baq+64cht4JO1geD9qrUuGjcHg88iibyQyuCHyB0JGKrJXO454PvSl+ha9LyFon1q0VAwS5dYXQuAC7HAOT8o5Xn6GtJdOvYb2VNRtp4EhkeOSQIr7WBKlQf0I5oBWeaWK1jQSiTBlXtgdzT1ot3cCQ3d5O13duSFlkGEQZPIXu31980GSXU34kpLZV6RqNnpfiaVtJSS5gu4EiWKRimHCggt9M7sV0DR7XybNHKS7QnIkYMwz9aV4LkWl6rNL5kU52TbUO3cPkJ/nmm6yjd4VkMhdW+mKw5JNmu9Bbo0qI3kMFA9BAHPvmtVLG2lUjO4jaGOMff3reB/JUgzKi5O8MSyD/wAR1qSSW2mhYts3BRsEYbD8/wCk0lPZVm9urjDRwpKQPUU4AosX6qNsupRK46hHbA/Y1BGI47UedKkMByp3jlvtjJH7UIJbGIeXkenjiIH+eaYsrRGxztbpny3lBWbhmxwf0qHdC4cqoEZ9O3PU/T2P1qWYMF8yPbsXow6DmhGhnt0Zgp2sgy2eP2rHG4pAnDv48eHov8cmvYbe3DXwWRlU5eNgMFmHXmuZ6VpWrhGt7VIrhlbctsQVdvqD3P0NfSPji1tLq3ikuEkJf0rkg+kex+9ch1rTpLa7LWqsWV8KgOGz2INej4fMUlUgZOjnGoS20qul7Z3NtfFs+skggdQc96jih06SVSr3EZD79ki5DcdM+1PNwltdyi31uyaTY2SsykAH78Z+4qFvBKJaHUNPuWWxBI2uyvtIOSuBzjHQkfrXYUrVokZRYsO7g5VRGoXoP6VNYySXLgRCRpTywVC37jt96sX0iWMmWS0fypW2oyNtCZPqOeV4JOOe1RvpMlvO6iK4VQp3ysB+VhuK47nPHuCDUTHpa0eQHaoST1YYkjrg+4oi1uxHN5yytHLkgyooLsPZgeD9+D9TVZcPIJlFtaSkxoBL5bCT1bjyAPVyADj61XT6hErbZmaInoJEKf8A7VVYdjYb1bdU8xYSD0miZuXY8Kw6DAz7VPeXIimC2115ykEqXgZG465XH9+aV9O1HypUeC5QdsnkN7jB61b2s8N16PPaBkfzcH1RHHsw+U/pj7UqWKImXHhP6C2vmQDzumQAf/yi0uPNiYrJk9/r9K0nUBZ4wRJLMFyssuwSrjoHxgk/7v3pft5ZLWcwsHh2ttaKQbWjPas+TDrRkzcboriXtxJuJJ4OKrrqUkqg5JrWa53Sf5i8cEZqv1C+S1TzHb1yDCKD1HvWXozEouywgujHOYEYbivqb+1OmkaiZWt4s7AMbiTgAY6/pSFoCrdLJwwZSCoNMmkeat0V24IYg5PPakZo36dCEdaHe30lZYppJZ22O7JHLnKs2MgY/wDvWrjw5e3MkKJsWKZQUdBwA4+tDaeH2Kkkssjx5IDAHGcYxXlxM9v4uWO6iEMOoR8CMbQJkGP3I5rBK3oai8e2maYG5uBEAOWVwQc+5Joq3byJQUbeF/8AcPy0JaRXMdrzctHGDuOweoj/AEipReaXbwhJEBnLbnMzerHYHbSpJl2H7rdyQpQPnt2+tetdvGxRXkwvAwKDSQDBWHch7hySaLWJ9ozBJ+60txZLGgpOLQAt6ehZOV+Y/wDxUjzotmTKynIwAT/fvQsMjrCsAJBwxc54UHGCT/40PNOZdsj+SU7EdePpWhwVESsh1f8AGtxAUUJMpiUheRnnNcm1rTGhfzTlgGIxjoRXXniikQE7iecHH8wKS9duI7ue4trNYyjEh5FGRnvj2P0pmOFKy3Gzkuo3F0IPh5pZJIISTHGxyEJ64qot7uaBsLIYN2SDTpqmlLBM0ciqxG7JYfMf+aW9RsSGBVMAEqo+tdHDmmtCJ4l9EUOtL5IS5ghu4m4dclT+4xitfjdMR82j3douOEE3mKP0aql7Qbn3vjgnGeCap5oJ1hLFyFGOBW+GVv0U5ZI+Dst7ojwNLe3M73COjxKsSqHYn1EsCCpxge3FBx6po/8Ah0tq0sqLK+/zSA7rg/KB2BzSbesU2hCwGAxLdTQspY/KdvOc+1N7lxyZfscr9/Bkjzyx/Cq35EmiwSC30Ht3rW0u9FsR5sF7pMLlfQqmQheeh96R7lTII448Hrk44IoRUkyVUbvfjmp3sbHkNaH0ajpyRuFu4nDKzPEgZ13e4B6UHc6lYT27JNd5cIAim3bIx0GS1KtnKEkwWMa9yepGOlSWU2cpyzHjJ5qm9EedssVmlZzIpeTHXI6VkNpc3ExmmPXjcT0FBncuVDkDd0q00qF5XCqCQev0rLJ0hFIv9Aigt5YUkld1dtmIgNx+gzTFGsmn3cEUUc9zFK7YLqC4Oe5Ht0qr0TTI4Y1nAkedJMn07VQHpz3pgV2G0skkah8yY5z0GfpzWHJO9D4JjvZvFIYvMWaNgSVLIRu9608TwJc6KtyDKsllILuPYcn0/N/L+lAx3upQalHPNJNKyfK6cAfQfSrOK7XUfwz6SSQ6EEZ96xNUMDbG7NxbxXMDqySxg5z2PtRO6Jrhd8CD08Pty370seBZWtbe80p2JlsLloo0H5geV/TBpnhxHKjzx+rO7y88tjt9qBxpkCA8XEyGNXx8pz6ifcdK2WK9kG+WYRueqifGKHk8yCYSxN5oYZbjhc9h2oaaeSSQs5uSx6+o/wBqFlMbDMJSsaTK8ZtWXdnvkY/lUM5tSsStKWG1UG043ADls1QNcxwxgpKjRqu0YPXI6/yra11C2hRPMJZ2wVUjgYOf6cV1Ph0EmkwrxGkt7NCtvqs1nG7fjxxr8wxxg+1VlxJb2NqLa2YNEH2qQMEnu1aXGp74J5n3GTfsVSduBnJxVRNqUTQRTSruA3eXjpnHelfG0RzRmq2yTOGjLvLIWG9+/wBqX9YsEWFGTzFeMtI6exAwf3x/OrAaruk/E5AHBB4Bquv7lZmL7yEZSGGe9OxxYvsKd5YofOdpMHqi4+buP3qjvLYqGJbDAjINM1zJGYxH5nUhQfbvmqe+bLbWAcB9vHXFaoCnMoru3eO4dGO44yD2YUA1uzzgctuB3EDpV03lLGVVup9Oe3NAurpBI4PpYhQB/OnRYLlZXbB5UavkMHJAz2qNZZlkJjOwnjO0YqwigSX84UqO9eSwxRxrwOTkd80QH2QMXMQRriNW9ynLVp+DH+MECueMA8ftW0wJnYkKRjIAHStz5cgC9V9yORQybQQPEkkkpDHJ+YnFOvg3TviLhXdG2gjp9aW7KGL8spCtx05p20DUIbeHZEBvC7QWrLlego+nQ9KtYJ1MU2AysAGUdQOlZrlpPbWDNZtGk/mqVLL15PJ+g/vS9a6vHCB5Vw7cAEOvH7ijn1pJJESSSOVO+3OP51gcd2Pi0X0EwksrY+WIZfLUMD2wOQKPsrf4iHzFKxkZC7hmlyLVLQNx6cLj1nIraDV0jOEcgDqqtnOe9LcWFZaNo0kPiOTUYZR5M9sqTMCAVdTxxREcs1pdGOeVXZTu3Biy/vUOmaklwxjeaCPJxucHNEyarBauYY1jmCHuMhjUatlWGxXU0zeUpZ3f1YK5DAfapCLiUmRWWINzsEmAKpZLwXjedJOIZQcKqDAH7VOljI6hg5weelV0spsp49VuZrZGu2iwo2hQAMYH9xQlxqUUkS732Fmw2D8opeuJX0+R97CaVCVlRsldw6AULJeslquVw00asd3O8nn9K9E8aoS5/oZL7UWRFih9aAZO32+tVV7dPJZt28uXcFz2xUFvdwGMgyYK8DPX/t+v3oZ7mNiUcMJSpDKeMfbsRSnhQLmwjzs2UcrMFbJdv930Faz3SSKhzgcnJ7igrxolFuhfOBwf9JoI3JJ+HYDcDj7CrjiSK7mkrn4gQ43MBz9BUN0UyXfCnOAemTUszlmjcKXZ8+rHt1oa6Dsi7QH3nKjrn71fT9AWAyW7uDjGU61oyIGVcYTtz396KkYo7E9ehP09q0eJWB4AWQZHfFXGDJYCY0Y4dQrDpjritrmCNokdW27e9FMkdxCxVCk0Y429CKGmR1cPH2GCD0NF1a9LRWTITcuCCGA71tGoEY2jJNSzqRdm4lYBEXaoA61JIFLk24A/TvVONlksUsZiIC8DqxGCDRVvP5S5LEg+3WgGZXTExYOoySozmtnjTbFIk21SPlakzxshdWl8xcbC3HY0SL+Q53nOD070vwS+VKN7kqf9FECRXb/p9wYdFf5mrO8LGKRdC+Y4TcRjkg0Qmo26Rgs0wbpuQdKXXu2KBZGAKHsOterKMltgOKH4WX2GWLU3OFW7Mo7HGCKJt9WlDECcsoPTPNKhuH8tjvwe2ABj+Vbi+kMaq8asuOpQA/vVPF/ROw8xazdqDgjLDqQK0Hi25iHl+YTt4+Y0nC6EkY2MwwOAx/4rI7r0DcOe9V8ZLZbu7tocDszFmkYkk8nmtouYjnnESY+nprKyuy/TPE1f8h7hQAf0qa75t2J5K42n2+1ZWULCAbkkx2hJzlWqNv8AMjPfA/pWVlUQ3tmb4G75PpYY56VCvFvOR2YY+lZWULICXP8Alk/7z/WtW4hJHB3VlZRQ9IRtxMSO55rSP/1DjtjpWVlTJ4QrtQJ8pxniiLHi6tgOAy8/WsrKWiiGQkX10o4ULwB0ry55js888f3rKyqn4Q0biQY457VOSfNjbJyO9ZWUplonuAPjwMDHH9K8X/1RHbNZWULDJFZhkBiBnoDWIzNclWYkbehNZWVTIT2AHxKjAxioJuJWx71lZVER/9k=" },
  ],
};

function EspeciesRef({ plaga, onCount, onDetalle }) {
  const lista = ESPECIES[plaga];
  const [counts, setCounts] = React.useState(lista ? lista.map(() => 0) : []);
  if (!lista) return null;
  const notify = (next) => {
    const total = next.reduce((a, b) => a + b, 0);
    if (onCount) onCount(total);
    if (onDetalle) {
      const detalle = {};
      lista.forEach((e, i) => { if (next[i] > 0) detalle[e.comun] = next[i]; });
      onDetalle(detalle);
    }
  };
  const tap = (i) => {
    const next = [...counts];
    next[i] += 1;
    setCounts(next);
    notify(next);
  };
  const dec = (i) => {
    const next = [...counts];
    next[i] = Math.max(0, next[i] - 1);
    setCounts(next);
    notify(next);
  };
  const reset = (i) => {
    const next = [...counts];
    next[i] = 0;
    setCounts(next);
    notify(next);
  };
  const total = counts.reduce((a, b) => a + b, 0);
  return (
    <div>
      {total > 0 && (
        <div style={{ marginBottom: 8, fontFamily: FONT, fontSize: 13, color: C.accent, fontWeight: 700 }}>
          Total contado: {total}
        </div>
      )}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 10 }}>
      {lista.map((e, i) => (
        <div key={i}
          onClick={() => tap(i)}
          style={{ background: counts[i] > 0 ? C.accentLight : C.inputBg, border: `1.5px solid ${counts[i] > 0 ? C.accent : C.border}`, borderRadius: 10, overflow: "hidden", display: "flex", alignItems: "center", gap: 8, padding: 6, cursor: "pointer", userSelect: "none", transition: "all 0.15s", position: "relative" }}>
          <img src={e.foto} alt={e.nombre}
            style={{ width: 52, height: 52, objectFit: "cover", borderRadius: 7, flexShrink: 0 }}
            onError={ev => { ev.target.style.display = "none"; }}
          />
          <div style={{ flex: 1 }}>
            <div style={{ fontFamily: SANS, fontSize: 11, fontWeight: 700, color: C.text, lineHeight: 1.2 }}>{e.comun}</div>
            <div style={{ fontFamily: SANS, fontSize: 10, color: C.textFaint, fontStyle: "italic", lineHeight: 1.3, marginTop: 2 }}>{e.nombre}</div>
            {counts[i] > 0 && (
              <div style={{ display: "flex", alignItems: "center", gap: 4, marginTop: 4 }}>
                <button onClick={ev => { ev.stopPropagation(); dec(i); }}
                  style={{ background: C.accent, border: "none", borderRadius: 6, width: 22, height: 22, color: "#fff", fontSize: 16, fontWeight: 700, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", lineHeight: 1, touchAction: "manipulation" }}>−</button>
                <span style={{ fontFamily: FONT, fontSize: 15, fontWeight: 700, color: C.accent, minWidth: 18, textAlign: "center" }}>{counts[i]}</span>
                <button onClick={ev => { ev.stopPropagation(); reset(i); }}
                  style={{ background: "none", border: "none", color: C.textFaint, fontSize: 11, cursor: "pointer", padding: 0, lineHeight: 1 }}>✕</button>
              </div>
            )}
          </div>
          {counts[i] > 0 && (
            <div style={{ position: "absolute", top: 5, right: 7, background: C.accent, color: "#fff", borderRadius: "50%", width: 20, height: 20, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, fontWeight: 700, fontFamily: FONT }}>{counts[i]}</div>
          )}
        </div>
      ))}
      </div>
    </div>
  );
}

// ── CONTADOR GRANDE +/− para campo ───────────────────────────
const PlagaCounter = ({ value, onChange, label, unit, step = 1 }) => {
  const num = parseFloat(value) || 0;
  const btnBase = {
    width: 64, height: 64, border: "none", fontSize: 32, fontWeight: 700,
    cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center",
    userSelect: "none", WebkitUserSelect: "none", touchAction: "manipulation", flexShrink: 0,
  };
  return (
    <div style={{ marginBottom: 12 }}>
      {label && <Label>{label}</Label>}
      <div style={{ display: "flex", alignItems: "center", borderRadius: 14, overflow: "hidden", border: `2px solid ${num > 0 ? C.accent : C.border}`, background: C.inputBg }}>
        <button
          onClick={() => onChange(String(Math.max(0, parseFloat((num - step).toFixed(1)))))}
          style={{ ...btnBase, background: num > 0 ? C.accentLight : "#f0f4f0", color: num > 0 ? C.accent : C.textFaint }}
        >−</button>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", background: num > 0 ? C.accentLight : "transparent", minHeight: 64 }}>
          <span style={{ fontFamily: FONT, fontSize: 34, fontWeight: 700, color: num > 0 ? C.accentDark : C.textFaint, lineHeight: 1 }}>{num}</span>
          {unit && <span style={{ fontSize: 10, color: C.textFaint, marginTop: 2 }}>{unit}</span>}
        </div>
        <button
          onClick={() => onChange(String(parseFloat((num + step).toFixed(1))))}
          style={{ ...btnBase, background: C.accent, color: "#fff" }}
        >+</button>
      </div>
    </div>
  );
};

const NIVELES = ["BAJA", "MEDIA", "ALTA"];
const NivelSelect = ({ value, onChange }) => (
  <div style={{ display: "flex", gap: 8 }}>
    {NIVELES.map(n => (
      <div key={n} onClick={() => onChange(value === n ? "" : n)}
        style={{
          flex: 1, textAlign: "center", padding: "10px 6px", borderRadius: 10, cursor: "pointer",
          border: `1.5px solid ${value === n ? (n === "ALTA" ? "#c0392b" : n === "MEDIA" ? "#c97a1a" : "#2d7a3a") : "#dde5d8"}`,
          background: value === n ? (n === "ALTA" ? "#fdecea" : n === "MEDIA" ? "#fef3e0" : "#eaf4ec") : "#f4f6f3",
          color: value === n ? (n === "ALTA" ? "#c0392b" : n === "MEDIA" ? "#c97a1a" : "#2d7a3a") : "#94b09a",
          fontFamily: "'DM Sans', sans-serif", fontSize: 13, fontWeight: value === n ? 700 : 400,
          transition: "all 0.15s", userSelect: "none"
        }}>{n}</div>
    ))}
  </div>
);

const PlagaRow = ({ title, scientific, children, last, especiesPlaga, onSetPlaga, onSetDetalle }) => (
  <div style={{ paddingBottom: 14, marginBottom: last ? 0 : 14, borderBottom: last ? "none" : `1px solid ${C.border}` }}>
    <div style={{ fontFamily: SANS, fontSize: 13, fontWeight: 700, color: C.text, marginBottom: scientific ? 2 : 8 }}>{title}</div>
    {scientific && <div style={{ fontFamily: SANS, fontSize: 11, color: C.textFaint, marginBottom: 8, fontStyle: "italic" }}>{scientific}</div>}
    {especiesPlaga && onSetPlaga && <EspeciesRef plaga={especiesPlaga} onCount={onSetPlaga} onDetalle={onSetDetalle} />}
    {children}
  </div>
);

const StarRating = ({ value, onChange, label }) => (
  <div>
    <Label>{label}</Label>
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
      {[1, 2, 3, 4, 5].map(n => (
        <div key={n} onClick={() => onChange(n)} style={{ width: 40, height: 40, borderRadius: 10, background: n <= value ? C.accent : C.inputBg, border: `1.5px solid ${n <= value ? C.accent : C.border}`, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: FONT, fontSize: 14, fontWeight: 700, color: n <= value ? "#fff" : C.textFaint, cursor: "pointer", transition: "all 0.15s" }}>{n}</div>
      ))}
      <span style={{ fontFamily: SANS, fontSize: 12, color: C.textFaint, alignSelf: "center", marginLeft: 4 }}>
        {["", "Muy bajo", "Bajo", "Medio", "Alto", "Muy alto"][value] || ""}
      </span>
    </div>
  </div>
);

class ErrorBoundary extends React.Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(e) { return { error: e.message }; }
  render() {
    if (this.state.error) return (
      <div style={{ padding: 20, background: "#fff", color: "#c00", fontFamily: "monospace", fontSize: 12 }}>
        <b>Error:</b> {this.state.error}
      </div>
    );
    return this.props.children;
  }
}


// ── PLANTILLA EDITOR ─────────────────────────────────────────
function PlantillaEditor({ cultivo, plantilla, onSave, onCancel }) {
  const [estadios, setEstadios] = useState((plantilla?.estadios || []).join(", "));

  const handleSave = () => {
    const nuevosEstadios = estadios.split(",").map(s => s.trim()).filter(Boolean);
    onSave({ ...plantilla, estadios: nuevosEstadios });
  };

  return (
    <div style={{ marginTop: 12, background: C.sectionBg, border: `1.5px solid ${C.accent}40`, borderRadius: 12, padding: 14 }}>
      <div style={{ fontFamily: FONT, fontSize: 11, color: C.accentDark, fontWeight: 700, letterSpacing: 1, marginBottom: 10 }}>
        EDITANDO PLANTILLA — {cultivo.toUpperCase()}
      </div>
      <div style={{ marginBottom: 10 }}>
        <Label>Estadios (separados por coma)</Label>
        <textarea
          value={estadios}
          onChange={e => setEstadios(e.target.value)}
          rows={3}
          placeholder="V1, V2, V3, R1, R2..."
          style={{ width: "100%", background: C.inputBg, border: `1.5px solid ${C.border}`, borderRadius: 10, padding: "10px 12px", fontFamily: FONT, fontSize: 13, color: C.text, outline: "none", boxSizing: "border-box", resize: "none" }}
        />
        <div style={{ fontSize: 10, color: C.textFaint, marginTop: 4 }}>Estos estadios se guardan en tu dispositivo y se usan como chips de selección rápida</div>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <button onClick={handleSave}
          style={{ flex: 1, background: C.accent, border: "none", borderRadius: 10, padding: "10px", color: "#fff", fontFamily: FONT, fontSize: 12, fontWeight: 700, cursor: "pointer" }}>
          Guardar plantilla
        </button>
        <button onClick={onCancel}
          style={{ flex: 1, background: C.inputBg, border: `1.5px solid ${C.border}`, borderRadius: 10, padding: "10px", color: C.textDim, fontFamily: SANS, fontSize: 12, cursor: "pointer" }}>
          Cancelar
        </button>
      </div>
    </div>
  );
}


// ── ACORDEON COLAPSABLE ───────────────────────────────────────
function Acordeon({ titulo, icono, badge, children, defaultOpen = false }) {
  const [abierto, setAbierto] = useState(defaultOpen);
  return (
    <div style={{ background: C.card, border: `1.5px solid ${abierto ? C.accent + "40" : C.border}`, borderRadius: 16, overflow: "hidden", marginBottom: 14 }}>
      <div
        onClick={() => setAbierto(v => !v)}
        style={{ background: abierto ? C.accentLight : C.sectionBg, padding: "12px 16px", display: "flex", alignItems: "center", gap: 10, cursor: "pointer", borderBottom: abierto ? `1px solid ${C.accent}30` : "none" }}
      >
        <span style={{ fontSize: 20 }}>{icono}</span>
        <span style={{ fontFamily: FONT, fontSize: 12, fontWeight: 700, color: abierto ? C.accentDark : C.textDim, letterSpacing: 2, flex: 1 }}>{titulo}</span>
        {badge != null && (
          <span style={{ background: C.accent, color: "#fff", fontSize: 10, fontWeight: 700, borderRadius: 10, padding: "1px 8px", fontFamily: FONT, minWidth: 20, textAlign: "center" }}>
            {badge}
          </span>
        )}
        <span style={{ fontSize: 12, color: C.textFaint, marginLeft: 4 }}>{abierto ? "▲" : "▼"}</span>
      </div>
      {abierto && (
        <div style={{ padding: "14px 16px" }}>{children}</div>
      )}
    </div>
  );
}

function AppInner({ session, onLogout }) {
  const [step, setStep] = useState("form");
  // Lotes desde estructura_lotes (Supabase) — cache offline, fallback hardcodeado
  const [EMPRESAS, setEmpresas] = useState(() => loadEstructuraCache() || EMPRESAS_FALLBACK);
  const [lotesDesactualizados, setLotesDesactualizados] = useState(false);
  useEffect(() => {
    let vivo = true;
    // El .catch mudo de antes escondió durante semanas que la lista de lotes había
    // dejado de actualizarse. Ahora, si falla, se avisa en pantalla.
    const cargar = () => fetchEstructuraLotes()
      .then(e => { if (vivo) { setEmpresas(e); setLotesDesactualizados(false); } })
      .catch(() => { if (vivo) setLotesDesactualizados(true); });
    cargar();
    window.addEventListener("online", cargar);
    // Al volver a la app (el monitoreador la deja abierta todo el día).
    const alVolver = () => { if (document.visibilityState === "visible") cargar(); };
    document.addEventListener("visibilitychange", alVolver);
    return () => {
      vivo = false;
      window.removeEventListener("online", cargar);
      document.removeEventListener("visibilitychange", alVolver);
    };
  }, []);
  const [tab, setTab] = useState("monitoreo"); // "monitoreo" | "gastos"
  const [photos, setPhotos] = useState([]);
  const [gps, setGps] = useState(null);
  const [gpsLoading, setGpsLoading] = useState(false);
  const [pendingCount, setPendingCount] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState(null);
  const fileRef = useRef();
  const syncingRef = useRef(false); // lock para evitar syncQueue concurrentes
  const submittingRef = useRef(false); // lock para evitar doble envío

  useEffect(() => {
    setPendingCount(getQueue().length);

    let syncTimer = null;
    const trySync = async () => {
      if (syncingRef.current) return; // ya hay un sync corriendo, ignorar
      if (!navigator.onLine) return;
      if (getQueue().length === 0) { setPendingCount(0); return; }
      syncingRef.current = true;
      setSyncing(true);
      await refreshSessionIfNeeded().catch(() => {});
      try {
        // Sin timeout artificial — syncQueue corre hasta completar para no perder datos
        const result = await syncQueue();
        setPendingCount(getQueue().length);
        setSyncError(result?.error ?? null);
      } finally {
        setSyncing(false);
        syncingRef.current = false;
      }
      if (getQueue().length > 0 && navigator.onLine) {
        syncTimer = setTimeout(trySync, 30000);
      }
    };

    // Disparar sync al recuperar señal (con 1.5s de espera para que la red esté lista)
    const onOnline = () => { clearTimeout(syncTimer); syncTimer = setTimeout(trySync, 1500); };

    // Disparar sync cuando el monitoreador vuelve a la app (visibilitychange)
    const onVisible = () => {
      if (document.visibilityState === "visible" && navigator.onLine) {
        clearTimeout(syncTimer);
        syncTimer = setTimeout(trySync, 1000);
      }
    };

    trySync(); // intento inicial al abrir la app
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      clearTimeout(syncTimer);
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // ── WAKE LOCK: pantalla no se apaga durante el monitoreo ──────
  useEffect(() => {
    let wakeLock = null;
    const acquire = async () => {
      try {
        if (navigator.wakeLock) wakeLock = await navigator.wakeLock.request("screen");
      } catch { /* dispositivo no soporta o denegado */ }
    };
    acquire();
    const onVisible = () => { if (document.visibilityState === "visible") acquire(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => { wakeLock?.release(); document.removeEventListener("visibilitychange", onVisible); };
  }, []);

  const [subzona, setSubzona] = useState("");
  const [data, setData] = useState({
    empresa: "", campo: "", lote: "", cultivo: "",
    fecha: hoyLocal(),
    hora: new Date().toTimeString().slice(0, 5),
    estacionMuestreo: "",
    plantasPorMetro: "", distanciaEntresurco: "", estadioFenologico: "",
    cobertura: "",
    vuelco: false,
    isocas: "", isocasDano: "", isocasDetalle: {}, chinchesDetalle: {},
    chinches: "", chinchesDano: "",
    pulgones: "", pulgonesDano: "",
    trips: "", tripsDano: "",
    aranhuelas: "", aranhuelasDano: "",
    chicharrita: "", chicharritaDano: "",
    cogollero: "", cogolleroDano: "",
    otraPlaga: "", otraPlagaCantidad: "",
    caracol: "", caracolDano: "",
    enfermedades: [], enfermedadIntensidad: 0, enfermedadNota: "",
    malezas: [], malezaCobertura: "", malezaNota: "",
    estresHidrico: 0,
    danoHerbicida: false, danoHerbicidaNota: "",
    danoGranizo: false, danoGranizoNota: "",
    observaciones: "", recomendaciones: "",
  });

  const set = (key, val) => setData(p => ({ ...p, [key]: val }));

  // ── Plantilla por cultivo ─────────────────────────────────────
  const [editandoPlantilla, setEditandoPlantilla] = useState(false);
  const [plantillasLocales, setPlantillasLocales] = useState(() => getPlantillasGuardadas());

  const aplicarPlantilla = (cultivo) => {
    const p = getPlantilla(cultivo);
    if (!p) return;
    // Pre-completar estadio si está vacío
    if (!data.estadioFenologico && p.estadios?.length > 0) {
      set("estadioFenologico", p.estadios[0]);
    }
  };

  const guardarPlantilla = (cultivo, nuevaPlantilla) => {
    const actualizadas = { ...plantillasLocales, [cultivo]: nuevaPlantilla };
    setPlantillasLocales(actualizadas);
    savePlantillas(actualizadas);
    setEditandoPlantilla(false);
  };

  // ── Estacion automática ───────────────────────────────────────
  const [estacionActual, setEstacionActual] = useState(0);

  // Cuando cambia campo → resetear contador visual al valor del nuevo campo
  useEffect(() => {
    if (data.empresa && data.campo && data.fecha) {
      const actual = getEstacionActual(data.empresa, data.campo, data.fecha);
      setEstacionActual(actual + 1);
    } else {
      setEstacionActual(0);
    }
  }, [data.empresa, data.campo, data.fecha]);

  // ── Historial del lote ────────────────────────────────────────
  const [historial, setHistorial] = useState([]);
  const [historialLoading, setHistorialLoading] = useState(false);
  const [mostrarHistorial, setMostrarHistorial] = useState(false);

  const fetchHistorial = async (lote) => {
    if (!lote || !navigator.onLine) return;
    setHistorialLoading(true);
    try {
      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/monitoreos?lote=eq.${encodeURIComponent(lote)}&order=fecha.desc,hora.desc&limit=3`,
        { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` } }
      );
      const d = await r.json();
      setHistorial(Array.isArray(d) ? d : []);
      // No abrir automáticamente — el usuario lo abre manualmente
    } catch { setHistorial([]); }
    setHistorialLoading(false);
  };

  const getGPS = () => {
    setGpsLoading(true);
    navigator.geolocation.getCurrentPosition(
      pos => { setGps({ lat: pos.coords.latitude.toFixed(6), lng: pos.coords.longitude.toFixed(6), acc: Math.round(pos.coords.accuracy) }); setGpsLoading(false); },
      () => { setGps({ error: true }); setGpsLoading(false); },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handlePhotos = (e) => {
    // Capturar GPS al momento de sacar la foto
    let photoGps = null;
    if (navigator.geolocation) {
      navigator.geolocation.getCurrentPosition(
        pos => { photoGps = { lat: pos.coords.latitude.toFixed(6), lng: pos.coords.longitude.toFixed(6), acc: Math.round(pos.coords.accuracy) }; },
        () => {},
        { enableHighAccuracy: false, timeout: 3000, maximumAge: 30000 }
      );
    }
    Array.from(e.target.files).forEach(file => {
      comprimirFoto(file).then(url => {
        setPhotos(p => [...p, { name: file.name, url, gps: photoGps, hora: new Date().toTimeString().slice(0,5) }]);
      });
    });
  };

  const canSubmit = data.empresa && data.campo && data.lote && data.cultivo;

  const handleSubmit = async () => {
    if (!canSubmit || submittingRef.current) return;
    submittingRef.current = true;
    setStep("confirm");
    try {
      // ID único por envío — sirve para detectar y descartar duplicados
      const _submitId = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const payload = {
        empresa: data.empresa,
        campo: data.campo,
        lote: data.lote,
        cultivo: data.cultivo,
        fecha: data.fecha,
        hora: data.hora,
        estacion_muestreo: data.lote ? estacionActual : null,
        gps_lat: gps && !gps.error ? parseFloat(gps.lat) : null,
        gps_lng: gps && !gps.error ? parseFloat(gps.lng) : null,
        gps_precision: gps && !gps.error ? gps.acc : null,
        plantas_por_metro: data.plantasPorMetro ? parseFloat(data.plantasPorMetro) : null,
        distancia_entresurco: data.distanciaEntresurco ? parseFloat(data.distanciaEntresurco) : null,
        estadio_fenologico: data.estadioFenologico || null,
        cobertura: data.cobertura ? parseFloat(data.cobertura) : null,
        vuelco: data.vuelco,
        isocas: data.isocas ? parseFloat(data.isocas) : null,
        isocas_dano: data.isocasDano ? parseFloat(data.isocasDano) : null,
        chinches: data.chinches ? parseFloat(data.chinches) : null,
        chinches_detalle: data.chinchesDetalle && Object.keys(data.chinchesDetalle).length > 0 ? data.chinchesDetalle : null,
        isocas_detalle: data.isocasDetalle && Object.keys(data.isocasDetalle).length > 0 ? data.isocasDetalle : null,
        chinches_dano: data.chinchesDano ? parseFloat(data.chinchesDano) : null,
        pulgones: data.pulgones || null,
        pulgones_dano: null,
        trips: data.trips || null,
        trips_dano: null,
        aranhuelas: data.aranhuelas || null,
        aranhuelas_dano: data.aranhuelasDano || null,
        chicharrita: data.chicharrita ? parseFloat(data.chicharrita) : null,
        chicharrita_dano: data.chicharritaDano ? parseFloat(data.chicharritaDano) : null,
        cogollero: data.cogollero ? parseFloat(data.cogollero) : null,
        cogollero_dano: data.cogolleroDano ? parseFloat(data.cogolleroDano) : null,
        otra_plaga: data.otraPlaga || null,
        otra_plaga_cantidad: data.otraPlagaCantidad ? parseFloat(data.otraPlagaCantidad) : null,
        caracol: data.caracol ? parseFloat(data.caracol) : null,
        caracol_dano: data.caracolDano ? parseFloat(data.caracolDano) : null,
        enfermedades: data.enfermedades.length > 0 ? data.enfermedades : null,
        enfermedad_intensidad: data.enfermedadIntensidad || null,
        enfermedad_nota: data.enfermedadNota || null,
        malezas: data.malezas.length > 0 ? data.malezas : null,
        maleza_cobertura: data.malezaCobertura ? parseFloat(data.malezaCobertura) : null,
        maleza_nota: data.malezaNota || null,
        estres_hidrico: data.estresHidrico || null,
        dano_herbicida: data.danoHerbicida,
        dano_herbicida_nota: data.danoHerbicidaNota || null,
        dano_granizo: data.danoGranizo,
        dano_granizo_nota: data.danoGranizoNota || null,
        observaciones: data.observaciones || null,
        recomendaciones: data.recomendaciones || null,
        fotos_count: photos.length,
        fotos_gps: photos.filter(p => p.gps).map(p => ({ gps: p.gps, hora: p.hora })).length > 0
          ? photos.filter(p => p.gps).map(p => ({ lat: p.gps.lat, lng: p.gps.lng, hora: p.hora }))
          : null,
        monitoreador_email: session?.user?.email || null,
        monitoreador_nombre: session?.user?.user_metadata?.nombre || session?.user?.email?.split("@")[0] || null,
        client_submit_id: _submitId,
      };
      try {
        // Insert y obtener ID para subir fotos
        const authTok = await refreshSessionIfNeeded();
        const insertRes = await fetch(`${SUPABASE_URL}/rest/v1/monitoreos`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "apikey": SUPABASE_KEY,
            "Authorization": `Bearer ${authTok}`,
            "Prefer": "return=representation"
          },
          body: JSON.stringify(payload)
        });

        if (!insertRes.ok) throw new Error(await insertRes.text());
        const [monitoreoInsertado] = await insertRes.json();
        const monitoreoId = monitoreoInsertado?.id;

        // Subir fotos si hay y tenemos el ID
        if (photos.length > 0 && monitoreoId) {
          const urls = await subirTodasLasFotos(photos, monitoreoId);
          if (urls.length > 0) {
            await fetch(`${SUPABASE_URL}/rest/v1/monitoreos?id=eq.${monitoreoId}`, {
              method: "PATCH",
              headers: {
                "Content-Type": "application/json",
                "apikey": SUPABASE_KEY,
                "Authorization": `Bearer ${authTok}`,
                "Prefer": "return=minimal"
              },
              body: JSON.stringify({ fotos_urls: urls, fotos_count: urls.length })
            });
          }
          // Si alguna no subió, las guardamos para reintentarlas después.
          // El monitoreo ya quedó guardado, así que el catch de abajo no corre
          // y sin esto las fotos se perdían para siempre.
          if (urls.length < photos.length) {
            const tempFotos = Date.now();
            await idbSaveFotos(tempFotos, photos);
            addFotosPend(monitoreoId, tempFotos);
          }
        }

        // Si por race condition el mismo ítem entró en la cola, sacarlo
        removeFromQueueBySubmitId(_submitId);
        // El timer automático se encarga de otros pendientes
        setPendingCount(getQueue().length);
      } catch {
        // Sin conexión: guardar datos en localStorage y fotos en IndexedDB
        const tempId = Date.now();
        addToQueue({ ...payload, _submitId, _tempId: tempId });
        if (photos.length > 0) await idbSaveFotos(tempId, photos);
        setPendingCount(getQueue().length);
      }
      // Incrementar estacion para la próxima parada del mismo campo
      if (data.empresa && data.campo && data.fecha) {
        const siguiente = incrementarEstacion(data.empresa, data.campo, data.fecha);
        setEstacionActual(siguiente);
      }
      setStep("success");
    } catch (err) {
      console.error(err);
      setStep("form");
      alert("Error inesperado. Intentá de nuevo.");
    } finally {
      submittingRef.current = false;
    }
  };

  const reset = () => {
    setStep("form"); setPhotos([]); setGps(null);
    // Mantiene empresa, campo y fecha para seguir la jornada — solo limpia lote y datos
    setSubzona(""); setData(p => ({ ...p, lote: "", cultivo: "", estacionMuestreo: "", plantasPorMetro: "", distanciaEntresurco: "", estadioFenologico: "", cobertura: "", vuelco: false, isocas: "", isocasDano: "", chinches: "", chinchesDano: "", pulgones: "", pulgonesDano: "", trips: "", tripsDano: "", aranhuelas: "", aranhuelasDano: "", chicharrita: "", chicharritaDano: "", cogollero: "", cogolleroDano: "", caracol: "", caracolDano: "", otraPlaga: "", otraPlagaCantidad: "", enfermedades: [], enfermedadIntensidad: 0, enfermedadNota: "", malezas: [], malezaCobertura: "", malezaNota: "", estresHidrico: 0, danoHerbicida: false, danoHerbicidaNota: "", danoGranizo: false, danoGranizoNota: "", observaciones: "", recomendaciones: "" }));
    setHistorial([]); setMostrarHistorial(false);
  };

  if (step === "success") return (
    <div style={{ maxWidth: 430, margin: "0 auto", minHeight: "100vh", background: C.bg, fontFamily: SANS, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 32, textAlign: "center" }}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;700&family=DM+Sans:wght@400;600;700&display=swap'); * { box-sizing: border-box; }`}</style>
      <div style={{ width: 80, height: 80, borderRadius: "50%", background: C.accentLight, border: `3px solid ${C.accent}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 36, marginBottom: 20 }}>✓</div>
      <div style={{ fontSize: 22, fontWeight: 700, color: C.text, marginBottom: 8 }}>Monitoreo enviado</div>
      <div style={{ fontSize: 12, color: C.accent, marginBottom: 1 }}>{data.empresa}</div>
      <div style={{ fontSize: 13, color: C.textDim, marginBottom: 2 }}>{data.campo}</div>
      <div style={{ fontSize: 14, fontWeight: 700, color: C.text, marginBottom: 4 }}>{data.lote}</div>
      <div style={{ fontSize: 13, color: C.textFaint, marginBottom: 4 }}>{data.cultivo}{data.lote ? ` · Estación ${estacionActual - 1}` : ""}</div>
      <div style={{ fontSize: 13, color: C.textFaint, marginBottom: 4 }}>{data.fecha} · {data.hora}</div>
      {gps && !gps.error && <div style={{ fontSize: 12, color: C.textFaint, marginBottom: 4 }}>📍 {gps.lat}, {gps.lng}</div>}
      <div style={{ fontSize: 13, color: C.textFaint, marginBottom: 12 }}>{photos.length} foto{photos.length !== 1 ? "s" : ""}</div>
      <div style={{ background: pendingCount > 0 ? C.warnLight : C.accentLight, border: `1.5px solid ${pendingCount > 0 ? C.warn + "60" : C.accent + "40"}`, borderRadius: 12, padding: "14px 18px", marginBottom: 24, textAlign: "center" }}>
        {pendingCount > 0 ? (
          <div>
            <div style={{ fontSize: 14, fontWeight: 700, color: C.warn, marginBottom: 4 }}>⚠ Guardado sin conexión</div>
            <div style={{ fontSize: 12, color: C.warn }}>{pendingCount} monitoreo{pendingCount > 1 ? "s" : ""} pendiente{pendingCount > 1 ? "s" : ""} de envío</div>
            <div style={{ fontSize: 11, color: C.textFaint, marginTop: 4 }}>Se enviará automáticamente cuando recuperes señal</div>
          </div>
        ) : (
          <div>
            <div style={{ fontSize: 14, fontWeight: 700, color: C.accentDark, marginBottom: 2 }}>✓ Enviado correctamente</div>
            <div style={{ fontSize: 12, color: C.textDim }}>Los datos ya están disponibles en el panel admin</div>
          </div>
        )}
      </div>
      {/* Info próxima estación */}
      {data.empresa && data.campo && (
        <div style={{ background: C.sectionBg, border: `1px solid ${C.border}`, borderRadius: 10, padding: "10px 18px", marginBottom: 20, textAlign: "center" }}>
          <div style={{ fontSize: 11, color: C.textFaint, fontFamily: FONT, letterSpacing: 1 }}>PRÓXIMA PARADA</div>
          <div style={{ fontSize: 14, fontWeight: 700, color: C.text, marginTop: 2 }}>Estación {estacionActual} · {data.empresa}</div>
          <div style={{ fontSize: 12, color: C.textDim }}>{data.campo}</div>
        </div>
      )}
      <div style={{ display: "flex", flexDirection: "column", gap: 10, width: "100%" }}>
        <button onClick={reset} style={{ background: C.accent, border: "none", borderRadius: 14, padding: "14px 36px", color: "#fff", fontFamily: FONT, fontSize: 14, fontWeight: 700, cursor: "pointer", letterSpacing: 1 }}>
          ▶ SIGUIENTE LOTE
        </button>
        <button
          onClick={() => { setStep("form"); setPhotos([]); setGps(null); setData(p => ({ ...p, empresa: "", campo: "", lote: "", cultivo: "" })); setHistorial([]); }}
          style={{ background: "none", border: `1.5px solid ${C.border}`, borderRadius: 14, padding: "12px 36px", color: C.textDim, fontFamily: FONT, fontSize: 13, cursor: "pointer" }}>
          Nueva jornada
        </button>
      </div>
    </div>
  );

  if (step === "confirm") return (
    <div style={{ maxWidth: 430, margin: "0 auto", minHeight: "100vh", background: C.bg, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: 32, textAlign: "center" }}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;700&family=DM+Sans:wght@400;600;700&display=swap'); * { box-sizing: border-box; } @keyframes spin { to { transform: rotate(360deg); } }`}</style>
      <div style={{ width: 48, height: 48, borderRadius: "50%", border: `4px solid ${C.border}`, borderTopColor: C.accent, animation: "spin 0.8s linear infinite", marginBottom: 20 }} />
      <div style={{ fontSize: 16, color: C.textDim, fontFamily: FONT }}>Enviando al servidor...</div>
    </div>
  );

  return (
    <div style={{ maxWidth: 430, margin: "0 auto", minHeight: "100vh", background: C.bg, fontFamily: SANS }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=DM+Mono:wght@400;700&family=DM+Sans:wght@400;600;700&display=swap');
        * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
        input, textarea, select { -webkit-appearance: none; appearance: none; }
        @keyframes pulse { 0%,100% { opacity:1; } 50% { opacity:0.3; } }
        input[type=number]::-webkit-inner-spin-button { -webkit-appearance: none; }
        ::-webkit-scrollbar { display: none; }
        input::placeholder, textarea::placeholder { color: ${C.textFaint}; }
      `}</style>

      <div style={{ background: "#f8faf8", padding: "10px 18px 10px", position: "sticky", top: 0, zIndex: 100, borderBottom: "2px solid #e0e8e0", boxShadow: "0 2px 8px rgba(0,0,0,0.08)" }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <img src="/logo.svg" alt="Agro Monitoreo" style={{ height: 34, width: "auto" }} />
            <div style={{ fontFamily: FONT, fontSize: 10, color: "#888", letterSpacing: 1, marginTop: 2 }}>PLANILLA DE CAMPO</div>
          </div>
          <div style={{ textAlign: "right", display: "flex", flexDirection: "column", alignItems: "flex-end", gap: 4 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontFamily: FONT, fontSize: 11, color: "#555" }}>{session?.user?.user_metadata?.nombre || session?.user?.email?.split("@")[0]}</span>
              <button onClick={async () => {
                try {
                  if ("serviceWorker" in navigator) {
                    const regs = await navigator.serviceWorker.getRegistrations();
                    await Promise.all(regs.map(r => r.unregister()));
                  }
                  const cacheKeys = await caches.keys();
                  await Promise.all(cacheKeys.map(k => caches.delete(k)));
                  window.location.reload(true);
                } catch(e) { window.location.reload(true); }
              }} style={{ background: "rgba(0,0,0,0.07)", border: "1px solid #ccc", borderRadius: 20, padding: "3px 10px", color: "#1a7a3a", fontFamily: FONT, fontSize: 10, cursor: "pointer" }}>⬆ Actualizar</button>
              <button onClick={onLogout} style={{ background: "rgba(0,0,0,0.07)", border: "1px solid #ccc", borderRadius: 20, padding: "3px 10px", color: "#555", fontFamily: FONT, fontSize: 10, cursor: "pointer" }}>Salir</button>
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <div style={{ fontFamily: FONT, fontSize: 12, color: "#888" }}>{data.fecha} · {data.hora}</div>
              {data.empresa && data.campo && estacionActual > 1 && (
                <div style={{ background: C.accent, color: "#fff", fontFamily: FONT, fontSize: 11, fontWeight: 700, borderRadius: 10, padding: "2px 8px" }}>
                  {estacionActual - 1} parada{estacionActual - 1 !== 1 ? "s" : ""}
                </div>
              )}
            </div>
            {lotesDesactualizados && (
              <div style={{ background: "#fff3cd", border: "1px solid #e0c068", color: "#7a5c00", fontFamily: FONT, fontSize: 11, borderRadius: 8, padding: "6px 9px", marginTop: 6, lineHeight: 1.35 }}>
                ⚠️ No se pudo actualizar la lista de lotes. Estás viendo la última guardada; puede faltar algún lote nuevo.
              </div>
            )}
            {pendingCount > 0 && (
              <div style={{ display: "flex", gap: 6 }}>
                <button
                  onClick={async () => { setSyncing(true); try { const r = await syncQueue(); setPendingCount(getQueue().length); setSyncError(r?.error ?? null); } finally { setSyncing(false); } }}
                  disabled={syncing}
                  style={{ background: "rgba(0,0,0,0.25)", border: "1px solid rgba(255,255,255,0.4)", borderRadius: 20, padding: "4px 12px", color: "#fff", fontFamily: FONT, fontSize: 11, cursor: "pointer", display: "flex", alignItems: "center", gap: 6 }}
                >
                  <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#f5c542", display: "inline-block", flexShrink: 0 }} />
                  {syncing ? "Enviando..." : `${pendingCount} pendiente${pendingCount > 1 ? "s" : ""} · Sincronizar`}
                </button>
                {syncError && (
                  <div style={{ width: "100%", marginTop: 4, fontSize: 10, color: "#ff6b6b", fontFamily: FONT, wordBreak: "break-all", background: "rgba(0,0,0,0.3)", borderRadius: 6, padding: "3px 8px" }}>
                    ✗ {syncError}
                  </div>
                )}
                <button
                  onClick={() => { if (!window.confirm(`¿Borrar ${pendingCount} monitoreo${pendingCount !== 1 ? "s" : ""} pendiente${pendingCount !== 1 ? "s" : ""} sin enviar? Los datos se perderán permanentemente.`)) return; saveQueue([]); setPendingCount(0); setSyncError(null); }}
                  style={{ background: "rgba(0,0,0,0.2)", border: "1px solid rgba(255,255,255,0.3)", borderRadius: 20, padding: "4px 10px", color: "#fff", fontFamily: FONT, fontSize: 10, cursor: "pointer" }}
                >
                  ✕ Limpiar
                </button>
              </div>
            )}
            {pendingCount === 0 && (
              <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
                <span style={{ width: 7, height: 7, borderRadius: "50%", background: navigator.onLine ? "rgba(255,255,255,0.8)" : "#f5c542", display: "inline-block", animation: navigator.onLine ? "none" : "pulse 1.5s infinite" }} />
                <span style={{ fontFamily: FONT, fontSize: 11, color: navigator.onLine ? "rgba(255,255,255,0.7)" : "#f5c542", fontWeight: navigator.onLine ? 400 : 700 }}>
                  {navigator.onLine ? "en línea" : "⚠ SIN SEÑAL"}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {tab === "gastos" ? <GastosScreen session={session} /> : null}
      {tab === "lluvias" ? <LluviasScreen session={session} empresas={EMPRESAS} /> : null}
      <div style={{ padding: "16px 14px 160px", display: tab === "monitoreo" ? "block" : "none" }}>

        <SECTION title="IDENTIFICACIÓN" icon="📍" accent>
          <CustomSelect
            label="Empresa *"
            value={data.empresa}
            onChange={v => { set("empresa", v); set("campo", ""); set("lote", ""); }}
            options={EMPRESAS.map(e => e.empresa)}
            placeholder="Seleccionar empresa..."
          />
          {data.empresa && (
            <SearchSelect
              label="Campo *"
              value={data.campo}
              onChange={v => { set("campo", v); set("lote", ""); setSubzona(""); }}
              options={EMPRESAS.find(e => e.empresa === data.empresa)?.campos.map(c => c.campo) || []}
              placeholder="Buscar campo..."
            />
          )}
          {data.campo && (() => {
            const campoData = EMPRESAS.find(e => e.empresa === data.empresa)?.campos.find(c => c.campo === data.campo);
            const onLoteChange = v => {
              set("lote", v);
              setHistorial([]); setMostrarHistorial(false); if (v) fetchHistorial(v);
              if (v && navigator.geolocation) {
                setGpsLoading(true);
                navigator.geolocation.getCurrentPosition(
                  pos => { setGps({ lat: pos.coords.latitude.toFixed(6), lng: pos.coords.longitude.toFixed(6), acc: Math.round(pos.coords.accuracy) }); setGpsLoading(false); },
                  () => { setGpsLoading(false); },
                  { enableHighAccuracy: true, timeout: 8000 }
                );
              }
            };
            return (
              <SearchSelect
                label="Lote *"
                value={data.lote}
                onChange={onLoteChange}
                options={campoData?.lotes || []}
                placeholder="Buscar lote..."
              />
            );
          })()}
          <CustomSelect
            label="Cultivo que está monitoreando *"
            value={data.cultivo}
            onChange={v => { set("cultivo", v); set("estadioFenologico", ""); setTimeout(() => aplicarPlantilla(v), 0); }}
            options={CULTIVOS}
            placeholder="Seleccionar cultivo..."
          />
          <div style={{ display: "flex", gap: 10, marginBottom: 12 }}>
            <div style={{ flex: 1 }}><Label>Fecha</Label><input type="date" value={data.fecha} onChange={e => set("fecha", e.target.value)} style={{ ...inputBase, fontFamily: FONT, fontSize: 13 }} /></div>
            <div style={{ flex: 1 }}><Label>Hora</Label><input type="time" value={data.hora} onChange={e => set("hora", e.target.value)} style={{ ...inputBase, fontFamily: FONT, fontSize: 13 }} /></div>
          </div>
          {/* Estación automática — solo visible cuando hay lote seleccionado */}
          {data.lote && (
            <div style={{ marginBottom: 12 }}>
              <Label>Estación de muestreo</Label>
              <div style={{ display: "flex", alignItems: "center", gap: 10, background: C.accentLight, border: `1.5px solid ${C.accent}`, borderRadius: 10, padding: "11px 14px" }}>
                <span style={{ fontFamily: FONT, fontSize: 22, fontWeight: 700, color: C.accentDark, minWidth: 32 }}>
                  {estacionActual}
                </span>
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: C.accentDark }}>
                    Estación {estacionActual} — {data.lote}
                  </div>
                  <div style={{ fontSize: 11, color: C.textDim, marginTop: 1 }}>
                    {data.empresa} · {data.campo} · {data.fecha}
                  </div>
                </div>
                <span style={{ fontSize: 18 }}>📍</span>
              </div>
            </div>
          )}
          <div>
            <Label>Punto GPS</Label>
            <button onClick={getGPS} disabled={gpsLoading} style={{ width: "100%", background: gps && !gps.error ? C.accentLight : C.inputBg, border: `1.5px solid ${gps && !gps.error ? C.accent : C.border}`, borderRadius: 10, padding: "11px 14px", fontFamily: SANS, fontSize: 13, color: gps && !gps.error ? C.accentDark : C.textDim, cursor: "pointer", display: "flex", alignItems: "center", gap: 8, textAlign: "left" }}>
              <span style={{ fontSize: 16 }}>{gpsLoading ? "⏳" : gps && !gps.error ? "📍" : "🌐"}</span>
              <span>{gpsLoading ? "Obteniendo ubicación..." : gps && !gps.error ? `${gps.lat}, ${gps.lng} (±${gps.acc}m)` : gps?.error ? "No se pudo obtener GPS" : "Capturar punto GPS"}</span>
            </button>
          </div>
        </SECTION>

        {/* ── HISTORIAL OFFLINE DEL DÍA ── */}
        {(() => {
          const cola = getQueue().filter(m => m.lote === data.lote && m.fecha === data.fecha);
          if (!data.lote || cola.length === 0) return null;
          return (
            <div style={{ background: C.card, border: `1.5px solid ${C.warn}60`, borderRadius: 16, overflow: "hidden", marginBottom: 14 }}>
              <div style={{ background: C.warnLight, padding: "12px 16px", display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 18 }}>📋</span>
                <span style={{ fontFamily: FONT, fontSize: 12, fontWeight: 700, color: C.warn, letterSpacing: 2 }}>
                  PENDIENTES HOY — {data.lote}
                </span>
                <span style={{ background: C.warn, color: "#fff", fontSize: 10, fontWeight: 700, borderRadius: 10, padding: "1px 7px", fontFamily: FONT }}>
                  {cola.length}
                </span>
              </div>
              <div style={{ padding: "10px 16px" }}>
                {cola.map((m, i) => (
                  <div key={i} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", paddingBottom: i < cola.length - 1 ? 8 : 0, marginBottom: i < cola.length - 1 ? 8 : 0, borderBottom: i < cola.length - 1 ? `1px solid ${C.border}` : "none" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                      <span style={{ fontSize: 12 }}>⏳</span>
                      <span style={{ fontFamily: FONT, fontSize: 12, color: C.text, fontWeight: 700 }}>Estación {m.estacion_muestreo || i+1}</span>
                      {m.cultivo && <span style={{ fontSize: 11, color: C.textFaint }}>{m.cultivo}</span>}
                    </div>
                    <span style={{ fontSize: 11, color: C.warn, fontFamily: FONT }}>{m.hora || ""}</span>
                  </div>
                ))}
                <div style={{ marginTop: 8, fontSize: 11, color: C.textFaint, textAlign: "center" }}>
                  Sin conexión — se enviará automáticamente
                </div>
              </div>
            </div>
          );
        })()}

        {/* ── HISTORIAL DEL LOTE ── */}
        {data.lote && (historialLoading || historial.length > 0) && (
          <div style={{ background: C.card, border: `1.5px solid ${C.accent}40`, borderRadius: 16, overflow: "hidden", marginBottom: 14 }}>
            {/* Header del historial */}
            <div
              onClick={() => setMostrarHistorial(p => !p)}
              style={{ background: C.accentLight, padding: "12px 16px", borderBottom: mostrarHistorial ? `1px solid ${C.accent}30` : "none", display: "flex", alignItems: "center", justifyContent: "space-between", cursor: "pointer" }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 18 }}>🕐</span>
                <span style={{ fontFamily: FONT, fontSize: 12, fontWeight: 700, color: C.accentDark, letterSpacing: 2 }}>
                  HISTORIAL — {data.lote}
                </span>
                {historialLoading && <span style={{ fontSize: 11, color: C.textFaint }}>cargando...</span>}
                {!historialLoading && historial.length > 0 && (
                  <span style={{ background: C.accent, color: "#fff", fontSize: 10, fontWeight: 700, borderRadius: 10, padding: "1px 7px", fontFamily: FONT }}>
                    {historial.length}
                  </span>
                )}
              </div>
              <span style={{ fontSize: 12, color: C.textFaint }}>{mostrarHistorial ? "▲" : "▼"}</span>
            </div>

            {mostrarHistorial && !historialLoading && (
              <div style={{ padding: "12px 16px" }}>
                {historial.length === 0 ? (
                  <div style={{ textAlign: "center", padding: "16px 0", color: C.textFaint, fontSize: 13 }}>
                    Sin monitoreos previos para este lote
                  </div>
                ) : historial.map((m, i) => {
                  // Mismos umbrales que el admin (lib.js UMBRALES) y que el informe PDF.
                  // isocas 5/m lineal · cogollero 5% de plantas dañadas.
                  const UMBS = { isocas:5, chinches:1, pulgones:3, chicharrita:1, trips:5, aranhuelas:2, cogollero:5 };
                  const plagas = Object.keys(UMBS);
                  const alertas = plagas.filter(p => (parseFloat(m[p])||0) >= UMBS[p]);
                  const plagaLabels = { isocas:"Isocas", chinches:"Chinches", pulgones:"Pulgones", chicharrita:"Chicharrita", trips:"Trips", aranhuelas:"Arañuelas", cogollero:"Cogollero" };

                  return (
                    <div key={m.id} style={{ paddingBottom: i < historial.length - 1 ? 12 : 0, marginBottom: i < historial.length - 1 ? 12 : 0, borderBottom: i < historial.length - 1 ? `1px solid ${C.border}` : "none" }}>
                      {/* Header monitoreo */}
                      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
                        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                          <div style={{ width: 8, height: 8, borderRadius: "50%", background: alertas.length > 0 ? C.danger : C.accent, flexShrink: 0 }} />
                          <span style={{ fontFamily: FONT, fontSize: 13, fontWeight: 700, color: C.text }}>{m.fecha}</span>
                          {m.hora && <span style={{ fontSize: 11, color: C.textFaint }}>{m.hora.slice(0,5)}</span>}
                        </div>
                        <div style={{ display: "flex", gap: 6 }}>
                          {m.estadio_fenologico && (
                            <span style={{ background: C.sectionBg, color: C.textDim, fontSize: 10, padding: "2px 8px", borderRadius: 10, fontFamily: FONT }}>{m.estadio_fenologico}</span>
                          )}
                          {m.monitoreador_nombre && (
                            <span style={{ background: C.sectionBg, color: C.textFaint, fontSize: 10, padding: "2px 8px", borderRadius: 10 }}>{m.monitoreador_nombre}</span>
                          )}
                        </div>
                      </div>

                      {/* Plagas sobre umbral */}
                      {alertas.length > 0 && (
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
                          {alertas.map(p => (
                            <div key={p} style={{ background: C.dangerLight, border: `1px solid ${C.danger}30`, borderRadius: 8, padding: "4px 10px", fontSize: 11 }}>
                              <span style={{ fontWeight: 700, color: C.danger }}>{plagaLabels[p]}: </span>
                              <span style={{ fontFamily: FONT, color: C.danger, fontWeight: 700 }}>{m[p]}</span>
                              <span style={{ color: C.textFaint }}> (u:{UMBS[p]})</span>
                            </div>
                          ))}
                        </div>
                      )}

                      {/* Plagas sin alerta con valores */}
                      {(() => {
                        const conValor = plagas.filter(p => (parseFloat(m[p])||0) > 0 && !alertas.includes(p));
                        if (conValor.length === 0) return null;
                        return (
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 5, marginBottom: 6 }}>
                            {conValor.map(p => (
                              <span key={p} style={{ background: C.sectionBg, color: C.textDim, fontSize: 10, padding: "2px 8px", borderRadius: 8, fontFamily: FONT }}>
                                {plagaLabels[p]}: {m[p]}
                              </span>
                            ))}
                          </div>
                        );
                      })()}

                      {/* Enfermedades */}
                      {m.enfermedades?.length > 0 && (
                        <div style={{ fontSize: 11, color: C.warn, marginBottom: 4 }}>
                          🦠 {m.enfermedades.join(", ")} {m.enfermedad_intensidad ? `(int: ${m.enfermedad_intensidad}/5)` : ""}
                        </div>
                      )}

                      {/* Stats rápidos */}
                      <div style={{ display: "flex", gap: 12, fontSize: 10, color: C.textFaint }}>
                        {m.cobertura && <span>Canopeo: {m.cobertura}%</span>}
                        {m.estres_hidrico > 0 && <span style={{ color: m.estres_hidrico >= 4 ? C.danger : C.warn }}>Estrés: {m.estres_hidrico}/5</span>}
                        {m.plantas_por_metro && <span>Plantas: {m.plantas_por_metro}/m</span>}
                        {alertas.length === 0 && <span style={{ color: C.accent, fontWeight: 600 }}>✓ Sin alertas</span>}
                      </div>

                      {/* Recomendaciones previas */}
                      {m.recomendaciones && (
                        <div style={{ marginTop: 6, background: C.accentLight, borderRadius: 8, padding: "6px 10px", fontSize: 11, color: C.accentDark, borderLeft: `3px solid ${C.accent}` }}>
                          💡 {m.recomendaciones}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        <Acordeon titulo="STANDEO Y CULTIVO" icono="🌱" defaultOpen={false}>
          <div style={{ display: "flex", gap: 10, marginBottom: 12 }}>
            <NumInput label="Plantas / metro" unit="pl/m" value={data.plantasPorMetro} onChange={v => set("plantasPorMetro", v)} />
            <NumInput label="Entresurco" unit="cm" value={data.distanciaEntresurco} onChange={v => set("distanciaEntresurco", v)} />
          </div>
          <div style={{ display: "flex", gap: 10, marginBottom: 12 }}>
            <NumInput label="Cobertura canopeo" unit="%" value={data.cobertura} onChange={v => set("cobertura", v)} />
          </div>
          <div style={{ marginBottom: 12 }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 5 }}>
              <Label>Estadio fenológico</Label>
              {data.cultivo && getPlantilla(data.cultivo) && (
                <button
                  onClick={() => setEditandoPlantilla(v => !v)}
                  style={{ background: "none", border: "none", fontSize: 11, color: C.accent, cursor: "pointer", fontFamily: SANS, padding: 0, fontWeight: 600 }}>
                  {editandoPlantilla ? "✕ Cerrar" : "✏️ Editar plantilla"}
                </button>
              )}
            </div>
            {data.cultivo && getPlantilla(data.cultivo) ? (
              <div>
                {/* Chips de estadios */}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 7, marginBottom: 8 }}>
                  {(plantillasLocales[data.cultivo]?.estadios || PLANTILLAS_CULTIVO[data.cultivo]?.estadios || []).map(e => (
                    <div key={e} onClick={() => set("estadioFenologico", e)}
                      style={{ padding: "6px 13px", borderRadius: 20, border: `1.5px solid ${data.estadioFenologico === e ? C.accent : C.border}`, background: data.estadioFenologico === e ? C.accentLight : C.inputBg, fontFamily: FONT, fontSize: 12, color: data.estadioFenologico === e ? C.accentDark : C.textDim, cursor: "pointer", fontWeight: data.estadioFenologico === e ? 700 : 400 }}>
                      {e}
                    </div>
                  ))}
                </div>
                {/* Input libre por si no está en la lista */}
                <input type="text" placeholder="O escribí otro estadio..." value={data.estadioFenologico}
                  onChange={e => set("estadioFenologico", e.target.value)}
                  style={{ ...inputBase, fontSize: 13 }} />

                {/* Editor de plantilla */}
                {editandoPlantilla && (
                  <PlantillaEditor
                    cultivo={data.cultivo}
                    plantilla={plantillasLocales[data.cultivo] || PLANTILLAS_CULTIVO[data.cultivo]}
                    onSave={(nueva) => guardarPlantilla(data.cultivo, nueva)}
                    onCancel={() => setEditandoPlantilla(false)}
                  />
                )}
              </div>
            ) : (
              <input type="text" placeholder="Ej: V6, R1, espigazón..." value={data.estadioFenologico}
                onChange={e => set("estadioFenologico", e.target.value)} style={inputBase} />
            )}
          </div>
          <Toggle label="Presencia de vuelco" value={data.vuelco} onChange={v => set("vuelco", v)} />
        </Acordeon>

        {(() => {
          const plantilla = getPlantilla(data.cultivo);
          const relevantes = plantilla?.plagasRelevantes || ["isocas","chinches","pulgones","chicharrita","trips","aranhuelas","cogollero"];
          const mostrar = (key) => !data.cultivo || relevantes.includes(key);
          const enfermedadesRelevantes = plantilla?.enfermedadesRelevantes || ENFERMEDADES;

          return (
            <>
              <SECTION title="PLAGAS" icon="🦗">
                {/* Indicador de cultivo filtrado */}
                {data.cultivo && plantilla && (
                  <div style={{ fontSize: 11, color: C.accent, fontFamily: FONT, marginBottom: 12, background: C.accentLight, borderRadius: 8, padding: "6px 10px", display: "flex", alignItems: "center", gap: 6 }}>
                    <span>🌱</span>
                    <span>Plagas relevantes para <b>{data.cultivo}</b> · {relevantes.length} de 7</span>
                  </div>
                )}
                {/* ── Contadores numéricos: van primero ── */}
                {mostrar("cogollero") && (
                  <PlagaRow title="Cogollero">
                    <PlagaCounter label="Larvas / planta" unit="/pl" value={data.cogollero} onChange={v => set("cogollero", v)} step={0.5} />
                    <NumInput label="% plantas afectadas" unit="%" value={data.cogolleroDano} onChange={v => set("cogolleroDano", v)} />
                  </PlagaRow>
                )}
                {mostrar("chicharrita") && (
                  <PlagaRow title="Chicharrita del maíz" scientific="Dalbulus maidis">
                    <PlagaCounter label="Adultos / planta" unit="/pl" value={data.chicharrita} onChange={v => set("chicharrita", v)} step={0.5} />
                    <NumInput label="% plantas afectadas" unit="%" value={data.chicharritaDano} onChange={v => set("chicharritaDano", v)} />
                  </PlagaRow>
                )}
                {mostrar("isocas") && (
                  <PlagaRow title="Isocas / Orugas" especiesPlaga="isocas" onSetPlaga={v => set("isocas", v)} onSetDetalle={v => set("isocasDetalle", v)}>
                  </PlagaRow>
                )}
                {mostrar("chinches") && (
                  <PlagaRow title="Chinches" especiesPlaga="chinches" onSetPlaga={v => set("chinches", v)} onSetDetalle={v => set("chinchesDetalle", v)}>
                  </PlagaRow>
                )}
                {/* ── Nivel BAJA/MEDIA/ALTA ── */}
                {mostrar("pulgones") && (
                  <PlagaRow title="Pulgones">
                    <NivelSelect value={data.pulgones} onChange={v => set("pulgones", v)} />
                  </PlagaRow>
                )}
                {mostrar("trips") && (
                  <PlagaRow title="Trips">
                    <NivelSelect value={data.trips} onChange={v => set("trips", v)} />
                  </PlagaRow>
                )}
                {mostrar("aranhuelas") && (
                  <PlagaRow title="Arañuelas / Ácaros">
                    <NivelSelect value={data.aranhuelas} onChange={v => set("aranhuelas", v)} />
                    <div style={{ marginTop: 10, display: "flex", gap: 8 }}>
                      {["CABECERA", "DENTRO DEL LOTE"].map(op => (
                        <div key={op} onClick={() => set("aranhuelasDano", data.aranhuelasDano === op ? "" : op)}
                          style={{
                            flex: 1, textAlign: "center", padding: "10px 6px", borderRadius: 10, cursor: "pointer",
                            border: `1.5px solid ${data.aranhuelasDano === op ? "#2d7a3a" : "#dde5d8"}`,
                            background: data.aranhuelasDano === op ? "#eaf4ec" : "#f4f6f3",
                            color: data.aranhuelasDano === op ? "#2d7a3a" : "#94b09a",
                            fontFamily: "'DM Sans', sans-serif", fontSize: 12,
                            fontWeight: data.aranhuelasDano === op ? 700 : 400,
                            transition: "all 0.15s", userSelect: "none"
                          }}>{op}</div>
                      ))}
                    </div>
                  </PlagaRow>
                )}
                {mostrar("caracol") && (
                  <PlagaRow title="Caracol / Babosa">
                    <NivelSelect value={data.caracol} onChange={v => set("caracol", v)} />
                  </PlagaRow>
                )}
                <PlagaRow title="Otra plaga" last>
                  <div style={{ marginBottom: 10 }}><Label>Nombre</Label><input type="text" placeholder="Describir..." value={data.otraPlaga} onChange={e => set("otraPlaga", e.target.value)} style={inputBase} /></div>
                  {data.otraPlaga && <PlagaCounter label="Cantidad" value={data.otraPlagaCantidad} onChange={v => set("otraPlagaCantidad", v)} />}
                </PlagaRow>
              </SECTION>

              <Acordeon titulo="ENFERMEDADES FOLIARES" icono="🦠" badge={data.enfermedades.length > 0 ? data.enfermedades.length : null}>
                <div style={{ marginBottom: 14 }}>
                  <Label>Enfermedades detectadas</Label>
                  <CheckGrid items={enfermedadesRelevantes} selected={data.enfermedades} onChange={v => set("enfermedades", v)} />
                </div>
                {data.enfermedades.length > 0 && <div style={{ marginBottom: 12 }}><StarRating label="Intensidad / severidad" value={data.enfermedadIntensidad} onChange={v => set("enfermedadIntensidad", v)} /></div>}
                <TextArea label="Observaciones" value={data.enfermedadNota} onChange={v => set("enfermedadNota", v)} placeholder="Zona afectada, síntomas, avance..." />
              </Acordeon>
            </>
          );
        })()}

        <Acordeon titulo="MALEZAS" icono="🌾" badge={data.malezas.length > 0 ? data.malezas.length : null}>
          <div style={{ marginBottom: 14 }}><Label>Malezas presentes</Label><CheckGrid items={MALEZAS} selected={data.malezas} onChange={v => set("malezas", v)} /></div>
          {data.malezas.length > 0 && <div style={{ marginBottom: 12 }}><NumInput label="Cobertura estimada" unit="%" value={data.malezaCobertura} onChange={v => set("malezaCobertura", v)} /></div>}
          <TextArea label="Observaciones" value={data.malezaNota} onChange={v => set("malezaNota", v)} placeholder="Estadio, distribución, predominancia..." />
        </Acordeon>

        <Acordeon titulo="ESTADO SANITARIO" icono="🩺" badge={data.estresHidrico > 0 || data.danoHerbicida || data.danoGranizo ? "!" : null}>
          <div style={{ marginBottom: 14 }}><StarRating label="Estrés hídrico visual (1 = sin estrés · 5 = severo)" value={data.estresHidrico} onChange={v => set("estresHidrico", v)} /></div>
          <Toggle label="Daño por herbicida" value={data.danoHerbicida} onChange={v => set("danoHerbicida", v)} />
          {data.danoHerbicida && <div style={{ marginTop: 10, marginBottom: 10 }}><TextArea label="Descripción del daño" value={data.danoHerbicidaNota} onChange={v => set("danoHerbicidaNota", v)} placeholder="Tipo de síntoma, zona afectada, % plantas..." /></div>}
          <Toggle label="Daño por granizo" value={data.danoGranizo} onChange={v => set("danoGranizo", v)} noBorder={!data.danoGranizo} />
          {data.danoGranizo && <div style={{ marginTop: 10 }}><TextArea label="Descripción del daño" value={data.danoGranizoNota} onChange={v => set("danoGranizoNota", v)} placeholder="% daño estimado, órganos afectados..." /></div>}
        </Acordeon>

        <SECTION title="FOTOGRAFÍAS" icon="📷">
          <input ref={fileRef} type="file" accept="image/*" multiple capture="environment" onChange={handlePhotos} style={{ display: "none" }} />
          <button onClick={() => fileRef.current.click()} style={{ width: "100%", border: `2px dashed ${C.borderStrong}`, borderRadius: 12, background: C.inputBg, padding: "18px", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 8, marginBottom: photos.length > 0 ? 14 : 0 }}>
            <span style={{ fontSize: 28 }}>📷</span>
            <span style={{ fontFamily: SANS, fontSize: 13, color: C.textDim }}>Tomar foto o seleccionar galería</span>
          </button>
          {photos.length > 0 && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
              {photos.map((p, i) => (
                <div key={i} style={{ position: "relative", borderRadius: 10, overflow: "hidden", border: `1.5px solid ${C.border}` }}>
                  <div style={{ aspectRatio: "1", overflow: "hidden" }}>
                    <img src={p.url} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                  </div>
                  <button onClick={() => setPhotos(prev => prev.filter((_, idx) => idx !== i))}
                    style={{ position: "absolute", top: 4, right: 4, width: 22, height: 22, borderRadius: "50%", background: "rgba(0,0,0,0.6)", border: "none", color: "#fff", fontSize: 12, cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center" }}>✕</button>
                  {/* GPS badge */}
                  <div style={{ position: "absolute", bottom: 0, left: 0, right: 0, background: "rgba(0,0,0,0.55)", padding: "3px 5px" }}>
                    {p.gps ? (
                      <div style={{ fontSize: 9, color: "#4ae87a", fontFamily: "monospace", lineHeight: 1.3 }}>
                        📍 {p.gps.lat}, {p.gps.lng}
                      </div>
                    ) : (
                      <div style={{ fontSize: 9, color: "rgba(255,255,255,0.5)", fontFamily: "monospace" }}>sin GPS</div>
                    )}
                    {p.hora && <div style={{ fontSize: 9, color: "rgba(255,255,255,0.6)", fontFamily: "monospace" }}>{p.hora}</div>}
                  </div>
                </div>
              ))}
            </div>
          )}
        </SECTION>

        <SECTION title="OBSERVACIONES Y RECOMENDACIONES" icon="📝">
          <div style={{ marginBottom: 12 }}><TextArea label="Observaciones generales" value={data.observaciones} onChange={v => set("observaciones", v)} placeholder="Todo lo que consideres importante para el administrador..." /></div>
          <TextArea label="Recomendaciones de manejo" value={data.recomendaciones} onChange={v => set("recomendaciones", v)} placeholder="Ej: Aplicar fungicida, repetir monitoreo en 7 días..." />
        </SECTION>

      </div>

      <div style={{ position: "fixed", bottom: 0, left: "50%", transform: "translateX(-50%)", width: "100%", maxWidth: 430, background: C.surface, borderTop: `1px solid ${C.border}`, zIndex: 200 }}>
        {tab === "monitoreo" && (
          <div style={{ padding: "14px 16px 24px" }}>
            {!canSubmit && <div style={{ fontFamily: SANS, fontSize: 12, color: C.warn, textAlign: "center", marginBottom: 10 }}>⚠ Completá Empresa, Campo, Lote y Cultivo para enviar</div>}
            <button onClick={handleSubmit} disabled={!canSubmit}
              style={{ width: "100%", border: "none", borderRadius: 14, padding: "16px", fontFamily: FONT, fontSize: 14, fontWeight: 700, letterSpacing: 2, cursor: canSubmit ? "pointer" : "not-allowed", background: canSubmit ? C.accent : C.border, color: canSubmit ? "#fff" : C.textFaint, transition: "all 0.2s" }}>
              {`ENVIAR MONITOREO${photos.length > 0 ? ` · ${photos.length} FOTO${photos.length > 1 ? "S" : ""}` : ""}`}
            </button>
          </div>
        )}
        <div style={{ display: "flex", borderTop: tab === "monitoreo" ? `1px solid ${C.border}` : "none" }}>
          {[["monitoreo","📋","Monitoreo"],["lluvias","🌧","Lluvias"],["gastos","💰","Gastos"]].map(([k,ic,lb]) => (
            <button key={k} onClick={() => setTab(k)}
              style={{ flex:1, padding:"10px 0 14px", background:"none", border:"none", cursor:"pointer",
                color: tab===k ? C.accent : C.textFaint,
                borderTop: tab===k ? `2px solid ${C.accent}` : "2px solid transparent",
                display:"flex", flexDirection:"column", alignItems:"center", gap:2 }}>
              <span style={{ fontSize:20 }}>{ic}</span>
              <span style={{ fontSize:11, fontFamily:SANS, fontWeight: tab===k ? 700 : 400 }}>{lb}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}


// ─────────────────────────────────────────────────────────────────────────
// PANTALLA DE GASTOS
// ─────────────────────────────────────────────────────────────────────────
// ── PLANILLA DE LLUVIAS ───────────────────────────────────────
// El monitoreador carga los mm del pluviómetro por CAMPO y por día. Va a la
// misma tabla que usa el admin en Monitoreo Climático (lluvias_manuales), que
// tiene un único registro por campo y fecha: cargar dos veces el mismo día
// corrige el valor, no lo duplica.
function LluviasScreen({ session, empresas }) {
  const hoy = hoyLocal();
  const [empresa, setEmpresa] = useState(() => localStorage.getItem("agro_lluvia_empresa") || "");
  const [campo, setCampo]     = useState(() => localStorage.getItem("agro_lluvia_campo") || "");
  const [fecha, setFecha]     = useState(hoy);
  const [mm, setMm]           = useState("");
  const [obs, setObs]         = useState("");
  const [msg, setMsg]         = useState("");
  const [saving, setSaving]   = useState(false);

  const [lista, setLista]     = useState([]);
  const [cargando, setCargando] = useState(false);
  const [pend, setPend]       = useState(() => getLluviasQueue());
  const [edit, setEdit]       = useState(null);   // registro que se está corrigiendo

  const camposDe = (emp) => (empresas.find(e => e.empresa === emp)?.campos || []).map(c => c.campo);
  const campos = camposDe(empresa);

  // Si la empresa guardada ya no existe (o nunca se eligió), tomar la primera.
  useEffect(() => {
    if (!empresas.length) return;
    if (!empresas.some(e => e.empresa === empresa)) {
      const e0 = empresas[0];
      setEmpresa(e0.empresa);
      setCampo(e0.campos[0]?.campo || "");
    }
  }, [empresas]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (empresa) localStorage.setItem("agro_lluvia_empresa", empresa); }, [empresa]);
  useEffect(() => { if (campo) localStorage.setItem("agro_lluvia_campo", campo); }, [campo]);

  // Últimas cargas de ESE campo (45 días), para ver y corregir.
  const fetchLista = async (c = campo) => {
    if (!c) { setLista([]); return; }
    setCargando(true);
    try {
      const tok = await refreshSessionIfNeeded();
      const desde = new Date(Date.now() - 45 * 864e5).toISOString().slice(0, 10);
      const r = await fetch(
        `${SUPABASE_URL}/rest/v1/lluvias_manuales?select=id,empresa,campo,fecha,mm,observacion` +
        `&campo=eq.${encodeURIComponent(c)}&fecha=gte.${desde}&order=fecha.desc&limit=60`,
        { headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${tok}` } });
      if (r.ok) setLista(await r.json());
    } catch { /* sin señal: queda lo que haya */ }
    setCargando(false);
  };

  // Al abrir la pantalla y cada vez que vuelve la conexión: mandar lo pendiente.
  const vaciarCola = async () => {
    const n = await flushLluviasQueue();
    setPend(getLluviasQueue());
    if (n > 0) { setMsg(`✓ Se enviaron ${n} carga${n > 1 ? "s" : ""} que estaban pendientes`); fetchLista(); setTimeout(() => setMsg(""), 3500); }
  };
  useEffect(() => {
    vaciarCola();
    const onOnline = () => vaciarCola();
    window.addEventListener("online", onOnline);
    return () => window.removeEventListener("online", onOnline);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { fetchLista(); }, [campo]); // eslint-disable-line react-hooks/exhaustive-deps

  // Lo que ya está cargado para ese campo y esa fecha (para avisar que se pisa).
  const yaCargado = lista.find(x => x.fecha === fecha);
  const enCola    = pend.find(x => x.campo === campo && x.fecha === fecha);

  const guardar = async () => {
    if (!empresa || !campo) { setMsg("⚠ Elegí empresa y campo"); return; }
    if (mm === "" || isNaN(parseFloat(mm))) { setMsg("⚠ Cargá los milímetros"); return; }
    const valor = parseFloat(mm);
    if (valor < 0) { setMsg("⚠ Los mm no pueden ser negativos"); return; }
    // 200 mm en un día es una tormenta histórica. Casi siempre es un dedazo.
    if (valor > 200 && !window.confirm(`${valor} mm en un día es muchísimo. ¿Está bien el número?`)) return;

    const row = { empresa, campo, fecha, mm: valor, observacion: obs.trim() || null };
    setSaving(true);
    try {
      const tok = await refreshSessionIfNeeded();
      await enviarLluvia(row, tok);
      setMsg(`✓ ${valor} mm guardados en ${campo}`);
      setMm(""); setObs("");
      fetchLista();
    } catch (e) {
      // Sin señal (o el servidor no contesta): queda en el teléfono.
      addLluviaToQueue(row);
      setPend(getLluviasQueue());
      setMsg("📵 Sin conexión — guardado en el teléfono, se manda solo");
      setMm(""); setObs("");
    }
    setSaving(false);
    setTimeout(() => setMsg(""), 4000);
  };

  const guardarEdicion = async () => {
    if (!edit) return;
    const valor = parseFloat(edit.mm);
    if (isNaN(valor) || valor < 0) { setMsg("⚠ Revisá los milímetros"); return; }
    setSaving(true);
    try {
      const tok = await refreshSessionIfNeeded();
      const r = await fetch(`${SUPABASE_URL}/rest/v1/lluvias_manuales?id=eq.${edit.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: `Bearer ${tok}`, Prefer: "return=minimal" },
        body: JSON.stringify({ mm: valor, observacion: (edit.observacion || "").trim() || null }),
      });
      if (r.ok) { setEdit(null); fetchLista(); setMsg("✓ Corregido"); }
      else setMsg("✗ No se pudo corregir (" + r.status + ")");
    } catch { setMsg("✗ Sin conexión para corregir"); }
    setSaving(false);
    setTimeout(() => setMsg(""), 3000);
  };

  const borrar = async (id) => {
    if (!window.confirm("¿Borrar esta carga de lluvia?")) return;
    try {
      const tok = await refreshSessionIfNeeded();
      const r = await fetch(`${SUPABASE_URL}/rest/v1/lluvias_manuales?id=eq.${id}`, {
        method: "DELETE", headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${tok}` } });
      if (r.ok) { setLista(prev => prev.filter(x => x.id !== id)); if (edit?.id === id) setEdit(null); }
      else setMsg("✗ No se pudo borrar (" + r.status + ")");
    } catch { setMsg("✗ Sin conexión para borrar"); }
    setTimeout(() => setMsg(""), 3000);
  };

  // Acumulados del campo, con lo que todavía está en cola incluido.
  const mesActual = fecha.slice(0, 7);
  const deCola = pend.filter(x => x.campo === campo);
  const todas = [...lista, ...deCola.filter(c => !lista.some(l => l.fecha === c.fecha))];
  const accMes = todas.filter(x => String(x.fecha).slice(0, 7) === mesActual)
                      .reduce((s, x) => s + (parseFloat(x.mm) || 0), 0);
  const acc45  = todas.reduce((s, x) => s + (parseFloat(x.mm) || 0), 0);

  const fmtFecha = (f) => { const [a, m, d] = String(f).split("-"); return `${d}/${m}`; };

  const inp  = { width:"100%", padding:"12px 14px", borderRadius:10, fontSize:15, border:`1.5px solid ${C.border}`, background:C.surface, color:C.text, fontFamily:SANS, outline:"none", WebkitAppearance:"none" };
  const lbl  = { fontSize:11, fontWeight:700, color:C.textFaint, textTransform:"uppercase", letterSpacing:0.5, marginBottom:5, display:"block", fontFamily:SANS };
  const card = { background:C.surface, borderRadius:16, padding:18, marginBottom:14, boxShadow:"0 1px 4px rgba(0,0,0,0.07)" };
  const btn  = (dis) => ({ width:"100%", padding:"14px", border:"none", borderRadius:12, background: dis ? C.border : C.accent, color: dis ? C.textFaint : "#fff", fontFamily:FONT, fontSize:14, fontWeight:700, letterSpacing:1.5, cursor: dis ? "default" : "pointer" });

  return (
    <div style={{ padding:"14px 14px 180px", maxWidth:430, margin:"0 auto" }}>

      {/* ── CARGA ── */}
      <div style={card}>
        <div style={{ fontSize:14, fontWeight:700, color:C.accent, fontFamily:FONT, letterSpacing:1, marginBottom:14 }}>🌧 LLUVIA DEL PLUVIÓMETRO</div>

        <div style={{ marginBottom:10 }}>
          <label style={lbl}>Empresa</label>
          <select value={empresa} onChange={e => { setEmpresa(e.target.value); setCampo(camposDe(e.target.value)[0] || ""); }} style={inp}>
            {empresas.map(e => <option key={e.empresa} value={e.empresa}>{e.empresa}</option>)}
          </select>
        </div>

        <div style={{ marginBottom:10 }}>
          <label style={lbl}>Campo</label>
          <select value={campo} onChange={e => setCampo(e.target.value)} style={inp}>
            {campos.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
        </div>

        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:10 }}>
          <div>
            <label style={lbl}>Fecha</label>
            <input type="date" value={fecha} max={hoy} onChange={e => setFecha(e.target.value)} style={inp} />
          </div>
          <div>
            <label style={lbl}>Milímetros</label>
            <input type="number" inputMode="decimal" step="0.5" value={mm} placeholder="0"
              onChange={e => setMm(e.target.value)}
              style={{ ...inp, fontSize:26, fontWeight:700, textAlign:"center" }} />
          </div>
        </div>

        {/* Ese día ya tiene un valor cargado: se avisa que se va a pisar */}
        {(yaCargado || enCola) && (
          <div style={{ background:"#fff8e1", border:"1px solid #ffe082", borderRadius:10, padding:"10px 14px", marginBottom:10 }}>
            <div style={{ fontSize:12.5, color:"#7a5c00", fontFamily:SANS, lineHeight:1.45 }}>
              El {fmtFecha(fecha)} en <strong>{campo}</strong> ya tiene{" "}
              <strong>{yaCargado ? yaCargado.mm : enCola.mm} mm</strong>{enCola ? " sin enviar" : ""}.
              Si guardás, ese valor se reemplaza.
            </div>
          </div>
        )}

        <div style={{ marginBottom:14 }}>
          <label style={lbl}>Observación (opcional)</label>
          <input type="text" value={obs} onChange={e => setObs(e.target.value)}
            placeholder="Ej: granizo, el pluvi se desbordó" style={inp} />
        </div>

        <button onClick={guardar} disabled={saving} style={btn(saving)}>
          {saving ? "GUARDANDO…" : "GUARDAR LLUVIA"}
        </button>

        {msg && (
          <div style={{ marginTop:12, textAlign:"center", fontSize:13, fontFamily:SANS, fontWeight:600,
                        color: msg.startsWith("✓") ? C.accent : msg.startsWith("📵") ? "#7a5c00" : C.warn }}>
            {msg}
          </div>
        )}

        {pend.length > 0 && (
          <div style={{ marginTop:12, textAlign:"center", fontSize:12, fontFamily:SANS, color:C.textFaint }}>
            📵 {pend.length} carga{pend.length > 1 ? "s" : ""} esperando señal ·{" "}
            <span onClick={vaciarCola} style={{ color:C.accent, fontWeight:700, cursor:"pointer", textDecoration:"underline" }}>reintentar</span>
          </div>
        )}
      </div>

      {/* ── ACUMULADOS ── */}
      {campo && (
        <div style={{ ...card, display:"flex", gap:10 }}>
          {[["Mes", accMes], ["45 días", acc45]].map(([t, v]) => (
            <div key={t} style={{ flex:1, textAlign:"center" }}>
              <div style={{ fontSize:11, color:C.textFaint, fontFamily:SANS, textTransform:"uppercase", letterSpacing:0.5 }}>{t}</div>
              <div style={{ fontSize:22, fontWeight:700, color:C.accent, fontFamily:FONT }}>{Math.round(v)} mm</div>
            </div>
          ))}
        </div>
      )}

      {/* ── ÚLTIMAS CARGAS ── */}
      <div style={card}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}>
          <div style={{ fontSize:13, fontWeight:700, color:C.text, fontFamily:FONT, letterSpacing:1 }}>ÚLTIMAS CARGAS</div>
          <span onClick={() => fetchLista()} style={{ fontSize:18, cursor:"pointer", color:C.textFaint }}>↻</span>
        </div>

        {cargando && <div style={{ fontSize:13, color:C.textFaint, fontFamily:SANS }}>Cargando…</div>}
        {!cargando && !lista.length && !deCola.length && (
          <div style={{ fontSize:13, color:C.textFaint, fontFamily:SANS }}>Todavía no hay lluvias cargadas en {campo || "este campo"}.</div>
        )}

        {deCola.map((x, i) => (
          <div key={"q" + i} style={{ display:"flex", alignItems:"center", gap:10, padding:"10px 0", borderBottom:`1px solid ${C.border}` }}>
            <div style={{ width:48, fontSize:13, fontFamily:FONT, color:C.textFaint }}>{fmtFecha(x.fecha)}</div>
            <div style={{ flex:1, fontSize:16, fontWeight:700, color:C.textFaint, fontFamily:SANS }}>{x.mm} mm</div>
            <span style={{ fontSize:10.5, fontFamily:SANS, color:"#7a5c00", background:"#fff8e1", border:"1px solid #ffe082", borderRadius:6, padding:"2px 7px" }}>sin enviar</span>
          </div>
        ))}

        {lista.map((x, i) => (
          edit && edit.id === x.id ? (
            <div key={x.id} style={{ padding:"12px 0", borderBottom: i < lista.length - 1 ? `1px solid ${C.border}` : "none" }}>
              <div style={{ fontSize:12, color:C.textFaint, fontFamily:SANS, marginBottom:8 }}>Corrigiendo el {fmtFecha(x.fecha)}</div>
              <div style={{ display:"flex", gap:8, marginBottom:8 }}>
                <input type="number" inputMode="decimal" step="0.5" value={edit.mm}
                  onChange={e => setEdit(p => ({ ...p, mm: e.target.value }))}
                  style={{ ...inp, width:110, fontSize:20, fontWeight:700, textAlign:"center" }} />
                <input type="text" value={edit.observacion || ""} placeholder="Observación"
                  onChange={e => setEdit(p => ({ ...p, observacion: e.target.value }))} style={inp} />
              </div>
              <div style={{ display:"flex", gap:8 }}>
                <button onClick={guardarEdicion} disabled={saving}
                  style={{ ...btn(saving), flex:1, padding:"10px", fontSize:12 }}>GUARDAR</button>
                <button onClick={() => setEdit(null)}
                  style={{ flex:1, padding:"10px", border:`1.5px solid ${C.border}`, borderRadius:12, background:"none", color:C.textFaint, fontFamily:FONT, fontSize:12, fontWeight:700, cursor:"pointer" }}>CANCELAR</button>
                <button onClick={() => borrar(x.id)}
                  style={{ padding:"10px 14px", border:"none", borderRadius:12, background:"#fdecea", color:"#c0392b", fontFamily:FONT, fontSize:12, fontWeight:700, cursor:"pointer" }}>🗑</button>
              </div>
            </div>
          ) : (
            <div key={x.id} onClick={() => setEdit({ ...x })}
              style={{ display:"flex", alignItems:"center", gap:10, padding:"10px 0", cursor:"pointer",
                       borderBottom: i < lista.length - 1 ? `1px solid ${C.border}` : "none" }}>
              <div style={{ width:48, fontSize:13, fontFamily:FONT, color:C.textFaint }}>{fmtFecha(x.fecha)}</div>
              <div style={{ width:76, fontSize:16, fontWeight:700, color:C.text, fontFamily:SANS }}>{x.mm} mm</div>
              <div style={{ flex:1, fontSize:12, color:C.textFaint, fontFamily:SANS, overflow:"hidden", textOverflow:"ellipsis", whiteSpace:"nowrap" }}>{x.observacion || ""}</div>
              <span style={{ fontSize:14, color:C.textFaint }}>✏️</span>
            </div>
          )
        ))}
      </div>
    </div>
  );
}

function GastosScreen({ session }) {
  // tok se obtiene fresco en cada operación con refreshSessionIfNeeded()
  const hoy = hoyLocal();

  // ── Estado KM ──
  const [km, setKm] = useState({ fecha: hoy, odometro: "", descripcion: "" });
  const [kmMsg, setKmMsg] = useState("");
  const [kmSaving, setKmSaving] = useState(false);
  const [lastOdometro, setLastOdometro] = useState(null); // último odómetro guardado

  const fetchLastKm = async () => {
    try {
      const tok = await refreshSessionIfNeeded();
      const r = await fetch(`${SUPABASE_URL}/rest/v1/monitor_km?order=fecha.desc,created_at.desc&limit=1&select=odometro,fecha`, {
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${tok}` }
      });
      if (r.ok) {
        const data = await r.json();
        if (data.length > 0 && data[0].odometro) setLastOdometro(data[0]);
      }
    } catch {}
  };

  // ── Estado Gasto ──
  const [gasto, setGasto] = useState({ fecha: hoy, tipo: "viatico", monto: "", moneda: "ars", descripcion: "" });
  const [fotoFile, setFotoFile] = useState(null);
  const [fotoPreview, setFotoPreview] = useState(null);
  const [gastoMsg, setGastoMsg] = useState("");
  const [gastoSaving, setGastoSaving] = useState(false);
  const fotoRef = useRef();

  // ── Lista reciente ──
  const [gastos, setGastos] = useState([]);
  const [loadingList, setLoadingList] = useState(false);
  const [editG, setEditG] = useState(null);   // gasto que se está editando
  const [savingEdit, setSavingEdit] = useState(false);
  const [editFoto, setEditFoto] = useState(null); // {file, preview} nueva foto al editar
  const fotoEditRef = useRef();

  const fetchGastos = async () => {
    setLoadingList(true);
    try {
      const tok = await refreshSessionIfNeeded();
      const userId = session?.user?.id;
      const userFilter = userId ? `&user_id=eq.${userId}` : "";
      // Solo los gastos del propio usuario de los últimos 15 días
      const fecha15 = new Date(Date.now() - 15 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
      const r = await fetch(`${SUPABASE_URL}/rest/v1/monitor_gastos?order=fecha.desc,created_at.desc&fecha=gte.${fecha15}&limit=50${userFilter}`, {
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${tok}` }
      });
      if (r.ok) setGastos(await r.json());
    } catch {}
    setLoadingList(false);
  };

  // Guardar edición de un gasto ya cargado
  const guardarEdicionGasto = async () => {
    if (!editG) return;
    if (!editG.monto) { setGastoMsg("⚠ Ingresá el monto"); return; }
    setSavingEdit(true);
    try {
      const tok = await refreshSessionIfNeeded();
      const body = {
        fecha: editG.fecha, tipo: editG.tipo,
        monto: parseFloat(editG.monto) || 0, moneda: editG.moneda,
        descripcion: editG.descripcion || null
      };
      // Foto nueva (reemplaza el comprobante)
      if (editFoto?.file) {
        const ext = editFoto.file.type.includes("png") ? "png" : "jpg";
        const path = `comprobantes-monitor/${Date.now()}_comp.${ext}`;
        const upRes = await fetch(`${SUPABASE_URL}/storage/v1/object/${path}`, {
          method: "POST",
          headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${tok}`, "Content-Type": editFoto.file.type, "x-upsert": "true" },
          body: editFoto.file
        });
        if (upRes.ok) body.comprobante_url = `${SUPABASE_URL}/storage/v1/object/public/${path}`;
      }
      const r = await fetch(`${SUPABASE_URL}/rest/v1/monitor_gastos?id=eq.${editG.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: `Bearer ${tok}`, Prefer: "return=minimal" },
        body: JSON.stringify(body)
      });
      if (r.ok) { setEditG(null); setEditFoto(null); fetchGastos(); }
      else { setGastoMsg("✗ No se pudo editar (" + r.status + ")"); }
    } catch (e) { setGastoMsg("✗ Error al editar"); }
    setSavingEdit(false);
  };

  // Borrar un gasto
  const borrarGasto = async (id) => {
    if (!window.confirm("¿Borrar este gasto? No se puede deshacer.")) return;
    try {
      const tok = await refreshSessionIfNeeded();
      const r = await fetch(`${SUPABASE_URL}/rest/v1/monitor_gastos?id=eq.${id}`, {
        method: "DELETE",
        headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${tok}` }
      });
      if (r.ok) { setGastos(prev => prev.filter(x => x.id !== id)); if (editG && editG.id === id) setEditG(null); }
      else { setGastoMsg("✗ No se pudo borrar (" + r.status + ")"); setTimeout(()=>setGastoMsg(""),3000); }
    } catch { setGastoMsg("✗ Error al borrar"); setTimeout(()=>setGastoMsg(""),3000); }
  };

  useEffect(() => { fetchGastos(); fetchLastKm(); }, []);

  const guardarKm = async () => {
    if (!km.odometro) { setKmMsg("⚠ Ingresá el odómetro actual"); return; }
    const odoActual = parseFloat(km.odometro);
    const odoPrevio = lastOdometro ? parseFloat(lastOdometro.odometro) : null;
    // Odómetro más bajo que el anterior: o cambiaste de moto, o hay un error de tipeo.
    // Se pregunta antes de guardar porque un número mal cargado queda mal para siempre.
    if (odoPrevio !== null && odoActual < odoPrevio) {
      const ok = window.confirm(
        `El odómetro que cargaste (${odoActual.toLocaleString("es-AR")} km) es MENOR que el último registrado ` +
        `(${odoPrevio.toLocaleString("es-AR")} km).\n\n` +
        `• Si CAMBIASTE DE MOTO, está bien: aceptá y se empieza a contar desde cero con la moto nueva.\n` +
        `• Si es la misma moto, cancelá y revisá el número.`
      );
      if (!ok) return;
    }
    const kmRecorridos = odoPrevio !== null ? Math.max(0, odoActual - odoPrevio) : null;
    setKmSaving(true);
    try {
      const tok = await refreshSessionIfNeeded();
      const r = await fetch(`${SUPABASE_URL}/rest/v1/monitor_km`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: `Bearer ${tok}`, Prefer: "return=minimal" },
        body: JSON.stringify({ fecha: km.fecha, odometro: odoActual, km_recorridos: kmRecorridos, descripcion: km.descripcion||null })
      });
      if (r.ok) {
        setKmMsg(`✓ Registrado${kmRecorridos !== null ? ` · ${kmRecorridos} km hoy` : ""}`);
        setLastOdometro({ odometro: odoActual, fecha: km.fecha });
        setKm({ fecha: hoy, odometro: "", descripcion: "" });
      } else setKmMsg("✗ Error al guardar");
    } catch { setKmMsg("✗ Sin conexión"); }
    setKmSaving(false);
    setTimeout(() => setKmMsg(""), 4000);
  };

  const guardarGasto = async () => {
    if (!gasto.monto) { setGastoMsg("⚠ Ingresá el monto"); return; }
    setGastoSaving(true);
    let comprobante_url = null;
    try {
      const tok = await refreshSessionIfNeeded();
      // Subir foto si hay
      if (fotoFile) {
        const ext = fotoFile.type.includes("png") ? "png" : "jpg";
        const path = `comprobantes-monitor/${Date.now()}_comp.${ext}`;
        const upRes = await fetch(`${SUPABASE_URL}/storage/v1/object/${path}`, {
          method: "POST",
          headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${tok}`, "Content-Type": fotoFile.type, "x-upsert": "true" },
          body: fotoFile
        });
        if (upRes.ok) comprobante_url = `${SUPABASE_URL}/storage/v1/object/public/${path}`;
      }

      const doGuardar = (authTok) => fetch(`${SUPABASE_URL}/rest/v1/monitor_gastos`, {
        method: "POST",
        headers: { "Content-Type": "application/json", apikey: SUPABASE_KEY, Authorization: `Bearer ${authTok}`, Prefer: "return=minimal" },
        body: JSON.stringify({
          fecha: gasto.fecha, tipo: gasto.tipo,
          monto: parseFloat(gasto.monto)||0, moneda: gasto.moneda,
          descripcion: gasto.descripcion||null, comprobante_url,
          user_id: session?.user?.id || null
        })
      });
      let r = await doGuardar(tok);
      // Si el JWT expiró, intentar refresh y reintentar una vez
      if (r.status === 401) {
        const nuevoTok = await forceRefreshSession();
        if (nuevoTok) {
          r = await doGuardar(nuevoTok);
        } else {
          setGastoMsg("✗ Sesión expirada — cerrá sesión y volvé a entrar");
          setGastoSaving(false);
          return;
        }
      }
      if (r.ok) {
        setGastoMsg("✓ Gasto guardado");
        setGasto({ fecha: hoy, tipo: "viatico", monto: "", moneda: "ars", descripcion: "" });
        setFotoFile(null); setFotoPreview(null);
        fetchGastos();
      } else {
        const errTxt = await r.text().catch(()=>"");
        console.error("guardarGasto error:", r.status, errTxt);
        setGastoMsg(`✗ Error ${r.status}: ${errTxt.slice(0,80)}`);
      }
    } catch(e) { setGastoMsg("✗ Sin conexión: " + (e.message||"")); }
    setGastoSaving(false);
    setTimeout(() => setGastoMsg(""), 3000);
  };

  const onFoto = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    comprimirFoto(f).then(url => {
      setFotoPreview(url);
      setFotoFile(new File([dataUrlABlob(url)], "comprobante.jpg", { type: "image/jpeg" }));
    });
  };

  const onFotoEdit = (e) => {
    const f = e.target.files[0];
    if (!f) return;
    comprimirFoto(f).then(url => {
      setEditFoto({ file: new File([dataUrlABlob(url)], "comprobante.jpg", { type: "image/jpeg" }), preview: url });
    });
  };

  const TIPOS = ["viatico","combustible","repuesto","moto","herramienta","otro"];
  const TIPO_LABEL = { viatico:"Viático",combustible:"Combustible",repuesto:"Repuesto/Rep.",moto:"Service",herramienta:"Herramienta",otro:"Otro" };
  const TIPO_ICON = { viatico:"🏨",combustible:"⛽",repuesto:"🔧",moto:"🏍",herramienta:"🛠",otro:"📄" };

  const inp = { width:"100%", padding:"12px 14px", borderRadius:10, fontSize:15, border:`1.5px solid ${C.border}`, background:C.surface, color:C.text, fontFamily:SANS, outline:"none", WebkitAppearance:"none" };
  const lbl = { fontSize:11, fontWeight:700, color:C.textFaint, textTransform:"uppercase", letterSpacing:0.5, marginBottom:5, display:"block", fontFamily:SANS };
  const card = { background:C.surface, borderRadius:16, padding:18, marginBottom:14, boxShadow:"0 1px 4px rgba(0,0,0,0.07)" };
  const btn = (dis) => ({ width:"100%", padding:"14px", border:"none", borderRadius:12, background: dis ? C.border : C.accent, color: dis ? C.textFaint : "#fff", fontFamily:FONT, fontSize:14, fontWeight:700, letterSpacing:1.5, cursor: dis ? "default" : "pointer" });

  return (
    <div style={{ padding:"14px 14px 180px", maxWidth:430, margin:"0 auto" }}>

      {/* KM de la moto */}
      <div style={card}>
        <div style={{ fontSize:14, fontWeight:700, color:C.accent, fontFamily:FONT, letterSpacing:1, marginBottom:4 }}>🏍 KM DE LA MOTO</div>
        {lastOdometro && (
          <div style={{ fontSize:12, color:C.textFaint, fontFamily:SANS, marginBottom:14 }}>
            Último registro: <strong>{parseFloat(lastOdometro.odometro).toLocaleString("es-AR")} km</strong> · {lastOdometro.fecha}
          </div>
        )}
        <div style={{ marginBottom:10 }}>
          <label style={lbl}>Odómetro actual (km)</label>
          <input type="number" inputMode="numeric" value={km.odometro}
            onChange={e=>setKm(p=>({...p,odometro:e.target.value}))}
            placeholder="Ej: 12450" style={{ ...inp, fontSize:22, fontWeight:700, textAlign:"center" }} />
        </div>
        {km.odometro && lastOdometro && parseFloat(km.odometro) > parseFloat(lastOdometro.odometro) && (
          <div style={{ background:C.accentLight, borderRadius:10, padding:"10px 14px", marginBottom:10, textAlign:"center" }}>
            <span style={{ fontSize:13, color:C.accent, fontWeight:700 }}>
              🏍 {(parseFloat(km.odometro) - parseFloat(lastOdometro.odometro)).toLocaleString("es-AR")} km recorridos hoy
            </span>
          </div>
        )}
        {/* Odómetro más bajo que el anterior: cambio de moto o error de tipeo */}
        {km.odometro && lastOdometro && parseFloat(km.odometro) < parseFloat(lastOdometro.odometro) && (
          <div style={{ background:"#fff8e1", border:"1px solid #ffe082", borderRadius:10, padding:"12px 14px", marginBottom:10 }}>
            <div style={{ fontSize:13, color:"#7a5c00", fontWeight:700, marginBottom:4 }}>
              ⚠️ ¿Cambiaste de moto?
            </div>
            <div style={{ fontSize:12, color:"#7a5c00", lineHeight:1.5, fontFamily:SANS }}>
              El número que pusiste es menor que el último registro
              ({parseFloat(lastOdometro.odometro).toLocaleString("es-AR")} km).
              Si es una moto nueva, cargá <strong>el odómetro real de esa moto</strong> y se empieza a contar de cero.
              Si es la misma moto, revisá el número.
            </div>
          </div>
        )}
        <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10, marginBottom:10 }}>
          <div>
            <label style={lbl}>Fecha</label>
            <input type="date" value={km.fecha} onChange={e=>setKm(p=>({...p,fecha:e.target.value}))} style={inp} />
          </div>
          <div>
            <label style={lbl}>Campos/Lotes</label>
            <input type="text" value={km.descripcion} onChange={e=>setKm(p=>({...p,descripcion:e.target.value}))} placeholder="Ej: Gregoret, Bertoli" style={inp} />
          </div>
        </div>
        <button onClick={guardarKm} disabled={kmSaving} style={btn(kmSaving)}>
          {kmSaving ? "Guardando..." : "REGISTRAR ODÓMETRO"}
        </button>
        {kmMsg && <div style={{ marginTop:8, textAlign:"center", fontSize:13, color: kmMsg.startsWith("✓") ? C.accent : C.danger, fontWeight:600 }}>{kmMsg}</div>}
      </div>

      {/* Cargar gasto */}
      <div style={card}>
        <div style={{ fontSize:14, fontWeight:700, color:C.accent, fontFamily:FONT, letterSpacing:1, marginBottom:14 }}>💰 NUEVO GASTO</div>

        {/* Tipo de gasto — chips */}
        <label style={lbl}>Tipo</label>
        <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginBottom:12 }}>
          {TIPOS.map(t => (
            <button key={t} onClick={()=>setGasto(p=>({...p,tipo:t}))}
              style={{ padding:"7px 12px", borderRadius:20, border:`1.5px solid ${gasto.tipo===t ? C.accent : C.border}`, background: gasto.tipo===t ? C.accentLight : C.surface, color: gasto.tipo===t ? C.accent : C.textFaint, fontSize:12, fontWeight:700, cursor:"pointer", fontFamily:SANS }}>
              {TIPO_ICON[t]} {TIPO_LABEL[t]}
            </button>
          ))}
        </div>

        <div style={{ display:"grid", gridTemplateColumns:"2fr 1fr", gap:10, marginBottom:10 }}>
          <div>
            <label style={lbl}>Monto *</label>
            <input type="number" value={gasto.monto} onChange={e=>setGasto(p=>({...p,monto:e.target.value}))} placeholder="0.00" style={inp} />
          </div>
          <div>
            <label style={lbl}>Moneda</label>
            <select value={gasto.moneda} onChange={e=>setGasto(p=>({...p,moneda:e.target.value}))} style={inp}>
              <option value="ars">ARS $</option>
              <option value="usd">USD u$s</option>
            </select>
          </div>
        </div>

        <div style={{ marginBottom:10 }}>
          <label style={lbl}>Fecha</label>
          <input type="date" value={gasto.fecha} onChange={e=>setGasto(p=>({...p,fecha:e.target.value}))} style={inp} />
        </div>

        <div style={{ marginBottom:12 }}>
          <label style={lbl}>Descripción</label>
          <input type="text" value={gasto.descripcion} onChange={e=>setGasto(p=>({...p,descripcion:e.target.value}))} placeholder="Ej: Hotel Rosario, cena, nafta YPF..." style={inp} />
        </div>

        {/* Foto comprobante */}
        <div style={{ marginBottom:14 }}>
          <label style={lbl}>Foto comprobante</label>
          <input ref={fotoRef} type="file" accept="image/*" capture="environment" style={{ display:"none" }} onChange={onFoto} />
          {fotoPreview ? (
            <div style={{ position:"relative", display:"inline-block" }}>
              <img src={fotoPreview} alt="comprobante" style={{ width:"100%", maxHeight:200, objectFit:"cover", borderRadius:10, display:"block" }} />
              <button onClick={()=>{setFotoFile(null);setFotoPreview(null);}} style={{ position:"absolute", top:6, right:6, background:"rgba(0,0,0,0.6)", border:"none", borderRadius:"50%", width:28, height:28, color:"#fff", fontSize:14, cursor:"pointer", display:"flex", alignItems:"center", justifyContent:"center" }}>✕</button>
            </div>
          ) : (
            <button onClick={()=>fotoRef.current.click()}
              style={{ width:"100%", padding:"14px", border:`2px dashed ${C.border}`, borderRadius:12, background:"transparent", color:C.textFaint, fontSize:14, cursor:"pointer", fontFamily:SANS }}>
              📸 Sacar foto / elegir imagen
            </button>
          )}
        </div>

        <button onClick={guardarGasto} disabled={gastoSaving} style={btn(gastoSaving)}>
          {gastoSaving ? "Guardando..." : "GUARDAR GASTO"}
        </button>
        {gastoMsg && <div style={{ marginTop:8, textAlign:"center", fontSize:13, color: gastoMsg.startsWith("✓") ? C.accent : C.danger, fontWeight:600 }}>{gastoMsg}</div>}
      </div>

      {/* Historial reciente */}
      <div style={card}>
        <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:12 }}>
          <div>
            <div style={{ fontSize:14, fontWeight:700, color:C.accent, fontFamily:FONT, letterSpacing:1 }}>📋 ÚLTIMOS GASTOS</div>
            <div style={{ fontSize:10, color:C.textFaint, marginTop:2 }}>Tus gastos de los últimos 15 días</div>
          </div>
          <button onClick={fetchGastos} style={{ background:"none", border:"none", color:C.textFaint, fontSize:18, cursor:"pointer" }}>↻</button>
        </div>
        {loadingList ? (
          <div style={{ textAlign:"center", color:C.textFaint, padding:20, fontSize:13 }}>Cargando...</div>
        ) : gastos.length === 0 ? (
          <div style={{ textAlign:"center", color:C.textFaint, padding:20, fontSize:13 }}>Sin gastos en los últimos 15 días</div>
        ) : gastos.map(g => (
          editG && editG.id === g.id ? (
            /* ── Modo edición ── */
            <div key={g.id} style={{ padding:"12px 0", borderBottom:`1px solid ${C.border}` }}>
              <div style={{ display:"flex", gap:6, flexWrap:"wrap", marginBottom:8 }}>
                {TIPOS.map(t => (
                  <button key={t} onClick={()=>setEditG(p=>({...p,tipo:t}))}
                    style={{ padding:"5px 10px", borderRadius:20, border:`1.5px solid ${editG.tipo===t?C.accent:C.border}`, background: editG.tipo===t?C.accentLight:C.surface, color: editG.tipo===t?C.accent:C.textFaint, fontSize:11, fontWeight:700, cursor:"pointer", fontFamily:SANS }}>
                    {TIPO_ICON[t]} {TIPO_LABEL[t]}
                  </button>
                ))}
              </div>
              <div style={{ display:"grid", gridTemplateColumns:"2fr 1fr", gap:8, marginBottom:8 }}>
                <div>
                  <label style={lbl}>Monto *</label>
                  <input type="number" value={editG.monto} onChange={e=>setEditG(p=>({...p,monto:e.target.value}))} style={inp} />
                </div>
                <div>
                  <label style={lbl}>Moneda</label>
                  <select value={editG.moneda} onChange={e=>setEditG(p=>({...p,moneda:e.target.value}))} style={inp}>
                    <option value="ars">ARS $</option>
                    <option value="usd">USD u$s</option>
                  </select>
                </div>
              </div>
              <div style={{ marginBottom:8 }}>
                <label style={lbl}>Fecha</label>
                <input type="date" value={editG.fecha} onChange={e=>setEditG(p=>({...p,fecha:e.target.value}))} style={inp} />
              </div>
              <div style={{ marginBottom:10 }}>
                <label style={lbl}>Descripción</label>
                <input type="text" value={editG.descripcion||""} onChange={e=>setEditG(p=>({...p,descripcion:e.target.value}))} placeholder="Opcional" style={inp} />
              </div>
              {/* Foto comprobante */}
              <div style={{ marginBottom:12 }}>
                <label style={lbl}>Comprobante</label>
                <input ref={fotoEditRef} type="file" accept="image/*" capture="environment" style={{ display:"none" }} onChange={onFotoEdit} />
                {editFoto?.preview ? (
                  <div style={{ position:"relative", display:"inline-block", width:"100%" }}>
                    <img src={editFoto.preview} alt="nuevo comprobante" style={{ width:"100%", maxHeight:160, objectFit:"cover", borderRadius:10, display:"block" }} />
                    <button onClick={()=>setEditFoto(null)} style={{ position:"absolute", top:6, right:6, background:"rgba(0,0,0,0.6)", border:"none", borderRadius:"50%", width:26, height:26, color:"#fff", fontSize:13, cursor:"pointer" }}>✕</button>
                  </div>
                ) : (
                  <div style={{ display:"flex", gap:10, alignItems:"center", flexWrap:"wrap" }}>
                    {editG.comprobante_url && <a href={editG.comprobante_url} target="_blank" rel="noreferrer" style={{ fontSize:12, color:C.accent }}>📎 Ver actual</a>}
                    <button onClick={()=>fotoEditRef.current.click()} style={{ padding:"8px 12px", border:`2px dashed ${C.border}`, borderRadius:10, background:"transparent", color:C.textFaint, fontSize:13, cursor:"pointer", fontFamily:SANS }}>
                      📸 {editG.comprobante_url ? "Cambiar foto" : "Agregar foto"}
                    </button>
                  </div>
                )}
              </div>
              <div style={{ display:"flex", gap:8 }}>
                <button onClick={guardarEdicionGasto} disabled={savingEdit} style={{ ...btn(savingEdit), flex:1, padding:"10px" }}>
                  {savingEdit ? "Guardando..." : "Guardar cambios"}
                </button>
                <button onClick={()=>{setEditG(null);setEditFoto(null);}} style={{ flex:"0 0 auto", padding:"10px 16px", borderRadius:10, border:`1.5px solid ${C.border}`, background:C.surface, color:C.textFaint, fontSize:13, fontWeight:700, cursor:"pointer" }}>
                  Cancelar
                </button>
              </div>
            </div>
          ) : (
            /* ── Vista normal ── */
            <div key={g.id} style={{ display:"flex", justifyContent:"space-between", alignItems:"flex-start", padding:"10px 0", borderBottom:`1px solid ${C.border}` }}>
              <div style={{ flex:1 }}>
                <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                  <span style={{ fontSize:16 }}>{TIPO_ICON[g.tipo]||"📄"}</span>
                  <span style={{ fontSize:13, fontWeight:700, color:C.text, fontFamily:SANS }}>{TIPO_LABEL[g.tipo]||g.tipo}</span>
                  <span style={{ fontSize:11, color:C.textFaint }}>{g.fecha}</span>
                </div>
                {g.descripcion && <div style={{ fontSize:12, color:C.textFaint, marginTop:2, marginLeft:22 }}>{g.descripcion}</div>}
                {g.comprobante_url && <a href={g.comprobante_url} target="_blank" rel="noreferrer" style={{ fontSize:11, color:C.accent, marginLeft:22, display:"block", marginTop:2 }}>📎 Ver comprobante</a>}
              </div>
              <div style={{ textAlign:"right", flexShrink:0, display:"flex", flexDirection:"column", alignItems:"flex-end", gap:2 }}>
                <div style={{ fontSize:15, fontWeight:700, color: g.aprobado ? C.accent : C.text }}>
                  {g.moneda === "usd" ? "u$s" : "$"} {parseFloat(g.monto).toLocaleString("es-AR",{minimumFractionDigits:0})}
                </div>
                {g.aprobado
                  ? <div style={{ fontSize:10, color:C.accent }}>✓ aprobado</div>
                  : <div style={{ display:"flex", gap:12, marginTop:2 }}>
                      <button onClick={()=>{ setEditFoto(null); setEditG({ id:g.id, fecha:g.fecha, tipo:g.tipo, monto:String(g.monto), moneda:g.moneda||"ars", descripcion:g.descripcion||"", comprobante_url:g.comprobante_url||null }); }}
                        style={{ background:"none", border:"none", color:C.accent, fontSize:12, fontWeight:700, cursor:"pointer", padding:0 }}>✏️ Editar</button>
                      <button onClick={()=>borrarGasto(g.id)}
                        style={{ background:"none", border:"none", color:C.danger, fontSize:12, fontWeight:700, cursor:"pointer", padding:0 }}>🗑 Borrar</button>
                    </div>}
              </div>
            </div>
          )
        ))}
      </div>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(() => getStoredSession());

  const handleLogin = (s) => setSession(s);
  const handleLogout = async () => {
    if (session?.access_token) await authSignOut(session.access_token).catch(() => {});
    clearSession();
    setSession(null);
  };

  if (!session) return <ErrorBoundary><LoginScreen onLogin={handleLogin} /></ErrorBoundary>;
  return <ErrorBoundary><AppInner session={session} onLogout={handleLogout} /></ErrorBoundary>;
}