import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {runInNewContext} from 'node:vm';
import local from '../../local-order.js';
import order from '../../order-engine.js';

const read = name => readFileSync(new URL('../../' + name, import.meta.url), 'utf8');
const menu = JSON.parse(read('index.html').match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);
// The preview and the ticket both use the same note reader and buttons.
const till = read('till.js');
const editor = till.slice(till.indexOf('  function canTranslate('), till.indexOf('  function fitTicket('));
const {noteParts,seasonedNote,toggleSelection,seasoningButtons} = runInNewContext(
  editor + '\n({noteParts,seasonedNote,toggleSelection,seasoningButtons})');
const zh = ['盐','胡椒','番茄酱'];
const en = ['Salt','Pepper','Ketchup'];

test('all spoken condiment orders light the correct buttons and permit one-tap removal', () => {
  for (const sequence of ['0','1','2','01','10','02','20','12','21','012','021','102','120','201','210']) {
    const ids = Array.from(sequence,Number);
    const names = ids.map(i => zh[i]);
    const text = '五只鸡翅加' + names.join('');
    const parsed = local.parse(menu,[],text);
    assert.deepEqual(parsed.unmatched,[],text);
    const [line] = order.apply(menu,[],parsed.actions).lines;
    assert.equal(line.n,5);
    const parts = noteParts(line.note);
    assert.deepEqual(Array.from(parts.selected),names,text);
    const buttons = seasoningButtons(0,parts.selected);
    for (let i = 0; i < zh.length; i++) {
      assert.ok(buttons.includes('data-season="' + i + '" data-line="0" aria-pressed="' + ids.includes(i) + '"'));
    }
    assert.equal(toggleSelection(parts,ids[0]),true);
    const rest = ids.slice(1).sort();
    assert.equal(seasonedNote(parts.source,parts.selected),rest.length ?
      rest.map(i=>zh[i]).join('、') + ' / ' + rest.map(i=>en[i]).join(', ') : '');
  }
});

test('the original free text survives toggles, including a separate instruction', () => {
  for (const [note,source] of [
    ['少油；番茄酱、胡椒 / Ketchup, Pepper','少油'],
    ['少盐；番茄酱、胡椒 / Less Salt; Ketchup, Pepper','少盐 / Less Salt'],
    ['不要葱；番茄酱、胡椒 / No onions; ketchup, pepper','不要葱 / No onions']
  ]) {
    const parts = noteParts(note);
    assert.equal(parts.source,source);
    assert.equal(toggleSelection(parts,1),true);
    assert.equal(toggleSelection(parts,2),true);
    assert.equal(seasonedNote(parts.source,parts.selected),source);
    if (source.includes('少盐')) assert.equal(toggleSelection(parts,0),false);
  }
});

test('mismatches, repetition, scoped modifiers, conflicts and allergy notes remain untouched', () => {
  for (const original of [
    '盐、胡椒 / Pepper, Salt','盐、盐 / Salt, Salt','胡椒 / Pepper, Salt',
    '少盐 / Less Salt','不要盐、胡椒 / No Salt, Pepper','盐、番茄酱另放 / Salt, Ketchup on the Side',
    '少油、番茄酱 / Less Oil, Ketchup','不要盐；盐 / No Salt; Salt',
    '不要；盐 / No; Salt','过敏；胡椒 / Allergic to; Pepper','盐过敏 / Salt allergy'
  ]) {
    const parts = noteParts(original);
    assert.equal(parts.selected.length,0,original);
    assert.equal(seasonedNote(parts.source,parts.selected),original);
    if (/过敏|不要；|不要盐；/.test(original)) assert.equal(toggleSelection(parts,0),false,original);
  }
});
