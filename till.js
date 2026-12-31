window.WcwTill = function (translate) {
  'use strict';
  var M = JSON.parse(document.getElementById('menu').textContent);
  function $(id) {
    return document.getElementById(id);
  }
  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(n) {
    return '$' + n.toFixed(2);
  }
  function findCat(id) {
    for (var i = 0; i < M.length; i++) if (M[i].id === id) return M[i];
    return M[0];
  }
  var damaged = {};
  var store = {
    get: function (k, d, valid) {
      try {
        var v = localStorage.getItem(k);
        if (v === null) return d;
        var parsed = JSON.parse(v);
        if (valid(parsed)) return parsed;
      } catch (e) {}
      damaged[k] = true;
      $('oldError').hidden = false;
      return d;
    },
    set: function (k, v) {
      if (damaged[k]) return false;
      try {
        localStorage.setItem(k, JSON.stringify(v));
        return true;
      } catch (e) {
        return false;
      }
    }
  };
  function todayStr() {
    var d = new Date();
    return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
  }
  function timeStr() {
    var d = new Date(),
      h = d.getHours(),
      m = ('0' + d.getMinutes()).slice(-2),
      ap = h < 12 ? 'AM' : 'PM';
    h = h % 12 || 12;
    return h + ':' + m + ' ' + ap;
  }
  var today = todayStr();
  var day = store.get('wcw-day', { date: today, no: 1, orders: [] }, function (d) {
    return (
      d &&
      typeof d.date === 'string' &&
      Number.isInteger(d.no) &&
      Array.isArray(d.orders) &&
      d.orders.every(function (o) {
        return o && Number.isFinite(o.total) && Number.isInteger(o.no) && Number.isInteger(o.items);
      })
    );
  });
  if (day.date !== today) day = { date: today, no: 1, orders: [] };
  var order = store.get('wcw-draft', [], function (list) {
    return (
      Array.isArray(list) &&
      list.every(function (l) {
        return (
          l &&
          typeof l.en === 'string' &&
          Number.isFinite(l.p) &&
          l.p >= 0 &&
          Number.isInteger(l.n) &&
          l.n > 0 &&
          (!l.note || typeof l.note === 'string')
        );
      })
    );
  });
  var cat = M[0].id,
    q = '',
    stage = null;
  var tax = store.get('wcw-tax', { on: false, rate: 8 }, function (t) {
    return t && typeof t.on === 'boolean' && Number.isFinite(t.rate);
  });
  $('taxOn').checked = tax.on;
  $('taxRate').value = tax.rate;

  var drinks = M.filter(function (c) { return c.id === 'drink'; })[0];
  var soda = window.WcwSoda, sodaIndices = [];
  if (drinks && soda && Array.isArray(soda.ids) && typeof soda.isGeneric === 'function') {
    drinks.items.forEach(function (item, i) {
      if (item.o.length === 1 && soda.ids.indexOf('drink:' + i) >= 0) sodaIndices.push(i);
    });
  }

  function priceRange(it) {
    var a = Infinity,
      b = -Infinity;
    it.o.forEach(function (o) {
      if (o.p < a) a = o.p;
      if (o.p > b) b = o.p;
    });
    return a === b ? money(a) : money(a) + ' – ' + money(b);
  }
  function drawCats() {
    $('cats').innerHTML = M.map(function (c) {
      return (
        '<button data-c="' +
        c.id +
        '" class="' +
        (c.id === cat && !q ? 'on' : '') +
        '">' +
        esc(c.en) +
        '<small>' +
        esc(c.zh) +
        '</small></button>'
      );
    }).join('');
  }
  function dishBtn(c, i) {
    var it = c.items[i];
    var section = c.zh;
    if (q && /^(ck|beef|pork|sea|veg|lm|efy|app)$/.test(c.id)) section = '单点 · ' + section;
    if (q && c.id === 'combo' && it.o.length === 1) section = it.o[0].l.split(' ')[0];
    return (
      '<button class="dish" data-c="' +
      c.id +
      '" data-i="' +
      i +
      '">' +
      (q ? '<small class="search-cat">' + esc(section) + '</small>' : '') +
      '<b>' +
      esc(it.en) +
      (it.hot ? '<span class="hot"></span>' : '') +
      '</b><i>' +
      esc(it.zh) +
      '</i><em>' +
      priceRange(it) +
      '</em></button>'
    );
  }
  function drawDishes() {
    var h = '';
    if (q) {
      var t = q.toLowerCase();
      if (register && register.find) {
        register.find.ids(q).forEach(function (id) {
          var key = id.split(':'), group = findCat(key[0]), pos = +key[1];
          if (group.id === key[0] && group.items[pos]) h += dishBtn(group, pos);
        });
      } else if (sodaIndices.length && soda.isGeneric(t)) {
        h = sodaIndices.map(function (i) { return dishBtn(drinks, i); }).join('');
      } else {
        var drink = window.WcwLocal && window.WcwLocal.drinkId(t);
        M.forEach(function (c) {
          c.items.forEach(function (it, i) {
            if (drink && c.id === 'drink' ? drink === 'drink:' + i :
                (it.zh + ' ' + it.en).toLowerCase().indexOf(t) >= 0) h += dishBtn(c, i);
          });
        });
      }
      $('dishes').innerHTML =
        '<h2>搜索：' + esc(q) + '</h2><div class="grid">' + (h || '<p class="empty">没找到</p>') + '</div>';
      ticketLink();
      return;
    }
    var c = findCat(cat);
    if (c === drinks && sodaIndices.length) {
      h = '<button type="button" id="sodaQuick" class="soda-quick" aria-haspopup="dialog" aria-controls="optSheet">' +
        '<b>汽水 Soda</b><span>选择品牌</span></button>';
    }
    for (var i = 0; i < c.items.length; i++) h += dishBtn(c, i);
    $('dishes').innerHTML = '<h2>' + esc(c.en) + ' · ' + esc(c.zh) + '</h2><div class="grid">' + h + '</div>';
    ticketLink();
  }
  function save() {
    $('saveError').hidden = store.set('wcw-draft', order);
  }
  function ticketLink() {
    $('toTicket').hidden =
      !!stage ||
      !order.length ||
      window.innerWidth > 710 ||
      $('ticket').getBoundingClientRect().top < window.innerHeight - 45;
  }
  $('toTicket').onclick = function () {
    if (!stage) $('ticket').scrollIntoView();
  };
  $('toMenu').onclick = function () {
    window.scrollTo(0, 0);
  };
  window.addEventListener('scroll', ticketLink, { passive: true });
  function fitNote(input) {
    input.style.height = '44px';
    input.style.height = Math.max(44, input.scrollHeight + 2) + 'px';
  }
  function canTranslate(note) {
    return note && note.trim() && !(/[\u3400-\u9fff]/.test(note) && /\s\/\s.*[a-z]/i.test(note));
  }
  function isDrink(line) {
    // Preview actions carry menu IDs. Saved and manual ticket lines carry dish names.
    if (line.id) return /^drink:/.test(line.id);
    return drinks && drinks.items.some(function (item) {
      return item.en === line.en && item.zh === line.zh;
    });
  }
  var seasonings = [
    { zh: '盐', en: 'Salt', mentions: /[盐鹽咸鹹钠鈉]|salt|sodium/i },
    { zh: '胡椒', en: 'Pepper', mentions: /[胡黑白]椒|椒[盐鹽]|pepper/i },
    { zh: '番茄酱', en: 'Ketchup', mentions: /[番蕃]茄|西[红紅]柿|茄[汁酱醬]|ketch?up|catsup|tomatosauce|不[要放加][酱醬]|nosauce/i }
  ];
  function seasoningConflict(source, s) {
    var compact = source.replace(/\s+/g, '');
    return s.mentions.test(compact) || /不[要放加][调調]料|noseasoning|unseasoned|[过過]敏|allerg/i.test(compact) ||
      /(?:不要|别加|不加|不放|免|\b(?:no|without|hold|avoid))\s*(?:\/|$)/i.test(source);
  }
  function seasonedNote(source, selected) {
    if (!selected.length) return source;
    var zh = [], en = [];
    seasonings.forEach(function (s) {
      if (selected.indexOf(s.zh) < 0) return;
      zh.push(s.zh);
      en.push(s.en);
    });
    return joinSeasonings(source, zh.join('、'), en.join(', '));
  }
  function joinSeasonings(source, zh, en) {
    var split = canTranslate(source) ? -1 : source.lastIndexOf(' / ');
    if (split <= 0 || split + 3 >= source.length) split = -1;
    var left = split < 0 ? source : source.slice(0, split);
    var right = split < 0 ? '' : source.slice(split + 3);
    return (left ? left + '；' : '') + zh + ' / ' + (right ? right + '; ' : '') + en;
  }
  // Only an exact pair of matching seasoning lists is editable by the buttons.
  // All other text (including "少盐 / Less Salt") stays as the original note.
  function noteParts(note) {
    note = note || '';
    var split = note.lastIndexOf(' / ');
    if (split >= 0) {
      var left = note.slice(0, split);
      var right = note.slice(split + 3);
      var z = left.lastIndexOf('；'), e = right.lastIndexOf('; ');
      var source = (z < 0 ? '' : left.slice(0, z)) + (e < 0 ? '' : ' / ' + right.slice(0, e));
      // Voice preserves the spoken order. Check each pair in that order,
      // and require a lossless round trip for the rest of the note.
      var zh = left.slice(z + 1), en = right.slice(e < 0 ? 0 : e + 2);
      var selected = zh.split('、'), names = en.split(/,\s*/);
      if (selected.length === names.length && selected.length <= seasonings.length &&
          selected.every(function (label, i) {
            return selected.indexOf(label) === i && seasonings.some(function (s) {
              return s.zh === label && s.en.toLowerCase() === names[i].toLowerCase() && !seasoningConflict(source, s);
            });
          }) && joinSeasonings(source, zh, en) === note) {
        return { source: source, selected: selected };
      }
    }
    return { source: note, selected: [] };
  }
  function seasoningButtons(k, selected) {
    return '<div class="seasonings" role="group" aria-label="调料">' +
      seasonings.map(function (s, i) {
        return '<button type="button" data-season="' + i + '" data-line="' + k +
          '" aria-pressed="' + (selected.indexOf(s.zh) >= 0) + '">' + s.zh + ' <small>' + s.en + '</small></button>';
      }).join('') + '</div>';
  }
  function updateNote(input, k) {
    var parts = noteParts(input.value);
    order[k].note = input.value;
    var row = input.parentNode.parentNode;
    var buttons = row.querySelectorAll('[data-season]');
    for (var i = 0; i < buttons.length; i++) {
      buttons[i].setAttribute('aria-pressed', String(parts.selected.indexOf(seasonings[i].zh) >= 0));
    }
    var tools = row.querySelector('.translate-tools');
    tools.hidden = !canTranslate(parts.source);
    tools.innerHTML = '<button data-translate="' + k + '">AI 翻译备注</button>';
    fitNote(input);
    save();
  }
  function toggleSelection(parts, index) {
    var s = seasonings[index];
    var at = parts.selected.indexOf(s.zh);
    if (at >= 0) parts.selected.splice(at, 1);
    else {
      if (seasoningConflict(parts.source, s)) return false;
      parts.selected.push(s.zh);
    }
    return true;
  }
  function toggleSeasoning(button, k, index) {
    var input = button.parentNode.parentNode.querySelector('.note');
    var parts = noteParts(input.value);
    if (!toggleSelection(parts, index)) {
      toast('请直接修改原备注，避免调料要求冲突');
      input.focus();
      return;
    }
    input.value = seasonedNote(parts.source, parts.selected);
    updateNote(input, k);
  }
  // Voice edits live on the temporary preview row, never on the live ticket.
  function reviewSeasoning(tools, row, action, changed) {
    if (isDrink(action)) return;
    var parts = noteParts([action.zh, action.en].filter(Boolean).join(' / '));
    var panel = document.createElement('div');
    panel.className = 'rv-season';
    panel.innerHTML = seasoningButtons(0, parts.selected) + '<div role="status" class="season-tip"></div>';
    tools.insertBefore(panel, tools.firstChild);
    panel.onclick = function (event) {
      var b = closestBtn(event.target);
      if (!b || !panel.contains(b)) return;
      var index = +b.getAttribute('data-season'), tip = panel.querySelector('.season-tip');
      if (!toggleSelection(parts, index)) {
        tip.textContent = '已有相关要求，调料未变。请核对原备注。';
        return;
      }
      tip.textContent = '';
      b.setAttribute('aria-pressed', String(parts.selected.indexOf(seasonings[index].zh) >= 0));
      var note = seasonedNote(parts.source, parts.selected), pos = note.lastIndexOf(' / ');
      action.zh = pos < 0 ? (/[\u3400-\u9fff]/.test(note) ? note : '') : note.slice(0,pos);
      action.en = pos < 0 ? (action.zh ? '' : note) : note.slice(pos+3);
      var label = row.querySelector('.rv-note');
      if (!note && label) row.removeChild(label);
      if (note) {
        if (!label) {
          label = document.createElement('div');
          label.className = 'rv-note';
          row.appendChild(label);
        }
        label.textContent = note;
      }
      changed();
    };
  }
  function fitTicket() {
    var notes = $('lines').querySelectorAll('.note');
    for (var i = 0; i < notes.length; i++) if (notes[i].value) fitNote(notes[i]);
    ticketLink();
  }
  window.addEventListener('resize', fitTicket);
  function rollover() {
    var date = todayStr();
    if (date === today) return;
    today = date;
    day = { date: today, no: 1, orders: [] };
    $('no').textContent = '#1';
  }
  function totals() {
    var sub = 0;
    order.forEach(function (l) {
      sub += l.p * l.n;
    });
    var on = $('taxOn').checked;
    var rate = parseFloat($('taxRate').value) || 0;
    var tx = on ? Math.round(sub * rate) / 100 : 0;
    return { sub: sub, tx: tx, tot: sub + tx, on: on, rate: rate };
  }
  function drawOrder() {
    $('no').textContent = '#' + day.no;
    $('lines').innerHTML = order.length
      ? order
          .map(function (l, k) {
            var parts = noteParts(l.note);
            return (
              '<div class="ln"><div class="r1"><span class="nm">' +
              esc(l.en) +
              ' ' +
              (l.opt ? '<span class="opt">' + esc(l.opt) + '</span>' : '') +
              '<span class="en">' +
              esc(l.zh) +
              ' · ' +
              money(l.p) +
              '</span></span><span class="amt">' +
              money(l.p * l.n) +
              '</span></div>' +
              '<div class="r2"><button class="q" data-m="' +
              k +
              '">−</button><span class="qn">' +
              l.n +
              '</span><button class="q" data-p="' +
              k +
              '">+</button>' +
              '<textarea class="note" aria-label="菜品备注" data-k="' +
              k +
              '" rows="1" placeholder="备注 / Note">' +
              esc(l.note || '') +
              '</textarea></div>' +
              (isDrink(l) ? '' : seasoningButtons(k, parts.selected)) +
              '<div class="translate-tools"' +
              (canTranslate(parts.source) ? '' : ' hidden') +
              '><button data-translate="' +
              k +
              '">AI 翻译备注</button></div></div>'
            );
          })
          .join('')
      : '<p class="empty">点菜或用语音开始新的一单</p>';
    var t = totals();
    $('sub').textContent = money(t.sub);
    $('taxAmt').textContent = money(t.tx);
    $('total').textContent = money(t.tot);
    $('jumpTotal').textContent = money(t.tot);
    fitTicket();
  }
  // A repeated tap can merge into a non-final line. Track the exact
  // object while this ticket is open, without changing stored receipts.
  var recentAdds = [];
  function rememberTap(line) {
    recentAdds.push(line);
    if (recentAdds.length > 600) recentAdds.shift();
  }
  function add(c, i, o) {
    if (stage) {
      stage({ op: 'add', target: -1, id: c + ':' + i, opt: o, qty: 1, zh: '', en: '' });
      return;
    }
    var it = findCat(c).items[i];
    var op = it.o[o];
    var opt = op.l;
    var ex = null;
    order.forEach(function (l) {
      if (!ex && l.en === it.en && l.zh === it.zh && l.opt === opt && l.p === op.p && !l.note) ex = l;
    });
    if (ex) ex.n++;
    else order.push({ en: it.en, zh: it.zh, opt: opt, p: op.p, n: 1, note: '' });
    rememberTap(ex || order[order.length - 1]);
    save();
    drawOrder();
    toast('Added ' + it.en + (opt ? ' · ' + opt : ''));
  }
  var tt;
  function toast(m) {
    $('toast').textContent = m;
    $('toast').className = 'toast on';
    clearTimeout(tt);
    tt = setTimeout(function () {
      $('toast').className = 'toast';
    }, 1200);
  }
  var activeSheet, snapshot;
  function openSheet(id) {
    clearTimeout(tt);
    $('toast').className = 'toast';
    activeSheet = $(id);
    activeSheet.className = 'sheet on';
    activeSheet.setAttribute('role', 'dialog');
    activeSheet.setAttribute('aria-modal', 'true');
    activeSheet.querySelector('button').focus({ preventScroll: true });
    activeSheet.querySelector('.box').scrollTop = 0;
  }
  function closeSheets() {
    if (activeSheet) activeSheet.className = 'sheet';
    activeSheet = null;
    snapshot = null;
    hArm = clearArm = 0;
  }
  document.addEventListener('keydown', function (e) {
    if (!activeSheet) return;
    // A menu or history dialog takes precedence over the voice panel underneath.
    if (stage && (e.key === 'Escape' || e.key === 'Tab')) e.stopImmediatePropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      closeSheets();
      return;
    }
    if (e.key !== 'Tab') return;
    var controls = activeSheet.querySelectorAll('button:enabled');
    var first = controls[0],
      last = controls[controls.length - 1];
    if (!activeSheet.contains(e.target) || (!e.shiftKey && e.target === last)) {
      e.preventDefault();
      first.focus();
    } else if (e.shiftKey && e.target === first) {
      e.preventDefault();
      last.focus();
    }
  }, true);
  function ticketState() {
    return JSON.stringify([order, $('cust').value, $('phone').value, totals(), day.no, day.date]);
  }
  function sameReceipt() {
    if (snapshot && snapshot === ticketState()) return true;
    closeSheets();
    drawOrder();
    toast('本单有变化，请重新确认小票');
    return false;
  }
  function wlen(s) {
    var n = 0;
    for (var i = 0; i < s.length; i++) n += /[　-鿿＀-￯]/.test(s.charAt(i)) ? 2 : 1;
    return n;
  }
  function rep(ch, n) {
    var s = '';
    for (var i = 0; i < n; i++) s += ch;
    return s;
  }
  function pad(a, b, w) {
    a = String(a);
    b = String(b);
    var sp = w - wlen(a) - wlen(b);
    return a + rep(' ', Math.max(1, sp)) + b;
  }
  function receipt() {
    var t = totals(),
      W = 32;
    var L = [
      '      WEI CHONG WEI',
      '  1450 S 52nd St, Philadelphia',
      rep('-', W),
      pad('单号 #' + day.no, timeStr(), W)
    ];
    var cu = $('cust').value.trim(),
      ph = $('phone').value.trim();
    if (cu) L.push('客人 Name: ' + cu);
    if (ph) L.push('电话 Phone: ' + ph);
    L.push(rep('-', W));
    order.forEach(function (l) {
      L.push(pad(l.n + ' x ' + l.en, money(l.p * l.n), W));
      L.push('    ' + (l.zh || '') + (l.opt ? ' [' + l.opt + ']' : ''));
      if (l.note) L.push('    ** ' + l.note);
    });
    L.push(rep('-', W), pad('小计 Subtotal', money(t.sub), W));
    if (t.on) L.push(pad('税 Tax ' + t.rate + '%', money(t.tx), W));
    L.push(pad('总共 TOTAL', money(t.tot), W), rep('-', W), '        Thank you! 谢谢');
    return L.join('\n');
  }
  function closestBtn(el) {
    while (el && el !== document) {
      if (el.tagName === 'BUTTON') return el;
      el = el.parentNode;
    }
    return null;
  }
  $('counter').addEventListener('click', function (e) {
    if (this.hidden || !this.contains(e.target) || $('voiceSheet').contains(e.target)) return;
    if (stage ? $('ticket').contains(e.target) : !$('voiceSheet').hidden) return;
    var b = closestBtn(e.target);
    if (!b) return;
    var d = function (k) {
      return b.getAttribute('data-' + k);
    };
    if (d('close') !== null) {
      closeSheets();
      return;
    }
    if (d('season') !== null) {
      toggleSeasoning(b, +d('line'), +d('season'));
      return;
    }
    if (d('translate') !== null) {
      var index = Number(d('translate')),
        line = order[index],
        parts = noteParts(line.note),
        source = parts.source.trim(),
        original = line.note,
        tools = b.parentNode;
      if (!source || source.length > 160) {
        toast('备注请控制在 160 字内');
        return;
      }
      b.disabled = true;
      b.textContent = '翻译中…';
      translate(source, function (error, result) {
        if (!document.body.contains(b) || order[index] !== line || line.note !== original) return;
        b.disabled = false;
        b.textContent = 'AI 翻译备注';
        if (error) {
          toast(error);
          return;
        }
        var translated = result.zh + ' / ' + result.en;
        if (seasonings.some(function (s) {
          return parts.selected.indexOf(s.zh) >= 0 && seasoningConflict(translated, s);
        })) {
          toast('翻译和已选调料可能冲突，请手动核对');
          return;
        }
        var note = seasonedNote(translated, parts.selected);
        tools.innerHTML =
          '<p>' +
          esc(note) +
          '</p><button class="use-translation">使用翻译</button><button class="keep-note">保留原文</button>';
        tools.querySelector('.use-translation').onclick = function () {
          if (stage) return;
          line.note = note;
          save();
          drawOrder();
        };
        tools.querySelector('.keep-note').onclick = drawOrder;
      });
      return;
    }
    if (b.parentNode.id === 'cats') {
      cat = d('c');
      q = '';
      $('q').value = '';
      drawCats();
      drawDishes();
      $('dishes').scrollTop = 0;
      window.scrollTo(0, 0);
      return;
    }
    if (b.id === 'sodaQuick') {
      $('optT').textContent = '汽水 Soda';
      $('optE').textContent = '请选择品牌 · Choose a brand';
      $('opts').innerHTML = sodaIndices.map(function (index) {
        var item = drinks.items[index];
        return '<button type="button" class="soda-choice" data-oc="drink" data-oi="' + index +
          '" data-ok="0"><span>' + esc(item.zh) + ' <small>' + esc(item.en) + '</small></span><b>' +
          money(item.o[0].p) + '</b></button>';
      }).join('');
      openSheet('optSheet');
      return;
    }
    if (b.className.indexOf('dish') >= 0) {
      var c = d('c'),
        i = +d('i');
      var it = findCat(c).items[i];
      if (it.o.length === 1) {
        add(c, i, 0);
        return;
      }
      $('optT').textContent = it.en;
      $('optE').textContent = it.zh;
      $('opts').innerHTML = it.o
        .map(function (o, k) {
          return (
            '<button data-oc="' +
            c +
            '" data-oi="' +
            i +
            '" data-ok="' +
            k +
            '"><span>' +
            esc(o.l) +
            '</span><b>' +
            money(o.p) +
            '</b></button>'
          );
        })
        .join('');
      openSheet('optSheet');
      return;
    }
    if (d('ok') !== null) {
      if (activeSheet !== $('optSheet')) return;
      closeSheets();
      add(d('oc'), +d('oi'), +d('ok'));
      return;
    }
    if (d('p') !== null) {
      order[+d('p')].n++;
      rememberTap(order[+d('p')]);
      save();
      drawOrder();
      return;
    }
    if (d('m') !== null) {
      var k = +d('m'),
        l = order[k];
      var prior = recentAdds.lastIndexOf(l);
      if (prior >= 0) recentAdds.splice(prior,1);
      l.n--;
      if (l.n < 1) order.splice(k, 1);
      save();
      drawOrder();
      return;
    }
  });
  $('lines').addEventListener('input', function (e) {
    var k = e.target.getAttribute('data-k');
    if (k === null) return;
    if (stage) {
      e.target.value = order[k].note || '';
      return;
    }
    updateNote(e.target, +k);
  });
  $('phone').addEventListener('input', function (e) {
    var d = e.target.value.replace(/\D/g, '').slice(0, 10);
    e.target.value =
      d.length > 6
        ? '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6)
        : d.length > 3
          ? '(' + d.slice(0, 3) + ') ' + d.slice(3)
          : d;
  });
  $('q').addEventListener('input', function (e) {
    q = e.target.value.trim();
    drawCats();
    drawDishes();
    $('dishes').scrollTop = 0;
  });
  function taxChanged() {
    store.set('wcw-tax', { on: $('taxOn').checked, rate: parseFloat($('taxRate').value) || 0 });
    drawOrder();
  }
  $('taxOn').addEventListener('change', taxChanged);
  $('taxRate').addEventListener('input', taxChanged);
  $('undo').onclick = function () {
    if (stage || !order.length) return;
    var pos = -1;
    while (pos < 0 && recentAdds.length) pos = order.indexOf(recentAdds.pop());
    if (pos < 0) pos = order.length - 1;
    var l = order[pos];
    l.n--;
    if (l.n < 1) order.splice(pos,1);
    save();
    drawOrder();
  };
  var clearArm = 0;
  $('clear').onclick = function () {
    if (stage || !order.length) return;
    if (Date.now() - clearArm < 2500) {
      order = [];
      recentAdds = [];
      $('cust').value = '';
      $('phone').value = '';
      save();
      drawOrder();
      toast('已清空');
    } else {
      clearArm = Date.now();
      toast('再按一次「清空」确认');
    }
  };
  $('done').onclick = function () {
    if (stage) return;
    if (!order.length) {
      toast('还没点菜');
      return;
    }
    rollover();
    $('rc').textContent = receipt();
    snapshot = ticketState();
    openSheet('rcSheet');
  };
  $('next').onclick = function () {
    if (stage || !order.length || activeSheet !== $('rcSheet') || !sameReceipt()) return;
    var t = totals(),
      n = 0;
    order.forEach(function (l) {
      n += l.n;
    });
    var entry = {
      no: day.no,
      time: timeStr(),
      cust: $('cust').value.trim(),
      phone: $('phone').value.trim(),
      total: t.tot,
      items: n,
      rc: $('rc').textContent,
      lines: JSON.parse(JSON.stringify(order))
    };
    var updated = { date: day.date, no: day.no + 1, orders: day.orders.concat([entry]) };
    if (!store.set('wcw-day', updated)) {
      toast('空间不足，订单未保存。请先打印或复制');
      return;
    }
    day = updated;
    order = [];
    recentAdds = [];
    $('cust').value = '';
    $('phone').value = '';
    save();
    closeSheets();
    rollover();
    drawOrder();
    toast('已保存，开始下一单');
  };
  $('print').onclick = function () {
    if (!sameReceipt()) return;
    $('printArea').textContent = $('rc').textContent;
    window.print();
  };
  $('copy').onclick = function () {
    if (!sameReceipt()) return;
    var ta = document.createElement('textarea');
    ta.value = $('rc').textContent;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    var ok = false;
    try {
      var r = document.createRange();
      r.selectNodeContents(ta);
      var s = window.getSelection();
      s.removeAllRanges();
      s.addRange(r);
      ta.setSelectionRange(0, 999999);
      ok = document.execCommand('copy');
    } catch (e) {}
    document.body.removeChild(ta);
    toast(ok ? '已复制' : '复制不了，请长按小票选择复制');
  };
  $('histBtn').onclick = function () {
    rollover();
    var sum = 0;
    day.orders.forEach(function (o) {
      sum += o.total;
    });
    $('hSum').textContent = day.date + ' · ' + day.orders.length + ' 单 · 共 ' + money(sum);
    $('hList').innerHTML = day.orders.length
      ? day.orders
          .slice()
          .reverse()
          .map(function (o) {
            return (
              '<button class="hrow" data-h="' +
              day.orders.indexOf(o) +
              '"><span>#' +
              o.no +
              ' · ' +
              esc(o.time) +
              (o.cust ? ' · ' + esc(o.cust) : '') +
              (o.phone ? ' · ' + esc(o.phone) : '') +
              ' · ' +
              o.items +
              ' 样 ›</span><b>' +
              money(o.total) +
              '</b></button>'
            );
          })
          .join('')
      : '<p class="empty">今天还没有单子</p>';
    openSheet('hSheet');
  };
  $('hList').addEventListener('click', function (e) {
    var b = e.target;
    while (b && b !== this && !(b.getAttribute && b.getAttribute('data-h') !== null)) b = b.parentNode;
    if (!b || b === this) return;
    var o = day.orders[+b.getAttribute('data-h')];
    if (!o) return;
    $('drc').textContent =
      o.rc ||
      '单号 #' +
        o.no +
        ' · ' +
        o.time +
        '\n' +
        (o.cust ? '客人: ' + o.cust + '\n' : '') +
        (o.phone ? '电话: ' + o.phone + '\n' : '') +
        '共 ' +
        o.items +
        ' 样 · ' +
        money(o.total) +
        '\n\n（这张是更新前存的单子，没有菜品明细）';
    closeSheets();
    openSheet('dSheet');
  });
  $('dback').onclick = function () {
    closeSheets();
    $('histBtn').onclick();
  };
  $('dprint').onclick = function () {
    $('printArea').textContent = $('drc').textContent;
    window.print();
  };
  $('dcopy').onclick = function () {
    var ta = document.createElement('textarea');
    ta.value = $('drc').textContent;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    var ok = false;
    try {
      var r = document.createRange();
      r.selectNodeContents(ta);
      var sl = window.getSelection();
      sl.removeAllRanges();
      sl.addRange(r);
      ta.setSelectionRange(0, 999999);
      ok = document.execCommand('copy');
    } catch (err) {}
    document.body.removeChild(ta);
    toast(ok ? '已复制' : '复制不了，请长按小票选择复制');
  };
  var hArm = 0;
  $('hClear').onclick = function () {
    if (Date.now() - hArm < 2500) {
      day = { date: today, no: 1, orders: [] };
      store.set('wcw-day', day);
      closeSheets();
      drawOrder();
      toast('今日记录已清除');
    } else {
      hArm = Date.now();
      toast('再按一次确认清除');
    }
  };
  var sh = document.querySelectorAll('.sheet');
  for (var i = 0; i < sh.length; i++)
    sh[i].addEventListener('click', function (e) {
      if (e.target === this) closeSheets();
    });
  drawCats();
  drawDishes();
  drawOrder();
  var register = {
    menu: M,
    stageWith: function (fn) {
      closeSheets();
      stage = fn;
      ticketLink();
    },
    reviewSeasoning: reviewSeasoning,
    close: closeSheets,
    toast: toast,
    fit: fitTicket,
    lines: function () {
      return JSON.parse(JSON.stringify(order));
    },
    accept: function (lines) {
      order = lines;
      recentAdds = [];
      save();
      rollover();
      drawOrder();
      if (!stage) {
        if (window.innerWidth <= 710) $('ticket').scrollIntoView();
        else $('lines').scrollTop = $('lines').scrollHeight;
      }
      toast('本单已更新，请核对菜品');
    }
  };
  return register;
};
