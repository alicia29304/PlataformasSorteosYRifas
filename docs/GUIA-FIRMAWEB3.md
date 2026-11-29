# Guía: abrir Sorteos y Rifas dentro de FirmaWeb3

Con este cambio, la web pública de Sorteos se puede abrir **dentro** de la cartera web
FirmaWeb3 (https://firma-web3.wallweb3.workers.dev), en su navegador interno. FirmaWeb3 hace
de "cartera del navegador": la conexión y cada firma (`personal_sign`) aparecen encima de la
web, sin cambiar de página. Fuera de FirmaWeb3 la web sigue igual (MetaMask o WalletConnect).

> **Estado:** desplegado en Cloudflare y en Pinata (2026-11-28), verificado en producción y
> subido al repositorio. No hace falta volver a desplegar, salvo que se cambie algo.

## Por qué funciona sin tocar `main.js`

`comun.js` → `conectarCartera()` ya usa `window.ethereum` si existe, y la web solo pide
`eth_requestAccounts` y `personal_sign`. La sesión no usa cookies (solo firmas), así que no
hace falta cookie particionada. Basta con definir `window.ethereum` **antes** de `app.js`.

## Cambios (3 archivos, todos en `apps/web3/public/`)

### 1. `apps/web3/public/_headers`

- Quitar la línea `X-Frame-Options: DENY`.
- En `Content-Security-Policy`, cambiar `frame-ancestors 'none'` por
  `frame-ancestors 'self' https://firma-web3.wallweb3.workers.dev`.

Resultado:

```
/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: no-referrer
  Content-Security-Policy: default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' https://*.walletconnect.org wss://*.walletconnect.org https://*.walletconnect.com wss://*.walletconnect.com; frame-src https://verify.walletconnect.org https://verify.walletconnect.com; base-uri 'none'; form-action 'none'; frame-ancestors 'self' https://firma-web3.wallweb3.workers.dev
```

Solo FirmaWeb3 puede mostrar la web dentro de un marco; cualquier otra web sigue bloqueada.

### 2. `apps/web3/public/index.html`

Cargar el proveedor **antes** que la app (los módulos se ejecutan en el orden del HTML):

```html
  <div id="app"></div>
  <script type="module" src="./incrustada.js"></script>
  <script type="module" src="./app.js"></script>
```

`build.mjs` copia `public/` a `dist/` tal cual, así que no hay que tocar el build.

### 3. `apps/web3/public/incrustada.js` (nuevo)

Es el mismo proveedor que usa EcoTienda. Solo actúa si la página padre **directa** es un
origen de `CARTERAS_WEB`, y solo acepta respuestas de esa ventana y ese origen.

```js
// Cuando la web se abre DENTRO de una cartera web autorizada (FirmaWeb3, en su navegador
// interno), esa cartera hace de "cartera del navegador": las peticiones EIP-1193
// (eth_requestAccounts, personal_sign...) viajan por postMessage a la ventana padre, que
// muestra la firma al usuario sin salir de la pagina.
//
// Seguridad:
// - public/_headers solo deja incrustar la web en los origenes de CARTERAS_WEB (frame-ancestors).
// - Aqui solo se habla con la ventana padre directa y solo si su origen esta en esa lista.
// - Las respuestas se aceptan unicamente de esa ventana y de ese origen.
// Se carga en index.html ANTES que app.js (los modulos se ejecutan en orden).

// Carteras web que pueden mostrar esta web dentro de su navegador interno (y frame-ancestors
// en public/_headers). Agregar aqui el origen de otra instalacion de FirmaWeb3 si la hay.
const CARTERAS_WEB = ["https://firma-web3.wallweb3.workers.dev"];

function origenPadre() {
  if (window.top === window || window.parent !== window.top) return null; // solo un nivel
  let o = location.ancestorOrigins?.[0] ?? "";
  if (!o && document.referrer) { try { o = new URL(document.referrer).origin; } catch { o = ""; } }
  o = o.toLowerCase();
  return CARTERAS_WEB.includes(o) ? o : null;
}

const PADRE = origenPadre();

if (PADRE) {
  const pendientes = new Map();
  const oyentes = new Map();
  const emitir = (evento, valor) => { for (const f of oyentes.get(evento) ?? []) { try { f(valor); } catch { /* oyente */ } } };

  window.addEventListener("message", (ev) => {
    if (ev.source !== window.parent || ev.origin !== PADRE) return;
    const d = ev.data;
    if (!d || d.fw !== 1) return;
    if (d.tipo === "respuesta" && pendientes.has(d.id)) {
      const { ok, mal } = pendientes.get(d.id);
      pendientes.delete(d.id);
      if (d.error) mal(Object.assign(new Error(String(d.error.message ?? "Rechazado")), { code: d.error.code ?? 4001 }));
      else ok(d.result);
    } else if (d.tipo === "evento" && typeof d.evento === "string") {
      emitir(d.evento, d.valor);
    }
  });

  const proveedor = {
    isFirmaWeb3: true,
    request({ method, params } = {}) {
      return new Promise((ok, mal) => {
        const id = crypto.randomUUID();
        pendientes.set(id, { ok, mal });
        window.parent.postMessage({ fw: 1, tipo: "solicitud", id, method, params: params ?? [] }, PADRE);
      });
    },
    on(evento, f) { if (!oyentes.has(evento)) oyentes.set(evento, new Set()); oyentes.get(evento).add(f); return proveedor; },
    removeListener(evento, f) { oyentes.get(evento)?.delete(f); return proveedor; },
  };

  // Lo usa la web como "cartera de este navegador" y lo anuncia por EIP-6963.
  Object.defineProperty(window, "ethereum", { value: proveedor, configurable: true, writable: false });
  const info = Object.freeze({ uuid: crypto.randomUUID(), name: "FirmaWeb3", icon: `${PADRE}/favicon.svg`, rdns: "dev.workers.firmaweb3" });
  const anunciar = () => window.dispatchEvent(new CustomEvent("eip6963:announceProvider", { detail: Object.freeze({ info, provider: proveedor }) }));
  window.addEventListener("eip6963:requestProvider", anunciar);
  anunciar();
  window.parent.postMessage({ fw: 1, tipo: "lista" }, PADRE);
}
```

## Pasos para la sesión que sube el cambio

1. Si trabaja en otra copia del repositorio, aplicar los 3 cambios de arriba (o copiar los 3
   archivos desde `D:\ProyectosConIA\SorteosWeb3\apps\web3\public\`).
2. Comprobar:
   ```powershell
   cd apps/web3; npm run build; npm test
   ```
   `dist/index.html` debe tener `./incrustada.js` antes de `./app.js?v=…`.
3. Commit y push, por ejemplo:
   `FirmaWeb3: la web se puede abrir dentro de la cartera web y firmar sin salir`.
4. Solo si se cambió algo respecto a lo ya publicado: `node execution/desplegar.mjs`.

## Verificar en producción

1. Cabeceras:
   ```powershell
   curl.exe -sI https://sorteos-web3.aliciagadiaz29304.workers.dev/ | findstr /i "frame"
   ```
   Debe salir `frame-ancestors 'self' https://firma-web3.wallweb3.workers.dev` y **no**
   `X-Frame-Options`.
2. Saludo del proveedor: en la consola del navegador, con la pestaña de
   https://firma-web3.wallweb3.workers.dev abierta **en primer plano**:
   ```js
   await new Promise((ok) => {
     const f = document.createElement("iframe");
     f.referrerPolicy = "origin";
     f.src = "https://sorteos-web3.aliciagadiaz29304.workers.dev/";
     const t = setTimeout(() => ok({ lista: false }), 15000);
     addEventListener("message", (e) => { if (e.source === f.contentWindow && e.data?.fw === 1) { clearTimeout(t); ok(e.data); } });
     document.body.append(f);
   });
   ```
   Debe devolver `{ fw: 1, tipo: "lista" }`. Si la pestaña está en segundo plano el
   navegador puede frenarla y dar `lista: false` sin que haya error.
3. Prueba real: en FirmaWeb3 abrir SorteosWeb3, pulsar **Soy vendedor: conectar cartera**,
   aceptar la conexión y luego registrar o aprobar un pago: la firma debe aparecer encima.

## Requisitos en FirmaWeb3 (app de administración 0.1.2)

- **Webs permitidas:** `https://sorteos-web3.aliciagadiaz29304.workers.dev` (ya está).
- **Carteras autorizadas:** marcar *SorteosWeb3* en cada cartera de vendedor/admin de Sorteos
  y pulsar **Guardar webs**. Desde la 0.1.2 cada cartera solo usa las webs que tiene marcadas.
- La cartera también tiene que tener su rol en Sorteos (vendedor o admin), como siempre.

## Si se instala FirmaWeb3 en otra dirección

Agregar ese origen en dos sitios: `CARTERAS_WEB` de `incrustada.js` y `frame-ancestors` de
`_headers`. Detalles del protocolo: `docs/INTEGRAR.md` del repositorio de FirmaWeb3.
