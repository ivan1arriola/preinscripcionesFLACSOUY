#!/bin/sh
# Arranca como root sólo para preparar el directorio de subidas y baja a un usuario sin privilegios.
# Así un volumen creado antes por root (p. ej. `upload_tmp` del servidor) sigue siendo escribible sin pasos manuales.
set -e

UPLOAD_DIR="${UPLOAD_TMP_DIR:-/tmp/flacso-preinscripciones}"
mkdir -p "$UPLOAD_DIR"
chown -R node:node "$UPLOAD_DIR" 2>/dev/null || true

# Los secretos se montan de sólo lectura desde el servidor: si algún archivo no es legible por `node`
# no debe continuarse como root; se detiene el arranque con instrucciones de permisos.
if [ -d /app/.secrets ]; then
  for secret in /app/.secrets/*; do
    [ -e "$secret" ] || continue
    if ! su-exec node test -r "$secret"; then
      echo "[entrypoint] ERROR: $secret no es legible por el usuario 'node'; se rechaza ejecutar como root." >&2
      echo "[entrypoint] Corregí permisos en el host: chmod 600 en los archivos y chown 1000:1000 en los archivos y en el directorio .secrets (chmod 700 .secrets)." >&2
      exit 1
    fi
  done
fi

exec su-exec node "$@"
