import { useEffect, useState, useRef } from 'react';
import { supabase, uploadImage, formatMoney } from '../lib/supabase';
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../hooks/useAuth';
import { Card, CenterModal, Btn, Input, Select } from '../components/ui/Modal';
import Spinner from '../components/ui/Spinner';

export default function Productos() {
  const { showToast } = useToast();
  const { isAdmin } = useAuth();
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [editId, setEditId] = useState(null);
  const [form, setForm] = useState({ nombre: '', categoria_id: '', precio: '', precio_paquete: '', unidad_compra: '', paquetes_por_caja: '', unidades_por_presentacion: '', unidad_venta: '' });
  const [adjustProduct, setAdjustProduct] = useState(null);
  const [adjustment, setAdjustment] = useState({ tipo: 'ajuste_entrada', cantidad: '', nota: '' });
  const [savingAdjustment, setSavingAdjustment] = useState(false);
  const [imgFile, setImgFile] = useState(null);
  const [preview, setPreview] = useState(null);
  const fileRef = useRef(null);

  const load = async () => {
    setLoading(true);
    const [{ data: prods }, { data: cats }] = await Promise.all([
      supabase.from('productos').select('*, categorias(nombre, emoji)').eq('activo', true).order('nombre'),
      supabase.from('categorias').select('*').order('nombre'),
    ]);
    setProducts(prods || []);
    setCategories(cats || []);
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const openNew = () => {
    setEditId(null);
    setForm({ nombre: '', categoria_id: categories[0]?.id || '', precio: '', precio_paquete: '', unidad_compra: '', paquetes_por_caja: '', unidades_por_presentacion: '', unidad_venta: '' });
    setImgFile(null);
    setPreview(null);
    setModalOpen(true);
  };

  const openChicleSetup = () => {
    setEditId(null);
    setForm({ nombre: 'Chicle', categoria_id: categories.find((c) => /dulce|golos/i.test(c.nombre))?.id || categories[0]?.id || '', precio: '', precio_paquete: '', unidad_compra: '', paquetes_por_caja: '', unidades_por_presentacion: '', unidad_venta: 'chicle' });
    setImgFile(null);
    setPreview(null);
    setModalOpen(true);
  };

  const openEdit = (p) => {
    setEditId(p.id);
    setForm({
      nombre: p.nombre,
      categoria_id: p.categoria_id || '',
      precio: p.precio,
      precio_paquete: p.precio_paquete ?? '',
      unidad_compra: p.unidad_compra || '',
      paquetes_por_caja: p.paquetes_por_caja || '',
      unidades_por_presentacion: p.unidades_por_presentacion || '',
      unidad_venta: p.unidad_venta || '',
    });
    setImgFile(null);
    setPreview(p.imagen_url || null);
    setModalOpen(true);
  };

  const onImg = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImgFile(file);
    setPreview(URL.createObjectURL(file));
  };

  const save = async () => {
    const { nombre, categoria_id, precio, precio_paquete, unidad_compra, paquetes_por_caja, unidades_por_presentacion, unidad_venta } = form;
    if (!nombre.trim() || precio === '') {
      showToast('Completa todos los campos', 'error');
      return;
    }
    if (unidades_por_presentacion !== '' && (!Number.isInteger(Number(unidades_por_presentacion)) || Number(unidades_por_presentacion) <= 0)) {
      showToast('Las unidades por presentación deben ser un entero positivo', 'error');
      return;
    }
    if (paquetes_por_caja !== '' && (!Number.isInteger(Number(paquetes_por_caja)) || Number(paquetes_por_caja) <= 0)) {
      showToast('Los paquetes por caja deben ser un entero positivo', 'error');
      return;
    }
    if (paquetes_por_caja !== '' && (!unidades_por_presentacion || Number(unidades_por_presentacion) <= 0)) {
      showToast('Indica cuántas unidades tiene cada paquete antes de configurar la caja', 'error');
      return;
    }
    if (precio_paquete !== '' && (!Number.isFinite(Number(precio_paquete)) || Number(precio_paquete) < 0)) {
      showToast('El precio por paquete debe ser un monto válido', 'error');
      return;
    }
    if (precio_paquete !== '' && (!unidades_por_presentacion || Number(unidades_por_presentacion) <= 0)) {
      showToast('Indica cuántas unidades tiene cada paquete para venderlo por paquete', 'error');
      return;
    }
    try {
      const body = {
        nombre: nombre.trim(),
        categoria_id: categoria_id ? parseInt(categoria_id) : null,
        precio: parseFloat(precio),
        precio_paquete: precio_paquete === '' ? null : parseFloat(precio_paquete),
        unidad_compra: unidad_compra.trim() || null,
        paquetes_por_caja: paquetes_por_caja ? parseInt(paquetes_por_caja) : null,
        unidades_por_presentacion: unidades_por_presentacion ? parseInt(unidades_por_presentacion) : null,
        unidad_venta: unidad_venta.trim() || null,
      };

      if (editId) {
        let imagen_url;
        if (imgFile) imagen_url = await uploadImage(imgFile, `${editId}.${imgFile.name.split('.').pop()}`);
        const { error } = await supabase
          .from('productos')
          .update({ ...body, ...(imagen_url ? { imagen_url } : {}) })
          .eq('id', editId);
        if (error) throw error;
        showToast('Producto actualizado', 'success');
      } else {
        const { data, error } = await supabase.from('productos').insert(body).select().single();
        if (error) throw error;
        if (imgFile && data) {
          const url = await uploadImage(imgFile, `${data.id}.${imgFile.name.split('.').pop()}`);
          const { error: imageError } = await supabase.from('productos').update({ imagen_url: url }).eq('id', data.id);
          if (imageError) throw imageError;
        }
        showToast('Producto agregado', 'success');
      }
      setModalOpen(false);
      load();
    } catch {
      showToast('Error guardando producto', 'error');
    }
  };

  const openStockAdjustment = (product) => {
    setAdjustProduct(product);
    setAdjustment({ tipo: 'ajuste_entrada', cantidad: '', nota: '' });
  };

  const saveStockAdjustment = async () => {
    const cantidad = Number(adjustment.cantidad);
    if (!adjustProduct || !Number.isInteger(cantidad) || cantidad <= 0 || !adjustment.nota.trim()) {
      showToast('Ingresa una cantidad entera positiva y el motivo del ajuste', 'error');
      return;
    }
    setSavingAdjustment(true);
    try {
      const { error } = await supabase.rpc('rpc_ajustar_stock', {
        p_producto_id: adjustProduct.id,
        p_tipo: adjustment.tipo,
        p_cantidad: cantidad,
        p_nota: adjustment.nota.trim(),
      });
      if (error) throw error;
      showToast('Stock ajustado y movimiento registrado', 'success');
      setAdjustProduct(null);
      await load();
    } catch (error) {
      showToast(error.message || 'Error ajustando stock', 'error');
    } finally {
      setSavingAdjustment(false);
    }
  };

  const remove = async (id) => {
    if (!confirm('¿Eliminar este producto?')) return;
    const { error } = await supabase.from('productos').update({ activo: false }).eq('id', id);
    if (error) { showToast(error.message || 'Error eliminando producto', 'error'); return; }
    showToast('Producto eliminado', 'success');
    load();
  };

  if (loading) {
    return <div className="flex justify-center py-20"><Spinner size="lg" /></div>;
  }

  const grouped = Object.entries(
    products.reduce((acc, p) => {
      const key = p.categorias?.nombre || 'Sin categoría';
      const emoji = p.categorias?.emoji || '📦';
      if (!acc[key]) acc[key] = { emoji, items: [] };
      acc[key].items.push(p);
      return acc;
    }, {})
  ).sort(([a], [b]) => a.localeCompare(b));

  return (
    <>
      {isAdmin && <div className="mb-3 flex gap-2"><Btn onClick={openNew} className="mt-0 flex-1">+ Agregar producto</Btn>{!products.some((p) => p.nombre.trim().toLowerCase() === 'chicle') && <Btn variant="ghost" onClick={openChicleSetup} className="mt-0 flex-1">🍬 Configurar chicle</Btn>}</div>}

      <Card>
        {products.length === 0 ? (
          <div className="py-10 text-center">
            <div className="text-3xl">📦</div>
            <p className="text-sm font-bold text-muted">Sin productos</p>
          </div>
        ) : (
          grouped.map(([catName, group]) => (
            <div key={catName} className="mb-2">
              <p className="mb-1 mt-3 text-xs font-extrabold uppercase text-muted first:mt-0">
                {group.emoji} {catName}
              </p>
              {group.items.map((p) => (
                <div key={p.id} className="flex items-center gap-3 border-b border-black/5 py-3 last:border-0">
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-cream text-2xl">
                    {p.imagen_url ? (
                      <img src={p.imagen_url} alt={p.nombre} className="h-full w-full object-cover" />
                    ) : (
                      p.categorias?.emoji || '📦'
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-extrabold">{p.nombre}</div>
                    <div className="text-[11px] font-bold text-muted">Stock: {p.stock}</div>
                    <div className="font-mono text-sm font-bold text-bodega">{formatMoney(p.precio)}</div>
                    {p.precio_paquete != null && <div className="text-[10px] font-bold text-bodega">Paquete: {formatMoney(p.precio_paquete)}</div>}
                  </div>
                  {isAdmin && <div className="flex gap-1">
                    <button onClick={() => openStockAdjustment(p)} className="rounded-lg bg-bodega/10 px-2 py-1 text-xs" title="Ajustar stock">📊</button>
                    <button onClick={() => openEdit(p)} className="rounded-lg bg-cream px-2 py-1 text-sm">✏️</button>
                    <button onClick={() => remove(p.id)} className="rounded-lg bg-red/10 px-2 py-1 text-sm">🗑️</button>
                  </div>}
                </div>
              ))}
            </div>
          ))
        )}
      </Card>

      <CenterModal open={modalOpen} onClose={() => setModalOpen(false)} title={editId ? 'Editar producto' : 'Agregar producto'}>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="mb-3 w-full overflow-hidden rounded-xl bg-cream"
        >
          {preview ? (
            <img src={preview} alt="Preview" className="h-40 w-full object-cover" />
          ) : (
            <div className="py-8 text-center">
              <div className="text-4xl">📷</div>
              <p className="text-xs font-bold text-muted">Toca para subir foto</p>
            </div>
          )}
        </button>
        <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={onImg} />

        <Input label="Nombre del producto" value={form.nombre} onChange={(e) => setForm({ ...form, nombre: e.target.value })} placeholder="Ej: Inca Kola 500ml" />
        <Select label="Categoría" value={form.categoria_id} onChange={(e) => setForm({ ...form, categoria_id: e.target.value })}>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.emoji} {c.nombre}</option>
          ))}
        </Select>
        <Input label="Precio de venta por unidad (S/)" type="number" step="0.10" min="0" value={form.precio} onChange={(e) => setForm({ ...form, precio: e.target.value })} />
        <Input label="Precio de venta por paquete (opcional)" type="number" step="0.10" min="0" value={form.precio_paquete} onChange={(e) => setForm({ ...form, precio_paquete: e.target.value })} placeholder="Solo si también vendes por paquete" />
        <p className="mb-2 text-[11px] font-bold text-muted">El stock se registra en unidades individuales. Las cajas y paquetes se convierten según estas cantidades.</p>
        <Input label="Presentación de compra mayor (opcional)" value={form.unidad_compra} onChange={(e) => setForm({ ...form, unidad_compra: e.target.value })} placeholder="Ej. caja" />
        <Input label="Paquetes dentro de cada caja (opcional)" type="number" min="1" step="1" value={form.paquetes_por_caja} onChange={(e) => setForm({ ...form, paquetes_por_caja: e.target.value })} placeholder="Ej. 8" />
        <Input label="Unidades dentro de cada paquete (opcional)" type="number" min="1" step="1" value={form.unidades_por_presentacion} onChange={(e) => setForm({ ...form, unidades_por_presentacion: e.target.value })} placeholder="Ej. 12" />
        <Input label="Unidad de venta (ej. botella)" value={form.unidad_venta} onChange={(e) => setForm({ ...form, unidad_venta: e.target.value })} placeholder="Unidad, botella, bolsa…" />
        <Btn onClick={save}>Guardar</Btn>
        <Btn variant="ghost" onClick={() => setModalOpen(false)}>Cancelar</Btn>
      </CenterModal>

      <CenterModal open={!!adjustProduct} onClose={() => setAdjustProduct(null)} title="Ajustar inventario">
        {adjustProduct && <p className="mb-3 rounded-xl bg-cream p-3 text-sm font-extrabold">{adjustProduct.nombre} · Stock actual: {adjustProduct.stock}</p>}
        <Select label="Tipo de movimiento" value={adjustment.tipo} onChange={(e) => setAdjustment({ ...adjustment, tipo: e.target.value })}>
          <option value="ajuste_entrada">Entrada de inventario</option>
          <option value="ajuste_salida">Salida / merma</option>
        </Select>
        <Input label="Cantidad de unidades" type="number" min="1" step="1" value={adjustment.cantidad} onChange={(e) => setAdjustment({ ...adjustment, cantidad: e.target.value })} />
        <Input label="Motivo obligatorio" value={adjustment.nota} onChange={(e) => setAdjustment({ ...adjustment, nota: e.target.value })} placeholder="Conteo físico, merma, corrección…" />
        <Btn disabled={savingAdjustment} onClick={saveStockAdjustment}>{savingAdjustment ? 'Guardando…' : 'Registrar movimiento'}</Btn>
        <Btn variant="ghost" onClick={() => setAdjustProduct(null)}>Cancelar</Btn>
      </CenterModal>
    </>
  );
}
