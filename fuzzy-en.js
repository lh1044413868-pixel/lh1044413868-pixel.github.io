// English suggestions only. The caller handles quantities, sizes, sides and
// confirmation. No order state or recording is stored in the search index.
(function () {
  'use strict';

  var unsafe = /\b(?:allerg\w*|no|not|never|don['’]?t|cannot|without|except|instead|hold|less|extra|add|change|cancel|remove|delete|replace|make|switch|only|separate|half|salt|ketchup|cajun|diet|zero|free|light|decaf|sugarless|small|large|pint|quart|one|two|three|five|six|seven|eight|nine|ten|eleven|twelve|twenty)\b/i;
  var filler = /\b(?:with|the|on|and|in|w|style)\b|&/g;
  var category = {
    combo:'combo|combination', lunch:'lunch(?: special)?', meal:'meal box|box',
    chef:"chef(?:'s|s)?(?: special)?", kids:"kid(?:'s|s)?(?: meal)?",
    platter:'platter', app:'appetizer', main:'a la carte|entree'
  };
  var tags = Object.keys(category).map(function (id) {
    var name = '(?:' + category[id] + ')';
    return {id:id, pattern:new RegExp('^' + name + ' +| +' + name + '$')};
  });

  function clean(s) {
    return s.toLowerCase().replace(/’/g,"'").replace(/\bb[ -]?b[ -]?q\b/g,'bbq')
      .replace(/\bw\./g,'with ').replace(/-/g,' ').replace(/\s+/g,' ').trim();
  }
  // Correct sounds in context. "Main" by itself is not an order of noodles.
  function heard(s) {
    return s.replace(/\b(?:cheesey?|cheez(?:e|y)?|ch[ie][sz]e?|cheese?[dt]|jeez|chi)\s*(?=fr[iy]|fl[iy]|fire|pr[io]|steak|stake|burger|stik|stick)/g,'cheese ')
      .replace(/\b(?:fren[cs]h?|friend|fringe|funch|fun|fen)\s*(?=f(?:r|l)[iy]|pr[io])/g,'french ')
      .replace(/\b(cheese|french) (?:fl[iy]e?s?|fires?|pr[iy][cz]es?|fivers?|fr[iy][ae]rs?)\b/g,'$1 fries')
      .replace(/\b(?:fr[yi]ed|fly|flied|fry|fride) (?:rice|ries|rise|rize|lice)\b/g,'fried rice')
      .replace(/\bfry (?=sh?r?i|chi[ck]|fish|scall|dumpl)/g,'fried ')
      .replace(/\b(?:fr[yi]z[ez]?|fr[iy]e?s?|frise|frieze)\b/g,'fries')
      .replace(/\b(?:[gj]en[ea]r[ao]l|genral) (?:ts[oa]|[stz]o[e]?[sz]?|sows?|toast|tows?|ch[oa]u?|[gtz]ao|sau)(?:'s)?\b/g,'general tso')
      .replace(/\bgeneral sauce (?=chi[ck]|shri|tofu)/g,'general tso ')
      .replace(/\b(low?|ch[ao]w|ciao|chao|show|gaw)\s*(?:mein|maine?|mane?|mean|ming?|men|mine|mayne?)\b/g,
        function (_,w) { return (w === 'gaw' ? 'gaw' : w.charAt(0) === 'l' ? 'lo' : 'chow') + ' mein'; })
      .replace(/\b(?:ma[iy]|me[iy]|my|me|mi)\s*(?:fun|fan|fen|foon|f[oa]ng)\b/g,'mei fun')
      .replace(/\b(?:egg ?)?f(?:oo|u|ood)\s*(?:y[ou]u?ng|yon|yung|yang|you)\b/g,'egg foo young')
      .replace(/\b(?:kung|kong|gung|gong)\s*(?:pao|pow?|pau|pou|bao)\b/g,'kung pao')
      .replace(/\bmo+ go+ (?:gai|guy|gay) pa[nm]\b/g,'moo goo gai pan')
      .replace(/\b(?:sichuan|set?chuan|sze?ch[uw]an|szechuanese|seshwan)\b/g,'szechuan')
      .replace(/\b(?:te?r+[ia] ?y?a?k[iy]|ter[ry] ?aki|t[ae] ?yaki|te[ar]yaki|taiyaki|terry yaki|terriaki)\b/g,'teriyaki')
      .replace(/\btaki (?=baby|jumbo|shrim|chick)/g,'teriyaki ')
      .replace(/\b(?:bebe|babi|babee|b[ae]by|bay ?bee|bb) (?=sh?r?[ie]m)/g,'baby ')
      .replace(/\b(chi+(?:c?k[ei]?n|c[ae]n)|shrimp|pork|beef)(?=bro[ck]|fr[yi]|lo ?m|chow)/g,'$1 ')
      .replace(/\b(?:bro[ck]|bro[ck][ck]?o?ll?[eiy]e?|broc[ck]? ?lee|brockley)\b/g,'broccoli')
      .replace(/\b(?:chick ?[ei]ng?|chi[ck][ae]n|chikn)\b/g,'chicken')
      .replace(/\b(?:shr[ei]m|srimps?|shr[ie]mps?)\b/g,'shrimp')
      .replace(/\b(?:wngs|wingz)\b/g,'wing')
      .replace(/\b(?:won|wan|want) ?(?:ton|tan|tun|tawn)s?\b/g,'wonton')
      .replace(/\b(?:barbe[qc]ue|bar b q)\b/g,'bbq')
      .replace(/\b(?:hot|sweet) n sour\b/g,function (s) { return s.replace(' n ',' '); })
      .replace(/\b(spring|shrimp|egg|pizza|steak) ?(?:role|row|road)s?\b/g,'$1 roll')
      .replace(/\bkrab\b/g,'crab').replace(/\bran[gk]? ?go+ns?\b/g,'rangoon')
      .replace(/\b(?:stix|stiks?|stics?)\b/g,'stick')
      .replace(/\blobst[ae]r?\b/g,'lobster').replace(/\b(garlic|lobster|bean) source\b/g,'$1 sauce')
      .replace(/\b(?:mou?ntai?n|moutain|mtn) (?:do+|du[eo]?|dew)\b/g,'mountain dew')
      .replace(/\blemon ?(?:aide?|ayde?|ade)s?\b/g,'lemonade')
      .replace(/\bfunnel [ck]a[yie]?[kc]e?s?\b/g,'funnel cake')
      .replace(/\bste[ae]m(?:ed)? (?=(?:dump|shr))/g,'steamed ')
      .replace(/\bice tea\b/g,'iced tea')
      .replace(/\bnu[gk]+its?\b/g,'nugget')
      .replace(/\bro(?:a?s|as)t pork\b/g,'pork').replace(/\bhouse spe[sc]?i[ae]l\b/g,'house')
      .replace(/\b(?:stake|steik)\b/g,'steak')
      .replace(/\b(?:mo|moz+|motz|mots|mozzarella) (?:cheese )?sticks?\b/g,'mozzarella cheese');
  }
  function normalize(s) {
    return s.replace(filler,' ').replace(/'s\b/g,'')
      .replace(/\bcheese(steak|burger|fries)\b/g,'cheese $1')
      .replace(/\b(?:veggies?|vegetables?|vegs?)\b/g,'vegetable')
      .replace(/\b(?:roast )?pork\b/g,'pork').replace(/\bhouse special\b/g,'house')
      .replace(/\b(?:shrimp|roll|wing|nugget|finger|stick|won[ ]?ton|dumpling|scallop|gizzard|noodle|onion|mussel|rib|ring|tip|biscuit|burger|bar)s\b/g,
        function (s) { return s.slice(0,-1); })
      .replace(/\bbon bon\b/g,'bonbon').replace(/\byung\b/g,'young')
      .replace(/\s+/g,' ').trim();
  }

  // At most one insertion, deletion, substitution or adjacent transposition.
  // This avoids a full edit-distance matrix per word in older mobile Safari.
  function close(a,b) {
    if (a.length < b.length) return close(b,a);
    if (a.length-b.length > 1) return false;
    var i = 0;
    while (i < b.length && a.charAt(i) === b.charAt(i)) i++;
    if (a.length !== b.length) return a.slice(i+1) === b.slice(i);
    return a.slice(i+1) === b.slice(i+1) ||
      a.charAt(i) === b.charAt(i+1) && b.charAt(i) === a.charAt(i+1) && a.slice(i+2) === b.slice(i+2);
  }
  function sound(s) {
    return s.replace(/ph/g,'f').replace(/ck|qu|c/g,'k').replace(/z/g,'s').replace(/([a-z])\1+/g,'$1')
      .replace(/[aeiouy]+/g,'a').replace(/a$/,'');
  }
  function similarity(q,t,multiple) {
    if (q === t) return 1;
    if (q.length < 3 || t.length < 3) return 0;
    // Short, isolated words in conversation often differ from a menu word
    // by a single letter. Require a longer stem or a second food word.
    if (!multiple && q.length < 6 && t.length < 6) {
      return q.length === 4 && t.length === 5 && q[0] === t[0] && q[3] === t[4] && close(q,t) ? 0.84 : 0;
    }
    if (t.indexOf(q) === 0 && (multiple || q.length >= 5)) return 0.84;
    if (Math.abs(q.length-t.length) > 2 || !multiple && q.length < 5) return 0;
    if (q.charAt(0) === t.charAt(0) && close(q,t)) return 0.88;
    if (q.length >= 4 && q[0] === t[0] && /s$/.test(q) && close(q.slice(0,-1),t)) return 0.85;
    if (q.length >= (multiple ? 5 : 6) && t.length >= 5 && sound(q) === sound(t)) return 0.83;
    if (multiple && q.length >= 5 && close(q,t)) return 0.79;
    return 0;
  }

  function create(menu) {
    var rows = [], vocabulary = Object.create(null);
    menu.forEach(function (group) {
      group.items.forEach(function (dish,i) {
        var name = clean(dish.en), g = group.id, id = g + ':' + i;
        var title = name.replace(/^kids: \d+ /,'').replace(/ \(.*?\)$/,'').replace(/ (?:lunch|meal box)$/,'');
        function add(s,kind,mixed) {
          var phrase = normalize(s), words = phrase.split(' ');
          if (!phrase) return;
          words.forEach(function (w) { vocabulary[w] = true; });
          rows.push({id:id, group:g, kind:kind, mixed:mixed, alias:s !== title, words:words, compact:words.join('')});
        }
        // These two rows have different proteins for the two menu options.
        var mixed = /^(.+): (.+) \(combo\) \/ (.+) \(lunch\)$/.exec(name);
        if (mixed) {
          add(mixed[2]+' '+mixed[1],'combo',true);
          add(mixed[3]+' '+mixed[1],'lunch',true);
          return;
        }
        if (/^value #/.test(name)) return;
        var soup = /^(.+) noodle \/ rice soup$/.exec(title);
        if (soup) {
          add(soup[1]+' noodle soup');
          add(soup[1]+' rice soup');
          return;
        }
        add(title,/ lunch$/.test(name) ? 'lunch' : '');
        if (g === 'mf') add(title.replace('mei fun','rice noodle'));
        if (g === 'lm') add(title.replace('lo mein','noodle'));
        if (title === 'general tofu') add('general tso tofu');
        if (title === 'white rice') add('plain rice');
        if (title === 'moo goo gai pan') add('mushroom chicken');
        if (title === 'cheese steak roll' || title === 'shrimp roll') add(title.replace('roll','egg roll'));
        if (title === 'fried chicken wing' || title === 'fried chicken wings') add('chicken wing');
        if (g === 'wings' && / chicken wing/.test(title)) add('wing');
        if (title === 'chicken fingers') add('chicken tenders');
        if (title === 'buffalo hot chicken') add('buffalo hot wings');
        if (title === 'mozzarella cheese') add('cheese sticks');
        if (/on (?:the )?stick$/.test(title)) add(title.replace(/on (?:the )?stick$/,'skewer'));
      });
    });
    var vocab = Object.keys(vocabulary);
    function rank(text) {
      if (typeof text !== 'string' || !text || text.length > 80 || /[^a-zA-Z &.'’-]/.test(text) ||
          unsafe.test(text) || /\b(?:with|and|or|to|from|on|of|in|the|w)\s*$/i.test(text)) return [];
      var term = clean(text).replace(/[.]+$/,'').replace(/^(?:a |an |please |can i (?:get|have) |i want |i'd like )/,'').replace(/ please$/,'');
      var group = '';
      tags.some(function (tag) {
        if (!tag.pattern.test(term)) return false;
        group = tag.id;
        term = term.replace(tag.pattern,'').trim();
        return true;
      });
      if (group === 'kids') term = term.replace(/ meal$/,'');
      if (/^(?:with|and|on|in|the|or)\b/.test(term) || /\./.test(term)) return [];
      var literal = normalize(term), phrase = normalize(heard(term));
      if (phrase.length < 3 || /^(?:the|and|pepper|cheese|ice|sauce|hot|spicy|fried|sweet|sour|plain|sugar|chilli|mild|mixed|side|onion|garlic|butter|gravy|soda|drink|lo|main|mein|order|please|four)$/.test(phrase)) return [];
      var query = phrase.split(' ');
      if (query.length > 7) return [];
      var matches = query.map(function (q) {
        var dict = Object.create(null);
        // A known food word is evidence. In particular "fries" and "fried"
        // differ by one letter but must not replace one another.
        if (vocabulary[q]) { dict[q] = 1; return dict; }
        vocab.forEach(function (t) {
          var score = similarity(q,t,query.length > 1);
          if (score) dict[t] = score;
        });
        return dict;
      });
      var best = Object.create(null), result = [], joined = query.join('');
      rows.forEach(function (r) {
        if (r.mixed && !group || r.kind && group && group !== r.kind) return;
        if (group === 'main' ? /^(?:combo|meal|kids|platter|chef)$/.test(r.group) :
            group ? (group === 'lunch' ? 'combo' : group) !== r.group : r.group === 'kids') return;
        if (r.group === 'steak' && r.words.indexOf('fries') >= 0 && !/burg|stea|stak/.test(phrase)) return;
        if (r.group === 'fr' && /^fried (?:chicken|shrimp)$/.test(phrase)) return;
        var score = !r.alias && literal === phrase ? 1 : 0.89;
        if (joined === r.compact) {
          if (query.length !== r.words.length) score = 0.89;
        } else {
          // Every input token needs its own corresponding menu token.
          // Unknown words must not disappear into another dish or a topping.
          if (query.length > r.words.length) return;
          var used = 0, last = -1;
          for (var i = 0; i < query.length; i++) {
            var value = 0, at = -1;
            for (var j = 0; j < r.words.length; j++) {
              var sim = matches[i][r.words[j]];
              if (!(used & (1 << j)) && sim > value) { value = sim; at = j; }
            }
            if (at < 0) return;
            if (at < last) score = Math.min(score,0.88);
            last = at;
            used |= 1 << at;
            score = Math.min(score,value);
          }
          var missing = r.words.length - query.length;
          if (missing) score = Math.min(0.89,score) - Math.min(0.15,0.033*missing);
        }
        if (!group && /^(?:combo|meal)$/.test(r.group)) score = Math.min(0.89,score-0.01);
        if (score >= 0.7 && (!best[r.id] || score > best[r.id])) best[r.id] = score;
      });
      Object.keys(best).forEach(function (id) {
        result.push({id:id,score:Math.round(best[id]*1000)/1000});
      });
      return result.sort(function (a,b) { return b.score-a.score; });
    }
    return {rank:rank};
  }
  var api = {create:create};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwFuzzyEn = api;
})();
