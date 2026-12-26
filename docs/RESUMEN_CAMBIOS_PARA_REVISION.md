# Resumen de cambios para revisión externa

## Alcance

Se modificaron 11 archivos de la aplicación, se actualizaron/crearon 4 scripts SQL y se actualizó el documento de propuesta. No se eliminaron módulos. Los bloques antiguos de escritura directa de compras/ventas/abonos y descuento manual de stock fueron reemplazados por llamadas RPC.

El build `npm.cmd run build` pasó. Vite mostró solo una advertencia de que el bundle JS principal supera 500 kB. No se ejecutaron pruebas. El frontend necesita el RPC `rpc_verificar_pin` del script de fase 1 para completar el flujo de inicio de sesión.

## Archivos de la aplicación

### `src/lib/supabase.js`

**Agregado:** `getPeruDate()` calcula fecha en `America/Lima`; `fetchAllRows()` pagina consultas con `.range()` en grupos de 1,000.

```js
export function getPeruDate(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(value instanceof Date ? value : new Date(value));
  const part = (type) => parts.find((p) => p.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

export async function fetchAllRows(buildQuery, pageSize = 1000) {
  const rows = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await buildQuery().range(from, from + pageSize - 1);
    if (error) throw error;
    rows.push(...(data || []));
    if (!data || data.length < pageSize) return rows;
  }
}
```

### `src/hooks/useProducts.jsx`

**Reemplazado:** `registerSale()` ya no inserta `ventas`, inserta `venta_items` y actualiza `productos.stock` por separado. Ahora invoca la transacción en Supabase:

```js
const { data: ventaId, error } = await supabase.rpc('rpc_registrar_venta', {
  p_metodo_pago: selectedPay,
  p_items: cartItems.map((p) => ({ producto_id: p.id, cantidad: p.qty })),
  p_extra: extraData,
});
if (error) throw error;
clearCart();
await loadProducts();
return { id: ventaId };
```

**Agregado:** `loadTopSellers()` usa `fetchAllRows()` para no truncar ventas después de 1,000 líneas.

### `src/hooks/useAuth.jsx`

**Reemplazado:** la verificación del PIN ya no consulta la columna `usuarios.pin` desde el navegador. Llama a `rpc_verificar_pin`.

```js
const { data, error } = await supabase.rpc('rpc_verificar_pin', {
  p_usuario_id: userId,
  p_pin: pin,
});
if (error) throw error;
return data?.[0] || null;
```

**Agregado:** verifica que la fila de operador corresponda a `session.user.id`; el rol y nombre usados por la interfaz se vuelven a leer de `usuarios`, no del valor guardado en `sessionStorage`.

### `src/pages/Login.jsx`

**Cambiado:** en el paso del PIN solo aparece el usuario cuyo `auth_id` corresponde a la sesión actual. Esto impide iniciar sesión con una cuenta y escoger el rol de otra.

### `src/components/Layout.jsx`

**Cambiado:** “Cambiar cuenta” ahora cierra la sesión Supabase y vuelve al login; ya no cambia solamente el operador local.

### `src/components/PagoModals.jsx`

**Cambiado:** efectivo, Yape/Plin y fiado llaman a `registerSale(extraData)`; ya no mandan un `usuario_id` elegido por el cliente. Los tres `catch` muestran el mensaje real de la RPC. También se propaga el error al crear cliente de fiado.

### `src/pages/Compras.jsx`

**Reemplazado:** escritura separada de la cabecera, producto, stock y costos por `rpc_registrar_compra`.

```js
await supabase.rpc('rpc_registrar_compra', {
  p_proveedor: proveedor.trim(),
  p_fecha_compra: fecha || today(),
  p_notas: notas.trim() || null,
  p_items: validos.map((item) => ({
    producto_id: item.producto_id ? Number(item.producto_id) : null,
    nombre: item.nombre?.trim() || null,
    categoria_id: item.categoria_id ? Number(item.categoria_id) : null,
    paquetes: Number(item.paquetes),
    unidades_por_paquete: Number(item.unidades_por_paquete),
    costo_total: Number(item.costo_total),
    precio_venta: item.precio_venta ? Number(item.precio_venta) : null,
    unidad_compra: item.unidad_compra || null,
    unidad_venta: item.unidad_venta || null,
  })),
});
```

