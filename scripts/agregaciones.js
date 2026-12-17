// ==============================================================================
// scripts/agregaciones.js
// Pipelines de agregacion para reportes operativos del boliche.
// Ejecutar conectado al Replica Set con el usuario de aplicacion (app_nochepass):
//   mongosh "mongodb://app_nochepass@127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/nochepass_db?replicaSet=rs0&authSource=nochepass_db" --file scripts/agregaciones.js
// ==============================================================================

const bd = db.getSiblingDB("nochepass_db");

// ------------------------------------------------------------------------------
// Reporte 1: Ranking de productos/combos mas canjeados ($match + $unwind + $group + $sort)
// ------------------------------------------------------------------------------
print("\n=== REPORTE 1: Ranking de consumiciones retiradas en canjes confirmados ===");
const rankingConsumiciones = bd.canjes_barra.aggregate([
  { $match: { estado: "confirmado" } },
  { $unwind: "$items_retirados" },
  {
    $group: {
      _id: "$items_retirados.nombre_snapshot",
      unidades_despachadas: { $sum: "$items_retirados.cantidad" },
      apariciones_en_pedidos: { $sum: 1 }
    }
  },
  { $sort: { unidades_despachadas: -1, _id: 1 } }
]).toArray();
printjson(rankingConsumiciones);

// ------------------------------------------------------------------------------
// Reporte 2: Carga operativa por barra ($match + $group + $sort)
// ------------------------------------------------------------------------------
print("\n=== REPORTE 2: Volumen de atencion por punto de barra ===");
const cargaPorBarra = bd.canjes_barra.aggregate([
  { $match: { estado: "confirmado" } },
  {
    $group: {
      _id: { codigo: "$barra.codigo", nombre: "$barra.nombre" },
      cantidad_canjes: { $sum: 1 },
      unidades_totales: { $sum: "$unidades_totales" }
    }
  },
  { $sort: { unidades_totales: -1 } }
]).toArray();
printjson(cargaPorBarra);

// ------------------------------------------------------------------------------
// Reporte 3: Auditoria de canjes enriquecida con titular del ticket ($lookup)
// ------------------------------------------------------------------------------
print("\n=== REPORTE 3: Ultimos 5 canjes con alias y categoria del titular ($lookup) ===");
const auditoriaCanjes = bd.canjes_barra.aggregate([
  { $sort: { fecha_canje: -1 } },
  { $limit: 5 },
  {
    $lookup: {
      from: "tickets_consumiciones",
      localField: "ticket_id",
      foreignField: "_id",
      as: "ticket_info"
    }
  },
  { $unwind: "$ticket_info" },
  {
    $project: {
      _id: 0,
      codigo_comprobante: 1,
      estado: 1,
      fecha_canje: 1,
      barra: "$barra.nombre",
      codigo_qr: "$ticket_info.codigo_qr",
      titular_alias: "$ticket_info.titular.alias",
      categoria_pase: "$ticket_info.titular.categoria_pase",
      unidades_totales: 1
    }
  }
]).toArray();
printjson(auditoriaCanjes);

// ------------------------------------------------------------------------------
// Reporte 4: Tablero multipanel de carta y stock ($facet + $bucket)
// ------------------------------------------------------------------------------
print("\n=== REPORTE 4: Resumen de carta activa ($facet) ===");
const tableroCarta = bd.productos_combos.aggregate([
  { $match: { activo: true } },
  {
    $facet: {
      porCategoria: [
        {
          $group: {
            _id: "$categoria",
            productos: { $sum: 1 },
            stock_total: { $sum: "$stock_disponible" }
          }
        },
        { $sort: { stock_total: -1 } }
      ],
      porRangoPrecio: [
        {
          $bucket: {
            groupBy: "$precio_lista",
            boundaries: [0, 8000, 15000, 35000, 100000],
            default: "otros",
            output: {
              cantidad: { $sum: 1 },
              nombres: { $push: "$nombre" }
            }
          }
        }
      ],
      totalesGenerales: [
        {
          $group: {
            _id: null,
            items_activos: { $sum: 1 },
            stock_global: { $sum: "$stock_disponible" }
          }
        }
      ]
    }
  }
]).toArray();
printjson(tableroCarta);
