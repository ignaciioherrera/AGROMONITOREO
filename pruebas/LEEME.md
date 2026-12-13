# Pruebas de la app del monitoreador

Abren la app compilada en un navegador de verdad y chequean que la pantalla
haga lo que tiene que hacer. **No tocan Supabase**: interceptan las llamadas y
responden con datos inventados.

```
npm run build
npm test
```

La primera vez, Playwright necesita bajar el navegador:

```
npx playwright install chromium
```

`subir_todo.bat` hace todo esto solo antes de pushear: si una prueba falla,
este proyecto no se sube.

## Qué cubre

| Archivo | Qué cuida |
|---|---|
| `test_lluvias.mjs` | La pestaña Lluvias: que la carga llegue al servidor con campo, empresa y mm correctos; el acumulado; el aviso de que ese día ya tiene un valor; y sobre todo la **cola offline** — sin señal la carga queda en el teléfono y se manda sola al volver la conexión. |

## Para agregar más

Mirá `AGROMONITOREO-ADMIN/pruebas/LEEME.md`, que tiene el esqueleto y las
trampas de Playwright con las que ya nos peleamos.
