import words from '../words.js';

function fields(value, names) {
  return value !== null && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === names.length && names.every(name => Object.hasOwn(value, name));
}

// Validate the entire batch before contacting SQLite. Never forward client-supplied
// order data, recordings, notes or whole sentences to the shared dictionary.
export async function prepareWords(body, dishIds, digest) {
  if (fields(body, [])) return [];
  if (!fields(body, ['changes']) || !Array.isArray(body.changes) || body.changes.length > 50) {
    throw new Error('invalid');
  }
  return Promise.all(body.changes.map(async change => {
    const {op, alias, base, id, ready} = change || {};
    const names = ['op', 'alias', 'base'];
    if (op !== 'forget') names.push('id');
    if (op === 'import') names.push('ready');
    if (!['confirm', 'correct', 'import', 'forget'].includes(op) || !fields(change, names) ||
        !Number.isSafeInteger(base) || base < 0 || !words.safe(alias) ||
        (op !== 'forget' && !dishIds.has(id)) || (op === 'import' && typeof ready !== 'boolean')) {
      throw new Error('invalid');
    }
    const fingerprint = await digest('alias:' + words.key(alias));
    if (op === 'forget') return {op, fingerprint, base};
    return {op, fingerprint, base, alias:alias.trim(), id, ready};
  }));
}

// One row per normalized alias, including tombstones. The newest row version
// is the store revision, so deleting the last word cannot reset the clock.
export function syncWords(sql, changes, dishIds) {
  let {version} = sql.exec('SELECT coalesce(max(version), 0) AS version FROM vocabulary').one();
  if (changes.some(change => change.base > version)) return null;
  let conflict = false;
  for (const {op, fingerprint, base, alias, id, ready} of changes) {
    const [old] = sql.exec('SELECT version, id, ready FROM vocabulary WHERE fingerprint=?', fingerprint).toArray();
    const forget = op === 'forget';
    if (old) {
      const same = forget ? old.id === null : old.id === id;
      // Replaying a confirmation from an old snapshot must not turn one vote into two.
      // Imports can never override a decision or restore a forgotten word.
      if (base < old.version || op === 'import' || (op === 'confirm' && old.ready)) {
        if (!same) conflict = true;
        continue;
      }
      if (same && (forget || old.ready)) continue;
    }
    const enabled = op === 'correct' || (op === 'import' ? ready : old?.id === id);
    sql.exec(`INSERT INTO vocabulary (fingerprint, version, alias, id, ready) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(fingerprint) DO UPDATE SET version=excluded.version, alias=excluded.alias,
        id=excluded.id, ready=excluded.ready`,
      fingerprint, ++version, forget ? null : alias, forget ? null : id, forget ? null : Number(enabled));
  }
  const rows = sql.exec('SELECT alias, id, ready FROM vocabulary WHERE alias IS NOT NULL ORDER BY version DESC')
    .toArray().filter(row => dishIds.has(row.id) && words.safe(row.alias))
    .map(({alias, id, ready}) => ({alias, id, ready:!!ready}));
  return {version, rows, conflict};
}
