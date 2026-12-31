import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {reviewOrder} from '../ai.mjs';

const html = readFileSync(new URL('../../index.html',import.meta.url),'utf8');
const menu = JSON.parse(html.match(/<script id="menu"[^>]*>([\s\S]+?)<\/script>/)[1]);

test('context decisions share a single menu request and must be traceable to a safe quoted dish', async t => {
  const entries = [
    ['介兰鸡套餐','combo:0'],['虾抄饭','fr:5'],['不要虾抄饭','fr:5'],
    ['两份虾抄饭','fr:5'],['chiz frize','app:8'],['鸡老面','lm:3'],
    ['芝士牛肉圈','app:4'],['蓝色柠蒙水','drink:8'],['虾抄饭','fr:5'],
    ['虾抄饭','fr:5'],['虾抄饭','fr:5'],['虾抄饭','fr:5']
  ];
  const parts = entries.map(([text,id],i)=>({i,text,role:i===4?'staff':'customer',hints:[id]}));
  const rows = entries.map(([text,id],i)=>({
    i, named:true, actions:[{op:'add',id,source:text,target:-1,qty:1,opt:0,spoken:'',zh:'',en:''}],
    unmatched:[],ideas:[]
  }));
  rows[5].named = false;
  rows[6].actions[0].id = 'app:9';
  rows[7].ideas = ['drink:8'];
  rows[8].actions[0].source = '鸡捞面';
  rows[9].unmatched = ['虾抄饭'];
  Object.assign(rows[10].actions[0],{zh:'不辣',en:'not spicy'});
  rows[11].actions.push({...rows[11].actions[0]});
  let calls = 0;
  t.mock.method(globalThis,'fetch',async (_url,options)=>{
    calls++;
    const body = JSON.parse(options.body), input = JSON.parse(body.input);
    assert.equal(input.parts[0].reading,'芥兰鸡 / Chicken w. Broccoli');
    assert.equal(input.parts[0].text,'介兰鸡套餐');
    assert.equal(input.parts[1].i,1);
    assert.ok(body.text.format.schema.properties.rows.items.required.includes('named'));
    assert.doesNotMatch(body.input,/price|subtotal/);
    return Response.json({status:'completed',output:[{type:'message',content:[
      {type:'output_text',text:JSON.stringify({rows})}
    ]}]});
  });
  const reviewed = await reviewOrder({key:'test',menu,parts});
  assert.equal(calls,1);
  assert.deepEqual(reviewed[0].recognized,{id:'combo:0',qty:1});
  assert.deepEqual(reviewed[1].recognized,{id:'fr:5',qty:1});
  assert.equal(reviewed[1].actions[0].opt,-1);
  for (const row of reviewed.slice(2)) assert.equal(row.recognized,undefined);
});
