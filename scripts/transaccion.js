// ==============================================================================
// scripts/transaccion.js
// Transaccion ACID multi-documento en NochePass usando session.startTransaction().
// IMPORTANTE:
//   1) Ejecutar con los 3 nodos del Replica Set funcionando (en PSA, w: "majority"
//      requiere que ambos nodos con datos esten activos).
//   2) Ejecutar con el usuario de aplicacion (app_nochepass), nunca el admin.
//
// Ejecucion:
//   mongosh "mongodb://app_nochepass@127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/nochepass_db?replicaSet=rs0&authSource=nochepass_db" --file scripts/transaccion.js
// ==============================================================================

const bdConsulta = db.getSiblingDB("nochepass_db");

/**
 * Imprime una foto resumida del estado de ticket, producto y evento
 * para evidenciar el ANTES y DESPUES de cada escenario.
 */
function mostrarEstadoActual(etiqueta, codigoQr, skuProducto, eventoId) {
  const ticket = bdConsulta.tickets_consumiciones.findOne(
    { codigo_qr: codigoQr },
    { _id: 0, codigo_qr: 1, estado: 1, canjes_totales: 1, consumiciones_disponibles: 1 }
  );
  const producto = bdConsulta.productos_combos.findOne(
    { sku: skuProducto },
    { _id: 0, sku: 1, nombre: 1, stock_disponible: 1, activo: 1 }
  );
  const evento = bdConsulta.eventos.findOne(
    { _id: eventoId },
    { _id: 0, codigo: 1, nombre: 1, metricas_precalculadas: 1 }
  );

  print(`\n--- ${etiqueta} ---`);
  print("Ticket:");
  printjson(ticket);
  print("Producto:");
  printjson(producto);
  print("Evento:");
  printjson(evento);
}

/**
 * Proceso critico de canje en barra dentro de una transaccion ACID:
 *   Paso 1: Descontar saldo del ticket (tickets_consumiciones)
 *   Paso 2: Descontar stock fisico del catalogo (productos_combos)
 *   Paso 3: Registrar comprobante inmutable (canjes_barra)
 *   Paso 4: Actualizar metrica precalculada del evento (eventos)
 */
function ejecutarCanjeACID({
  codigoQr,
  productoId,
  skuProducto,
  eventoId,
  cantidad,
  barra,
  bartenderCodigo,
  codigoComprobante
}) {
  // Todas las operaciones deben usar la base obtenida desde la sesion
  const sesion = db.getMongo().startSession();
  const bdTx = sesion.getDatabase("nochepass_db");
  const ahora = new Date();

  sesion.startTransaction({
    readConcern: { level: "snapshot" },
    writeConcern: { w: "majority" }
  });

  try {
    // Paso 1: Validar y descontar saldo en el ticket del asistente
    const resTicket = bdTx.tickets_consumiciones.updateOne(
      {
        codigo_qr: codigoQr,
        "evento.evento_id": eventoId,
        estado: { $in: ["activo", "parcialmente_canjeado"] },
        consumiciones_disponibles: {
          $elemMatch: {
            producto_id: productoId,
            cantidad_restante: { $gte: cantidad }
          }
        }
      },
      {
        $inc: {
          "consumiciones_disponibles.$.cantidad_restante": -cantidad,
          canjes_totales: 1
        },
        $set: {
          estado: "parcialmente_canjeado",
          ultimo_canje_en: ahora
        }
      }
    );

    if (resTicket.modifiedCount === 0) {
      throw new Error(`Saldo insuficiente o ticket invalido (${codigoQr}).`);
    }

    // Paso 2: Validar producto activo y descontar stock operativo en barra
    const prodActual = bdTx.productos_combos.findOne(
      { _id: productoId },
      { nombre: 1, stock_disponible: 1, activo: 1 }
    );

    const resStock = bdTx.productos_combos.updateOne(
      {
        _id: productoId,
        activo: true,
        stock_disponible: { $gte: cantidad }
      },
      {
        $inc: { stock_disponible: -cantidad },
        $set: { actualizado_en: ahora }
      }
    );

    if (resStock.modifiedCount === 0) {
      throw new Error(
        `Regla de negocio violada: sin stock o producto inactivo (${skuProducto}).`
      );
    }

    // Paso 3: Insertar comprobante en la bitacora canjes_barra
    bdTx.canjes_barra.insertOne({
      codigo_comprobante: codigoComprobante,
      fecha_canje: ahora,
      estado: "confirmado",
      ticket_id: bdTx.tickets_consumiciones.findOne({ codigo_qr: codigoQr }, { _id: 1 })._id,
      evento_id: eventoId,
      barra: barra,
      bartender_codigo: bartenderCodigo,
      items_retirados: [
        {
          producto_id: productoId,
          nombre_snapshot: prodActual.nombre,
          cantidad: cantidad
        }
      ],
      unidades_totales: cantidad
    });

    // Paso 4: Incrementar contador precalculado de canjes del evento
    bdTx.eventos.updateOne(
      { _id: eventoId },
      { $inc: { "metricas_precalculadas.canjes_realizados": 1 } }
    );

    // Confirmar atomicamente las 4 colecciones
    sesion.commitTransaction();
    print(`\n[COMMIT OK] Transaccion confirmada. Comprobante: ${codigoComprobante}`);
  } catch (err) {
    // Ante cualquier fallo de regla de negocio o escritura, revertir todo
    sesion.abortTransaction();
    print(`\n[ABORT / ROLLBACK] Transaccion cancelada: ${err.message}`);
  } finally {
    sesion.endSession();
  }
}

