// Shared register vocabulary. Only short validated names and menu IDs go on
// the wire. Keep unsent edits separate from the local read cache so a stale
// iPad cannot re-publish a deleted word when it next comes online.
(function () {
  'use strict';

  function create(book, storage, send, notify, words) {
    var stateKey = 'wcw-word-sync-v1', state, memoryOnly = false;
    var running = false, closed = false, later, failures = 0, listeners = [], refreshed = 0;
    var key = words.key, safe = words.safe;

    function version(n) { return typeof n === 'number' && n >= 0 && n % 1 === 0 && n <= 9007199254740991; }
    function clean(row) {
      if (!row || !safe(row.alias) || !version(row.base) ||
          ['correct','confirm','forget','import'].indexOf(row.op) < 0) return;
      var value = {op:row.op, alias:row.alias, base:row.base};
      if (row.op !== 'forget') {
        if (typeof row.id !== 'string' || !book.item(row.id)) return;
        value.id = row.id;
        if (row.op === 'import') value.ready = row.ready === true;
      }
      return value;
    }
    function read() {
      if (!memoryOnly) try {
        var data = JSON.parse(storage.getItem(stateKey));
        if (data && version(data.version) && Array.isArray(data.changes)) {
          state = {version:data.version, changes:data.changes.map(clean).filter(Boolean)};
        }
      } catch (e) {}
      if (state) return;
      // On first use only, merge former device-only entries into empty slots.
      // The server also remembers deletions, even for devices never seen before.
      var old = book.legacy ? book.legacy() : book.list();
      state = {version:0, changes:old.map(function (r) {
        return {op:'import', alias:r.alias, id:r.id, ready:r.ready, base:0};
      })};
      persist();
    }
    function persist() {
      try {
        storage.setItem(stateKey, JSON.stringify(state));
      } catch (e) { memoryOnly = true; }
    }
    function report(status) {
      notify({status:status, pending:state.changes.length, memoryOnly:memoryOnly});
    }
    function done() {
      var ready = listeners;
      listeners = [];
      ready.forEach(function (fn) { fn(); });
    }
    function merge(remote, sent) {
      read();
      if (remote.version < state.version) return;
      var batch = Object.create(null), pending = Object.create(null);
      sent.forEach(function (r) { batch[key(r.alias)] = r; });
      state.changes = state.changes.filter(function (r) {
        var name = key(r.alias), sentRow = batch[name];
        if (sentRow && JSON.stringify(r) === JSON.stringify(sentRow)) return false;
        // A second local correction can arrive while the first is in flight.
        if (sentRow && !remote.conflict && r.base === sentRow.base) r.base = remote.version;
        pending[name] = true;
        return true;
      });
      var local = book.list().filter(function (r) { return pending[key(r.alias)]; });
      var rows = remote.rows.filter(function (r) { return !pending[key(r.alias)]; });
      if (!book.replace(local.concat(rows))) memoryOnly = true;
      state.version = remote.version;
      persist();
    }
    function refresh(ready) {
      if (closed) return;
      if (typeof ready === 'function') listeners.push(ready);
      if (running) return;
      clearTimeout(later);
      read();
      running = true;
      var sent = state.changes.slice(0, 50);
      report('syncing');
      send(sent.length ? {changes:sent} : {}, function (error, remote) {
        if (closed) return;
        running = false;
        if (error || !remote || !version(remote.version) || (book.legacy && remote.version < state.version) || !Array.isArray(remote.rows) ||
            !remote.rows.every(function (r) { return r && safe(r.alias) && typeof r.id === 'string' &&
              book.item(r.id) && typeof r.ready === 'boolean'; })) {
          if (book.legacy) book.replace([]);
          refreshed = 0;
          report('offline');
          // No AI request or recording is ever retried here.
          if (state.changes.length) {
            failures++;
            later = setTimeout(refresh, Math.min(60000, 2000 * Math.pow(2, Math.min(failures, 5))));
          }
          done();
          return;
        }
        failures = 0;
        merge(remote, sent);
        if (state.changes.length) { refresh(); return; }
        refreshed = Date.now();
        report(remote.conflict ? 'conflict' : 'synced');
        done();
      });
    }
    function beforeReview(ready) {
      if (closed) return;
      // Opening the panel and starting a recording already start a pull.
      // Wait for it on fast submissions. Refresh again after long recordings.
      var age = Date.now() - refreshed;
      if (!running && refreshed && age >= 0 && age < 10000 && !state.changes.length) ready();
      else refresh(ready);
    }
    function queue(change) {
      read();
      change.base = state.version;
      var name = key(change.alias);
      state.changes = state.changes.filter(function (r) {
        if (key(r.alias) !== name) return true;
        // Two independent confirmations while offline count just as online.
        if (change.op === 'confirm' && r.id === change.id && (r.op === 'confirm' || r.op === 'import')) {
          change.op = 'correct';
        }
        return false;
      });
      state.changes.push(change);
      persist();
    }
    function learn(changes) {
      changes.forEach(function (r) {
        if (!book.item(r.id) || !book.learnable(r.alias, r.corrected)) return;
        if (!r.corrected && book.list().some(function (row) { return row.ready && key(row.alias) === key(r.alias); })) return;
        if (book.legacy) {
          // Only the server decides when an entry is ready or superseded.
          if (r.corrected) book.forget(r.alias);
        } else if (!book.learn(r.alias, r.id, r.corrected)) memoryOnly = true;
        queue({op:r.corrected ? 'correct' : 'confirm', alias:r.alias, id:r.id});
      });
      if (changes.length) refresh();
    }
    function forget(alias) {
      if (!safe(alias)) return;
      if (!book.forget(alias)) memoryOnly = true;
      queue({op:'forget', alias:alias});
      refresh();
    }
    function stop() {
      closed = true;
      listeners = [];
      if (book.legacy) book.replace([]);
      clearTimeout(later);
    }
    read();
    return {learn:learn, forget:forget, refresh:refresh, beforeReview:beforeReview, stop:stop};
  }
  var api = {create:create};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwSync = api;
})();
