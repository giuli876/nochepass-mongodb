# NochePass — Gestión de Eventos, Tickets/Combos Pre-comprados y Canjes en Barra (MongoDB)

> **Proyecto Final Integrador — Bases de Datos III**  
> **Motor:** MongoDB (Replica Set local de 3 nodos con autorización y transacciones ACID)  
> **Base de datos:** `nochepass_db`
> **Autores:** `Giuliana Martinez, Sebastian Vidal`

---

## 1. Presentación

### Contexto y problema que resuelve
En la operación nocturna de un boliche o evento masivo, la venta anticipada de entradas y consumiciones suele convivir con un cuello de botella crítico en las barras durante las horas pico: filas extensas, errores al validar qué incluye un combo pre-comprado, riesgo de doble canje de un mismo código QR o falta de visibilidad en tiempo real sobre el stock disponible en cada barra.

**NochePass** es un módulo acotado de persistencia y operación orientado a la gestión de **eventos nocturnos**, **catálogo de consumiciones/combos**, **tickets digitales pre-comprados** y **canjes en barra** (sin pasarela de pagos ni facturación fiscal). La base de datos cumple tres roles centrales:
1. **Validación rápida en puerta y barra**: recuperar en una sola lectura el estado de un ticket QR y sus consumiciones restantes.
2. **Consistencia transaccional en canjes**: descontar el saldo del ticket, reducir el stock operativo de la barra y emitir el comprobante de retiro como una unidad atómica indivisible.
3. **Alta disponibilidad y auditoría**: tolerar la caída de un nodo durante la noche del evento mediante un *replica set* y registrar cada retiro en una bitácora consultable por agregación.

### Justificación del enfoque NoSQL (orientado a documentos)
El modelo orientado a documentos de MongoDB resulta adecuado para este dominio por cuatro razones técnicas concretas:
- **Lecturas sin `JOIN` en puntos críticos**: un ticket contiene sus consumiciones habilitadas y los datos básicos del evento embebidos, permitiendo validar un QR en barra con una única consulta.
- **Polimorfismo natural en el catálogo**: una bebida individual (`volumen_ml`, `graduacion_alcoholica`) y un combo (`componentes`, `restriccion_horaria`) conviven en la misma colección `productos_combos` sin tablas auxiliares ni columnas nulas.
- **Evolución flexible (*schema-less* controlado)**: distintos tipos de pases (`general`, `vip`, `cortesia`) incorporan subdocumentos opcionales (`acceso_vip`, `emitido_por_rrpp`) mientras `$jsonSchema` protege los invariantes críticos (tipos BSON y stocks no negativos).
- **Atomicidad y transacciones ACID cuando se necesitan**: las actualizaciones sobre un mismo ticket son atómicas a nivel documento, y el canje multi-colección se resuelve con transacciones ACID sobre el *replica set*.

---

## 2. Modelo de datos

La base `nochepass_db` se organiza en **4 colecciones principales**: `eventos`, `productos_combos`, `tickets_consumiciones` y `canjes_barra`.

### 2.1. Colección `eventos`
Representa cada fecha o fiesta del boliche junto con sus sectores, barras habilitadas y métricas operativas precalculadas.

```json
{
  "_id": { "$oid": "674f10000000000000000103" },
  "codigo": "EVT-2026-1205",
  "nombre": "Session House Verano",
  "fecha_inicio": { "$date": "2026-12-05T23:30:00Z" },
  "fecha_fin": { "$date": "2026-12-06T06:30:00Z" },
  "estado": "en_curso",
  "aforo_maximo": 1400,
  "metricas_precalculadas": { "tickets_emitidos": 1120, "canjes_realizados": 485 },
  "sectores": [
    { "codigo": "GEN", "nombre": "Pista General", "capacidad": 1000 },
    { "codigo": "VIP", "nombre": "Cabin VIP", "capacidad": 250 },
    { "codigo": "PAT", "nombre": "Patio Abierto", "capacidad": 150 }
  ],
  "barras_habilitadas": [
    { "barra_id": "BAR-01", "nombre": "Barra Central", "sector": "GEN" },
    { "barra_id": "BAR-02", "nombre": "Barra VIP Norte", "sector": "VIP" },
    { "barra_id": "BAR-04", "nombre": "Barra Patio", "sector": "PAT" }
  ],
  "lineup_djs": ["Mateo R", "Sonia Pulse"],
  "reglas_acceso": { "edad_minima": 21, "dress_code": "Smart casual" }
}
```

