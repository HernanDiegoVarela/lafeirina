/**
 * La Ferinha — conexión entre la página y la planilla.
 * Pegar este código completo en: Extensiones → Apps Script → Código.gs
 * Después: Implementar → Nueva implementación → Aplicación web
 *   (Ejecutar como: Yo · Quién tiene acceso: Cualquier persona)
 */

const HOJA = { P: 'Productos', O: 'Pedidos', D: 'Detalle', C: 'Clientes', G: 'Config' };
const ZONA = 'America/Argentina/Buenos_Aires';
const CARPETA_PDF = 'La Ferinha - Pedidos PDF';

/* ============ Entradas web ============ */

function doGet(e) {
  try {
    const accion = (e && e.parameter && e.parameter.action) || 'catalogo';
    if (accion === 'catalogo') return json_(catalogo_());
    return json_({ ok: false, error: 'Acción no válida' });
  } catch (err) {
    return json_({ ok: false, error: 'Error del servidor: ' + err.message });
  }
}

function doPost(e) {
  try {
    const b = JSON.parse(e.postData.contents || '{}');
    switch (b.action) {
      case 'registro':   return json_(registro_(b));
      case 'ingreso':    return json_(ingreso_(b));
      case 'pedido':     return json_(pedido_(b));
      case 'misPedidos': return json_(misPedidos_(b));
      default:           return json_({ ok: false, error: 'Acción no válida' });
    }
  } catch (err) {
    return json_({ ok: false, error: 'Error del servidor: ' + err.message });
  }
}

/* ============ Catálogo ============ */

function catalogo_() {
  const cfg = config_();
  const mostrarStock = String(cfg['Mostrar stock al cliente'] || '').toUpperCase() === 'SI';
  const productos = filas_(HOJA.P)
    .filter(p => String(p['Publicado']).toUpperCase() === 'SI' && num_(p['Precio']) > 0)
    .map(p => {
      const stock = num_(p['Stock']);
      const item = {
        id: String(p['ID']), cat: p['Categoría'], nombre: p['Producto'], marca: p['Marca'],
        variante: limpio_(p['Variante']), pres: p['Presentación'], desc: p['Descripción'],
        foto: p['Foto'], precio: num_(p['Precio']), disp: stock > 0,
        mas18: String(p['Solo +18']).toUpperCase() === 'SI'
      };
      if (mostrarStock) item.stock = stock;
      return item;
    });
  return {
    ok: true,
    config: {
      nombre: cfg['Nombre del negocio'] || 'La Ferinha',
      whatsapp: soloDigitos_(cfg['WhatsApp de contacto']),
      retiro: cfg['Dirección de retiro'] || '',
      horario: cfg['Horario de retiro'] || '',
      pedidoMinimo: num_(cfg['Pedido mínimo']),
      mensaje: cfg['Mensaje al confirmar'] || ''
    },
    productos: productos
  };
}

/* ============ Clientes ============ */

function registro_(b) {
  const nombre = String(b.nombre || '').trim();
  const wa = soloDigitos_(b.whatsapp);
  const email = String(b.email || '').trim();
  const localidad = String(b.localidad || '').trim();
  const clave = String(b.clave || '');
  if (nombre.length < 3) return { ok: false, error: 'Ingresá tu nombre y apellido.' };
  if (wa.length < 8) return { ok: false, error: 'Revisá el número de WhatsApp.' };
  if (clave.length < 4) return { ok: false, error: 'La clave debe tener al menos 4 caracteres.' };

  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const sh = hoja_(HOJA.C);
    const existentes = filas_(HOJA.C);
    if (existentes.some(c => mismoNumero_(c['WhatsApp'], wa)))
      return { ok: false, error: 'Ese WhatsApp ya está registrado. Ingresá con tu clave.' };

    const id = 'C' + ('0000' + (existentes.length + 1)).slice(-4);
    const fila = sh.getLastRow() + 1;
    const datos = [id, new Date(), nombre, wa, email, localidad, b.mas18 ? 'SI' : 'NO', cifrar_(clave), 'SI'];
    sh.getRange(fila, 1, 1, datos.length)
      .setNumberFormats([['@', 'dd/mm/yyyy hh:mm', '@', '@', '@', '@', '@', '@', '@']])
      .setValues([datos]);
    const cliente = { id: id, nombre: nombre, whatsapp: wa, mas18: !!b.mas18 };
    return { ok: true, cliente: cliente, token: token_(id) };
  } finally { lock.releaseLock(); }
}

