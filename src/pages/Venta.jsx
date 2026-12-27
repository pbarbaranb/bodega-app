import { useEffect, useState } from 'react';
import { useProducts } from '../hooks/useProducts';
import { useToast } from '../components/ui/Toast';
import { formatMoney } from '../lib/supabase';
import { PagoPlinModal, PagoEfectivoModal, PagoFiadoModal } from '../components/PagoModals';
import Spinner from '../components/ui/Spinner';

function ProductCard({ p, qty, onAdd }) {
  const low = p.stock > 0 && p.stock < 5;
  return (
    <button
      onClick={() => onAdd(p.id)}
      disabled={p.stock === 0}
      className={`relative overflow-hidden rounded-2xl bg-white text-left shadow-sm transition active:scale-[0.98] ${qty > 0 ? 'ring-2 ring-bodega' : ''} ${p.stock === 0 ? 'opacity-50' : ''}`}
    >
      {qty > 0 && (
        <span className="absolute right-2 top-2 z-10 flex h-6 w-6 items-center justify-center rounded-full bg-bodega text-xs font-extrabold text-white">
          {qty}
        </span>
      )}
      <div className="flex h-24 items-center justify-center overflow-hidden bg-cream text-4xl">
        {p.imagen_url
          ? <img src={p.imagen_url} alt={p.nombre} className="h-full w-full object-cover" onError={(e) => { e.target.style.display = 'none'; }} />
          : p.categorias?.emoji || '📦'}
      </div>
      <div className="p-2.5">
        <div className="line-clamp-2 text-xs font-extrabold leading-tight">{p.nombre}</div>
        <div className="font-mono text-sm font-bold text-bodega">{formatMoney(p.precio)}</div>
        <div className={`text-[10px] font-bold ${p.stock === 0 ? 'text-red' : low ? 'text-yellow' : 'text-muted'}`}>
          {p.stock === 0 ? '❌ Sin stock' : low ? `⚠️ ${p.stock} uds` : `${p.stock} uds`}
        </div>
      </div>
    </button>
  );
}

