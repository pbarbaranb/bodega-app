import { useEffect, useState } from 'react';
import { supabase, formatMoney, getPeruDate, fetchAllRows } from '../lib/supabase';
import Spinner from '../components/ui/Spinner';
import { Card } from '../components/ui/Modal';

export default function Finanzas() {
  const [loading, setLoading] = useState(true);
  const [data, setData]       = useState(null);

  const load = async () => {
    setLoading(true);
    try {
    const [costos, ventas, fiados, pagosFiado, productos] = await Promise.all([
      fetchAllRows(() => supabase.from('costos').select('costo_total').order('id')),
      fetchAllRows(() => supabase.from('ventas').select('id, total, metodo_pago, estado, created_at, venta_items(producto_id, cantidad, precio_unitario, costo_unitario, cantidad_paquetes, unidades_por_paquete, precio_paquete)').order('id')),
      fetchAllRows(() => supabase.from('ventas').select('id, total').eq('metodo_pago', 'fiado').order('id')),
      fetchAllRows(() => supabase.from('fiado_pagos').select('id, monto').order('id')),
      fetchAllRows(() => supabase.from('productos').select('id, nombre, precio, stock, costo_promedio').eq('activo', true).order('id')),
    ]);

    // Inversión total (suma de todos los costos registrados)
    const inversionTotal = (costos || []).reduce((s, c) => s + parseFloat(c.costo_total || 0), 0);

    // Ventas reales cobradas
    const today  = getPeruDate();
    const month  = today.slice(0, 7);
    const allV   = ventas || [];
    const cobradas = allV.filter((v) => v.metodo_pago !== 'fiado');
    const sum    = (arr) => arr.reduce((s, v) => s + parseFloat(v.total || 0), 0);
    const ventasHoy  = sum(cobradas.filter((v) => v.created_at && getPeruDate(v.created_at) === today));
    const ventasMes  = sum(cobradas.filter((v) => v.created_at && getPeruDate(v.created_at).startsWith(month)));
    const ventasTotal = sum(cobradas);

    // Ganancia bruta calculada solo donde existe snapshot de costo en la venta.
    let gananciaReal = 0;
    let costoVendido = 0;
    let lineasSinCosto = 0;
    allV.forEach((v) => {
      // Ganancia realizada solo al cobrar: las deudas pendientes aún no cuentan.
      if (v.metodo_pago === 'fiado' && v.estado !== 'pagado') return;
      (v.venta_items || []).forEach((item) => {
        if (item.costo_unitario == null) {
          lineasSinCosto += 1;
          return;
        }
        const costoLinea = parseFloat(item.costo_unitario) * item.cantidad;
        const unidadesPaquete = parseInt(item.unidades_por_paquete || 0);
        const paquetes = parseInt(item.cantidad_paquetes || 0);
        const unidadesSueltas = Math.max(0, item.cantidad - paquetes * unidadesPaquete);
        const ingresoLinea = parseFloat(item.precio_unitario || 0) * unidadesSueltas + parseFloat(item.precio_paquete || 0) * paquetes;
        costoVendido += costoLinea;
        gananciaReal += ingresoLinea - costoLinea;
      });
    });

    // Ganancia potencial (si vendes todo el stock restante)
    let gananciaPotencial = 0;
    (productos || []).forEach((p) => {
      if (p.costo_promedio == null) return;
      const pv = parseFloat(p.precio || 0);
      const cu = parseFloat(p.costo_promedio);
      const stock = parseInt(p.stock || 0);
      gananciaPotencial += (pv - cu) * stock;
    });

    // Fiados pendientes
    const totalFiado = (fiados || []).reduce((s, v) => s + parseFloat(v.total || 0), 0);
    const totalPagosFiado = (pagosFiado || []).reduce((s, p) => s + parseFloat(p.monto || 0), 0);
    const fiadoTotal = Math.max(0, totalFiado - totalPagosFiado);

    // Por producto — análisis individual
    const byProduct = (productos || []).filter((p) => p.costo_promedio != null).map((p) => {
      const pv      = parseFloat(p.precio || 0);
      const cu      = parseFloat(p.costo_promedio);
      const stock   = parseInt(p.stock || 0);
      const margen  = pv > 0 ? ((pv - cu) / pv) * 100 : 0;
      const ganUd   = pv - cu;
      const ganStock = ganUd * stock;
      const valorStock = cu * stock;
      const puntEq  = ganUd > 0 ? Math.ceil(valorStock / ganUd) : null;
      return { nombre: p.nombre || '—', pv, cu, margen, ganUd, ganStock, stock, puntEq, costo_total: valorStock };
    }).sort((a, b) => b.margen - a.margen);

    setData({ inversionTotal, ventasHoy, ventasMes, ventasTotal, gananciaReal, costoVendido, lineasSinCosto, gananciaPotencial, fiadoTotal, byProduct });
    } catch (error) {
      console.error('Error cargando finanzas', error);
      setData(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  if (loading) return <div className="flex justify-center py-20"><Spinner size="lg" /></div>;
  if (!data)   return null;

  const { inversionTotal, ventasHoy, ventasMes, ventasTotal, gananciaReal, costoVendido, lineasSinCosto, gananciaPotencial, fiadoTotal, byProduct } = data;
  const roiPct = costoVendido > 0 ? (gananciaReal / costoVendido) * 100 : 0;

  const mc = (m) => m >= 30 ? 'text-bodega' : m >= 15 ? 'text-yellow' : 'text-red';
  const mb = (m) => m >= 30 ? 'bg-bodega/10' : m >= 15 ? 'bg-yellow/10' : 'bg-red/10';

  return (
    <>
      {/* KPIs principales */}
      <div className="mb-3 grid grid-cols-2 gap-3">
        <KPI label="Inversión total" value={formatMoney(inversionTotal)} color="text-ink" />
        <KPI label="Ganancia bruta calculable" value={formatMoney(gananciaReal)} color={gananciaReal >= 0 ? 'text-bodega' : 'text-red'} sub="según costo guardado al vender" />
        <KPI label="Ganancia potencial" value={formatMoney(gananciaPotencial)} color="text-bodega" sub="si vendes todo el stock" />
        <KPI label="Margen sobre costo vendido" value={`${roiPct.toFixed(1)}%`} color={roiPct >= 20 ? 'text-bodega' : roiPct >= 0 ? 'text-yellow' : 'text-red'} sub="ganancia / costo de ventas con costo conocido" />
      </div>

      {lineasSinCosto > 0 && (
        <div className="mb-3 rounded-2xl bg-yellow/15 p-4 text-xs font-bold text-ink">
          {lineasSinCosto} líneas de ventas históricas no tienen costo guardado; no se incluyen en la ganancia calculable.
        </div>
      )}

      {/* Ventas por período */}
      <Card title="💰 Ventas cobradas">
        <div className="grid grid-cols-3 gap-2 text-center text-xs">
          {[['Hoy', ventasHoy], ['Este mes', ventasMes], ['Total', ventasTotal]].map(([l, v]) => (
            <div key={l} className="rounded-xl bg-cream p-3">
              <div className="font-bold text-muted">{l}</div>
              <div className="font-mono font-extrabold text-bodega mt-1">{formatMoney(v)}</div>
            </div>
          ))}
        </div>
      </Card>

      {/* Fiados */}
      {fiadoTotal > 0 && (
        <div className="mb-3 rounded-2xl bg-red/10 p-4">
          <div className="text-[11px] font-bold text-muted">📒 Fiados pendientes de cobro</div>
          <div className="font-mono text-xl font-bold text-red">{formatMoney(fiadoTotal)}</div>
          <div className="text-[10px] text-muted mt-1">Este dinero aún no ha ingresado a caja</div>
        </div>
      )}

      {/* Semáforo de rentabilidad */}
      <Card title="🚦 Rentabilidad por producto">
        {byProduct.length === 0 ? (
          <p className="py-4 text-center text-sm font-bold text-muted">Sin costos registrados</p>
        ) : (
          byProduct.map((p) => (
            <div key={p.nombre} className={`mb-2 rounded-xl p-3 ${mb(p.margen)}`}>
              <div className="flex justify-between items-start gap-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-extrabold truncate">{p.nombre}</div>
                  <div className="text-[10px] text-muted mt-0.5">
                    Costo: {formatMoney(p.cu)} · Venta: {formatMoney(p.pv)} · Stock: {p.stock} uds
                  </div>
                </div>
                <div className={`font-mono text-lg font-extrabold shrink-0 ${mc(p.margen)}`}>
                  {p.margen.toFixed(0)}%
                </div>
              </div>
              <div className="mt-2 grid grid-cols-3 gap-2 text-center text-[10px]">
                <div>
                  <div className="text-muted font-bold">Gan./ud</div>
                  <div className={`font-mono font-extrabold ${p.ganUd >= 0 ? 'text-bodega' : 'text-red'}`}>{formatMoney(p.ganUd)}</div>
                </div>
                <div>
                  <div className="text-muted font-bold">Gan. potencial</div>
                  <div className="font-mono font-extrabold text-bodega">{formatMoney(p.ganStock)}</div>
                </div>
                <div>
                  <div className="text-muted font-bold">Punto equilibrio</div>
                  <div className="font-mono font-extrabold">{p.puntEq != null ? `${p.puntEq} uds` : '—'}</div>
                </div>
              </div>
            </div>
          ))
        )}
      </Card>

      {/* Alertas */}
      {byProduct.filter((p) => p.margen < 15).length > 0 && (
        <Card title="⚠️ Productos con margen bajo">
          {byProduct.filter((p) => p.margen < 15).map((p) => (
            <div key={p.nombre} className="flex justify-between border-b border-black/5 py-2 last:border-0">
              <span className="text-sm font-bold">{p.nombre}</span>
              <span className="font-mono text-sm font-bold text-red">{p.margen.toFixed(0)}%</span>
            </div>
          ))}
        </Card>
      )}
    </>
  );
}

function KPI({ label, value, color, sub }) {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-sm">
      <div className="text-[11px] font-bold text-muted">{label}</div>
      <div className={`font-mono text-xl font-extrabold ${color}`}>{value}</div>
      {sub && <div className="text-[9px] text-muted mt-0.5">{sub}</div>}
    </div>
  );
}