function ingreso_(b) {
  const wa = soloDigitos_(b.whatsapp);
  const c = filas_(HOJA.C).find(x => mismoNumero_(x['WhatsApp'], wa));
  if (!c || !verificar_(String(b.clave || ''), String(c['Clave (cifrada)'])))
    return { ok: false, error: 'WhatsApp o clave incorrectos.' };
  if (String(c['Activo']).toUpperCase() === 'NO')
    return { ok: false, error: 'Tu cuenta está pausada. Escribinos por WhatsApp.' };
  const cliente = { id: c['ID cliente'], nombre: c['Nombre y apellido'], whatsapp: wa,
                    mas18: String(c['Declara +18']).toUpperCase() === 'SI' };
  return { ok: true, cliente: cliente, token: token_(cliente.id) };
}

function clienteDesdeToken_(tk) {
  const id = String(tk || '').split('.')[0];
  if (!id || token_(id) !== tk) return null;
  const c = filas_(HOJA.C).find(x => String(x['ID cliente']) === id);
  if (!c || String(c['Activo']).toUpperCase() === 'NO') return null;
  return c;
}

/* ============ Pedidos ============ */

function pedido_(b) {
  const c = clienteDesdeToken_(b.token);
  if (!c) return { ok: false, error: 'Tu sesión venció. Volvé a ingresar.', sesion: false };
  const items = (b.items || []).filter(i => num_(i.cant) > 0);
  if (!items.length) return { ok: false, error: 'El pedido está vacío.' };
  const mas18 = String(c['Declara +18']).toUpperCase() === 'SI';
  const cfg = config_();

  const lock = LockService.getScriptLock(); lock.waitLock(30000);
  let numero, total = 0, lineas = [];
  try {
    const shP = hoja_(HOJA.P);
    const datos = shP.getDataRange().getValues();
    const cab = datos[0];
    const k = n => cab.indexOf(n);
    const mapa = {};
    for (let r = 1; r < datos.length; r++) mapa[String(datos[r][k('ID')])] = r;

    const errores = [];
    items.forEach(i => {
      const r = mapa[String(i.id)];
      const f = r ? datos[r] : null;
      if (!f || String(f[k('Publicado')]).toUpperCase() !== 'SI' || num_(f[k('Precio')]) <= 0) {
        errores.push('Un producto ya no está disponible.'); return;
      }
      const nombre = f[k('Producto')] + (limpio_(f[k('Variante')]) ? ' · ' + f[k('Variante')] : '');
      if (String(f[k('Solo +18')]).toUpperCase() === 'SI' && !mas18) {
        errores.push(nombre + ': solo para mayores de 18.'); return;
      }
      const cant = Math.floor(num_(i.cant)), stock = num_(f[k('Stock')]);
      if (cant > stock) {
        errores.push(nombre + (stock > 0 ? ': quedan ' + stock + '.' : ': sin stock.')); return;
      }
      const precio = num_(f[k('Precio')]);
      lineas.push({ r: r, id: String(f[k('ID')]), producto: f[k('Producto')], variante: limpio_(f[k('Variante')]),
                    pres: f[k('Presentación')], cant: cant, precio: precio, sub: cant * precio, stock: stock });
      total += cant * precio;
    });
    if (errores.length) return { ok: false, error: errores.join('\n') };
    const minimo = num_(cfg['Pedido mínimo']);
    if (minimo > 0 && total < minimo)
      return { ok: false, error: 'El pedido mínimo es ' + plata_(minimo) + '.' };

    // descontar stock
    const colStock = k('Stock') + 1;
    lineas.forEach(l => shP.getRange(l.r + 1, colStock).setValue(l.stock - l.cant));

    // número de pedido
    const shO = hoja_(HOJA.O);
    const nums = shO.getLastRow() > 1
      ? shO.getRange(2, 1, shO.getLastRow() - 1, 1).getValues().map(v => parseInt(String(v[0]).replace(/\D/g, ''), 10) || 0)
      : [];
    numero = 'LF-' + ('0000' + ((nums.length ? Math.max.apply(null, nums) : 0) + 1)).slice(-4);

    const fila = [numero, new Date(), c['ID cliente'], c['Nombre y apellido'], soloDigitos_(c['WhatsApp']),
                  lineas.reduce((s, l) => s + l.cant, 0), total, 'Nuevo', 'Pendiente', '',
                  String(b.obs || '').slice(0, 500), ''];
    const fO = shO.getLastRow() + 1;
    shO.getRange(fO, 1, 1, fila.length)
      .setNumberFormats([['@', 'dd/mm/yyyy hh:mm', '@', '@', '@', '0', '#,##0.00', '@', '@', 'dd/mm/yyyy', '@', '@']])
      .setValues([fila]);

    const shD = hoja_(HOJA.D);
    const det = lineas.map(l => [numero, l.id, l.producto, l.variante, l.pres, l.cant, l.precio, l.sub]);
    shD.getRange(shD.getLastRow() + 1, 1, det.length, 8).setValues(det);
    SpreadsheetApp.flush();
  } finally { lock.releaseLock(); }

  try { alertaMail_(numero); } catch (err) { console.error('Alerta mail: ' + err.message); }

  return { ok: true, numero: numero, total: total,
           mensaje: cfg['Mensaje al confirmar'] || '', whatsapp: soloDigitos_(cfg['WhatsApp de contacto']) };
}

