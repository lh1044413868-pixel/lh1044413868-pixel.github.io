// A soda whose brand is still open is a question for staff. It never has
// a dish ID or a price until an actual drink is chosen from the store menu.
(function () {
  'use strict';
  var common = typeof module === 'object' && module.exports;
  var local = common ? require('./local-order.js') : window.WcwLocal;
  var ids = ['drink:0','drink:1','drink:2','drink:4','drink:5'];
  var generic = /^(?:汽水[儿兒]?|碳酸[饮飲]料|sodas?|soda\s*pops?|soft[\s-]*drinks?)$/i;
  var contains = /汽水儿?|碳酸[饮飲]料|\b(?:soda\s*pop|sodas?|soft[\s-]*drinks?)\b/i;
  var extra = /^(?:再来|再给|再加|另外|另加|还要|多来|另外再|\b(?:another|additional|plus|also|add|more)\b)|\b(?:more|additional)\b/i;
  var counted = /[一二两兩三四五六七八九十\d]|\b(?:a|an|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b/i;
  function isGeneric(text) { return typeof text === 'string' && generic.test(text.trim()); }
  function copy(value) { return JSON.parse(JSON.stringify(value)); }
  function item(menu, id) {
    if (ids.indexOf(id) < 0) return;
    for (var i = 0; i < menu.length; i++) {
      if (menu[i].id === 'drink') return menu[i].items[+id.split(':')[1]];
    }
  }
  function choice(menu, row, id, qty) {
    var dish = item(menu, id);
    if (!dish || dish.o.length !== 1 || !row || !qty || qty % 1 || qty > row.qty || qty > 99 || qty < 1) return;
    return {op:'add', id:id, target:-1, opt:0, qty:qty, zh:row.zh || '', en:row.en || ''};
  }
  function brands(menu, text) {
    var result = local.parse(menu, [], text);
    if (result.unmatched.length || !result.actions.length) return null;
    if (!result.actions.every(function (a) {
      return a.op === 'add' && ids.indexOf(a.id) >= 0 && a.qty > 0 && a.qty <= 99;
    })) return null;
    return result.actions;
  }
  function fill(menu, row, raw) {
    var total = /^([一二两三四五六七八九十\d]+(?:瓶|杯|罐|听|份|个))都/.exec(raw);
    if (total) {
      var amount = local.soda(total[1] + '汽水');
      if (!amount || amount.qty !== row.qty) return {conflict:true};
      raw = raw.slice(total[1].length);
    }
    var all = /^(?:都|全|both\b|all\b)/i.test(raw);
    if (/^both\b/i.test(raw) && row.qty !== 2) return {conflict:true};
    var value = raw.replace(/^(?:都(?:要|换成|是)?|全(?:部)?(?:要|是)?|both\b|all\b|我想要|我要|要|换成|改成|make (?:it|them)\b)\s*/i, '');
    if (!value || /[?？]|(?:对吗|对吧|是吗)$/.test(value)) return;
    var tail = /^(.+?)([一二两三四五六七八九十\d]+[瓶杯罐听份个])$/.exec(value);
    if (tail && ids.indexOf(local.drinkId(tail[1])) >= 0) value = tail[2] + tail[1];
    var actions = brands(menu, value);
    if (!actions) return;
    if (actions.length === 1 && !counted.test(value)) actions[0].qty = row.qty;
    var left = row.qty;
    actions.forEach(function (a) {
      left -= a.qty;
      if (!a.zh && !a.en) { a.zh = row.zh; a.en = row.en; }
    });
    if (left < 0 || (all && left)) return {conflict:true};
    return {actions:actions, left:left};
  }
  // On a replay the queue reconstructs this state from the ordered transcript.
  // Never infer which pending drink was meant after another dish or a gap.
  function parse(menu, ctx, input, jobId) {
    if (!local.soda || typeof input !== 'string') return;
    var text = input.trim().replace(/[。.!！,，\s]+$/, '');
    var open = ctx.sodas || [], previous = open.filter(function (s) { return s.key === ctx.sodaFocus; })[0];
    var more = extra.test(text), check = text.replace(/[，,\s]*(?:对吗|对吧|是吗|\bright|\bcorrect)?[?？]+$/i,'').trim();
    function reply(actions, row, next, unmatched) {
      return {text:input, actions:actions || [], unmatched:unmatched || [],
        soda:{key:row ? row.key : '', next:next || null}};
    }
    function unsure() { return {text:input,actions:[],unmatched:[input]}; }
    var request = local.soda(check);
    if (more && /\bmore\b/i.test(text)) {
      var added = brands(menu,text.replace(/\bmore\s+/i,''));
      if (added) return {text:input,actions:added,unmatched:[]};
    }
    if (request) {
      if (previous && !more) {
        if (previous.qty !== request.qty || (request.zh && previous.zh && request.zh !== previous.zh)) return unsure();
        var same = copy(previous);
        if (request.zh) { same.zh = request.zh; same.en = request.en; }
        same.echo = true;
        return reply([], previous, same);
      }
      if (check !== text) return unsure();
      return reply([], null, {key:'soda-' + jobId,qty:request.qty,zh:request.zh,en:request.en});
    }
    if (previous && !more) {
      if (/^(?:(?:那个|这个|那份|这个汽水|那瓶|汽水)?(?:不要了|取消|删掉|去掉)|取消汽水|(?:cancel|remove|scratch|delete) (?:it|that|the sodas?))$/i.test(text)) {
        return reply([], previous, null);
      }
      if (/^(?:去冰|不加冰|少冰|不要冰|免冰|no ice|without ice|less ice|light ice)$/i.test(text)) {
        var ice = local.soda('汽水 ' + text);
        if (!ice || !ice.zh) return unsure();
        var updated = copy(previous);
        updated.zh = ice.zh;
        updated.en = ice.en;
        return reply([],previous,updated);
      }
      var total = /^(?:汽水|那个|这份|那份)?(?:改成|改为|只要|就要)\s*([一二两三四五六七八九十\d]+(?:瓶|杯|罐|听|份)?)$/.exec(text);
      if (total) {
        var amount = local.soda(total[1] + '汽水');
        if (!amount) return unsure();
        var changed = copy(previous);
        changed.qty = amount.qty;
        return reply([],previous,changed);
      }
      var filled = fill(menu,previous,text.replace(/^(?:汽水|sodas?)\s*(?:改成|换成|要|改为|都要|to)\s*/i,''));
      if (filled) {
        if (filled.conflict) return unsure();
        var rest = copy(previous);
        rest.qty = filled.left;
        return reply(filled.actions,previous,rest.qty ? rest : null);
      }
    }
    // A total followed by an allocation is one request, e.g. "two sodas,
    // one Coke and one Sprite". Disagreeing totals require review.
    var group = contains.exec(text);
    if (group) {
      var end = group.index + group[0].length;
      var tail = text.slice(end).replace(/^[\s，,、:：]+/, '');
      var head = tail && local.soda(text.slice(0,end));
      if (head && !/^(?:and\b|再加|再来|另加|还有)/i.test(tail)) {
        var icePart = /^(去冰|不加冰|少冰|不要冰|免冰|no ice|without ice|less ice|light ice)[\s，,、]+(.+)$/i.exec(tail);
        if (icePart) {
          var withIce = local.soda(text.slice(0,end) + ' ' + icePart[1]);
          if (withIce) { head = withIce; tail = icePart[2]; }
        }
        if (previous && !more) {
          if (head.qty !== previous.qty) return unsure();
          if (!head.zh) { head.zh = previous.zh; head.en = previous.en; }
        }
        var allocation = fill(menu, head, tail);
        if (allocation) {
          if (allocation.conflict) return unsure();
          if (allocation.left || (previous && !more)) {
            var anchor = !more && previous;
            head.qty = allocation.left;
            head.key = anchor ? anchor.key : 'soda-' + jobId;
            return reply(allocation.actions,anchor,head.qty ? head : null);
          }
          return {text:input,actions:allocation.actions,unmatched:[]};
        }
      }
    }
    return null;
  }
  var api = {ids:ids, isGeneric:isGeneric, parse:parse, item:item, choice:choice};
  if (common) module.exports = api;
  else window.WcwSoda = api;
})();
