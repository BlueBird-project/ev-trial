// MANUAL controlled-confirmation script (never runs automatically). A human operator
// decides which 'suggested'/'ambiguous' link really corresponds to which transaction, and ONLY then
// is the corresponding user_event built and enqueued (never before).
//
// Usage:
//   node src/admin/confirmLink.js --transaction=4711 --confirmedBy=ana.ops [--trialSession=<id>]
//
// --trialSession is required only if the link is in the 'ambiguous' state (you must
// explicitly indicate which of the registered candidates is the correct one).
const pool = require('../db');
const logger = require('../logger');
const { buildUserEventFromTrialSession } = require('../userEvents/fromTrialSession');
const { enqueueUserEvent } = require('../userEvents/outbox');
const { triggerPublishAfterConfirm } = require('../userEvents/realPublisher');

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
    throw new Error('Usage: --transaction=<id> --confirmedBy=<user> [--trialSession=<id>]');
  }

  const [linkRows] = await pool.query(
    'SELECT * FROM charging_session_links WHERE transaction_id = ?',
    [String(transactionId)]
  );

  if (linkRows.length === 0) {
    throw new Error(`No link proposal exists for transaction ${transactionId}`);
  }

  const link = linkRows[0];

  if (link.link_status === 'rejected') {
    throw new Error(`The link for transaction ${transactionId} was previously rejected; not confirming`);
  }

  let trialSessionId = link.trial_session_id;

  if (link.link_status === 'ambiguous') {
    if (!trialSessionArg) {
      const [candidates] = await pool.query(
        'SELECT trial_session_id FROM charging_session_link_candidates WHERE transaction_id = ?',
        [String(transactionId)]
      );
      throw new Error(
        `Ambiguous link: --trialSession=<id> must be specified. Registered candidates: ` +
          candidates.map((c) => c.trial_session_id).join(', ')
      );
    }
    const [validCandidate] = await pool.query(
      'SELECT 1 FROM charging_session_link_candidates WHERE transaction_id = ? AND trial_session_id = ?',
      [String(transactionId), trialSessionArg]
    );
    if (validCandidate.length === 0) {
      throw new Error(`'${trialSessionArg}' is not a registered candidate for transaction ${transactionId}`);
    }
    trialSessionId = trialSessionArg;
  }

  // Built (and validated) before persisting the confirmation, so an invalid survey can never leave a
  // confirmed link without its user_event.
  const payload = await buildUserEventFromTrialSession({
    site: link.site,
    transactionId,
    connectorNumber: link.charger_number,
    trialSessionId,
  });

  if (link.link_status === 'confirmed') {
    logger.info('The link was already confirmed; only rebuilding the user_event', {
      transactionId,
    });
  } else {
    await pool.query(
      `UPDATE charging_session_links SET trial_session_id = ?, link_status = 'confirmed', confirmed_by = ?, confirmed_at = NOW()
       WHERE transaction_id = ?`,
      [trialSessionId, confirmedBy, String(transactionId)]
    );
    await pool.query(`UPDATE trial_sessions SET charge_link_status = 'confirmed' WHERE session_id = ?`, [trialSessionId]);
    logger.info('Link manually confirmed', { transactionId, trialSessionId, confirmedBy });
  }

  const result = await enqueueUserEvent({
    transactionId,
    connectorSessionId: payload.id,
    payload,
  });

  logger.info('user_event enqueue result', { transactionId, result: result.status });

  // Release eligible events automatically once confirmed (Jorit, 2026-12-09): try to publish
  // immediately instead of waiting for the next periodic sweep. Never throws — if the real
  // broker is unreachable or publishing is disabled, the event simply stays 'pending' in the
  // outbox and the periodic sweep will retry it later.
  await triggerPublishAfterConfirm();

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
      logger.error('Error confirming link', { error: err.message });
      process.exit(1);
    });
}

module.exports = { confirmLink };
