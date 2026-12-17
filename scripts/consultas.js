// ==============================================================================
// scripts/consultas.js
// Las 8 consultas MQL obligatorias (5 de lectura + 3 de escritura) comentadas
// linea por linea, ejecutadas con el usuario de aplicacion (app_nochepass)
// contra el Replica Set.
//
// Ejecucion:
//   mongosh "mongodb://app_nochepass@127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/nochepass_db?replicaSet=rs0&authSource=nochepass_db" --file scripts/consultas.js
// ==============================================================================

// Seleccionamos la base de datos del proyecto
const bd = db.getSiblingDB("nochepass_db");

// ==============================================================================
// CONSULTAS DE LECTURA (5 obligatorias)
// ==============================================================================

// ------------------------------------------------------------------------------
// Lectura 1: Filtro por coincidencia exacta
// Problema de negocio: Al escanear un codigo QR en puerta o barra, el sistema
// debe recuperar de forma exacta e inmediata la ficha del ticket para validar
// su estado y saldo disponible.
// ------------------------------------------------------------------------------
print("\n=== LECTURA 1: Busqueda exacta de ticket por codigo QR ===");
const lectura1 = bd.tickets_consumiciones.findOne({
  codigo_qr: "NP-2026-0001" // Coincidencia exacta aprovechando el indice unico ux_tickets_qr
});
printjson(lectura1);

// ------------------------------------------------------------------------------
// Lectura 2: Operadores de comparacion ($in y $lt) sobre categoria y stock
// Problema de negocio: El encargado de deposito necesita identificar que tragos
// o botellas activos tienen stock menor a 30 unidades antes de abrir puertas
// para reponer las heladeras de barra.
// ------------------------------------------------------------------------------
print("\n=== LECTURA 2: Productos activos de trago/botella con stock critico (< 30) ===");
const lectura2 = bd.productos_combos
  .find({
    activo: true,                                      // Solo productos habilitados en carta
    categoria: { $in: ["trago", "botella"] },          // Operador de pertenencia a lista
    stock_disponible: { $lt: 30 }                      // Operador de comparacion numerica
  })
  .sort({ stock_disponible: 1 })                       // Ordena de menor a mayor stock
  .toArray();
printjson(lectura2);

// ------------------------------------------------------------------------------
// Lectura 3: Propiedades anidadas con notacion de punto (dot notation)
// Problema de negocio: Control de acceso VIP requiere listar todos los tickets
// activos de categoria 'vip' emitidos para el evento en curso 'Session House Verano'.
// ------------------------------------------------------------------------------
print("\n=== LECTURA 3: Tickets VIP activos de un evento usando dot notation ===");
const lectura3 = bd.tickets_consumiciones
  .find({
    "evento.evento_id": ObjectId("674f10000000000000000103"), // Referencia anidada al evento
    "titular.categoria_pase": "vip",                          // Propiedad anidada en titular
    estado: "activo"                                          // Estado vigente del pase
  })
  .toArray();
printjson(lectura3);

// ------------------------------------------------------------------------------
// Lectura 4: Proyeccion de campos excluyendo explicitamente el _id
// Problema de negocio: Las pantallas digitales de la barra deben mostrar solo
// nombre, categoria y precio de los productos activos, sin exponer IDs internos
// ni stock operativo al publico.
// ------------------------------------------------------------------------------
print("\n=== LECTURA 4: Carta publica de barra (proyeccion sin _id) ===");
const lectura4 = bd.productos_combos
  .find(
    { activo: true },                                  // Filtro: solo carta activa
    { _id: 0, nombre: 1, categoria: 1, precio_lista: 1 } // Inclusion + exclusion explicita de _id
  )
  .sort({ categoria: 1, precio_lista: 1 })             // Orden alfabetico y por precio
  .toArray();
printjson(lectura4);

// ------------------------------------------------------------------------------
// Lectura 5: Filtro sobre elementos de una lista con $elemMatch
// Problema de negocio: El bartender o sistema de promociones busca tickets
// vigentes que todavia tengan al menos 1 combo sin canjear dentro de su lista
// de consumiciones (ambas condiciones deben cumplirse en el MISMO elemento).
// ------------------------------------------------------------------------------
print("\n=== LECTURA 5: Tickets con combos pendientes de retiro ($elemMatch) ===");
const lectura5 = bd.tickets_consumiciones
  .find(
    {
      estado: { $in: ["activo", "parcialmente_canjeado"] },
      consumiciones_disponibles: {
        $elemMatch: {
          tipo: "combo",                               // El mismo item debe ser combo
          cantidad_restante: { $gte: 1 }               // y tener saldo restante >= 1
        }
      }
    },
    { _id: 0, codigo_qr: 1, "titular.alias": 1, consumiciones_disponibles: 1 }
  )
  .toArray();
