"""Pruebas de la página con navegador real (celular simulado) contra servidor.js."""
import glob, hashlib, json, os, random, subprocess, sys, time, urllib.request
from playwright.sync_api import sync_playwright

AQUI = os.path.dirname(os.path.abspath(__file__))
FOTOS = '/home/claude/subir/fotos_prueba'
PUERTO = 8123
B = f'http://localhost:{PUERTO}'


def fabricar(n):
    import cv2, numpy as np
    os.makedirs(FOTOS, exist_ok=True)
    base = (np.random.default_rng(1).random((3000, 4000, 3)) * 60).astype('uint8')
    for i in range(len(glob.glob(FOTOS + '/*.jpg')), n):
        im = cv2.add(base, tuple(int(x) for x in np.random.default_rng(i).integers(20, 190, 3)) + (0,))
        cv2.putText(im, str(i), (900, 1800), 0, 30, (255, 255, 255), 60)
        cv2.imwrite(f'{FOTOS}/IMG_{i:04d}.jpg', im, [cv2.IMWRITE_JPEG_QUALITY, 55 + i % 20])
    return sorted(glob.glob(FOTOS + '/*.jpg'))[:n]


def ver(t):
    return json.load(urllib.request.urlopen(f'{B}/ver?t={t}'))


def correr(nombre, limite, elegir, falla, pw, cortes=False, recargar=False):
    srv = subprocess.Popen(['node', AQUI + '/servidor.js', str(PUERTO), str(falla), '80', '900' if recargar else '0'], stdout=subprocess.PIPE)
    srv.stdout.readline()
    t = 'laura-' + hashlib.md5(nombre.encode()).hexdigest()[:10]
    urllib.request.urlopen(f'{B}/nuevo?t={t}&l={limite}')
    nav = pw.chromium.launch()
    ctx = nav.new_context(**pw.devices['Pixel 7'])
    pag = ctx.new_page()
    errores = []
    pag.on('pageerror', lambda e: errores.append(str(e)))
    pag.on('dialog', lambda d: d.accept())
    ini = time.time()
    try:
        pag.goto(f'{B}/{t}')
        pag.wait_for_selector('#pedido:not([hidden])', timeout=60000)
        for k in range(0, len(elegir), 100):  # el selector de Android entrega máximo 100 por vez
            pag.set_input_files('#selector', elegir[k:k + 100])
            pag.wait_for_function("document.getElementById('elegir').textContent==='Agregar más fotos'", timeout=120000)
        elegidas = int(pag.inner_text('#cuenta'))
        pag.screenshot(path=f'/tmp/{nombre}_1.png')
        pag.click('#accion')
        pag.wait_for_timeout(1500)
        pag.screenshot(path=f'/tmp/{nombre}_2.png')
        if cortes:
            for _ in range(2):
                ctx.set_offline(True); pag.wait_for_timeout(2500)
                pag.screenshot(path=f'/tmp/{nombre}_sinred.png')
                ctx.set_offline(False); pag.wait_for_timeout(2500)
        if recargar:
            while len(ver(t)['archivos']) < limite // 3: pag.wait_for_timeout(200)
            pag.goto(f'{B}/{t}')
            pag.wait_for_selector('#pedido:not([hidden])', timeout=60000)
            ya = int(pag.inner_text('#cuenta'))
            pag.set_input_files('#selector', elegir)
            pag.wait_for_function("document.getElementById('elegir').textContent==='Agregar más fotos'", timeout=120000)
            print('   al volver ya tenía', ya, '| aviso:', pag.inner_text('#mensaje'))
            pag.click('#accion')
        pag.wait_for_function("!document.getElementById('accion').hidden && document.getElementById('accion').textContent==='Terminar pedido'", timeout=200000)
        sub = time.time() - ini
        pag.click('#accion'); pag.fill('#notas', 'la foto 3 va dos veces')
        pag.screenshot(path=f'/tmp/{nombre}_3.png')
        pag.click('#finalSi')
        pag.wait_for_selector('#gracias:not([hidden])', timeout=90000)
        pag.reload(); pag.wait_for_selector('#gracias:not([hidden])', timeout=60000)
        pag.screenshot(path=f'/tmp/{nombre}_4.png')
        r = ver(t)
        md5 = {hashlib.md5(open(f, 'rb').read()).hexdigest() for f in elegir}
        unicas = {a['fp'] for a in r['archivos']}
        ok = (len(unicas) == min(limite, len(elegir)) == r['c'] and r['s'] == 'cerrado' and all(a['md5'] in md5 for a in r['archivos'])
              and len({a['n'] for a in r['archivos']}) == len(unicas) and not errores)
        print('OK   ' if ok else 'FALLA', nombre, f"| elegidas {elegidas} guardadas {len(unicas)} repetidas {len(r['archivos']) - len(unicas)} | {sub:.0f}s | fallas provocadas {r['fallas']} | errores js {errores}")
        return ok
    except Exception as e:
        pag.screenshot(path=f'/tmp/{nombre}_error.png')
        print('FALLA', nombre, str(e)[:300], errores, '| en servidor', len(ver(t)['archivos']))
        return False
    finally:
        nav.close(); srv.kill(); srv.wait()


if __name__ == '__main__':
    random.seed(7)
    f = fabricar(510)
    print('peso medio MB', round(sum(map(os.path.getsize, f)) / len(f) / 1e6, 2))
    with sync_playwright() as pw:
        casos = [('normal25', 25, f[:25], 0, {}), ('sobran50', 50, f[:62], 0, {}), ('mala_red50', 50, f[:50], .25, {'cortes': True}),
                 ('recarga60', 60, f[:60], .05, {'recargar': True}), ('grande500', 500, f[:500], .05, {})]
        quiero = sys.argv[1:]
        res = [correr(n, l, e, x, pw, **k) for n, l, e, x, k in casos if not quiero or n in quiero]
    sys.exit(0 if all(res) else 1)
