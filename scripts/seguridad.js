// ==============================================================================
// scripts/seguridad.js
// Creacion de usuarios aplicando el principio de minimo privilegio:
//   1) Usuario administrador general (admin_nochepass) en la base 'admin'
//   2) Usuario de aplicacion (app_nochepass) con rol readWrite SOLO sobre 'nochepass_db'
//
// IMPORTANTE: No guardar contraseñas reales en el repositorio.
// El script solicita las claves por consola con passwordPrompt() al ejecutarse,
// o las lee de variables de entorno si se ejecuta de forma automatizada.
//
// Paso 1 (primer arranque con localhost exception, antes de tener usuarios):
//   mongosh "mongodb://127.0.0.1:27017/?replicaSet=rs0" --file scripts/seguridad.js
// ==============================================================================

const adminDb = db.getSiblingDB("admin");
const appDb = db.getSiblingDB("nochepass_db");

function obtenerClave(envVar, mensaje) {
  if (typeof process !== "undefined" && process.env && process.env[envVar]) {
    return process.env[envVar];
  }
  print(mensaje);
  return passwordPrompt();
}

// ------------------------------------------------------------------------------
// 1. Crear usuario administrador en 'admin' (si aun no existe)
//    Nota: bajo la "localhost exception", antes de crear el primer usuario
//    getUser() puede arrojar error de autenticacion; por eso lo envolvemos en try/catch.
// ------------------------------------------------------------------------------
let existeAdmin = null;
try {
  existeAdmin = adminDb.getUser("admin_nochepass");
} catch (_) {
  existeAdmin = null;
}

let adminPwdCache = null;

if (!existeAdmin) {
  adminPwdCache = obtenerClave(
    "NP_ADMIN_PASS",
    "Ingresa la contraseña para el usuario administrador 'admin_nochepass':"
  );
  adminDb.createUser({
    user: "admin_nochepass",
    pwd: adminPwdCache,
    roles: [{ role: "root", db: "admin" }]
  });
  print("[OK] Usuario administrador 'admin_nochepass' creado en 'admin'.");
} else {
  print("[INFO] El usuario 'admin_nochepass' ya existe en 'admin'.");
}

// Si el script se ejecuto por primera vez usando localhost exception,
// nos autenticamos como admin_nochepass para crear el usuario de aplicacion.
let autenticado = false;
try {
  const estado = adminDb.runCommand({ connectionStatus: 1 });
  autenticado = estado.authInfo.authenticatedUsers.length > 0;
} catch (_) {
  autenticado = false;
}

if (!autenticado) {
  const adminPwdLogin =
    adminPwdCache ||
    obtenerClave(
      "NP_ADMIN_PASS",
      "Ingresa la contraseña de 'admin_nochepass' para autenticar la sesion actual:"
    );
  adminDb.auth("admin_nochepass", adminPwdLogin);
}

// ------------------------------------------------------------------------------
// 2. Crear usuario de aplicacion con privilegios minimos en 'nochepass_db'
// ------------------------------------------------------------------------------
const existeApp = appDb.getUser("app_nochepass");
if (!existeApp) {
  const appPwd = obtenerClave(
    "NP_APP_PASS",
    "Ingresa la contraseña para el usuario de aplicacion 'app_nochepass':"
  );
  appDb.createUser({
    user: "app_nochepass",
    pwd: appPwd,
    roles: [{ role: "readWrite", db: "nochepass_db" }]
  });
  print("[OK] Usuario de aplicacion 'app_nochepass' creado con rol readWrite solo en 'nochepass_db'.");
} else {
  print("[INFO] El usuario 'app_nochepass' ya existe en 'nochepass_db'.");
}

print("\n--- Usuarios registrados en 'nochepass_db' ---");
printjson(appDb.getUsers().users.map(u => ({ user: u.user, db: u.db, roles: u.roles })));
