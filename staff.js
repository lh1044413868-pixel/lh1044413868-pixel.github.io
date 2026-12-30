(function () {
  'use strict';

  var api = 'https://wcw-staff-api.lh1044413868.workers.dev/api/';
  var storageKey = 'wcw-session-v1';
  var till, session, expiryTimer, authenticating = false;
  var requestNumber = 0, upload, recording, clock, original, pending;
  var book, sync, proposal, learning, heard, edited;
  var pin = $('staffPin');
  var text = $('voiceText');
  var mic = $('micBtn');
  var voice = $('voiceSheet');
  var limits = window.WcwVoiceLimits;
  var retryClip = null;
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

  function notice(content, warning) {
    $('voiceStatus').textContent = content;
    $('voiceStatus').className = warning ? 'warn' : '';
  }
  function showInput(visible) {
    hide($('voiceInput'), !visible);
    $('toggleText').setAttribute('aria-expanded', String(visible));
    $('toggleText').textContent = visible ? '收起原话' : '查看原话';
  }
  $('toggleText').onclick = function () {
    showInput($('voiceInput').hidden);
    $('voiceScroll').scrollTop = 0;
  };
  function resetProposal() {
    pending = proposal = learning = heard = null;
    retryClip = null;
    hide($('retryAudio'), true);
    $('wordHint').textContent = '';
    hide($('wordHint'), true);
    hide($('heardChange'), true);
    $('heardInfo').textContent = '';
    $('swapSauce').onclick = null;
    voice.classList.remove('reviewing');
    $('voiceTitle').textContent = '语音点单';
    showInput(true);
    hide($('toggleText'), true);
    hide($('reviewCount'), true);
    hide($('undoDismiss'), true);
    $('undoDismiss').textContent = '';
    if (mic && !mic.disabled) $('micLabel').textContent = '开始录音';
    $('review').textContent = '';
    $('reviewInfo').className = '';
    $('reviewInfo').textContent = '';
    $('continueBtn').disabled = $('applyBtn').disabled = true;
    $('applyBtn').textContent = '确认修改';
    hide($('voicePrivacy'), false);
    notice('');
  }
  function setBusy(mode) {
    clearInterval(clock);
    voice.classList.toggle('listening', !!mode);
    var available = window.WcwRecorder && window.WcwRecorder.supported();
    mic.disabled = !available || (mode !== 'recording' && !!mode);
    mic.className = mode === 'recording' ? 'recording' : '';
    $('micLabel').textContent = !available ? '请使用键盘听写' : mode === 'waiting' ? '等待麦克风权限…' :
      mode === 'recording' ? '说完点这里停止' : mode === 'loading' ? '正在识别…' : '开始录音';
    $('voiceHint').className = '';
    $('voiceHint').textContent = available ? '单次最长 ' + (limits.seconds / 60) + ' 分钟，说完再点一次停止。' :
      '此浏览器不支持直接录音。点下面的输入框，再点键盘上的麦克风。';
    if (mode === 'recording') $('voiceHint').textContent = '中途可以停顿。请保持页面打开，到时会自动识别。';
    if (mode === 'loading') $('voiceHint').textContent = '请保持页面打开，较长的订单需要多等一会儿。';
    $('wordsBtn').disabled = text.disabled = $('localBtn').disabled = $('parseBtn').disabled = !!mode;
  }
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
    sync.refresh();
    $('wordsBack').focus();
  };
  $('syncBtn').onclick = function () { if (sync) sync.refresh(); };
  $('wordsBack').onclick = function () {
    panel('voiceMain');
    $('wordsBtn').focus();
  };
  function closeVoice() {
    var returnFocus = !voice.hidden && session;
    requestNumber++;
    if (recording) recording.cancel();
    if (upload) upload.abort();
    recording = upload = original = edited = null;
    clearInterval(clock);
    hide(voice, true);
    hide($('continuedInfo'), true);
    $('continuedInfo').textContent = '';
    panel('voiceMain');
    document.body.classList.remove('voice-open');
    text.value = '';
    resetProposal();
    if (returnFocus) $('voiceBtn').focus({preventScroll:true});
  }
  $('voiceBtn').onclick = function () {
    if (!session || !voice.hidden) return;
    sync.refresh();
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
  function showRow(row) {
    if (!row) return;
    var scroller = $('voiceScroll'), bounds = scroller.getBoundingClientRect();
    var pos = row.getBoundingClientRect();
    if (pos.top < bounds.top || pos.bottom > bounds.bottom) {
      scroller.scrollTop += pos.top - bounds.top - 12;
    }
  }
  $('findSize').onclick = function () {
    var missing = $('review').querySelector('.rv-missing');
    if (missing) {
      var choice = missing.querySelector('button,select');
      if (choice) choice.focus();
      showRow(missing.closest('.rv-item'));
    }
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
      var droppedNote = false;
      if (old) {
        action.qty = old.qty;
        if (/^drink:/.test(old.id) === /^drink:/.test(choice.id)) {
          action.zh = old.zh;
          action.en = old.en;
        } else droppedNote = !!(old.zh || old.en);
        if (old.optionChosen && book.item(old.id)) {
          var option = book.item(old.id).o[old.opt], next = book.item(choice.id);
          if (next.o.length > 1) {
            var labels = next.o.map(function (o) { return o.l; });
            action.opt = option && option.l ? labels.indexOf(option.l) : -1;
            action.optionChosen = action.opt !== -1;
          }
        }
      }
      action.phrase = part;
      action.remember = choice.remember;
      action.corrected = true;
      current.actions[index] = action;
      if (!old) current.unmatched = [];
      edited = null;
      review(current, '', {manual:true, index:index});
      if (droppedNote) notice('已在菜品和饮料之间换项，原备注未带入，请核对。', true);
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
    if (!state.partial) state.actions.forEach(function (a) {
      if (!a.phrase || !a.remember || !book.learnable(a.phrase.alias, a.corrected)) return;
      var alias = a.phrase.alias;
      learning.push({alias:alias, id:a.id, corrected:!!a.corrected});
      hints.push(a.corrected ? '确认后，本店所有设备会记住「' + alias + '」指' + book.item(a.id).zh :
        '「' + alias + '」连续两次确认同一道菜后，会在本店发音库启用');
    });
    $('wordHint').textContent = hints.join('。');
    hide($('wordHint'), !hints.length);
  }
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
          current.text = changedSauce ? current.text.replace(/ketchup/i, 'Cajun seasoning') :
            current.text.replace(/cajun(?: seasoning)?|卡真|卡津|卡珍/i, 'ketchup');
          review(current, '', {manual:true});
        };
      }
    }
    $('heardInfo').textContent = info.join('。');
    hide($('heardChange'), !info.length);
  }
  // Removed items belong only to this unconfirmed preview. A new utterance
  // can intentionally order the same dish, so never blacklist it.
  $('undoDismiss').onclick = function () {
    if (!proposal || !proposal.dismissed.length) return;
    var entry = proposal.dismissed.pop();
    proposal.actions.splice(entry.index, 0, entry.action);
    review(proposal, '', {manual:true, index:entry.index});
  };
  function review(data, localReason, flags) {
    var actions = data.actions, unknown = data.unmatched || [];
    var dismissed = data.dismissed || [];
    var single = actions.length === 1 && actions[0].op === 'add' && !unknown.length;
    var missing = !actions.length && !dismissed.length && unknown.length <= 1;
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
    text.value = data.rawText || data.text;
    voice.classList.add('reviewing');
    hide($('continuedInfo'), true);
    $('voiceTitle').textContent = '核对点单';
    hide($('toggleText'), false);
    showInput(!actions.length && !dismissed.length);
    $('micLabel').textContent = mic.disabled ? '不可录音' : '重新录音';
    hide($('voicePrivacy'), true);
    notice(localReason && localReason.indexOf('已改用本机匹配') !== -1 ? localReason : '');
    window.WcwReview.mount($('review'), till.menu, original, data, function (state) {
      pending = state.result;
      if (state.dismissed) {
        dismissed.push(state.dismissed);
        heard = edited = null;
      }
      proposal = {text:data.text, rawText:data.rawText, actions:state.actions, unmatched:unknown, part:part, dismissed:dismissed};
      var last = dismissed[dismissed.length - 1];
      $('undoDismiss').textContent = last ? (last.action.op === 'add' ? '已移除' : '已保留原单的') + last.name + ' · 撤销' : '';
      hide($('undoDismiss'), !last);
      if (state.dismissed) $('undoDismiss').focus({preventScroll:true});
      explainChange(proposal);
      planLearning(state);
      var count = state.actions.length;
      var needsSize = $('review').querySelectorAll('.rv-missing').length;
      $('reviewCount').textContent = count + ' 项';
      hide($('reviewCount'), !count);
      $('applyBtn').textContent = state.partial && count ? '仅确认这 ' + count + ' 项' : '确认修改';
      $('applyBtn').disabled = $('continueBtn').disabled = !pending;
      hide($('continueBtn'), mic.disabled || !count);
      hide($('unmatchedCount'), !state.partial || !count);
      $('unmatchedCount').textContent = unknown.length + ' 段未计入';
      hide($('findSize'), !needsSize);
      $('findSize').textContent = needsSize + ' 项待选规格 ↑';
      hide($('reviewInfo'), !!needsSize);
      $('reviewInfo').className = state.error ? 'warn' : '';
      $('reviewInfo').textContent = state.error || '本单小计  $' + pending.subtotal.toFixed(2);
    }, till.reviewSeasoning);
    var heads = $('review').querySelectorAll('.rv-tools');
    actions.forEach(function (a, i) {
      if (a.op === 'add') correctionButton(heads[i], i);
    });
    if (part && missing) correctionButton($('review').querySelector('.rv-warning') || $('review'), 0);
    if (flags.index != null) {
      var row = $('review').querySelectorAll('.rv-item')[flags.index];
      var focus = row && (row.querySelector('.rv-missing button, .rv-missing select') || row.querySelector('.rv-more'));
      if (focus) focus.focus({preventScroll:true});
      showRow(row);
    } else $('voiceScroll').scrollTop = 0;
  }
  function preferred(input) {
    var clean = window.WcwSpoken.normalize(input), match = book.resolve(clean, original);
    if (match) return match;
    // Prefer a complete menu parse for the known mixed-language phrases. Keep
    // model handling for longer requests that the local grammar cannot cover.
    if (clean !== input || /盐|鹽|胡椒|番茄酱|蕃茄酱|salt|pepper|ketchup|芝士薯条|cheese\s+fries/i.test(clean)) {
      var parsed = window.WcwLocal.parse(till.menu, original, clean);
      if (parsed.actions.length && !parsed.unmatched.length) return parsed;
    }
  }
  function propose(data, reason, audio, resolved) {
    var raw = data.rawText || data.text;
    var match = resolved || preferred(raw);
    if (match) {
      data = match;
      if (raw !== data.text) data.rawText = raw;
      reason = '已按店内叫法和菜单匹配';
    }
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
    var found = preferred(input);
    if (found && found.text !== input) found.rawText = input;
    propose(found || window.WcwLocal.parse(till.menu, original, input), reason || '已用本机菜单匹配', false, found);
  }
  function recognize(audio, filename, refreshed) {
    if (!session || voice.hidden || upload) return;
    var input = text.value.trim();
    if (!audio && !input) { notice('请先输入或听写点单内容', true); return; }
    var number = ++requestNumber;
    resetProposal();
    if (!audio && !refreshed) {
      // A tablet may have stayed on the input screen while another till
      // corrected a name. Do not hold up ordering on a slow connection.
      setBusy('loading');
      var resume = function () {
        clearTimeout(timer);
        if (number !== requestNumber || voice.hidden || !session) return;
        setBusy('');
        recognize(null, null, true);
      };
      var timer = setTimeout(resume, 1400);
      sync.refresh(resume);
      return;
    }
    if (!audio) {
      var match = preferred(input);
      if (match && match.text !== input) match.rawText = input;
      if (match) { text.blur(); propose(match, '', false, match); return; }
    }
    setBusy('loading');
    notice(audio ? '正在识别录音、匹配菜单和翻译备注…' : '正在匹配菜单和翻译备注…');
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
      if (error) {
        if (result && typeof result.transcript === 'string' && result.transcript) {
          text.value = result.transcript;
          notice('已保留转写文字。菜单识别未完成，可检查后点「识别文字」或「本机匹配」。', true);
        } else if (/^(?:network|unavailable|ai_timeout|ai_busy|ai_unavailable|ai_invalid)$/.test(error)) {
          // A manual retry only. Closing, editing, locking or recording again
          // releases this in-memory reference without writing audio to storage.
          retryClip = {audio:audio, filename:filename};
          hide($('retryAudio'), false);
          notice(message(error) + '。可重试这段录音，关闭窗口后会清除。', true);
        } else notice(message(error), true);
        return;
      }
      propose(result, '', !!audio);
    });
  }
  $('retryAudio').onclick = function () {
    if (retryClip && !recording) recognize(retryClip.audio, retryClip.filename);
  };
  function duration(seconds) {
    return Math.floor(seconds / 60) + ':' + ('0' + (seconds % 60)).slice(-2);
  }
  mic.onclick = function () {
    if (recording) {
      clearInterval(clock);
      mic.disabled = true;
      $('micLabel').textContent = '正在结束录音…';
      recording.stop();
      return;
    }
    if (!session || upload || voice.hidden) return;
    sync.refresh();
    var number = ++requestNumber;
    text.value = '';
    edited = null;
    resetProposal();
    setBusy('waiting');
    $('voiceScroll').scrollTop = 0;
    var control = window.WcwRecorder.start({
      onReady:function () {
        if (number !== requestNumber) return;
        setBusy('recording');
        var start = Date.now();
        var tick = function () {
          if (number !== requestNumber) return;
          var elapsed = Math.min(limits.seconds, Math.max(0, Math.floor((Date.now() - start) / 1000)));
          var remaining = limits.seconds - elapsed;
          $('micLabel').textContent = '停止录音 · ' + duration(elapsed) + ' / ' + duration(limits.seconds);
          if (remaining <= 30) {
            $('voiceHint').className = 'ending';
            $('voiceHint').textContent = '还剩 ' + remaining + ' 秒，到时自动识别。没说完可点「确认并续录」。';
          }
        };
        tick();
        clock = setInterval(tick, 1000);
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
  function acceptVoice(again) {
    if (!session || voice.hidden || $('voiceMain').hidden || !pending || upload || recording) return;
    if (JSON.stringify(till.lines()) !== JSON.stringify(original)) {
      resetProposal();
      notice('原单已变化，请关闭后重新识别', true);
      return;
    }
    var next = pending.lines, save = learning, subtotal = pending.subtotal;
    if (again) {
      text.value = '';
      edited = null;
      resetProposal();
    } else closeVoice();
    till.accept(next);
    if (save.length) sync.learn(save);
    if (again) {
      original = till.lines();
      $('continuedInfo').textContent = '上一段已确认 · 本单小计 $' + subtotal.toFixed(2);
      hide($('continuedInfo'), false);
      mic.click();
    }
  }
  $('applyBtn').onclick = function () { acceptVoice(false); };
  $('continueBtn').onclick = function () { acceptVoice(true); };

  // A quick second tap can land on a newly rendered confirmation button.
  // Only guard the same spot across different controls. +/- must stay fast.
  var lastPoint;
  function accidentalConfirm(target, point) {
    var previous = lastPoint, now = Date.now();
    lastPoint = {target:target, time:now, x:point.clientX, y:point.clientY};
    return previous && previous.target !== target && now - previous.time < 350 &&
      (target === $('applyBtn') || target === $('continueBtn')) &&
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
