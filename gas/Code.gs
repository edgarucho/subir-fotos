/**
 * Recibe fotos de clientes directo en Google Drive, en calidad original.
 * Cada pedido tiene su link, con limite de fotos segun el paquete.
 */
var PAGINA = 'https://subetusfotos.web.app/';
var ORIGEN = 'https://subetusfotos.web.app';
var CARPETA_RAIZ = 'Pedidos Mercado Libre';
var MAX_BYTES = 80 * 1024 * 1024;
var MAX_LOTE = 10;
var DIAS_HISTORIAL = 180;

/* ---------- entrada web ---------- */

function doGet() {
  if (!esDueno_()) {
    return HtmlService.createHtmlOutput('<p style="font-family:sans-serif;padding:24px">Esta página es solo para el administrador.</p>')
      .setTitle('Panel');
  }
  return HtmlService.createHtmlOutputFromFile('Panel')
    .setTitle('Pedidos de fotos')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function doPost(e) {
  var r;
  try {
    var q = JSON.parse(e.postData.contents);
    var acciones = { info: info_, sesiones: sesiones_, quitar: quitar_, fin: fin_ };
    if (!acciones.hasOwnProperty(q.a)) throw new Error('accion');
    var p = leer_(q.t);
    r = p ? acciones[q.a](p, q) : { ok: false, error: 'no_existe' };
  } catch (err) {
    console.error(err && err.stack || err);
    r = { ok: false, error: 'temporal' };
  }
  return ContentService.createTextOutput(JSON.stringify(r)).setMimeType(ContentService.MimeType.JSON);
}

/* ---------- acciones del cliente ---------- */

function info_(p) {
  var base = { ok: true, estado: p.s === 'abierto' ? 'abierto' : 'cerrado', limite: p.l, formato: p.f, venta: String(p.v).slice(-4), nombre: primerNombre_(p.n) };
  if (p.s !== 'abierto') { base.total = p.c; return base; }
  base.subidas = lista_(p.d).map(function (f) {
    var a = f.appProperties || {};
    return { fp: a.fp || '', n: Number(a.n) || 0 };
  });
  return base;
}

function sesiones_(p, q) {
  if (p.s !== 'abierto') return { ok: false, error: 'cerrado' };
  var pedidas = (q.fotos || []).slice(0, MAX_LOTE);
  var hay = {};
  var total = 0;
  lista_(p.d).forEach(function (f) { var k = (f.appProperties || {}).fp || f.id; if (!hay[k]) total++; hay[k] = true; });
  var libres = p.l - total;
  var token = ScriptApp.getOAuthToken();
  var reqs = [], donde = [], res = [];

  pedidas.forEach(function (f, i) {
    var fp = String(f.fp || '').replace(/[^a-z0-9-]/gi, '').slice(0, 60);
    var n = Math.floor(Number(f.n));
    var tipo = /^image\/[a-z0-9.+-]+$/i.test(f.tipo || '') ? f.tipo : 'image/jpeg';
    var bytes = Number(f.bytes);
    if (hay[fp]) { res[i] = { ya: true }; return; }
    if (!fp || !(n >= 1 && n <= p.l) || !(bytes > 0 && bytes <= MAX_BYTES)) { res[i] = { error: 'foto' }; return; }
    if (libres <= 0) { res[i] = { error: 'lleno' }; return; }
    libres--;
    donde.push(i);
    reqs.push({
      url: 'https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&fields=id,size',
      method: 'post',
      contentType: 'application/json; charset=UTF-8',
      headers: {
        Authorization: 'Bearer ' + token,
        Origin: ORIGEN,
        'X-Upload-Content-Type': tipo,
        'X-Upload-Content-Length': String(bytes)
      },
      payload: JSON.stringify({
        name: ('00' + n).slice(-3) + '_' + limpio_(f.nombre || 'foto.jpg', 80),
        parents: [p.d],
        appProperties: { fp: fp, n: String(n) }
      }),
      muteHttpExceptions: true
    });
  });

  if (reqs.length) {
    UrlFetchApp.fetchAll(reqs).forEach(function (resp, k) {
      var h = resp.getHeaders();
      var uri = h.Location || h.location;
      if (resp.getResponseCode() === 200 && uri) {
        res[donde[k]] = { uri: uri };
      } else {
        console.warn('sesion ' + resp.getResponseCode() + ' ' + resp.getContentText().slice(0, 300));
        res[donde[k]] = { error: 'temporal' };
      }
    });
  }
  return { ok: true, sesiones: res };
}

function quitar_(p, q) {
  if (p.s !== 'abierto') return { ok: false, error: 'cerrado' };
  lista_(p.d).forEach(function (f) {
    if (q.fp && (f.appProperties || {}).fp === q.fp) drive_('patch', 'files/' + f.id, { trashed: true });
  });
  return { ok: true };
}

function fin_(p, q) {
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    p = leer_(p.t);
    if (p.s !== 'abierto') return { ok: true, total: p.c };
    var fotos = lista_(p.d).sort(function (a, b) { return a.createdTime < b.createdTime ? -1 : 1; });
    if (!fotos.length) return { ok: false, error: 'vacio' };

    // La misma foto subida dos veces (por un reintento) cuenta una sola vez; lo que pase del paquete se aparta, no se borra.
    var vistas = {}, buenas = 0, sobran = [];
    fotos.forEach(function (f) {
      var fp = (f.appProperties || {}).fp || f.id;
      if (vistas[fp] || buenas >= p.l) sobran.push(f); else { vistas[fp] = true; buenas++; }
    });
    if (sobran.length) {
      var extra = carpeta_('Sobrantes', p.d);
      sobran.forEach(function (f) {
        drive_('patch', 'files/' + f.id + '?addParents=' + extra + '&removeParents=' + p.d, {});
      });
    }
    p.c = buenas;
    p.o = String(q.notas || '').slice(0, 600);
    p.s = 'cerrado';
    p.fin = Date.now();
    guardar_(p);
    drive_('patch', 'files/' + p.d, { name: 'LISTO - ' + nombreCarpeta_(p), description: p.o });
    return { ok: true, total: buenas };
  } finally {
    lock.releaseLock();
  }
}

