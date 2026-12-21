# Excel de respaldo de pedidos: lo llama scripts/respaldo-datos.js (hojas Resumen, Pedidos, Productos vendidos, Compras).
# Uso: python scripts/respaldo-excel.py <datos.json> <salida.xlsx> <fecha>
import json, sys
from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.utils import get_column_letter
src, out, hoy = sys.argv[1:4]
d = json.load(open(src, encoding='utf8'))
d = d.get('colecciones', d)  # formato de scripts/respaldo-datos.js
d.setdefault('pedidos', []); d.setdefault('compras', [])
EST = {'pendiente': 'Pendiente de pago', 'pagado': 'Pagado', 'preparando': 'En preparación', 'despachado': 'Despachado', 'listo': 'Listo para retiro', 'entregado': 'Entregado', 'cancelado': 'Cancelado'}
peds = sorted(d['pedidos'], key=lambda p: p.get('createdAt') or p.get('_creado') or '')
wb = Workbook()
def hoja(ws, cab, filas, dinero=()):
    ws.append(cab)
    for c in ws[1]:
        c.font = Font(bold=True, color='FFFFFF'); c.fill = PatternFill('solid', fgColor='1F1F1F'); c.alignment = Alignment(vertical='center', wrap_text=True)
    for f in filas: ws.append([json.dumps(x, ensure_ascii=False) if isinstance(x, (dict, list)) else x for x in f])
    for i, h in enumerate(cab, 1):
        col = get_column_letter(i)
        ancho = max([len(str(h))] + [len(str(f[i - 1])) for f in filas if f[i - 1] is not None] or [8])
        ws.column_dimensions[col].width = min(45, max(9, ancho + 2))
        if h in dinero:
            for c in ws[col][1:]: c.number_format = '"$"#,##0'
    ws.freeze_panes = 'A2'; ws.auto_filter.ref = ws.dimensions
def fecha(v): return (v or '')[:10] if isinstance(v, str) else v
def ship(p):
    s = p.get('shipping') or {}
    return s if isinstance(s, dict) else {}
def desc(v): return v.get('amount') if isinstance(v, dict) else v
def cup(v): return v.get('code') if isinstance(v, dict) else ''
def lineas(p): return p.get('lines') or []
def prod(l):
    t = l.get('name') or l.get('id') or ''
    var = ' · '.join(x for x in [l.get('design_name'), l.get('color_name') or l.get('color'), l.get('size')] if x)
    return t + (' (' + var + ')' if var else '')
# Pedidos
cab = ['N° pedido', 'Fecha', 'Origen', 'Estado', 'Cliente', 'Teléfono', 'Correo', 'Productos', 'Unidades', 'Subtotal', 'Descuento', 'Cupón', 'Envío', 'Total', 'Pagado', 'Medio de pago', 'Fecha de pago', 'Por cobrar', 'Cobrado el', 'Comisión MP', 'Entrega', 'Zona / punto de retiro', 'Dirección', 'Comuna', 'Región', 'Prometido desde', 'Prometido hasta', 'En preparación', 'Despachado', 'Entregado', 'Courier', 'N° seguimiento', 'Muestra', 'Cambios', 'Nota envío', 'Nota interna']
filas = []
for p in peds:
    s, c = ship(p), p.get('customer') or {}
    pago = p.get('paymentMethod') or ('Mercado Pago' if p.get('mpPaymentId') or p.get('mpOrderId') else '')
    filas.append([p.get('id') or p['_id'], fecha(p.get('createdDate') or p.get('createdAt') or p['_creado']), 'Venta manual' if p.get('source') == 'manual' else 'Tienda web',
        EST.get(p.get('status'), p.get('status')), c.get('name'), c.get('phone'), c.get('email'),
        ' | '.join('%s x%s' % (prod(l), l.get('qty', 1)) for l in lineas(p)), sum(int(l.get('qty') or 1) for l in lineas(p)),
        p.get('subtotal'), desc(p.get('discount')), cup(p.get('discount')), s.get('cost', s.get('price')), p.get('total'), p.get('paidAmount'), pago, fecha(p.get('paidDate') or p.get('paidAt')),
        'Sí' if p.get('porCobrar') else '', fecha(p.get('cobradoDate')), p.get('mpFee'),
        s.get('method') or s.get('type') or s.get('zone'), s.get('pickupPoint') or s.get('zone_label') or s.get('zone'), s.get('address'), s.get('commune') or s.get('comuna'), s.get('region'),
        fecha(p.get('promisedFrom')), fecha(p.get('promisedDate')), fecha(p.get('preparingDate')), fecha(p.get('shippedDate')), fecha(p.get('deliveredDate')),
        s.get('courier') or p.get('courier'), s.get('tracking') or p.get('tracking'), 'Sí' if p.get('muestra') else '', len(p.get('cambios') or []) or '', s.get('notes'), p.get('adminNote')])
