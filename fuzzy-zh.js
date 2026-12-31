// A pronunciation index for short, isolated dish names. Never return a
// price, quantity or order action. Only an explicit choice can use a hit.
(function () {
  'use strict';

  // Mandarin syllables without tones. Keep unlisted characters literal so
  // unrelated words cannot become a match by dropping unknown syllables.
  var sounds = {
    ba:'八巴爸把粑扒坝', bai:'白百摆拜佰擺', bang:'棒帮邦蚌幫', bao:'保宝包饱抱爆堡报寶飽報',
    bei:'北贝杯倍背貝', ben:'本笨奔', bi:'碧必壁彼币比闭笔毕鼻嗶哔幣閉筆畢', bin:'宾斌彬賓',
    bing:'冰饼病兵并柄丙餅並', bo:'波播玻剥伯菠博泊拨钵啵撥剝', cai:'菜材才财踩采彩蔡猜裁財',
    can:'餐参残蚕灿粲殘燦', cao:'草曹槽操糙', cha:'叉茶差查插岔茬', chang:'长肠厂昌常尝唱敞長腸廠嘗',
    chao:'炒抄超吵朝潮巢钞焯鈔', chen:'陈辰晨尘沉臣趁衬陳塵', cheng:'橙成城程乘承称盛诚呈澄稱誠',
    chi:'翅吃赤持迟尺池齿豉驰弛斥熾遲齒馳', chuan:'川串穿传船喘椽傳', chun:'春纯唇蠢淳純醇',
    cong:'葱从聪丛匆蔥從聰', cu:'醋粗促簇', da:'大达答打搭哒達', dai:'带戴代袋待呆贷黛帶貸',
    dan:'蛋单丹旦淡担但胆弹耽诞單擔膽彈', ding:'丁盯顶订定钉鼎叮锭頂訂釘', dong:'冬东董懂动洞冻',
    dou:'豆斗都逗兜痘抖鬥', dun:'沌顿吨炖敦盾頓燉', er:'儿耳尔而饵兒爾', fan:'饭反翻凡帆犯返贩范烦泛繁番飯販範煩',
    fen:'粉分芬纷奋粪忿紛奮', fu:'芙腐福夫浮富副付附服府扶妇复幅符傅父辅複婦復輔', gai:'盖钙该概溉蓋鈣該',
    gan:'干甘感赶肝杆敢竿柑咁幹乾趕', gang:'刚钢岗港缸', gao:'糕高搞告膏稿羔', ge:'个哥歌葛格割隔阁各個閣',
    gong:'宫公供功工攻共弓贡拱躬恭宮貢', gu:'骨菇古谷鼓股姑顾故固估孤穀顧咕', guo:'果锅国过裹郭鍋國過',
    hai:'海还害孩嗨亥還', han:'汉汗喊韩含寒涵翰旱憨漢韓', he:'盒合河何和核荷喝赫贺鹤呵賀鶴',
    hong:'红洪虹宏轰烘哄鸿紅轟鴻', hu:'湖糊胡虎护户呼乎壶互狐忽蝴沪護戶壺滬', hua:'花华化画话滑划哗樺華畫話',
    huang:'黄皇煌慌荒晃凰黃', hui:'惠荟烩会回汇灰辉慧绘挥恢蕙悔匯薈燴會輝繪揮', hun:'混馄昏婚荤魂浑餛葷渾',
    ji:'鸡机基积记即及级季激吉几集极既技继际计挤急剂绩济纪肌寄姬饥唧雞鷄機積記級幾極繼際計擠劑績濟紀飢祭己稽击迹脊',
    jia:'家夹加佳价假架甲贾嘉嫁荚伽夾價賈', jian:'煎尖间见剪件简剑建渐检坚健监兼間見簡劍漸檢堅監',
    jiang:'酱姜江将讲奖降浆匠蒋僵強薑醬將講獎漿蔣', jiao:'饺椒角脚交焦叫胶教较娇浇觉轿搅郊绞矫姣铰缴佼窖皎餃腳膠較嬌澆覺絞矯繳',
    jie:'芥介接节街姐借结杰解界洁捷戒截阶皆届傑節結潔階屆', jin:'金巾今近斤津进筋锦紧禁尽進錦緊盡',
    jing:'净经精京井静景晶惊镜敬竞境径颈睛警淨經靜驚鏡競徑頸', juan:'卷娟捐绢倦捲絹', ka:'咖卡喀咔',
    kao:'烤考靠拷铐', ke:'可克客科颗课壳柯渴刻棵咳苛顆課殼', kou:'口扣抠寇叩摳', kuai:'块快筷侩塊',
    la:'辣拉蜡腊啦喇蠟臘', lan:'兰蓝篮拦栏烂懒岚览澜揽滥蘭藍籃攔欄爛懶嵐覽瀾', lang:'浪郎朗狼廊琅',
    lao:'捞老劳牢烙佬唠酪撈勞嘮', le:'乐勒了肋叻樂', li:'喱里力利理离礼粒梨丽立历李栗例哩鲤荔裏裡離禮麗歷鯉',
    lin:'淋林琳临霖邻鳞磷臨鄰鱗', ling:'凌铃零玲领令灵岭龄另菱鈴領靈嶺齡', liu:'柳六留流刘溜遛榴琉劉',
    long:'龙笼隆拢聋垄咙龍籠壟', lou:'楼漏露篓搂娄陋樓摟婁', ma:'麻马妈码嘛吗玛骂馬媽碼嗎瑪罵',
    mai:'麦买卖迈脉埋麥買賣', mei:'每美没梅妹煤眉霉莓沒', meng:'檬蒙梦萌猛孟盟濛夢', mi:'米蜜密迷咪谜靡弥秘謎彌',
    mian:'面棉绵眠缅勉麵麪綿', mo:'蘑磨摩魔末模漠莫墨膜默摸沫', na:'拿那纳哪娜納', nai:'奶耐乃奈',
    nan:'南难男楠喃難', ning:'柠宁凝拧寧檸擰', niu:'牛扭纽妞钮拗紐鈕', nong:'浓农弄侬膿濃農',
    pai:'排牌派拍湃', pan:'盘潘盼判攀磐盤', pei:'配陪佩培赔沛裴賠', pi:'披皮批匹脾啤劈疲陂',
    pian:'片篇偏骗便扁翩騙', pin:'拼品贫聘频貧頻', ping:'瓶平屏评苹坪萍凭蘋評憑', po:'坡婆泼破迫',
    qi:'汽气七起淇其器期奇骑旗齐企启棋弃柒漆契泣祺祈氣騎齊啟', qin:'亲琴秦芹勤擒寝寢親',
    qing:'青清轻请情庆晴倾卿輕請慶傾', qiu:'球求秋丘邱酋', quan:'全圈拳权泉券劝犬荃權勸',
    ren:'仁人任认刃忍韧壬認', rong:'蓉绒容融荣溶茸熔榮絨', rou:'肉柔揉', ruan:'软阮軟',
    sa:'萨撒洒飒薩灑', san:'三散伞叁傘', se:'色瑟涩塞澀', shan:'扇山衫善闪珊',
    shao:'烧少绍邵稍勺哨韶梢燒紹', shen:'肾身神深伸沈甚申绅腎紳',
    shi:'士事是时十市实试师室食石式识诗使拾适史湿始世释施视示狮势什時實試師識詩適濕釋視獅勢失饰', shou:'手受首收守售瘦寿壽',
    shu:'薯蔬叔书树鼠熟数属术输束暑述舒疏蜀署書樹數屬術輸', shuang:'双爽霜雙', shui:'水税睡谁稅誰',
    si:'四司丝思死私似斯寺撕肆絲', su:'酥苏素速俗诉宿塑肃蘇訴', suan:'蒜酸算', sui:'碎岁随虽遂穗髓隋隨雖歲',
    tan:'谈潭摊炭坦滩坛谭毯探', tang:'糖汤堂唐躺烫塘棠趟淌湯燙', tao:'套桃陶讨掏萄淘涛逃滔討濤', te:'特忒',
    tian:'甜天田填添恬腆', tiao:'条挑调跳眺條調', tie:'贴铁帖貼鐵', tong:'筒童同通痛桶铜统桐彤瞳銅統',
    tun:'吞饨屯豚囤飩', wei:'尾味为位威微维伟未围胃韦卫喂伪薇為維偉圍韋衛',
    wu:'午无五吴务物舞误武雾屋伍乌污悟勿無吳務誤霧烏', xi:'喜西希细吸系洗习席惜戏溪稀析熙锡細習戲錫',
    xia:'虾下夏霞峡吓瞎侠瑕厦蝦峽嚇俠', xian:'鲜先现线显咸仙县闲陷险限贤纤鮮現線顯鹹縣閒險',
    xiang:'香乡相想像象响湘箱详巷项向翔祥享鄉響詳項', xiao:'小晓笑消销校效肖孝萧宵曉銷蕭',
    xie:'蟹写鞋谢些协卸斜泄邪胁攜寫謝協', xin:'新心辛信欣鑫芯薪', xing:'星行型形兴醒杏姓幸性猩腥興',
    xue:'雪学穴血靴學薛', ya:'呀雅压芽鸭牙亚', yang:'洋样羊阳扬养杨氧仰痒樣陽揚養楊',
    yi:'翼意易宜依亿义藝議仪逸衣', you:'油有游优友右又尤由悠柚邮幼诱猶優郵',
    yu:'鱼于余雨与愈玉遇预宇语欲域渔芋育娱浴御羽瑜豫郁虞魚於餘與預語漁娛', yuan:'元园源圆远院原员缘愿援',
    yun:'云运晕匀韵允孕芸雲運暈韻', za:'杂砸咋雜', zha:'炸渣扎榨闸眨诈乍札铡閘詐', zhang:'张掌涨章仗丈帐',
    zhao:'照招找赵兆罩召着趙', zhen:'真针胗珍镇阵枕贞震帧針鎮陣', zheng:'蒸正争整证征政挣郑睁症铮爭證鄭',
    zhi:'芝汁治支之知纸只制至止指值直志质置智织职植致执脂枝址肢誌紙隻製質織職執旨', zhong:'中钟终重众种忠仲肿衷鐘終眾種腫',
    zhou:'洲州周舟粥轴皱咒宙週軸', zhu:'猪朱主住煮竹柱珠助注驻著祝诸豬駐諸', zhuang:'装庄状撞壮桩妆裝莊狀壯',
    zi:'子紫自字资仔籽姿咨梓渍資', zong:'宗总棕踪纵粽综總蹤縱', zuo:'左做坐作座昨佐'
  };
  var table = Object.create(null);
  Object.keys(sounds).forEach(function (sound) {
    sounds[sound].split('').forEach(function (ch) { table[ch] = sound; });
  });

  // Keep syllable boundaries. One accent change is weaker evidence than
  // two words with the same syllables, even when the spelling is similar.
  function soften(v) {
    return v.replace(/^([zcs])h/,'$1').replace(/^n/,'l').replace(/([aei])ng$/,'$1n');
  }
  function keys(s) {
    var hard = s.split('').map(function (ch) { return table[ch] || ch; });
    return {hard:hard, soft:hard.map(soften), pinyin:hard.join('')};
  }
  var aliases = {
    '云吞汤':'馄饨汤|混沌汤|馄饨', '蛋花汤':'鸡蛋花汤', '炸鸡翅':'鸡翅|鸡翼', '炸鸡肾':'鸡胗|炸鸡胗',
    '炸带子':'扇贝', '蟹柳':'蟹棒', '芝士条':'芝士棒', '芝士薯条':'起司薯条|奶酪薯条',
    '芝士牛肉卷':'牛肉卷|芝士牛排卷', '鸡块':'鸡肉块|炸鸡块',
    '鸡串':'鸡肉串', '蒸饺':'水饺', '水饺':'蒸饺', '煎饺':'锅贴', '辣鸡翅':'辣翅',
    '蒜蓉鸡翅':'蒜香鸡翅', '烧烤鸡翅':'烤翅', '蜜糖鸡翅':'蜜汁鸡翅', '甜酸鸡':'酸甜鸡',
    '芝士汉堡':'芝士堡', '冰淇淋':'冰激凌', '宫保鸡':'宫保鸡丁', '陈皮鸡':'橙鸡|橙皮鸡',
    '可口可乐':'可乐', '瓶装百事':'百事|百事可乐', '冰红茶':'冰茶', '星洲米粉':'新加坡米粉',
    '蒜蓉牛油青口':'蒜蓉青口', '豆豉青口':'豉汁青口', '加拿大干姜汽水':'干姜汽水|加拿大干姜'
  };
  function create(menu) {
    var rows = [];
    menu.forEach(function (cat) {
      cat.items.forEach(function (dish,i) {
        var id = cat.id + ':' + i, seen = Object.create(null);
        function add(name,cap,partial) {
          if (seen[name] || !/^[\u3400-\u9fff]{2,15}$/.test(name)) return;
          seen[name] = true;
          rows.push({id:id, name:name, keys:keys(name), cap:cap, partial:partial});
        }
        function alias(s) { add(s,0.88,false); }
        // The caller may already have extracted "儿童餐". Index the food
        // separately at a lower score so it can filter on that group.
        // Ignore value meals and never apply the printed count as quantity.
        if (cat.id === 'kids') {
          var child = /^儿童餐\s*\d+\s*(.+)$/.exec(dish.zh);
          if (child) {
            var food = child[1].trim();
            var forms = [food];
            if (aliases[food]) forms = forms.concat(aliases[food].split('|'));
            if (/^炸/.test(food)) forms.push(food.slice(1));
            forms.forEach(function (part) {
              add(part,0.82,false);
              alias('儿童餐'+part); alias('儿童'+part); alias(part+'儿童餐');
            });
          }
          return;
        }
        // Protein-switching lunch rows need the register's exact parser.
        if (/：|（加）/.test(dish.zh)) return;
        dish.zh.split('/').forEach(function (raw) {
          var name = raw.replace(/（.*?）/g,'').trim();
          var base = name.replace(/特惠餐盒$|午餐$/,'');
          add(name,1,base===name && cat.id !== 'steak');
          if (name !== base) alias(base);
          if (aliases[base]) aliases[base].split('|').forEach(alias);
          if (/芥兰/.test(base)) {
            alias(base.replace('芥兰','盖兰'));
            alias(base.replace('芥兰','西兰花'));
          }
          if (/左宗/.test(base)) alias(base.replace('左宗','左宗棠'));
          if (/鸡|牛|虾/.test(base)) alias(base.replace(/鸡(?!肉|翅|肾|米|柳|块)|牛(?!肉|油)|虾(?!仁|串)/,
            function (c) { return c + (c === '虾' ? '仁' : '肉'); }));
          if (/肉|虾仁|色柠/.test(base)) alias(base.replace(/肉|仁|色/,''));
          if (/^(?:鸡|牛|虾|杂菜|叉烧|本楼|净)/.test(base) && /(?:捞面|芙蓉蛋|米粉|炒面|炒饭)$/.test(base)) {
            var short = base.replace(/^杂菜/,'菜').replace(/^叉烧/,'叉');
            alias(short); alias(short.slice(0,-1));
          }
        });
      });
    });

    function rank(text) {
      if (typeof text !== 'string' || text.length > 48) return [];
      var s = text.toLowerCase().replace(/[ \t　]/g,'');
      var latin = /^[a-z]{5,40}$/.test(s);
      if (!latin && (!/^[\u3400-\u9fff]{2,15}$/.test(s) ||
          /[不没沒免忌换換改取消少多别別删刪去减減退盐鹽份]|加(?!拿|坡)|[无無](?!骨)|过敏|過敏|胡椒|茄酱|茄醬|辣酱|酱油|另放/.test(s) ||
          /[一二两兩五六七八九十零]|三(?!样|樣)|四(?!季|川)/.test(s) ||
          /^(?:芝士|起司|辣椒|汽水|司机|好的|谢谢|什么|是的|是啊|支持|知识|只是|试试|机器|机器码)$/.test(s))) return [];
      var q = keys(s), best = Object.create(null), order = [], strongest = 0;
      function offer(row,score) {
        score = Math.min(score,row.cap);
        if (!best[row.id]) order.push(row.id);
        best[row.id] = Math.max(score,best[row.id] || 0);
        strongest = Math.max(strongest,score);
      }
      rows.forEach(function (row) {
        var k = row.keys, length = k.hard.length;
        if (latin) {
          if (s === k.pinyin) offer(row,0.88);
          return;
        }
        // A single local stutter may repeat one syllable of a whole dish.
        // Never delete an arbitrary syllable or repeat a quantity.
        if (s.length === length + 1) {
          var at = 1;
          while (at < s.length && q.hard[at] !== q.hard[at-1]) at++;
          if (at === s.length) return;
          for (var j=0; j<length; j++) if (k.hard[j] !== q.hard[j < at ? j : j+1]) return;
          offer(row,0.81);
          return;
        }
        if (s.length > length || s.length < length && !row.partial) return;
        var off = s.length === length ? 0 : length - s.length;
        function scoreAt(start) {
          var near = 0;
          for (var i=0; i<s.length; i++) {
            // 圈 also reads juàn. Limit this alternate reading to the end
            // of a whole roll name, never to arbitrary juan/quan syllables.
            if (!off && i === length-1 && row.name.charAt(i) === '卷' && s.charAt(i) === '圈') {
              near++;
              continue;
            }
            if (k.soft[start+i] !== q.soft[i]) return;
            if (k.hard[start+i] !== q.hard[i]) near++;
          }
          if (near > 1) return;
          if (off) {
            if (!near) offer(row,start ? 0.73 : 0.76);
          } else offer(row,near ? 0.84 : s === row.name ? 1 : 0.97);
        }
        scoreAt(0);
        if (off) scoreAt(off);
      });
      return order.filter(function (id) {
        return strongest < 0.8 || best[id] >= 0.8;
      }).map(function (id) { return {id:id,score:best[id]}; })
        .sort(function (a,b) { return b.score-a.score; });
    }
    return {rank:rank};
  }
  var api = {create:create};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else window.WcwFuzzyZh = api;
})();
