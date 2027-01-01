import { useState, useRef, useEffect } from 'react';
import { useProducts } from '../hooks/useProducts';
import { useToast } from '../components/ui/Toast';
import { callClaude, parseClaudeJson, fileToBase64 } from '../lib/claude';
import { supabase, uploadImage, formatMoney } from '../lib/supabase';
import { BottomSheet, StepIndicator, Btn, Input, AiBadge } from '../components/ui/Modal';
import Spinner from '../components/ui/Spinner';

function toDatetimeLocal(v) {
  if (!v) return '';
  const s = String(v).trim();
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}T${iso[4]}:${iso[5]}`;
  const dmy = s.match(/^(\d{2})\/(\d{2})\/(\d{4})(?:\s+(\d{2}):(\d{2}))?/);
  if (dmy) return `${dmy[3]}-${dmy[2]}-${dmy[1]}T${dmy[4] || '00'}:${dmy[5] || '00'}`;
  return '';
}

function nowDatetimeLocal() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ── PAGO YAPE/PLIN ──────────────────────────────────────────
export function PagoPlinModal({ open, onClose, total, onSuccess }) {
  const { registerSale } = useProducts();
  const { showToast } = useToast();
  const [step, setStep] = useState(1);
  const [photo, setPhoto] = useState(null);
  const [extracting, setExtracting] = useState(false);
  const [fields, setFields] = useState({ monto: '', operacion: '', fecha: '', pagador: '' });
  const [badges, setBadges] = useState({});
  const [saving, setSaving] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const [cuenta, setCuenta] = useState('yape');
  const [clientes, setClientes] = useState([]);
  const [clienteId, setClienteId] = useState('');
  const cameraRef = useRef(null);
  const galleryRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    supabase.from('clientes').select('id,nombre').eq('activo', true).order('nombre')
      .then(({ data }) => setClientes(data || []));
  }, [open]);

  const reset = () => { setStep(1); setPhoto(null); setFields({ monto: '', operacion: '', fecha: '', pagador: '' }); setBadges({}); setReceipt(null); setCuenta('yape'); setClienteId(''); };
  const handleClose = () => { reset(); onClose(); };

  const onPhoto = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const d = await fileToBase64(file);
    setPhoto({ ...d, file });
  };

  const extract = async () => {
    if (!photo) return;
    setStep(2); setExtracting(true);
    const prompt = `Extrae datos de este voucher Yape o Plin peruano. Monto esperado: ${formatMoney(total)}.
      Reglas:
      - fecha_hora: la fecha y hora impresas en el voucher, en formato YYYY-MM-DD HH:mm. Si no hay una fecha legible, usa la fecha de hoy.
      - numero_operacion: el código de operación tal como aparece.
      Responde SOLO JSON sin backticks:
      {"monto":"","numero_operacion":"","fecha_hora":"","nombre_pagador":"","confianza":{"monto":"alta","operacion":"alta","fecha":"alta"}}`;
    try {
      const raw = await callClaude(prompt, photo.base64, photo.mime);
      const data = parseClaudeJson(raw);
      const fecha = toDatetimeLocal(data.fecha_hora);
      setFields({
        monto: data.monto || '',
        operacion: data.numero_operacion || '',
        fecha,
        pagador: data.nombre_pagador || '',
      });
      setBadges({ ...(data.confianza || {}), fecha: fecha ? (data.confianza?.fecha || 'media') : 'baja' });
    } catch {
      setFields((f) => ({ ...f, monto: total.toFixed(2) }));
      showToast('No se pudo leer el voucher, verifica manualmente', 'error');
    } finally { setExtracting(false); }
  };

  const confirm = async () => {
    const montoPagado = Math.round((Number(fields.monto) || 0) * 100) / 100;
    if (!fields.operacion.trim()) { showToast('Ingresa el N° de operación', 'error'); return; }
    if (montoPagado <= 0 || montoPagado > total) { showToast('El importe debe ser mayor a cero y no superar el total', 'error'); return; }
    if (montoPagado < total && !clienteId) { showToast('Selecciona un cliente para registrar el saldo como fiado', 'error'); return; }
    setSaving(true);
    try {
      let voucherUrl = null;
      if (photo?.file) voucherUrl = await uploadImage(photo.file, `voucher_${Date.now()}.jpg`, 'vouchers').catch(() => null);
      await registerSale({
        monto_yape: montoPagado,
        monto_pagado: montoPagado,
        caja_cuenta: cuenta,
        cliente_id: montoPagado < total ? Number(clienteId) : null,
        numero_operacion: fields.operacion.trim(),
        fecha_hora: fields.fecha ? fields.fecha.replace('T', ' ') : null,
        nombre_pagador: fields.pagador.trim(),
        voucher_url: voucherUrl,
      });
      setReceipt(fields); setStep(3);
      showToast('Pago confirmado', 'success');
    } catch (err) { showToast(err.message || 'Error registrando venta', 'error'); } finally { setSaving(false); }
  };

  return (
    <BottomSheet open={open} onClose={handleClose} title="💚 Yape / Plin" subtitle="Solicita el pago y toma foto del voucher">
      <div className="rounded-2xl bg-white p-4 text-center mb-4">
        <div className="text-xs font-bold text-muted">Monto a cobrar</div>
        <div className="font-mono text-3xl font-bold text-bodega">{formatMoney(total)}</div>
      </div>
      <StepIndicator step={step} />
      {step === 1 && (
        <>
          <p className="mb-3 text-xs font-bold text-muted">Paso 1: Toma foto del voucher</p>
          {photo && (
            <img src={photo.dataUrl} alt="Voucher" className="mb-3 max-h-52 w-full rounded-2xl object-cover" />
          )}
          <div className="mb-3 grid grid-cols-2 gap-2">
            <button type="button" onClick={() => cameraRef.current?.click()} className="rounded-xl bg-bodega py-3 text-xs font-extrabold text-white">
              📷 Tomar foto
            </button>
            <button type="button" onClick={() => galleryRef.current?.click()} className="rounded-xl bg-cream py-3 text-xs font-extrabold text-ink">
              🖼️ Elegir de galería
            </button>
          </div>
          <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={onPhoto} />
          <input ref={galleryRef} type="file" accept="image/*" className="hidden" onChange={onPhoto} />
          <Btn disabled={!photo} onClick={extract}>🤖 Leer voucher con IA</Btn>
          <Btn variant="ghost" onClick={() => {
            setPhoto(null);
            setFields((f) => ({ ...f, fecha: f.fecha || nowDatetimeLocal() }));
            setStep(2); setExtracting(false);
          }}>
            Registrar sin foto (escribir datos)
          </Btn>
          <Btn variant="ghost" onClick={handleClose}>Cancelar</Btn>
        </>
      )}
      {step === 2 && (
        extracting ? (
          <div className="py-8 text-center"><Spinner className="mx-auto" /><p className="mt-3 text-sm font-bold text-muted">Leyendo voucher...</p></div>
        ) : (
          <>
            <Input label="Monto pagado (S/)" badge={<AiBadge level={badges.monto} />} type="number" step="0.01" value={fields.monto} onChange={(e) => setFields({ ...fields, monto: e.target.value })} />
            <label className="mb-3 block text-[11px] font-bold uppercase text-muted">Billetera
              <select className="mt-1 w-full rounded-xl bg-white p-3 text-sm font-bold normal-case text-ink" value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
                <option value="yape">Yape</option><option value="plin">Plin</option>
              </select>
            </label>
            {Number(fields.monto) > 0 && Number(fields.monto) < total && (
              <label className="mb-3 block text-[11px] font-bold uppercase text-muted">Cliente para el saldo fiado
                <select className="mt-1 w-full rounded-xl bg-white p-3 text-sm font-bold normal-case text-ink" value={clienteId} onChange={(e) => setClienteId(e.target.value)}>
                  <option value="">Selecciona cliente</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </select>
              </label>
            )}
            <Input label="N° de operación" badge={<AiBadge level={badges.operacion} />} value={fields.operacion} onChange={(e) => setFields({ ...fields, operacion: e.target.value })} />
            <Input label="Fecha y hora del pago" type="datetime-local" badge={<AiBadge level={badges.fecha} />} value={fields.fecha} onChange={(e) => setFields({ ...fields, fecha: e.target.value })} />
            <Input label="Nombre del pagador" value={fields.pagador} onChange={(e) => setFields({ ...fields, pagador: e.target.value })} />
            <Btn disabled={saving} onClick={confirm}>{saving ? 'Guardando...' : '✅ Confirmar pago'}</Btn>
            <Btn variant="ghost" onClick={() => setStep(1)}>← Retomar foto</Btn>
          </>
        )
      )}
      {step === 3 && receipt && (
        <>
          <div className="rounded-2xl bg-bodega/10 p-6 text-center">
            <div className="text-4xl">✅</div>
            <div className="mt-2 text-lg font-extrabold">¡Pago confirmado!</div>
            <div className="mt-4 space-y-2 text-left text-sm">
              {[['N° Operación', receipt.operacion], ['Fecha del pago', receipt.fecha ? receipt.fecha.replace('T', ' ') : '—'], ['Pagador', receipt.pagador || '—'], ['Monto', formatMoney(receipt.monto)], ['Total venta', formatMoney(total)]].map(([l, v]) => (
                <div key={l} className="flex justify-between gap-2"><span className="font-bold text-muted">{l}</span><span className="font-extrabold">{v}</span></div>
              ))}
            </div>
          </div>
          <Btn onClick={() => { onSuccess?.(); handleClose(); }}>🎉 Listo, nueva venta</Btn>
        </>
      )}
    </BottomSheet>
  );
}

// ── PAGO EFECTIVO ────────────────────────────────────────────
export function PagoEfectivoModal({ open, onClose, total, onSuccess }) {
  const { registerSale, products } = useProducts();
  const { showToast } = useToast();
  const [recibido, setRecibido] = useState('');
  const [selBill, setSelBill] = useState(null);
  const [chicleQty, setChicleQty] = useState('');
  const [saving, setSaving] = useState(false);
  const [clientes, setClientes] = useState([]);
  const [clienteId, setClienteId] = useState('');

  useEffect(() => {
    if (!open) return;
    supabase.from('clientes').select('id,nombre').eq('activo', true).order('nombre')
      .then(({ data }) => setClientes(data || []));
  }, [open]);

  const BILLETES = [200, 100, 50, 20, 10, 5, 2, 1];
  const shown = BILLETES.filter((b) => b >= total).slice(0, 8);
  const rec = parseFloat(recibido) || 0;
  const vuelto = Math.round((rec - total) * 100) / 100;
  const isPartial = rec > 0 && Math.round(rec * 100) < Math.round(total * 100);
  const canConfirm = rec > 0 && (!isPartial || Boolean(clienteId));
  const chicleProduct = products.find((p) => p.nombre.trim().toLowerCase() === 'chicle');
  const chicleCount = Number(chicleQty) || 0;
  const chicleImporte = chicleProduct ? Math.round(chicleCount * Number(chicleProduct.precio) * 100) / 100 : 0;
  const chicleValid = !chicleQty || (Number.isInteger(chicleCount) && chicleCount > 0 && Number(chicleProduct?.precio) > 0 && chicleCount <= (chicleProduct?.stock || 0) && chicleImporte <= Math.max(0, vuelto));

  const handleClose = () => { setRecibido(''); setSelBill(null); setChicleQty(''); setClienteId(''); onClose(); };

  const confirm = async () => {
    if (!canConfirm || !chicleValid) return;
    setSaving(true);
    try {
      await registerSale({
        monto_recibido: rec,
        monto_pagado: Math.min(rec, total),
        cliente_id: isPartial ? Number(clienteId) : null,
        caja_cuenta: 'cash',
        vuelto: Math.max(0, vuelto),
        vuelto_chicle_producto_id: chicleQty ? chicleProduct?.id : null,
        vuelto_chicle_cantidad: chicleQty ? chicleCount : 0,
        vuelto_chicle_importe: chicleImporte,
      });
      const vueltoEfectivo = Math.max(0, vuelto - chicleImporte);
      showToast(`✅ Cobrado. ${vuelto > 0 ? `Vuelto: ${formatMoney(vueltoEfectivo)} en efectivo${chicleQty ? ` y ${chicleCount} chicle(s)` : ''}` : 'Pago exacto'}`, 'success');
      onSuccess?.(); handleClose();
    } catch (err) { showToast(err.message || 'Error registrando venta', 'error'); } finally { setSaving(false); }
  };

  return (
    <BottomSheet open={open} onClose={handleClose} title="💵 Cobro en efectivo" subtitle="¿Cuánto te dio el cliente?">
      <div className="rounded-2xl bg-white p-4 text-center mb-4">
        <div className="text-xs font-bold text-muted">Total a cobrar</div>
        <div className="font-mono text-3xl font-bold text-bodega">{formatMoney(total)}</div>
      </div>
      <button
        type="button"
        onClick={() => { setRecibido((Math.round(total * 100) / 100).toFixed(2)); setSelBill(null); }}
        className={`mb-3 w-full rounded-xl py-3 text-sm font-extrabold ${
          rec > 0 && Math.round(rec * 100) === Math.round(total * 100) ? 'bg-bodega text-white' : 'bg-bodega/10 text-bodega'
        }`}
      >
        Monto exacto · {formatMoney(total)}
      </button>
      <p className="mb-2 text-xs font-extrabold text-muted">Selecciona el billete recibido</p>
      <div className="mb-3 grid grid-cols-4 gap-2">
        {shown.map((b) => (
          <button key={b} onClick={() => { setRecibido(String(b)); setSelBill(b); }}
            className={`rounded-xl py-3 text-sm font-extrabold ${selBill === b ? 'bg-bodega text-white' : 'bg-white text-ink'}`}>
            S/{b}
          </button>
        ))}
      </div>
      <Input label="O ingresa el monto recibido (S/)" type="number" step="0.5" min="0" value={recibido} onChange={(e) => { setRecibido(e.target.value); setSelBill(null); }} />
      {isPartial && (
        <label className="mb-3 block text-[11px] font-bold uppercase text-muted">Cliente para el saldo fiado
          <select className="mt-1 w-full rounded-xl bg-white p-3 text-sm font-bold normal-case text-ink" value={clienteId} onChange={(e) => setClienteId(e.target.value)}>
            <option value="">Selecciona cliente</option>{clientes.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
          </select>
        </label>
      )}
      {canConfirm && !isPartial && vuelto >= 0.01 && (
        <div className="rounded-2xl bg-yellow/15 p-4 text-center mb-3">
          <div className="text-xs font-bold text-muted">Vuelto a dar</div>
          <div className="font-mono text-3xl font-bold text-yellow">{formatMoney(vuelto)}</div>
        </div>
      )}
      {canConfirm && !isPartial && vuelto >= 0.01 && (chicleProduct ? (
        <div className="mb-3 rounded-xl bg-cream p-3">
          <label className="flex items-center gap-2 text-sm font-extrabold">
            <input type="checkbox" checked={Boolean(chicleQty)} onChange={(e) => setChicleQty(e.target.checked ? '1' : '')} />
            🍬 Dar parte del vuelto en chicles
          </label>
          {chicleQty && <>
            <Input label={`Cantidad (stock: ${chicleProduct.stock})`} type="number" min="1" step="1" value={chicleQty} onChange={(e) => setChicleQty(e.target.value)} />
            <p className="text-xs font-bold text-muted">{formatMoney(chicleImporte)} en chicles · {formatMoney(Math.max(0, vuelto - chicleImporte))} en efectivo</p>
          </>}
        </div>
      ) : <p className="mb-3 rounded-xl bg-yellow/15 p-3 text-xs font-bold">Para dar vuelto en chicles, crea el producto “Chicle”, define su precio por unidad y registra existencias en Productos.</p>)}
      {canConfirm && !chicleValid && <p className="mb-3 text-center text-sm font-bold text-red">⚠️ Verifica cantidad, stock y monto del vuelto en chicles</p>}
      {isPartial && !clienteId && <p className="mb-3 text-center text-sm font-bold text-red">⚠️ Elige cliente para guardar el saldo como fiado</p>}
      <Btn disabled={!canConfirm || !chicleValid || saving} onClick={confirm}>{saving ? 'Guardando...' : '✅ Confirmar cobro'}</Btn>
      <Btn variant="ghost" onClick={handleClose}>Cancelar</Btn>
    </BottomSheet>
  );
}

// ── PAGO FIADO ───────────────────────────────────────────────
export function PagoFiadoModal({ open, onClose, total, onSuccess }) {
  const { registerSale } = useProducts();
  const { showToast } = useToast();
  const [clientes, setClientes] = useState([]);
  const [search, setSearch] = useState('');
  const [clienteId, setClienteId] = useState('');
  const [newName, setNewName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [creatingNew, setCreatingNew] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    supabase.from('clientes').select('id, nombre, telefono').eq('activo', true).order('nombre').then(({ data }) => setClientes(data || []));
  }, [open]);

  const filtered = clientes.filter((c) => c.nombre.toLowerCase().includes(search.toLowerCase()));

  const handleClose = () => { setSearch(''); setClienteId(''); setNewName(''); setNewPhone(''); setCreatingNew(false); onClose(); };

  const confirm = async () => {
    if (!clienteId && !newName.trim()) { showToast('Selecciona o crea un cliente', 'error'); return; }
    setSaving(true);
    try {
      let finalClienteId = clienteId;
      if (!clienteId && newName.trim()) {
        const { data, error } = await supabase.from('clientes').insert({ nombre: newName.trim(), telefono: newPhone.trim() || null }).select().single();
        if (error) throw error;
        finalClienteId = data.id;
      }
      await registerSale({ cliente_id: parseInt(finalClienteId) });
      showToast(`📒 Fiado registrado a ${clientes.find((c) => c.id == finalClienteId)?.nombre || newName}`, 'success');
      onSuccess?.(); handleClose();
    } catch (err) { showToast(err.message || 'Error registrando fiado', 'error'); } finally { setSaving(false); }
  };

  return (
    <BottomSheet open={open} onClose={handleClose} title="📒 Fiado" subtitle="Anotar venta pendiente de pago">
      <div className="rounded-2xl bg-red/10 p-4 text-center mb-4">
        <div className="text-xs font-bold text-red">Monto a fiar</div>
        <div className="font-mono text-3xl font-bold text-red">{formatMoney(total)}</div>
      </div>

      {!creatingNew ? (
        <>
          <Input label="Buscar cliente" placeholder="Escribe el nombre..." value={search} onChange={(e) => setSearch(e.target.value)} />
          <div className="mb-3 max-h-48 overflow-y-auto rounded-xl bg-white">
            {filtered.length === 0 ? (
              <p className="py-4 text-center text-xs font-bold text-muted">No encontrado</p>
            ) : (
              filtered.map((c) => (
                <button key={c.id} onClick={() => setClienteId(String(c.id))}
                  className={`w-full px-4 py-3 text-left text-sm font-bold border-b border-black/5 last:border-0 transition ${clienteId == c.id ? 'bg-bodega/10 text-bodega' : 'text-ink'}`}>
                  {c.nombre} {c.telefono && <span className="text-muted font-normal">· {c.telefono}</span>}
                </button>
              ))
            )}
          </div>
          <Btn variant="ghost" onClick={() => setCreatingNew(true)}>+ Nuevo cliente</Btn>
        </>
      ) : (
        <>
          <Input label="Nombre del cliente" placeholder="Ej: María García" value={newName} onChange={(e) => setNewName(e.target.value)} />
          <Input label="Teléfono (opcional)" placeholder="999 999 999" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} />
          <Btn variant="ghost" onClick={() => setCreatingNew(false)}>← Buscar existente</Btn>
        </>
      )}

      <Btn disabled={saving || (!clienteId && !newName.trim())} onClick={confirm}>
        {saving ? 'Guardando...' : '📒 Confirmar fiado'}
      </Btn>
      <Btn variant="ghost" onClick={handleClose}>Cancelar</Btn>
    </BottomSheet>
  );
}
