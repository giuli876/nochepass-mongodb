// ==============================================================================
// scripts/insercion-continua.js
// Script en JavaScript puro para mongosh que inserta documentos de forma
// continua conectado a la cadena completa del Replica Set (rs0).
// Sirve para demostrar el failover automatico cuando se detiene el nodo Primario.
//
// Ejecucion (con usuario de aplicacion y cadena completa de los 3 nodos):
//   mongosh "mongodb://app_nochepass@127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/nochepass_db?replicaSet=rs0&authSource=nochepass_db" --file scripts/insercion-continua.js
// ==============================================================================

const bd = db.getSiblingDB("nochepass_db");

// Parametros de la prueba (120 iteraciones de 1 segundo = ~2 minutos)
const TOTAL_ITERACIONES = 120;
const PAUSA_MS = 1000;

print("==================================================================");
print(" INICIO DE INSERCION CONTINUA EN REPLICA SET 'rs0' (Prueba Failover)");
print(" Presiona Ctrl+C para detener antes. Detene el Primario durante la");
print(" ejecucion para observar la eleccion del Secundario por el Arbitro.");
print("==================================================================\n");

for (let i = 1; i <= TOTAL_ITERACIONES; i++) {
  const ahora = new Date();
  let primarioActual = "desconocido (eleccion en curso)";

  try {
    const hello = bd.runCommand({ hello: 1 });
    if (hello && hello.primary) {
      primarioActual = hello.primary;
    }

    // Nota tecnica (Consigna Seccion 7):
    // En un replica set Primario + Secundario + Arbitro (PSA), al caer el primario
    // queda 1 solo nodo con datos; por eso se usa writeConcern w: 1 en este bucle
    // para que el nuevo primario confirme escrituras sin bloquearse por w: "majority".
    const resultado = bd.pruebas_failover.insertOne(
      {
        secuencia: i,
        fecha: ahora,
        primario_detectado: primarioActual,
        mensaje: `Latido operativo barra #${i}`
      },
      { writeConcern: { w: 1 } }
    );

    print(
      `[${ahora.toISOString()}] #${i} OK | Primario: ${primarioActual} | id: ${resultado.insertedId}`
    );
  } catch (err) {
    // Durante la ventana de eleccion (~2 a 10 segundos) pueden producirse errores
    // transitorios hasta que el Secundario asume como nuevo Primario.
    print(
      `[${ahora.toISOString()}] #${i} FALLO TRANSITORIO (eleccion/red): ${err.message}`
    );
  }

  sleep(PAUSA_MS);
}

print("\n[FIN] Total acumulado en pruebas_failover: " + bd.pruebas_failover.countDocuments());