export default function Venta() {
  const {
    products, topSellerIds, cart, cartItems, cartTotal, selectedPay, loading,
    setSelectedPay, loadProducts, loadTopSellers, addToCart, changeQty, clearCart,
  } = useProducts();
  const { showToast } = useToast();

  const [busqueda, setBusqueda] = useState('');
  const [cartExpanded, setCartExpanded] = useState(false);
  const [plinOpen, setPlinOpen] = useState(false);
  const [cashOpen, setCashOpen] = useState(false);
  const [fiadoOpen, setFiadoOpen] = useState(false);

  useEffect(() => {
    loadProducts();
    loadTopSellers?.();
  }, [loadProducts, loadTopSellers]);

  useEffect(() => {
    setCartExpanded(cartItems.length > 0);
  }, [cartItems.length]);

  const handleAdd = (id) => {
    const r = addToCart(id);
    if (!r.ok) showToast(r.msg, 'error');
  };

  const finalize = () => {
    if (!cartItems.length) { showToast('El carrito está vacío', 'error'); return; }
    if (selectedPay === 'plin') setPlinOpen(true);
    else if (selectedPay === 'cash') setCashOpen(true);
    else setFiadoOpen(true);
  };

  const onSuccess = () => { clearCart(); loadProducts(); setCartExpanded(false); };

  if (loading && !products.length) {
    return <div className="flex justify-center py-20"><Spinner size="lg" /></div>;
  }

  const termino = busqueda.trim().toLowerCase();
  const productosFiltrados = products.filter((p) =>
    !termino ||
    p.nombre.toLowerCase().includes(termino) ||
    (p.categorias?.nombre || '').toLowerCase().includes(termino)
  );

  const topProducts = (topSellerIds || []).map((id) => products.find((p) => p.id === id)).filter(Boolean);

  const groups = {};
  productosFiltrados.forEach((p) => {
    const key = p.categorias?.nombre || 'Sin categoría';
    if (!groups[key]) groups[key] = { emoji: p.categorias?.emoji || '📦', items: [] };
    groups[key].items.push(p);
  });

  return (
    <>
      <div className={cartItems.length > 0 ? 'pb-44' : ''}>

        {/* Buscador */}
        <div className="sticky top-[110px] z-20 -mx-4 mb-4 bg-cream/95 px-4 py-2 backdrop-blur">
          <div className="relative">
            <input
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar producto o categoría..."
              className="w-full rounded-xl bg-white px-4 py-3 pr-10 text-sm font-bold shadow-sm outline-none focus:ring-2 focus:ring-bodega"
            />
            {busqueda && (
              <button type="button" onClick={() => setBusqueda('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-muted">
                ✕
              </button>
            )}
          </div>
        </div>

        {/* Más vendidos (se oculta mientras se busca) */}
        {!termino && topProducts.length > 0 && (
          <div className="mb-4">
            <p className="mb-2 text-xs font-extrabold uppercase text-muted">⭐ Más vendidos</p>
            <div className="-mx-1 flex gap-3 overflow-x-auto px-1 pb-1">
              {topProducts.map((p) => (
                <div key={p.id} className="w-28 shrink-0">
                  <ProductCard p={p} qty={cart[p.id] || 0} onAdd={handleAdd} />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Productos por categoría */}
        {products.length === 0 ? (
          <div className="py-16 text-center">
            <div className="text-4xl">📦</div>
            <p className="mt-2 text-sm font-bold text-muted">Sin productos</p>
          </div>
        ) : productosFiltrados.length === 0 ? (
          <div className="py-16 text-center">
            <div className="text-4xl">🔎</div>
            <p className="mt-2 text-sm font-bold text-muted">Ningún producto coincide con "{busqueda}"</p>
          </div>
        ) : (
          Object.entries(groups).sort(([a], [b]) => a.localeCompare(b)).map(([name, group]) => (
            <div key={name} className="mb-5">
              <p className="mb-2 text-xs font-extrabold uppercase text-muted">{group.emoji} {name}</p>
              <div className="grid grid-cols-2 gap-3">
                {group.items.map((p) => (
                  <ProductCard key={p.id} p={p} qty={cart[p.id] || 0} onAdd={handleAdd} />
                ))}
              </div>
            </div>
          ))
        )}
      </div>

      {/* Carrito sticky */}
      {cartItems.length > 0 && (
        <div className="fixed bottom-0 left-0 right-0 z-50 mx-auto max-w-[480px]">
          <div className="overflow-hidden rounded-t-3xl bg-white shadow-[0_-4px_24px_rgba(0,0,0,0.12)]">

            <button
              onClick={() => setCartExpanded((v) => !v)}
              className="flex w-full items-center justify-between px-5 py-4"
            >
              <div className="flex items-center gap-3">
                <span className="flex h-7 w-7 items-center justify-center rounded-full bg-bodega text-xs font-extrabold text-white">
                  {cartItems.reduce((s, i) => s + i.qty, 0)}
                </span>
                <span className="text-sm font-extrabold">
                  {cartItems.length === 1 ? cartItems[0].nombre : `${cartItems.length} productos`}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <span className="font-mono text-lg font-extrabold text-bodega">{formatMoney(cartTotal)}</span>
                <span className="text-sm text-muted">{cartExpanded ? '▼' : '▲'}</span>
              </div>
            </button>

            {cartExpanded && (
              <div className="border-t border-black/5 px-4 pb-4">
                <div className="max-h-48 space-y-2 overflow-y-auto py-2">
                  {cartItems.map((p) => (
                    <div key={p.id} className="flex items-center justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-xs font-extrabold">{p.nombre}</div>
                        <div className="text-[10px] font-bold text-muted">{formatMoney(p.precio)} c/u</div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <button onClick={() => changeQty(p.id, -1)} className="flex h-8 w-8 items-center justify-center rounded-lg bg-cream text-base font-bold">−</button>
                        <span className="w-5 text-center text-sm font-extrabold">{p.qty}</span>
                        <button onClick={() => changeQty(p.id, 1)} className="flex h-8 w-8 items-center justify-center rounded-lg bg-cream text-base font-bold">+</button>
                        <span className="w-14 text-right font-mono text-xs font-bold text-bodega">{formatMoney(p.precio * p.qty)}</span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="mt-3 grid grid-cols-3 gap-2">
                  {[
                    { val: 'plin', label: '💚 Yape' },
                    { val: 'cash', label: '💵 Efectivo' },
                    { val: 'fiado', label: '📒 Fiado' },
                  ].map(({ val, label }) => (
                    <button
                      key={val}
                      onClick={() => setSelectedPay(val)}
                      className={`rounded-xl py-2.5 text-xs font-extrabold transition ${
                        selectedPay === val
                          ? (val === 'fiado' ? 'bg-red text-white' : 'bg-bodega text-white')
                          : 'bg-cream text-ink'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="mt-3 flex gap-2">
                  <button onClick={clearCart} className="rounded-xl bg-cream px-4 py-3 text-xs font-extrabold text-muted">🗑️</button>
                  <button onClick={finalize} className="flex-1 rounded-xl bg-bodega py-3 text-sm font-extrabold text-white">
                    ✅ Cobrar {formatMoney(cartTotal)}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <PagoPlinModal open={plinOpen} onClose={() => setPlinOpen(false)} total={cartTotal} onSuccess={onSuccess} />
      <PagoEfectivoModal open={cashOpen} onClose={() => setCashOpen(false)} total={cartTotal} onSuccess={onSuccess} />
      <PagoFiadoModal open={fiadoOpen} onClose={() => setFiadoOpen(false)} total={cartTotal} onSuccess={onSuccess} />
    </>
  );
}