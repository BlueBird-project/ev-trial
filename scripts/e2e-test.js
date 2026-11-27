// Automated E2E tests (Phase 8) against the LOCAL environment (mosquitto-local + mqtt-bridge + ocpp-consumer + MySQL).
// Requires that the local stack is already up:
//   docker compose -f docker-compose.yml -f docker-compose.mqtt-local.yml up -d --no-deps --build mosquitto-local mqtt-bridge ocpp-consumer
// Run with: node scripts/e2e-test.js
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
    // LOCAL DEVELOPMENT credential only (the same one already defined in docker-compose.yml for
    // the `db` container); configurable via DB_PASSWORD so it isn't hardcoded in more than one place.
    password: process.env.DB_PASSWORD || 'rootpassword123',
    database: process.env.DB_NAME || 'ev_trial_demo',
  });

  const results = [];
  function check(name, condition) {
    results.push({ name, pass: !!condition });
  }

  // Clean up any leftovers from previous runs that used the same test transaction_id values.
  const testTxIds = ['90001', '90002', '90003', '90004'];
  await pool.query(`DELETE FROM ocpp_events_log WHERE transaction_id IN (?)`, [testTxIds]);
  await pool.query(`DELETE FROM charging_session_links WHERE transaction_id IN (?)`, [testTxIds]);
  await pool.query(`DELETE FROM charging_sessions WHERE transaction_id IN (?)`, [testTxIds]);

  // Scenario 1: normal survey (started/issue/stopped on C1-C4)
  runSimulator('normal');
  await wait(2000);
  const [rows] = await pool.query(
    `SELECT transaction_id, status, connector_number FROM charging_sessions WHERE transaction_id IN (?) ORDER BY transaction_id`,
    [testTxIds]
  );
  check('Scenario 1 (normal): 4 transactions persisted', rows.length === 4);
  check('Scenario 1: C1 completed', rows.find((r) => r.transaction_id === '90001')?.status === 'completed');
  check(
    'Scenario 1: C2 with issue ends up completed (issue does not force a status)',
    rows.find((r) => r.transaction_id === '90002')?.status === 'completed'
  );

  // Scenario 7: duplicate started event (idempotency). The "duplicate" scenario publishes the SAME
  // event (id+event+transaction_id+ts) twice in a row; mqtt-bridge must discard the second exact
  // copy, so the audit log should only grow by +1 (for the first one, which is a genuinely new event).
  const [beforeDup] = await pool.query(`SELECT COUNT(*) AS n FROM ocpp_events_log WHERE transaction_id = '90001'`);
  runSimulator('duplicate');
  await wait(1500);
  const [afterDup] = await pool.query(`SELECT COUNT(*) AS n FROM ocpp_events_log WHERE transaction_id = '90001'`);
  check('Scenario 7 (exact duplicate): the second copy is not persisted twice', afterDup[0].n === beforeDup[0].n + 1);

  // Scenario 10: malformed JSON (must not be persisted nor crash the service)
  runSimulator('malformed');
  await wait(1000);

  // Scenario 11: unexpected event / missing field (must be discarded during validation, not persisted)
  runSimulator('unexpected');
  await wait(1500);
  const [c3] = await pool.query(`SELECT last_event_type FROM charging_sessions WHERE transaction_id = '90003'`);
  check(
    'Scenarios 10/11: invalid payloads do not alter the existing charging_sessions row',
    c3.length === 1 && c3[0].last_event_type === 'stopped'
  );

  // Correlation (Phase 3): single candidate -> suggested; no candidates -> no link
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
  check('Phase 3: single candidate generates link_status=suggested', link.length === 1 && link[0].link_status === 'suggested');

  // Clean up the correlation test data
  await pool.query(`DELETE FROM charging_session_links WHERE transaction_id = '90005'`);
  await pool.query(`DELETE FROM charging_sessions WHERE transaction_id = '90005'`);
  await pool.query(`DELETE FROM ocpp_events_log WHERE transaction_id = '90005'`);
  await pool.query(`DELETE FROM trial_sessions WHERE session_id = 'e2e-test-session'`);

  await pool.end();

  console.log('\n=== E2E test results (Phase 8) ===');
  let allPass = true;
  for (const r of results) {
    console.log(`${r.pass ? '✔' : '✘'} ${r.name}`);
    if (!r.pass) allPass = false;
  }
  console.log(`\nTotal: ${results.length} | OK: ${results.filter((r) => r.pass).length} | FAILED: ${results.filter((r) => !r.pass).length}`);
  process.exit(allPass ? 0 : 1);
}

main().catch((err) => {
  console.error('Error running E2E tests:', err);
  process.exit(1);
});
