# Fotos lifestyle para la tienda: toma las elegidas de editadas/ (privada), las achica,
# les saca los datos de la cámara y arma web/data/lifestyle.js.
# Uso: python disenos/lifestyle/preparar.py
import glob, json, os
from PIL import Image, ImageOps, ImageStat

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
SALIDA = os.path.join(RAIZ, 'web', 'assets', 'img', 'lifestyle')
# (carpeta en editadas/, id del producto, {color: [números de foto, en orden]})
ELEGIDAS = [
    ('Altitude Topo', 'polera-twh-recovery', {'negro': [8206, 8251, 8263, 8195]}),
    ('White Hilux Script', 'polera-twh-4x4-rally-team-algodon', {'negro': [8407, 8425, 8404, 8406, 8408]}),
    ('Race Shop', 'polera-mud-terrain-twh-algodon', {'negro': [8367, 8393, 8360, 8390]}),
    ('TWH Motor Club', 'polera-twh-aired-down', {'negro': [8463, 8472, 8447, 8490]}),
    ('Warp', 'polera-twh', {'negro': [8163, 8173, 8192, 8145]}),
    ('Sunset', 'polera-twh-cruz-white-hilux-algodon', {'negro': [8311, 8303, 8302, 8304, 8299]}),
    ('Básica White Hilux Script', 'polera-basica-twh-logo-pecho', {'negro': [8356, 8358, 8183], 'blanco': [8236, 8281, 8294]}),
    ('Básica Escudo 4x4 Team', 'polera-basica-sello-off-road-supply', {'negro': [8350, 8351, 8277], 'blanco': [8340, 8344]}),
    # TWH Spec: fotos de la sesión con el logo de la Spec puesto encima (pecho: Horizonte; espalda: TWH Spec), 2026-12-23
    ('TWH Spec', 'polera-low-range-club-4wd', {'negro': [8228, 8488, 8130, 8274]}),
    ('Básica 4WD Race Dept', 'polera-basica-the-white-hilux-cl-shop', {'negro': [8129, 8132, 8229], 'blanco': [8329, 8322, 8333, 8326]}),
]
# Las que pasan por la franja del inicio, en orden
PORTADA = [8206, 8407, 8463, 8367, 8236, 8163, 8311, 8472, 8251, 8350, 8425, 8303, 8393, 8340, 8277, 8333, 8408, 8299, 8228]
# Fotos donde sale la modelo mujer (muestran su estatura y talla) y fotos donde salen los dos
MUJER = [8356, 8358, 8183, 8329, 8322, 8326, 8333, 8277]  # 8277: ella con la Básica Escudo negra (al lado el del casco)
AMBOS = [8490, 8488]
# El del casco (polera blanca, en moto) es otra persona: sin medidas hasta tenerlas. En todas las demás sale el modelo hombre.
SIN_MEDIDAS = [8236, 8281, 8294]
# Acercamientos: recorte (izquierda, arriba, derecha, abajo) en proporción de la foto
RECORTE = {8358: (.10, .30, .80, .883), 8281: (.25, .08, .95, .663)}
# Primeros planos de la polera blanca tomados a la sombra (salían lilas): se corrige la luz con un trozo liso de la tela
BLANCO = {8281: (.45, .45, .6, .55), 8344: (.15, .5, .3, .65)}


def corregir(im, caja):
    w, h = im.size
    medio = ImageStat.Stat(im.crop((int(caja[0] * w), int(caja[1] * h), int(caja[2] * w), int(caja[3] * h)))).mean
    k = [min(2.2, 200 / m) for m in medio]
    return im.point([min(255, int(v * k[c])) for c in range(3) for v in range(256)])

# Solo para la página Nosotros (no salen en Lifestyle ni en las fichas)
NOSOTROS = [8398, 8508, 8345, 8392, 8497, 8165, 8139, 8437, 8242, 8136]


def guardar(im, n):
    for lado, suf in ((1500, ''), (760, '-s')):
        c = im.copy()
        c.thumbnail((lado, lado), Image.LANCZOS)
        c.save(os.path.join(SALIDA, '%d%s.jpg' % (n, suf)), quality=80, optimize=True, progressive=True)
        if not suf:
            tam = c.size
    return tam


os.makedirs(SALIDA, exist_ok=True)
fotos = {}
for carpeta, pid, colores in ELEGIDAS:
    for color, nums in colores.items():
        for n in nums:
            im = Image.open(os.path.join(RAIZ, 'editadas', carpeta, 'DSC0%d.jpg' % n))
            im = ImageOps.exif_transpose(im).convert('RGB')
            if n in BLANCO:
                im = corregir(im, BLANCO[n])
            if n in RECORTE:
                a, b, c2, d = RECORTE[n]
                im = im.crop((int(a * im.width), int(b * im.height), int(c2 * im.width), int(d * im.height)))
            w, h = guardar(im, n)
            fotos[n] = {'id': n, 'p': pid, 'color': color, 'w': w, 'h': h}
            if n not in SIN_MEDIDAS:
                fotos[n]['m'] = 'ambos' if n in AMBOS else 'mujer' if n in MUJER else 'hombre'
            if n in PORTADA:
                fotos[n]['top'] = PORTADA.index(n) + 1
for n in NOSOTROS:
    f = glob.glob(os.path.join(RAIZ, 'editadas', '*', 'DSC0%d.jpg' % n))[0]
    guardar(ImageOps.exif_transpose(Image.open(f)).convert('RGB'), n)
usadas = {'%d%s.jpg' % (n, s) for n in list(fotos) + NOSOTROS for s in ('', '-s')}
for f in os.listdir(SALIDA):
    # solo borra fotos numeradas de la sesión que ya no se usan (otras, como stickers-twh.jpg, se quedan)
    if f[:1].isdigit() and f not in usadas:
        os.remove(os.path.join(SALIDA, f))
with open(os.path.join(RAIZ, 'web', 'data', 'lifestyle.js'), 'w', encoding='utf8', newline='') as s:
    s.write('// Fotos lifestyle. Lo genera disenos/lifestyle/preparar.py: no editar a mano.\n')
    s.write('// id = archivo en assets/img/lifestyle/ (<id>.jpg y <id>-s.jpg); p = producto; top = orden en el inicio; m = quién modela (hombre, mujer o ambos).\n')
    s.write('window.TWH_LIFE = [\n' + ',\n'.join('  ' + json.dumps(f) for f in fotos.values()) + '\n];\n')
print(len(fotos), 'fotos')