- **Embebido**: `sectores`, `barras_habilitadas` y `metricas_precalculadas` (*patrón de cálculo previo*). Son pocos elementos por evento (2 a 5), solo tienen sentido dentro del evento y siempre se leen junto a su ficha operativa.
- **Referenciado**: los tickets y los canjes **no** se embeben dentro del evento porque crecen por cientos o miles por noche y harían crecer el documento sin control.
- **Variaciones estructurales (≥ 3 documentos)**: eventos con `lineup_djs` y `reglas_acceso` (`EVT-2026-1205`, `EVT-2027-0101`), eventos cerrados con `cierre_operativo` (`EVT-2026-1121`, `EVT-2026-1128`), eventos con `tematica` (`EVT-2026-1219`) y eventos cancelados con `motivo_cancelacion` (`EVT-2026-1208`).

### 2.2. Colección `productos_combos`
Catálogo unificado de bebidas individuales y combos promocionales de barra (*patrón polimórfico*).

```json
{
  "_id": { "$oid": "674f20000000000000000208" },
  "sku": "CMB-PRE-01",
  "nombre": "Combo Previa x2 Fernet + Agua",
  "tipo": "combo",
  "categoria": "combo_barra",
  "precio_lista": 18500,
  "stock_disponible": 60,
  "activo": true,
  "etiquetas": ["promo", "preventa", "barra_principal"],
  "componentes": [
    { "producto_id": { "$oid": "674f20000000000000000201" }, "nombre": "Fernet con Cola 500ml", "unidades": 2 },
    { "producto_id": { "$oid": "674f20000000000000000205" }, "nombre": "Agua Mineral Sin Gas 500ml", "unidades": 1 }
  ],
  "restriccion_horaria": { "valido_hasta_hora": "02:00" },
  "actualizado_en": { "$date": "2026-12-05T18:00:00Z" }
}
```

- **Embebido**: `componentes` en documentos `tipo: "combo"` y `presentacion` en documentos `tipo: "individual"`. El bartender necesita ver de forma inmediata qué incluye el combo sin consultas adicionales y la lista tiene de 1 a 4 elementos fijos.
- **Referenciado**: cada componente guarda `producto_id` apuntando a su producto base y el historial de entregas vive separado en `canjes_barra`.
- **Variaciones estructurales (≥ 3 documentos)**: bebidas con alcohol incluyen `graduacion_alcoholica`, aguas/energizantes la omiten (`BEB-AGU-500`, `BEB-ENE-250`), combos reemplazan `presentacion` por `componentes` y pueden añadir `restriccion_horaria` (`CMB-PRE-01`), y botellas especiales añaden `nota_servicio` (`BOT-ESP-750`, `BEB-WHI-750`).

### 2.3. Colección `tickets_consumiciones`
Pases digitales pre-comprados con saldo canjeable por producto o combo. Todos los datos personales (`alias`, `dni_simulado`) son ficticios.

```json
{
  "_id": { "$oid": "674f30000000000000000302" },
  "codigo_qr": "NP-2026-0002",
  "estado": "activo",
  "fecha_emision": { "$date": "2026-12-02T19:00:00Z" },
  "lote_preventa": "LOTE-1",
  "evento": {
    "evento_id": { "$oid": "674f10000000000000000103" },
    "nombre": "Session House Verano",
    "fecha_inicio": { "$date": "2026-12-05T23:30:00Z" }
  },
  "titular": {
    "alias": "tomas.g",
    "dni_simulado": "99100202",
    "categoria_pase": "vip"
  },
  "acceso_vip": {
    "sector": "Cabin VIP",
    "mesa_asignada": "M-04",
    "pulseras": 4
  },
  "consumiciones_disponibles": [
    {
      "producto_id": { "$oid": "674f20000000000000000209" },
      "nombre_snapshot": "Combo Mesa Espumante + 2 Energizantes",
      "tipo": "combo",
      "cantidad_comprada": 2,
      "cantidad_restante": 2
    }
  ],
  "canjes_totales": 0
}
```

- **Embebido + Referencia extendida**: `evento` duplica `nombre` y `fecha_inicio` junto a `evento_id` (*patrón de referencia extendida*) porque siempre se muestran al validar el QR y casi nunca cambian; `titular` y `consumiciones_disponibles` se embeben porque son acotados (1–5 ítems por ticket) y permiten descontar saldo atómicamente en un solo documento.
- **Referenciado**: `producto_id` referencia a `productos_combos` (donde vive el stock real compartido entre todos los asistentes) y los eventos individuales de retiro se registran en `canjes_barra`.
- **Variaciones estructurales (≥ 3 documentos)**: pases VIP agregan `acceso_vip` (`NP-2026-0002`, `NP-2026-0007`, `NP-2026-0010`), cortesías omiten `lote_preventa` y agregan `emitido_por_rrpp` + `observaciones` (`NP-2026-0003`, `NP-2026-0011`), y pases ya utilizados agregan `ultimo_canje_en` (`NP-2026-0001`, `NP-2026-0006`).

