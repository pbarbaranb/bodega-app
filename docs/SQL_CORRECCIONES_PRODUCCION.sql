-- Fase 2 de seguridad: ejecutar completo SOLO DESPUÉS de desplegar el
-- frontend actualizado. Para probar primero en local, ejecutar antes
-- SQL_PREPARAR_RPCS.sql (fase 1), que conserva los permisos antiguos.
-- Ejecutar completo una vez desde Supabase SQL Editor.
-- Actualiza estado de venta, verifica PIN sin exponerlo al navegador y
-- restringe privilegios/políticas directas. No elimina datos.

begin;

-- 1. Arregla el estado para que coincida con el resto de la aplicación.
create or replace function public.rpc_registrar_venta(
  p_metodo_pago text,
  p_items jsonb,
  p_extra jsonb default '{}'::jsonb
) returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_usuario public.usuarios%rowtype;
  v_item jsonb;
  v_producto public.productos%rowtype;
  v_venta_id integer;
  v_total numeric(12,2) := 0;
  v_cantidad integer;
  v_producto_id integer;
  v_cliente_id bigint;
  v_estado text;
  v_monto_yape numeric(10,2);
  v_numero_operacion text;
  v_fecha_hora text;
  v_nombre_pagador text;
  v_voucher_url text;
  v_monto_recibido numeric(10,2);
  v_vuelto numeric(10,2);
begin
  if auth.uid() is null then raise exception 'Se requiere una sesión autenticada'; end if;
  select * into v_usuario from public.usuarios
    where auth_id = auth.uid() and activo is true for share;
  if not found then raise exception 'La cuenta no está vinculada a un usuario activo'; end if;
  if p_metodo_pago not in ('plin','cash','fiado') then raise exception 'Método de pago inválido'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta debe incluir al menos un producto';
  end if;
  if exists (
    select 1 from jsonb_array_elements(p_items) as x(value)
    group by (value->>'producto_id') having count(*) > 1
  ) then raise exception 'No repetir productos en líneas distintas'; end if;

  for v_item in
    select x.value from jsonb_array_elements(p_items) x
    order by (x.value->>'producto_id')::integer
  loop
    v_producto_id := (v_item->>'producto_id')::integer;
    v_cantidad := (v_item->>'cantidad')::integer;
    if v_cantidad <= 0 then raise exception 'La cantidad debe ser positiva'; end if;
    select * into v_producto from public.productos
      where id = v_producto_id and activo is true for update;
    if not found then raise exception 'Producto % inexistente o inactivo', v_producto_id; end if;
    if v_producto.stock < v_cantidad then
      raise exception 'Stock insuficiente para % (disponible %, solicitado %)',
        v_producto.nombre, v_producto.stock, v_cantidad;
    end if;
    v_total := v_total + (v_producto.precio * v_cantidad);
  end loop;

  v_cliente_id := nullif(p_extra->>'cliente_id','')::bigint;
  v_estado := case when p_metodo_pago = 'fiado' then 'pendiente' else 'pagado' end;
  if p_metodo_pago = 'fiado' and v_cliente_id is null then
    raise exception 'El fiado requiere cliente';
  end if;
  if p_metodo_pago <> 'fiado' and v_cliente_id is not null then
    raise exception 'cliente_id solo corresponde a una venta fiada';
  end if;
  if v_cliente_id is not null and not exists (
    select 1 from public.clientes where id = v_cliente_id and activo is true
  ) then raise exception 'Cliente inexistente o inactivo'; end if;

  v_monto_yape := nullif(p_extra->>'monto_yape','')::numeric;
  v_numero_operacion := nullif(p_extra->>'numero_operacion','');
  v_fecha_hora := nullif(p_extra->>'fecha_hora','');
  v_nombre_pagador := nullif(p_extra->>'nombre_pagador','');
  v_voucher_url := nullif(p_extra->>'voucher_url','');
  v_monto_recibido := nullif(p_extra->>'monto_recibido','')::numeric;
  v_vuelto := nullif(p_extra->>'vuelto','')::numeric;
  if p_metodo_pago = 'cash' and v_monto_recibido is not null
     and v_monto_recibido < v_total then raise exception 'Monto recibido menor al total'; end if;

  insert into public.ventas
    (usuario_id, total, metodo_pago, estado, cliente_id,
     monto_yape, numero_operacion, fecha_hora, nombre_pagador, voucher_url,
     monto_recibido, vuelto)
  values
    (v_usuario.id, v_total, p_metodo_pago, v_estado, v_cliente_id,
     v_monto_yape, v_numero_operacion, v_fecha_hora, v_nombre_pagador, v_voucher_url,
     v_monto_recibido, v_vuelto)
  returning id into v_venta_id;

  for v_item in
    select x.value from jsonb_array_elements(p_items) x
    order by (x.value->>'producto_id')::integer
  loop
    v_producto_id := (v_item->>'producto_id')::integer;
    v_cantidad := (v_item->>'cantidad')::integer;
    select * into v_producto from public.productos where id = v_producto_id for update;
    insert into public.venta_items
      (venta_id, producto_id, nombre_producto, precio_unitario, cantidad, costo_unitario)
    values
      (v_venta_id, v_producto.id, v_producto.nombre, v_producto.precio,
       v_cantidad, v_producto.costo_promedio);
    update public.productos set stock = stock - v_cantidad where id = v_producto_id;
    insert into public.inventario_movimientos
      (producto_id, tipo, cantidad, stock_anterior, stock_nuevo,
       costo_unitario, venta_id, creado_por)
    values
      (v_producto_id, 'venta', v_cantidad, v_producto.stock,
       v_producto.stock - v_cantidad, v_producto.costo_promedio,
       v_venta_id, v_usuario.id);
  end loop;
  return v_venta_id;
