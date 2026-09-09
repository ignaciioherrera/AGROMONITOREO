import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

const root = ReactDOM.createRoot(document.getElementById('root'));
root.render(<React.StrictMode><App /></React.StrictMode>);

// ── Service worker + auto-actualización ───────────────────────────────────
// El monitoreador trabaja con el celular y casi nunca cierra la app, así que
// sin esto puede quedarse semanas con una versión vieja sin enterarse.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js').then((reg) => {
      // Buscar versión nueva al abrir, al volver a la app y cada 5 minutos.
      const buscar = () => reg.update().catch(() => {});
      buscar();
      setInterval(buscar, 5 * 60 * 1000);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') buscar();
      });

      // Cuando termina de instalarse una versión nueva, avisar sin interrumpir.
      reg.addEventListener('updatefound', () => {
        const nuevo = reg.installing;
        if (!nuevo) return;
        nuevo.addEventListener('statechange', () => {
          if (nuevo.state === 'installed' && navigator.serviceWorker.controller) {
            mostrarCartel(nuevo);
          }
        });
      });
    }).catch(() => {});

    // Un solo recargue cuando el SW nuevo toma el control.
    let recargando = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (recargando) return;
      recargando = true;
      window.location.reload();
    });
  });
}

function mostrarCartel(sw) {
  if (document.getElementById('aviso-version')) return;
  const d = document.createElement('div');
  d.id = 'aviso-version';
  d.style.cssText =
    'position:fixed;left:12px;right:12px;bottom:12px;z-index:99999;background:#1a7a3a;color:#fff;' +
    'border-radius:12px;padding:12px 14px;display:flex;align-items:center;gap:12px;' +
    'font-family:system-ui,sans-serif;font-size:14px;box-shadow:0 6px 24px rgba(0,0,0,.3)';
  d.innerHTML =
    '<span style="flex:1">Hay una versión nueva de la app</span>' +
    '<button id="btn-version" style="background:#fff;color:#1a7a3a;border:none;border-radius:8px;' +
    'padding:8px 14px;font-weight:700;font-size:14px;cursor:pointer">Actualizar</button>';
  document.body.appendChild(d);
  document.getElementById('btn-version').onclick = () => {
    d.remove();
    sw.postMessage('SKIP_WAITING');   // el SW ya escucha este mensaje
  };
}
