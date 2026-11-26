// Pruebas E2E automatizadas (Fase 8) contra el entorno LOCAL (mosquitto-local + mqtt-bridge + ocpp-consumer + MySQL).
// Requiere que el stack local ya esté levantado:
//   docker compose -f docker-compose.yml -f docker-compose.mqtt-local.yml up -d --no-deps --build mosquitto-local mqtt-bridge ocpp-consumer
// Ejecutar con: node scripts/e2e-test.js
const { execFileSync } = require('child_process');
const path = require('path');
const mysql = require('mysql2/promise');

const SIMULATOR_DIR = path.join(__dirname, '..', 'mqtt-bridge', 'simulator');

function runSimulator(scenario) {
  execFileSync('node', ['simulate.js', scenario], { cwd: SIMULATOR_DIR, stdio: 'ignore' });
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const pool = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    port: Number(process.env.DB_PORT || 3307),
    user: process.env.DB_USER || 'root',
    // Credencial de DESARROLLO LOCAL únicamente (la misma ya definida en docker-compose.yml para
    // el contenedor `db`); configurable vía DB_PASSWORD para no hardcodearla en más de un sitio.
    password: process.env.DB_PASSWORD || 'rootpassword123',
    database: process.env.DB_NAME || 'ev_trial_demo',
  });

  const results = [];
  function check(name, condition) {
    results.push({ name, pass: !!condition });
  }

  // Limpieza previa de posibles restos de ejecuciones anteriores con los mismos transaction_id de prueba.
  const testTxIds = ['90001', '90002', '90003', '90004'];
  await pool.query(`DELETE FROM ocpp_events_log WHERE transaction_id IN (?)`, [testTxIds]);
  await pool.query(`DELETE FROM charging_session_links WHERE transaction_id IN (?)`, [testTxIds]);
  await pool.query(`DELETE FROM charging_sessions WHERE transaction_id IN (?)`, [testTxIds]);

  // Escenario 1: encuesta normal (started/issue/stopped en C1-C4)
  runSimulator('normal');
  await wait(2000);
  const [rows] = await pool.query(
    `SELECT transaction_id, status, connector_number FROM charging_sessions WHERE transaction_id IN (?) ORDER BY transaction_id`,
    [testTxIds]
  );
  check('Escenario 1 (normal): 4 transacciones persistidas', rows.length === 4);
  check('Escenario 1: C1 completed', rows.find((r) => r.transaction_id === '90001')?.status === 'completed');
  check(
    'Escenario 1: C2 con issue termina completed (issue no fuerza estado)',
    rows.find((r) => r.transaction_id === '90002')?.status === 'completed'
  );

  // Escenario 7: evento started duplicado (idempotencia). El escenario "duplicate" publica el MISMO
  // evento (id+event+transaction_id+ts) dos veces seguidas; mqtt-bridge debe descartar la segunda copia
  // exacta, así que el audit log solo debe crecer en +1 (por el primero, que sí es un evento nuevo).
  const [beforeDup] = await pool.query(`SELECT COUNT(*) AS n FROM ocpp_events_log WHERE transaction_id = '90001'`);
  runSimulator('duplicate');
  await wait(1500);
  const [afterDup] = await pool.query(`SELECT COUNT(*) AS n FROM ocpp_events_log WHERE transaction_id = '90001'`);
  check('Escenario 7 (duplicado exacto): la segunda copia no se persiste dos veces', afterDup[0].n === beforeDup[0].n + 1);

  // Escenario 10: JSON malformado (no debe llegar a persistirse ni tumbar el servicio)
  runSimulator('malformed');
  await wait(1000);

  // Escenario 11: evento inesperado / campo ausente (debe descartarse en validación, no persistir)
  runSimulator('unexpected');
  await wait(1500);
  const [c3] = await pool.query(`SELECT last_event_type FROM charging_sessions WHERE transaction_id = '90003'`);
  check(
    'Escenarios 10/11: payloads inválidos no alteran charging_sessions existente',
    c3.length === 1 && c3[0].last_event_type === 'stopped'
  );

  // Correlación (Fase 3): candidato único -> suggested; sin candidatos -> sin vínculo
  await pool.query(
    `INSERT INTO trial_sessions (session_id, charge_point_id, charger_number, payment_mode, charge_link_status, payment_confirmed_at)
     VALUES ('e2e-test-session', 'charger-1', 1, 'simulated', 'awaiting_charge_start', NOW())`
  );
  await pool.query(`DELETE FROM charging_sessions WHERE transaction_id = '90005'`);
  await pool.query(`DELETE FROM charging_session_links WHERE transaction_id = '90005'`);
  execFileSync(
    'node',
    [
      '-e',
      `const mqtt=require('mqtt');const c=mqtt.connect('mqtt://127.0.0.1:1883');c.on('connect',()=>{c.publish('bluebird/plb/charging_sessions/ocpp_manager/plb_cs_c1_session',JSON.stringify({v:1,id:'plb_cs_c1_session',ts:new Date().toISOString(),event:'started',transaction_id:90005}),{qos:1},()=>c.end());});`,
    ],
    { cwd: SIMULATOR_DIR, stdio: 'ignore' }
  );
  await wait(1500);
  const [link] = await pool.query(`SELECT link_status FROM charging_session_links WHERE transaction_id = '90005'`);
  check('Fase 3: candidato único genera link_status=suggested', link.length === 1 && link[0].link_status === 'suggested');

  // Limpieza de datos de la prueba de correlación
  await pool.query(`DELETE FROM charging_session_links WHERE transaction_id = '90005'`);
  await pool.query(`DELETE FROM charging_sessions WHERE transaction_id = '90005'`);
  await pool.query(`DELETE FROM ocpp_events_log WHERE transaction_id = '90005'`);
  await pool.query(`DELETE FROM trial_sessions WHERE session_id = 'e2e-test-session'`);

  await pool.end();

  console.log('\n=== Resultado de pruebas E2E (Fase 8) ===');
  let allPass = true;
  for (const r of results) {
    console.log(`${r.pass ? '✔' : '✘'} ${r.name}`);
    if (!r.pass) allPass = false;
  }
  console.log(`\nTotal: ${results.length} | OK: ${results.filter((r) => r.pass).length} | FALLOS: ${results.filter((r) => !r.pass).length}`);
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error('Error ejecutando las pruebas E2E:', err);
  process.exit(1);
});