### 2.4. Colección `canjes_barra`
Bitácora operativa e inmutable de cada entrega realizada en barra.

```json
{
  "_id": { "$oid": "674f40000000000000000403" },
  "codigo_comprobante": "CNJ-20261121-003",
  "fecha_canje": { "$date": "2026-11-22T00:50:00Z" },
  "estado": "confirmado",
  "ticket_id": { "$oid": "674f30000000000000000307" },
  "evento_id": { "$oid": "674f10000000000000000101" },
  "barra": { "codigo": "BAR-02", "nombre": "Barra VIP Norte" },
  "bartender_codigo": "BART-201",
  "items_retirados": [
    { "producto_id": { "$oid": "674f20000000000000000207" }, "nombre_snapshot": "Espumante Extra Brut 750ml", "cantidad": 1 },
    { "producto_id": { "$oid": "674f20000000000000000202" }, "nombre_snapshot": "Gin Tonic Frutos Rojos", "cantidad": 2 }
  ],
  "unidades_totales": 3
}
```

- **Embebido**: `barra` (`{ codigo, nombre }`) e `items_retirados` con `nombre_snapshot` para preservar el comprobante histórico aunque cambie el catálogo.
- **Referenciado**: `ticket_id` y `evento_id` enlazan con `tickets_consumiciones` y `eventos`. Se modela como colección independiente porque es una relación *1 a muchos* que crece continuamente durante toda la noche y necesita consultarse de forma independiente por rango horario y barra.
- **Variaciones estructurales (≥ 3 documentos)**: retiros de múltiples ítems en un solo pedido (`CNJ-20261121-003`, `CNJ-20261114-001`), retiros con `nota_barra` (`CNJ-20261121-004`, `CNJ-20261107-001`) y canjes revertidos con `motivo_reversion` y `revertido_en` (`CNJ-20261205-002`).

### 2.5. Patrones de acceso e índices (`scripts/indices.js`)

| Colección | Patrón de acceso principal | Índice definido (Regla ESR) |
| :--- | :--- | :--- |
| `eventos` | Listar eventos por estado ordenados por fecha | `{ estado: 1, fecha_inicio: 1 }` + único `{ codigo: 1 }` |
| `productos_combos` | Mostrar carta activa por categoría ordenada por precio; filtrar por etiquetas | Parcial `{ categoria: 1, precio_lista: 1 }` (`activo: true`), multiclave `{ etiquetas: 1 }`, único `{ sku: 1 }` |
| `tickets_consumiciones` | Validar QR en barra; listar tickets de un evento por estado y emisión | Único `{ codigo_qr: 1 }`, compuesto ESR `{ "evento.evento_id": 1, estado: 1, fecha_emision: -1 }`, `{ "titular.alias": 1 }` |
| `canjes_barra` | Auditar canjes por evento y barra ordenados por fecha; historial por ticket | Compuesto ESR `{ evento_id: 1, "barra.codigo": 1, fecha_canje: -1 }`, `{ ticket_id: 1, fecha_canje: -1 }`, único `{ codigo_comprobante: 1 }` |

Además, las 4 colecciones cuentan con validación estricta `$jsonSchema` en [`scripts/validaciones.js`](scripts/validaciones.js) para garantizar tipos BSON (`date`, `objectId`, `int`/`long`, `bool`) y evitar cantidades o stocks negativos (`minimum: 0`).

---

## 3. Cambios en el modelo

Respecto de las Fases 1 a 3 (donde desarrollé otro proyecto, una plataforma de cursos), para el examen final cambié por completo de dominio, con conocimiento del docente. NochePass no es una evolución de ese modelo: se diseñó desde cero aplicando lo visto en la cursada. Las decisiones de diseño principales son:
1. **Patrón de referencia extendida en `tickets_consumiciones`**: se añadió el subdocumento `evento: { evento_id, nombre, fecha_inicio }` para evitar un `$lookup` hacia `eventos` cada vez que se escanea un QR en puerta o barra.
2. **Patrón de cálculo previo en `eventos`**: se agregó `metricas_precalculadas` (`tickets_emitidos`, `canjes_realizados`), actualizado atómicamente dentro de la transacción de canje para consultar métricas rápidas sin recorrer toda la colección `canjes_barra`.
3. **Validación `$jsonSchema` e índices compuestos ESR**: se endurecieron las colecciones con reglas de validación en servidor (`validationLevel: "strict"`) e índices ajustados al orden *Igualdad → Orden → Rango*.

