/** Publica publico/index.html de GitHub en https://subetusfotos.web.app. Solo toca ese sitio. */
var SITIO = 'sites/subetusfotos';
var PROYECTO = 'invitaciones-foto-graciela';
var ORIGEN = 'https://raw.githubusercontent.com/edgarucho/subir-fotos/main/publico/index.html';

function publicar() {
  var html = UrlFetchApp.fetch(ORIGEN).getContentText('UTF-8');
  if (html.indexOf('macros/s/AKfy') < 0) throw new Error('La página no viene completa; no se publicó nada.');
  var gz = Utilities.gzip(Utilities.newBlob(html, 'text/html', 'index.html')).getBytes();
  var sha = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, gz)
    .map(function (b) { return ('0' + (b & 255).toString(16)).slice(-2); }).join('');

  var v = api_('post', SITIO + '/versions', { config: {
    rewrites: [{ glob: '**', path: '/index.html' }],
    headers: [{ glob: '**', headers: { 'Cache-Control': 'no-cache', 'X-Robots-Tag': 'noindex', 'X-Frame-Options': 'DENY' } }]
  } }).name;
  var p = api_('post', v + ':populateFiles', { files: { '/index.html': sha } });
  if ((p.uploadRequiredHashes || []).length) pedir_(p.uploadUrl + '/' + sha, 'post', 'application/octet-stream', gz);
  api_('patch', v + '?update_mask=status', { status: 'FINALIZED' });
  api_('post', SITIO + '/releases?versionName=' + v, {});
  console.log('Publicada en https://subetusfotos.web.app');
}

function api_(metodo, ruta, cuerpo) {
  return JSON.parse(pedir_('https://firebasehosting.googleapis.com/v1beta1/' + ruta, metodo, 'application/json', JSON.stringify(cuerpo)));
}

function pedir_(url, metodo, tipo, cuerpo) {
  var r = UrlFetchApp.fetch(url, { method: metodo, contentType: tipo, payload: cuerpo, muteHttpExceptions: true,
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'x-goog-user-project': PROYECTO } });
  if (r.getResponseCode() >= 300) throw new Error(r.getResponseCode() + ' ' + r.getContentText().slice(0, 500));
  return r.getContentText();
}
