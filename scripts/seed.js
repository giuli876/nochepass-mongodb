// ==============================================================================
// scripts/seed.js
// Script auxiliar para cargar los 4 archivos JSON de scripts/data/ usando rutas
// relativas desde la raiz del proyecto (util si no se importa desde Compass).
// En MongoDB Compass tambien pueden importarse los .json directamente.
//
// Ejecutar desde la raiz de nochepass-mongodb/ con el usuario de aplicacion:
//   mongosh "mongodb://app_nochepass@127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/nochepass_db?replicaSet=rs0&authSource=nochepass_db" --file scripts/seed.js
// ==============================================================================

const fs = require("fs");
const path = require("path");

const bd = db.getSiblingDB("nochepass_db");

const archivos = [
  { coleccion: "eventos", ruta: path.join("scripts", "data", "eventos.json") },
  { coleccion: "productos_combos", ruta: path.join("scripts", "data", "productos_combos.json") },
  { coleccion: "tickets_consumiciones", ruta: path.join("scripts", "data", "tickets_consumiciones.json") },
  { coleccion: "canjes_barra", ruta: path.join("scripts", "data", "canjes_barra.json") }
];

for (const item of archivos) {
  const contenido = fs.readFileSync(item.ruta, "utf8");
  const documentos = EJSON.parse(contenido);

  // Limpieza previa idempotente sin borrar los indices ni el $jsonSchema
  bd.getCollection(item.coleccion).deleteMany({});
  const res = bd.getCollection(item.coleccion).insertMany(documentos);

  print(`[OK] ${item.coleccion}: ${Object.keys(res.insertedIds).length} documentos cargados desde ${item.ruta}`);
}