---

## 4. Arquitectura

El sistema opera con una aplicación cliente (`mongosh` / MongoDB Compass) conectada mediante la **cadena completa del Replica Set `rs0`** hacia un clúster local de **3 nodos en Windows**:
- **Nodo 1 (`127.0.0.1:27017`) — Primario (`priority: 2`)**: recibe todas las escrituras, las registra en `local.oplog.rs` y atiende las lecturas por defecto.
- **Nodo 2 (`127.0.0.1:27018`) — Secundario (`priority: 1`)**: replica de forma asíncrona el `oplog` del primario y mantiene una copia completa de los datos.
- **Nodo 3 (`127.0.0.1:27019`) — Árbitro (`arbiterOnly: true`)**: no almacena datos; participa en las votaciones para desempatar y mantener mayoría (quórum de 2 sobre 3 votos) ante la caída de un nodo con datos.

```mermaid
flowchart LR
    APP["Cliente / App / MongoDB Compass\n(Usuario: app_nochepass - readWrite)"]
    N1["Nodo 1: 127.0.0.1:27017\nPRIMARIO (datos + votos)"]
    N2["Nodo 2: 127.0.0.1:27018\nSECUNDARIO (datos + votos)"]
    N3["Nodo 3: 127.0.0.1:27019\nARBITRO (solo votos)"]

    APP -- "Lecturas y escrituras\n(URI replicaSet=rs0)" --> N1
    APP -. "Failover automatico\nsi cae el Primario" .-> N2
    N1 -- "Replicacion oplog" --> N2
    N1 <-- "Heartbeats + keyFile" --> N2
    N1 <-- "Heartbeats + keyFile" --> N3
    N2 <-- "Heartbeats + keyFile" --> N3
```

![Estado del Replica Set rs0 en mongosh](docs/img/01-arquitectura.png)

*Evidencia — Estado del clúster (`rs.status()`)*: salida en `mongosh` autenticado con `admin_nochepass` sobre la cadena completa del Replica Set `rs0`, confirmando los 3 nodos activos (`127.0.0.1:27017` como `PRIMARY`, `127.0.0.1:27018` como `SECONDARY` y `127.0.0.1:27019` como `ARBITER`) con autorización obligatoria y `keyFile` interno.

---

## 5. Puesta en marcha

Los siguientes pasos permiten levantar el proyecto **desde cero en Windows** usando rutas relativas desde la carpeta raíz `nochepass-mongodb/`.

### Prerrequisitos en Windows
- **MongoDB Community Server** (`mongod`) 7.0 o superior (probado con 9.0.9) instalado y agregado al `PATH` (o invocando la ruta completa a `mongod.exe`).
- **MongoDB Shell** (`mongosh`) 2.x instalado.
- **MongoDB Compass** (opcional/recomendado para importar los `.json` visualmente y explorar los documentos).

### Paso 1: Crear carpetas de datos, logs y generar el `keyFile` local
Ubicado en la raíz `nochepass-mongodb/` en **PowerShell**:

```powershell
# 1. Crear carpetas locales para los 3 nodos y los logs (ignoradas en Git)
New-Item -ItemType Directory -Force -Path data-rs\nodo1, data-rs\nodo2, data-rs\nodo3, logs

# 2. Generar archivo de clave compartida (keyFile) en UTF-8 sin BOM
$bytes = New-Object byte[] 756
[System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
[System.IO.File]::WriteAllText("$PWD\config\nochepass.key", [Convert]::ToBase64String($bytes))
```

> **Seguridad**: `config/nochepass.key`, `data-rs/` y `logs/` están listados en `.gitignore` y **no deben subirse** al repositorio.

### Paso 2: Levantar los 3 nodos locales en Windows
Abrir **3 terminales PowerShell** distintas en la carpeta `nochepass-mongodb/` y ejecutar un nodo en cada una:

```powershell
# Terminal 1 — Nodo 1 (Puerto 27017, candidato a Primario)
mongod --config config/mongod-nodo1.conf

# Terminal 2 — Nodo 2 (Puerto 27018, Secundario)
mongod --config config/mongod-nodo2.conf

# Terminal 3 — Nodo 3 (Puerto 27019, Arbitro)
mongod --config config/mongod-nodo3.conf
```

