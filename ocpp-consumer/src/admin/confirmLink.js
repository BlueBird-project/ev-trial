// Script MANUAL de confirmación controlada (no se ejecuta automáticamente). Un operador humano
// decide qué 'suggested'/'ambiguous' corresponde realmente a qué transacción, y SOLO entonces
// se construye y encola el user_event correspondiente (nunca antes).
//
// Uso:
//   node src/admin/confirmLink.js --transaction=4711 --confirmedBy=ana.ops [--trialSession=<id>]
//
// --trialSession es obligatorio únicamente si el vínculo está en estado 'ambiguous' (hay que
// indicar expresamente cuál de los candidatos registrados es el correcto).
const pool = require('../db');
const logger = require('../logger');
const { buildUserEventFromTrialSession } = require('../userEvents/fromTrialSession');
const { enqueueUserEvent } = require('../userEvents/outbox');

function parseArgs(argv) {
  const args = {};
  for (const arg of argv) {
    const match = arg.match(/^--([^=]+)=(.*)$/);
    if (match) args[match[1]] = match[2];
  }
  return args;
}

async function confirmLink({ transactionId, confirmedBy, trialSessionArg }) {
  if (!transactionId || !confirmedBy) {
    throw new Error('Uso: --transaction=<id> --confirmedBy=<usuario> [--trialSession=<id>]');
  }

  const [linkRows] = await pool.query(
    'SELECT * FROM charging_session_links WHERE transaction_id = ?',
    [String(transactionId)]
  );

  if (linkRows.length === 0) {
    throw new Error(`No existe ninguna propuesta de vínculo para la transacción ${transactionId}`);
  }

  const link = linkRows[0];

  if (link.link_status === 'rejected') {
    throw new Error(`El vínculo de la transacción ${transactionId} fue rechazado previamente; no se confirma`);
  }

  let trialSessionId = link.trial_session_id;

  if (link.link_status === 'ambiguous') {
    if (!trialSessionArg) {
      const [candidates] = await pool.query(
        'SELECT trial_session_id FROM charging_session_link_candidates WHERE transaction_id = ?',
        [String(transactionId)]
      );
      throw new Error(
        `Vínculo ambiguo: debe indicarse --trialSession=<id>. Candidatos registrados: ` +
          candidates.map((c) => c.trial_session_id).join(', ')
      );
    }
    const [validCandidate] = await pool.query(
      'SELECT 1 FROM charging_session_link_candidates WHERE transaction_id = ? AND trial_session_id = ?',
      [String(transactionId), trialSessionArg]
    );
    if (validCandidate.length === 0) {
      throw new Error(`'${trialSessionArg}' no es un candidato registrado para la transacción ${transactionId}`);
    }
    trialSessionId = trialSessionArg;
  }

  if (link.link_status === 'confirmed') {
    logger.info('El vínculo ya estaba confirmado; se reintenta solo la construcción del user_event', {
      transactionId,
    });
  } else {
    await pool.query(
      `UPDATE charging_session_links SET trial_session_id = ?, link_status = 'confirmed', confirmed_by = ?, confirmed_at = NOW()
       WHERE transaction_id = ?`,
      [trialSessionId, confirmedBy, String(transactionId)]
    );
    await pool.query(`UPDATE trial_sessions SET charge_link_status = 'confirmed' WHERE session_id = ?`, [trialSessionId]);
    logger.info('Vínculo confirmado manualmente', { transactionId, trialSessionId, confirmedBy });
  }

  const payload = await buildUserEventFromTrialSession({
    transactionId,
    connectorNumber: link.charger_number,
    trialSessionId,
  });

  const result = await enqueueUserEvent({
    transactionId,
    connectorSessionId: payload.id,
    payload,
  });

  logger.info('Resultado de encolado del user_event', { transactionId, result: result.status });
  return { trialSessionId, payload, enqueueResult: result };
}

if (require.main === module) {
  const args = parseArgs(process.argv.slice(2));
  confirmLink({
    transactionId: args.transaction,
    confirmedBy: args.confirmedBy,
    trialSessionArg: args.trialSession,
  })
    .then((result) => {
      console.log(JSON.stringify(result, null, 2));
      process.exit(0);
    })
    .catch((err) => {
      logger.error('Error confirmando vínculo', { error: err.message });
      process.exit(1);
    });
}

module.exports = { confirmLink };
