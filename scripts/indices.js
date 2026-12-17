// ==============================================================================
// scripts/indices.js
// Creacion de indices basados en patrones de acceso y la regla ESR
// (Equality, Sort, Range) + verificacion con explain("executionStats").
// Ejecutar conectado como admin o dbAdmin de nochepass_db:
//   mongosh "mongodb://admin_nochepass@127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/?replicaSet=rs0&authSource=admin" --file scripts/indices.js
// ==============================================================================

const bd = db.getSiblingDB("nochepass_db");

// ------------------------------------------------------------------------------
// 1. Coleccion: eventos
// ------------------------------------------------------------------------------
// Evita codigos de evento duplicados
bd.eventos.createIndex({ codigo: 1 }, { unique: true, name: "ux_eventos_codigo" });

// Patron de acceso: listar eventos por estado ordenados cronologicamente (E + S/R)
bd.eventos.createIndex({ estado: 1, fecha_inicio: 1 }, { name: "ix_eventos_estado_fecha" });

// ------------------------------------------------------------------------------
// 2. Coleccion: productos_combos
// ------------------------------------------------------------------------------
// Evita SKUs duplicados en la carta de barra
bd.productos_combos.createIndex({ sku: 1 }, { unique: true, name: "ux_productos_sku" });

// Patron de acceso (ESR + Indice parcial): carta activa filtrada por categoria y ordenada/rango por precio
bd.productos_combos.createIndex(
  { categoria: 1, precio_lista: 1 },
  {
    partialFilterExpression: { activo: true },
    name: "ix_productos_activos_cat_precio"
  }
);

// Indice multiclave (multikey) sobre el arreglo de etiquetas para filtros de barra
bd.productos_combos.createIndex({ etiquetas: 1 }, { name: "ix_productos_etiquetas" });

// ------------------------------------------------------------------------------
// 3. Coleccion: tickets_consumiciones
// ------------------------------------------------------------------------------
// Evita QR duplicados y acelera el escaneo en puerta/barra (busqueda exacta O(log N))
bd.tickets_consumiciones.createIndex({ codigo_qr: 1 }, { unique: true, name: "ux_tickets_qr" });

// Patron de acceso (ESR): tickets de un evento por estado, ordenados por fecha de emision descendente
//   Equality: evento.evento_id, estado | Sort: fecha_emision (-1)
bd.tickets_consumiciones.createIndex(
  { "evento.evento_id": 1, estado: 1, fecha_emision: -1 },
  { name: "ix_tickets_evento_estado_fecha" }
);

// Busqueda rapida por alias del titular en soporte en puerta
bd.tickets_consumiciones.createIndex({ "titular.alias": 1 }, { name: "ix_tickets_alias" });

// ------------------------------------------------------------------------------
// 4. Coleccion: canjes_barra
// ------------------------------------------------------------------------------
// Evita comprobantes duplicados en reintentos de red
bd.canjes_barra.createIndex({ codigo_comprobante: 1 }, { unique: true, name: "ux_canjes_comprobante" });

// Patron de acceso (ESR): auditoria de retiros por evento y barra en rango horario
//   Equality: evento_id, barra.codigo | Sort/Range: fecha_canje (-1)
bd.canjes_barra.createIndex(
  { evento_id: 1, "barra.codigo": 1, fecha_canje: -1 },
  { name: "ix_canjes_evento_barra_fecha" }
);

// Patron de acceso: historial de canjes de un ticket y soporte para $lookup desde tickets
bd.canjes_barra.createIndex({ ticket_id: 1, fecha_canje: -1 }, { name: "ix_canjes_ticket_fecha" });

print("[OK] Indices creados correctamente en nochepass_db.");

// ------------------------------------------------------------------------------
// Verificacion del plan de ejecucion con explain("executionStats")
// ------------------------------------------------------------------------------
print("\n--- Verificacion explain() sobre tickets_consumiciones (ESR) ---");
const planTickets = bd.tickets_consumiciones
  .find({
    "evento.evento_id": ObjectId("674f10000000000000000103"),
    estado: "activo"
  })
  .sort({ fecha_emision: -1 })
  .explain("executionStats");

printjson({
  winningPlanStage: planTickets.queryPlanner.winningPlan.stage,
  nReturned: planTickets.executionStats.nReturned,
  totalKeysExamined: planTickets.executionStats.totalKeysExamined,
  totalDocsExamined: planTickets.executionStats.totalDocsExamined
});
