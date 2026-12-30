(function () {
  'use strict';

  var api = 'https://wcw-staff-api.lh1044413868.workers.dev/api/';
  var storageKey = 'wcw-session-v1';
  var till, session, expiryTimer, authenticating = false;
  var recording, clock, original, pending, conversation, mode = '';
  var book, sync, proposal, retryId;
  var requests = [], history = [], learning = [], dismissed = [];
  var pin = $('staffPin');
  var text = $('voiceText');
  var mic = $('micBtn');
  var voice = $('voiceSheet');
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
      ai_quota: 'AI 额度不足，请使用本机匹配或手动点菜',
      ai_audio: '没有听清，请重新录音或用键盘听写',
      ai_busy: 'AI 正忙，请稍后重试',
      ai_timeout: '识别超时，请重试或用本机匹配',
      ai_invalid: '没有识别清楚，请分开说或手动点菜',
      ai_unavailable: 'AI 暂不可用，请用本机匹配或手动点菜'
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
    book = window.WcwWords.create(till.menu, window.WcwLocal, storage);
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
      (result.pending ? result.pending + ' 条更改待同步，联网后会重试' : '暂时无法同步，正在使用本机记录') :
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
    text.value = '';
    $('swapSauce').onclick = null;
    ['review','unknownList','queueErrors','segmentList','heardInfo','baseTicket','wordHint','voiceStatus','undoDismiss'].forEach(function (id) {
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
  function transcribe(blob, filename, callback) {
    var data = new FormData();
    data.append('audio', blob, filename);
    data.append('transcribeOnly', '1');
    send(data, callback);
  }
  function parseSegment(input, ctx, localOnly, done) {
    var clean = window.WcwSpoken.normalize(input);
    var ref = window.WcwFocus.parse(till.menu, ctx.lines, ctx.focus, clean);
    var learned = !ref && book.resolve(clean, ctx.lines);
    var local = ref || learned || window.WcwLocal.parse(till.menu, ctx.lines, clean);
    function prepare(data, preferred) {
      if (!data || !Array.isArray(data.actions) || !Array.isArray(data.unmatched)) {
        done('ai_invalid');
        return;
      }
      data.text = data.text || clean;
      if (input !== data.text) data.rawText = input;
      if (!data.actions.length && !data.unmatched.length) data.unmatched.push(input);
      // A phrase is bound to this particular utterance. Never infer an alias
      // from a combined transcript, a note, a cancellation or unrelated audio.
      if (!data.unmatched.length && !ref) {
        var parts = book.parts(data.text, data.actions);
        data.actions.forEach(function (a, i) {
          if (a.op !== 'add' || !parts[i]) return;
          a.phrase = parts[i];
          a.remember = data.actions.length === 1 && !preferred && !a.zh && !a.en;
        });
      }
      done(null, data);
    }
    // Clear references and complete store matches need no additional model call.
    // Unknown phrases and flexible language retain the full menu and ticket.
    if (ref || localOnly || (local.actions.length && !local.unmatched.length)) {
      prepare(local, true);
      return;
    }
    send({text:input, lines:ctx.lines, focus:ctx.focus}, function (error, result) {
      if (error) { done(error); return; }
      prepare(result, false);
    });
  }
  function duration(s) { return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }
  function controls() {
    var available = window.WcwRecorder && window.WcwRecorder.supported();
    var active = mode === 'recording', starting = mode === 'waiting', stopping = mode === 'stopping';
    var hasItems = history.length || proposal.actions.length;
    mic.disabled = !available || starting || stopping;
    mic.className = active ? 'recording' : '';
    $('voiceBtnLabel').textContent = active ? '录音中' : '语音点单';
    $('voiceBtn').classList.toggle('recording', active);
    hide($('cutBtn'), !active);
    $('cutBtn').disabled = !active;
    if (!active) $('micLabel').textContent = starting ? '等待麦克风…' : stopping ? '正在停止…' :
      !available ? '请用键盘听写' : hasItems ? '继续录音' : '开始录音';
    if (!active) {
      $('voiceHint').className = '';
      $('voiceHint').textContent = '';
    }
    $('wordsBtn').disabled = !!mode || conversation.state().busy;
    $('voiceTitle').textContent = !mode && hasItems ? '核对点单' : '语音点单';
  }
  // Checkpoint staff edits only when all earlier requests have settled.
  function checkpoint() {
    if (!conversation || !proposal || conversation.state().busy) return;
    conversation.adopt(proposal.actions, proposal.focusKey, proposal.unknown);
  }
  function startRecording() {
    if (mode || !session || !conversation || $('voiceMain').hidden) return;
    if (!window.WcwRecorder.supported()) {
      showInput(true);
      notice('请用系统键盘听写或打字', true);
      return;
    }
    var active = conversation;
    sync.refresh();
    checkpoint();
    mode = 'waiting';
    if (!text.value.trim()) showInput(false);
    notice('');
    refresh(active.state());
    function ended(reason) {
      if (active !== conversation) return;
      clearInterval(clock);
      mode = '';
      recording = null;
      refresh(active.state());
      $('voiceScroll').scrollTop = 0;
      if (reason) {
        notice(reason, true);
        if (!history.length && !proposal.actions.length) showInput(true);
      } else if (!history.length && !proposal.actions.length) {
        notice('没有听清，请再说一次或用键盘听写。', true);
      }
    }
    var control = window.WcwRecorder.continuous({
      onReady:function () {
        if (active !== conversation) return;
        mode = 'recording';
        controls();
        var start = Date.now();
        function tick() {
          if (active !== conversation || mode !== 'recording') return;
          var elapsed = Math.min(limits.seconds, Math.floor((Date.now() - start) / 1000));
          var remaining = limits.seconds - elapsed;
          $('micLabel').textContent = '停止 · ' + duration(elapsed);
          $('voiceHint').className = remaining <= 30 ? 'ending' : '';
          $('voiceHint').textContent = remaining <= 30 ? '还剩 ' + remaining + ' 秒，停止后可继续录音' :
            '停顿自动分段 · 可边说边点菜单';
        }
        tick();
        clock = setInterval(tick, 1000);
      },
      onSegment:function (blob, name) {
        if (conversation === active && blob && blob.size) active.audio(blob, name);
      },
      onStop:function () { ended(''); },
      onError:ended
    });
    if (active === conversation && mode) recording = control;
  }
  mic.onclick = function () {
    if (!mode) { startRecording(); return; }
    if (mode !== 'recording' || !recording) return;
    mode = 'stopping';
    clearInterval(clock);
    controls();
    recording.stop();
  };
  $('cutBtn').onclick = function () {
    if (mode === 'recording' && recording) recording.cut();
  };
  function newPanel(byMic) {
    if (!session) return;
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
    proposal = {actions:[], unknown:[], focusKey:null};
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
      menu:till.menu, original:original, transcribe:transcribe, parse:parseSegment, onChange:refresh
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
    $('localBtn').textContent = '本机匹配';
    hide($('parseBtn'), false);
  }
  function typeSegment(localOnly) {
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
    else conversation.text(input, localOnly);
  }
  $('localBtn').onclick = function () { typeSegment(true); };
  $('parseBtn').onclick = function () { typeSegment(false); };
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

  function pick(button, action, unknown) {
    if (!conversation || mode || conversation.state().busy) return;
    var part = action ? action.phrase : unknown.single && book.extract(unknown.single);
    panel('wordPicker');
    window.WcwPicker.mount($('wordPicker'), till.menu, {
      phrase:part ? part.alias : '', id:action ? action.id : '',
      learn:!!part && book.learnable(part.alias, true)
    }, function (choice) {
      panel('voiceMain');
      var a = book.action(part || {qty:1, size:''}, choice.id);
      var droppedNote = false;
      if (action) {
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
      if (!a.phrase || !a.remember || !book.learnable(a.phrase.alias, a.corrected)) return;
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
  function showHistory(state) {
    var list = $('segmentList');
    list.textContent = '';
    history.forEach(function (h) {
      var label = h.text || (state.errors.some(function (e) { return e.id === h.id; }) ? '需重试' : '转写中…');
      entry(list, 'div', '第 ' + h.number + ' 段 · ' + label + (h.deferred ? '（等前段重试）' : ''));
    });
    $('toggleText').textContent = !$('voiceInput').hidden ? '收起' : history.length ? '原话' : '文字';
    var errors = $('queueErrors');
    errors.textContent = '';
    state.errors.forEach(function (error) {
      var row = entry(errors, 'div', '', 'failed-segment');
      entry(row, 'strong', '第 ' + error.number + ' 段未完成');
      entry(row, 'div', error.text || message(error.error));
      button(row, '重试第 ' + error.number + ' 段', function () {
        if (retryId === error.id) { resetInput(); showInput(false); }
        conversation.retry(error.id);
      }).setAttribute('data-retry', error.id);
      button(row, '改用文字补这段', function () {
        retryId = error.id;
        text.value = error.text || '';
        $('typeLabel').textContent = '用文字替换第 ' + error.number + ' 段';
        $('localBtn').textContent = '本机匹配这段';
        hide($('parseBtn'), true);
        showInput(true);
        text.focus();
      });
    });
    var progress = [];
    if (state.errors.length) progress.push(state.errors.length + ' 段需重试');
    if (state.waiting) progress.push(state.waiting + ' 段处理中');
    if (mode === 'recording' && !progress.length && history.length) progress.push('已识别 ' + history.length + ' 段');
    $('queueProgress').textContent = progress.join(' · ');
    hide($('queueProgress'), !progress.length);
  }
  function refresh(state) {
    var scroll = $('voiceScroll'), top = scroll.scrollTop;
    var atEnd = top + scroll.clientHeight >= scroll.scrollHeight - 28;
    var wasLocked = proposal && proposal.locked;
    history = state.history;
    proposal = {actions:state.actions, unknown:state.unknown.slice(), focusKey:state.focusKey, locked:!!mode || state.busy};
    controls();
    showHistory(state);
    mountReview();
    if (state.errors.length || (wasLocked && !proposal.locked && (proposal.unknown.length || $('review').querySelector('.rv-missing')))) {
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
    var missing = $('review').querySelector('.rv-missing');
    if (!missing) return;
    var choice = missing.querySelector('button');
    if (choice) choice.focus({preventScroll:true});
    showRow(missing.closest('.rv-item'));
  };
  $('undoDismiss').onclick = function () {
    if (!conversation || proposal.locked || !dismissed.length) return;
    var entry = dismissed.pop();
    proposal.actions.splice(entry.index, 0, entry.action);
    proposal.focusKey = entry.action.key;
    mountReview(entry.action.key);
  };
  function mountReview(scrollKey) {
    var waiting = proposal.locked, issueList = $('unknownList');
    var unknown = proposal.unknown;
    issueList.textContent = '';
    unknown.forEach(function (part) {
      var row = entry(issueList, 'div', '', 'unknown-line');
      entry(row, 'strong', '未听清 · 未计入');
      entry(row, 'div', part.text);
      if (!waiting) {
        var b = button(row, '选对菜名', function () { pick(b, null, part); });
        b.className = 'correct-name';
      }
    });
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
      pending = waiting ? null : state.result;
      $('applyBtn').textContent = unknown.length && count ? '仅确认这 ' + count + ' 项' : '确认整单';
      $('applyBtn').disabled = !pending;
      $('reviewCount').textContent = count + ' 项';
      hide($('reviewCount'), !count);
      hide($('findSize'), !sizes);
      $('findSize').textContent = sizes + ' 项待选规格 ↑';
      hide($('unmatchedCount'), !unknown.length);
      $('unmatchedCount').textContent = unknown.length + ' 段未计入';
      hide($('reviewInfo'), !!sizes);
      $('reviewInfo').className = errors || (state.error && count) ? 'warn' : '';
      $('reviewInfo').textContent = errors ? '请重试失败段' :
        state.result ? '小计 $' + state.result.subtotal.toFixed(2) : count ? state.error :
        now.waiting ? '正在识别…' : mode ? '录音中' : '没有待确认的菜';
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
      b.className = 'correct-name';
      tools.insertBefore(b, tools.querySelector('.rv-skip'));
      if (scrollKey === a.key) {
        var row = tools.closest('.rv-item'), focus = row.querySelector('.rv-missing button') || row.querySelector('.rv-more');
        if (focus) focus.focus({preventScroll:true});
        showRow(row);
      }
    });
  }
  $('applyBtn').onclick = function () {
    if (!conversation || !session || voice.hidden || $('voiceMain').hidden || !pending ||
        mode || conversation.state().busy || !$('exitWarning').hidden) return;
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
      (target === $('applyBtn') || target === $('discardVoice')) &&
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
