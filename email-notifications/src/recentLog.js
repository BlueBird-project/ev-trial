// Recent in-memory log for the Integration Monitor ("Email Notifications" section).
// Never contains email addresses nor email content: only operational metadata.
const MAX_ENTRIES = 50;
const entries = [];

function push(entry) {
  entries.unshift({ ...entry, timestamp: new Date().toISOString() });
  if (entries.length > MAX_ENTRIES) entries.length = MAX_ENTRIES;
}

function getRecent() {
  return entries;
}

module.exports = { push, getRecent };