function misPedidos_(b) {
  const c = clienteDesdeToken_(b.token);
  if (!c) return { ok: false, error: 'Tu sesión venció. Volvé a ingresar.', sesion: false };
  const lista = filas_(HOJA.O)
    .filter(p => String(p['ID cliente']) === String(c['ID cliente']))
    .map(p => ({ numero: p['Nº pedido'], fecha: fecha_(p['Fecha']), total: num_(p['Total']),
                 estado: p['Estado'], items: num_(p['Ítems']) }))
    .reverse().slice(0, 20);
  return { ok: true, pedidos: lista };
}

/* ============ Alerta por mail + PDF ============ */

function alertaMail_(numero) {
  const cfg = config_();
  const destinos = String(cfg['Mails para alertas'] || '').split(/[,;\s]+/).filter(m => m.indexOf('@') > 0);
  if (!destinos.length) return;
  const p = datosPedido_(numero);
  const pdf = pdfPedido_(p);
  const filas = p.items.map(i =>
    '<tr><td style="padding:6px 8px;border-bottom:1px solid #eee">' + esc_(i.producto) +
    (i.variante ? ' <span style="color:#777">· ' + esc_(i.variante) + '</span>' : '') +
    ' <span style="color:#777">' + esc_(i.pres) + '</span></td>' +
    '<td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:center">' + i.cant + '</td>' +
    '<td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right">' + plata_(i.sub) + '</td></tr>').join('');
  const html =
    '<div style="font-family:Arial,sans-serif;color:#0B3B4F;max-width:560px">' +
    '<h2 style="color:#F47B20;margin:0 0 4px">Nuevo pedido ' + numero + '</h2>' +
    '<p style="margin:0 0 12px">' + esc_(p.cliente) + ' · WhatsApp <a href="https://wa.me/' + p.whatsapp + '">+' + p.whatsapp + '</a><br>' + p.fecha + '</p>' +
    '<table style="border-collapse:collapse;width:100%;font-size:14px">' + filas +
    '<tr><td style="padding:8px;font-weight:bold">Total</td><td></td><td style="padding:8px;text-align:right;font-weight:bold">' + plata_(p.total) + '</td></tr></table>' +
    (p.obs ? '<p style="margin-top:12px"><b>Observaciones:</b> ' + esc_(p.obs) + '</p>' : '') +
    '<p style="color:#777;font-size:12px;margin-top:16px">Va adjunto el PDF del pedido.</p></div>';
  MailApp.sendEmail({
    to: destinos.join(','), name: cfg['Nombre del negocio'] || 'La Ferinha',
    subject: 'Nuevo pedido ' + numero + ' · ' + p.cliente + ' · ' + plata_(p.total),
    htmlBody: html, attachments: [pdf]
  });
}

