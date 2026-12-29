import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import limits from '../../voice-limits.js';

const code = readFileSync(new URL('../../recorder.js', import.meta.url),'utf8');
async function start(legacy = false) {
  const win = new EventTarget();
  win.document = new EventTarget();
  win.WcwVoiceLimits = limits;
  const timers = new Map(), saved = [];
  let stopped = 0, processor, recorder;
  const stream = {getTracks:()=>[{stop(){ stopped++; }}]};
  win.navigator = {mediaDevices:{getUserMedia:async()=>stream}};
  if (legacy) {
    win.webkitAudioContext = class {
      sampleRate = 44100;
      createMediaStreamSource() { return {connect(){}, disconnect(){}}; }
      createScriptProcessor() { return processor = {connect(){}, disconnect(){}}; }
      close() {}
    };
  } else {
    win.MediaRecorder = class {
      static isTypeSupported(type) {return type.startsWith('audio/webm');}
      constructor() {recorder = this;}
      start() {this.state = 'recording';}
      stop() {this.state = 'inactive';}
    };
  }
  runInNewContext(code, {window:win, Blob, setTimeout(fn,ms){timers.set(ms,fn);return ms;},
    clearTimeout(id){timers.delete(id);}});
  const controls = win.WcwRecorder.start({
    onReady(){}, onError(reason){assert.fail(reason);}, onAudio(blob){saved.push(blob);}
  });
  await Promise.resolve();
  return {timers, controls, saved, processor, recorder, stopped:()=>stopped};
}

test('the native recorder stays open beyond 35 seconds, then automatically submits one recording at five minutes', async () => {
  const r = await start();
  assert.deepEqual([...r.timers.keys()],[300000]);
  assert.equal(r.recorder.state,'recording');
  r.timers.get(300000)();
  r.recorder.ondataavailable({data:new Blob([new Uint8Array(4000000)],{type:'audio/webm'})});
  r.recorder.onstop();
  assert.equal(r.saved.length,1);
  assert.equal(r.saved[0].size,4000000);
  assert.equal(r.stopped(),1);
});

test('legacy Safari captures the last samples of a full five-minute WAV within the upload budget', async () => {
  const r = await start(true);
  const second = new Float32Array(44100);
  for (let i=0; i<300; i++) {
    assert.equal(r.saved.length,0);
    if (i===299) second.fill(.5);
    r.processor.onaudioprocess({inputBuffer:{getChannelData:()=>second}});
  }
  assert.equal(r.saved.length,1);
  assert.equal(r.stopped(),1);
  assert.equal(r.saved[0].size,9600044);
  assert.ok(r.saved[0].size < limits.audioBytes);
  const tail = Buffer.from(await r.saved[0].slice(-2).arrayBuffer());
  assert.equal(tail.readInt16LE(),16384);
});

test('cancelling long audio still releases the microphone and never delivers a recording', async () => {
  const r = await start();
  r.recorder.ondataavailable({data:new Blob([new Uint8Array(4000000)])});
  r.controls.cancel();
  assert.equal(r.stopped(),1);
  assert.equal(r.timers.size,0);
  assert.deepEqual(r.saved,[]);
});
