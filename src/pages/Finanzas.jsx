import { useEffect, useMemo, useState } from 'react';
import { supabase, formatMoney, getPeruDate, fetchAllRows } from '../lib/supabase';
import { callClaude, parseClaudeJson, fileToBase64 } from '../lib/claude';
import Spinner from '../components/ui/Spinner';
import { Card } from '../components/ui/Modal';
import { useToast } from '../components/ui/Toast';

const ACCOUNTS = [
  { id: 'cash', label: 'Efectivo', emoji: '💵' },
  { id: 'yape', label: 'Yape', emoji: '💜' },
  { id: 'plin', label: 'Plin', emoji: '💚' },
];
const ACCOUNT_LABEL = Object.fromEntries(ACCOUNTS.map((a) => [a.id, a.label]));
const MOVEMENT_LABEL = {
  venta: 'Venta cobrada', cobro_fiado: 'Cobro de fiado', compra: 'Compra de mercadería',
  gasto_operativo: 'Gasto operativo', aporte_personal: 'Aporte personal',
  retiro_personal: 'Retiro personal', reinversion: 'Reinversión', transferencia: 'Transferencia',
  ingreso_manual: 'Ingreso manual', apertura: 'Apertura / ajuste', ajuste: 'Ajuste',
  fondo_vuelto: 'Fondo para vuelto',
};
const n = (v) => Number(v) || 0;
const sum = (xs, f) => xs.reduce((a, x) => a + f(x), 0);
const positiveMoney = (v) => Number.isFinite(Number(v)) && Number(v) > 0;

function localDate(value) {
  if (!value) return '';
  try { return getPeruDate(value); } catch { return String(value).slice(0, 10); }
}
function dateOf(value) {
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}
function weekKey(value) {
  const d = dateOf(value);
  if (!d) return 'Sin fecha';
  const dow = (d.getDay() + 6) % 7;
  d.setDate(d.getDate() - dow);
  return localDate(d.toISOString());
}
function bucketFor(value, mode) {
  const d = dateOf(value);
  if (!d) return 'Sin fecha';
  if (mode === 'day') return localDate(d.toISOString());
  if (mode === 'week') return `Sem. ${weekKey(d.toISOString())}`;
  return localDate(d.toISOString()).slice(0, 7);
}
function asISO(value) {
  if (!value) return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}
async function readRows(table, select, order = 'id') {
  try { return await fetchAllRows(() => supabase.from(table).select(select).order(order)); }
  catch (error) { return { __error: error?.message || String(error), rows: [] }; }
}