function datosPedido_(numero) {
  const o = filas_(HOJA.O).find(x => String(x['Nº pedido']) === String(numero));
  if (!o) throw new Error('No encontré el pedido ' + numero);
  const items = filas_(HOJA.D).filter(d => String(d['Nº pedido']) === String(numero)).map(d => ({
    producto: d['Producto'], variante: limpio_(d['Variante']), pres: d['Presentación'],
    cant: num_(d['Cantidad']), precio: num_(d['Precio unitario']), sub: num_(d['Subtotal'])
  }));
  return { numero: numero, fecha: fecha_(o['Fecha']), cliente: o['Nombre y apellido'] || o['Cliente'],
           whatsapp: soloDigitos_(o['WhatsApp']), total: num_(o['Total']), estado: o['Estado'],
           obs: o['Observaciones del cliente'] || '', items: items };
}

function pdfPedido_(p) {
  const cfg = config_();
  let logo = '';
  const url = String(cfg['URL de la página'] || '').trim();
  if (url) {
    try {
      const r = UrlFetchApp.fetch(url.replace(/\/?$/, '/') + 'img/logo-360.png', { muteHttpExceptions: true });
      if (r.getResponseCode() === 200)
        logo = '<img src="data:image/png;base64,' + Utilities.base64Encode(r.getContent()) + '" style="height:90px">';
    } catch (e) {}
  }
  const filas = p.items.map((i, n) =>
    '<tr style="background:' + (n % 2 ? '#FFF7EE' : '#fff') + '">' +
    '<td>' + esc_(i.producto) + (i.variante ? '<br><small>' + esc_(i.variante) + '</small>' : '') + '</td>' +
    '<td>' + esc_(i.pres) + '</td><td class="c">' + i.cant + '</td>' +
    '<td class="r">' + plata_(i.precio) + '</td><td class="r">' + plata_(i.sub) + '</td></tr>').join('');
  const retiro = [cfg['Dirección de retiro'], cfg['Horario de retiro']].filter(String).join(' · ');
  const html =
    '<html><head><style>' +
    'body{font-family:Arial,sans-serif;color:#0B3B4F;font-size:12px;margin:28px}' +
    '.top{display:flex;justify-content:space-between;align-items:center;border-bottom:4px solid #F47B20;padding-bottom:10px}' +
    'h1{color:#F47B20;font-size:22px;margin:0}table{width:100%;border-collapse:collapse;margin-top:16px}' +
    'th{background:#0B3B4F;color:#fff;text-align:left;padding:7px;font-size:11px}td{padding:7px;border-bottom:1px solid #eee}' +
    '.c{text-align:center}.r{text-align:right}.tot td{font-weight:bold;font-size:14px;border-top:2px solid #0B3B4F}' +
    '.box{margin-top:14px;background:#F3FAF4;border-left:4px solid #4CAF50;padding:8px 10px}' +
    '</style></head><body>' +
    '<div class="top"><div>' + logo + '</div><div style="text-align:right"><h1>Pedido ' + p.numero + '</h1>' +
    '<div>' + p.fecha + '</div><div>Estado: ' + esc_(p.estado) + '</div></div></div>' +
    '<p style="margin-top:12px"><b>Cliente:</b> ' + esc_(p.cliente) + ' &nbsp;·&nbsp; <b>WhatsApp:</b> +' + p.whatsapp + '</p>' +
    '<table><tr><th>Producto</th><th>Presentación</th><th class="c">Cant.</th><th class="r">Precio</th><th class="r">Subtotal</th></tr>' +
    filas + '<tr class="tot"><td colspan="4">Total</td><td class="r">' + plata_(p.total) + '</td></tr></table>' +
    (p.obs ? '<div class="box"><b>Observaciones:</b> ' + esc_(p.obs) + '</div>' : '') +
    (retiro ? '<div class="box"><b>Retiro:</b> ' + esc_(retiro) + '</div>' : '') +
    '</body></html>';
  return Utilities.newBlob(html, 'text/html', p.numero + '.html').getAs('application/pdf').setName('Pedido ' + p.numero + '.pdf');
}

