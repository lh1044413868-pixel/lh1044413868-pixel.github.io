import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeTurns, phoneTranscript } from '../speakers.mjs';

function message(turns) {
  return {status:'completed',output:[{type:'reasoning'}, {type:'message',content:[
    {type:'output_text',text:JSON.stringify({turns})}
  ]}]};
}

test('only ordered turn text and coarse roles leave phone transcription', () => {
  const turns = [{role:'customer',text:'Two rolls.'},{role:'staff',text:'两个卷？'},
    {role:'unknown',text:'嗯'},{role:'background',text:'等一下'}];
  const data = message(turns.map(t => ({...t, name:'ignore', qty:99, price:70})));
  assert.deepEqual(decodeTurns(data), {text:turns.map(t => t.text).join('\n'),turns});
  for (const invalid of [null, {}, [], [null], [{text:'food',role:'other'}], [{role:'staff',text:' '}],
    [{role:'staff',text:'a'.repeat(8001)}], Array(41).fill(turns[0])]) {
    assert.equal(decodeTurns(message(invalid)),null);
  }
  assert.equal(decodeTurns({...data,status:'incomplete'}),null);
});

test('only supported small WAV clips use the optional acoustic model without storing references',async t => {
  const bytes = new Uint8Array(32044);
  bytes.set(new TextEncoder().encode('RIFF    WAVE'));
  const clip = new Blob([bytes],{type:'audio/wav'});
  let n = 0;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    n++;
    assert.equal(url,'https://api.openai.com/v1/responses');
    const body = JSON.parse(init.body);
    assert.equal(body.store,false);
    assert.equal(body.input.length,1);
    assert.equal(body.input[0].content[0].type,'input_audio');
    assert.match(body.input[0].content[0].audio_url,/^data:audio\/wav;base64,UklGR/);
    return Response.json(message([{role:'unknown',text:'五只鸡翅'}]));
  });
  for (const bad of [new Blob([bytes],{type:'audio/mp4'}),new Blob([new Uint8Array(100)],{type:'audio/wav'}),
    new Blob([bytes,new Uint8Array(768000)],{type:'audio/wav'})]) assert.equal(await phoneTranscript('dummy',bad),null);
  assert.equal(n,0);
  assert.equal((await phoneTranscript('dummy',clip)).text,'五只鸡翅');
  assert.equal(n,1);
});