end;
$$;

-- 2. El PIN se verifica en la base y solo para la identidad autenticada.
create or replace function public.rpc_verificar_pin(p_usuario_id uuid, p_pin text)
returns table(id uuid, nombre text, rol text)
language sql
security definer
set search_path = public, pg_temp
as $$
  select u.id, u.nombre, u.rol
  from public.usuarios u
  where u.id = p_usuario_id
    and u.auth_id = auth.uid()
    and u.activo is true
    and u.pin = p_pin
  limit 1;
$$;
revoke all on function public.rpc_verificar_pin(uuid,text) from public, anon;
grant execute on function public.rpc_verificar_pin(uuid,text) to authenticated;

-- 3. Retira PIN de la lectura directa. Los clientes solo necesitan estos campos.
revoke all on table public.usuarios from public, anon, authenticated;
grant select (id, nombre, rol, activo, auth_id) on public.usuarios to authenticated;

-- 4. Quita políticas/permisos abiertos y aplica políticas vinculadas a Auth.
-- Ningún cambio elimina filas. Las funciones SECURITY DEFINER anteriores
-- mantienen las escrituras transaccionales.
alter table public.productos enable row level security;
alter table public.categorias enable row level security;
alter table public.compras enable row level security;
alter table public.costos enable row level security;
alter table public.ventas enable row level security;
alter table public.venta_items enable row level security;
alter table public.clientes enable row level security;
alter table public.fiado_pagos enable row level security;
alter table public.usuarios enable row level security;

drop policy if exists auth_only on public.productos;
drop policy if exists auth_only on public.categorias;
drop policy if exists auth_only on public.compras;
drop policy if exists auth_only on public.costos;
drop policy if exists auth_only on public.ventas;
drop policy if exists auth_only on public.venta_items;
drop policy if exists auth_only on public.usuarios;
drop policy if exists auth_only on public.clientes;
drop policy if exists auth_only on public.fiado_pagos;
drop policy if exists clientes_all on public.clientes;
drop policy if exists compras_all on public.compras;
drop policy if exists fiado_pagos_all on public.fiado_pagos;
drop policy if exists fiado_pagos_insert_active on public.fiado_pagos;
drop policy if exists costos_select on public.costos;
drop policy if exists costos_insert on public.costos;
drop policy if exists costos_update on public.costos;
drop policy if exists costos_delete on public.costos;

drop policy if exists productos_select_active on public.productos;
create policy productos_select_active on public.productos for select to authenticated
  using (exists (select 1 from public.usuarios u where u.auth_id = (select auth.uid()) and u.activo));
drop policy if exists productos_insert_admin on public.productos;
create policy productos_insert_admin on public.productos for insert to authenticated
  with check (exists (select 1 from public.usuarios u where u.auth_id = (select auth.uid()) and u.activo and u.rol = 'admin'));
drop policy if exists productos_update_admin on public.productos;
create policy productos_update_admin on public.productos for update to authenticated
  using (exists (select 1 from public.usuarios u where u.auth_id = (select auth.uid()) and u.activo and u.rol = 'admin'))
  with check (exists (select 1 from public.usuarios u where u.auth_id = (select auth.uid()) and u.activo and u.rol = 'admin'));