/* ============ Menú de la planilla ============ */

function onOpen() {
  SpreadsheetApp.getUi().createMenu('La Ferinha')
    .addItem('Exportar pedido seleccionado a PDF', 'exportarPedidoPDF')
    .addItem('Probar alerta por mail', 'probarAlerta')
    .addToUi();
}

function exportarPedidoPDF() {
  const ui = SpreadsheetApp.getUi();
  const sh = SpreadsheetApp.getActiveSheet();
  if (sh.getName() !== HOJA.O && sh.getName() !== HOJA.D) {
    ui.alert('Parate en una fila de la hoja Pedidos y volvé a elegir la opción.'); return;
  }
  const fila = sh.getActiveRange().getRow();
  const numero = fila > 1 ? String(sh.getRange(fila, 1).getValue()) : '';
  if (!numero) { ui.alert('Esa fila no tiene un número de pedido.'); return; }
  const pdf = pdfPedido_(datosPedido_(numero));
  const carpetas = DriveApp.getFoldersByName(CARPETA_PDF);
  const carpeta = carpetas.hasNext() ? carpetas.next() : DriveApp.createFolder(CARPETA_PDF);
  const archivo = carpeta.createFile(pdf);
  const html = HtmlService.createHtmlOutput(
    '<div style="font-family:Arial;padding:8px">PDF guardado en tu Drive, carpeta <b>' + CARPETA_PDF + '</b>.<br><br>' +
    '<a href="' + archivo.getUrl() + '" target="_blank" style="background:#F47B20;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Abrir PDF</a></div>'
  ).setWidth(360).setHeight(140);
  ui.showModalDialog(html, 'Pedido ' + numero);
}

function probarAlerta() {
  const cfg = config_();
  const destinos = String(cfg['Mails para alertas'] || '').trim();
  const ui = SpreadsheetApp.getUi();
  if (!destinos) { ui.alert('Cargá los mails en Config → "Mails para alertas".'); return; }
  MailApp.sendEmail(destinos.split(/[,;\s]+/).join(','), 'Prueba de alertas · ' + (cfg['Nombre del negocio'] || 'La Ferinha'),
    'Las alertas de pedidos nuevos están funcionando.');
  ui.alert('Mail de prueba enviado a: ' + destinos);
}

