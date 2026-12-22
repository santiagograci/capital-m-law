# Capital M Law

Sitio Next.js 16 para Capital M Law. El panel administrativo, los JSON de contenido y las fotos subidas se despliegan en Cloudflare Workers y usan **Cloudflare R2** como almacenamiento persistente.

## Desarrollo local

```bash
npm install
npm run dev
```

`next.config.ts` inicializa `initOpenNextCloudflareForDev()`, por lo que `BLOB_BUCKET` se emula localmente con Wrangler en `.wrangler/state/v3`. No se necesita ningún token de Vercel Blob.

Variables locales principales (ver también `.env.local`, que no se versiona):

- `BLOG_ADMIN_PASSWORD`: contraseña del panel `/admin`.
- `BLOG_SESSION_SECRET`: secreto de firma de sesión, mínimo 32 caracteres.
- `NEXT_PUBLIC_SITE_URL`: URL pública del sitio (opcional; hay valor por defecto).
- `GOOGLE_PLACE_ID`, `GOOGLE_PLACES_API_KEY`: opiniones de Google (opcionales; sin ellas se usa el fallback).
- `NEXT_PUBLIC_WEB3FORMS_KEY`: clave pública de Web3Forms (opcional).

## Cloudflare Workers y R2

`wrangler.jsonc` declara:

| Binding | Tipo | Uso |
| --- | --- | --- |
| `BLOB_BUCKET` | R2, bucket `capital-m-law-photos` | JSON `_db/` y fotos subidas |
| `ASSETS` | Assets estáticos automático de OpenNext | Recursos de `.open-next/assets` |
| `WORKER_SELF_REFERENCE` | Service binding al propio Worker `capital-m-law` | Revalidación interna de OpenNext |

Next.js usa `images.unoptimized: true` porque el optimizador `/_next/image` no es fiable en este Worker; las imágenes se sirven directamente desde R2 mediante `/api/uploads/...` o desde los assets estáticos.

No hacen falta D1, KV, Queues ni otro bucket R2 para los datos de la aplicación. Si el Worker ya existe con otro nombre, cambia `name` y `services[0].service` en `wrangler.jsonc` para que coincidan.

Pasos para el entorno remoto:

```bash
npx wrangler login
npx wrangler r2 bucket create capital-m-law-photos
npx wrangler secret put BLOG_ADMIN_PASSWORD
npx wrangler secret put BLOG_SESSION_SECRET
npm run deploy
```

`BLOG_ADMIN_PASSWORD` y `BLOG_SESSION_SECRET` deben existir como secrets del Worker. Las variables opcionales pueden configurarse en `wrangler.jsonc`/dashboard. Retira del Worker las variables heredadas de Vercel (el token de lectura/escritura y el store ID de Blob): ya no se usan.

Scripts útiles:

```bash
npm run build:worker    # compila el Worker con OpenNext
npm run preview:worker  # compila y previsualiza en el runtime de Workers
npm run deploy          # compila y despliega
```

## Migración de Vercel Blob a R2

El script `scripts/migrate-to-r2.mjs` sube los JSON con los mismos nombres (`_db/blog-posts.json`, `_db/team-members.json`, `_db/life-moments.json`), conserva su estructura y reescribe las URLs de fotos antiguas de Vercel Blob hacia la ruta pública única de imágenes (`/api/uploads/...`). También sube todas las fotos exportadas antes de los JSON. Es idempotente.

Por defecto usa el snapshot exportado de la tienda anterior en `.r2-migration/legacy` (ignorado por git). Si no existe, usa los seeds de `content/`.

```bash
node scripts/migrate-to-r2.mjs --local --persist-to <directorio-local>   # emulador R2
node scripts/migrate-to-r2.mjs --remote                                  # bucket real
```

Antes de `--remote` hay que autenticarse con Wrangler y crear el bucket. El script usa el nombre de bucket declarado para `BLOB_BUCKET` en `wrangler.jsonc`.

### Claves en R2

- `_db/blog-posts.json`, `_db/team-members.json`, `_db/life-moments.json`: documentos JSON.
- `uploads/<archivo>`: fotos de equipo, galería Life, portadas subidas desde el editor y fotos históricas migradas. Se sirven por `/api/uploads/[...file]`.
- `blog-uploads/<uuid>.<ext>`: portadas subidas por la acción del blog. Se sirven por `/api/blog/uploads/[file]`.
- `gallery/<ruta>`: fotos listadas por la galería. Se sirven por la misma ruta pública `/api/uploads/[...file]`; `/api/gallery/[...key]` solo redirige con 308 por compatibilidad.

El endpoint `/api/reviews` no usa R2 ni Vercel Blob: consulta Google Places y, si no está configurado o falla, devuelve las reseñas verificadas incluidas en el código. No existe un `_db/reviews.json` en la aplicación.