### Paso 3: Iniciar el Replica Set `rs0`
En una **cuarta terminal PowerShell**, conectarse al nodo `27017` (usando la *localhost exception* inicial antes de crear usuarios) e inicializar el clúster:

```powershell
mongosh "mongodb://127.0.0.1:27017" --eval 'rs.initiate({ _id: "rs0", members: [ { _id: 0, host: "127.0.0.1:27017", priority: 2 }, { _id: 1, host: "127.0.0.1:27018", priority: 1 }, { _id: 2, host: "127.0.0.1:27019", arbiterOnly: true } ] })'
```

Esperar ~5 segundos y verificar el estado con:

```powershell
mongosh "mongodb://127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/?replicaSet=rs0" --eval "rs.status().members.map(m => ({ name: m.name, state: m.stateStr }))"
```

### Paso 4: Crear los usuarios (`admin_nochepass` y `app_nochepass`)
Ejecutar el script de seguridad conectado al Replica Set; solicitará definir las contraseñas por teclado sin dejarlas escritas en el historial ni en el código:

```powershell
mongosh "mongodb://127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/?replicaSet=rs0" --file scripts/seguridad.js
```

### Paso 5: Aplicar validaciones `$jsonSchema` e índices
Con el usuario administrador (`admin_nochepass`), crear las colecciones con reglas de validación e índices:

```powershell
mongosh "mongodb://admin_nochepass@127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/?replicaSet=rs0&authSource=admin" --file scripts/validaciones.js
mongosh "mongodb://admin_nochepass@127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/?replicaSet=rs0&authSource=admin" --file scripts/indices.js
```

### Paso 6: Cargar los datos de prueba (`scripts/data/*.json`)
#### Opción A — Desde MongoDB Compass (importación visual directa)
1. Abrir **MongoDB Compass** y conectarse con el usuario de aplicación:
   ```text
   mongodb://app_nochepass:<TU_CLAVE_APP>@127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/nochepass_db?replicaSet=rs0&authSource=nochepass_db
   ```
2. Seleccionar la base `nochepass_db` y, dentro de cada una de las 4 colecciones (`eventos`, `productos_combos`, `tickets_consumiciones`, `canjes_barra`), hacer clic en **Add Data → Import JSON or CSV file** y elegir el archivo correspondiente de `scripts/data/` (los archivos usan *Extended JSON v2*, por lo que Compass conserva automáticamente `ObjectId` y `Date`).

#### Opción B — Desde `mongosh` (automatizada con rutas relativas)
```powershell
mongosh "mongodb://app_nochepass@127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/nochepass_db?replicaSet=rs0&authSource=nochepass_db" --file scripts/seed.js
```

*(Alternativamente, con `mongoimport`: `mongoimport --uri "mongodb://app_nochepass:<CLAVE>@127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/nochepass_db?replicaSet=rs0&authSource=nochepass_db" --collection eventos --file scripts/data/eventos.json --jsonArray` y análogo para las demás colecciones).*

---

## 6. Consultas MQL

Todas las consultas se encuentran comentadas línea por línea en [`scripts/consultas.js`](scripts/consultas.js) y se ejecutan contra el Replica Set usando el **usuario de aplicación (`app_nochepass`)**:

```powershell
mongosh "mongodb://app_nochepass@127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/nochepass_db?replicaSet=rs0&authSource=nochepass_db" --file scripts/consultas.js
```

*(Adicionalmente, [`scripts/agregaciones.js`](scripts/agregaciones.js) incluye 4 pipelines analíticos con `$unwind`, `$group`, `$lookup`, `$facet` y `$bucket` para reportes de barra).*

### Consultas de lectura (5 obligatorias)

#### Lectura 1 — Filtro por coincidencia exacta
- **Problema de negocio**: al escanear un QR en barra, recuperar de inmediato la ficha del ticket para verificar su vigencia y consumiciones disponibles.
```javascript
db.tickets_consumiciones.findOne({
  codigo_qr: "NP-2026-0001"
});
```
![Evidencia Lectura 1 — Búsqueda exacta de ticket por código QR](docs/img/02-consultas-lectura-1-2.png)

*Evidencia*: captura de salida en `mongosh` o Compass mostrando el documento único recuperado vía índice `ux_tickets_qr`.

#### Lectura 2 — Operadores de comparación (`$in` y `$lt`)
- **Problema de negocio**: identificar qué tragos o botellas activos tienen menos de 30 unidades en barra para reponer antes de abrir puertas.
```javascript
db.productos_combos.find({
  activo: true,
  categoria: { $in: ["trago", "botella"] },
  stock_disponible: { $lt: 30 }
}).sort({ stock_disponible: 1 });
```
![Evidencia Lectura 2 — Operadores de comparación $in y $lt sobre stock](docs/img/02-consultas-lectura-1-2.png)

