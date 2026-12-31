import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import zh from '../../fuzzy-zh.js';

const read = file => readFileSync(new URL('../../' + file,import.meta.url),'utf8');
const raw = read('index.html').match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1];
const menu = JSON.parse(raw);
const {rank} = zh.create(menu);
const ids = text => rank(text).map(r => r.id);

test('Mandarin transcription errors keep matching categories and never commit an item', () => {
  for (const [name,want] of [
    ['介兰鸡',['ck:0','combo:0','meal:0']],['雞老麵',['lm:3','meal:2']],
    ['左中机',['ck:10','combo:3','chef:8']],['积翅',['wings:0','platter:0','kids:0']],
    ['虾抄饭',['fr:5']],['宫爆机',['ck:6']],['混沌汤',['soup:0']],
    ['支士薯条',['app:8']],['鼠跳',['app:7']],['支士条',['app:12']],
    ['真虾',['app:14','app:19']],['鸡抄',['fr:3','cm:1']],
    ['雪必',['drink:1']],['藍寧萌水',['drink:8']],['冰棋林',['ice:0']],
    ['小瞎串',['app:9']],['排古尾',['combo:8','platter:4']],
    ['虾仁抄饭',['fr:5']],['星州米粉',['mf:5']],['橙皮机',['chef:6']],
    ['雞老老面',['lm:3','meal:2']],['芝士鼠鼠跳',['app:8']]
  ]) {
    const r = rank(name);
    assert.deepEqual(r.map(x=>x.id).sort(),want.sort(),name);
    r.forEach((hit,i) => {
      assert.deepEqual(Object.keys(hit).sort(),['id','score']);
      assert.ok(hit.score >= 0.7 && hit.score <= 1 && (!i || hit.score <= r[i-1].score),name);
    });
  }
});

test('rolls, dumpling counts and rice with gravy keep their own menu rows', () => {
  for (const [text,want] of [
    ['芝士牛肉圈',['app:4']],['虾圈',['app:3']],['春圈',['app:0']],
    ['水矫',['app:17','app:20']],['煎矯',['app:18','app:21']],
    ['鸡饭配支',['side:3']],['牛饭配之',['side:5']],['洋葱圈',['app:6']]
  ]) assert.deepEqual(ids(text).sort(),want,text);
  assert.ok(rank('芝士牛肉圈')[0].score < 0.9);
  assert.deepEqual(ids('牛肉圈不要'),[]);
});

test('kids meal hints survive a parsed group without inventing a portion or value box', () => {
  for (const [text,id] of [
    ['积翅','kids:0'],['鸡快','kids:1'],['炸袋子','kids:2'],['鸡留','kids:3'],['炸瞎','kids:4']
  ]) {
    assert.ok(ids(text).includes(id),text);
    assert.deepEqual(ids('儿童餐'+text),[id],text);
  }
  assert.deepEqual(ids('鸡快'),['platter:6','kids:1']);
  assert.deepEqual(ids('儿童餐鸡肉快'),['kids:1']);
  for (const text of ['儿童餐5鸡快','儿童餐二鸡翅','儿童','儿童餐','鸡快另加薯条','超值一号']) {
    assert.deepEqual(rank(text),[],text);
  }
});

test('whole homophones rank above accents, stutters and partial names', () => {
  const score = text => rank(text).find(hit=>hit.id==='ck:0').score;
  assert.ok(score('芥兰鸡') > score('介蓝机'));
  assert.ok(score('介蓝机') >= 0.9);
  assert.ok(score('介南机') < 0.9);
  assert.ok(score('介介蓝机') < 0.9);
  assert.ok(score('介蓝') < score('介南机'));
  assert.ok(ids('介蓝').includes('sea:0'));
  assert.ok(ids('介蓝').includes('beef:0'));
  assert.deepEqual(ids('棒棒鸡'),['ck:12']);
});

test('complete pinyin can suggest an item without treating English fragments as menu syllables', () => {
  for (const [name,id] of [['JiE Lan Ji','ck:0'],['gailanji','ck:0'],['gongbaoji','ck:6'],
    ['ji chao fan','fr:3'],['zhi shi shu tiao','app:8'],['shutiao','app:7']]) {
    assert.ok(ids(name).includes(id),name);
    assert.ok(rank(name).every(x=>x.score < 0.9));
  }
  for (const text of ['gong b','plate','please','lo mein','ice tea','chicken','roll','no salt']) {
    assert.deepEqual(rank(text),[],text);
  }
});

test('never strip a number, a modifier or a correction to manufacture a match', () => {
  for (const text of [null,42,'','机','虾','三份虾抄饭','8积翅','两个真虾','一份','虾米份',
    '不要介兰鸡','取消鸡老面','机抄饭改大','别加辣','少放盐','加支士薯条','去冰','鸡老面加番茄酱',
    '过敏','花生过敏','无糖可乐','番茄酱','盐和胡椒','盐','酱油','汽水','胡椒','芝士','加番茄酱',
    '鸡捞和虾卷','鸡老面，虾抄饭','鸡老面\n虾抄饭','这个多少钱','谢谢','已经付钱了','你好',
    '完全无关的话','司机','支持','知识','hello','__proto__','虾'.repeat(200)]) {
    assert.deepEqual(rank(text),[],String(text));
  }
  assert.deepEqual(ids('四川机'),['ck:4']);
  assert.deepEqual(ids('无古排古'),[]);
  assert.deepEqual(ids('无骨排古'),['platter:14']);
});

test('index is generated from the current menu, preserves duplicate IDs and works in the browser', () => {
  const pre = JSON.stringify(menu);
  for (const c of menu) {
    if (c.id==='kids') continue;
    c.items.forEach((d,i) => {
      if (/：|（加）/.test(d.zh)) return;
      d.zh.split('/').map(n=>n.replace(/（.*?）/g,'').trim()).filter(n=>/^[一-龥]{2,15}$/.test(n))
        .forEach(n=>assert.ok(ids(n).includes(c.id+':'+i),n));
    });
  }
  assert.equal(JSON.stringify(menu),pre);
  const window = {};
  runInNewContext(read('fuzzy-zh.js'),{window});
  const alt = window.WcwFuzzyZh.create([{id:'today',items:[{zh:'芥兰鸡'},{zh:'虾炒饭'},{zh:'虾炒饭'}]}]);
  assert.deepEqual(Array.from(alt.rank('虾抄饭'),a=>a.id),['today:1','today:2']);
  assert.equal(alt.rank('鸡老面').length,0);
});
