-- ─────────────────────────────────────────────────────────────────────────
--  ¿La base está protegida contra monitoreos duplicados?
--  Correr en Supabase → SQL Editor. Primero el PASO 1 (solo mira, no toca
--  nada). Si dice que falta el índice, recién ahí correr el PASO 2.
--
--  POR QUÉ: cuando el monitoreador manda un monitoreo y la señal se corta
--  justo antes de que llegue la respuesta, el teléfono cree que falló y lo
--  deja en la cola para reintentarlo. Si el servidor ya lo había guardado, el
--  reintento crearía un monitoreo FANTASMA: el mismo lote contado dos veces en
--  los informes.
--
--  La app manda un identificador único por envío (`client_submit_id`) y espera
--  que la base rechace el repetido con un error 409. Si no hay índice único
--  sobre esa columna, la base NO rechaza nada y el duplicado entra igual, por
--  más que la app esté bien escrita.
-- ─────────────────────────────────────────────────────────────────────────


-- ── PASO 1 · MIRAR (no modifica nada) ────────────────────────────────────

-- 1.a) ¿Existe la columna?
select column_name, data_type
from information_schema.columns
where table_name = 'monitoreos' and column_name = 'client_submit_id';
-- Si no devuelve ninguna fila: la columna no existe y hay que crearla (paso 2).

-- 1.b) ¿Existe un índice único sobre ella?
select indexname, indexdef
from pg_indexes
where tablename = 'monitoreos' and indexdef ilike '%client_submit_id%';
-- Si no devuelve ninguna fila: NO HAY PROTECCIÓN. Correr el paso 2.

-- 1.c) ¿Hay duplicados ya metidos? (mismo envío cargado dos veces)
select client_submit_id, count(*) as veces,
       min(created_at) as primera, max(created_at) as ultima
from monitoreos
where client_submit_id is not null
group by client_submit_id
having count(*) > 1
order by veces desc;
-- Lo normal es que no devuelva nada. Si devuelve filas, esos son monitoreos
-- repetidos que hay que revisar ANTES de crear el índice (el paso 2 falla si
-- quedan duplicados).

-- 1.d) Por las dudas, duplicados "a ojo": mismo lote, misma fecha y hora.
select empresa, campo, lote, fecha, hora, count(*) as veces
from monitoreos
group by empresa, campo, lote, fecha, hora
having count(*) > 1
order by fecha desc, veces desc
limit 50;


-- ── PASO 2 · ARREGLAR (solo si el paso 1 dice que falta) ─────────────────

-- 2.a) La columna, si no estaba.
alter table monitoreos add column if not exists client_submit_id text;

-- 2.b) El índice único.
--      Va con WHERE para que las filas viejas (sin identificador) no choquen
--      entre sí: en Postgres los NULL no se pisan en un índice único, pero el
--      WHERE lo deja explícito y el índice más chico.
create unique index if not exists monitoreos_client_submit_id_uq
  on monitoreos (client_submit_id)
  where client_submit_id is not null;

-- 2.c) Comprobar que quedó.
select indexname, indexdef
from pg_indexes
where tablename = 'monitoreos' and indexdef ilike '%client_submit_id%';


-- ── NOTA ─────────────────────────────────────────────────────────────────
-- Si el paso 2.b falla diciendo "could not create unique index ... duplicate
-- key value", es porque ya hay duplicados cargados. Mirarlos con la consulta
-- 1.c, borrar los repetidos dejando el más viejo de cada grupo, y recién
-- entonces volver a crear el índice. Para borrar, algo así (REVISAR ANTES):
--
--   delete from monitoreos m
--   where m.client_submit_id is not null
--     and m.ctid <> (select min(m2.ctid) from monitoreos m2
--                    where m2.client_submit_id = m.client_submit_id);
--
-- Los borrados quedan registrados en la papelera, así que se pueden recuperar.
