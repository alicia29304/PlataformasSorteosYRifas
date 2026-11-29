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

  // Avisa a la cartera en que pagina esta la web (rutas y #apartados) para que su barra
  // muestre esa direccion y los favoritos guarden la pagina exacta, no solo la principal.
  // Solo direcciones de esta misma web y de largo razonable. La cartera debe tomar el
  // dominio de su propio marco y usar esto solo como ruta informativa.
  const ubicacion = () => {
    const url = location.href;
    if (new URL(url).origin !== location.origin || url.length > 512) return;
    window.parent.postMessage({ fw: 1, tipo: "ubicacion", url }, PADRE);
  };
  for (const m of ["pushState", "replaceState"]) {
    const original = history[m];
    history[m] = function (...args) { const r = original.apply(this, args); ubicacion(); return r; };
  }
  window.addEventListener("hashchange", ubicacion);
  window.addEventListener("popstate", ubicacion);
  ubicacion();
}
