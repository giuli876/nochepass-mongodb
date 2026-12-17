// ==============================================================================
// scripts/validaciones.js
// Validacion de esquemas ($jsonSchema) para las 4 colecciones de nochepass_db.
// Ejecutar en mongosh conectado al Replica Set (como usuario admin o dbAdmin):
//   mongosh "mongodb://admin_nochepass@127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/?replicaSet=rs0&authSource=admin" --file scripts/validaciones.js
// ==============================================================================

const bd = db.getSiblingDB("nochepass_db");

/**
 * Crea la coleccion con $jsonSchema si no existe, o actualiza su validador
 * mediante collMod si ya fue creada (por ejemplo, al importar JSON en Compass).
 */
function aplicarValidacion(nombreColeccion, schema) {
  const existe = bd.getCollectionNames().includes(nombreColeccion);

  if (!existe) {
    bd.createCollection(nombreColeccion, {
      validator: { $jsonSchema: schema },
      validationLevel: "strict",
      validationAction: "error"
    });
    print(`[OK] Coleccion '${nombreColeccion}' creada con validacion $jsonSchema.`);
  } else {
    bd.runCommand({
      collMod: nombreColeccion,
      validator: { $jsonSchema: schema },
      validationLevel: "strict",
      validationAction: "error"
    });
    print(`[OK] Validador $jsonSchema aplicado con collMod a '${nombreColeccion}'.`);
  }
}

// ------------------------------------------------------------------------------
// 1. Esquema para coleccion: eventos
// ------------------------------------------------------------------------------
const schemaEventos = {
  bsonType: "object",
  required: [
    "codigo",
    "nombre",
    "fecha_inicio",
    "fecha_fin",
    "estado",
    "aforo_maximo",
    "metricas_precalculadas",
    "sectores",
    "barras_habilitadas"
  ],
  properties: {
    codigo: { bsonType: "string", minLength: 3 },
    nombre: { bsonType: "string", minLength: 3 },
    fecha_inicio: { bsonType: "date" },
    fecha_fin: { bsonType: "date" },
    estado: { enum: ["programado", "en_curso", "finalizado", "cancelado"] },
    aforo_maximo: { bsonType: ["int", "long"], minimum: 1 },
    metricas_precalculadas: {
      bsonType: "object",
      required: ["tickets_emitidos", "canjes_realizados"],
      properties: {
        tickets_emitidos: { bsonType: ["int", "long"], minimum: 0 },
        canjes_realizados: { bsonType: ["int", "long"], minimum: 0 }
      }
    },
    sectores: {
      bsonType: "array",
      minItems: 1,
      items: {
        bsonType: "object",
        required: ["codigo", "nombre", "capacidad"],
        properties: {
          codigo: { bsonType: "string" },
          nombre: { bsonType: "string" },
          capacidad: { bsonType: ["int", "long"], minimum: 1 }
        }
      }
    },
    barras_habilitadas: {
      bsonType: "array",
      minItems: 1,
      items: {
        bsonType: "object",
        required: ["barra_id", "nombre", "sector"],
        properties: {
          barra_id: { bsonType: "string" },
          nombre: { bsonType: "string" },
          sector: { bsonType: "string" }
        }
      }
    },
    lineup_djs: { bsonType: "array", items: { bsonType: "string" } }
  }
};

// ------------------------------------------------------------------------------
// 2. Esquema para coleccion: productos_combos (patron polimorfico)
// ------------------------------------------------------------------------------
const schemaProductosCombos = {
  bsonType: "object",
  required: [
    "sku",
    "nombre",
    "tipo",
    "categoria",
    "precio_lista",
    "stock_disponible",
    "activo",
    "etiquetas",
    "actualizado_en"
  ],
  properties: {
    sku: { bsonType: "string", minLength: 3 },
    nombre: { bsonType: "string", minLength: 2 },
    tipo: { enum: ["individual", "combo"] },
    categoria: { enum: ["trago", "cerveza", "sin_alcohol", "botella", "combo_barra"] },
    precio_lista: { bsonType: ["int", "long", "double", "decimal"], minimum: 0 },
    stock_disponible: { bsonType: ["int", "long"], minimum: 0 },
    activo: { bsonType: "bool" },
    etiquetas: { bsonType: "array", items: { bsonType: "string" } },
    actualizado_en: { bsonType: "date" },
    graduacion_alcoholica: { bsonType: ["int", "long", "double"], minimum: 0, maximum: 100 },
    componentes: {
      bsonType: "array",
      minItems: 1,
      items: {
        bsonType: "object",
        required: ["producto_id", "nombre", "unidades"],
        properties: {
          producto_id: { bsonType: "objectId" },
          nombre: { bsonType: "string" },
          unidades: { bsonType: ["int", "long"], minimum: 1 }
        }
      }
    }
  }
};