export default function Finanzas() {
  const { showToast } = useToast();
  const [tab, setTab] = useState('caja');
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [period, setPeriod] = useState('month');
  const [custom, setCustom] = useState({ from: '', to: '' });

  const reload = () => setReloadKey((x) => x + 1);
  useEffect(() => {
    let live = true;
    const load = async () => {
      setLoading(true);
      const requests = await Promise.all([
        readRows('ventas', 'id,total,metodo_pago,estado,cliente_id,created_at,numero_operacion,venta_items(producto_id,nombre_producto,cantidad,precio_unitario,costo_unitario,cantidad_paquetes,unidades_por_paquete,precio_paquete)'),
        readRows('fiado_pagos', 'id,cliente_id,venta_id,monto,metodo_pago,caja_cuenta,operacion_externa,created_at'),
        readRows('costos', 'id,producto_id,costo_total,costo_unitario,total_unidades,created_at'),
        readRows('productos', 'id,nombre,precio,precio_paquete,stock,costo_promedio,unidades_por_presentacion,activo'),
        readRows('compras', 'id,total_pagado,monto_pagado,caja_cuenta,created_at'),
        readRows('caja_movimientos', 'id,sesion_id,cuenta,sentido,tipo,monto,impacta_saldo,referencia_tipo,referencia_id,operacion_externa,fecha_operacion,nota,created_at', 'created_at'),
        readRows('caja_sesiones', 'id,estado,apertura_saldos,cierre_saldos,fondo_vuelto_apertura,fondo_vuelto_cierre,diferencias_cierre,nota_apertura,nota_cierre,opened_at,closed_at', 'opened_at'),
        readRows('clientes', 'id,nombre,telefono,activo'),
      ]);
      const unwrap = (result) => Array.isArray(result) ? result : result.rows || [];
      const cajaError = requests[5]?.__error || requests[6]?.__error || '';
      const salesError = requests[0]?.__error || '';
      if (live) {
        setData({
          ventas: unwrap(requests[0]), pagosFiado: unwrap(requests[1]), costos: unwrap(requests[2]),
          productos: unwrap(requests[3]), compras: unwrap(requests[4]),
          movimientos: unwrap(requests[5]), sesiones: unwrap(requests[6]), clientes: unwrap(requests[7]),
          cajaError, salesError,
        });
        setLoading(false);
      }
    };
    load();
    return () => { live = false; };
  }, [reloadKey]);

  const periodRange = useMemo(() => {
    const today = getPeruDate();
    if (period === 'custom') return { from: custom.from || '0000-01-01', to: custom.to || today };
    if (period === 'today') return { from: today, to: today };
    if (period === 'week') {
      const d = new Date(`${today}T12:00:00`);
      d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      return { from: getPeruDate(d.toISOString()), to: today };
    }
    if (period === 'month') return { from: today.slice(0, 7) + '-01', to: today };
    return { from: '0000-01-01', to: today };
  }, [period, custom]);
  const inRange = (value) => {
    const d = localDate(value);
    return d && d >= periodRange.from && d <= periodRange.to;
  };

  if (loading || !data) return <div className="flex justify-center py-20"><Spinner size="lg" /></div>;
  const sales = data.ventas.filter((v) => inRange(v.created_at));
  const movementPeriod = data.movimientos.filter((m) => inRange(m.fecha_operacion || m.created_at));
  const periodPayments = data.pagosFiado.filter((p) => inRange(p.created_at));
  const products = data.productos.filter((p) => p.activo !== false);
  const balances = Object.fromEntries(ACCOUNTS.map(({ id }) => [id, sum(
    data.movimientos.filter((m) => m.cuenta === id && m.impacta_saldo !== false),
    (m) => (m.sentido === 'entrada' ? 1 : -1) * n(m.monto)
  )]));
  const fundBalance = sum(data.movimientos.filter((m) => m.tipo === 'fondo_vuelto'), (m) => (m.sentido === 'entrada' ? 1 : -1) * n(m.monto));
  const activeSession = data.sesiones.find((s) => s.estado === 'abierta') || null;
  const debtSales = data.ventas.filter((v) => v.metodo_pago === 'fiado');
  const totalReceivable = Math.max(0, sum(debtSales, (v) => n(v.total)) - sum(data.pagosFiado, (p) => n(p.monto)));
  const saleItems = sales.flatMap((v) => (v.venta_items || []).map((item) => ({ ...item, saleId: v.id, soldAt: v.created_at, saleMethod: v.metodo_pago })));
  const salesTotal = sum(sales, (v) => n(v.total));
  const paidSalesTotal = sum(sales.filter((v) => v.metodo_pago !== 'fiado'), (v) => n(v.total));
  const collectedPeriod = sum(movementPeriod.filter((m) => m.impacta_saldo !== false && m.sentido === 'entrada' && ['venta','cobro_fiado'].includes(m.tipo)), (m) => n(m.monto));
  const collected = data.movimientos.length
    ? collectedPeriod
    : paidSalesTotal + sum(periodPayments, (p) => n(p.monto));
  let cogs = 0, grossProfit = 0, missingCostLines = 0;
  saleItems.forEach((item) => {
    if (item.costo_unitario == null) { missingCostLines += 1; return; }
    const qty = n(item.cantidad);
    const packs = n(item.cantidad_paquetes);
    const perPack = n(item.unidades_por_paquete);
    const loose = Math.max(0, qty - packs * perPack);
    const revenue = n(item.precio_unitario) * loose + n(item.precio_paquete) * packs;
    const cost = n(item.costo_unitario) * qty;
    cogs += cost;
    grossProfit += revenue - cost;
  });
  const expenses = sum(movementPeriod.filter((m) => m.tipo === 'gasto_operativo' && m.sentido === 'salida'), (m) => n(m.monto));
  const netEstimate = grossProfit - expenses;
  const inventoryValue = sum(products.filter((p) => p.costo_promedio != null), (p) => n(p.stock) * n(p.costo_promedio));
  const capitalInvested = sum(data.costos, (c) => n(c.costo_total));
  const buckets = {};
  sales.forEach((v) => {
    const key = bucketFor(v.created_at, period === 'today' ? 'day' : period === 'week' ? 'day' : period === 'month' ? 'day' : 'month');
    buckets[key] = buckets[key] || { sales: 0, collected: 0 };
    buckets[key].sales += n(v.total);
  });
  movementPeriod.filter((m) => m.impacta_saldo !== false && m.sentido === 'entrada' && ['venta','cobro_fiado'].includes(m.tipo)).forEach((m) => {
    const key = bucketFor(m.fecha_operacion || m.created_at, period === 'today' ? 'day' : period === 'week' ? 'day' : period === 'month' ? 'day' : 'month');
    buckets[key] = buckets[key] || { sales: 0, collected: 0 };
    buckets[key].collected += n(m.monto);
  });
  const trend = Object.entries(buckets).sort(([a], [b]) => a.localeCompare(b)).slice(-14).map(([label, values]) => ({ label, ...values }));
  const productStats = {};
  saleItems.forEach((item) => {
    const k = item.producto_id || item.nombre_producto;
    const stat = productStats[k] || { name: item.nombre_producto || 'Producto', units: 0, revenue: 0, cost: null };
    const packs = n(item.cantidad_paquetes), perPack = n(item.unidades_por_paquete);
    const loose = Math.max(0, n(item.cantidad) - packs * perPack);
    stat.units += n(item.cantidad);
    stat.revenue += n(item.precio_unitario) * loose + n(item.precio_paquete) * packs;
    if (item.costo_unitario != null) stat.cost = (stat.cost || 0) + n(item.costo_unitario) * n(item.cantidad);
    productStats[k] = stat;
  });
  const productStatsList = Object.values(productStats).map((p) => ({ ...p, profit: p.cost == null ? null : p.revenue - p.cost, margin: p.cost == null || p.revenue <= 0 ? null : ((p.revenue - p.cost) / p.revenue) * 100 }));
  const accounts = data.clientes.map((c) => {
    const total = sum(debtSales.filter((v) => v.cliente_id === c.id), (v) => n(v.total));
    const payments = sum(data.pagosFiado.filter((p) => p.cliente_id === c.id), (p) => n(p.monto));
    return { ...c, balance: Math.max(0, total - payments) };
  }).filter((c) => c.balance > 0);
  const view = {
    balances, fundBalance, activeSession, sales, salesTotal, paidSalesTotal, collected, totalReceivable,
    cogs, grossProfit, expenses, netEstimate, inventoryValue, capitalInvested, trend,
    productStatsList, products, movements: data.movimientos, compras: data.compras,
    missingCostLines, sessions: data.sesiones, customers: accounts, cajaError: data.cajaError,
  };

  return (
    <div>
      <div className="mb-3 grid grid-cols-3 gap-1 rounded-2xl bg-white p-1 shadow-sm">
        {[
          ['caja', '💵 Caja'], ['analisis', '📊 Análisis'], ['asesor', '🌱 Asesor'],
        ].map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} className={`rounded-xl px-2 py-3 text-[10px] font-extrabold sm:text-xs ${tab === id ? 'bg-bodega text-white' : 'text-muted'}`}>{label}</button>
        ))}
      </div>
      {data.salesError && <div className="mb-3 rounded-xl bg-red/10 p-3 text-xs font-bold text-red">No se pudieron cargar las ventas: {data.salesError}</div>}
      {tab === 'caja' && <Caja data={view} onChanged={reload} />}
      {tab === 'analisis' && <Analisis data={view} period={period} setPeriod={setPeriod} custom={custom} setCustom={setCustom} />}
      {tab === 'asesor' && <Asesor data={view} period={period} />}
    </div>
  );
}

