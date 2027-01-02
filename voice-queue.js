/* Upload audio immediately. Only the menu parser consumes the ordered stream.
   Neither audio nor the unconfirmed conversation is written to browser storage. */
(function () {
  'use strict';
  var plan = typeof module === 'object' && module.exports ? require('./voice-plan.js') : window.WcwPlan;
  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function create(options) {
    var menu = options.menu, original = options.original;
    var jobs = [], history = [], sequence = 0, segment = 0, omitted = {};
    var seed = {actions:[], focusKey:null, unknown:[], blocked:false, repeats:[], recent:[],
      sodas:[], sodaFocus:null}, view = copy(seed);
    var index = 0, closed = false, parsing = false, busy = false;
    function state() {
      var errors = [], waiting = 0, preview = view;
      jobs.forEach(function (job, i) {
        if (job.error) errors.push({id:job.id, number:job.number, error:job.error,
          text:job.record.ai === 'failed' ? job.record.text : job.text});
        else if (i >= index) {
          waiting++;
          // Show staff taps immediately even while earlier audio is uploading.
          // Their durable position in the conversation is still chronological.
          if (job.manual) preview = plan.append(menu, original, preview.actions, preview.focusKey, job.result.actions, job.id);
        }
      });
      return {waiting:waiting, errors:errors, actions:preview.actions, focusKey:preview.focusKey,
        sodas:view.sodas, sodaFocus:view.sodaFocus,
        unknown:view.unknown.filter(function (u) { return omitted[u.key] !== u.text; }),
        blocked:view.blocked, repeats:view.repeats, history:history, busy:!!(waiting || errors.length || parsing)};
    }
    function notify() {
      if (!closed) options.onChange(state());
    }
    function replay() {
      index = 0;
      view = copy(seed);
      jobs.forEach(function (j) { delete j.record.data; delete j.record.deferred; });
    }
    // A proposed dish can change category only while the exact unedited
    // addition is still in focus. A key by itself survives a manual edit.
    function sameInference(prev, actions, focus) {
      var a = actions[prev.index];
      return a && a.key === prev.key && focus === prev.key && a.id === prev.id &&
        a.op === 'add' && a.target === -1 && a.inferred && a.opt === -1 && a.qty === prev.qty &&
        !a.optionChosen && !a.corrected && !a.remember && !a.zh && !a.en;
    }
    // "Two orders of dumplings" can be completed by "ten pieces each".
    // Every candidate must be the same product in a distinct pack size.
    function packChoices(c) {
      if (c.size || c.separate || !c.actions || c.ids.length < 2 ||
          typeof c.qty !== 'number' || c.qty < 1 || c.qty > 99 || c.qty % 1 !== 0) return;
      var group, sizes = [];
      for (var i = 0; i < c.ids.length; i++) {
        var id = c.ids[i], a = c.actions[id], pair = id.split(':');
        if (!a || a.id !== id || a.op !== 'add' || a.opt !== 0 || a.qty !== c.qty || a.zh || a.en) return;
        var cat = menu.filter(function (category) { return category.id === pair[0]; })[0];
        var dish = cat && cat.items[+pair[1]];
        var pack = dish && dish.o.length === 1 && /^(.+) \(([1-9]\d?)\)$/.exec(dish.en);
        if (!pack || sizes.indexOf(pack[2]) >= 0) return;
        var name = pair[0] + ':' + pack[1];
        if (group && group !== name) return;
        group = name;
        sizes.push(pack[2]);
      }
      return c.ids.slice();
    }
    function context(job) {
      var ctx = plan.context(menu, original, view.actions, view.focusKey);
      if (view.sodas.length) {
        ctx.sodas = view.sodas;
        ctx.sodaFocus = view.sodaFocus;
      }
      if (view.blocked) { ctx.blocked = true; ctx.focus = -1; }
      // An unnamed new total must refer to one unedited, immediately
      // preceding spoken addition. Never infer it from the original ticket.
      var single = view.single, a = view.actions[0];
      if (single && !job.manual && !job.part.uncertain && !job.part.newDish &&
          !view.unknown.length && !view.repeats.length && !view.sodas.length &&
          ctx.focus === 0 && ctx.lines.length === 1 && view.actions.length === 1 &&
          a.key === single.key && a.id === single.id && a.qty === single.qty && a.opt === single.opt &&
          !a.corrected && !a.optionChosen && !!a.remember === single.remember && !a.zh && !a.en &&
          single.role === (job.part.role || '') && job.created - single.created <= 35000 &&
          (single.number === job.number ? single.turn === job.part.turn :
           single.number + 1 === job.number && !job.part.multi && !single.multi)) {
        ctx.canRecount = true;
      }
      // Only the immediately preceding question or inference can continue.
      // Carry it through a checkpoint, but never across a different speaker,
      // a manual tap, or a gap in the recordings.
      var prev = view.nameStart;
      if (prev && !job.manual && !job.part.uncertain && !job.part.newDish &&
          (prev.number === job.number ? prev.turn === job.part.turn : !job.part.multi && !prev.multi) &&
          prev.role === (job.part.role || '') && omitted[prev.key] !== prev.text) {
        if (!prev.inferred) ctx.nameStart = prev;
        else if (!view.sodas.length && sameInference(prev,view.actions,view.focusKey) &&
                 ctx.focus >= 0 && ctx.lines[ctx.focus].pending) {
          ctx.nameStart = copy(prev);
          ctx.nameStart.target = ctx.focus;
        }
      }
      return ctx;
    }
    function summary(job, result, applied, unmatched) {
      var record = job.record;
      if (!record.data) record.data = {actions:[], unmatched:[], text:''};
      var data = record.data;
      data.text += (data.text ? '，' : '') + (result.text || job.text);
      data.actions = data.actions.concat(applied);
      data.unmatched = data.unmatched.concat(unmatched);
      job.audio = null;
    }
    function finish(job, result) {
      if (!result || !Array.isArray(result.actions) || !Array.isArray(result.unmatched)) throw new Error();
      var before = plan.snapshot(menu, original, view.actions, view.focusKey);
      var repeats = view.repeats.slice(), recent = view.recent.slice(), focusKey = view.focusKey;
      var actions = view.actions, applied = [], unknown = result.unmatched.slice(), last, conflict = false;
      var role = job.part.role, now = job.created;
      // Only recent *spoken* actions, never the committed ticket, manual taps
      // or a distant mention. Recompute candidates in order after each retry.
      recent = recent.filter(function (r) { return job.number === 0 ||
        (job.number - r.number <= 4 && now - r.created <= 35000); });
      var eligible = before.lines.map(function (line, i) {
        return recent.some(function (r) { return r.key === before.refs[i].key; }) ? line : null;
      });
      function track(key) {
        if (!key || job.manual) return;
        recent = recent.filter(function (r) { return r.key !== key; });
        recent.push({key:key, number:job.number, position:job.position, created:now, role:role || ''});
        if (recent.length > 8) recent.shift();
      }
      if (result.recount) {
        var n = result.recount, ref = before.refs[n.target], current = ref && actions[ref.index];
        if (current && current.op === 'add' && current.id === n.id && current.qty === n.old &&
            (n.opt < 0 || n.opt === current.opt) && n.qty >= 1 && n.qty <= 99 && n.qty % 1 === 0) {
          actions = copy(actions);
          current = actions[ref.index];
          current.qty = n.qty;
          delete current.phrase;
          current.remember = false;
          last = focusKey = current.key;
          repeats = repeats.filter(function (r) { return r.key !== current.key; });
        } else unknown.push(job.text);
      }
      result.actions.forEach(function (a, i) {
        var hit = !job.manual && !result.soda && options.repeat && options.repeat(menu, eligible, a, job.text, role,
          recent.length ? recent[recent.length - 1].role : '');
        if (!hit) {
          if (result.checkOnly) unknown.push(job.text);
          else applied.push(a);
          return;
        }
        var match = before.refs[hit.target], row = before.lines[hit.target];
        var changed = hit.reason === 'quantity' || (row.pending && a.opt >= 0) || (!row.note && !!(a.en || a.zh));
        // All sentences from a full recording share one capture timestamp.
        // A distant repeat may actually be a new portion. Ask before merging.
        var distant = !changed && !result.checkOnly && role !== 'staff' && recent.some(function (r) {
          return r.key === match.key && r.number === job.number && job.position - r.position > 4;
        });
        conflict = conflict || changed || distant;
        var add = copy(a);
        delete add.phrase;
        add.remember = false;
        repeats.push({id:job.id + '-' + i, key:match.key, action:add, text:job.text, role:role,
          old:row.n, review:changed || distant, distant:distant, number:job.number});
        if (!changed && !distant) last = focusKey = match.key;
      });
      var next = plan.append(menu, original, actions, focusKey, applied, job.id);
      if (result.joinedKey && view.nameStart && result.joinedKey === view.nameStart.key) {
        view.unknown = view.unknown.filter(function (u) { return u.key !== result.joinedKey; });
      }
      view.nameStart = null;
      // A size/note edit creates a new plan key for the same row. Carry
      // its read-back card across that edit, but never across cancellation.
      applied.forEach(function (a, i) {
        var key = 'segment-' + job.id + '-' + i;
        if (a.op === 'update' && (!a.id || a.id === before.lines[a.target].id) &&
            (!a.qty || a.qty === before.lines[a.target].n)) {
          var oldKey = before.refs[a.target].key;
          repeats = repeats.map(function (r) {
            if (r.key !== oldKey) return r;
            var updated = copy(r);
            updated.key = key;
            return updated;
          });
        }
        if (a.op !== 'remove') track(key);
      });
      if (last) track(last);
      view.repeats = repeats.filter(function (r) {
        return next.actions.some(function (a) { return a.key === r.key && a.id === r.action.id; });
      });
      view.recent = recent;
      view.actions = next.actions;
      view.focusKey = next.focusKey;
      view.single = null;
      if (!job.manual && !job.part.stale && !job.part.uncertain && !original.length &&
          role !== 'staff' && role !== 'background' && !unknown.length && !conflict &&
          applied.length === 1 && applied[0].op === 'add' && next.actions.length === 1) {
        view.single = {key:next.focusKey, id:applied[0].id, qty:applied[0].qty, opt:applied[0].opt,
          remember:!!applied[0].remember, number:job.number, created:now, role:role || '',
          turn:job.part.turn, multi:job.part.multi};
      }
      if (result.soda) {
        var change = result.soda;
        var position = change.key ? view.sodas.map(function (s) { return s.key; }).indexOf(change.key) : -1;
        view.sodas = view.sodas.slice();
        if (position >= 0) view.sodas.splice(position, 1);
        if (change.next) {
          view.sodas.splice(position < 0 ? view.sodas.length : position, 0, copy(change.next));
        }
        view.sodaFocus = change.next ? change.next.key : null;
        // Never direct a sauce or cancellation to the last food while
        // waiting for a brand. No synthetic line goes to the order engine.
        if (view.sodaFocus || !applied.length) {
          view.focusKey = null;
          view.blocked = true;
        }
      } else if (applied.length || last || unknown.length || conflict) view.sodaFocus = null;
      if (unknown.length || conflict) {
        view.blocked = true;
        view.focusKey = null;
        view.sodaFocus = null;
      } else if (!view.sodaFocus && (applied.length || last)) {
        view.blocked = !view.focusKey && applied.some(function (a) { return a.op === 'remove'; });
      }
      if (result.reviewName === true && result.actions.length === 1 && applied.length === 1 &&
          !view.blocked && !view.sodas.length && !job.manual && !job.part.stale && !job.part.uncertain &&
          role !== 'staff' && role !== 'background' && applied[0].op === 'add') {
        var start = {key:view.focusKey, index:next.actions.length - 1, text:job.text, name:'',
          inferred:true, id:applied[0].id, unsized:[applied[0].id], qty:applied[0].qty, size:'',
          role:role || '', number:job.number, turn:job.part.turn, multi:job.part.multi};
        if (sameInference(start,next.actions,view.focusKey)) view.nameStart = start;
      }
      unknown.forEach(function (phrase, i) {
        var u = {key:'unknown-' + job.id + '-' + i, text:phrase, role:role,
          single:!job.part.multi && !job.part.uncertain && !result.actions.length && unknown.length === 1 ? job.text : ''};
        if (result.editHint && !job.part.uncertain && !result.actions.length && unknown.length === 1) {
          var target = result.editHint.target, ref = before.refs[target];
          if (ref && ref.source === -1 && before.focus === target) {
            u.edit = {key:ref.key,line:copy(before.lines[target]),action:copy(result.editHint)};
            u.single = '';
          }
        }
        if (result.nameChoices) {
          u.choices = result.nameChoices;
          u.single = '';
          var c = u.choices;
          var packs = packChoices(c);
          var lemonades = !c.separate && !c.size && c.ids.length === 3 &&
            c.ids.every(function (id) {return /^drink:[789]$/.test(id);}) &&
            /(?:柠檬水|lemonades?)$/i.test(phrase) && !/[?？不免少去无]|\b(?:no|without|less|diet|zero)\b/i.test(phrase);
          var kinds = !c.separate && c.ids.length > 1 && c.qty > 0 &&
            /(?:炒饭|捞面|四川|湖南|芥兰|芥蓝|西兰花|fried rice|lo mein|hunan|szechuan|broccoli|noodles?|鸡翅|排骨尾|rib tips|chicken wings?)$/i.test(phrase);
          var unsized = !c.separate && !c.size && c.actions && c.ids.filter(function (id) {
            var a = c.actions[id];
            return a && a.opt === -1 && a.qty === c.qty && !a.zh && !a.en;
          });
          if ((c.name || packs || lemonades || kinds || unsized && unsized.length) && !job.part.uncertain) {
            view.nameStart = {key:u.key, text:phrase, name:u.choices.name, qty:u.choices.qty, size:u.choices.size,
              role:role || '', number:job.number, turn:job.part.turn, multi:job.part.multi};
            if (unsized && unsized.length) view.nameStart.unsized = unsized;
            if (packs) view.nameStart.packs = packs;
            if (lemonades) view.nameStart.lemonades = c.ids.slice();
            if (kinds) view.nameStart.kinds = c.ids.slice();
            if (c.recognized) view.nameStart.recognized = c.recognized;
          }
        }
        view.unknown.push(u);
      });
      summary(job, result, applied, unknown);
    }
    function independent(job) {
      // Ordinary additions don't need another paid menu call if an earlier
      // upload is repaired. Never reuse a row index against a different bill.
      var data = job.result;
      // "Baby shrimp" can inherit a count from an earlier "two teriyaki"
      // when that recording succeeds on retry. Re-evaluate it locally.
      if (data && (data.nameMatch || data.reviewName)) return false;
      // A previous failed clip might contain a quantity and ice instructions
      // for what first appeared to be a stand-alone brand.
      if (options.soda && !job.manual && data && (data.soda || data.actions.some(function (a) {
        return options.soda.ids.indexOf(a.id) >= 0;
      }))) return false;
      return job.manual || (data && data.actions.length && !data.unmatched.length &&
        data.actions.every(function (a) { return a.op === 'add'; }) &&
        !/那个|这个|上一|刚才|再来|一样|改|换|不要|取消|它|加一|同样|\b(it|that|another|same|last|more|instead|change|remove|cancel)\b/i.test(job.text));
    }
    // Uploads can finish in any order. Ask about a whole recording only when
    // its first sentence reaches the head of the queue with the right ticket.
    function requestReview(job, ctx, signature) {
      var record = job.record, settled = false;
      var steps = jobs.filter(function (step) { return step.record === record; });
      var parts = steps.map(function (step) {
        var part = step.part, uncertain = !!part.uncertain || part.role === 'background';
        return {text:part.chatter || uncertain ? '' : step.text, role:part.role || '',
          chatter:!!part.chatter, uncertain:uncertain};
      });
      parsing = true;
      record.ai = 'reviewing';
      function received(error, rows) {
        if (closed || settled) return;
        settled = true;
        parsing = false;
        // Never apply a shifted or partial response to the wrong sentence.
        if (!error && (!Array.isArray(rows) || rows.length !== steps.length || steps.some(function (step,i) {
          var row = rows[i];
          return !row || !Array.isArray(row.actions) || !Array.isArray(row.unmatched) || !Array.isArray(row.ideas);
        }))) error = 'ai_invalid';
        if (error) {
          job.error = error;
          record.ai = 'failed';
        } else {
          record.ai = 'done';
          steps.forEach(function (step,i) {
            step.reviewed = rows[i];
            step.reviewContext = signature;
          });
        }
        pump();
      }
      try { options.review(parts,ctx,received,steps.map(function (step) { return step.part.turn; })); }
      catch (err) { if (settled) throw err; received('ai_invalid'); }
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
      try {
        var uncertain = job.part.uncertain || job.part.reviewOnly || job.part.role === 'background';
        if (job.part.chatter || uncertain) {
          received(null, {text:job.text, actions:[], unmatched:uncertain ? [job.text] : [],
            nameChoices:job.part.reviewOnly && job.part.choices});
        } else {
          if (job.reviewed) {
            // A previous retry or even an earlier sentence in this recording
            // can change target indices. Let the current local dialogue rules
            // resolve references; never replay an edit against another line.
            var stale = job.reviewContext !== signature && job.reviewed.actions.some(function (a) {
              return !a || a.op !== 'add';
            });
            job.part.stale = !!job.record.contextChanged;
            job.part.cloud = stale ? {actions:[], unmatched:[job.text], ideas:[]} : copy(job.reviewed);
            if (job.part.stale) delete job.part.cloud.recognized;
          }
          var soda = options.soda && options.soda.parse(menu, ctx, job.text, job.id);
          if (soda) received(null, soda);
          else options.parse(job.text, ctx, job.local, received, job.part);
        }
      }
      catch (err) { if (settled) throw err; received('ai_invalid'); }
    }
    function pump() {
      if (closed || busy) return;
      busy = true;
      while (!parsing && index < jobs.length) {
        var job = jobs[index];
        if (job.error || job.record.ai === 'failed') {
          view.nameStart = null;
          index++;
          continue;
        }
        if (job.record.excluded) {
          // The clerk verified this clip. Don't attach a later ambiguous
          // "that one" to an earlier dish across an unheard gap.
          view.blocked = true;
          view.focusKey = view.sodaFocus = null;
          view.nameStart = null;
          index++;
          continue;
        }
        if (job.uploading) break;
        var ctx = context(job);
        var signature = JSON.stringify(ctx);
        // Compare the input ticket once per recording. Later phrases in
        // this same recording naturally see the preceding new dishes.
        if (job.reviewed && !job.position) job.record.contextChanged = job.reviewContext !== signature;
        if (options.review && !job.manual && !job.local && !job.record.ai) {
          requestReview(job, ctx, signature);
          continue;
        }
        if (!job.result || (job.signature !== signature && !independent(job)) ||
            (job.reviewed && !!job.part.stale !== !!job.record.contextChanged && !independent(job))) {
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
        text:text, local:local, manual:!!manual, result:manual, error:'', uploading:false, part:{}, created:Date.now()};
      jobs.push(job);
      if (!manual) history.push(record);
      return job;
    }
    function expand(job, text, turns) {
      job.text = job.record.text = text;
      if (turns) job.record.turns = turns;
      if (!options.split) return;
      var parts = options.split(text, turns, menu);
      if (!parts || !parts.length) return;
      // Never flatten speaker labels or unresolved speech into a single
      // unguarded order. Retain any overflow as explicit text for review.
      if (parts.length > 60) {
        var meaningful = parts.filter(function (p) { return !p.chatter; });
        parts = meaningful.length ? meaningful : [parts[0]];
        if (parts.length > 60) {
          var rest = parts.slice(60).map(function (p) { return p.text; }).join('，');
          parts = parts.slice(0,60).concat([{text:rest, uncertain:true, multi:true}]);
        }
      }
      var offset = jobs.indexOf(job);
      parts.forEach(function (part, i) {
        var step = job;
        if (i) {
          step = {id:++sequence, number:job.number, record:job.record, audio:job.audio,
            created:job.created, local:job.local, manual:false, result:null, error:'', uploading:false};
          jobs.splice(offset + i, 0, step);
        }
        step.text = part.text;
        step.part = part;
        step.position = i;
      });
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
        } else expand(job, result.text.trim(), result.turns);
        pump();
      }
      try { options.transcribe(job.audio, job.filename, received, job.phone); }
      catch (err) { if (settled) throw err; received('network'); }
    }
    function retryJobs(ids, replacement) {
      if (closed) return;
      var failed = jobs.filter(function (j) { return j.error && ids.indexOf(j.id) >= 0; });
      if (!failed.length) return;
      failed.forEach(function (job) {
        job.error = '';
        job.result = null;
        if (job.record.ai === 'failed') delete job.record.ai;
        if (replacement && options.review) {
          // The correction replaces the entire input, not just its first
          // clause. Keep its place in line and leave later recordings intact.
          var record = job.record, first = jobs.findIndex(function (step) { return step.record === record; });
          job = jobs[first];
          while (jobs[first + 1] && jobs[first + 1].record === record) jobs.splice(first + 1,1);
          delete record.turns;
          delete record.ai;
          delete job.reviewed;
          delete job.reviewContext;
          job.part = {};
          job.local = false;
          job.error = '';
          job.result = null;
          expand(job,replacement);
        } else if (replacement) {
          var wholeClip = !job.text && options.split;
          job.text = replacement;
          job.part = {};
          job.record.text = jobs.filter(function (j) { return j.record === job.record; })
            .map(function (j) { return j.text; }).join('，');
          delete job.record.turns;
          job.local = true;
          if (wholeClip) expand(job,replacement);
        }
        job.uploading = !job.text;
      });
      // One rewind for the whole batch. Later clips keep their transcripts.
      replay();
      failed.forEach(function (job) { if (job.uploading) upload(job); });
      pump();
    }
    return {
      state:state,
      // Once every gap is closed, adopt any edits as the exact starting point
      // for the next round. Earlier recordings are never replayed or rebilled.
      adopt:function (actions, focus, unknown, repeats, blocked) {
        if (closed || state().busy) return false;
        var prev = view.nameStart, keep = prev && (prev.inferred ?
          !blocked && sameInference(prev,actions,focus) :
          !focus && unknown.some(function (u) { return u.key === prev.key && u.text === prev.text; }));
        seed = copy({actions:actions, focusKey:focus, unknown:unknown, repeats:repeats || view.repeats,
          nameStart:keep ? prev : null, single:view.single,
          sodas:view.sodas, sodaFocus:focus ? null : view.sodaFocus,
          recent:view.recent, blocked:typeof blocked === 'boolean' ? blocked : view.blocked});
        jobs = [];
        replay();
        return true;
      },
      audio:function (blob, filename, phone) {
        if (closed) return;
        var job = register(blob, filename, '', false, null);
        job.phone = phone;
        upload(job);
        pump();
      },
      text:function (text, local) {
        if (closed) return;
        expand(register(null, '', text, local, null), text);
        pump();
      },
      manual:function (action) {
        if (closed) return;
        register(null, '', '', true, {text:'', actions:[action], unmatched:[]});
        pump();
      },
      chooseSoda:function (key, id, one) {
        if (closed || !options.soda || state().busy) return;
        var row = view.sodas.filter(function (s) { return s.key === key; })[0];
        if (!row) return;
        var qty = one ? 1 : row.qty, rest = null, actions = [];
        if (id) {
          var a = options.soda.choice(menu,row,id,qty);
          if (!a) return;
          actions.push(a);
          if (qty < row.qty) { rest = copy(row); rest.qty -= qty; }
        }
        register(null, '', '', true, {text:'', actions:actions, unmatched:[],
          soda:{key:key,next:rest}});
        pump();
      },
      clip:function (id) {
        var job = jobs.filter(function (j) { return j.id === id; })[0];
        return !closed && job && job.error ? job.audio : null;
      },
      retry:function (id, replacement) { retryJobs([id], replacement); },
      retryAll:function (ids) { retryJobs(ids); },
      excludeUnheard:function (ids) {
        if (closed || !ids.length || state().waiting || parsing) return;
        var silent = jobs.filter(function (job) {
          return ids.indexOf(job.id) >= 0 && job.audio && job.error === 'ai_audio' && !job.text;
        });
        if (silent.length !== ids.length) return;
        silent.forEach(function (job) {
          job.record.excluded = true;
          job.error = '';
          job.audio = null;
        });
        replay();
        pump();
      },
      resolveUnknown:function (key, phrase, actions) {
        if (closed || !state().unknown.some(function (u) { return u.key === key && u.text === phrase; })) return;
        omitted[key] = phrase;
        if (actions.length) register(null, '', '', true, {text:'', actions:actions, unmatched:[]});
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
