/* La Ferinha · tienda */
(function () {
  'use strict';
  const API = (window.LF_CONFIG && window.LF_CONFIG.API_URL || '').trim();
  const DEMO = !API;
  const $ = s => document.querySelector(s);
  const IC = {
    mas: '<svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg>',
    menos: '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>',
    ok: '<svg viewBox="0 0 24 24"><path d="M5 13l4 4L19 7"/></svg>',
    wa: '<svg viewBox="0 0 24 24" style="fill:currentColor;stroke:none"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.3 14.1c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7-2.8-1.1-4.5-3.9-4.7-4.1-.1-.2-1.1-1.5-1.1-2.9s.7-2.1 1-2.4c.3-.3.6-.3.8-.3h.6c.2 0 .4 0 .6.5l.8 2c.1.2.1.4 0 .5l-.3.5-.4.4c-.1.1-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.3 2.4 1.5.3.1.5.1.6-.1l.9-1c.2-.3.4-.2.6-.1l2 .9c.3.1.5.2.5.3.1.2.1.7-.1 1.2z"/></svg>'
  };

  /* ---------- estado ---------- */
  const guardado = k => { try { return JSON.parse(localStorage.getItem('lf_' + k)); } catch (e) { return null; } };
  const guardar = (k, v) => { try { localStorage.setItem('lf_' + k, JSON.stringify(v)); } catch (e) {} };
  let productos = [], grupos = [], cfg = {}, catActiva = 'Todo', consulta = '';
  let carrito = guardado('carrito') || {};
  let sesion = guardado('sesion');

  const plata = n => '$ ' + Number(n || 0).toLocaleString('es-AR', { maximumFractionDigits: Number.isInteger(n) ? 0 : 2, minimumFractionDigits: Number.isInteger(n) ? 0 : 2 });
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const foto = f => 'img/' + encodeURIComponent(f || 'logo-360.png');
  const visible = p => !p.mas18 || (sesion && sesion.cliente && sesion.cliente.mas18);
  const LIMITE_ULTIMAS = 5; /* desde cuántas unidades se muestra "¡Últimas N!" */
  const quedan = p => (p.stock === '' || p.stock == null || isNaN(Number(p.stock))) ? null : Number(p.stock);
  const maximo = p => (quedan(p) == null ? 99 : quedan(p));
  const ultimas = n => (n != null && n > 0 && n <= LIMITE_ULTIMAS)
    ? `<div style="margin-top:4px;font-size:12px;font-weight:800;color:var(--magenta)">¡Últimas ${n}!</div>` : '';
  const porId = id => productos.find(p => p.id === id);

  /* ---------- API ---------- */
  async function api(accion, datos) {
    if (DEMO) return demoApi(accion, datos);
    if (accion === 'catalogo') {
      const r = await fetch(API + '?action=catalogo', { cache: 'no-store' });
      return r.json();
    }
    const r = await fetch(API, { method: 'POST', body: JSON.stringify(Object.assign({ action: accion }, datos)) });
    return r.json();
  }

  /* ---------- carga ---------- */
  async function iniciar() {
    $('#grilla').innerHTML = '<div class="esq"></div>'.repeat(6);
    actualizarCuentaIcono();
    try {
      const r = await api('catalogo');
      if (!r.ok) throw new Error(r.error);
      cfg = r.config || {}; productos = r.productos || [];
      if (cfg.nombre) document.title = cfg.nombre;
      // limpiar carrito de productos que ya no existen
      Object.keys(carrito).forEach(id => { if (!porId(id)) delete carrito[id]; });
      if (DEMO) mostrarAviso('Vista de prueba · precios de ejemplo');
      armar();
    } catch (e) {
      $('#grilla').innerHTML = '';
      mostrarAviso('No pudimos cargar los productos. Revisá tu conexión y volvé a intentar.');
    }
  }
  function mostrarAviso(t) { const a = $('#aviso'); a.textContent = t; a.hidden = false; }

  function armar() {
    const mapa = {};
    grupos = [];
    productos.filter(visible).forEach(p => {
      const k = p.foto + '|' + p.nombre + '|' + p.marca;
      if (!mapa[k]) { mapa[k] = { clave: k, cat: p.cat, nombre: p.nombre, marca: p.marca, foto: p.foto, desc: p.desc, items: [] }; grupos.push(mapa[k]); }
      mapa[k].items.push(p);
    });
    const cats = ['Todo'].concat([...new Set(grupos.map(g => g.cat))]);
    if (!cats.includes(catActiva)) catActiva = 'Todo';
    $('#cats').innerHTML = cats.map(c => `<button class="chip${c === catActiva ? ' activo' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
    pintar(); pintarBarra();
  }

  function pintar() {
    const q = consulta.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    const lista = grupos.filter(g => (catActiva === 'Todo' || g.cat === catActiva) &&
      (!q || [g.nombre, g.marca, g.cat].concat(g.items.map(i => i.variante + ' ' + i.pres)).join(' ')
        .toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes(q)));
    $('#vacio').hidden = lista.length > 0;
    $('#grilla').innerHTML = lista.map(g => {
      const disp = g.items.filter(i => i.disp);
      const min = Math.min.apply(null, (disp.length ? disp : g.items).map(i => i.precio));
      const varios = g.items.length > 1;
      const enCarrito = g.items.reduce((s, i) => s + (carrito[i.id] || 0), 0);
      const sub = varios ? g.marca : [g.marca, g.items[0].pres].filter(Boolean).join(' · ');
      const unicos = new Set(g.items.map(i => i.precio)).size > 1;
      const cant = disp.length && disp.every(i => quedan(i) != null) ? disp.reduce((s, i) => s + quedan(i), 0) : null;
      return `<article class="tarjeta${disp.length ? '' : ' agotado'}" data-g="${esc(g.clave)}">
        <img class="t-foto" src="${foto(g.foto)}" alt="${esc(g.nombre)}" loading="lazy" width="450" height="450">
        ${varios ? `<span class="etiqueta var">${g.items.length} opciones</span>` : ''}
        ${!disp.length ? '<span class="etiqueta">Sin stock</span>' : ''}
        ${enCarrito ? `<span class="en-carrito">${enCarrito}</span>` : ''}
        <div class="t-info">
          <div class="t-nombre">${esc(g.nombre)}</div>
          <div class="t-sub">${esc(sub)}</div>
          ${ultimas(cant)}
          <div class="t-pie">
            <div class="t-precio">${unicos ? '<small>desde</small>' : ''}${plata(min)}</div>
            <button class="mas" data-add="${esc(g.clave)}" aria-label="Agregar ${esc(g.nombre)}">${IC.mas}</button>
          </div>
        </div></article>`;
    }).join('');
  }

  /* ---------- carrito ---------- */
  function cambiar(id, d) {
    const p = porId(id); if (!p || !p.disp) return;
    const n = Math.max(0, Math.min(maximo(p), (carrito[id] || 0) + d));
    if (d > 0 && n === (carrito[id] || 0)) { aviso('No hay más stock'); return; }
    if (n) carrito[id] = n; else delete carrito[id];
    guardar('carrito', carrito);
    pintar(); pintarBarra(d > 0);
  }
  const unidades = () => Object.values(carrito).reduce((a, b) => a + b, 0);
  const total = () => Object.keys(carrito).reduce((s, id) => s + (porId(id) ? porId(id).precio * carrito[id] : 0), 0);
  function pintarBarra(pulso) {
    const u = unidades(), b = $('#barraCarrito');
    b.hidden = !u; $('#bcCant').textContent = u; $('#bcTotal').textContent = plata(total());
    if (pulso) { b.classList.remove('pulso'); void b.offsetWidth; b.classList.add('pulso'); }
  }
  function contador(p) {
    const n = carrito[p.id] || 0;
    if (!p.disp) return '<span class="var-stock">Sin stock</span>';
    if (!n) return `<div class="cont vacio-c"><button data-mas="${p.id}" aria-label="Agregar">${IC.mas}</button></div>`;
    return `<div class="cont"><button data-menos="${p.id}" aria-label="Quitar uno">${IC.menos}</button><span>${n}</span><button data-mas="${p.id}" aria-label="Agregar uno">${IC.mas}</button></div>`;
  }

  /* ---------- hoja inferior ---------- */
  let hojaActual = null;
  function abrir(html, tipo) {
    hojaActual = tipo; $('#hojaCuerpo').innerHTML = html; $('#hojaCuerpo').scrollTop = 0;
    $('#hoja').hidden = false; $('#velo').hidden = false; document.body.classList.add('bloqueado');
  }
  function cerrar() { hojaActual = null; $('#hoja').hidden = true; $('#velo').hidden = true; document.body.classList.remove('bloqueado'); }
  function refrescarHoja() {
    if (hojaActual && hojaActual.indexOf('prod:') === 0) verProducto(hojaActual.slice(5), true);
    else if (hojaActual === 'carrito') verCarrito();
  }

  function verProducto(clave, mantener) {
    const g = grupos.find(x => x.clave === clave); if (!g) return;
    const scroll = $('#hojaCuerpo').scrollTop;
    abrir(`<h2 class="h-titulo">${esc(g.nombre)}</h2><p class="h-sub">${esc(g.marca)}</p>
      <img class="d-foto" src="${foto(g.foto)}" alt="${esc(g.nombre)}">
      ${g.desc ? `<p class="d-desc">${esc(g.desc)}</p>` : ''}
      <div class="variantes">${g.items.map(p => `<div class="var${carrito[p.id] ? ' sel' : ''}">
        <div class="var-txt"><div class="var-nom">${esc([p.variante, p.pres].filter(Boolean).join(' · ') || p.nombre)}</div>
        <div class="var-pre">${plata(p.precio)}</div>
        ${p.disp ? ultimas(quedan(p)) : ''}</div>
        ${contador(p)}</div>`).join('')}</div>
      ${unidades() ? `<button class="btn" data-ir="carrito" style="margin-top:16px">Ver pedido · ${plata(total())}</button>` : ''}`, 'prod:' + clave);
    if (mantener) $('#hojaCuerpo').scrollTop = scroll;
  }

  function verCarrito(error) {
    const ids = Object.keys(carrito).filter(porId);
    if (!ids.length) { abrir('<h2 class="h-titulo">Tu pedido</h2><p class="vacio">Todavía no agregaste productos.</p><button class="btn sec" data-cerrar>Ver productos</button>', 'carrito'); return; }
    const minimo = cfg.pedidoMinimo || 0, t = total();
    const obs = ($('#obs') && $('#obs').value) || guardado('obs') || '';
    abrir(`<h2 class="h-titulo">Tu pedido</h2><p class="h-sub">${unidades()} producto${unidades() > 1 ? 's' : ''}</p>
      <div class="items">${ids.map(id => { const p = porId(id); return `<div class="item">
        <img src="${foto(p.foto)}" alt="">
        <div class="item-txt"><div class="item-nom">${esc(p.nombre)}</div>
        <div class="item-sub">${esc([p.variante, p.pres].filter(Boolean).join(' · '))}</div>
        <div class="item-pre">${plata(p.precio * carrito[id])}</div></div>${contador(p)}</div>`; }).join('')}</div>
      <label class="campo"><span>Observaciones (opcional)</span><textarea id="obs" maxlength="500" placeholder="Ej.: retiro el sábado a la mañana">${esc(obs)}</textarea></label>
      <div class="total"><span>Total</span><b>${plata(t)}</b></div>
      ${error ? `<div class="error">${esc(error)}</div>` : ''}
      ${minimo && t < minimo ? `<div class="error">El pedido mínimo es ${plata(minimo)}.</div>` : ''}
      <button class="btn verde" id="btnEnviar"${minimo && t < minimo ? ' disabled' : ''}>${sesion ? 'Enviar pedido' : 'Continuar'}</button>
      <p class="h-sub" style="text-align:center;margin-top:10px">El pago y el retiro se coordinan después por WhatsApp.</p>`, 'carrito');
  }

  async function enviar() {
    if (!sesion) { verCuenta('registro', true); return; }
    const btn = $('#btnEnviar'); const obs = $('#obs') ? $('#obs').value : '';
    guardar('obs', obs);
    btn.disabled = true; btn.innerHTML = '<span class="giro"></span>';
    try {
      const r = await api('pedido', { token: sesion.token, obs: obs, items: Object.keys(carrito).map(id => ({ id: id, cant: carrito[id] })) });
      if (!r.ok) {
        if (r.sesion === false) { sesion = null; guardar('sesion', null); actualizarCuentaIcono(); verCuenta('ingreso', true, r.error); return; }
        verCarrito(r.error); recargarCatalogo(); return;
      }
      carrito = {}; guardar('carrito', carrito); guardar('obs', '');
      pintar(); pintarBarra(); verOk(r); recargarCatalogo();
    } catch (e) { verCarrito('No se pudo enviar. Revisá tu conexión y probá de nuevo.'); }
  }
  async function recargarCatalogo() {
    try { const r = await api('catalogo'); if (r.ok) { productos = r.productos; cfg = r.config || cfg; armar(); } } catch (e) {}
  }

  function verOk(r) {
    const wa = r.whatsapp || cfg.whatsapp;
    const texto = encodeURIComponent(`Hola! Hice el pedido ${r.numero} en ${cfg.nombre || 'La Feiriña'}.`);
    abrir(`<div class="ok"><div class="ok-ic">${IC.ok}</div>
      <h2 class="h-titulo" style="margin:0">¡Pedido recibido!</h2>
      <div class="ok-num">${esc(r.numero)}</div>
      <p class="h-sub">${esc(r.mensaje || cfg.mensaje || 'Te contactamos por WhatsApp para coordinar pago y retiro.')}</p></div>
      <div class="info"><b>Total</b>${plata(r.total)}</div>
      ${cfg.retiro ? `<div class="info"><b>Retiro</b>${esc(cfg.retiro)}${cfg.horario ? '<br>' + esc(cfg.horario) : ''}</div>` : ''}
      ${wa ? `<a class="btn verde" href="https://wa.me/${wa}?text=${texto}" target="_blank" rel="noopener">${IC.wa} Escribinos por WhatsApp</a>` : ''}
      ${tarjetaInstalar()}
      <button class="btn sec" data-cerrar>Seguir comprando</button>`, 'ok');
    activarInstalar($('#hojaCuerpo'));
  }

  /* ---------- cuenta ---------- */
  let luegoEnviar = false;
  function verCuenta(modo, enviarDespues, error) {
    if (enviarDespues !== undefined) luegoEnviar = enviarDespues;
    if (sesion && !modo) return verMiCuenta();
    modo = modo || 'ingreso';
    const reg = modo === 'registro';
    abrir(`<div class="pestanas"><button data-modo="ingreso" class="${reg ? '' : 'activo'}">Ingresar</button><button data-modo="registro" class="${reg ? 'activo' : ''}">Registrarme</button></div>
      ${luegoEnviar ? '<p class="h-sub">Para enviar tu pedido, ingresá o creá tu cuenta.</p>' : ''}
      ${error ? `<div class="error">${esc(error)}</div>` : ''}
      <form id="formCuenta" data-modo="${modo}" novalidate>
        ${reg ? `<label class="campo"><span>Nombre y apellido</span><input name="nombre" autocomplete="name" required></label>` : ''}
        <label class="campo"><span>WhatsApp</span><input name="whatsapp" type="tel" inputmode="tel" autocomplete="tel" placeholder="Ej.: 3764 123456" required></label>
        ${reg ? `<label class="campo"><span>Email (opcional)</span><input name="email" type="email" autocomplete="email"></label>
        <label class="campo"><span>Localidad</span><input name="localidad" autocomplete="address-level2"></label>` : ''}
        <label class="campo"><span>Clave</span><input name="clave" type="password" autocomplete="${reg ? 'new-password' : 'current-password'}" minlength="4" required></label>
        ${reg ? `<label class="check"><input type="checkbox" name="mas18"> Soy mayor de 18 años</label>` : ''}
        <button class="btn" type="submit">${reg ? 'Crear cuenta' : 'Ingresar'}</button>
      </form>`, 'cuenta');
  }

  async function enviarCuenta(form) {
    const d = Object.fromEntries(new FormData(form));
    const modo = form.dataset.modo;
    if (modo === 'registro') d.mas18 = !!form.mas18.checked;
    const btn = form.querySelector('button[type=submit]'); btn.disabled = true; btn.innerHTML = '<span class="giro"></span>';
    try {
      const r = await api(modo, d);
      if (!r.ok) { verCuenta(modo, undefined, r.error); restaurar(form, d); return; }
      sesion = { cliente: r.cliente, token: r.token }; guardar('sesion', sesion);
      actualizarCuentaIcono(); armar();
      aviso('Hola, ' + String(r.cliente.nombre).split(' ')[0] + '!');
      if (luegoEnviar && unidades()) { luegoEnviar = false; verCarrito(); setTimeout(enviar, 50); }
      else cerrar();
    } catch (e) { verCuenta(modo, undefined, 'No se pudo conectar. Probá de nuevo.'); restaurar(form, d); }
  }
  function restaurar(_, d) {
    const f = $('#formCuenta'); if (!f) return;
    Object.keys(d).forEach(k => { if (f[k] && k !== 'clave') { if (f[k].type === 'checkbox') f[k].checked = !!d[k]; else f[k].value = d[k]; } });
  }

  async function verMiCuenta() {
    const c = sesion.cliente;
    abrir(`<h2 class="h-titulo">Hola, ${esc(String(c.nombre).split(' ')[0])}</h2><p class="h-sub">+${esc(c.whatsapp)}</p>
      <h3 style="font-family:var(--titulo);margin:8px 0 0">Mis pedidos</h3><div id="misPed"><div class="esq" style="aspect-ratio:auto;height:60px;margin-top:10px"></div></div>
      <button class="btn sec" id="btnSalir" style="margin-top:18px">Cerrar sesión</button>`, 'micuenta');
    try {
      const r = await api('misPedidos', { token: sesion.token });
      if (!r.ok) { if (r.sesion === false) { salir(); verCuenta('ingreso', false, r.error); } return; }
      $('#misPed').innerHTML = r.pedidos.length ? r.pedidos.map(p => `<div class="ped"><div><div class="ped-n">${esc(p.numero)} · ${plata(p.total)}</div><div class="ped-f">${esc(p.fecha)}</div></div><span class="estado ${esc(String(p.estado).split(' ')[0])}">${esc(p.estado)}</span></div>`).join('')
        : '<p class="h-sub" style="margin-top:10px">Todavía no hiciste pedidos.</p>';
    } catch (e) { $('#misPed').innerHTML = '<p class="h-sub">No se pudieron cargar.</p>'; }
  }
  function salir() { sesion = null; guardar('sesion', null); actualizarCuentaIcono(); armar(); cerrar(); }
  function actualizarCuentaIcono() { $('#puntoCuenta').hidden = !sesion; }

  let tAviso;
  function aviso(t) { const el = $('#toast'); el.textContent = t; el.hidden = false; clearTimeout(tAviso); tAviso = setTimeout(() => el.hidden = true, 1800); }

  /* ---------- eventos ---------- */
  document.addEventListener('click', e => {
    const t = e.target.closest('button,article,a'); if (!t) return;
    if (t.dataset.cat) { catActiva = t.dataset.cat; armar(); window.scrollTo({ top: 0, behavior: 'smooth' }); t.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'smooth' }); return; }
    if (t.dataset.add) {
      e.stopPropagation();
      const g = grupos.find(x => x.clave === t.dataset.add);
      if (g.items.length === 1 && g.items[0].disp) { cambiar(g.items[0].id, 1); aviso('Agregado'); }
      else verProducto(g.clave);
      return;
    }
    if (t.dataset.mas) { cambiar(t.dataset.mas, 1); refrescarHoja(); return; }
    if (t.dataset.menos) { cambiar(t.dataset.menos, -1); refrescarHoja(); return; }
    if (t.dataset.g) { verProducto(t.dataset.g); return; }
    if (t.dataset.ir === 'carrito') { verCarrito(); return; }
    if (t.dataset.modo) { verCuenta(t.dataset.modo); return; }
    if (t.hasAttribute('data-cerrar')) { cerrar(); return; }
    if (t.id === 'btnEnviar') { enviar(); return; }
    if (t.id === 'btnSalir') { salir(); return; }
  });
  $('#barraCarrito').addEventListener('click', () => verCarrito());
  $('#btnCuenta').addEventListener('click', () => verCuenta(null, false));
  $('#hojaCerrar').addEventListener('click', cerrar);
  $('#velo').addEventListener('click', cerrar);
  document.addEventListener('keydown', e => { if (e.key === 'Escape') cerrar(); });
  document.addEventListener('submit', e => { if (e.target.id === 'formCuenta') { e.preventDefault(); enviarCuenta(e.target); } });
  document.addEventListener('input', e => { if (e.target.id === 'obs') guardar('obs', e.target.value); });
  let tB; $('#buscar').addEventListener('input', e => { clearTimeout(tB); tB = setTimeout(() => { consulta = e.target.value.trim(); pintar(); }, 150); });

  /* ---------- modo prueba (sin planilla conectada) ---------- */
  function demoApi(accion, d) {
    return new Promise(res => setTimeout(() => {
      if (accion === 'catalogo') res({ ok: true, config: window.LF_DEMO.config, productos: window.LF_DEMO.productos });
      else if (accion === 'registro' || accion === 'ingreso')
        res({ ok: true, token: 'demo', cliente: { id: 'C0000', nombre: d.nombre || 'Cliente de prueba', whatsapp: String(d.whatsapp || '').replace(/\D/g, ''), mas18: accion === 'ingreso' ? true : !!d.mas18 } });
      else if (accion === 'pedido') res({ ok: true, numero: 'LF-0001', total: total(), mensaje: window.LF_DEMO.config.mensaje, whatsapp: '' });
      else if (accion === 'misPedidos') res({ ok: true, pedidos: [] });
    }, 350));
  }

  /* ---------- instalar como app en el celular ---------- */
  let pedidoInstalar = null;
  const ua = navigator.userAgent || '';
  const esIOS = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const esMovil = esIOS || /android/i.test(ua);
  const instalada = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const nombreApp = () => cfg.nombre || 'La Feiriña';
  const ICO_COMPARTIR = '<svg viewBox="0 0 24 24" width="16" height="16" style="vertical-align:-3px" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 15V3M8 7l4-4 4 4"/><path d="M6 11H5v10h14V11h-1"/></svg>';
  function textoInstalar() {
    if (pedidoInstalar) return 'Tenela a un toque, como una app.';
    if (esIOS) return `Tocá Compartir ${ICO_COMPARTIR} y después <b>Agregar a inicio</b>.`;
    return 'Tocá el menú <b>⋮</b> y después <b>Instalar app</b> o <b>Agregar a pantalla principal</b>.';
  }
  function tarjetaInstalar(cerrable) {
    if (!esMovil || instalada()) return '';
    return `<div class="lf-inst">
      <img src="img/icon-192.png" alt="" width="44" height="44">
      <div class="lf-inst-txt"><b>Instalá ${esc(nombreApp())} en tu celular</b><span>${textoInstalar()}</span></div>
      ${pedidoInstalar ? '<button class="lf-inst-btn" data-instalar>Instalar</button>' : ''}
      ${cerrable ? '<button class="lf-inst-x" data-inst-cerrar aria-label="Cerrar">×</button>' : ''}</div>`;
  }
  function activarInstalar(raiz) {
    raiz.querySelectorAll('[data-instalar]').forEach(b => b.onclick = async () => {
      if (!pedidoInstalar) return;
      pedidoInstalar.prompt();
      try { await pedidoInstalar.userChoice; } catch (e) {}
      pedidoInstalar = null; pintarInstalar();
    });
    raiz.querySelectorAll('[data-inst-cerrar]').forEach(b => b.onclick = () => {
      guardar('instCerrado', Date.now()); pintarInstalar();
    });
  }
  function pintarInstalar() {
    let caja = $('#lfInstalar');
    if (!caja) { caja = document.createElement('div'); caja.id = 'lfInstalar'; $('main').prepend(caja); }
    const cerrado = guardado('instCerrado');
    const reciente = cerrado && Date.now() - cerrado < 7 * 864e5; /* si lo cierra, vuelve a aparecer a los 7 días */
    caja.innerHTML = reciente ? '' : tarjetaInstalar(true);
    activarInstalar(caja);
  }
  (function prepararInstalar() {
    const st = document.createElement('style');
    st.textContent = `.lf-inst{position:relative;display:flex;align-items:center;gap:12px;margin:0 0 14px;padding:12px 38px 12px 12px;background:#fff;border:1.5px solid var(--naranja);border-radius:var(--radio);box-shadow:var(--sombra)}
      .hoja .lf-inst{margin:14px 0;padding-right:12px}
      .lf-inst img{border-radius:12px;flex:none}
      .lf-inst-txt{flex:1;font-size:13px;line-height:1.35;color:var(--gris)}
      .lf-inst-txt b{color:var(--tinta)} .lf-inst-txt>b{display:block;font-size:14px;margin-bottom:2px}
      .lf-inst-btn{flex:none;border:0;border-radius:12px;padding:10px 14px;background:var(--naranja);color:#fff;font-weight:800;font-size:14px}
      .lf-inst-x{position:absolute;top:4px;right:6px;border:0;background:none;font-size:22px;line-height:1;color:var(--gris);padding:4px 6px}`;
    document.head.appendChild(st);
    window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); pedidoInstalar = e; pintarInstalar(); });
    window.addEventListener('appinstalled', () => { pedidoInstalar = null; pintarInstalar(); });
    if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
    pintarInstalar();
  })();

  iniciar();
})();