function Caja({ data, onChanged }) {
  const { showToast } = useToast();
  const [busy, setBusy] = useState(false);
  const [openForm, setOpenForm] = useState({ cash: '', yape: '', plin: '', fund: '', note: '' });
  const [closeForm, setCloseForm] = useState({ cash: '', yape: '', plin: '', fund: '', note: '' });
  const [movement, setMovement] = useState({ account: 'cash', type: 'gasto_operativo', direction: 'salida', amount: '', note: '' });
  const [consumo, setConsumo] = useState({ productId: '', quantity: '', note: '' });
  const [transfer, setTransfer] = useState({ from: 'cash', to: 'yape', amount: '', note: '' });
  const [voucher, setVoucher] = useState(null);
  const [voucherDraft, setVoucherDraft] = useState(null);
  const [voucherBusy, setVoucherBusy] = useState(false);
  const [fiadoCliente, setFiadoCliente] = useState('');
  const [photoInputKey, setPhotoInputKey] = useState(0);

  useEffect(() => {
    if (!data.activeSession) return;
    setCloseForm({ cash: String(data.balances.cash || 0), yape: String(data.balances.yape || 0), plin: String(data.balances.plin || 0), fund: String(data.fundBalance || 0), note: '' });
  }, [data.activeSession?.id, data.balances.cash, data.balances.yape, data.balances.plin, data.fundBalance]);

  const openCaja = async () => {
    const balances = { cash: n(openForm.cash), yape: n(openForm.yape), plin: n(openForm.plin) };
    if (n(openForm.fund) > balances.cash) { showToast('El fondo para vuelto no puede superar el efectivo', 'error'); return; }
    setBusy(true);
    try {
      const { error } = await supabase.rpc('rpc_caja_abrir', { p_saldos: balances, p_fondo_vuelto: n(openForm.fund), p_nota: openForm.note || null });
      if (error) throw error;
      showToast('Caja abierta', 'success'); onChanged();
    } catch (error) { showToast(error.message || 'No se pudo abrir Caja. Ejecuta la migración SQL de Finanzas.', 'error'); }
    finally { setBusy(false); }
  };
  const closeCaja = async () => {
    const balances = { cash: n(closeForm.cash), yape: n(closeForm.yape), plin: n(closeForm.plin) };
    setBusy(true);
    try {
      const { data: result, error } = await supabase.rpc('rpc_caja_cerrar', { p_saldos: balances, p_fondo_vuelto: n(closeForm.fund), p_nota: closeForm.note || null });
      if (error) throw error;
      showToast(`Caja cerrada. Diferencias: ${JSON.stringify(result?.diferencias || {})}`, 'success'); onChanged();
    } catch (error) { showToast(error.message || 'No se pudo cerrar Caja', 'error'); }
    finally { setBusy(false); }
  };
  const saveMovement = async (e) => {
    e.preventDefault();
    if (!positiveMoney(movement.amount) || !movement.note.trim()) { showToast('Ingresa monto y motivo', 'error'); return; }
    const direction = movement.type === 'fondo_vuelto' ? movement.direction : ['ingreso_manual','aporte_personal'].includes(movement.type) ? 'entrada' : 'salida';
    setBusy(true);
    try {
      const { error } = await supabase.rpc('rpc_caja_registrar_movimiento', {
        p_cuenta: movement.type === 'fondo_vuelto' ? 'cash' : movement.account, p_sentido: direction, p_tipo: movement.type,
        p_monto: Number(movement.amount), p_nota: movement.note.trim(),
        p_idempotency_key: `manual:${crypto.randomUUID()}`, p_operacion_externa: null, p_fecha_operacion: null,
      });
      if (error) throw error;
      setMovement({ ...movement, amount: '', note: '' }); showToast('Movimiento registrado', 'success'); onChanged();
    } catch (error) { showToast(error.message || 'No se pudo registrar el movimiento', 'error'); }
    finally { setBusy(false); }
  };
  const saveConsumption = async (e) => {
    e.preventDefault();
    if (!consumo.productId || !Number.isInteger(Number(consumo.quantity)) || Number(consumo.quantity) <= 0 || !consumo.note.trim()) {
      showToast('Elige producto, cantidad y motivo', 'error'); return;
    }
    setBusy(true);
    try {
      const { error } = await supabase.rpc('rpc_caja_consumo_personal', {
        p_producto_id: Number(consumo.productId), p_cantidad: Number(consumo.quantity), p_nota: consumo.note.trim(),
      });
      if (error) throw error;
      setConsumo({ productId: '', quantity: '', note: '' });
      showToast('Consumo personal registrado; el inventario fue descontado sin ingreso en Caja', 'success');
      onChanged();
    } catch (error) { showToast(error.message || 'No se pudo registrar el consumo', 'error'); }
    finally { setBusy(false); }
  };
  const saveTransfer = async (e) => {
    e.preventDefault();
    if (!positiveMoney(transfer.amount) || !transfer.note.trim()) { showToast('Ingresa monto y motivo', 'error'); return; }
    setBusy(true);
    try {
      const { error } = await supabase.rpc('rpc_caja_transferir', {
        p_origen: transfer.from, p_destino: transfer.to, p_monto: Number(transfer.amount),
        p_nota: transfer.note.trim(), p_idempotency_key: `transferencia:${crypto.randomUUID()}`,
      });
      if (error) throw error;
      setTransfer({ ...transfer, amount: '', note: '' }); showToast('Transferencia registrada sin cambiar el saldo total', 'success'); onChanged();
    } catch (error) { showToast(error.message || 'No se pudo transferir', 'error'); }
    finally { setBusy(false); }
  };
  const readVoucher = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setVoucherBusy(true); setVoucher(null); setVoucherDraft(null);
    try {
      const image = await fileToBase64(file);
      const prompt = `Lee este comprobante de Yape o Plin. Devuelve solo JSON válido con importe numérico, fecha ISO o vacía, número de operación y medio exacto (yape o plin). No supongas datos ilegibles.
{"importe":0,"fecha":"","operacion":"","medio_pago":"yape","confianza":"baja"} `;
      const raw = await callClaude(prompt, image.base64, image.mime);
      const parsed = parseClaudeJson(raw);
      setVoucher({ ...image, file });
      setVoucherDraft({
        amount: parsed.importe == null ? '' : String(parsed.importe),
        date: parsed.fecha || '',
        operation: parsed.operacion || '',
        account: ['yape','plin'].includes(String(parsed.medio_pago).toLowerCase()) ? String(parsed.medio_pago).toLowerCase() : 'yape',
        confidence: parsed.confianza || 'no indicada',
      });
    } catch (error) { showToast(error.message || 'Gemini no pudo leer el voucher; completa los datos manualmente', 'error'); setVoucher({ file }); setVoucherDraft({ amount: '', date: '', operation: '', account: 'yape', confidence: 'no disponible' }); }
    finally { setVoucherBusy(false); setPhotoInputKey((k) => k + 1); }
  };
  const existingVoucher = voucherDraft?.operation
    ? data.movements.find((m) => m.cuenta === voucherDraft.account && m.operacion_externa?.trim() === voucherDraft.operation.trim())
    : null;
  const confirmVoucher = async () => {
    if (!voucherDraft || !positiveMoney(voucherDraft.amount) || !voucherDraft.operation.trim()) { showToast('Completa importe y número de operación antes de confirmar', 'error'); return; }
    const paidClient = fiadoCliente ? data.customers.find((c) => String(c.id) === fiadoCliente) : null;
    if (paidClient && Number(voucherDraft.amount) > paidClient.balance + 0.001) { showToast('El importe supera la deuda pendiente', 'error'); return; }
    setBusy(true);
    try {
      let error;
      if (existingVoucher) {
        if (existingVoucher.cuenta !== voucherDraft.account || n(existingVoucher.monto) !== n(voucherDraft.amount)) throw new Error('La operación ya está registrada con otra cuenta o importe');
        showToast('Ese voucher ya está asociado a un movimiento confirmado; no se duplicó', 'success');
      } else if (paidClient) {
        const result = await supabase.rpc('rpc_registrar_abono_finanzas', {
          p_cliente_id: paidClient.id, p_monto: Number(voucherDraft.amount), p_metodo: 'plin',
          p_cuenta: voucherDraft.account, p_nota: 'Abono confirmado desde voucher',
          p_operacion: voucherDraft.operation.trim(), p_fecha_operacion: asISO(voucherDraft.date),
        });
        error = result.error;
        if (!error) showToast('Abono de fiado confirmado y sumado a Caja', 'success');
      } else {
        const result = await supabase.rpc('rpc_caja_confirmar_voucher', {
          p_cuenta: voucherDraft.account, p_monto: Number(voucherDraft.amount),
          p_operacion: voucherDraft.operation.trim(), p_fecha_operacion: asISO(voucherDraft.date),
          p_nota: 'Ingreso confirmado desde voucher revisado',
        });
        error = result.error;
        if (!error) showToast('Voucher confirmado como ingreso; la lectura sola no cambia Caja', 'success');
      }
      if (error) throw error;
      setVoucher(null); setVoucherDraft(null); setFiadoCliente(''); onChanged();
    } catch (error) { showToast(error.message || 'No se pudo confirmar el voucher', 'error'); }
    finally { setBusy(false); }
  };
  const latest = [...data.movements].sort((a,b) => new Date(b.created_at)-new Date(a.created_at)).slice(0,30);

  return (
    <div className="space-y-3">
      {data.cajaError && <div className="rounded-2xl bg-yellow/15 p-3 text-xs font-bold text-ink">Caja todavía no está configurada en Supabase. Ejecuta la migración aditiva <b>docs/SQL_FINANZAS_CAJA.sql</b> después de la migración de inventario. Los movimientos no se guardan hasta que esté instalada.</div>}
      {!data.activeSession ? (
        <Card title="Abrir Caja">
          <p className="mb-3 text-xs text-muted">Ingresa lo que hay contado al iniciar. Si es la primera apertura, estos saldos establecen el punto inicial; las ventas anteriores no se inventan ni se vuelven a cargar.</p>
          <div className="grid grid-cols-2 gap-2">
            {ACCOUNTS.map((a) => <Field key={a.id} label={a.label + ' inicial (S/)'} type="number" value={openForm[a.id]} onChange={(v) => setOpenForm({ ...openForm, [a.id]: v })} />)}
            <Field label="Parte reservada para vuelto (S/)" type="number" value={openForm.fund} onChange={(v) => setOpenForm({ ...openForm, fund: v })} />
          </div>
          <Field label="Nota (opcional)" value={openForm.note} onChange={(v) => setOpenForm({ ...openForm, note: v })} />
          <button disabled={busy || Boolean(data.cajaError)} onClick={openCaja} className="mt-3 w-full rounded-xl bg-bodega py-3 text-sm font-extrabold text-white disabled:opacity-50">{busy ? 'Abriendo…' : 'Abrir Caja'}</button>
        </Card>
      ) : (
        <>
          <Card title="Saldos disponibles">
            <div className="grid grid-cols-3 gap-2">
              {ACCOUNTS.map((a) => <div key={a.id} className="rounded-xl bg-cream p-3"><div className="text-[10px] font-bold text-muted">{a.emoji} {a.label}</div><div className="font-mono text-lg font-extrabold">{formatMoney(data.balances[a.id] || 0)}</div></div>)}
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Mini label="Dinero disponible" value={formatMoney(sum(Object.values(data.balances), n))} />
              <Mini label="Fondo para vuelto" value={formatMoney(data.fundBalance)} />
            </div>
            <div className="mt-2 text-[10px] text-muted">Caja abierta desde {data.activeSession.opened_at ? new Date(data.activeSession.opened_at).toLocaleString() : '—'} · el fondo para vuelto está incluido en el saldo de efectivo.</div>
          </Card>
          <Card title="Movimiento manual">
            <form onSubmit={saveMovement} className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <SelectField label="Cuenta" value={movement.account} onChange={(v) => setMovement({ ...movement, account: v })} options={ACCOUNTS.map((a) => [a.id,a.label])} />
                <SelectField label="Tipo" value={movement.type} onChange={(v) => setMovement({ ...movement, type: v })} options={[
                  ['gasto_operativo','Gasto operativo'],['aporte_personal','Aporte personal'],['retiro_personal','Retiro personal'],['reinversion','Reinversión'],['ingreso_manual','Ingreso manual'],['fondo_vuelto','Fondo para vuelto'],
                ]} />
              </div>
              {movement.type === 'fondo_vuelto' && <SelectField label="Acción" value={movement.direction} onChange={(v) => setMovement({ ...movement, direction: v })} options={[['entrada','Apartar efectivo'],['salida','Liberar fondo']]} />}
              <div className="grid grid-cols-2 gap-2"><Field label="Monto (S/)" type="number" value={movement.amount} onChange={(v) => setMovement({ ...movement, amount: v })} /><Field label="Motivo" value={movement.note} onChange={(v) => setMovement({ ...movement, note: v })} /></div>
              {movement.type === 'fondo_vuelto' && <p className="text-[10px] text-muted">Aparta o libera una parte del efectivo como fondo. No cambia el saldo total disponible.</p>}
              <button disabled={busy} className="w-full rounded-xl bg-bodega py-3 text-xs font-extrabold text-white disabled:opacity-50">Registrar movimiento</button>
            </form>
          </Card>
          <Card title="Consumo personal de productos">
            <p className="mb-2 text-xs text-muted">Descuenta existencias y registra el motivo; no crea ingresos ni gastos de Caja.</p>
            <form onSubmit={saveConsumption} className="space-y-2">
              <SelectField label="Producto" value={consumo.productId} onChange={(v) => setConsumo({ ...consumo, productId: v })} options={[['','Selecciona producto'],...data.products.map((p) => [String(p.id),p.nombre+' · stock '+p.stock])]} />
              <div className="grid grid-cols-2 gap-2"><Field label="Unidades" type="number" value={consumo.quantity} onChange={(v) => setConsumo({ ...consumo, quantity: v })} /><Field label="Motivo" value={consumo.note} onChange={(v) => setConsumo({ ...consumo, note: v })} /></div>
              <button disabled={busy} className="w-full rounded-xl bg-ink py-3 text-xs font-extrabold text-white disabled:opacity-50">Registrar consumo</button>
            </form>
          </Card>
          <Card title="Transferir entre cuentas">
            <form onSubmit={saveTransfer} className="space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <SelectField label="Desde" value={transfer.from} onChange={(v) => setTransfer({ ...transfer, from: v })} options={ACCOUNTS.map((a) => [a.id,a.label])} />
                <SelectField label="Hacia" value={transfer.to} onChange={(v) => setTransfer({ ...transfer, to: v })} options={ACCOUNTS.map((a) => [a.id,a.label])} />
              </div>
              <div className="grid grid-cols-2 gap-2"><Field label="Monto (S/)" type="number" value={transfer.amount} onChange={(v) => setTransfer({ ...transfer, amount: v })} /><Field label="Motivo" value={transfer.note} onChange={(v) => setTransfer({ ...transfer, note: v })} /></div>
              <button disabled={busy} className="w-full rounded-xl bg-ink py-3 text-xs font-extrabold text-white disabled:opacity-50">Registrar transferencia</button>
            </form>
          </Card>
          <Card title="Leer voucher con Gemini">
            <p className="mb-2 text-xs text-muted">La lectura crea un borrador. Caja cambia solo después de revisar y confirmar los campos.</p>
            <input key={photoInputKey} type="file" accept="image/*" onChange={readVoucher} className="w-full text-xs" />
            {voucherBusy && <p className="mt-2 text-xs font-bold text-muted">Leyendo voucher…</p>}
            {voucherDraft && (
              <div className="mt-3 space-y-2 rounded-xl bg-cream p-3">
                {voucher?.dataUrl && <img src={voucher.dataUrl} alt="Voucher leído" className="max-h-40 rounded-lg object-contain" />}
                <p className="text-[10px] font-bold text-muted">Confianza leída por Gemini: {voucherDraft.confidence}. Revisa cada dato antes de confirmar.</p>
                {existingVoucher && <p className="rounded-lg bg-yellow/20 p-2 text-[10px] font-bold">Operación ya relacionada con {MOVEMENT_LABEL[existingVoucher.tipo] || existingVoucher.tipo} #{existingVoucher.referencia_id || '—'}; confirmar no la sumará otra vez.</p>}
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Importe (S/)" type="number" value={voucherDraft.amount} onChange={(v) => setVoucherDraft({ ...voucherDraft, amount: v })} />
                  <SelectField label="Medio" value={voucherDraft.account} onChange={(v) => setVoucherDraft({ ...voucherDraft, account: v })} options={[['yape','Yape'],['plin','Plin']]} />
                  <Field label="Fecha" type="datetime-local" value={voucherDraft.date} onChange={(v) => setVoucherDraft({ ...voucherDraft, date: v })} />
                  <Field label="N° operación" value={voucherDraft.operation} onChange={(v) => setVoucherDraft({ ...voucherDraft, operation: v })} />
                </div>
                <SelectField label="Relacionar con fiado (opcional)" value={fiadoCliente} onChange={setFiadoCliente} options={[['','Ingreso no relacionado'],...data.customers.map((c) => [String(c.id),`${c.nombre} · debe ${formatMoney(c.balance)}`])]} />
                <div className="grid grid-cols-2 gap-2">
                  <button disabled={busy || voucherBusy || !activeSession} onClick={confirmVoucher} className="rounded-xl bg-bodega py-3 text-xs font-extrabold text-white disabled:opacity-50">Confirmar ingreso</button>
                  <button onClick={() => { setVoucher(null); setVoucherDraft(null); setFiadoCliente(''); }} className="rounded-xl bg-white py-3 text-xs font-extrabold text-muted">Descartar lectura</button>
                </div>
              </div>
            )}
          </Card>
          <Card title="Cerrar Caja">
            <div className="mb-2 grid grid-cols-2 gap-2">
              {ACCOUNTS.map((a) => <Field key={a.id} label={a.label + ' contado (S/)'} type="number" value={closeForm[a.id]} onChange={(v) => setCloseForm({ ...closeForm, [a.id]: v })} />)}
              <Field label="Fondo para vuelto contado (S/)" type="number" value={closeForm.fund} onChange={(v) => setCloseForm({ ...closeForm, fund: v })} />
            </div>
            <Field label="Nota de cierre (opcional)" value={closeForm.note} onChange={(v) => setCloseForm({ ...closeForm, note: v })} />
            <button disabled={busy} onClick={closeCaja} className="mt-3 w-full rounded-xl bg-red py-3 text-xs font-extrabold text-white disabled:opacity-50">Cerrar y comparar saldos</button>
          </Card>
        </>
      )}
      <Card title="Historial de movimientos">
        {!latest.length ? <p className="py-4 text-center text-xs text-muted">Sin movimientos de Caja todavía. Las ventas y pagos nuevos aparecerán aquí al instalar la migración.</p> : latest.map((m) => (
          <div key={m.id} className="flex items-start justify-between gap-2 border-b border-black/5 py-2 last:border-0">
            <div className="min-w-0"><div className="text-xs font-extrabold">{MOVEMENT_LABEL[m.tipo] || m.tipo} · {ACCOUNT_LABEL[m.cuenta] || m.cuenta}</div><div className="truncate text-[10px] text-muted">{m.nota || '—'} · {new Date(m.created_at).toLocaleString()}</div></div>
            <div className={`shrink-0 font-mono text-xs font-bold ${m.sentido === 'entrada' ? 'text-bodega' : 'text-red'}`}>{m.sentido === 'entrada' ? '+' : '−'}{formatMoney(m.monto)}</div>
          </div>
        ))}
      </Card>
    </div>
  );
}

