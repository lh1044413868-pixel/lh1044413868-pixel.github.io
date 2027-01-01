(function () {
  'use strict';

  var api = 'https://wcw-staff-api.lh1044413868.workers.dev/api/';
  var storageKey = 'wcw-session-v1';
  var till, session, expiryTimer, authenticating = false;
  var recording, clock, original, pending, conversation, mode = '';
  var book, names, sync, proposal, retryId;
  var requests = [], history = [], learning = [], dismissed = [];
  var phone = false, lastStop = -Infinity;
  var splitSoda = {}, recoveryOpen = null, playing, hintStep = {};
  var fileCheck, selecting;
  var roles = {customer:'可能是客人', staff:'可能是店员', background:'疑似旁人', unknown:'未分清'};
  var pin = $('staffPin');
  var text = $('voiceText');
  var mic = $('micBtn');
  var voice = $('voiceSheet');
  if (window.WcwReviewTouch) window.WcwReviewTouch.bind(voice);
  var limits = window.WcwVoiceLimits;
  text.maxLength = limits.textChars;

  function $(id) { return document.getElementById(id); }
  function hide(el, hidden) { el.hidden = hidden; }
  function message(code) {
    var errors = {
      wrong_pin: '密码不正确，请重试',
      locked: '密码错误次数过多，请在 15 分钟后再试',
      expired: '登录已过期，请重新输入密码',
      network: '网络未连接，请检查网络后重试',
      invalid: '内容过长或格式不对，请分开说',
      ai_quota: 'AI 额度不足，可以先手动点菜',
      ai_audio: '没有听清，请重新录音或用键盘听写',
      ai_busy: 'AI 正忙，请稍后重试',
      ai_timeout: 'AI 识别超时，请重试',
      ai_invalid: '没有识别清楚，请分开说或手动点菜',
      ai_unavailable: 'AI 暂不可用，请重试或手动点菜'
    };
    return errors[code] || '服务暂不可用，请稍后重试';
  }

  // Safari on older iPads has limited fetch/abort support. Do not retry billable requests.
  function post(route, data, token, callback) {
    var xhr = new XMLHttpRequest();
    var form = data instanceof FormData;
    xhr.open('POST', api + route);
    xhr.timeout = route === 'order' ? (form ? limits.transcribeMs + limits.parseMs + 45000 : limits.parseMs + 10000) :
      route === 'words' ? 6500 : 12000;
    if (token) xhr.setRequestHeader('Authorization', 'Bearer ' + token);
    if (!form) xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.onload = function () {
      var body;
      try { body = JSON.parse(xhr.responseText); } catch (e) {}
      if (xhr.status === 200 && body) callback(null, body);
      else callback(xhr.status === 401 && route !== 'login' ? 'expired' : (body && body.error) || 'unavailable', body);
    };
    xhr.onerror = function () { callback('network'); };
    if (route === 'order') xhr.onabort = xhr.onerror;
    xhr.ontimeout = function () { callback(route === 'order' ? 'ai_timeout' : 'network'); };
    xhr.send(form ? data : JSON.stringify(data));
    return xhr;
  }

  function saved(type) {
    try {
      var value = JSON.parse(window[type].getItem(storageKey));
      if (value && /^[a-f0-9]{64}$/.test(value.token) && value.expires > Date.now()) return value;
      if (value) window[type].removeItem(storageKey);
    } catch (e) {}
  }
  function forget() {
    try { sessionStorage.removeItem(storageKey); } catch (e) {}
    try { localStorage.removeItem(storageKey); } catch (e) {}
  }
  function loginBusy(active) {
    authenticating = active;
    pin.disabled = $('loginSubmit').disabled = active;
    $('loginLabel').textContent = active ? '正在验证…' : '进入点单';
  }
  function checkExpiry() {
    clearTimeout(expiryTimer);
    if (!session) return;
    var remaining = session.expires - Date.now();
    if (remaining <= 0) lock(message('expired'));
    else expiryTimer = setTimeout(checkExpiry, Math.min(remaining, 3600000));
  }
  function enter(verified) {
    if (!verified || !/^[a-f0-9]{64}$/.test(verified.token) || !(verified.expires > Date.now())) {
      lock(message('expired'));
      return;
    }
    if (!till) till = window.WcwTill(function (note, callback) {
      if (!session) return;
      var current = session;
      post('order', {translate:note}, current.token, function (error, result) {
        if (session !== current) { callback('登录状态已更新，请重新翻译'); return; }
        if (error === 'expired') lock(message(error));
        callback(error ? message(error) : '', result);
      });
    });
    var storage;
    try { storage = window.localStorage; } catch (e) {}
    book = window.WcwWords.create(till.menu, window.WcwLocal, storage, {cloud:true});
    names = window.WcwNames && window.WcwNames.create(till.menu, book);
    if (window.WcwFind) till.find = window.WcwFind.create(till.menu, book, names);
    session = verified;
    sync = window.WcwSync.create(book, storage, function (data, done) {
      if (verified !== session) return;
      post('words', data, verified.token, function (error, snapshot) {
        if (verified !== session) return;
        if (error === 'expired') { lock(message(error)); return; }
        done(error, snapshot);
      });
    }, syncStatus, window.WcwWords);
    sync.refresh();
    loginBusy(false);
    pin.value = '';
    $('loginError').textContent = '';
    hide($('staffGate'), true);
    document.body.className = '';
    hide($('counter'), false);
    till.fit();
    window.scrollTo(0, 0);
    checkExpiry();
  }
  function lock(reason) {
    clearTimeout(expiryTimer);
    if (sync) sync.stop();
    sync = book = null;
    session = null;
    forget();
    closeVoice();
    if (till) till.close();
    document.body.className = 'locked';
    $('printArea').textContent = '';
    hide($('counter'), true);
    hide($('staffGate'), false);
    pin.value = '';
    $('loginError').textContent = reason || '';
    loginBusy(false);
    window.scrollTo(0, 0);
  }
  $('lockBtn').onclick = function () {
    var token = session && session.token;
    lock();
    if (token) post('logout', {}, token, function () {});
  };
  $('keypad').onclick = function (event) {
    var key = event.target.closest('button');
    if (!key || authenticating) return;
    if (key.id === 'pinClear') pin.value = '';
    else if (key.id === 'pinDelete') pin.value = pin.value.slice(0, -1);
    else if (pin.value.length < pin.maxLength) pin.value += key.textContent;
    $('loginError').textContent = '';
  };
  pin.oninput = function () {
    pin.value = pin.value.replace(/\D/g, '');
    $('loginError').textContent = '';
  };
  $('loginForm').onsubmit = function (event) {
    event.preventDefault();
    if (authenticating || session) return;
    if (pin.value.length < 4) {
      $('loginError').textContent = '请输入完整密码';
      return;
    }
    var remember = $('remember').checked;
    loginBusy(true);
    post('login', {password: pin.value, remember:remember}, '', function (error, data) {
      loginBusy(false);
      if (error) {
        pin.value = '';
        $('loginError').textContent = message(error);
        return;
      }
      forget();
      var stored = true;
      try {
        window[remember ? 'localStorage' : 'sessionStorage'].setItem(storageKey, JSON.stringify(data));
      } catch (e) { stored = false; }
      enter(data);
      if (!stored && till) till.toast('此设备无法保存登录状态');
    });
  };
  function restore() {
    var last = saved('sessionStorage') || saved('localStorage');
    if (!last) { loginBusy(false); return; }
    loginBusy(true);
    post('session', {}, last.token, function (err, result) {
      if (!err) enter({token:last.token, expires:result.expires});
      else if (err === 'expired') lock(message(err));
      else {
        loginBusy(false);
        $('loginError').textContent = '无法验证登录，请联网重试';
      }
    });
  }
  window.addEventListener('storage', function (e) {
    if (session && e.key === storageKey && !e.newValue) {
      try { if (JSON.parse(e.oldValue).token === session.token) lock(); } catch (err) {}
    }
  });
  document.addEventListener('visibilitychange', function () {
    if (!document.hidden) {
      checkExpiry();
      if (sync) sync.refresh();
    }
  });
  window.addEventListener('online', function () { if (sync) sync.refresh(); });
  window.addEventListener('pageshow', function (event) {
    if (event.persisted && session) {
      sync.refresh();
      var token = session.token;
      post('session', {}, token, function (error) {
        if (session && session.token === token && error === 'expired') lock(message(error));
      });
    }
  });

  function panel(id) {
    ['voiceMain', 'wordBook', 'wordPicker'].forEach(function (name) { hide($(name), name !== id); });
    voice.setAttribute('aria-labelledby', id === 'wordBook' ? 'wordsTitle' : id === 'wordPicker' ? 'pickTitle' : 'voiceTitle');
    if (id !== 'wordPicker') $('wordPicker').textContent = '';
    if (id !== 'wordBook') {
      $('wordList').textContent = '';
      $('wordList').lastData = '';
    }
  }
  function syncStatus(result) {
    var offline = result.status === 'offline', working = result.status === 'syncing';
    var conflict = result.status === 'conflict';
    $('syncBtn').disabled = working;
    $('wordSync').className = offline || conflict ? 'warn' : '';
    $('wordSync').textContent = working ? '正在同步发音库…' : offline ?
      (result.pending ? result.pending + ' 条更改待同步，联网后会重试' : '暂时无法连接云端，发音库已暂停') :
      conflict ? '其他设备已更改同一叫法，已使用云端记录' : '已同步到云端';
    if (offline && result.pending && result.memoryOnly) $('wordSync').textContent = '无法保存待同步更改，请保持页面打开并重新联网';
    if (conflict || (offline && result.pending)) till.toast($('wordSync').textContent);
    if (!working && !$('wordBook').hidden && $('wordList').lastData !== JSON.stringify(book.list())) renderWords();
  }
  function renderWords() {
    var list = $('wordList'), rows = book.list();
    list.lastData = JSON.stringify(rows);
    list.textContent = rows.length ? '' : '暂时没有学到新叫法';
    rows.forEach(function (row) {
      var line = document.createElement('div'), name = document.createElement('strong');
      var info = document.createElement('div'), status = document.createElement('small');
      var remove = document.createElement('button');
      line.className = 'word-row';
      name.textContent = row.alias;
      info.textContent = row.zh;
      status.textContent = row.ready ? row.en : '尚未启用，再确认一次就会记住';
      info.appendChild(status);
      remove.type = 'button';
      remove.textContent = '删除';
      remove.setAttribute('data-forget','');
      remove.onclick = function () {
        if (remove.textContent === '删除') { remove.textContent = '确认删除'; return; }
        sync.forget(row.alias);
        renderWords();
      };
      line.appendChild(name);
      line.appendChild(info);
      line.appendChild(remove);
      list.appendChild(line);
    });
  }
  $('wordsBtn').onclick = function () {
    panel('wordBook');
    renderWords();
    sync.refresh();
    $('wordsBack').focus();
  };
  $('syncBtn').onclick = function () { if (sync) sync.refresh(); };
  $('wordsBack').onclick = function () {
    panel('voiceMain');
    $('wordsBtn').focus();
  };

  function notice(content, warning) {
    $('voiceStatus').textContent = content;
    $('voiceStatus').className = warning ? 'warn' : '';
  }
  function showInput(visible) {
    hide($('voiceInput'), !visible);
    hide($('voiceEmpty'), visible || !!history.length || !!(proposal && proposal.actions.length));
    $('toggleText').setAttribute('aria-expanded', String(visible));
    $('toggleText').textContent = visible ? '收起' : history.length ? '原话' : '文字';
    if (visible) {
      $('voiceScroll').scrollTop = 0;
      $('segmentList').scrollTop = $('segmentList').scrollHeight;
    }
  }
  $('toggleText').onclick = function () { showInput($('voiceInput').hidden); };
  function button(parent, label, fn) {
    var b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.onclick = fn;
    parent.appendChild(b);
    return b;
  }
  function entry(parent, type, label, className) {
    var el = document.createElement(type);
    if (className) el.className = className;
    el.textContent = label;
    parent.appendChild(el);
    return el;
  }
  function closeVoice() {
    var focus = !voice.hidden && session;
    if (fileCheck) fileCheck();
    selecting = null;
    stopClip();
    recoveryOpen = null;
    hintStep = {};
    if (conversation) conversation.close();
    conversation = null;
    clearInterval(clock);
    if (recording) recording.cancel();
    requests.forEach(function (req) { req.abort(); });
    requests = [];
    mode = '';
    recording = original = proposal = pending = retryId = null;
    learning = [];
    history = [];
    dismissed = [];
    if (till) till.stageWith(null);
    hide(voice, true);
    hide($('exitWarning'), true);
    panel('voiceMain');
    document.body.classList.remove('voice-open');
    $('voiceBtn').setAttribute('aria-expanded', 'false');
    $('voiceBtn').setAttribute('aria-label', '开始语音点单');
    $('voiceBtn').classList.remove('recording');
    $('voiceBtnLabel').textContent = '语音点单';
    mic.className = '';
    $('micLabel').textContent = '开始录音';
    text.value = '';
    $('swapSauce').onclick = null;
    splitSoda = {};
    ['review','sodaList','repeatList','unknownList','queueErrors','segmentList','heardInfo','baseTicket','wordHint','voiceStatus','undoDismiss'].forEach(function (id) {
      $(id).textContent = '';
    });
    if (focus) $('voiceBtn').focus({preventScroll:true});
  }
  function exitVoice() {
    if (!conversation) return;
    if (mode || history.length || proposal.actions.length || text.value.trim()) {
      hide($('exitWarning'), false);
      $('keepVoice').focus({preventScroll:true});
    } else closeVoice();
  }
  $('voiceCancel').onclick = exitVoice;
  $('keepVoice').onclick = function () { hide($('exitWarning'), true); };
  $('discardVoice').onclick = closeVoice;
  document.addEventListener('keydown', function (e) {
    if (voice.hidden || e.key !== 'Escape' || e.defaultPrevented) return;
    if (!$('exitWarning').hidden) hide($('exitWarning'), true);
    else if (!$('wordPicker').hidden) $('wordPicker').querySelector('.wp-close').click();
    else if (!$('wordBook').hidden) $('wordsBack').click();
    else exitVoice();
  });
  function send(data, callback) {
    var active = conversation;
    var req = post('order', data, session.token, function (error, result) {
      if (active !== conversation || !session) return;
      var i = requests.indexOf(req);
      if (i >= 0) requests.splice(i, 1);
      if (error === 'expired') { lock(message(error)); return; }
      callback(error, result);
    });
    requests.push(req);
  }
  function transcribe(blob, filename, callback, usePhone) {
    var data = new FormData();
    data.append('audio', blob, filename);
    data.append('transcribeOnly', '1');
    if (usePhone === undefined ? phone : usePhone) data.append('speakerMode', '1');
    send(data, callback);
  }
  function reviewRecording(parts, ctx, done, turns) {
    // Send one complete sequence, without audio, prices or a copy of the
    // pronunciation library. Search results are hints for the menu model.
    var joined = parts.length && names.matcher && names.matcher.continuation(ctx.nameStart,parts[0].text);
    var input = parts.map(function (p,i) {
      var phrase = !i && joined || p.text;
      var hints = phrase && names.matcher ? names.matcher.hints(phrase) : [];
      var item = {text:phrase,role:p.role,chatter:p.chatter,uncertain:p.uncertain,hints:hints};
      if (turns && turns[i] !== undefined && turns.some(function (turn) {return turn !== turns[0];})) item.turn = turns[i];
      return item;
    });
    var groups = names.matcher && names.matcher.groups ? names.matcher.groups(input) : [];
    send({reviewParts:input,lines:ctx.lines,focus:ctx.focus}, function (error, result) {
      var rows = result && result.rows;
      if (!error && Array.isArray(rows)) rows.forEach(function (row,i) {
        if (row && groups[i] && !(groups[i] === 'drink' && ctx.sodas && ctx.sodas.length)) row.series = groups[i];
      });
      if (!error && joined && rows && rows[0]) rows[0].continuation = {key:ctx.nameStart.key,text:joined};
      done(error, rows);
    });
  }
  function parseSegment(input, ctx, localOnly, done, part) {
    var dialogue = window.WcwDialogue;
    var ai = part && part.cloud, matcher = names && names.matcher;
    if (ai && matcher && !part.stale && ctx.nameStart && (!ai.continuation ||
        ai.continuation.key === ctx.nameStart.key && matcher.continuation(ctx.nameStart,input) === ai.continuation.text)) {
      var supplement = matcher.qualify(input,ctx.nameStart);
      if (supplement && (!ai.continuation || ctx.nameStart.inferred || ctx.nameStart.packs ||
          ctx.nameStart.lemonades || ctx.nameStart.kinds && supplement.actions.length)) {
        done(null,supplement);
        return;
      }
    }
    if (ai && ai.continuation && matcher) {
      var prior = ctx.nameStart;
      if (!part.stale && prior && prior.key === ai.continuation.key &&
          matcher.continuation(prior,input) === ai.continuation.text) {
        var together = matcher.decide(ai.continuation.text,ai,null,part);
        if (together && together.actions.length === 1) {
          together.joinedKey = prior.key;
          done(null,together);
          return;
        }
        var narrowed = matcher.suggest(ai.continuation.text);
        if (narrowed) {
          var ask = matcher.question(prior.text + '，' + input,narrowed);
          ask.joinedKey = prior.key;
          done(null,ask);
          return;
        }
      }
      done(null,{text:input,actions:[],unmatched:[input],nameMatch:true});
      return;
    }
    var uncertainEdit = ai && /^(?:大个|内个|哪格|大哥|那哥|辣个|纳个)\s*((?:改成?|换成?)\s*[大小](?:的|份|号)?|不要了|取消了?)$/.exec(input);
    if (uncertainEdit) {
      var check = {text:input,actions:[],unmatched:[input]};
      if (!ctx.blocked && ctx.focus >= 0 && !(ctx.sodas && ctx.sodas.length)) {
        var parsed = window.WcwFocus.parse(till.menu,ctx.lines,ctx.focus,'那个' + uncertainEdit[1].replace(/取消了$/, '取消'),false);
        var hint = parsed && parsed.actions.length === 1 && parsed.actions[0];
        if (hint && hint.target === ctx.focus && !hint.qty &&
            (hint.op === 'remove' || (hint.op === 'update' && hint.opt >= 0))) check.editHint = hint;
      }
      done(null,check);
      return;
    }
    var fries = ai && matcher && matcher.heardFries(input);
    if (fries) { done(null,fries); return; }
    var direct = dialogue.parse(till.menu, ctx, input);
    if (direct) { done(null, direct); return; }
    var clean = window.WcwSpoken.normalize(input);
    var ref = window.WcwFocus.parse(till.menu, ctx.lines, ctx.focus, clean, ctx.blocked);
    var platter = !ref && window.WcwPlatter && window.WcwPlatter.parse(till.menu, ctx, clean);
    var learned = !ref && book.resolve(clean, ctx.lines);
    function useDecision(choices, exact) {
      if (!ai || !matcher || ref || learned) return false;
      var result = matcher.decide(input,ai,choices,part) ||
        matcher.literal && matcher.literal(input,ai,choices,part);
      if (!result) return false;
      if (exact && (!result.reviewName || result.actions.length !== 1 ||
          result.actions[0].id !== exact.id || result.actions[0].qty !== exact.qty ||
          result.actions[0].opt !== exact.opt)) return false;
      // One manually corrected, isolated name remains learnable. A model
      // inference alone, even when confirmed, cannot teach a pronunciation.
      if (result.actions.length && !part.multi && !result.contextual) {
        var phrase = book.extract(input), a = result.actions[0];
        if (phrase && phrase.qty === a.qty && book.learnable(phrase.alias,true)) a.phrase = phrase;
      }
      done(null,matcher.ranked(result,ai));
      return true;
    }
    // Without an earlier dish, an isolated ingredient can only be a
    // suggestion. With a target, the existing modifier rules take priority.
    if (!learned && names && names.suggest && !ctx.lines.length && !(ctx.sodas && ctx.sodas.length) &&
        /^(?:cheese|芝士|ice|four|鸡肉?|虾仁?|牛肉?|chicken wings? (?:with|w\.) garlic|side of (?:french |cheese )?fries)$/i.test(clean)) {
      var standalone = names.suggest(clean);
      if (standalone) { done(null, matcher ? matcher.ranked(standalone,ai) : standalone); return; }
    }
    if (platter) {
      if (!platter.actions.length && useDecision()) return;
      if (matcher && !platter.actions.length && platter.unmatched.length &&
          (!ctx.lines.length || /(?:拼盘儿?|platt?er)$/i.test(clean))) {
        var nearby = matcher.suggest(clean,ai && ai.ideas);
        if (nearby) { done(null,matcher.question(input,nearby)); return; }
      }
      done(null, platter); return;
    }
    if (!ref && !learned && dialogue.suggestion(input)) {
      done(null, {text:input, actions:[], unmatched:[input]});
      return;
    }
    var local = ref || learned || window.WcwLocal.parse(till.menu, ctx.lines, clean);
    var first = local.actions[0];
    // An exact name can still be sold as a lunch, combo or box. Keep that
    // choice open for a follow-up only on agreement about the entire row.
    if (first && first.op === 'add' && first.opt === -1 && !first.zh && !first.en &&
        local.actions.length === 1 && !local.unmatched.length && useDecision(null,first)) return;
    var duplicate = first && first.op === 'add' && !first.zh && !first.en && names && names.duplicates[first.id];
    if (names && !ref && !learned && (local.unmatched.length || local.actions.length > 1 || duplicate)) {
      var match = names.parse(clean, ctx.nameStart);
      if (match) {
        // A sandwich "and fries" could be one menu item or two separate
        // items. Keep both readings only if the exact parser found both.
        var choice = match.nameChoices;
        if (choice && choice.ids.length === 1 && !local.unmatched.length && local.actions.length === 2 &&
            /(?:burger|steak)\s+(?:and|&)\s+(?:french\s+)?fries$/i.test(clean) &&
            ((choice.ids[0] === 'steak:6' && first.id === 'steak:0') ||
             (choice.ids[0] === 'steak:7' && first.id === 'steak:2')) &&
            local.actions[1].id === 'app:7' && local.actions[1].opt < 0 &&
            local.actions.every(function (a) { return a.op === 'add' && a.qty === 1 && !a.zh && !a.en; })) {
          choice.separate = local.actions;
        }
        if (part && part.multi) match.actions.forEach(function (a) { delete a.phrase; });
        else if (!match.joinedKey && match.actions.length === 1 && !match.actions[0].zh && !match.actions[0].en) {
          var phrase = book.extract(input);
          if (phrase && phrase.qty === match.actions[0].qty && book.learnable(phrase.alias,true)) match.actions[0].phrase = phrase;
        }
        if (choice && !match.joinedKey && !match.actions.length && useDecision(choice)) return;
        if (ai && matcher && !match.joinedKey && match.actions.length) {
          var checked = matcher.resolve(clean,ai,match);
          if (checked === ai) { prepare(checked,true); return; }
          match = checked;
        }
        done(null, matcher ? matcher.ranked(match,ai) : match);
        return;
      }
    }
    function prepare(data, preferred) {
      if (!data || !Array.isArray(data.actions) || !Array.isArray(data.unmatched)) {
        done('ai_invalid');
        return;
      }
      // Only the trusted local named-quantity grammar may set an absolute
      // quantity. Model output is always scoped to validated plan actions.
      delete data.recount;
      delete data.editHint;
      delete data.soda;
      delete data.nameChoices;
      delete data.nameMatch;
      delete data.joinedKey;
      data.actions.forEach(function (a) { delete a.wingPack; });
      if (ctx.blocked && data.actions.some(function (a) {
        return a.op !== 'add' && !dialogue.namesTarget(input, ctx.lines[a.target]);
      })) {
        data.actions = data.actions.filter(function (a) { return a.op === 'add'; });
        data.unmatched.push(input);
      }
      data.text = data.text || clean;
      if (input !== data.text) data.rawText = input;
      if (!data.actions.length && !data.unmatched.length) data.unmatched.push(input);
      // A phrase is bound to this particular utterance. Never infer an alias
      // from a combined transcript, a note, a cancellation or unrelated audio.
      if (!data.unmatched.length && !ref && !(part && (part.multi || part.uncertain))) {
        var parts = book.parts(input, data.actions);
        data.actions.forEach(function (a, i) {
          if (a.op !== 'add' || !parts[i]) return;
          a.phrase = parts[i];
          a.remember = data.actions.length === 1 && !preferred && !a.zh && !a.en;
        });
      }
      done(null, data);
    }
    // The order model has already seen every sentence, even an exact name.
    // A recent edit or confirmed correction is authoritative. Validate
    // proposals against the evolving ticket, never append both readings.
    if (ai && matcher && !ref && !learned) {
      if (!local.actions.length && useDecision()) return;
      var result = matcher.resolve(clean,ai,local);
      if (result.nameMatch) { done(null,matcher.ranked(result,ai)); return; }
      prepare(result,result === local);
      return;
    }
    if (matcher && !local.actions.length && !ref && !learned && !ai) {
      var hint = matcher.suggest(clean);
      if (hint) { done(null,matcher.question(input,hint)); return; }
    }
    if (ai || ref || localOnly || (local.actions.length && !local.unmatched.length)) {
      prepare(local, true);
      return;
    }
    send({text:input, lines:ctx.lines, focus:ctx.focus}, function (error, result) {
      if (error) { done(error); return; }
      prepare(result, false);
    });
  }
  function phoneHint() {
    var last = history[history.length - 1];
    if (!mode && last && last.ai === 'done') return phone ? 'AI 已识别 · 请核对复述' : 'AI 已识别 · 请核对菜品';
    if (!mode && last && last.ai === 'failed') return 'AI 识别失败 · 原话已保留';
    return phone ? '短录音可提示说话人，长录音请核对复述' : mode === 'recording' ?
      '中途停顿会继续录 · 说完点停止' : '云端 AI 识别 · 整段最多 5 分钟';
  }
  $('phoneMode').onclick = function () {
    if (!conversation) return;
    phone = !phone;
    $('phoneMode').setAttribute('aria-pressed', String(phone));
    $('phoneMode').textContent = phone ? '✓ 电话免提' : '电话免提';
    $('voiceHint').textContent = phoneHint();
  };
  function duration(s) { return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }
  function micProblem() {
    var r = window.WcwRecorder;
    if (!r || !r.supported || !r.start) return 'script';
    return r.supported() ? '' : r.missing ? r.missing() : 'media';
  }
  function micHelp(reason) {
    var home = window.navigator.standalone === true;
    var safari = reason && reason !== 'script' && (home || /iPhone|iPad|iPod/.test(navigator.userAgent));
    hide($('phoneBar'), !!reason);
    hide($('micHelp'), !reason || !!history.length && $('voiceInput').hidden);
    hide($('openSafari'), !safari);
    hide($('safariCopy'), !safari);
    hide($('clipImport'), !reason || !!retryId);
    if (!reason) return;
    $('openSafari').href = 'https://lh1044413868-pixel.github.io/?ipad=20';
    $('micReason').textContent = reason === 'script' ? '录音组件未加载，处理完当前订单后请刷新。' :
      reason === 'insecure' ? '需要通过 HTTPS 打开网站才能使用麦克风。' :
      safari ? (home ? '旧图标无法录音。请用 Safari 打开下方网址，点「分享」再选「添加到主屏幕」。' :
        '当前窗口无法录音，请复制网址到 Safari 地址栏。') :
      reason === 'context' ? '当前浏览器无法录音，请换用支持录音的浏览器。' :
        '当前窗口无法使用麦克风，请在浏览器中直接打开网站。';
  }
  $('copySite').onclick = function () {
    var input = document.createElement('textarea'), copied = false;
    input.value = $('openSafari').href;
    input.readOnly = true;
    input.style.cssText = 'position:fixed;top:0;left:0;opacity:0';
    document.body.appendChild(input);
    try {
      input.focus();
      input.select();
      input.setSelectionRange(0, input.value.length);
      copied = document.execCommand('copy');
    } catch (e) {}
    document.body.removeChild(input);
    notice(copied ? '已复制，请打开 Safari，粘贴到地址栏。' : '请长按网址复制，或在 Safari 输入上方网址。');
  };
  $('chooseClip').onclick = function () {
    if (!session || !conversation || mode || retryId || fileCheck) return;
    selecting = conversation;
    $('clipFile').value = '';
    $('clipFile').click();
  };
  $('clipFile').onchange = function () {
    var file = this.files && this.files[0], active = selecting;
    selecting = null;
    this.value = '';
    if (!file || !session || !conversation || conversation !== active || mode || retryId || fileCheck) return;
    var ext = file.name.split('.').pop().toLowerCase();
    var types = {m4a:'audio/mp4',wav:'audio/wav',webm:'audio/webm',ogg:'audio/ogg'};
    var mime = Object.prototype.hasOwnProperty.call(types, ext) && types[ext];
    if (!mime || file.type && !/^audio\/(?:x-)?(?:wav|mp4|m4a|webm|ogg)$/i.test(file.type) ||
        !file.size || file.size > limits.audioBytes) {
      notice('请选择 12 MB 以内的 M4A、WAV、WebM 或 OGG 录音。', true);
      return;
    }
    var blob = file.slice(0, file.size, mime), player = new Audio(), url = window.URL.createObjectURL(blob);
    function release() {
      clearTimeout(timer);
      player.onloadedmetadata = player.onerror = null;
      window.URL.revokeObjectURL(url);
      fileCheck = null;
    }
    function finish(valid) {
      if (fileCheck !== release) return;
      release();
      if (!session || conversation !== active) return;
      mode = '';
      if (!valid) {
        notice('录音无法读取或超过 5 分钟，请换一个文件。', true);
        refresh(active.state());
        return;
      }
      notice('');
      active.audio(blob, 'order.' + ext, false);
    }
    stopClip();
    checkpoint();
    fileCheck = release;
    mode = 'file';
    notice('正在检查录音…');
    refresh(active.state());
    var timer = setTimeout(function () { finish(false); }, 10000);
    player.onloadedmetadata = function () { finish(player.duration > 0 && player.duration <= limits.seconds); };
    player.onerror = function () { finish(false); };
    player.preload = 'metadata';
    player.src = url;
    player.load();
  };
  function controls() {
    var problem = micProblem(), available = !problem;
    micHelp(problem);
    var active = mode === 'recording', starting = mode === 'waiting', stopping = mode === 'stopping';
    var hasItems = history.length || proposal.actions.length;
    mic.disabled = starting || stopping || mode === 'file';
    $('phoneMode').disabled = stopping;
    $('chooseClip').disabled = !!mode;
    mic.className = active ? 'recording' : '';
    $('voiceBtnLabel').textContent = active ? '录音中' : '语音点单';
    $('voiceBtn').classList.toggle('recording', active);
    if (!active) $('micLabel').textContent = starting ? '等待麦克风…' : stopping ? '正在停止…' :
      !available ? '用键盘听写' : hasItems ? '继续录音' : '开始录音';
    if (!active) {
      $('voiceHint').className = '';
      $('voiceHint').textContent = phoneHint();
    }
    $('wordsBtn').disabled = !!mode || conversation.state().busy;
    $('voiceTitle').textContent = !mode && hasItems ? '核对点单' : '语音点单';
  }
  // Checkpoint staff edits only when all earlier requests have settled.
  function checkpoint() {
    if (!conversation || !proposal || conversation.state().busy) return;
    conversation.adopt(proposal.actions, proposal.focusKey, proposal.unknown, proposal.repeats, proposal.blocked);
  }
  function startRecording() {
    if (mode || !session || !conversation || $('voiceMain').hidden || Date.now() - lastStop < 350) return;
    stopClip();
    recoveryOpen = null;
    if (micProblem()) {
      showInput(true);
      micHelp(micProblem());
      text.focus({preventScroll:true});
      return;
    }
    var active = conversation, finished = false;
    sync.refresh();
    checkpoint();
    mode = 'waiting';
    if (!text.value.trim()) showInput(false);
    notice('');
    refresh(active.state());
    function ended(reason, blob, filename) {
      if (finished || active !== conversation) return;
      finished = true;
      if (mode === 'recording' || mode === 'stopping') lastStop = Date.now();
      clearInterval(clock);
      mode = '';
      recording = null;
      if (blob && blob.size) active.audio(blob, filename, phone);
      else refresh(active.state());
      $('voiceScroll').scrollTop = 0;
      if (reason) {
        notice(reason, true);
        if (!history.length && !proposal.actions.length) showInput(true);
      } else if (!history.length && !proposal.actions.length) {
        notice('没有听清，请再说一次或用键盘听写。', true);
      }
    }
    var control;
    try { control = window.WcwRecorder.start({
      // Keep a single uncut WAV where possible so the phone switch still
      // works when tapped after recording has already started.
      preferPcm:true,
      onReady:function () {
        if (finished || active !== conversation || mode !== 'waiting') return;
        mode = 'recording';
        controls();
        var start = Date.now();
        function tick() {
          if (active !== conversation || mode !== 'recording') return;
          var elapsed = Math.min(limits.seconds, Math.max(0, Math.floor((Date.now() - start) / 1000)));
          var remaining = limits.seconds - elapsed;
          $('micLabel').textContent = '停止录音 · ' + duration(elapsed) + ' / ' + duration(limits.seconds);
          $('voiceHint').className = remaining <= 30 ? 'ending' : '';
          $('voiceHint').textContent = remaining <= 30 ? '还剩 ' + remaining + ' 秒自动识别，可继续录音补充' :
            phoneHint();
        }
        tick();
        clock = setInterval(tick, 1000);
      },
      onAudio:function (blob, name, warning) {
        if (blob && blob.size) ended(warning || '', blob, name);
        else ended('没录到声音，请再试一次或用键盘听写。');
      },
      onError:function (reason) { ended(reason); }
    }); } catch (e) { ended('无法启动录音，请用 Safari 打开并允许使用麦克风。'); }
    if (!finished && active === conversation && mode) recording = control;
  }
  mic.onclick = function () {
    if (!mode) { startRecording(); return; }
    if (mode !== 'recording' || !recording) return;
    lastStop = Date.now();
    mode = 'stopping';
    clearInterval(clock);
    controls();
    recording.stop();
  };
  function newPanel(byMic) {
    if (!session) return;
    if (!window.WcwQueue || !window.WcwDialogue || !window.WcwRepeat || !window.WcwReview ||
        !window.WcwPlan || !window.WcwFocus || !window.WcwSpoken || !window.WcwLocal) {
      till.toast('点单组件未加载完整，请联网后刷新网页。');
      return;
    }
    if (!voice.hidden) {
      if (!byMic) {
        panel('voiceMain');
        showInput(true);
        text.focus();
      } else if (!mode && !$('voiceMain').hidden) startRecording();
      else $('voiceScroll').scrollTop = 0;
      return;
    }
    original = till.lines();
    dismissed = [];
    history = [];
    proposal = {actions:[], unknown:[], sodas:[], repeats:[], blocked:false, focusKey:null};
    phone = false;
    $('phoneMode').setAttribute('aria-pressed', 'false');
    $('phoneMode').textContent = '电话免提';
    pending = null;
    retryId = null;
    resetInput();
    $('baseTicket').textContent = '';
    hide($('baseTicket'), !original.length);
    if (original.length) {
      entry($('baseTicket'), 'b', '原账单 · ' + original.length + ' 项');
      original.forEach(function (l) {
        entry($('baseTicket'), 'div', l.n + ' × ' + l.zh + ' ' + (l.opt || '') + (l.note ? ' · ' + l.note : ''));
      });
    }
    conversation = window.WcwQueue.create({
      menu:till.menu, original:original, transcribe:transcribe, parse:parseSegment, onChange:refresh,
      review:function (parts,ctx,callback) {
        var current = conversation;
        sync.beforeReview(function () {
          if (current === conversation && session) reviewRecording(parts,ctx,callback);
        });
      },
      split:window.WcwDialogue.split, repeat:window.WcwRepeat.check, soda:window.WcwSoda
    });
    till.stageWith(function (a) {
      if (!conversation) return;
      if ($('voiceMain').hidden) panel('voiceMain');
      checkpoint();
      conversation.manual(a);
    });
    document.body.classList.add('voice-open');
    $('voiceBtn').setAttribute('aria-expanded', 'true');
    $('voiceBtn').setAttribute('aria-label', '语音点单面板');
    hide(voice, false);
    panel('voiceMain');
    notice('');
    showInput(!byMic);
    $('voiceScroll').scrollTop = 0;
    refresh(conversation.state());
    if (byMic) startRecording();
    else { sync.refresh(); text.focus({preventScroll:true}); }
  }
  $('voiceBtn').onclick = function () { newPanel(true); };
  $('typeBtn').onclick = function () { newPanel(false); };
  function resetInput() {
    text.value = '';
    retryId = null;
    $('typeLabel').textContent = '补充菜品或修改前面的菜';
    $('parseBtn').textContent = 'AI 识别文字';
    hide($('cancelReplace'), true);
  }
  $('cancelReplace').onclick = function () {
    resetInput();
    showInput(false);
    recoveryOpen = true;
    showRecovery(conversation.state());
  };
  function typeSegment() {
    if (!conversation || !session) return;
    var input = text.value.trim();
    if (!input) { notice('请先输入或听写点单内容', true); return; }
    var replacing = retryId;
    text.blur();
    notice('');
    resetInput();
    showInput(false);
    checkpoint();
    if (replacing) conversation.retry(replacing, input);
    else conversation.text(input, false);
  }
  $('parseBtn').onclick = typeSegment;
  function explainChange(data) {
    var source = data.rawText || data.text, info = [], swap = $('swapSauce');
    var heardCajun = /cajun|卡真|卡珍|卡津/i.test(source);
    var changedSauce = heardCajun && !/cajun|卡真|卡珍|卡津/i.test(data.text) && /ketchup/i.test(data.text);
    var fries = data.actions.filter(function (a) { return a.id === 'app:8' && a.op === 'add'; });
    if (fries.length === 1 && /five\s*(?:with|add|加|配)\s*(?:cheese|芝士)/i.test(source)) {
      info.push('按 ' + fries[0].qty + ' 份芝士薯条计');
    }
    hide(swap, true);
    swap.onclick = null;
    if (heardCajun && !/ketchup|番茄酱|catsup/i.test(source)) {
      var target = changedSauce ? /ketchup/i : /cajun/i;
      var sauces = data.actions.filter(function (a) { return a.op === 'add' && target.test(a.en); });
      if (changedSauce && sauces.length) info.push('Cajun 已按番茄酱处理');
      if (sauces.length === 1 && !data.unmatched.length) {
        if (!changedSauce) info.push('当前为卡真调味，请核对');
        hide(swap, false);
        swap.textContent = changedSauce ? '改用卡真 Cajun' : '改用番茄酱 Ketchup';
        swap.onclick = function () {
          var current = proposal;
          var choices = current.actions.filter(function (a) { return a.op === 'add' && target.test(a.en); });
          if (choices.length !== 1) return;
          var item = choices[0];
          item.en = changedSauce ? item.en.replace(/ketchup/i, 'Cajun') : item.en.replace(/cajun(?: seasoning)?/i, 'Ketchup');
          item.zh = changedSauce ? item.zh.replace(/[番蕃]茄[酱醬]/, '卡真') : item.zh.replace(/(?:卡真|卡津|卡珍)(?:调味料)?/, '番茄酱');
          mountReview(item.key);
        };
      }
    }
    $('heardInfo').textContent = info.join('。');
    hide($('heardChange'), !info.length);
  }

  function chooseCount(container, title, unit, choose, back) {
    container.textContent = '';
    entry(container, 'strong', title);
    [1,2,3,4,5,6,7,8,9,10,12].forEach(function (n) {
      button(container, n + unit, function () { choose(n); });
    });
    button(container, '返回', back);
  }
  function changePlatter(key, id) {
    if (!conversation || proposal.locked) return;
    var current = proposal.actions.filter(function (a) { return a.key === key; })[0];
    if (!current || current.op !== 'add') return;
    var from = current.id, wings = from === 'wings:0', target = book.item(id);
    if (!target) return;
    function replace(qty) {
      var row = proposal.actions.filter(function (a) { return a.key === key; })[0];
      if (!row || row.id !== from || proposal.locked) return;
      row.id = id;
      row.opt = target.o.length === 1 ? 0 : -1;
      row.qty = qty;
      row.remember = false;
      delete row.inferred;
      delete row.phrase;
      proposal.focusKey = key;
      proposal.repeats = proposal.repeats.filter(function (r) { return r.key !== key; });
      mountReview(key);
    }
    if (wings && current.qty === 4 && id === 'platter:0') { replace(1); return; }
    var ask = entry($('review'), 'div', '', 'number-request');
    chooseCount(ask, '原来 ' + current.qty + (wings ? ' 只' : ' 份') +
      (id === 'wings:0' ? '，改为几只鸡翅？' : '，改为几份' + target.zh + '拼盘？'),
      id === 'wings:0' ? '只' : '份', replace, function () { mountReview(key); });
    $('applyBtn').disabled = true;
    pending = null;
    showRow(ask);
  }
  function pick(button, action, unknown) {
    if (!conversation || mode || conversation.state().busy) return;
    var part = action ? action.phrase : unknown.single && book.extract(unknown.single);
    panel('wordPicker');
    window.WcwPicker.mount($('wordPicker'), till.menu, {
      phrase:part ? part.alias : '', id:action ? action.id : '',
      learn:!!part && book.learnable(part.alias, true)
    }, function (choice) {
      panel('voiceMain');
      if (action && action.inferred && choice.id === action.id) { button.focus(); return; }
      var a;
      if (unknown && unknown.choices) {
        a = names.choice(unknown.choices,choice.id);
        if (!a) {
          notice('份数或大小与这道菜不符，请核对后重新选择。', true);
          return;
        }
      } else a = book.action(part || {qty:1, size:''}, choice.id);
      var droppedNote = false;
      if (action) {
        if (action.id === 'wings:0' && /^platter:/.test(choice.id) ||
            /^platter:/.test(action.id) && choice.id === 'wings:0') {
          changePlatter(action.key, choice.id);
          return;
        }
        var pos = proposal.actions.indexOf(action);
        if (pos < 0) return;
        a.key = action.key;
        a.qty = action.qty;
        if (/^drink:/.test(action.id) === /^drink:/.test(choice.id)) {
          a.zh = action.zh;
          a.en = action.en;
        } else droppedNote = !!(action.zh || action.en);
        if (action.opt >= 0 && book.item(action.id)) {
          var option = book.item(action.id).o[action.opt], next = book.item(choice.id);
          if (next.o.length > 1 && option && option.l) {
            a.opt = next.o.map(function (o) { return o.l; }).indexOf(option.l);
          }
        }
        proposal.actions[pos] = a;
      } else {
        a.key = unknown.key;
        proposal.actions.push(a);
        proposal.unknown.splice(proposal.unknown.indexOf(unknown), 1);
      }
      a.phrase = part || null;
      a.corrected = true;
      a.remember = choice.remember;
      proposal.focusKey = a.key;
      if (!proposal.unknown.length) proposal.blocked = false;
      mountReview(a.key);
      if (droppedNote) notice('菜品和饮料之间换项，原备注未带入，请核对。', true);
    }, function () {
      panel('voiceMain');
      button.focus();
    });
    $('wordPicker').querySelector('.wp-title').id = 'pickTitle';
    $('wordPicker').querySelector('.wp-close').focus();
  }
  function planLearning() {
    var groups = Object.create(null), hints = [];
    learning = [];
    proposal.actions.forEach(function (a) {
      if (a.op !== 'add' || a.inferred || !a.phrase || a.qty !== a.phrase.qty || !a.remember || !book.learnable(a.phrase.alias, a.corrected)) return;
      var key = window.WcwWords.key(a.phrase.alias);
      if (!groups[key]) groups[key] = [];
      groups[key].push(a);
    });
    Object.keys(groups).forEach(function (key) {
      var group = groups[key], corrections = group.filter(function (a) { return a.corrected; });
      if (corrections.length) group = corrections;
      var first = group[0], alias = first.phrase.alias;
      if (group.some(function (a) { return a.id !== first.id; })) {
        hints.push('同一叫法对应不同的菜，这次不记住「' + alias + '」');
        return;
      }
      learning.push({alias:alias, id:first.id, corrected:!!first.corrected});
      if (first.corrected) hints.push('确认后本店会记住「' + alias + '」指' + book.item(first.id).zh);
    });
    $('wordHint').textContent = hints.join('。');
    hide($('wordHint'), !hints.length);
  }
  function stopClip() {
    if (!playing) return;
    var current = playing;
    playing = null;
    current.player.onended = current.player.onerror = null;
    current.player.pause();
    current.button.textContent = '回放';
    window.URL.revokeObjectURL(current.url);
  }
  function listen(id, control) {
    if (mode || !conversation) return;
    var clip = conversation.clip(id), same = playing && playing.button === control;
    stopClip();
    if (!clip || same) return;
    var url = window.URL.createObjectURL(clip), player = new Audio(url);
    playing = {player:player, url:url, button:control};
    control.textContent = '停止';
    function failed() {
      if (!playing || playing.player !== player) return;
      stopClip();
      notice('本机无法回放，可以重试或补文字。', true);
    }
    player.onerror = failed;
    player.onended = stopClip;
    var result = player.play();
    if (result && result.catch) result.catch(failed);
  }
  function showRecovery(state) {
    var errors = $('queueErrors'), progress = $('queueProgress'), failed = state.errors;
    var unheard = failed.filter(function (e) { return e.error === 'ai_audio' && !e.text; });
    var pendingCount = state.waiting;
    stopClip();
    errors.textContent = progress.textContent = '';
    progress.className = failed.length ? 'has-errors' : '';
    if (!failed.length) {
      recoveryOpen = null;
      hide(errors, true);
      progress.textContent = !pendingCount ? '' : history.some(function (h) { return h.ai === 'reviewing'; }) ?
        'AI 正在核对整段菜名、份数和备注…' : 'AI 正在听录音…';
      hide(progress, !progress.textContent);
      return;
    }
    var expanded = recoveryOpen === null ? !mode && !unheard.length && failed.length === 1 : recoveryOpen;
    hide(progress, false);
    hide(errors, !expanded);
    var label = (failed.length > 1 ? failed.length + ' 项' : '') +
      (unheard.length === failed.length ? '没听清' : '需重试');
    if (pendingCount) label += ' · 识别中';
    var toggle = button(progress, label + (expanded ? '  收起 ⌃' : '  查看 ⌄'), function () {
      recoveryOpen = !expanded;
      showRecovery(conversation.state());
      if (recoveryOpen) $('voiceScroll').scrollTop = 0;
    });
    toggle.id = 'recoveryToggle';
    toggle.setAttribute('aria-controls', 'queueErrors');
    toggle.setAttribute('aria-expanded', String(expanded));
    var ids = failed.map(function (e) { return e.id; });
    var retry = button(progress, failed.length > 1 ? '全部重试' : '重试', function () {
      if (retryId && ids.indexOf(retryId) >= 0) return;
      conversation.retryAll(ids);
    });
    retry.disabled = !!retryId;
    retry.id = 'retryAll';
    if (!expanded) return;
    failed.forEach(function (error) {
      var row = entry(errors, 'div', '', 'failed-segment');
      if (error.error !== 'ai_audio' || error.text) {
        entry(row, 'div', message(error.error) + (error.text ? '。重试会沿用这段文字。' : ''), 'failure-detail');
        if (error.text) entry(row, 'div', error.text, 'failure-detail');
      }
      var which = history.length > 1 ? '第 ' + error.number + ' 条' : error.text ? '这句话' : '这次录音';
      entry(row, 'strong', which);
      if (!mode && conversation.clip(error.id)) {
        var play = button(row, '回放', function () { listen(error.id, play); });
        play.setAttribute('aria-label', '回放' + which);
      }
      var again = button(row, '重试', function () { conversation.retry(error.id); });
      again.disabled = !!retryId;
      again.setAttribute('data-retry', error.id);
      again.setAttribute('aria-label', '重试' + which);
      button(row, '补文字', function () {
        if (text.value.trim() && retryId !== error.id) { notice('请先处理输入框里的文字', true); return; }
        retryId = error.id;
        text.value = error.text || '';
        $('typeLabel').textContent = '用文字替换' + which;
        $('parseBtn').textContent = 'AI 识别补充内容';
        hide($('cancelReplace'), false);
        recoveryOpen = false;
        showRecovery(conversation.state());
        showInput(true);
        text.focus();
      }).setAttribute('aria-label', '用文字补' + which);
    });
    if (!mode && !pendingCount && unheard.length && !retryId) {
      var box = entry(errors, 'div', '', 'exclude-clips');
      var count = unheard.length, clips = unheard.map(function (e) { return e.id; });
      var skip = button(box, count === 1 ? '口误或杂音 · 不计入' : '不计入这 ' + count + ' 条录音', function () {
        stopClip();
        box.textContent = '';
        entry(box, 'strong', (history.length === 1 ? '这次录音' :
          '第 ' + unheard.map(function (e) { return e.number; }).join('、') + ' 条录音') + '没有要点的菜？');
        button(box, '返回', function () { showRecovery(conversation.state()); });
        button(box, '确认不计入', function () {
          if (!mode && conversation && !retryId) conversation.excludeUnheard(clips);
        }).id = 'confirmExclude';
      });
      skip.id = 'excludeUnheard';
    }
  }
  function showHistory(state) {
    var list = $('segmentList');
    list.textContent = '';
    history.forEach(function (h) {
      var label = h.excluded ? '已核对 · 不计入' : h.text || (state.errors.some(function (e) { return e.id === h.id; }) ? '需重试' : '转写中…');
      var row = entry(list, 'div', history.length > 1 ? '第 ' + h.number + ' 条 · ' : '');
      if (h.turns && h.turns.length) {
        h.turns.forEach(function (turn, i) {
          if (i) row.appendChild(document.createElement('br'));
          entry(row, 'b', (roles[turn.role] || '未分清') + ' ');
          row.appendChild(document.createTextNode(turn.text));
        });
      } else row.appendChild(document.createTextNode(label));
      if (h.deferred) row.appendChild(document.createTextNode('（等待前一条重试）'));
    });
    $('toggleText').textContent = !$('voiceInput').hidden ? '收起' : history.length ? '原话' : '文字';
    showRecovery(state);
  }
  function refresh(state) {
    var scroll = $('voiceScroll'), top = scroll.scrollTop;
    var atEnd = top + scroll.clientHeight >= scroll.scrollHeight - 28;
    var wasLocked = proposal && proposal.locked;
    history = state.history;
    proposal = {actions:state.actions, unknown:state.unknown.slice(), focusKey:state.focusKey,
      sodas:state.sodas || [], repeats:state.repeats.slice(), blocked:state.blocked, locked:!!mode || state.busy};
    controls();
    showHistory(state);
    mountReview();
    if (wasLocked && !proposal.locked && (proposal.sodas.length || proposal.unknown.length || proposal.repeats.length || $('review').querySelector('.rv-missing'))) {
      scroll.scrollTop = 0;
    } else if (mode && atEnd && $('voiceInput').hidden) scroll.scrollTop = scroll.scrollHeight;
    else scroll.scrollTop = top;
  }
  function showRow(row) {
    if (!row) return;
    var scroll = $('voiceScroll'), bounds = scroll.getBoundingClientRect(), pos = row.getBoundingClientRect();
    if (pos.top < bounds.top || pos.bottom > bounds.bottom) scroll.scrollTop += pos.top - bounds.top - 8;
  }
  $('findSize').onclick = function () {
    var missing = $('sodaList').querySelector('.soda-question') || $('review').querySelector('.rv-missing');
    if (!missing) return;
    var choice = missing.querySelector('[data-soda-id]') || missing.querySelector('.rv-side') || missing.querySelector('button');
    if (choice) choice.focus({preventScroll:true});
    showRow(missing.closest('.rv-item') || missing);
  };
  $('undoDismiss').onclick = function () {
    if (!conversation || proposal.locked || !dismissed.length) return;
    var entry = dismissed.pop(), trial = proposal.actions.slice();
    trial.splice(entry.index, 0, entry.action);
    // A later edit may already use these portions of the original ticket.
    // Validate before adopting the restored row into the next voice request.
    try { window.WcwPlan.snapshot(till.menu, original, trial, entry.action.key); }
    catch (e) {
      mountReview();
      notice('原单这项已有新修改，无法撤销。已保留最新内容。', true);
      return;
    }
    proposal.actions = trial;
    proposal.focusKey = entry.action.key;
    mountReview(entry.action.key);
  };
  function repeatReview(waiting) {
    var list = $('repeatList'), choices = 0, shown = {};
    list.textContent = '';
    proposal.repeats.forEach(function (r) {
      var item = proposal.actions.filter(function (a) { return a.key === r.key && a.id === r.action.id; })[0];
      if (!item) return;
      if (!r.review) {
        if (shown[r.key]) return;
        shown[r.key] = true;
      }
      var dish = book.item(item.id), unit = item.id === 'wings:0' ? '只' : '份';
      var row = entry(list, 'div', '', 'repeat-line' + (r.review ? ' need-choice' : ' read-back'));
      var name = dish.zh.replace(/（每只）$/, '');
      entry(row, 'strong', (r.review ? '请核对' : '疑似复述') + ' · ' + name + ' 暂计 ' + item.qty + unit);
      if (r.review) entry(row, 'div', (roles[r.role] ? roles[r.role] + ' · ' : '') + r.text);
      else row.title = r.text;
      if (r.review) choices++;
      if (waiting) return;
      function decide(choice) {
        if (!conversation || proposal.locked || proposal.repeats.indexOf(r) < 0) return;
        proposal.repeats.splice(proposal.repeats.indexOf(r), 1);
        if (choice === 'replace') {
          item.qty = r.action.qty;
          if (r.action.opt >= 0) item.opt = r.action.opt;
          if (r.action.zh || r.action.en) { item.zh = r.action.zh; item.en = r.action.en; }
          item.remember = false;
        }
        if (r.review && !proposal.unknown.length && !proposal.repeats.some(function (x) { return x.review; })) {
          proposal.blocked = false;
          proposal.focusKey = item.key;
        }
        if (choice === 'add') {
          checkpoint();
          conversation.manual(r.action);
        } else mountReview(item.key);
      }
      if (r.review) {
        button(row, '保留原项', function () { decide('keep'); });
        if (!r.distant) button(row, item.qty === r.action.qty ? '采用这句' : '改为 ' + r.action.qty + unit, function () { decide('replace'); });
      }
      button(row, '再加 ' + r.action.qty + unit, function () { decide('add'); });
    });
    return choices;
  }
  function showSodas() {
    var list = $('sodaList'), soda = window.WcwSoda;
    var disabled = conversation.state().busy || (mode && mode !== 'recording');
    list.textContent = '';
    proposal.sodas.forEach(function (s) {
      var card = entry(list, 'div', '', 'soda-question');
      card.setAttribute('data-review-key',s.key);
      var head = entry(card, 'div', '', 'soda-head'), one = s.qty > 1 && !!splitSoda[s.key];
      entry(head, 'strong', '汽水 × ' + s.qty + (s.zh ? ' · ' + s.zh : '') + ' · 选品牌');
      function select(id) {
        if (!conversation || conversation.state().busy || proposal.sodas.indexOf(s) < 0) return;
        checkpoint();
        conversation.chooseSoda(s.key, id, one);
      }
      var cancel = button(head, '取消', function () { select(''); });
      cancel.setAttribute('aria-label', '取消这项待选汽水');
      cancel.disabled = !!disabled;
      if (s.echo) entry(card, 'div', '疑似复述，暂计一次', 'soda-warning');
      var grid = entry(card, 'div', '', 'soda-grid');
      soda.ids.forEach(function (id) {
        var dish = soda.item(till.menu, id);
        if (!dish) return;
        var b = button(grid, '', function () { select(id); });
        b.disabled = !!disabled;
        b.setAttribute('data-soda-id', id);
        entry(b, 'b', dish.zh.replace(/^加拿大干姜汽水$/, '干姜汽水'));
        entry(b, 'span', dish.en.replace(' (Bottle)', '') + ' · $' + dish.o[0].p.toFixed(2));
      });
      if (s.qty > 1) {
        var split = button(grid, one ? '改为一起选' : '分开选品牌', function () {
          splitSoda[s.key] = !one;
          showSodas();
        });
        split.className = 'soda-parts';
        split.setAttribute('aria-pressed', String(one));
        entry(split, 'span', one ? '当前每次选 1 瓶' : '当前一次选 ' + s.qty + ' 瓶');
      }
    });
  }
  function showUnclear(parent, part, waiting) {
    var row = entry(parent, 'div', '', 'unknown-line');
    row.setAttribute('data-review-key',part.key);
    var words = entry(row, 'div', '');
    var choices = part.choices;
    var edit = part.edit;
    function editIndex() {
      if (!edit || !proposal) return -1;
      var now = window.WcwPlan.snapshot(till.menu,original,proposal.actions,proposal.focusKey);
      return window.WcwPlan.editTarget(now,edit);
    }
    var canEdit = editIndex() >= 0;
    if (part.role !== 'background') entry(words, 'strong', edit ? (canEdit ? '要这样改吗？' : '菜品已变动，请核对') : choices ?
      (choices.fuzzy ? '可能听成了近音，请点选' : choices.ids.length > 1 || choices.separate ? '请选择菜品' : '是这道菜吗？') : '未计入');
    entry(words, 'div', part.text);
    var kind = part.role === 'background' ? '' : window.WcwDialogue.suggestion(part.text);
    function resolve(actions) {
      if (!conversation || proposal.unknown.indexOf(part) < 0) return;
      checkpoint();
      delete hintStep[part.key];
      conversation.resolveUnknown(part.key, part.text, actions);
    }
    if (!waiting) {
      var b = button(row, '选对菜名', function () { pick(b, null, part); });
      b.className = 'correct-name';
    }
    if (part.role !== 'background') {
      button(row, '口误', function () { resolve([]); }).setAttribute('aria-label', '口误，不计入这句');
    }
    if (!kind && !choices && !canEdit) return;
    row.className += ' with-hints';
    var hints = entry(row, 'div', '', 'hint-options');
    if (canEdit) {
      var item = edit.line.zh + ' ×' + edit.line.n;
      var label = edit.action.op === 'remove' ? '取消' + item :
        item + ' 改' + book.item(edit.line.id).o[edit.action.opt].l.split(' ')[0] + '份';
      var change = button(hints,label,function () {
        if (!conversation || conversation.state().busy || proposal.locked) return;
        var target = editIndex();
        if (target >= 0) resolve([Object.assign({},edit.action,{target:target})]);
      });
      change.setAttribute('data-edit-suggestion','1');
      change.disabled = !!waiting;
      return;
    }
    if (choices) {
      row.className += ' name-question';
      hints.className += ' name-options' + (choices.ids.length === 3 ? ' three-names' : '');
      var ids = choices.ids;
      function renderNames(all) {
        hints.textContent = '';
        ids.slice(0, all ? ids.length : 4).forEach(function (id) {
          var dish = book.item(id), a = names.choice(choices, id);
          if (!a) return;
          var label = dish.zh, group = id.split(':')[0];
          if (group === 'combo' && !/午餐$/.test(label)) label += ' · ' + (a.opt < 0 ? '套餐/午餐' : dish.o[a.opt].l.split(' ')[0]);
          if (/^(ck|sea|beef|pork|veg|lm|efy)$/.test(group) && ids.some(function (key) {
            return /^(combo|chef|meal):/.test(key);
          })) label += ' · 单点';
          if (group === 'platter') label += '拼盘';
          if (group === 'chef') label += ' · 精选';
          if (group === 'app' && label === '鸡串') label += ' · 单点';
          var count = /\((\d+)\)$/.exec(dish.en);
          if (count && !/\d/.test(label)) {
            label += '（' + count[1] + (/虾|鸡翅/.test(label) ? '只' : '个') + '）';
          }
          if (choices.size) label += ' · ' + choices.size;
          if (a.zh) label += ' · ' + a.zh;
          var exists = proposal.actions.some(function (x) { return x.id === id && x.op === 'add'; });
          var qty = exists ? '再加 ' + a.qty + ' × ' : a.qty === 1 ? '' : a.qty + ' × ';
          var option = button(hints, '', function () {
            if (proposal.locked || !conversation || conversation.state().busy) return;
            resolve([a]);
          });
          option.disabled = !!waiting;
          option.setAttribute('data-candidate-id', id);
          entry(option, 'b', qty + label);
          if (a.opt < 0) {
            var prices = dish.o.map(function (o) { return o.p; });
            var low = Math.min.apply(null,prices), high = Math.max.apply(null,prices);
            entry(option, 'span', '选规格 · $' + low.toFixed(2) +
              (low === high ? '' : '–$' + high.toFixed(2)) + (a.qty > 1 ? '/份' : ''));
          } else {
            entry(option, 'span', (a.qty > 1 ? '共 ' : '') + '$' + (a.qty * dish.o[a.opt].p).toFixed(2));
          }
        });
        if (choices.separate) {
          var apart = button(hints, '', function () {
            if (proposal.locked || !conversation || conversation.state().busy) return;
            resolve(choices.separate);
          });
          apart.disabled = !!waiting;
          apart.setAttribute('data-separate-fries', '1');
          entry(apart, 'b', '分开点');
          entry(apart, 'span', book.item(choices.separate[0].id).zh + ' + 薯条另选大小');
        }
        if (ids.length > 4) {
          var more = button(hints, all ? '收起' : '查看全部 ' + ids.length + ' 项', function () { renderNames(!all); });
          more.className = 'more-names';
        }
      }
      renderNames(false);
      return;
    }
    function add(id, n) { return book.action({qty:n,size:''},id); }
    function fries(id) {
      var a = add(id,1);
      if (kind !== 'wings' && part.single) {
        var phrase = book.extract(part.single);
        if (phrase && phrase.qty === 1 && book.learnable(phrase.alias, true)) {
          a.phrase = phrase;
          a.remember = a.corrected = true;
        }
      }
      resolve([a]);
    }
    function draw() {
      hints.textContent = '';
      if (kind === 'wings') {
        if (hintStep[part.key]) {
          chooseCount(hints, '1 份芝士薯条，另加几只鸡翅？', '只', function (n) {
            resolve([add('app:8',1), add('wings:0',n)]);
          },function () { delete hintStep[part.key]; draw(); });
          return;
        }
        button(hints, '芝士薯条 + 鸡翅', function () { hintStep[part.key] = true; draw(); });
        button(hints, '只要 5 只鸡翅', function () { resolve([add('wings:0',5)]); });
        button(hints, '只要芝士薯条', function () { fries('app:8'); });
      } else {
        button(hints, kind === 'fries' ? '普通薯条 · French Fries' : '芝士薯条 · Cheese Fries',
          function () { fries(kind === 'fries' ? 'app:7' : 'app:8'); });
      }
    }
    draw();
  }
  function mountReview(scrollKey) {
    var waiting = proposal.locked, issueList = $('unknownList');
    var unknown = proposal.unknown;
    showSodas();
    issueList.textContent = '';
    var background = [];
    unknown.forEach(function (part) {
      if (part.role === 'background') background.push(part);
      else showUnclear(issueList, part, waiting);
    });
    if (background.length) {
      var details = entry(issueList, 'details', '', 'background-words');
      entry(details, 'summary', '疑似旁人 · ' + background.length + ' 句未计入，点开核对');
      background.forEach(function (part) { showUnclear(details, part, waiting); });
    }
    window.WcwReview.mount($('review'), till.menu, original, {
      actions:proposal.actions, unmatched:[], locked:waiting
    }, function (state) {
      if (state.dismissed) dismissed.push(state.dismissed);
      var last = dismissed[dismissed.length - 1];
      $('undoDismiss').textContent = last ? (last.action.op === 'add' ? '已移除' : '已保留原单的') + last.name + ' · 撤销' : '';
      hide($('undoDismiss'), !last || waiting);
      if (state.dismissed) $('undoDismiss').focus({preventScroll:true});
      proposal.actions = state.actions;
      var count = state.actions.length, sizes = $('review').querySelectorAll('.rv-missing').length;
      var now = conversation.state(), errors = now.errors.length;
      var choices = repeatReview(waiting);
      var brands = proposal.sodas.length;
      if (state.editedKey && !waiting && !proposal.blocked && !brands && !choices) {
        proposal.focusKey = state.editedKey;
      }
      pending = waiting || choices || brands ? null : state.result;
      $('applyBtn').textContent = unknown.length && count ? '仅确认这 ' + count + ' 项' : '确认整单';
      $('applyBtn').disabled = !pending;
      $('reviewCount').textContent = (count + brands) + ' 项';
      hide($('reviewCount'), !count && !brands);
      hide($('findSize'), !sizes && !brands);
      $('findSize').textContent = brands ? '待选汽水品牌 ↑' : sizes + ' 项待选规格 ↑';
      hide($('unmatchedCount'), !unknown.length);
      $('unmatchedCount').textContent = '核对 ' + unknown.length + ' 项未计入 ↑';
      hide($('reviewInfo'), !!(sizes || brands));
      $('reviewInfo').className = errors || choices || (state.error && count) ? 'warn' : '';
      $('reviewInfo').textContent = errors ? '还有 ' + errors + ' 项待核对' : choices ? choices + ' 项需核对复述' :
        state.result ? '小计 $' + state.result.subtotal.toFixed(2) : count ? state.error :
        now.waiting ? '正在识别…' : mode ? '录音中' :
        unknown.some(function (u) { return u.choices; }) ? '请点选菜品' : '没有待确认的菜';
      hide($('voiceEmpty'), !!(count || history.length || unknown.length || !voice.hidden && !$('voiceInput').hidden));
      hide($('voicePrivacy'), !!(count || history.length || unknown.length));
      if (!waiting) planLearning();
      else hide($('wordHint'), true);
      explainChange({
        text:history.map(function (h) { return h.data ? h.data.text : ''; }).join('，'),
        rawText:history.map(function (h) { return h.text; }).join('，'),
        actions:state.actions, unmatched:unknown
      });
      if (waiting) hide($('heardChange'), true);
    }, till.reviewSeasoning);
    if (waiting) return;
    var heads = $('review').querySelectorAll('.rv-tools');
    proposal.actions.forEach(function (a, i) {
      if (a.op !== 'add') return;
      var tools = heads[i], b = button(tools, '纠正菜名', function () {
        var key = a.key, current = proposal.actions.filter(function (row) { return row.key === key; })[0];
        if (current) pick(b, current, null);
      });
      if (i === 0) b.id = 'fixDish';
      if (a.inferred) {
        var change = tools.parentNode.querySelector('.rv-inferred');
        if (change) change.onclick = function () { b.click(); };
      }
      b.className = 'correct-name';
      tools.insertBefore(b, tools.querySelector('.rv-skip'));
      if (a.id === 'wings:0' || a.id === 'platter:0' || a.id === 'app:11' || a.id === 'combo:8') {
        var to = {'wings:0':'platter:0','platter:0':'wings:0','app:11':'platter:15','combo:8':'platter:4'}[a.id];
        var quick = button(tools, a.id === 'platter:0' ? '改按只点' : '改拼盘', function () {
          changePlatter(a.key, to);
        });
        quick.className = 'correct-name platter-swap';
        tools.insertBefore(quick, b);
      }
      if (scrollKey === a.key) {
        var row = tools.closest('.rv-item'), focus = row.querySelector('.rv-missing .rv-side') || row.querySelector('.rv-missing button') || row.querySelector('.rv-more');
        if (focus) focus.focus({preventScroll:true});
        showRow(row);
      }
    });
  }
  $('applyBtn').onclick = function () {
    if (!conversation || !session || voice.hidden || $('voiceMain').hidden || !pending ||
        mode || conversation.state().busy || conversation.state().sodas.length || !$('exitWarning').hidden) return;
    if (text.value.trim()) {
      notice('输入框里还有文字，请先识别或清空。', true);
      showInput(true);
      return;
    }
    if (JSON.stringify(till.lines()) !== JSON.stringify(original)) {
      notice('原单已经变动，请先核对原单。', true);
      return;
    }
    var result = window.WcwOrder.apply(till.menu, original, proposal.actions), save = learning;
    closeVoice();
    till.accept(result.lines);
    if (save.length) sync.learn(save);
  };
  // A quick second tap can land on a newly rendered confirmation button.
  // Only guard the same spot across different controls. +/- must stay fast.
  var lastPoint;
  function accidentalConfirm(target, point) {
    var previous = lastPoint, now = Date.now();
    lastPoint = {target:target, time:now, x:point.clientX, y:point.clientY};
    return previous && previous.target !== target && now - previous.time < 350 &&
      (target === $('applyBtn') || target === $('discardVoice') || (target && target.id === 'confirmExclude')) &&
      Math.abs(point.clientX - previous.x) < 22 && Math.abs(point.clientY - previous.y) < 22;
  }
  document.addEventListener('click', function (event) {
    if (event.detail && accidentalConfirm(event.target.closest('button'), event)) {
      event.preventDefault();
      event.stopImmediatePropagation();
    }
  }, true);
  var lastTap = 0;
  document.addEventListener('touchend', function (event) {
    var target = event.target.closest && event.target.closest('button');
    var now = Date.now();
    var point = event.changedTouches && event.changedTouches[0];
    if (point && accidentalConfirm(target, point) && event.cancelable) {
      event.preventDefault();
      return;
    }
    if (target && now - lastTap < 350 && event.cancelable) {
      event.preventDefault();
      target.click();
    }
    lastTap = target ? now : 0;
  }, {passive:false});
  restore();
})();