*Evidencia*: muestra el resultado filtrado y ordenado por stock ascendente.

#### Lectura 3 — Propiedades anidadas con notación de punto (*dot notation*)
- **Problema de negocio**: listar los tickets VIP activos para el evento en curso `"Session House Verano"` para control de acceso en sector VIP.
```javascript
db.tickets_consumiciones.find({
  "evento.evento_id": ObjectId("674f10000000000000000103"),
  "titular.categoria_pase": "vip",
  estado: "activo"
});
```
![Evidencia Lectura 3 — Propiedades anidadas con notación de punto](docs/img/04-consultas-lectura-3-4.png)

*Evidencia*: demuestra la consulta directa sobre subdocumentos embebidos sin desarmar estructuras.

#### Lectura 4 — Proyección excluyendo explícitamente el `_id`
- **Problema de negocio**: alimentar las pantallas públicas de la barra mostrando únicamente nombre, categoría y precio de la carta activa, ocultando `_id` y stock interno.
```javascript
db.productos_combos.find(
  { activo: true },
  { _id: 0, nombre: 1, categoria: 1, precio_lista: 1 }
).sort({ categoria: 1, precio_lista: 1 });
```
![Evidencia Lectura 4 — Proyección excluyendo _id](docs/img/04-consultas-lectura-3-4.png)

*Evidencia*: verifica que los documentos devueltos no contienen `_id`.

#### Lectura 5 — Filtro sobre elementos de un arreglo con `$elemMatch`
- **Problema de negocio**: detectar tickets vigentes que aún tengan al menos un ítem de tipo `"combo"` con `cantidad_restante >= 1` (ambas condiciones sobre el mismo subdocumento).
```javascript
db.tickets_consumiciones.find(
  {
    estado: { $in: ["activo", "parcialmente_canjeado"] },
    consumiciones_disponibles: {
      $elemMatch: { tipo: "combo", cantidad_restante: { $gte: 1 } }
    }
  },
  { _id: 0, codigo_qr: 1, "titular.alias": 1, consumiciones_disponibles: 1 }
);
```
![Evidencia Lectura 5 — Filtro sobre arreglo con $elemMatch](docs/img/06-consultas-lectura-5.png)

*Evidencia*: demuestra que `$elemMatch` evita falsos positivos entre elementos distintos del arreglo.

### Operaciones de escritura (3 obligatorias)

#### Escritura 1 — Actualización con `$set` (modifica un campo y agrega una propiedad nueva)
- **Problema de negocio**: actualizar el precio de lista de `"Fernet con Cola 500ml"` y añadir la propiedad promocional `etiqueta_promo`.
```javascript
db.productos_combos.updateOne(
  { sku: "BEB-FER-500" },
  {
    $set: {
      precio_lista: 9000,
      etiqueta_promo: "Mas pedido en Barra Central",
      actualizado_en: new Date()
    }
  }
);
```
![Evidencia Escritura 1 — Actualización con $set](docs/img/07-consultas-escrituras.png)

*Evidencia*: muestra `matchedCount: 1, modifiedCount: 1` y el campo nuevo persistido.

#### Escritura 2 — Actualización atómica con `$inc`
- **Problema de negocio**: sumar 25 unidades al stock de `"Daiquiri de Frutilla Frozen"` (`BEB-DAI-400`) ante una reposición en barra sin pisar descuentos concurrentes.
```javascript
db.productos_combos.updateOne(
  { sku: "BEB-DAI-400" },
  {
    $inc: { stock_disponible: 25 },
    $currentDate: { actualizado_en: true }
  }
);
```
![Evidencia Escritura 2 — Incremento atómico de stock con $inc](docs/img/07-consultas-escrituras.png)

*Evidencia*: muestra el stock antes y después del incremento atómico.

#### Escritura 3 — Eliminación segura con verificación previa
- **Problema de negocio**: eliminar un ticket de prueba anulado (`NP-TEST-ELIMINAR-01`) verificando antes con `countDocuments` y `findOne` que el filtro coincide únicamente con el registro esperado.
```javascript
const filtroBaja = { codigo_qr: "NP-TEST-ELIMINAR-01", estado: "anulado" };
db.tickets_consumiciones.countDocuments(filtroBaja);
db.tickets_consumiciones.findOne(filtroBaja, { codigo_qr: 1, estado: 1 });
db.tickets_consumiciones.deleteOne(filtroBaja);
```
![Evidencia Escritura 3 — Eliminación segura con verificación previa](docs/img/07-consultas-escrituras.png)