function Analisis({ data, period, setPeriod, custom, setCustom }) {
  const max = Math.max(1, ...data.trend.map((x) => x.sales));
  return (
    <div className="space-y-3">
      <Card title="Período">
        <div className="flex flex-wrap gap-2">
          {[['today','Hoy'],['week','Semana'],['month','Mes'],['all','Todo']].map(([id,label]) => <button key={id} onClick={() => setPeriod(id)} className={`rounded-xl px-3 py-2 text-xs font-extrabold ${period===id?'bg-bodega text-white':'bg-cream text-muted'}`}>{label}</button>)}
          <button onClick={() => setPeriod('custom')} className={`rounded-xl px-3 py-2 text-xs font-extrabold ${period==='custom'?'bg-bodega text-white':'bg-cream text-muted'}`}>Personalizado</button>
        </div>
        {period==='custom' && <div className="mt-2 grid grid-cols-2 gap-2"><Field label="Desde" type="date" value={custom.from} onChange={(v) => setCustom({ ...custom, from: v })} /><Field label="Hasta" type="date" value={custom.to} onChange={(v) => setCustom({ ...custom, to: v })} /></div>}
      </Card>
      <div className="grid grid-cols-2 gap-2">
        <KPI label="Ventas registradas" value={formatMoney(data.salesTotal)} color="text-ink" sub="valor vendido en el período" />
        <KPI label="Cobros efectivos" value={formatMoney(data.collected)} color="text-bodega" sub="ventas cobradas + abonos recibidos" />
        <KPI label="Cuentas por cobrar" value={formatMoney(data.totalReceivable)} color="text-red" sub="saldo pendiente actual" />
        <KPI label="Fiados originados" value={formatMoney(sum(data.sales.filter((v) => v.metodo_pago === 'fiado'), (v) => n(v.total)))} color="text-ink" sub="ventas a crédito del período" />
        <KPI label="Costo mercadería vendida" value={formatMoney(data.cogs)} color="text-ink" sub="solo costos guardados en cada venta" />
        <KPI label="Ganancia bruta calculable" value={formatMoney(data.grossProfit)} color={data.grossProfit>=0?'text-bodega':'text-red'} sub="ventas − costo vendido conocido" />
        <KPI label="Gastos operativos" value={formatMoney(data.expenses)} color="text-red" sub="salidas clasificadas como gasto" />
        <KPI label="Ganancia neta estimada" value={formatMoney(data.netEstimate)} color={data.netEstimate>=0?'text-bodega':'text-red'} sub="ganancia bruta calculable − gastos" />
        <KPI label="Valor del inventario" value={formatMoney(data.inventoryValue)} color="text-ink" sub="stock × costo promedio conocido" />
        <KPI label="Capital registrado en compras" value={formatMoney(data.capitalInvested)} color="text-ink" sub="costos históricos; no equivale a saldo disponible" />
        <KPI label="Dinero disponible" value={formatMoney(sum(Object.values(data.balances), n))} color="text-bodega" sub="efectivo + Yape + Plin en Caja" />
      </div>
      {data.missingCostLines>0 && <div className="rounded-xl bg-yellow/15 p-3 text-xs font-bold">{data.missingCostLines} líneas no tienen costo guardado; se excluyen de la ganancia bruta en vez de asumir un costo.</div>}
      <Card title="Evolución: venta y cobro">
        {!data.trend.length ? <p className="py-4 text-center text-xs text-muted">No hay ventas en el período.</p> : data.trend.map((r) => <div key={r.label} className="mb-3 last:mb-0"><div className="mb-1 flex justify-between text-[10px] font-bold"><span>{r.label}</span><span>Venta {formatMoney(r.sales)} · Cobro {formatMoney(r.collected)}</span></div><div className="h-2 rounded-full bg-cream"><div className="h-2 rounded-full bg-bodega" style={{ width: `${Math.max(2,r.sales/max*100)}%` }} /></div></div>)}
      </Card>
      <Card title="Rentabilidad por producto">
        {!data.productStatsList.length ? <p className="py-4 text-center text-xs text-muted">No hay ventas en el período.</p> : [...data.productStatsList].sort((a,b) => (b.profit ?? -Infinity)-(a.profit ?? -Infinity)).slice(0,30).map((p) => <div key={p.name} className="flex items-center justify-between gap-2 border-b border-black/5 py-2 last:border-0"><div className="min-w-0"><div className="truncate text-xs font-extrabold">{p.name}</div><div className="text-[10px] text-muted">{p.units} uds · ventas {formatMoney(p.revenue)} · {p.profit==null?'costo sin dato':`ganancia ${formatMoney(p.profit)}`}</div></div><span className={`font-mono text-xs font-bold ${p.margin==null?'text-muted':p.margin<15?'text-red':'text-bodega'}`}>{p.margin==null?'—':`${p.margin.toFixed(1)}%`}</span></div>)}
      </Card>
    </div>
  );
}