/* Devuelve el stock cuando un pedido pasa a "Cancelado" (una sola vez por pedido). */
function onEdit(e) {
  try {
    const sh = e.range.getSheet();
    if (sh.getName() !== HOJA.O || e.range.getNumRows() !== 1 || e.range.getRow() < 2) return;
    const cab = sh.getRange(1, 1, 1, sh.getLastColumn()).getValues()[0];
    if (e.range.getColumn() !== cab.indexOf('Estado') + 1 || e.value !== 'Cancelado') return;
    const numero = String(sh.getRange(e.range.getRow(), 1).getValue());
    const props = PropertiesService.getScriptProperties();
    if (props.getProperty('devuelto_' + numero)) return;
    const shP = hoja_(HOJA.P), datos = shP.getDataRange().getValues(), cp = datos[0];
    const iId = cp.indexOf('ID'), iSt = cp.indexOf('Stock');
    filas_(HOJA.D).filter(d => String(d['Nº pedido']) === numero).forEach(d => {
      for (let r = 1; r < datos.length; r++) if (String(datos[r][iId]) === String(d['ID producto'])) {
        datos[r][iSt] = num_(datos[r][iSt]) + num_(d['Cantidad']);
        shP.getRange(r + 1, iSt + 1).setValue(datos[r][iSt]);
      }
    });
    props.setProperty('devuelto_' + numero, '1');
    const notas = cab.indexOf('Notas internas') + 1;
    if (notas) {
      const c = sh.getRange(e.range.getRow(), notas);
      c.setValue((c.getValue() ? c.getValue() + ' · ' : '') + 'Stock devuelto ' + fecha_(new Date()));
    }
  } catch (err) { console.error(err); }
}

/* ============ Utilidades ============ */

function hoja_(n) { const s = SpreadsheetApp.getActive().getSheetByName(n); if (!s) throw new Error('Falta la hoja ' + n); return s; }
function filas_(n) {
  const v = hoja_(n).getDataRange().getValues(); const cab = v.shift();
  return v.filter(f => String(f[0]).trim() !== '').map(f => { const o = {}; cab.forEach((c, i) => o[String(c).trim()] = f[i]); return o; });
}
function config_() {
  const o = {}; hoja_(HOJA.G).getDataRange().getValues().slice(1).forEach(f => { if (f[0]) o[String(f[0]).trim()] = f[1]; }); return o;
}
function num_(v) { if (typeof v === 'number') return v; const n = parseFloat(String(v || '').replace(/\./g, '').replace(',', '.')); return isNaN(n) ? 0 : n; }
function soloDigitos_(v) { return String(v || '').replace(/\D/g, ''); }
/* Compara los últimos 10 dígitos: 3764 123456 = +54 9 3764 123456 */
function mismoNumero_(a, b) { return soloDigitos_(a).slice(-10) === soloDigitos_(b).slice(-10); }
function limpio_(v) { const s = String(v || '').trim(); return s === '—' || s === '-' ? '' : s; }
function fecha_(d) { return d instanceof Date ? Utilities.formatDate(d, ZONA, 'dd/MM/yyyy HH:mm') : String(d || ''); }
function plata_(n) {
  const dec = Math.round(n * 100) % 100 !== 0;
  const p = (dec ? n.toFixed(2) : Math.round(n).toString()).split('.');
  return '$ ' + p[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (dec ? ',' + p[1] : '');
}
function esc_(s) { return String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
function json_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }

function secreto_() {
  const p = PropertiesService.getScriptProperties();
  let s = p.getProperty('SECRETO');
  if (!s) { s = Utilities.getUuid() + Utilities.getUuid(); p.setProperty('SECRETO', s); }
  return s;
}
function hex_(bytes) { return bytes.map(b => ('0' + (b & 255).toString(16)).slice(-2)).join(''); }
function cifrar_(clave) {
  const sal = Utilities.getUuid().replace(/-/g, '').slice(0, 16);
  return sal + ':' + hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sal + clave + secreto_()));
}
function verificar_(clave, guardada) {
  const partes = guardada.split(':'); if (partes.length !== 2) return false;
  return hex_(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, partes[0] + clave + secreto_())) === partes[1];
}
function token_(id) {
  return id + '.' + Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature(String(id), secreto_())).replace(/=+$/, '');
}

/* Ejecutar UNA vez desde el editor para dar permisos (mail, Drive). */
function autorizar() {
  config_(); secreto_();
  DriveApp.getRootFolder(); MailApp.getRemainingDailyQuota();
  try { UrlFetchApp.fetch('https://www.google.com', { muteHttpExceptions: true }); } catch (e) {}
  Logger.log('Listo. Mails disponibles hoy: ' + MailApp.getRemainingDailyQuota());
}
