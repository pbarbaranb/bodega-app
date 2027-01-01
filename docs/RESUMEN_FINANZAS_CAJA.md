# Finanzas y Caja

## Alcance

La pestaña Finanzas se organiza en Caja, Análisis financiero y Asesor de crecimiento. Caja registra saldos de efectivo, Yape y Plin; fondo para vuelto; aperturas y cierres; movimientos manuales; transferencias; vouchers revisados; compras; pagos de ventas y cobros de fiados. El consumo personal registra salida de inventario sin ingreso en Caja.

Los vouchers leídos con Gemini quedan como borrador en pantalla. Solo se registran cuando una persona revisa y confirma el importe, fecha, operación y medio. El número de operación y las referencias de venta o abono tienen restricciones de unicidad para prevenir duplicados.

## Migración de base de datos

1. Revisa primero `docs/SQL_FINANZAS_CAJA.sql` y confirma que `docs/SQL_PRODUCCION_INVENTARIO.sql` ya está instalado.
2. Ejecuta la migración de Finanzas manualmente en Supabase SQL Editor en el proyecto correcto.
3. Confirma las consultas de verificación que están al final del archivo.
4. Abre Caja y registra los saldos realmente contados. Esta primera apertura establece saldos de inicio sin crear ventas o cobros históricos ficticios.

La migración es aditiva: añade columnas, tablas, índices, políticas y funciones; conserva datos e historial existente. No se ejecuta desde la aplicación. No correrla en producción sin revisar el SQL y contar con el respaldo habitual del proyecto.

## Reglas de registro

- Las ventas pagadas registran solo el importe confirmado en su cuenta.
- Una venta parcialmente pagada crea un fiado por el saldo y un cobro por lo recibido.
- Registrar un pago de fiado agrega dinero a Caja y reduce la deuda, sin crear otra venta.
- Las compras descuentan el importe pagado de la cuenta elegida. Si el pago queda en blanco, se considera pagado el costo total de esa compra; ingresar cero deja el pago pendiente.
- Los aportes personales no se consideran ganancia; los retiros y reinversiones no se clasifican como gastos operativos.
- Una transferencia genera una salida y una entrada por el mismo importe.
- El fondo para vuelto se muestra por separado, pero forma parte del efectivo contado.
- El análisis distingue ventas, cobros, deuda, costo vendido, inventario y liquidez. Las líneas sin costo conocido no se presentan como ganancia calculada.

## Validación manual recomendada después de instalar

Usa montos pequeños y verifica: apertura con fondo; venta en efectivo; pago Yape y Plin; pago parcial con cliente; abono de fiado; compra pagada completa y parcial; transferencia; gasto, aporte, retiro y reinversión; ajuste del fondo para vuelto; consumo personal; lectura y confirmación de voucher; detección de una operación duplicada; cierre con diferencias. Confirma que los saldos y el inventario concuerden y revisa los registros en el historial.