// ==============================================================================
// ESCENARIO 1: EXITO (commitTransaction)
// Canje de 1 Gin Tonic Frutos Rojos (BEB-GIN-450) con ticket VIP NP-2026-0002
// ==============================================================================
print("\n==================================================================");
print(" ESCENARIO 1: TRANSACCION EXITOSA (COMMIT)");
print("==================================================================");

const eventoId = ObjectId("674f10000000000000000103");
const ginId = ObjectId("674f20000000000000000202");
const comprobanteOk = "CNJ-ACID-OK-" + Date.now();

mostrarEstadoActual("ANTES DEL ESCENARIO 1", "NP-2026-0002", "BEB-GIN-450", eventoId);

ejecutarCanjeACID({
  codigoQr: "NP-2026-0002",
  productoId: ginId,
  skuProducto: "BEB-GIN-450",
  eventoId: eventoId,
  cantidad: 1,
  barra: { codigo: "BAR-02", nombre: "Barra VIP Norte" },
  bartenderCodigo: "BART-201",
  codigoComprobante: comprobanteOk
});

mostrarEstadoActual("DESPUES DEL ESCENARIO 1", "NP-2026-0002", "BEB-GIN-450", eventoId);
print("Comprobante generado en canjes_barra:");
printjson(bdConsulta.canjes_barra.findOne({ codigo_comprobante: comprobanteOk }));

// ==============================================================================
// ESCENARIO 2: FALLO PROVOCADO (abortTransaction)
// El ticket NP-2026-0005 tiene saldo para 1 Whisky (BEB-WHI-750), por lo que
// el Paso 1 modifica el ticket dentro de la sesion, pero el Paso 2 falla porque
// BEB-WHI-750 tiene stock_disponible: 0 y activo: false. Se verifica rollback total.
// ==============================================================================
print("\n==================================================================");
print(" ESCENARIO 2: FALLO PROVOCADO (ROLLBACK / ABORT)");
print("==================================================================");

const whiskyId = ObjectId("674f20000000000000000212");
const comprobanteFail = "CNJ-ACID-FAIL-" + Date.now();

mostrarEstadoActual("ANTES DEL ESCENARIO 2", "NP-2026-0005", "BEB-WHI-750", eventoId);

ejecutarCanjeACID({
  codigoQr: "NP-2026-0005",
  productoId: whiskyId,
  skuProducto: "BEB-WHI-750",
  eventoId: eventoId,
  cantidad: 1,
  barra: { codigo: "BAR-01", nombre: "Barra Central" },
  bartenderCodigo: "BART-101",
  codigoComprobante: comprobanteFail
});

mostrarEstadoActual("DESPUES DEL ESCENARIO 2 (BD INTACTA)", "NP-2026-0005", "BEB-WHI-750", eventoId);
print("Verificacion de comprobante inexistente en canjes_barra (debe ser null):");
printjson(bdConsulta.canjes_barra.findOne({ codigo_comprobante: comprobanteFail }));