*Evidencia*: muestra la verificación previa (1 coincidencia) y la confirmación `deletedCount: 1`.

---

## 7. Bitácora del failover

El script [`scripts/insercion-continua.js`](scripts/insercion-continua.js) realiza 120 inserciones consecutivas (una por segundo) en la colección `pruebas_failover` conectado mediante la cadena completa del Replica Set `rs0` con el usuario `app_nochepass`.

### Procedimiento de prueba en Windows
1. Iniciar la inserción continua en una terminal:
   ```powershell
   mongosh "mongodb://app_nochepass@127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/nochepass_db?replicaSet=rs0&authSource=nochepass_db" --file scripts/insercion-continua.js
   ```
2. Mientras el script imprime inserciones exitosas sobre `127.0.0.1:27017` (`PRIMARY`), ir a la **Terminal 1** (Nodo 1) y detenerlo abruptamente con `Ctrl + C` (o cerrando el proceso).
3. Observar la elección automática:
   - El nodo Secundario (`127.0.0.1:27018`) y el Árbitro (`127.0.0.1:27019`) detectan la falta de *heartbeats* del Primario.
   - Con 2 votos sobre 3 (mayoría), el Árbitro respalda la elección y **`127.0.0.1:27018` es promovido a `PRIMARY`**.
   - El script `insercion-continua.js` captura eventuales errores transitorios durante la ventana de elección y retoma automáticamente las inserciones sobre el nuevo primario `127.0.0.1:27018`.
4. Verificar estado en otra terminal con `rs.status().members.map(m => ({ name: m.name, state: m.stateStr }))`.
5. Volver a iniciar la **Terminal 1** (`mongod --config config/mongod-nodo1.conf`) para comprobar que el nodo `27017` regresa al clúster y sincroniza los registros faltantes desde el `oplog`.

> **Nota técnica sobre el árbitro (`PSA`)**: cuando el primario está caído en una topología Primario + Secundario + Árbitro, queda **un único nodo con datos**. Por eso `insercion-continua.js` especifica `{ writeConcern: { w: 1 } }`: si se exigiera `w: "majority"` en ese estado degradado, la escritura quedaría esperando confirmación de un segundo nodo de datos hasta vencer por *timeout*.

### Evidencias paso a paso (`docs/img/`)
- ![Evidencia](docs/img/10-failover-antes.png): script insertando con `127.0.0.1:27017` como `PRIMARY` y `rs.status()` inicial.
- ![Evidencia](docs/img/11-failover-eleccion.png): caída del nodo `27017`, promoción de `127.0.0.1:27018` a `PRIMARY` con voto del árbitro `27019` y continuidad de las inserciones.
- ![Evidencia](docs/img/12-failover-recuperacion.png): reincorporación del nodo `27017` sincronizado vía `oplog`.


Resultado: de 120 intentos, 3 fallaron durante la elección (≈9 segundos) y 117 se guardaron; el cambio de primario a 27018 fue automático y no hubo pérdida ni duplicados.

---

## 8. Transacción ACID

El proceso crítico elegido es el **canje de consumición en barra**, implementado en [`scripts/transaccion.js`](scripts/transaccion.js) mediante `sesion.startTransaction({ readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } })`.

> **Requisito operativo**: ejecutar con los **3 nodos activos** y con el usuario de aplicación (`app_nochepass`). Todas las operaciones se ejecutan sobre `sesion.getDatabase("nochepass_db")` para que pertenezcan a la transacción.

```powershell
mongosh "mongodb://app_nochepass@127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/nochepass_db?replicaSet=rs0&authSource=nochepass_db" --file scripts/transaccion.js
```

### Escenarios programados
1. **Escenario 1 — Éxito (`commitTransaction()`)**:
   - Canje de `1` unidad de `Gin Tonic Frutos Rojos` (`BEB-GIN-450`) del ticket VIP `NP-2026-0002`.
   - Descuenta `cantidad_restante` en `tickets_consumiciones` (de `4` a `3`), descuenta `stock_disponible` en `productos_combos` (de `120` a `119`), inserta el comprobante en `canjes_barra` e incrementa `metricas_precalculadas.canjes_realizados` en `eventos`.
