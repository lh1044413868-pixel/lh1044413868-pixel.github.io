/* Upload audio immediately. Only the menu parser consumes the ordered stream.
   Neither audio nor the unconfirmed conversation is written to browser storage. */
(function () {
  'use strict';
  var plan = typeof module === 'object' && module.exports ? require('./voice-plan.js') : window.WcwPlan;
  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function create(options) {
    var menu = options.menu, original = options.original;
    var jobs = [], history = [], sequence = 0, segment = 0;
    var seed = {actions:[], focusKey:null, unknown:[]}, view = copy(seed);
    var index = 0, closed = false, parsing = false, busy = false;
    function state() {
      var errors = [], waiting = 0, preview = view;
      jobs.forEach(function (job, i) {
        if (job.error) errors.push({id:job.id, number:job.number, error:job.error, text:job.text});
        else if (i >= index) {
          waiting++;
          // Show staff taps immediately even while earlier audio is uploading.
          // Their durable position in the conversation is still chronological.
          if (job.manual) preview = plan.append(menu, original, preview.actions, preview.focusKey, job.result.actions, job.id);
        }
      });
      return {waiting:waiting, errors:errors, actions:preview.actions, focusKey:preview.focusKey,
        unknown:view.unknown, history:history, busy:!!(waiting || errors.length || parsing)};
    }
    function notify() {
      if (!closed) options.onChange(state());
    }
    function replay() {
      index = 0;
      view = copy(seed);
    }
    function finish(job, result) {
      if (!result || !Array.isArray(result.actions) || !Array.isArray(result.unmatched)) throw new Error();
      var next = plan.append(menu, original, view.actions, view.focusKey, result.actions, job.id);
      view.actions = next.actions;
      view.focusKey = next.focusKey;
      result.unmatched.forEach(function (phrase, i) {
        view.unknown.push({key:'unknown-' + job.id + '-' + i, text:phrase,
          single:!result.actions.length && result.unmatched.length === 1 ? job.text : ''});
      });
      job.record.data = result;
      job.record.deferred = false;
      job.audio = null;
    }
    function independent(job) {
      // Ordinary additions don't need another paid menu call if an earlier
      // upload is repaired. Never reuse a row index against a different bill.
      var data = job.result;
      return job.manual || (data && data.actions.length && !data.unmatched.length &&
        data.actions.every(function (a) { return a.op === 'add'; }) &&
        !/那个|这个|上一|刚才|再来|一样|改|换|不要|取消|它|加一|同样|\b(it|that|another|same|last|more|instead|change|remove|cancel)\b/i.test(job.text));
    }
    function requestParse(job, ctx, signature) {
      parsing = true;
      var settled = false;
      function received(error, result) {
        if (closed || settled) return;
        settled = true;
        parsing = false;
        if (!error && (!result || !Array.isArray(result.actions) || !Array.isArray(result.unmatched))) error = 'ai_invalid';
        if (error) job.error = error;
        else {
          job.result = result;
          job.signature = signature;
        }
        pump();
      }
      try { options.parse(job.text, ctx, job.local, received); }
      catch (err) { if (settled) throw err; received('ai_invalid'); }
    }
    function pump() {
      if (closed || busy) return;
      busy = true;
      while (!parsing && index < jobs.length) {
        var job = jobs[index];
        if (job.error) { index++; continue; }
        if (job.uploading) break;
        var ctx = plan.context(menu, original, view.actions, view.focusKey);
        var signature = JSON.stringify(ctx);
        if (!job.result || (job.signature !== signature && !independent(job))) {
          requestParse(job, ctx, signature);
          continue;
        }
        try {
          var missingEarlier = jobs.slice(0, index).some(function (j) { return !!j.error; });
          // A failed segment might be the actual referent. Do not display a
          // provisional cancellation or apply a sauce to an unrelated dish.
          if (!missingEarlier || independent(job)) finish(job, job.result);
          else job.record.deferred = true;
        } catch (e) { job.error = 'ai_invalid'; }
        index++;
      }
      busy = false;
      notify();
    }
    function register(audio, filename, text, local, manual) {
      var record = {id:++sequence, text:text, number:manual ? 0 : ++segment};
      var job = {id:record.id, number:record.number, record:record, audio:audio, filename:filename,
        text:text, local:local, manual:!!manual, result:manual, error:'', uploading:false};
      jobs.push(job);
      if (!manual) history.push(record);
      return job;
    }
    function upload(job) {
      job.uploading = true;
      var settled = false;
      function received(error, result) {
        if (closed || settled) return;
        settled = true;
        job.uploading = false;
        if (error || !result || typeof result.text !== 'string' || !result.text.trim()) {
          job.error = error || 'ai_audio';
        } else job.record.text = job.text = result.text.trim();
        pump();
      }
      try { options.transcribe(job.audio, job.filename, received); }
      catch (err) { if (settled) throw err; received('network'); }
    }
    return {
      state:state,
      // Once every gap is closed, adopt any edits as the exact starting point
      // for the next round. Earlier recordings are never replayed or rebilled.
      adopt:function (actions, focus, unknown) {
        if (closed || state().busy) return false;
        seed = copy({actions:actions, focusKey:focus, unknown:unknown});
        jobs = [];
        replay();
        return true;
      },
      audio:function (blob, filename) {
        if (closed) return;
        upload(register(blob, filename, '', false, null));
        pump();
      },
      text:function (text, local) {
        if (closed) return;
        register(null, '', text, local, null);
        pump();
      },
      manual:function (action) {
        if (closed) return;
        register(null, '', '', true, {text:'', actions:[action], unmatched:[]});
        pump();
      },
      retry:function (id, replacement) {
        var job = jobs.filter(function (j) { return j.id === id; })[0];
        if (closed || !job || !job.error) return;
        job.error = '';
        job.result = null;
        if (replacement) {
          job.record.text = job.text = replacement;
          job.local = true;
        }
        replay();
        if (!job.text) upload(job);
        pump();
      },
      close:function () {
        closed = true;
        jobs.forEach(function (job) { job.audio = null; });
        history = jobs = [];
      }
    };
  }
  var api = {create:create};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwQueue = api;
})();