function Asesor({ data }) {
  const items = [];
  const stats = data.productStatsList;
  const best = [...stats].sort((a,b) => b.units-a.units)[0];
  const profitable = [...stats].filter((p) => p.profit!=null).sort((a,b) => b.profit-a.profit)[0];
  if (best) items.push({ title: 'Producto con más unidades vendidas', evidence: `${best.name}: ${best.units} unidades vendidas en el período.`, action: 'Revisa su stock y prioriza reposición si está cerca del mínimo operativo.' });
  if (profitable) items.push({ title: 'Mayor ganancia calculable', evidence: `${profitable.name}: ${formatMoney(profitable.profit)} estimados con costo guardado en las líneas del período.`, action: 'Mantén la disponibilidad y verifica que el precio siga cubriendo el costo actual.' });
  const lowMargin = stats.filter((p) => p.margin!=null && p.margin<15).sort((a,b) => a.margin-b.margin);
  if (lowMargin.length) items.push({ title: 'Márgenes bajos', evidence: lowMargin.slice(0,5).map((p) => `${p.name} ${p.margin.toFixed(1)}%`).join(' · ') + ' (referencia de alerta actual: menos de 15%).', action: 'Revisa costo de compra y precio de venta antes de reponer; el margen se calcula solo en líneas con costo conocido.' });
  const lowStock = data.products.filter((p) => n(p.stock)>0 && n(p.stock)<5);
  if (lowStock.length) items.push({ title: 'Reposición a revisar', evidence: lowStock.slice(0,8).map((p) => `${p.nombre}: ${p.stock} uds`).join(' · ') + ' (umbral bajo existente: menos de 5 unidades).', action: 'Confirma físicamente el inventario y planifica compra de los productos que todavía tienen demanda.' });
  const soldIds = new Set(stats.map((p) => p.name.toLowerCase()));
  const slow = data.products.filter((p) => n(p.stock)>0 && !soldIds.has(String(p.nombre).toLowerCase()));
  if (slow.length) items.push({ title: 'Inventario sin ventas en el período', evidence: `${slow.length} productos con saldo positivo no aparecen en las ventas consultadas.`, action: 'Verifica si son productos nuevos, sin movimiento o si hay nombres históricos distintos; evita comprar más hasta confirmarlo.' });
  if (data.totalReceivable>0) items.push({ title: 'Riesgo de fiados pendientes', evidence: `Saldo por cobrar actual: ${formatMoney(data.totalReceivable)}; el saldo se calcula de ventas fiadas menos abonos registrados.`, action: 'Prioriza recordatorios y registra cada abono con su medio de pago para no sobreestimar la liquidez.' });
  if (data.expenses>data.grossProfit && data.grossProfit>=0) items.push({ title: 'Gastos por encima de la ganancia bruta calculable', evidence: `Gastos del período ${formatMoney(data.expenses)} frente a ganancia bruta conocida ${formatMoney(data.grossProfit)}.`, action: 'Revisa cada movimiento clasificado como gasto y confirma que retiros o aportes personales no estén mezclados.' });
  const topCapital = [...data.products].filter((p) => p.costo_promedio!=null).map((p) => ({ name:p.nombre, value:n(p.stock)*n(p.costo_promedio), stock:n(p.stock) })).sort((a,b) => b.value-a.value).slice(0,5);
  if (topCapital.some((p) => p.value>0)) items.push({ title: 'Capital concentrado en inventario', evidence: topCapital.filter((p) => p.value>0).map((p) => `${p.name}: ${formatMoney(p.value)}`).join(' · '), action: 'Compara esas existencias con su rotación antes de reinvertir en nuevas unidades.' });
  if (sum(Object.values(data.balances), n)<=0 && (data.salesTotal>0 || data.totalReceivable>0)) items.push({ title: 'Liquidez no registrada en Caja', evidence: 'El saldo del libro de Caja está en cero o no hay movimientos, aunque hay ventas o fiados.', action: 'Instala la migración y abre Caja con el dinero contado. No cargues ventas históricas como ingresos nuevos.' });
  return (
    <div className="space-y-3">
      <Card title="Asesor de crecimiento">
        <p className="mb-3 text-xs text-muted">Recomendaciones calculadas con los registros disponibles. Cada cifra se vincula a datos del período; cuando falta costo o historial, se indica explícitamente.</p>
        {!items.length ? <div className="py-5 text-center text-sm font-bold text-muted">Todavía no hay suficientes datos registrados para recomendaciones concretas.</div> : items.map((r) => <div key={r.title} className="mb-2 rounded-xl bg-cream p-3 last:mb-0"><div className="text-sm font-extrabold">{r.title}</div><div className="mt-1 text-[11px] text-muted"><b>Dato:</b> {r.evidence}</div><div className="mt-1 text-xs"><b>Acción sugerida:</b> {r.action}</div></div>)}
      </Card>
    </div>
  );
}