/* ---------- panel (solo el dueño) ---------- */

function panelListar() {
  soloDueno_();
  var todo = PropertiesService.getScriptProperties().getProperties();
  return Object.keys(todo).filter(function (k) { return k.indexOf('P_') === 0; })
    .map(function (k) { return vista_(JSON.parse(todo[k])); })
    .sort(function (a, b) { return b.creado - a.creado; });
}

function panelCrear(d) {
  soloDueno_();
  var venta = String(d.venta || '').replace(/\D/g, '');
  var limite = Math.floor(Number(d.limite));
  if (venta.length < 6) throw new Error('Revisa el número de venta.');
  if (!(limite >= 1 && limite <= 999)) throw new Error('Revisa la cantidad de fotos.');
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    limpiarHistorial_();
    var igual = panelListar().filter(function (x) { return x.venta === venta; })[0];
    if (igual && !d.otra) return { repetido: true, pedido: igual };
    var p = {
      t: clave_(d.nombre),
      v: venta, n: limpio_(String(d.nombre || '').slice(0, 40), 40), f: limpio_(d.formato || '', 40),
      l: limite, s: 'abierto', c: 0, cr: Date.now()
    };
    p.d = carpeta_(nombreCarpeta_(p), raiz_());
    guardar_(p);
    return { pedido: vista_(p) };
  } finally {
    lock.releaseLock();
  }
}

function panelContar(t) {
  soloDueno_();
  var p = leer_(t);
  return p.s === 'abierto' ? lista_(p.d).length : p.c;
}

function panelEstado(t, abrir) {
  soloDueno_();
  var p = leer_(t);
  if (p.s === 'entregado') throw new Error('Este pedido ya se entregó y sus fotos se eliminaron.');
  p.s = abrir ? 'abierto' : 'cerrado';
  p.c = lista_(p.d).length;
  guardar_(p);
  drive_('patch', 'files/' + p.d, { name: (abrir ? '' : 'LISTO - ') + nombreCarpeta_(p) });
  return vista_(p);
}

/** Entregado: elimina la carpeta con todas sus fotos (va a la papelera de Drive) y apaga el link. El renglon queda como historial. */
function panelEntregar(t) {
  soloDueno_();
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    var p = leer_(t);
    if (p.s === 'entregado') return vista_(p);
    if (p.s === 'abierto') p.c = lista_(p.d).length;
    try {
      drive_('patch', 'files/' + p.d, { trashed: true });
    } catch (e) {
      if (!/^Drive 404/.test(e.message)) throw new Error('No se pudo eliminar la carpeta en Drive. No cambió nada; intenta otra vez.');
    }
    p.s = 'entregado';
    p.ent = Date.now();
    guardar_(p);
    return vista_(p);
  } finally {
    lock.releaseLock();
  }
}