**Agregado:** selector de producto existente en compra manual y escaneo; si el nombre coincide exactamente tras normalizar mayúsculas/acentos, lo vincula automáticamente. Las compras pueden ajustar el precio de venta antes de guardarse. La fecha por defecto usa hora de Lima.

**Edición de compra:** se retiró la edición de paquetes y costos históricos. El modal solo actualiza el precio de venta actual del producto; la línea histórica de costo y el stock no se reescriben.

### `src/pages/Productos.jsx`

**Agregado:** campos `unidad_compra`, `unidades_por_presentacion` y `unidad_venta`. Los productos nuevos empiezan con stock cero. Los ajustes de stock llaman a `rpc_ajustar_stock` con tipo, cantidad y motivo.

**Cambiado:** crear, editar y desactivar productos y ajustar stock solo se muestran al administrador. El formulario de edición ya no actualiza `stock` directamente.

### `src/pages/Historial.jsx`

**Cambiado:** “hoy”, semana y mes se calculan en fecha peruana; los límites `created_at` usan offset `-05:00` para que el filtro corresponda al día de Lima. El resumen llama al dato “ventas fiadas en este período”, no saldo pendiente, porque el filtro temporal no asigna abonos a un período concreto.

### `src/pages/Finanzas.jsx`

**Reemplazado:** el costo más reciente por producto ya no se usa para recalcular ventas antiguas. La ganancia usa `venta_items.costo_unitario`. Excluye fiados pendientes de la ganancia cobrada y divide ganancia por costo de ventas conocido para el margen/ROI.

**Agregado:** aviso de líneas históricas sin costo, balance fiado neto de pagos, costo promedio del producto para rentabilidad potencial, fecha peruana y paginación sin límite de 1,000 filas.

### `src/pages/Fiados.jsx`

**Reemplazado:** inserción directa de `fiado_pagos` y bucle de actualización de `ventas.estado` por `rpc_registrar_abono`. El monto se redondea a dos decimales y el límite local coincide con el margen del servidor. El botón se deshabilita mientras guarda; ante error, se recargan detalle/lista. La lista calcula deuda como ventas fiadas totales menos abonos. La recarga ya no reemplaza temporalmente el detalle con el spinner.

## Scripts SQL

### `docs/SQL_PRODUCCION_INVENTARIO.sql`

Migración aditiva base. Añade campos de presentación/costo promedio, `venta_items.costo_unitario`, tabla de movimientos, RPC de compra/venta/ajuste y RLS de lectura para movimientos. Se corrigió el estado no fiado a `'pagado'`. Ya fue aplicada la versión inicial, pero la función instalada necesita la corrección de fase 1 para cambiar su estado.

### `docs/SQL_PREPARAR_RPCS.sql`

Fase 1: reemplaza `rpc_registrar_venta` para guardar estado `'pagado'` y crea `rpc_verificar_pin`. No cambia las políticas/privilegios actuales, por lo que permite probar el frontend local sin bloquear la versión publicada.

### `docs/SQL_CORRECCIONES_PRODUCCION.sql`

Fase 2: debe ejecutarse solo después de desplegar el frontend. Elimina políticas públicas permisivas de costos, revoca lectura directa del PIN, restringe cambios directos de stock y ventas/compras, y aplica políticas vinculadas a cuentas Auth/rol.

### `docs/SQL_ABONOS_FIADO.sql`

Agrega `rpc_registrar_abono`: valida usuario, cliente, método, saldo y monto; redondea abono y saldo a centavos, registra el pago y actualiza estados de deuda en una transacción. Bloquea la fila del cliente para serializar abonos simultáneos.

## Consideraciones para Claude

- El flujo de login cambia: cada persona debe iniciar con su propia cuenta de correo/contraseña y después confirmar su PIN. “Cambiar cuenta” cierra sesión.
- La app no estará lista para probar el nuevo PIN hasta ejecutar `SQL_PREPARAR_RPCS.sql`.
- No ejecutar `SQL_CORRECCIONES_PRODUCCION.sql` antes de desplegar el frontend nuevo: revoca escrituras que todavía puede usar la versión publicada.
- Los costos de ventas antiguas permanecen `NULL`; no se puede reconstruir con certeza el costo aplicado en esas operaciones.
- Fase 2 también elimina la política de actualización directa del estado de ventas fiadas y el permiso directo de insertar pagos fiados; esas escrituras quedan dentro de RPC.
- No se ejecutaron pruebas; revisar especialmente SQL, grants/RLS y llamadas RPC antes de producción.
