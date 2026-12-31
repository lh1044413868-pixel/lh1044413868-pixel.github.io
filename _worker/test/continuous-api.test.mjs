import assert from 'node:assert/strict';
import { randomInt } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { Miniflare, convertV4MiniflareOptions } = require('miniflare');
const { buildSync } = require('esbuild');
const config = JSON.parse(readFileSync(new URL('../wrangler.jsonc',import.meta.url),'utf8'));
const script = buildSync({
  entryPoints:[fileURLToPath(new URL('../index.mjs',import.meta.url))],
  write:false, bundle:true, platform:'neutral', format:'esm',
  loader:{'.html':'text'}, external:['cloudflare:*','node:*']
}).outputFiles[0].text;

function recording(flag='1',type='audio/webm') {
  const form = new FormData();
  form.set('audio',new File(['test'],'order.webm',{type}));
  form.set('transcribeOnly',flag);
  return form;
}

test('both steps use the authenticated order route and validate the current draft before upstream calls', async t => {
  const password = '0' + randomInt(100,1000);
  const raw = 'three five with cheese, salt pepper cajun';
  const calls = [];
  const inputs = [];
  const options = {
    name:'local-continuous', host:'127.0.0.1', cf:false, enableDevRegistry:false,
    modules:true, script, compatibilityDate:config.compatibility_date,
    compatibilityFlags:config.compatibility_flags || [],
    bindings:{STAFF_PIN:password,OPENAI_API_KEY:'test'},
    durableObjects:{STAFF:{className:'Staff',useSQLite:true}},
    async outboundService(req) {
      const path = new URL(req.url).pathname;
      calls.push(path);
      if (path === '/v1/audio/transcriptions') return Response.json({text:raw});
      const params = await req.json();
      const input = JSON.parse(params.input);
      inputs.push(input);
      if (input.parts) {
        assert.equal(params.store,false);
        assert.equal(params.text.format.name,'review_menu');
        assert.match(params.instructions,/小虾串/);
        const rows = [
          {i:2,actions:[],unmatched:['介兰鸡'],ideas:['ck:0','combo:0','ck:0']},
          {i:0,actions:[{op:'add',id:'app:8',target:-1,qty:2,opt:1,source:'two cheese fries',spoken:'large',zh:'',en:'',price:1}],unmatched:[],ideas:[]}
        ];
        const text = JSON.stringify({rows});
        return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]});
      }
      const action = {op:'update',id:'',target:input.focus === 1 ? 1 : 0,qty:0,opt:1,spoken:'大',zh:'',en:''};
      const text = JSON.stringify({actions:[action],unmatched:[]});
      return Response.json({status:'completed',output:[{type:'message',content:[{type:'output_text',text}]}]});
    }
  };
  const worker = new Miniflare(convertV4MiniflareOptions ? convertV4MiniflareOptions(options) : options);
  t.after(()=>worker.dispose());
  let token;
  async function call(body,route='order') {
    const headers = {Origin:'https://lh1044413868-pixel.github.io'};
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body instanceof FormData) {
      const payload = new Response(body);
      headers['Content-Type'] = payload.headers.get('Content-Type');
      body = new Uint8Array(await payload.arrayBuffer());
    } else {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(body);
    }
    return worker.dispatchFetch('https://worker.local/api/' + route,{method:'POST',headers,body,duplex:'half'});
  }
  const chicken = {id:'ck:0',zh:'芥兰鸡',en:'Chicken w. Broccoli',opt:'',n:2,note:'少盐 / Less Salt',pending:true};
  const combo = {...chicken,id:'combo:0',opt:'套餐 Combo',pending:false,note:''};
  const text = '那个改大的';
  const draft = {text,lines:[combo,{...chicken,price:1234,private:'do not send'}],focus:1};
  assert.equal((await call(recording())).status,401);
  assert.equal((await call(draft)).status,401);
  token = (await (await call({password},'login')).json()).token;
  assert.ok(token);

  const duplicate = recording();
  duplicate.append('transcribeOnly','1');
  for (const form of [duplicate,recording('true'),recording(new File(['1'],'flag.txt'))]) {
    assert.equal((await call(form)).status,400);
  }
  assert.equal((await call(recording('1','text/plain'))).status,415);
  assert.equal((await call({...draft,transcribeOnly:'1'})).status,400);
  for (const focus of [-2,2,0.5,'1',null,true]) {
    assert.equal((await call({...draft,focus})).status,400);
  }
  for (const line of [
    {...chicken,id:'ck:999'}, {...chicken,id:'drink:0'}, {...chicken,id:undefined},
    {...chicken,opt:'小 Pt'}, {...chicken,pending:'true'}, {...combo,id:'ck:0'},
    {id:'drink:0',zh:'可口可乐',en:'Coke',n:1,opt:'',note:'',pending:true}
  ]) assert.equal((await call({text,lines:[line]})).status,400);
  assert.deepEqual(calls,[]);

  const transcript = await call(recording());
  assert.equal(transcript.status,200);
  assert.match(transcript.headers.get('cache-control'),/no-store/);
  assert.deepEqual(await transcript.json(),{text:raw});
  assert.deepEqual(calls,['/v1/audio/transcriptions']);
  const result = await call(draft);
  assert.equal(result.status,200);
  assert.deepEqual((await result.json()).actions,[{op:'update',id:'',target:1,qty:0,opt:1,zh:'',en:''}]);
  assert.deepEqual(inputs,[{text,focus:1,lines:[{target:0,...combo},{target:1,...chicken}]}]);
  assert.deepEqual(calls,['/v1/audio/transcriptions','/v1/responses']);

  const soup = {zh:'云吞汤',en:'Wonton Soup',opt:'',n:1,note:'',pending:true};
  assert.equal((await call({text,focus:-1,lines:[soup]})).status,200);
  assert.equal(inputs[1].lines[0].id,'soup:0');
  assert.equal(inputs[1].focus,-1);
  const sentence = {text:'two cheese fries',role:'customer',uncertain:false,chatter:false};
  const review = {lines:draft.lines,focus:1,reviewParts:[
    {...sentence,hints:['app:8'],price:5},
    {...sentence,role:'background',text:'must not send'},
    {...sentence,text:'介兰鸡',hints:['ck:0']},
    {...sentence,text:'another dish'}
  ]};
  for (const body of [
    {...review,translate:'abc'},{...review,text:'abc'},{...review,focus:2},
    ...[[],[{}],[{...sentence,role:'system'}],[{...sentence,hints:['app:99']}],
      [{...sentence,text:'x'.repeat(8001)}],Array(62).fill(sentence)].map(reviewParts=>({reviewParts}))
  ]) assert.equal((await call(body)).status,400);
  assert.equal(calls.length,3);
  const checked = await call(review);
  assert.equal(checked.status,200);
  assert.deepEqual((await checked.json()).rows,[
    {actions:[{op:'add',target:-1,id:'app:8',qty:2,opt:-1,zh:'',en:''}],unmatched:[],ideas:[]},
    {actions:[],unmatched:[],ideas:[]},
    {actions:[],unmatched:['介兰鸡'],ideas:['ck:0','combo:0']},
    {actions:[],unmatched:['another dish'],ideas:[]}
  ]);
  assert.deepEqual(inputs[2].parts.map(p=>p.i),[0,2,3]);
  assert.doesNotMatch(JSON.stringify(inputs[2]),/must not send|do not send|price/);
  assert.equal(inputs[2].lines[1].pending,true);
  assert.equal((await call({},'logout')).status,200);
  assert.equal((await call(review)).status,401);
  assert.equal((await call(recording())).status,401);
  assert.equal((await call(draft)).status,401);
  assert.equal(calls.length,4);
});