// ------------------------------------------------------------------------------
// 3. Esquema para coleccion: tickets_consumiciones (referencia extendida)
// ------------------------------------------------------------------------------
const schemaTicketsConsumiciones = {
  bsonType: "object",
  required: [
    "codigo_qr",
    "estado",
    "fecha_emision",
    "evento",
    "titular",
    "consumiciones_disponibles",
    "canjes_totales"
  ],
  properties: {
    codigo_qr: { bsonType: "string", minLength: 5 },
    estado: { enum: ["activo", "parcialmente_canjeado", "agotado", "anulado"] },
    fecha_emision: { bsonType: "date" },
    evento: {
      bsonType: "object",
      required: ["evento_id", "nombre", "fecha_inicio"],
      properties: {
        evento_id: { bsonType: "objectId" },
        nombre: { bsonType: "string" },
        fecha_inicio: { bsonType: "date" }
      }
    },
    titular: {
      bsonType: "object",
      required: ["alias", "categoria_pase"],
      properties: {
        alias: { bsonType: "string", minLength: 2 },
        dni_simulado: { bsonType: "string" },
        categoria_pase: { enum: ["general", "vip", "cortesia"] }
      }
    },
    consumiciones_disponibles: {
      bsonType: "array",
      minItems: 1,
      items: {
        bsonType: "object",
        required: ["producto_id", "nombre_snapshot", "tipo", "cantidad_comprada", "cantidad_restante"],
        properties: {
          producto_id: { bsonType: "objectId" },
          nombre_snapshot: { bsonType: "string" },
          tipo: { enum: ["individual", "combo"] },
          cantidad_comprada: { bsonType: ["int", "long"], minimum: 1 },
          cantidad_restante: { bsonType: ["int", "long"], minimum: 0 }
        }
      }
    },
    canjes_totales: { bsonType: ["int", "long"], minimum: 0 }
  }
};

// ------------------------------------------------------------------------------
// 4. Esquema para coleccion: canjes_barra (bitacora inmutable)
// ------------------------------------------------------------------------------
const schemaCanjesBarra = {
  bsonType: "object",
  required: [
    "codigo_comprobante",
    "fecha_canje",
    "estado",
    "ticket_id",
    "evento_id",
    "barra",
    "bartender_codigo",
    "items_retirados",
    "unidades_totales"
  ],
  properties: {
    codigo_comprobante: { bsonType: "string", minLength: 5 },
    fecha_canje: { bsonType: "date" },
    estado: { enum: ["confirmado", "revertido"] },
    ticket_id: { bsonType: "objectId" },
    evento_id: { bsonType: "objectId" },
    barra: {
      bsonType: "object",
      required: ["codigo", "nombre"],
      properties: {
        codigo: { bsonType: "string" },
        nombre: { bsonType: "string" }
      }
    },
    bartender_codigo: { bsonType: "string" },
    items_retirados: {
      bsonType: "array",
      minItems: 1,
      items: {
        bsonType: "object",
        required: ["producto_id", "nombre_snapshot", "cantidad"],
        properties: {
          producto_id: { bsonType: "objectId" },
          nombre_snapshot: { bsonType: "string" },
          cantidad: { bsonType: ["int", "long"], minimum: 1 }
        }
      }
    },
    unidades_totales: { bsonType: ["int", "long"], minimum: 1 }
  }
};

aplicarValidacion("eventos", schemaEventos);
aplicarValidacion("productos_combos", schemaProductosCombos);
aplicarValidacion("tickets_consumiciones", schemaTicketsConsumiciones);
aplicarValidacion("canjes_barra", schemaCanjesBarra);

// ------------------------------------------------------------------------------
// Prueba controlada de rechazo por $jsonSchema (stock negativo)
// ------------------------------------------------------------------------------
print("\n--- Prueba de rechazo de validacion ($jsonSchema) ---");
try {
  bd.productos_combos.insertOne({
    sku: "TEST-INVALIDO",
    nombre: "Producto Invalido",
    tipo: "individual",
    categoria: "trago",
    precio_lista: 5000,
    stock_disponible: -5, // Viola minimum: 0
    activo: true,
    etiquetas: ["test"],
    actualizado_en: new Date()
  });
} catch (err) {
  print("[OK] Documento invalido rechazado por el servidor: " + err.message);
}