printjson(lectura5);

// ==============================================================================
// OPERACIONES DE ESCRITURA (3 obligatorias)
// ==============================================================================

// ------------------------------------------------------------------------------
// Escritura 1: Actualizacion con $set modificando un campo y agregando uno nuevo
// Problema de negocio: Se actualiza el precio de lista del Fernet con Cola 500ml
// a $9.000 y se agrega el campo nuevo 'etiqueta_promo' para destacarlo en carta.
// ------------------------------------------------------------------------------
print("\n=== ESCRITURA 1: Actualizacion con $set (modifica campo y agrega propiedad) ===");
const escritura1 = bd.productos_combos.updateOne(
  { sku: "BEB-FER-500" },                              // Filtro estricto por SKU unico
  {
    $set: {
      precio_lista: 9000,                              // Modifica campo existente
      etiqueta_promo: "Mas pedido en Barra Central",   // Agrega propiedad nueva (schema-less)
      actualizado_en: new Date()                       // Marca horaria de actualizacion
    }
  }
);
printjson(escritura1);
printjson(bd.productos_combos.findOne({ sku: "BEB-FER-500" }, { _id: 0, sku: 1, precio_lista: 1, etiqueta_promo: 1 }));

// ------------------------------------------------------------------------------
// Escritura 2: Actualizacion atomica con $inc sobre un contador numerico
// Problema de negocio: Ingresa un lote de reposicion de 25 unidades para el
// producto 'Daiquiri de Frutilla Frozen' (stock critico) sin riesgo de pisar
// descuentos concurrentes de barra.
// ------------------------------------------------------------------------------
print("\n=== ESCRITURA 2: Incremento atomico de stock con $inc ===");
const stockAntes = bd.productos_combos.findOne({ sku: "BEB-DAI-400" }, { _id: 0, sku: 1, stock_disponible: 1 });
print("Antes:");
printjson(stockAntes);

const escritura2 = bd.productos_combos.updateOne(
  { sku: "BEB-DAI-400" },                              // Filtro exacto por SKU
  {
    $inc: { stock_disponible: 25 },                    // Suma atomica en el servidor
    $currentDate: { actualizado_en: true }             // Sella fecha/hora del servidor
  }
);
printjson(escritura2);

const stockDespues = bd.productos_combos.findOne({ sku: "BEB-DAI-400" }, { _id: 0, sku: 1, stock_disponible: 1 });
print("Despues:");
printjson(stockDespues);

// ------------------------------------------------------------------------------
// Escritura 3: Eliminacion segura (deleteOne) verificada antes con countDocuments/find
// Problema de negocio: Depurar un ticket de prueba anulado ('NP-TEST-ELIMINAR-01')
// asegurando previamente con findOne y countDocuments que existe exactamente 1
// registro coincidente y en estado 'anulado'.
// ------------------------------------------------------------------------------
print("\n=== ESCRITURA 3: Eliminacion segura con verificacion previa ===");
const filtroBaja = { codigo_qr: "NP-TEST-ELIMINAR-01", estado: "anulado" };

// Paso previo obligatorio: verificar cantidad y documento exacto antes de borrar
const cantidadPrevia = bd.tickets_consumiciones.countDocuments(filtroBaja);
const docPrevio = bd.tickets_consumiciones.findOne(filtroBaja, { codigo_qr: 1, estado: 1, "titular.alias": 1 });
print(`Coincidencias antes de eliminar: ${cantidadPrevia}`);
printjson(docPrevio);

if (cantidadPrevia === 1) {
  const escritura3 = bd.tickets_consumiciones.deleteOne(filtroBaja);
  print("Resultado deleteOne:");
  printjson(escritura3);
} else {
  print("[AVISO] No se ejecuto deleteOne porque el documento ya fue eliminado o hay mas de 1 coincidencia.");
}
