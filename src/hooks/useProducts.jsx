import { createContext, useContext, useState, useCallback } from 'react';
import { supabase, fetchAllRows } from '../lib/supabase';

const ProductsContext = createContext(null);

export function ProductsProvider({ children }) {
  const [products, setProducts] = useState([]);
  const [topSellerIds, setTopSellerIds] = useState([]);
  const [cart, setCart] = useState({});
  const [selectedPay, setSelectedPay] = useState('plin');
  const [loading, setLoading] = useState(false);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from('productos')
      .select('*, categorias(id, nombre, emoji)')
      .eq('activo', true)
      .order('nombre');

    if (!error) setProducts(data || []);
    setLoading(false);
    return data || [];
  }, []);

  const loadTopSellers = useCallback(async (limit = 8) => {
    let data;
    try {
      data = await fetchAllRows(() => supabase.from('venta_items').select('producto_id, cantidad, id').order('id'));
    } catch {
      setTopSellerIds([]);
      return;
    }
    const totals = {};
    data.forEach((i) => { totals[i.producto_id] = (totals[i.producto_id] || 0) + i.cantidad; });
    const sorted = Object.entries(totals)
      .sort((a, b) => b[1] - a[1])
      .slice(0, limit)
      .map(([id]) => Number(id));
    setTopSellerIds(sorted);
  }, []);

  const addToCart = (id, presentation = 'unidad') => {
    const p = products.find((x) => x.id === id);
    if (!p || p.stock === 0) return { ok: false, msg: 'Sin stock' };
    const current = cart[id] || { unidad: 0, paquete: 0 };
    const unidadesPaquete = Number(p.unidades_por_presentacion) || 0;
    const next = { ...current, [presentation]: (current[presentation] || 0) + 1 };
    const unidadesTotales = next.unidad + next.paquete * unidadesPaquete;
    if (presentation === 'paquete' && (!unidadesPaquete || !p.precio_paquete)) return { ok: false, msg: 'Configura el precio y las unidades del paquete' };
    if (unidadesTotales > p.stock) return { ok: false, msg: 'No hay suficiente stock para esa cantidad' };
    setCart((c) => ({ ...c, [id]: next }));
    return { ok: true };
  };

  const changeQty = (id, delta, presentation = 'unidad') => {
    const p = products.find((x) => x.id === id);
    setCart((c) => {
      const next = { ...c };
      const current = next[id] || { unidad: 0, paquete: 0 };
      const updated = { ...current, [presentation]: Math.max(0, (current[presentation] || 0) + delta) };
      const stockUds = p ? Number(p.stock) : Infinity;
      const packageSize = Number(p?.unidades_por_presentacion) || 0;
      while (updated.unidad + updated.paquete * packageSize > stockUds) {
        if (presentation === 'paquete' && updated.paquete > 0) updated.paquete -= 1;
        else if (updated.unidad > 0) updated.unidad -= 1;
        else if (updated.paquete > 0) updated.paquete -= 1;
        else break;
      }
      if (updated.unidad + updated.paquete === 0) delete next[id];
      else next[id] = updated;
      return next;
    });
  };

  const clearCart = () => setCart({});

  const cartTotal = Object.entries(cart).reduce((sum, [id, qty]) => {
    const p = products.find((x) => x.id === Number(id));
    return sum + (p ? p.precio * qty.unidad + (p.precio_paquete || 0) * qty.paquete : 0);
  }, 0);

  const cartItems = Object.entries(cart)
    .filter(([, qty]) => (qty?.unidad || 0) > 0 || (qty?.paquete || 0) > 0)
    .map(([id, qty]) => {
      const p = products.find((x) => x.id === Number(id));
      return p ? { ...p, unidadQty: qty.unidad, paqueteQty: qty.paquete, qty: qty.unidad + qty.paquete * (Number(p.unidades_por_presentacion) || 0), lineTotal: p.precio * qty.unidad + (p.precio_paquete || 0) * qty.paquete } : null;
    })
    .filter(Boolean);

  const registerSale = async (extraData = {}) => {
    const items = cartItems.map((p) => ({ producto_id: p.id, cantidad: p.qty, cantidad_paquetes: p.paqueteQty }));
    const { data: ventaId, error } = await supabase.rpc('rpc_registrar_venta_finanzas', {
      p_metodo_pago: selectedPay,
      p_items: items,
      p_extra: extraData,
    });

    if (error) throw error;

    clearCart();
    await loadProducts();
    return { id: ventaId };
  };

  return (
    <ProductsContext.Provider
      value={{
        products,
        topSellerIds,
        cart,
        cartItems,
        cartTotal,
        selectedPay,
        loading,
        setSelectedPay,
        loadProducts,
        loadTopSellers,
        addToCart,
        changeQty,
        clearCart,
        registerSale,
      }}
    >
      {children}
    </ProductsContext.Provider>
  );
}

export function useProducts() {
  const ctx = useContext(ProductsContext);
  if (!ctx) throw new Error('useProducts debe usarse dentro de ProductsProvider');
  return ctx;
}