ws = wb.active; ws.title = 'Pedidos'
hoja(ws, cab, filas, ('Subtotal', 'Descuento', 'Envío', 'Total', 'Pagado', 'Comisión MP'))
# Productos por pedido
cab2 = ['N° pedido', 'Fecha', 'Estado', 'Cliente', 'SKU', 'Producto', 'Diseño', 'Color', 'Talla', 'Cantidad', 'Precio lista', 'Precio unitario', 'Descuento', 'Total línea', 'Cambio (antes)']
f2 = []
for p in peds:
    for l in lineas(p):
        ch = l.get('cambio') or {}
        f2.append([p.get('id') or p['_id'], fecha(p.get('createdDate') or p.get('createdAt') or p['_creado']), EST.get(p.get('status'), p.get('status')), (p.get('customer') or {}).get('name'),
            l.get('sku'), l.get('name'), l.get('design_name'), l.get('color_name') or l.get('color'), l.get('size'), l.get('qty'), l.get('list_price'), l.get('unit_price'), desc(l.get('discount')),
            l.get('total') if l.get('total') is not None else (l.get('unit_price') or 0) * (l.get('qty') or 1), (ch.get('from') if isinstance(ch.get('from'), str) else json.dumps(ch.get('from'), ensure_ascii=False)) if ch else ''])
hoja(wb.create_sheet('Productos vendidos'), cab2, f2, ('Precio lista', 'Precio unitario', 'Descuento', 'Total línea'))
# Compras
cab3 = ['Id', 'Fecha', 'Proveedor', 'Estado', 'Costo total', 'Llegada estimada', 'Recibida', 'Sumada al stock', 'Unidades', 'Nota']
f3 = [[c['_id'], fecha(c.get('date')), c.get('supplier'), c.get('status'), c.get('costTotal'), fecha(c.get('eta')), fecha(c.get('receivedDate')), 'Sí' if c.get('stockAdded') else '',
       sum(int(l.get('qty') or 0) for l in (c.get('lines') or [])), c.get('note')] for c in d['compras']]
hoja(wb.create_sheet('Compras'), cab3, f3, ('Costo total',))
# Resumen
ws = wb.create_sheet('Resumen', 0)
validos = [p for p in peds if p.get('status') not in ('pendiente', 'cancelado')]
res = [('Respaldo al', hoy), ('Pedidos en total', len(peds)), ('Pedidos válidos (pagados o por cobrar)', len(validos)),
       ('Unidades vendidas', sum(int(l.get('qty') or 1) for p in validos for l in lineas(p))), ('Total vendido', sum(p.get('total') or 0 for p in validos)),
       ('Por cobrar', sum(p.get('total') or 0 for p in validos if p.get('porCobrar'))), ('', '')]
for k, v in sorted({EST.get(p.get('status'), p.get('status')): 0 for p in peds}.items()):
    res.append(('Estado: ' + k, sum(1 for p in peds if EST.get(p.get('status'), p.get('status')) == k)))
for r in res: ws.append(list(r))
ws.column_dimensions['A'].width = 42; ws.column_dimensions['B'].width = 16
for r in (5, 6): ws.cell(r, 2).number_format = '"$"#,##0'
for r in range(1, 7): ws.cell(r, 1).font = Font(bold=True)
wb.save(out)
print('ok', len(filas), 'pedidos,', len(f2), 'líneas,', len(f3), 'compras')