/** Quita del historial un pedido ya entregado. */
function panelOlvidar(t) {
  soloDueno_();
  if (leer_(t).s !== 'entregado') throw new Error('Primero marca el pedido como entregado.');
  PropertiesService.getScriptProperties().deleteProperty('P_' + t);
  return true;
}

/* ---------- internos ---------- */

function vista_(p) {
  return {
    t: p.t, venta: p.v, nombre: p.n, formato: p.f, limite: p.l, estado: p.s, total: p.c,
    notas: p.o || '', creado: p.cr, fin: p.fin || 0, entregado: p.ent || 0,
    link: PAGINA + p.t, carpeta: 'https://drive.google.com/drive/folders/' + p.d
  };
}

function nombreCarpeta_(p) {
  return [p.v, p.f, p.l + ' fotos', p.n].filter(String).join(' - ');
}

function leer_(t) {
  if (!/^[a-z0-9-]{10,40}$/.test(t || '')) return null;
  var s = PropertiesService.getScriptProperties().getProperty('P_' + t);
  return s ? JSON.parse(s) : null;
}

/** Link legible: nombre del cliente y 10 caracteres al azar, sin letras que se confundan. */
function clave_(nombre) {
  var abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  var azar = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Utilities.getUuid())
    .slice(0, 10).map(function (b) { return abc[(b + 256) % abc.length]; }).join('');
  var quien = primerNombre_(nombre).normalize('NFD').replace(/[^a-zA-Z]/g, '').toLowerCase().slice(0, 14);
  return (quien || 'pedido') + '-' + azar;
}

function primerNombre_(n) { return String(n || '').trim().split(/\s+/)[0]; }

function limpiarHistorial_() {
  var tope = Date.now() - DIAS_HISTORIAL * 86400000;
  panelListar().forEach(function (x) { if (x.estado === 'entregado' && x.entregado < tope) panelOlvidar(x.t); });
}

function guardar_(p) {
  PropertiesService.getScriptProperties().setProperty('P_' + p.t, JSON.stringify(p));
}

function limpio_(s, max) {
  return String(s).replace(/[\\\/:*?"<>|\x00-\x1f]/g, '').trim().slice(-max);
}

function esDueno_() {
  var yo = Session.getEffectiveUser().getEmail();
  return !!yo && Session.getActiveUser().getEmail() === yo;
}

function soloDueno_() {
  if (!esDueno_()) throw new Error('No autorizado');
}

function raiz_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('RAIZ');
  if (!id) { id = carpeta_(CARPETA_RAIZ, null); props.setProperty('RAIZ', id); }
  return id;
}

function carpeta_(nombre, padre) {
  var m = { name: nombre, mimeType: 'application/vnd.google-apps.folder' };
  if (padre) m.parents = [padre];
  return drive_('post', 'files?fields=id', m).id;
}

function lista_(carpeta) {
  var out = [], pag = '';
  do {
    var r = drive_('get', 'files?pageSize=1000&fields=nextPageToken,files(id,name,createdTime,appProperties)&q=' +
      encodeURIComponent("'" + carpeta + "' in parents and trashed=false and mimeType!='application/vnd.google-apps.folder'") +
      (pag ? '&pageToken=' + encodeURIComponent(pag) : ''));
    out = out.concat(r.files || []);
    pag = r.nextPageToken || '';
  } while (pag);
  return out;
}

function drive_(metodo, ruta, cuerpo) {
  var ultimo;
  for (var i = 0; i < 4; i++) {
    var o = { method: metodo, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true };
    if (cuerpo) { o.contentType = 'application/json'; o.payload = JSON.stringify(cuerpo); }
    var r = UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/' + ruta, o);
    var c = r.getResponseCode();
    if (c >= 200 && c < 300) return JSON.parse(r.getContentText() || '{}');
    ultimo = c + ' ' + r.getContentText().slice(0, 300);
    if (c !== 403 && c !== 429 && c < 500) break;
    Utilities.sleep(400 * Math.pow(2, i));
  }
  throw new Error('Drive ' + ultimo);
}

/** Se ejecuta una vez desde el editor para dar permiso y crear la carpeta. */
function instalar() {
  console.log('Carpeta: https://drive.google.com/drive/folders/' + raiz_());
}