2. **Escenario 2 — Fallo provocado (`abortTransaction()`)**:
   - El ticket `NP-2026-0005` tiene `cantidad_restante: 1` de `Whisky Importado Reserva 750ml` (`BEB-WHI-750`), por lo que el **Paso 1 modifica el ticket dentro de la sesión**.
   - En el **Paso 2**, el sistema intenta descontar stock de `BEB-WHI-750`, pero el producto tiene `stock_disponible: 0` y `activo: false`. Se lanza un error de negocio y el bloque `catch` ejecuta `sesion.abortTransaction()`.
   - Resultado: **rollback completo**; el ticket `NP-2026-0005` conserva `cantidad_restante: 1` y `canjes_totales: 0`, el evento no incrementa métricas y no se inserta ningún comprobante.

### Evidencias (`docs/img/`)
- ![Evidencia](docs/img/13-transaccion-exito.png): salida mostrando estado ANTES y DESPUÉS del Escenario 1 y el comprobante confirmado.
- ![Evidencia](docs/img/14-transaccion-fallo.png): salida mostrando el error de stock en el Paso 2, el mensaje `[ABORT / ROLLBACK]` y el estado DESPUÉS idéntico al estado ANTES.

---

## 9. Reporte de seguridad

### Medidas aplicadas
1. **Autorización obligatoria en los 3 nodos**: todos los archivos `config/mongod*.conf` configuran `security.authorization: enabled` y `net.bindIp: 127.0.0.1` (sin exposición a interfaces públicas).
2. **Autenticación interna entre nodos del Replica Set**: se configuró `security.keyFile: ./config/nochepass.key` (fuera del control de versiones mediante `.gitignore`) para impedir que un nodo no autorizado se una al clúster `rs0` o lea el `oplog`.
3. **Principio de mínimo privilegio ([`scripts/seguridad.js`](scripts/seguridad.js))**:

| Usuario | Base de autenticación | Rol asignado | Alcance y justificación |
| :--- | :--- | :--- | :--- |
| `admin_nochepass` | `admin` | `root` | Reservado exclusivamente para tareas administrativas (crear usuarios, índices y validadores `$jsonSchema`). |
| `app_nochepass` | `nochepass_db` | `readWrite` sobre `nochepass_db` | Utilizado por la aplicación, consultas (`consultas.js`), failover y transacciones (`transaccion.js`). No puede crear usuarios ni acceder a `admin` o `local`. |

### Prueba de rechazo de acceso anónimo
Al intentar consultar o insertar sin credenciales, MongoDB rechaza la operación inmediatamente:

```powershell
mongosh "mongodb://127.0.0.1:27017,127.0.0.1:27018,127.0.0.1:27019/nochepass_db?replicaSet=rs0" --eval "db.eventos.findOne()"
# Respuesta esperada: MongoServerError: Command find requires authentication
```

### Por qué esta configuración mitiga los ataques históricos de secuestro de datos
Los incidentes masivos de *ransomware* contra instancias de MongoDB afectaron servidores publicados sin autenticación habilitada y escuchando en `0.0.0.0`, lo que permitía a atacantes conectarse de forma anónima, leer bases completas y ejecutar `dropDatabase`. Con `security.authorization: enabled`, `security.keyFile`, `bindIp: 127.0.0.1` y separación estricta entre `admin_nochepass` y `app_nochepass`, ningún cliente anónimo ni nodo externo puede ejecutar comandos ni acceder al `oplog`, y una eventual vulnerabilidad en la aplicación queda acotada únicamente a operaciones de lectura/escritura dentro de `nochepass_db`.

![Evidencia Seguridad — Rechazo de acceso anónimo y conexión con app_nochepass](docs/img/15-seguridad-rechazo-anonimo.png)

*Evidencia*: captura de la terminal mostrando el error `requires authentication` sin credenciales y la conexión exitosa usando `app_nochepass`.

---

## 10. Conclusiones

- **Diseño guiado por patrones de acceso**: modelar `eventos`, `productos_combos`, `tickets_consumiciones` y `canjes_barra` a partir de las consultas reales permitió evitar listas sin cota dentro de documentos y resolver la validación de QR en una sola lectura mediante *referencia extendida*.
- **Equilibrio entre flexibilidad y control**: el esquema polimórfico simplificó el manejo de productos individuales, combos y tipos de pases, mientras que `$jsonSchema` garantizó la integridad de tipos y valores mínimos directamente en el servidor.
- **Resiliencia y consistencia**: la combinación de un *replica set* con árbitro, transacciones ACID multi-documento y políticas de mínimo privilegio transforma un prototipo aislado en una base lista para operar en producción nocturna.
- **Posibles mejoras futuras**: incorporar *Change Streams* para actualizar tableros de stock en barra en tiempo real, cifrado TLS entre nodos y aplicación, y automatización de respaldos periódicos con `mongodump` fuera del servidor.