function Field({ label, value, onChange, type='text', step='0.01' }) {
  return <label className="block text-[10px] font-bold text-muted">{label}<input type={type} step={type==='number'?step:undefined} min={type==='number'?'0':undefined} value={value ?? ''} onChange={(e) => onChange(e.target.value)} className="mt-1 w-full rounded-xl bg-cream px-3 py-2 text-xs font-bold text-ink outline-none focus:ring-2 focus:ring-bodega" /></label>;
}
function SelectField({ label, value, onChange, options }) {
  return <label className="block text-[10px] font-bold text-muted">{label}<select value={value} onChange={(e) => onChange(e.target.value)} className="mt-1 w-full rounded-xl bg-cream px-3 py-2 text-xs font-bold text-ink outline-none focus:ring-2 focus:ring-bodega">{options.map(([v,l]) => <option key={v} value={v}>{l}</option>)}</select></label>;
}
function KPI({ label, value, color, sub }) {
  return <div className="rounded-2xl bg-white p-3 shadow-sm"><div className="text-[10px] font-bold text-muted">{label}</div><div className={`mt-1 font-mono text-base font-extrabold ${color}`}>{value}</div>{sub && <div className="mt-1 text-[9px] text-muted">{sub}</div>}</div>;
}
function Mini({ label, value }) {
  return <div className="rounded-xl bg-cream p-2"><div className="text-[9px] font-bold text-muted">{label}</div><div className="font-mono text-xs font-extrabold">{value}</div></div>;
}
