-- Fase previa para probar localmente sin interrumpir la app publicada.
-- Corrige el estado de ventas y agrega la verificación segura del PIN.
-- No cambia políticas ni privilegios existentes.

begin;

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

commit;
