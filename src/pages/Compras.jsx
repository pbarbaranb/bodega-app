import { useEffect, useState, useRef } from 'react';
import { supabase, formatMoney, formatDateTime, getPeruDate } from '../lib/supabase';
import { callClaude, parseClaudeJson, fileToBase64 } from '../lib/claude';
import { useToast } from '../components/ui/Toast';
import { Card, CenterModal, Btn, Input, Select } from '../components/ui/Modal';
import Spinner from '../components/ui/Spinner';

function NumberField({ label, value, onChange, step = '1' }) {
  return (
    <label className="block text-[9px] font-bold text-muted">
      <span className="mb-1 block">{label}</span>
      <input type="number" min="0" step={step} value={value ?? ''} onChange={(e) => onChange(e.target.value)} className="w-full rounded-lg bg-white p-2 font-mono text-xs text-ink" />
    </label>
  );
}

export default function Compras() {
  const { showToast } = useToast();
  const [loading, setLoading]     = useState(true);
  const [compras, setCompras]     = useState([]);
  const [categories, setCategories] = useState([]);
  const [products, setProducts]   = useState([]);
  const [selected, setSelected]   = useState(null); // compra seleccionada para ver detalle
  const [detalles, setDetalles]   = useState([]);   // items de esa compra

  // Modal nueva compra manual
  const [manualOpen, setManualOpen] = useState(false);
  const [manualForm, setManualForm] = useState({ proveedor: '', fecha_compra: today(), notas: '' });
  const [manualItems, setManualItems] = useState([newItem()]);

  // Modal scan ticket
  const [scanOpen, setScanOpen]   = useState(false);
  const [scanStep, setScanStep]   = useState(1);
  const [scanPhoto, setScanPhoto] = useState(null);
  const [scanning, setScanning]   = useState(false);
  const [saving, setSaving]       = useState(false);
  const [cajaCuenta, setCajaCuenta] = useState('cash');
  const [montoPagadoCompra, setMontoPagadoCompra] = useState('');
  const [extracted, setExtracted] = useState({ proveedor: '', fecha_compra: today(), items: [] });
  const ticketRef = useRef(null);

  // Modal editar item
  const [editOpen, setEditOpen]   = useState(false);
  const [editItem, setEditItem]   = useState(null);

  function today() { return getPeruDate(); }
  function newItem(defaultCatId = '') {
    return { nombre: '', categoria_id: defaultCatId, mostrarCaja: false, cajas: '0', paquetes: '0', unidades_sueltas: '0', paquetes_por_caja: '', unidades_por_paquete: '', costo_caja: '', costo_paquete: '', costo_total: '', precio_venta: '', precio_paquete: '', unidad_compra: '', unidad_venta: '', esProductoExistente: false, producto_id: '' };
  }

  const load = async () => {
    setLoading(true);
    const [{ data: comp }, { data: cats }, { data: prods }] = await Promise.all([
      supabase.from('compras').select('*').order('created_at', { ascending: false }),
      supabase.from('categorias').select('*').order('nombre'),
      supabase.from('productos').select('id, nombre, precio, precio_paquete, stock, categoria_id, unidad_compra, paquetes_por_caja, unidades_por_presentacion, unidad_venta').eq('activo', true).order('nombre'),
    ]);
    setCompras(comp || []);
    setCategories(cats || []);
    setProducts(prods || []);
    setLoading(false);
  };

  const loadDetalle = async (compra) => {
    setSelected(compra);
    const { data } = await supabase
      .from('costos')
      .select('*, productos(nombre, precio, precio_paquete, stock)')
      .eq('compra_id', compra.id)
      .order('id');
    setDetalles(data || []);
  };

  useEffect(() => { load(); }, []);

  const totalUnidades = (item) => {
    const cajas = parseInt(item.cajas) || 0;
    const paquetes = parseInt(item.paquetes) || 0;
    const paquetesPorCaja = parseInt(item.paquetes_por_caja) || 0;
    const unidadesPorPaquete = parseInt(item.unidades_por_paquete) || 0;
    const sueltas = parseInt(item.unidades_sueltas) || 0;
    return cajas * paquetesPorCaja * unidadesPorPaquete + paquetes * unidadesPorPaquete + sueltas;
  };

  const costoCalculado = (item) => {
    const direct = item.costo_total === '' ? null : Number(item.costo_total);
    if (direct !== null && Number.isFinite(direct)) return direct;
    const cajas = parseInt(item.cajas) || 0;
    const paquetes = parseInt(item.paquetes) || 0;
    const sueltas = parseInt(item.unidades_sueltas) || 0;
    const paquetesPorCaja = parseInt(item.paquetes_por_caja) || 0;
    const unidadesPorPaquete = parseInt(item.unidades_por_paquete) || 0;
    const costoCaja = item.costo_caja === '' ? null : Number(item.costo_caja);
    const costoPaquete = item.costo_paquete === '' ? null : Number(item.costo_paquete);
    let result = 0;
    let hasCost = false;
    if (costoCaja !== null && Number.isFinite(costoCaja)) { result += cajas * costoCaja; hasCost = true; }
    else if (costoPaquete !== null && Number.isFinite(costoPaquete) && paquetesPorCaja > 0) { result += cajas * paquetesPorCaja * costoPaquete; hasCost = true; }
    if (costoPaquete !== null && Number.isFinite(costoPaquete)) { result += paquetes * costoPaquete; hasCost = true; }
    else if (costoCaja !== null && Number.isFinite(costoCaja) && paquetesPorCaja > 0) { result += paquetes * costoCaja / paquetesPorCaja; hasCost = true; }
    if (sueltas > 0 && unidadesPorPaquete > 0) {
      const costoUnidad = costoPaquete !== null ? costoPaquete / unidadesPorPaquete
        : costoCaja !== null && paquetesPorCaja > 0 ? costoCaja / (paquetesPorCaja * unidadesPorPaquete) : null;
      if (costoUnidad !== null && Number.isFinite(costoUnidad)) { result += sueltas * costoUnidad; hasCost = true; }
    }
    return hasCost ? Math.round(result * 100) / 100 : null;
  };

  // ── SCAN TICKET ─────────────────────────────────────────────
  const onTicketPhoto = async (e) => {
    const file = e.target.files?.[0]; if (!file) return;
    const data = await fileToBase64(file);
    setScanPhoto(data);
  };

  const scanTicket = async () => {
    if (!scanPhoto) return;
    setScanStep(2); setScanning(true);
    const defaultCatId = categories[0]?.id || '';
    const prompt = `Analiza este ticket de compra de bodega/tienda peruana.
Extrae: nombre del proveedor, fecha de compra (formato YYYY-MM-DD) y lista de productos.
Para cada producto extrae: nombre, cajas, paquetes dentro de cada caja, paquetes sueltos, unidades por paquete, unidades sueltas y costo total pagado. Si no hay cajas, cajas puede ser 0.
Responde SOLO JSON sin backticks:
{"proveedor":"","fecha_compra":"","items":[{"nombre":"","cajas":0,"paquetes_por_caja":1,"paquetes":1,"unidades_por_paquete":1,"unidades_sueltas":0,"costo_total":0}]}`;
    try {
      const raw  = await callClaude(prompt, scanPhoto.base64, scanPhoto.mime);
      const data = parseClaudeJson(raw);
      setExtracted({
        proveedor: data.proveedor || '',
        fecha_compra: data.fecha_compra || today(),
        items: (data.items || []).map((i) => {
          const paq  = parseInt(i.paquetes) || 0;
          const upaq = parseInt(i.unidades_por_paquete) || 0;
          const cajas = parseInt(i.cajas) || 0;
          const ppc = parseInt(i.paquetes_por_caja) || 0;
          const sueltas = parseInt(i.unidades_sueltas) || 0;
          const ct   = parseFloat(i.costo_total) || 0;
          const total = cajas * ppc * upaq + paq * upaq + sueltas;
          const cu   = total > 0 ? ct / total : 0;
          const pvSug = cu > 0 ? (Math.ceil(cu * 1.4 * 10) / 10).toFixed(2) : '';
          return { nombre: i.nombre || '', categoria_id: defaultCatId, cajas: String(cajas), paquetes: String(paq), unidades_sueltas: String(sueltas), paquetes_por_caja: String(ppc), unidades_por_paquete: String(upaq), costo_caja: '', costo_paquete: '', costo_total: ct > 0 ? String(ct) : '', precio_venta: pvSug, precio_paquete: '', unidad_compra: '', unidad_venta: '', esProductoExistente: false, producto_id: '' };
        }),
      });
      setScanStep(3);
    } catch (err) {
      showToast(err.message || 'No se pudo leer el ticket', 'error');
      setScanStep(1);
    } finally { setScanning(false); }
  };

  // ── GUARDAR (scan o manual) ──────────────────────────────────
  const guardarCompra = async (proveedor, fecha, items, notas = '') => {
    const normalizarNombre = (value) => (value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().replace(/\s+/g, ' ').toLowerCase();
    const itemsVinculados = items.map((item) => {
      if (item.producto_id || !item.nombre?.trim()) return item;
      const match = products.find((p) => normalizarNombre(p.nombre) === normalizarNombre(item.nombre));
      if (!match) return item;
      return {
        ...item,
        producto_id: String(match.id),
        nombre: match.nombre,
        categoria_id: match.categoria_id ? String(match.categoria_id) : item.categoria_id,
        precio_venta: String(match.precio),
        precio_paquete: match.precio_paquete ? String(match.precio_paquete) : item.precio_paquete,
        unidad_compra: match.unidad_compra || item.unidad_compra,
        unidad_venta: match.unidad_venta || item.unidad_venta,
        paquetes_por_caja: match.paquetes_por_caja ? String(match.paquetes_por_caja) : item.paquetes_por_caja,
        unidades_por_paquete: match.unidades_por_presentacion ? String(match.unidades_por_presentacion) : item.unidades_por_paquete,
      };
    });
    const validos = itemsVinculados.filter((i) => (i.nombre?.trim() || i.producto_id) && totalUnidades(i) > 0);
    if (!proveedor.trim() || !validos.length) { showToast('Completa proveedor, producto y al menos una cantidad', 'error'); return; }
    const validosCampos = validos.every((i) => {
      const ints = ['cajas', 'paquetes', 'unidades_sueltas', 'paquetes_por_caja', 'unidades_por_paquete'];
      if (ints.some((field) => i[field] !== '' && i[field] != null && (!Number.isInteger(Number(i[field])) || Number(i[field]) < 0))) return false;
      if (Number(i.cajas || 0) > 0 && (!Number(i.paquetes_por_caja) || !Number(i.unidades_por_paquete))) return false;
      if (Number(i.paquetes || 0) > 0 && !Number(i.unidades_por_paquete)) return false;
      if (i.costo_total !== '' && (!Number.isFinite(Number(i.costo_total)) || Number(i.costo_total) < 0)) return false;
      if (i.costo_caja !== '' && (!Number.isFinite(Number(i.costo_caja)) || Number(i.costo_caja) < 0)) return false;
      if (i.costo_paquete !== '' && (!Number.isFinite(Number(i.costo_paquete)) || Number(i.costo_paquete) < 0)) return false;
      if (i.precio_venta !== '' && (!Number.isFinite(Number(i.precio_venta)) || Number(i.precio_venta) < 0)) return false;
      if (i.precio_paquete !== '' && (!Number.isFinite(Number(i.precio_paquete)) || Number(i.precio_paquete) < 0)) return false;
      if (i.precio_paquete !== '' && Number(i.unidades_por_paquete || 0) <= 0) return false;
      if (!i.producto_id && i.precio_venta === '' && costoCalculado(i) === null) return false;
      return true;
    });
    if (!validosCampos) {
      showToast('Verifica cantidades y equivalencias. Para un producto nuevo ingresa precio por unidad o algún costo.', 'error');
      return;
    }
    setSaving(true);
    try {
      const { error } = await supabase.rpc('rpc_registrar_compra_finanzas', {
        p_proveedor: proveedor.trim(),
        p_fecha_compra: fecha || today(),
        p_notas: notas.trim() || null,
        p_cuenta: cajaCuenta,
        p_monto_pagado: montoPagadoCompra === '' ? null : Number(montoPagadoCompra),
        p_items: validos.map((item) => ({
          producto_id: item.producto_id ? Number(item.producto_id) : null,
          nombre: item.nombre?.trim() || null,
          categoria_id: item.categoria_id ? Number(item.categoria_id) : null,
          cajas: Number(item.cajas || 0),
          paquetes: Number(item.paquetes || 0),
          unidades_sueltas: Number(item.unidades_sueltas || 0),
          paquetes_por_caja: Number(item.paquetes_por_caja || 0),
          unidades_por_paquete: Number(item.unidades_por_paquete || 0),
          costo_caja: item.costo_caja === '' ? null : Number(item.costo_caja),
          costo_paquete: item.costo_paquete === '' ? null : Number(item.costo_paquete),
          costo_total: costoCalculado(item),
          precio_venta: item.precio_venta ? Number(item.precio_venta) : null,
          precio_paquete: item.precio_paquete ? Number(item.precio_paquete) : null,
          unidad_compra: item.unidad_compra || null,
          unidad_venta: item.unidad_venta || null,
        })),
      });
      if (error) throw error;

      showToast(`✅ ${validos.length} productos guardados`, 'success');
      setScanOpen(false); setManualOpen(false);
      setScanStep(1); setScanPhoto(null);
      setManualItems([newItem()]);
      setMontoPagadoCompra('');
      setCajaCuenta('cash');
      await load();
    } catch (e) {
      showToast(e.message || 'Error guardando compra', 'error');
    } finally { setSaving(false); }
  };

  // ── EDITAR ITEM DE COMPRA ────────────────────────────────────
  const openEdit = (item) => { setEditItem({ ...item, precio_venta: item.productos?.precio ?? item.precio_venta ?? '', precio_paquete: item.productos?.precio_paquete ?? '' }); setEditOpen(true); };

  const saveEdit = async () => {
    if (!editItem) return;
    const pv = Number(editItem.precio_venta);
    const ppaq = editItem.precio_paquete === '' ? null : Number(editItem.precio_paquete);
    if (!Number.isFinite(pv) || pv < 0) {
      showToast('Ingresa un precio de venta válido', 'error');
      return;
    }
    if (ppaq !== null && (!Number.isFinite(ppaq) || ppaq < 0)) {
      showToast('Ingresa un precio de venta por paquete válido', 'error');
      return;
    }
    try {
      const { error: productError } = await supabase.from('productos').update({ precio: pv, precio_paquete: ppaq }).eq('id', editItem.producto_id);
      if (productError) throw productError;
      showToast('✅ Actualizado', 'success');
      setEditOpen(false);
      await loadDetalle(selected);
    } catch (error) { showToast(error.message || 'Error actualizando', 'error'); }
  };

  // ── HELPERS UI ───────────────────────────────────────────────
  const updateExtractedItem = (idx, field, value) => {
    const items = [...extracted.items];
    items[idx] = { ...items[idx], [field]: value };
    setExtracted({ ...extracted, items });
  };

  const updateManualItem = (idx, field, value) => {
    const items = [...manualItems];
    items[idx] = { ...items[idx], [field]: value };
    setManualItems(items);
  };

  const linkExistingProduct = (items, idx, productId) => {
    const product = products.find((p) => String(p.id) === String(productId));
    const next = [...items];
    next[idx] = {
      ...next[idx],
      producto_id: product ? String(product.id) : '',
      nombre: product ? product.nombre : next[idx].nombre,
      categoria_id: product?.categoria_id ? String(product.categoria_id) : next[idx].categoria_id,
      precio_venta: product ? String(product.precio) : next[idx].precio_venta,
      precio_paquete: product?.precio_paquete ? String(product.precio_paquete) : '',
      paquetes_por_caja: product?.paquetes_por_caja ? String(product.paquetes_por_caja) : next[idx].paquetes_por_caja,
      unidades_por_paquete: product?.unidades_por_presentacion ? String(product.unidades_por_presentacion) : next[idx].unidades_por_paquete,
      unidad_compra: product?.unidad_compra || '',
      unidad_venta: product?.unidad_venta || '',
    };
    return next;
  };

  const updateExtractedProduct = (idx, productId) => setExtracted((prev) => ({
    ...prev,
    items: linkExistingProduct(prev.items, idx, productId),
  }));

  const updateManualProduct = (idx, productId) => setManualItems((prev) => linkExistingProduct(prev, idx, productId));

  const calcPreview = (item) => {
    const totalU = totalUnidades(item);
    const ct = costoCalculado(item) || 0;
    const cu   = totalU > 0 ? ct / totalU : 0;
    const pv   = parseFloat(item.precio_venta) || 0;
    const margen = pv > 0 ? ((pv - cu) / pv) * 100 : 0;
    return { cu, totalU, margen };
  };

  if (loading) return <div className="flex justify-center py-20"><Spinner size="lg" /></div>;

  // ── DETALLE DE COMPRA ────────────────────────────────────────
  if (selected) {
    return (
      <>
        <button onClick={() => setSelected(null)} className="mb-3 flex items-center gap-1 text-sm font-bold text-bodega">
          ← Volver
        </button>
        <div className="mb-3 rounded-2xl bg-white p-4 shadow-sm">
          <div className="text-lg font-extrabold">{selected.proveedor}</div>
          <div className="text-xs text-muted">{selected.fecha_compra} · {formatDateTime(selected.created_at)}</div>
          <div className="mt-2 font-mono text-xl font-bold text-bodega">{formatMoney(selected.total_pagado)}</div>
          {selected.notas && <div className="mt-1 text-xs text-muted">{selected.notas}</div>}
        </div>

        <Card title={`${detalles.length} productos en esta compra`}>
          {detalles.map((d) => {
            const pv = d.productos?.precio || d.precio_venta || 0;
            const cu = d.costo_unitario || 0;
            const margen = pv > 0 ? ((pv - cu) / pv) * 100 : 0;
            const mc = margen >= 30 ? 'text-bodega' : margen >= 15 ? 'text-yellow' : 'text-red';
            return (
              <div key={d.id} className="border-b border-black/5 py-3 last:border-0">
                <div className="flex justify-between gap-2">
                  <div className="flex-1 min-w-0">
                    <div className="truncate text-sm font-extrabold">{d.productos?.nombre || '—'}</div>
                    <div className="text-[10px] text-muted mt-0.5">
                      {d.cajas > 0 ? `${d.cajas} caja(s) × ${d.paquetes_por_caja || 0} paquetes × ${d.unidades_por_paquete || 1} uds` : `${d.paquetes_sueltos || d.paquetes || 0} paquete(s) × ${d.unidades_por_paquete || 1} uds`}
                      {d.unidades_sueltas > 0 ? ` + ${d.unidades_sueltas} unidades sueltas` : ''} = {d.total_unidades || d.unidades} uds · Stock actual: {d.productos?.stock ?? '—'}
                    </div>
                    <div className="text-[10px] text-muted">
                      Costo/ud: {formatMoney(cu)} · Precio venta: {formatMoney(pv)}
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <span className={`font-mono text-sm font-extrabold ${mc}`}>{margen.toFixed(0)}%</span>
                    <button onClick={() => openEdit(d)} className="rounded-lg bg-cream px-2 py-1 text-xs">✏️</button>
                  </div>
                </div>
              </div>
            );
          })}
        </Card>

        {/* Modal editar item */}
        <CenterModal open={editOpen} onClose={() => setEditOpen(false)} title="Actualizar precios de venta">
          {editItem && (
            <>
              <div className="mb-3 rounded-xl bg-cream p-3 text-sm font-extrabold">{editItem.productos?.nombre}</div>
              <p className="mb-3 rounded-xl bg-yellow/15 p-3 text-xs font-bold">La compra y su costo son históricos. Aquí solo puedes cambiar el precio de venta actual.</p>
              <Input label="Precio de venta por unidad (S/)" type="number" step="0.10" value={editItem.precio_venta ?? ''} onChange={(e) => setEditItem({ ...editItem, precio_venta: e.target.value })} />
              <Input label="Precio de venta por paquete (opcional, S/)" type="number" step="0.10" value={editItem.precio_paquete ?? ''} onChange={(e) => setEditItem({ ...editItem, precio_paquete: e.target.value })} />
              <Btn onClick={saveEdit}>✅ Guardar cambios</Btn>
              <Btn variant="ghost" onClick={() => setEditOpen(false)}>Cancelar</Btn>
            </>
          )}
        </CenterModal>
      </>
    );
  }

  // ── LISTA DE COMPRAS ─────────────────────────────────────────
  return (
    <>
      <div className="mb-3 flex gap-2">
        <Btn className="mt-0 flex-1" onClick={() => { setScanOpen(true); setScanStep(1); setScanPhoto(null); }}>
          📷 Escanear ticket
        </Btn>
        <Btn variant="ghost" className="mt-0 flex-1" onClick={() => {
          setManualForm({ proveedor: '', fecha_compra: today(), notas: '' });
          setManualItems([newItem(categories[0]?.id || '')]);
          setManualOpen(true);
        }}>
          + Manual
        </Btn>
      </div>

      <Card title="Historial de compras">
        {compras.length === 0 ? (
          <div className="py-10 text-center"><div className="text-3xl">🧾</div><p className="text-sm font-bold text-muted">Sin compras registradas</p></div>
        ) : (
          compras.map((c) => (
            <button key={c.id} onClick={() => loadDetalle(c)} className="w-full border-b border-black/5 py-3 last:border-0 text-left">
              <div className="flex justify-between gap-2">
                <div>
                  <div className="text-sm font-extrabold">{c.proveedor}</div>
                  <div className="text-[10px] text-muted">{c.fecha_compra}</div>
                </div>
                <div className="font-mono text-sm font-bold text-bodega shrink-0">{formatMoney(c.total_pagado)}</div>
              </div>
            </button>
          ))
        )}
      </Card>

      {/* ── MODAL SCAN ── */}
      <CenterModal open={scanOpen} onClose={() => setScanOpen(false)} title="📷 Escanear ticket">
        {scanStep === 1 && (
          <>
            <button type="button" onClick={() => ticketRef.current?.click()} className="mb-3 w-full rounded-xl border-2 border-dashed border-black/10 bg-cream py-10 text-center">
              {scanPhoto
                ? <img src={scanPhoto.dataUrl} alt="Ticket" className="max-h-48 w-full object-contain" />
                : <><div className="text-4xl">🧾</div><p className="mt-2 text-sm font-bold">Toca para fotografiar el ticket</p></>}
            </button>
            <input ref={ticketRef} type="file" accept="image/*" className="hidden" onChange={onTicketPhoto} />
            <Btn disabled={!scanPhoto} onClick={scanTicket}>🤖 Extraer con IA</Btn>
            <Btn variant="ghost" onClick={() => setScanOpen(false)}>Cancelar</Btn>
          </>
        )}

        {scanStep === 2 && (
          <div className="py-10 text-center"><Spinner className="mx-auto" size="lg" /><p className="mt-3 font-bold text-muted">Gemini está leyendo el ticket...</p></div>
        )}

        {scanStep === 3 && (
          <>
            <Input label="Proveedor" value={extracted.proveedor} onChange={(e) => setExtracted({ ...extracted, proveedor: e.target.value })} />
            <Input label="Fecha de compra" type="date" value={extracted.fecha_compra} onChange={(e) => setExtracted({ ...extracted, fecha_compra: e.target.value })} />
            <div className="mb-3 grid grid-cols-2 gap-2">
              <label className="block text-[10px] font-bold uppercase text-muted">Cuenta de pago
                <select className="mt-1 w-full rounded-xl bg-white p-2 text-sm font-bold normal-case text-ink" value={cajaCuenta} onChange={(e) => setCajaCuenta(e.target.value)}>
                  <option value="cash">Efectivo</option><option value="yape">Yape</option><option value="plin">Plin</option>
                </select>
              </label>
              <Input label="Pagado ahora (S/)" type="number" min="0" step="0.01" value={montoPagadoCompra} onChange={(e) => setMontoPagadoCompra(e.target.value)} />
              <p className="col-span-2 -mt-2 text-[10px] font-bold text-muted">Déjalo vacío para registrar como pagado el costo total. Usa 0 si queda pendiente.</p>
            </div>
            <p className="mb-2 text-xs font-bold text-muted">Verifica cada línea. Vincúlala a un producto existente o crea uno nuevo.</p>

            <div className="max-h-96 space-y-3 overflow-y-auto">
              {extracted.items.map((item, idx) => {
                const prev = calcPreview(item);
                return (
                  <div key={idx} className="rounded-xl bg-cream p-3">
                    <Select label="Producto existente (opcional)" value={item.producto_id} onChange={(e) => updateExtractedProduct(idx, e.target.value)}>
                      <option value="">Crear producto nuevo</option>
                      {products.map((p) => <option key={p.id} value={p.id}>{p.nombre} · stock {p.stock}</option>)}
                    </Select>
                    <input className="mb-2 w-full rounded-lg bg-white p-2 text-sm font-extrabold" value={item.nombre} onChange={(e) => updateExtractedItem(idx, 'nombre', e.target.value)} placeholder="Nombre del producto" />
                    <select className="mb-2 w-full rounded-lg bg-white p-2 text-xs font-bold" value={item.categoria_id} onChange={(e) => updateExtractedItem(idx, 'categoria_id', e.target.value)}>
                      {categories.map((c) => <option key={c.id} value={c.id}>{c.emoji} {c.nombre}</option>)}
                    </select>
                    <div className="mb-2 grid grid-cols-2 gap-2">
                      <Input label="Unidad de compra (ej. caja)" value={item.unidad_compra} onChange={(e) => updateExtractedItem(idx, 'unidad_compra', e.target.value)} />
                      <Input label="Unidad de venta (ej. botella)" value={item.unidad_venta} onChange={(e) => updateExtractedItem(idx, 'unidad_venta', e.target.value)} />
                    </div>
                    <div className="mb-2 grid grid-cols-2 gap-2">
                      <NumberField label="Cajas" value={item.cajas} onChange={(v) => updateExtractedItem(idx, 'cajas', v)} />
                      <NumberField label="Paquetes sueltos" value={item.paquetes} onChange={(v) => updateExtractedItem(idx, 'paquetes', v)} />
                      <NumberField label="Paquetes por caja" value={item.paquetes_por_caja} onChange={(v) => updateExtractedItem(idx, 'paquetes_por_caja', v)} />
                      <NumberField label="Unidades por paquete" value={item.unidades_por_paquete} onChange={(v) => updateExtractedItem(idx, 'unidades_por_paquete', v)} />
                      <NumberField label="Unidades sueltas" value={item.unidades_sueltas} onChange={(v) => updateExtractedItem(idx, 'unidades_sueltas', v)} />
                      <NumberField label="Costo por caja (S/)" value={item.costo_caja} onChange={(v) => updateExtractedItem(idx, 'costo_caja', v)} step="0.01" />
                      <NumberField label="Costo por paquete (S/)" value={item.costo_paquete} onChange={(v) => updateExtractedItem(idx, 'costo_paquete', v)} step="0.01" />
                      <NumberField label="Costo total (opcional, S/)" value={item.costo_total} onChange={(v) => updateExtractedItem(idx, 'costo_total', v)} step="0.01" />
                      <NumberField label="Precio venta por unidad (S/)" value={item.precio_venta} onChange={(v) => updateExtractedItem(idx, 'precio_venta', v)} step="0.01" />
                      <NumberField label="Precio venta por paquete (S/)" value={item.precio_paquete} onChange={(v) => updateExtractedItem(idx, 'precio_paquete', v)} step="0.01" />
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-center text-[10px]">
                      <div className="rounded bg-white p-2"><div className="text-muted">Unidades que se agregan</div><div className="font-mono font-bold">{prev.totalU}</div></div>
                      <div className="rounded bg-white p-2"><div className="text-muted">Costo registrado</div><div className="font-mono font-bold">{costoCalculado(item) == null ? 'Sin costo' : formatMoney(costoCalculado(item))}</div></div>
                      <div className="col-span-2 rounded bg-white p-1 text-left text-[9px] text-muted">Si no conoces el costo, déjalo vacío. El costo total ingresado prevalece; si lo dejas vacío, se calcula con el costo por caja o paquete.</div>
                      {costoCalculado(item) != null && <div className="col-span-2 rounded bg-white p-1 text-[9px] text-muted">Costo aproximado por unidad: {formatMoney(prev.cu)}</div>}
                    </div>
                  </div>
                );
              })}
            </div>
            <Btn disabled={saving} onClick={() => guardarCompra(extracted.proveedor, extracted.fecha_compra, extracted.items)}>
              {saving ? 'Guardando...' : `💾 Crear ${extracted.items.length} productos`}
            </Btn>
            <Btn variant="ghost" onClick={() => setScanStep(1)}>← Retomar foto</Btn>
          </>
        )}
      </CenterModal>

      {/* ── MODAL MANUAL ── */}
      <CenterModal open={manualOpen} onClose={() => setManualOpen(false)} title="+ Agregar compra manual">
        <Input label="Proveedor" value={manualForm.proveedor} onChange={(e) => setManualForm({ ...manualForm, proveedor: e.target.value })} placeholder="Ej: Makro, Distribuidora Sol" />
        <Input label="Fecha de compra" type="date" value={manualForm.fecha_compra} onChange={(e) => setManualForm({ ...manualForm, fecha_compra: e.target.value })} />
        <Input label="Notas (opcional)" value={manualForm.notas} onChange={(e) => setManualForm({ ...manualForm, notas: e.target.value })} placeholder="Ej: Compra semanal" />
        <div className="mb-3 grid grid-cols-2 gap-2">
              <label className="block text-[10px] font-bold uppercase text-muted">Cuenta de pago
                <select className="mt-1 w-full rounded-xl bg-white p-2 text-sm font-bold normal-case text-ink" value={cajaCuenta} onChange={(e) => setCajaCuenta(e.target.value)}>
                  <option value="cash">Efectivo</option><option value="yape">Yape</option><option value="plin">Plin</option>
                </select>
              </label>
              <Input label="Pagado ahora (S/)" type="number" min="0" step="0.01" value={montoPagadoCompra} onChange={(e) => setMontoPagadoCompra(e.target.value)} />
              <p className="col-span-2 -mt-2 text-[10px] font-bold text-muted">Déjalo vacío para registrar como pagado el costo total. Usa 0 si queda pendiente.</p>
            </div>
        <p className="mb-2 text-xs font-extrabold uppercase text-muted">Productos</p>
        <div className="max-h-80 space-y-3 overflow-y-auto">
          {manualItems.map((item, idx) => {
            const prev = calcPreview(item);
            return (
              <div key={idx} className="rounded-xl bg-cream p-3">
                <Select label="Producto existente (opcional)" value={item.producto_id} onChange={(e) => updateManualProduct(idx, e.target.value)}>
                  <option value="">Crear producto nuevo</option>
                  {products.map((p) => <option key={p.id} value={p.id}>{p.nombre} · stock {p.stock}</option>)}
                </Select>
                <input className="mb-2 w-full rounded-lg bg-white p-2 text-sm font-extrabold" value={item.nombre} onChange={(e) => updateManualItem(idx, 'nombre', e.target.value)} placeholder="Nombre del producto" />
                <select className="mb-2 w-full rounded-lg bg-white p-2 text-xs font-bold" value={item.categoria_id} onChange={(e) => updateManualItem(idx, 'categoria_id', e.target.value)}>
                  {categories.map((c) => <option key={c.id} value={c.id}>{c.emoji} {c.nombre}</option>)}
                </select>
                <div className="mb-2 grid grid-cols-2 gap-2">
                  <Input label="Unidad de compra (ej. caja)" value={item.unidad_compra} onChange={(e) => updateManualItem(idx, 'unidad_compra', e.target.value)} />
                  <Input label="Unidad de venta (ej. botella)" value={item.unidad_venta} onChange={(e) => updateManualItem(idx, 'unidad_venta', e.target.value)} />
                </div>
                <button
                  type="button"
                  onClick={() => setManualItems((current) => current.map((entry, i) => i === idx
                    ? { ...entry, mostrarCaja: !entry.mostrarCaja, ...(entry.mostrarCaja ? { cajas: '0', paquetes_por_caja: '' } : {}) }
                    : entry))}
                  className="mb-2 rounded-lg bg-white px-3 py-2 text-[10px] font-extrabold text-bodega"
                >
                  {item.mostrarCaja ? '− Ocultar campos de caja' : '+ Agregar compra por caja'}
                </button>
                <div className="mb-2 grid grid-cols-2 gap-2">
                  {item.mostrarCaja && <NumberField label="Cajas" value={item.cajas} onChange={(v) => updateManualItem(idx, 'cajas', v)} />}
                  <NumberField label="Paquetes sueltos" value={item.paquetes} onChange={(v) => updateManualItem(idx, 'paquetes', v)} />
                  {item.mostrarCaja && <NumberField label="Paquetes por caja" value={item.paquetes_por_caja} onChange={(v) => updateManualItem(idx, 'paquetes_por_caja', v)} />}
                  <NumberField label="Unidades por paquete" value={item.unidades_por_paquete} onChange={(v) => updateManualItem(idx, 'unidades_por_paquete', v)} />
                  <NumberField label="Unidades sueltas" value={item.unidades_sueltas} onChange={(v) => updateManualItem(idx, 'unidades_sueltas', v)} />
                  <NumberField label="Costo por caja (S/)" value={item.costo_caja} onChange={(v) => updateManualItem(idx, 'costo_caja', v)} step="0.01" />
                  <NumberField label="Costo por paquete (S/)" value={item.costo_paquete} onChange={(v) => updateManualItem(idx, 'costo_paquete', v)} step="0.01" />
                  <NumberField label="Costo total (opcional, S/)" value={item.costo_total} onChange={(v) => updateManualItem(idx, 'costo_total', v)} step="0.01" />
                  <NumberField label="Precio venta por unidad (S/)" value={item.precio_venta} onChange={(v) => updateManualItem(idx, 'precio_venta', v)} step="0.01" />
                  <NumberField label="Precio venta por paquete (S/)" value={item.precio_paquete} onChange={(v) => updateManualItem(idx, 'precio_paquete', v)} step="0.01" />
                </div>
                <div className="grid grid-cols-2 gap-1 text-center text-[10px]">
                  <div className="rounded bg-white p-2"><div className="text-muted">Unidades que se agregan</div><div className="font-mono font-bold">{prev.totalU}</div></div>
                  <div className="rounded bg-white p-2"><div className="text-muted">Costo registrado</div><div className="font-mono font-bold">{costoCalculado(item) == null ? 'Sin costo' : formatMoney(costoCalculado(item))}</div></div>
                  <div className="col-span-2 rounded bg-white p-1 text-left text-[9px] text-muted">Puedes dejar los campos de costo vacíos. El costo total ingresado prevalece; si no lo llenas, se calcula con el costo por caja o paquete. Para guardar, ingresa producto y cantidad.</div>
                </div>
                {manualItems.length > 1 && (
                  <button onClick={() => setManualItems(manualItems.filter((_, i) => i !== idx))} className="mt-2 text-[10px] font-bold text-red">🗑️ Quitar</button>
                )}
              </div>
            );
          })}
        </div>

        <Btn variant="ghost" onClick={() => setManualItems([...manualItems, newItem(categories[0]?.id || '')])} className="mt-2">
          + Agregar otro producto
        </Btn>
        <Btn disabled={saving} onClick={() => guardarCompra(manualForm.proveedor, manualForm.fecha_compra, manualItems, manualForm.notas)}>
          {saving ? 'Guardando...' : '💾 Guardar compra'}
        </Btn>
        <Btn variant="ghost" onClick={() => setManualOpen(false)}>Cancelar</Btn>
      </CenterModal>
    </>
  );
}