drop policy if exists categorias_select_active on public.categorias;
create policy categorias_select_active on public.categorias for select to authenticated
  using (exists (select 1 from public.usuarios u where u.auth_id = (select auth.uid()) and u.activo));

drop policy if exists compras_select_active on public.compras;
create policy compras_select_active on public.compras for select to authenticated
  using (exists (select 1 from public.usuarios u where u.auth_id = (select auth.uid()) and u.activo));

drop policy if exists costos_select_active on public.costos;
create policy costos_select_active on public.costos for select to authenticated
  using (exists (select 1 from public.usuarios u where u.auth_id = (select auth.uid()) and u.activo));

drop policy if exists ventas_select_active on public.ventas;
create policy ventas_select_active on public.ventas for select to authenticated
  using (exists (select 1 from public.usuarios u where u.auth_id = (select auth.uid()) and u.activo));
drop policy if exists ventas_update_fiado_estado on public.ventas;

drop policy if exists venta_items_select_active on public.venta_items;
create policy venta_items_select_active on public.venta_items for select to authenticated
  using (exists (select 1 from public.usuarios u where u.auth_id = (select auth.uid()) and u.activo));

drop policy if exists clientes_select_active on public.clientes;
create policy clientes_select_active on public.clientes for select to authenticated
  using (exists (select 1 from public.usuarios u where u.auth_id = (select auth.uid()) and u.activo));
drop policy if exists clientes_insert_active on public.clientes;
create policy clientes_insert_active on public.clientes for insert to authenticated
  with check (exists (select 1 from public.usuarios u where u.auth_id = (select auth.uid()) and u.activo));

drop policy if exists fiado_pagos_select_active on public.fiado_pagos;
create policy fiado_pagos_select_active on public.fiado_pagos for select to authenticated
  using (exists (select 1 from public.usuarios u where u.auth_id = (select auth.uid()) and u.activo));
drop policy if exists usuarios_select_self on public.usuarios;
drop policy if exists usuarios_select_active on public.usuarios;
create policy usuarios_select_active on public.usuarios for select to authenticated
  using (activo is true);

-- Table grants further limit which columns clients can mutate. Stock and
-- costo_promedio are writable only inside the security-definer RPCs.
revoke all on table public.productos, public.categorias, public.compras,
  public.costos, public.ventas, public.venta_items, public.clientes,
  public.fiado_pagos, public.inventario_movimientos from public, anon;
revoke all on table public.productos, public.categorias, public.compras,
  public.costos, public.ventas, public.venta_items, public.clientes,
  public.fiado_pagos, public.inventario_movimientos from authenticated;

grant select on public.productos, public.categorias, public.compras, public.costos,
  public.ventas, public.venta_items, public.clientes, public.fiado_pagos,
  public.inventario_movimientos to authenticated;
grant insert (nombre, categoria_id, precio, imagen_url, activo, unidad_compra,
  unidades_por_presentacion, unidad_venta) on public.productos to authenticated;
grant update (nombre, categoria_id, precio, imagen_url, activo, unidad_compra,
  unidades_por_presentacion, unidad_venta) on public.productos to authenticated;
grant insert (nombre, telefono) on public.clientes to authenticated;
revoke insert on public.fiado_pagos from authenticated;
revoke update (estado) on public.ventas from authenticated;

commit;

-- Verificación: debe mostrar pagado en la función y pin solo en su RPC.
select routine_name
from information_schema.routines
where routine_schema = 'public'
  and routine_name in ('rpc_registrar_venta','rpc_verificar_pin')
order by routine_name;

select tablename, policyname, roles, cmd
from pg_policies
where schemaname = 'public'
  and tablename in ('productos','compras','costos','ventas','venta_items','usuarios','clientes','fiado_pagos')
order by tablename, policyname;

select
  has_table_privilege('anon', 'public.costos', 'select') as anon_puede_leer_costos,
  has_table_privilege('anon', 'public.productos', 'update') as anon_puede_actualizar_productos,
  has_column_privilege('authenticated', 'public.usuarios', 'pin', 'select') as autenticado_puede_leer_pin,
  has_column_privilege('authenticated', 'public.productos', 'stock', 'update') as autenticado_puede_editar_stock_directamente;

select pg_get_functiondef('public.rpc_registrar_venta(text,jsonb,jsonb)'::regprocedure)
  like '%pagado%' as rpc_venta_contiene_estado_pagado;
