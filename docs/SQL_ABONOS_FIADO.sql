-- Registra abonos de fiado y recalcula el estado de las ventas del cliente.
-- Ejecutar en Supabase SQL Editor. No modifica políticas ni grants de tablas.
create or replace function public.rpc_registrar_abono(
  p_cliente_id bigint,
  p_monto numeric,
  p_metodo text,
  p_nota text
) returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_saldo numeric;
  v_pagado numeric;
  v_acum numeric := 0;
  v_monto numeric;
  v_cliente_id bigint;
  v_venta record;
begin
  if not exists (
    select 1 from public.usuarios
    where auth_id = auth.uid() and activo is true
  ) then
    raise exception 'Sin permiso';
  end if;
  if p_metodo is null or p_metodo not in ('plin','cash') then
    raise exception 'Método inválido';
  end if;
  if p_monto is null or p_monto <= 0 then
    raise exception 'Monto inválido';
  end if;
  v_monto := round(p_monto, 2);
  if v_monto <= 0 then raise exception 'Monto inválido'; end if;

  -- Serializa abonos concurrentes del mismo cliente para no sobrepasar deuda.
  select c.id into v_cliente_id
  from public.clientes c
  where c.id = p_cliente_id and c.activo is true
  for update;
  if not found then raise exception 'Cliente inexistente o inactivo'; end if;

  select
    coalesce((
      select sum(v.total) from public.ventas v
      where v.cliente_id = p_cliente_id and v.metodo_pago = 'fiado'
    ), 0)
    - coalesce((
      select sum(fp.monto) from public.fiado_pagos fp
      where fp.cliente_id = p_cliente_id
    ), 0)
  into v_saldo;
  v_saldo := round(v_saldo, 2);

  if v_monto > v_saldo then
    raise exception 'El abono (%) supera la deuda pendiente (%)', v_monto, v_saldo;
  end if;

  insert into public.fiado_pagos (cliente_id, monto, metodo_pago, nota)
  values (p_cliente_id, v_monto, p_metodo, nullif(trim(p_nota), ''));

  select coalesce(sum(fp.monto), 0) into v_pagado
  from public.fiado_pagos fp
  where fp.cliente_id = p_cliente_id;

  for v_venta in
    select v.id, v.total
    from public.ventas v
    where v.cliente_id = p_cliente_id and v.metodo_pago = 'fiado'
    order by v.created_at, v.id
  loop
    v_acum := v_acum + v_venta.total;
    update public.ventas
    set estado = case when v_acum <= v_pagado + 0.001 then 'pagado' else 'pendiente' end
    where id = v_venta.id;
  end loop;
end;
$$;

revoke all on function public.rpc_registrar_abono(bigint,numeric,text,text) from public, anon;
grant execute on function public.rpc_registrar_abono(bigint,numeric,text,text) to authenticated;
