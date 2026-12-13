@echo off
REM ============================================================
REM  Este atajo quedaba viejo: pusheaba sin compilar ni probar,
REM  que es como se subio codigo que Vercel no podia compilar y
REM  pantallas rotas que nadie vio hasta dias despues.
REM
REM  Ahora llama al unico que sube con red de seguridad:
REM  compila como Vercel, corre las pruebas, y recien ahi pushea.
REM
REM  El contenido original quedo en commit_push_fotos_comprimidas.bat.viejo
REM ============================================================
call "%~dp0..\AGROMONITOREO-ADMIN\subir_todo.bat" %*
