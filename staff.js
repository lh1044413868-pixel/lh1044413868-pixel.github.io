(function () {
  'use strict';

  var api = 'https://wcw-staff-api.lh1044413868.workers.dev/api/';
  var storageKey = 'wcw-session-v1';
  var till, session, expiryTimer, authenticating = false;
  var requestNumber = 0, upload, recording, clock, original, pending;
  var book, proposal, learning, heard, edited;
  var pin = $('staffPin');
  var text = $('voiceText');
  var mic = $('micBtn');
  var voice = $('voiceSheet');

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
    xhr.timeout = route === 'order' ? 55000 : 12000;
    if (token) xhr.setRequestHeader('Authorization', 'Bearer ' + token);
    if (!form) xhr.setRequestHeader('Content-Type', 'application/json');
    xhr.onload = function () {
      var body;
      try { body = JSON.parse(xhr.responseText); } catch (e) {}
      if (xhr.status === 200 && body) callback(null, body);
      else callback(xhr.status === 401 && route !== 'login' ? 'expired' : (body && body.error) || 'unavailable');
    };
    xhr.onerror = xhr.ontimeout = function () { callback('network'); };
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
    if (!document.hidden) checkExpiry();
  });
  window.addEventListener('pageshow', function (event) {
    if (event.persisted && session) {
      var token = session.token;
      post('session', {}, token, function (error) {
        if (session && session.token === token && error === 'expired') lock(message(error));
      });
    }
  });

  function notice(content, warning) {
    $('voiceStatus').textContent = content;
    $('voiceStatus').className = warning ? 'warn' : '';
  }
  function resetProposal() {
    pending = proposal = learning = heard = null;
    $('wordHint').textContent = '';
    hide($('wordHint'), true);
    voice.classList.remove('reviewing');
    if (mic && !mic.disabled) $('micLabel').textContent = '开始录音';
    $('review').textContent = '';
    $('reviewInfo').className = '';
    $('reviewInfo').textContent = '核对后才会修改本单';
    $('applyBtn').disabled = true;
    hide($('voicePrivacy'), false);
    notice('');
  }
  function setBusy(mode) {
    clearInterval(clock);
    var available = window.WcwRecorder && window.WcwRecorder.supported();
    mic.disabled = !available || (mode !== 'recording' && !!mode);
    mic.className = mode === 'recording' ? 'recording' : '';
    $('micLabel').textContent = !available ? '请使用键盘听写' : mode === 'waiting' ? '等待麦克风权限…' :
      mode === 'recording' ? '说完点这里停止' : mode === 'loading' ? '正在识别…' : '开始录音';
    $('voiceHint').textContent = available ? '说完再点一次，最长 35 秒。也可以用键盘听写。' :
      '此浏览器不支持直接录音。点下面的输入框，再点键盘上的麦克风。';
    $('wordsBtn').disabled = text.disabled = $('localBtn').disabled = $('parseBtn').disabled = !!mode;
  }
  function panel(id) {
    ['voiceMain', 'wordBook', 'wordPicker'].forEach(function (name) { hide($(name), name !== id); });
    voice.setAttribute('aria-labelledby', id === 'wordBook' ? 'wordsTitle' : id === 'wordPicker' ? 'pickTitle' : 'voiceTitle');
    if (id !== 'wordPicker') $('wordPicker').textContent = '';
    if (id !== 'wordBook') $('wordList').textContent = '';
  }
  function renderWords() {
    var list = $('wordList'), rows = book.list();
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
        if (!book.forget(row.alias)) { remove.textContent = '无法删除'; return; }
        edited = null;
        resetProposal();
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
    $('wordsBack').focus();
  };
  $('wordsBack').onclick = function () {
    panel('voiceMain');
    $('wordsBtn').focus();
  };
  function closeVoice() {
    requestNumber++;
    if (recording) recording.cancel();
    if (upload) upload.abort();
    recording = upload = original = edited = null;
    clearInterval(clock);
    hide(voice, true);
    panel('voiceMain');
    document.body.classList.remove('voice-open');
    text.value = '';
    resetProposal();
  }
  $('voiceBtn').onclick = function () {
    if (!session || !voice.hidden) return;
    original = till.lines();
    resetProposal();
    setBusy('');
    document.body.classList.add('voice-open');
    hide(voice, false);
    $('voiceScroll').scrollTop = 0;
    if (!mic.disabled) mic.focus();
    else $('voiceCancel').focus();
  };
  $('voiceCancel').onclick = closeVoice;
  document.addEventListener('keydown', function (e) {
    if (voice.hidden) return;
    if (e.key === 'Escape') {
      if (!$('wordPicker').hidden) $('wordPicker').querySelector('.wp-close').click();
      else if (!$('wordBook').hidden) $('wordsBack').click();
      else closeVoice();
    }
    if (e.key === 'Tab') {
      var buttons = Array.prototype.filter.call(voice.querySelectorAll('button:enabled,textarea:enabled,select:enabled,input:enabled'),
        function (el) { return el.offsetWidth > 0; });
      var first = buttons[0], last = buttons[buttons.length - 1];
      if (!voice.contains(e.target)) { e.preventDefault(); first.focus(); }
      else if (e.shiftKey && e.target === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && e.target === last) { e.preventDefault(); first.focus(); }
    }
  });
  text.oninput = function () {
    if (heard) edited = heard;
    if (!text.value.trim()) edited = null;
    resetProposal();
  };
  function fixDish(button, index) {
    var current = proposal, old = current.actions[index], part = old ? old.phrase : current.part;
    if (!old && !part) return;
    panel('wordPicker');
    window.WcwPicker.mount($('wordPicker'), till.menu, {
      phrase:part ? part.alias : '', id:old ? old.id : '',
      learn:part && book.learnable(part.alias, true)
    }, function (choice) {
      panel('voiceMain');
      var action = book.action(part || {qty:old.qty, size:''}, choice.id);
      if (old) {
        action.qty = old.qty;
        action.zh = old.zh;
        action.en = old.en;
      }
      action.phrase = part;
      action.remember = choice.remember;
      action.corrected = true;
      current.actions[index] = action;
      if (!old) current.unmatched = [];
      edited = null;
      review(current, '已纠正菜名', {manual:true});
      $('voiceScroll').scrollTop = Math.max(0, $('review').offsetTop - 40);
    }, function () {
      panel('voiceMain');
      button.focus();
    });
    $('wordPicker').querySelector('.wp-title').id = 'pickTitle';
    $('wordPicker').querySelector('.wp-close').focus();
  }
  function correctionButton(head, index) {
    var button = document.createElement('button');
    button.type = 'button';
    if (index === 0) button.id = 'fixDish';
    button.className = 'correct-name';
    button.textContent = '纠正菜名';
    button.onclick = function () {
      var row = button.closest('.rv-item');
      fixDish(button, row ? Array.prototype.indexOf.call($('review').querySelectorAll('.rv-item'), row) : 0);
    };
    head.insertBefore(button, head.querySelector('.rv-skip'));
  }
  function planLearning(state) {
    learning = [];
    var hints = [];
    if (!state.ignored) state.actions.forEach(function (a) {
      if (!a.phrase || !a.remember || !book.learnable(a.phrase.alias, a.corrected)) return;
      var alias = a.phrase.alias;
      learning.push({alias:alias, id:a.id, corrected:!!a.corrected});
      hints.push(a.corrected ? '确认后，本机会记住「' + alias + '」指' + book.item(a.id).zh :
        '「' + alias + '」连续两次确认同一道菜后，本机会记住这个叫法');
    });
    $('wordHint').textContent = hints.join('。');
    hide($('wordHint'), !hints.length);
  }
  function review(data, localReason, flags) {
    var actions = data.actions, unknown = data.unmatched || [];
    var single = actions.length === 1 && actions[0].op === 'add' && !unknown.length;
    var missing = !actions.length && unknown.length <= 1;
    var part = single || missing ? (flags.part || book.extract(data.text)) : null;
    heard = flags.audio && part ? {part:part, id:single ? actions[0].id : ''} : null;
    // Keep phrase associations on the temporary review rows so removing one
    // cannot shift a pending correction to another dish. Never copy to the bill.
    if (!flags.manual && !unknown.length) {
      var parts = single ? [part] : book.parts(data.text, actions);
      actions.forEach(function (a, i) {
        if (a.op !== 'add') return;
        a.phrase = parts[i];
        a.remember = single && !!flags.remember;
        a.corrected = !!flags.corrected;
      });
    }
    text.value = data.text;
    voice.classList.add('reviewing');
    $('micLabel').textContent = mic.disabled ? '不可录音' : '重新录音';
    hide($('voicePrivacy'), true);
    notice(localReason ? localReason + '，请核对结果' : '请核对菜品、规格和中英文备注');
    window.WcwReview.mount($('review'), till.menu, original, data, function (state) {
      pending = state.result;
      proposal = {text:data.text, actions:state.actions, unmatched:unknown, part:part};
      planLearning(state);
      $('applyBtn').disabled = !pending;
      $('reviewInfo').className = state.error ? 'warn' : '';
      $('reviewInfo').textContent = state.error || '修改后小计  $' + pending.subtotal.toFixed(2);
    });
    var heads = $('review').querySelectorAll('.rv-head');
    actions.forEach(function (a, i) {
      if (a.op === 'add') correctionButton(heads[i], i);
    });
    if (part && missing) correctionButton($('review').querySelector('.rv-warning') || $('review'), 0);
    $('voiceScroll').scrollTop = 0;
  }
  function propose(data, reason, audio, resolved) {
    var match = resolved || book.resolve(data.text, original);
    if (match) { data = match; reason = '已优先按发音库匹配'; }
    var a = data.actions[0];
    var corrected = edited && book.extract(data.text) && a && edited.id !== a.id;
    review(data, reason, {audio:audio, part:corrected ? edited.part : null, corrected:!!corrected, remember:corrected || !match});
    edited = null;
  }
  function local(reason) {
    var input = text.value.trim();
    if (!input) { notice('请先输入或听写点单内容', true); return; }
    resetProposal();
    text.blur();
    propose(window.WcwLocal.parse(till.menu, original, input), reason || '已用本机菜单匹配');
  }
  function recognize(audio, filename) {
    if (!session || voice.hidden || upload) return;
    var input = text.value.trim();
    if (!audio && !input) { notice('请先输入或听写点单内容', true); return; }
    var number = ++requestNumber;
    resetProposal();
    if (!audio) {
      var match = book.resolve(input, original);
      if (match) { text.blur(); propose(match, '', false, match); return; }
    }
    setBusy('loading');
    notice('正在匹配菜单和翻译备注…');
    var lines = original.map(function (l) {
      return {zh:l.zh, en:l.en, n:l.n, opt:l.opt || '', note:l.note || ''};
    });
    var data;
    if (audio) {
      data = new FormData();
      data.append('audio', audio, filename);
      data.append('lines', JSON.stringify(lines));
    } else data = {text:input, lines:lines};
    upload = post('order', data, session.token, function (error, result) {
      if (number !== requestNumber || voice.hidden) return;
      upload = null;
      setBusy('');
      if (error === 'expired') { lock(message(error)); return; }
      if (error && !audio) { local(message(error) + '。已改用本机匹配'); return; }
      if (error) { notice(message(error), true); return; }
      propose(result, '', !!audio);
    });
  }
  mic.onclick = function () {
    if (recording) { mic.disabled = true; recording.stop(); return; }
    if (!session || upload || voice.hidden) return;
    var number = ++requestNumber;
    text.value = '';
    edited = null;
    resetProposal();
    setBusy('waiting');
    var control = window.WcwRecorder.start({
      onReady:function () {
        if (number !== requestNumber) return;
        setBusy('recording');
        var start = Date.now();
        clock = setInterval(function () {
          $('micLabel').textContent = '停止录音 · ' + Math.floor((Date.now() - start) / 1000) + ' 秒';
        }, 1000);
      },
      onAudio:function (blob, name) {
        if (number !== requestNumber) return;
        recording = null;
        recognize(blob, name);
      },
      onError:function (reason) {
        if (number !== requestNumber) return;
        requestNumber++;
        recording = null;
        setBusy('');
        notice(reason, true);
      }
    });
    if (number === requestNumber) recording = control;
  };
  $('parseBtn').onclick = function () { recognize(); };
  $('localBtn').onclick = function () { local(); };
  $('applyBtn').onclick = function () {
    if (!session || voice.hidden || $('voiceMain').hidden || !pending || upload || recording) return;
    if (JSON.stringify(till.lines()) !== JSON.stringify(original)) {
      resetProposal();
      notice('原单已变化，请关闭后重新识别', true);
      return;
    }
    var next = pending.lines, save = learning;
    closeVoice();
    till.accept(next);
    save.forEach(function (word) {
      if (!book.learn(word.alias, word.id, word.corrected)) till.toast('本单已更新，发音库未能保存');
    });
  };

  // Keep fast taps on buttons working on older iPads without swallowing text selection.
  var lastTap = 0;
  document.addEventListener('touchend', function (event) {
    var target = event.target.closest && event.target.closest('button');
    var now = Date.now();
    if (target && now - lastTap < 350 && event.cancelable) {
      event.preventDefault();
      target.click();
    }
    lastTap = target ? now : 0;
  }, {passive:false});
  restore();
})();
