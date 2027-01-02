import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import limits from '../../voice-limits.js';

const source = readFileSync(new URL('../../recorder.js', import.meta.url), 'utf8');
const noiseSource = readFileSync(new URL('../../voice-noise.js', import.meta.url), 'utf8');

async function start({ legacy = false, wait = false, ext = 'webm', preferPcm, audio = 'webkit' } = {}) {
  const win = new EventTarget();
  win.document = new EventTarget();
  win.WcwVoiceLimits = limits;
  const timers = new Map(), files = [], events = [], encoders = [];
  const track = { stopped: 0, stop() { this.stopped++; } };
  const stream = { getTracks: () => [track] };
  let timer = 0, processor, grant, contexts = 0;
  win.webkitAudioContext = class {
    sampleRate = 44100;
    state = 'running';
    constructor() { contexts++; }
    createMediaStreamSource(input) {
      assert.equal(input, stream);
      return { connect() {}, disconnect() {} };
    }
    createScriptProcessor() { return processor = { connect() {}, disconnect() {} }; }
    close() {}
  };
  if (audio !== 'webkit') {
    if (audio === 'standard') win.AudioContext = win.webkitAudioContext;
    if (audio === 'unavailable') win.AudioContext = class { constructor() { throw new Error('unavailable'); } };
    delete win.webkitAudioContext;
  }
  if (legacy) {
    win.navigator = { webkitGetUserMedia(constraints, success) {
      assert.equal(this, win.navigator);
      assert.equal(constraints.audio, true);
      grant = () => success(stream);
      if (!wait) grant();
    } };
  } else {
    win.navigator = { mediaDevices: { getUserMedia: async () => stream } };
    win.MediaRecorder = class {
      static isTypeSupported(mime) { return mime.startsWith('audio/' + ext); }
      constructor(input) { assert.equal(input, stream); encoders.push(this); }
      start(...args) {
        assert.equal(args.length, 0, 'full recordings must not use a timeslice');
        this.state = 'recording';
      }
      stop() { this.state = 'inactive'; }
      emit(text) { this.ondataavailable({ data: new Blob([text], { type: 'audio/' + ext }) }); }
    };
  }
  runInNewContext(noiseSource, {window:win});
  runInNewContext(source, {
    window: win, Blob,
    setTimeout(fn, ms) { timers.set(++timer, { fn, ms }); return timer; },
    clearTimeout(key) { timers.delete(key); }
  });
  const control = win.WcwRecorder.start({
    preferPcm,
    onReady() { events.push('ready'); },
    onAudio(blob, name, warning) { events.push('audio'); files.push({ blob, name, warning, args: arguments.length }); },
    onError(message) { events.push('error ' + message); }
  });
  await Promise.resolve();
  function feed(seconds, value) {
    const n = Math.round(44100 * seconds);
    const input = new Float32Array(4096).fill(value);
    for (let i = 0; i < n; i += input.length) {
      const data = input.subarray(0, Math.min(n - i, input.length));
      processor.onaudioprocess({ inputBuffer: { getChannelData: () => data } });
    }
  }
  function fire(ms) {
    const item = [...timers].find(([, t]) => t.ms === ms);
    assert.ok(item, 'expected timeout at ' + ms);
    timers.delete(item[0]);
    item[1].fn();
  }
  return { win, track, grant, contexts, control, timers, files, events, encoders, native: encoders[0], feed, fire };
}

test('legacy iPad keeps a long pause, the quiet onset and the last words in one untrimmed WAV', async () => {
  const r = await start({ legacy: true });
  assert.equal(r.control.cut, undefined);
  assert.equal(r.contexts, 1);
  r.feed(.5, .002);
  r.feed(24, 0);
  r.feed(.5, -.25);
  assert.deepEqual(r.events, ['ready']);
  r.control.stop();
  r.control.stop();
  r.win.dispatchEvent(new Event('pagehide'));
  assert.deepEqual(r.events, ['ready', 'audio']);
  assert.equal(r.track.stopped, 1);
  assert.equal(r.timers.size, 0);
  const { blob, name } = r.files[0];
  assert.equal(r.files[0].args, 2);
  assert.equal(name, 'order.wav');
  assert.equal(blob.type, 'audio/wav');
  const wav = Buffer.from(await blob.arrayBuffer());
  assert.equal(wav.readUInt32LE(40), 25 * 16000 * 2);
  assert.equal(wav.readInt16LE(44), 66);
  assert.equal(wav.readInt16LE(44 + 21 * 16000 * 2), 0);
  assert.equal(wav.readInt16LE(wav.length - 2), -8192);
});

test('legacy microphone interruption submits the captured PCM once, with no empty file on an early failure', async () => {
  for (const cause of ['hidden', 'track', 'pagehide']) {
    const r = await start({ legacy: true });
    r.feed(.5, .1);
    if (cause === 'hidden') {
      r.win.document.hidden = true;
      r.win.document.dispatchEvent(new Event('visibilitychange'));
    } else if (cause === 'track') r.track.onended();
    else r.win.dispatchEvent(new Event('pagehide'));
    r.control.stop();
    assert.deepEqual(r.events, ['ready', 'audio']);
    assert.equal(r.files[0].blob.size, 44 + 16000);
    assert.match(r.files[0].warning, /中断.*核对/);
    assert.equal(r.track.stopped, 1);
    assert.equal(r.timers.size, 0);
  }
  const empty = await start({ legacy: true });
  empty.track.onended();
  assert.match(empty.events[1], /中断/);
  assert.equal(empty.files.length, 0);
});

test('modern WebM and MP4 record once, even if data arrives in pieces and visibility changes while stopping', async () => {
  for (const ext of ['webm', 'mp4']) {
    const r = await start({ ext });
    assert.equal(r.contexts, 0);
    assert.equal(r.encoders.length, 1);
    assert.deepEqual([...r.timers.values()].map(t => t.ms), [300000]);
    r.native.emit('begin');
    assert.equal(r.files.length, 0);
    if (ext === 'mp4') r.fire(300000);
    else r.control.stop();
    r.win.dispatchEvent(new Event('pagehide'));
    r.native.emit('end');
    assert.equal(r.files.length, 0);
    r.native.onstop();
    assert.equal(r.encoders.length, 1);
    assert.equal(r.files[0].name, 'order.' + ext);
    assert.equal(r.files[0].args, 2);
    assert.equal(await r.files[0].blob.text(), 'beginend');
    assert.deepEqual(r.events, ['ready', 'audio']);
    assert.equal(r.track.stopped, 1);
    assert.equal(r.timers.size, 0);
  }
});

test('native track loss, encoder error and spontaneous stop all retain returned audio', async () => {
  for (const cause of ['track', 'error', 'spontaneous', 'timeout']) {
    const r = await start();
    if (cause === 'spontaneous') r.native.state = 'inactive';
    else if (cause === 'error') r.native.onerror();
    else r.track.onended();
    r.native.emit('recorded');
    if (cause === 'timeout') r.fire(10000);
    else r.native.onstop();
    assert.deepEqual(r.events, ['ready', 'audio']);
    assert.equal(await r.files[0].blob.text(), 'recorded');
    assert.match(r.files[0].warning, /中断.*核对/);
    assert.equal(r.track.stopped, 1);
    assert.equal(r.timers.size, 0);
  }
  const empty = await start();
  empty.track.onended();
  empty.fire(10000);
  assert.match(empty.events[1], /中断/);
  assert.equal(empty.files.length, 0);
});

test('cancel suppresses all delivery during PCM capture and while a native stop is pending', async () => {
  const pcm = await start({ legacy: true });
  pcm.feed(.5, .2);
  pcm.control.cancel();
  pcm.control.stop();
  assert.deepEqual(pcm.events, ['ready']);
  assert.equal(pcm.track.stopped, 1);
  const native = await start();
  native.native.emit('recorded');
  native.control.stop();
  const lateData = native.native.ondataavailable, lateStop = native.native.onstop;
  native.control.cancel();
  lateData({ data: new Blob(['discard']) });
  lateStop();
  assert.deepEqual(native.events, ['ready']);
  assert.equal(native.track.stopped, 1);
  assert.equal(native.timers.size, 0);
});

test('a late legacy permission response never starts a timed-out, stopped or cancelled full recording', async () => {
  for (const action of ['timeout', 'stop', 'cancel']) {
    const r = await start({ legacy: true, wait: true });
    if (action === 'timeout') r.fire(10000);
    else r.control[action]();
    r.grant();
    if (action === 'cancel') assert.deepEqual(r.events, []);
    else assert.match(r.events[0], /^error /);
    assert.equal(r.files.length, 0);
    assert.equal(r.track.stopped, 1);
    assert.equal(r.timers.size, 0);
  }
});

test('phone mode can prefer a single PCM file on modern devices, with no pause or duration split', async () => {
  const r = await start({ audio: 'standard', preferPcm: true });
  assert.equal(r.contexts, 1);
  assert.equal(r.encoders.length, 0);
  r.feed(.5, .25);
  r.feed(21, 0);
  r.feed(.5, -.25);
  assert.deepEqual(r.events, ['ready']);
  r.control.stop();
  assert.deepEqual(r.events, ['ready', 'audio']);
  assert.equal(r.files[0].args, 2);
  assert.equal(r.files[0].name, 'order.wav');
  assert.equal(r.files[0].blob.size, 44 + 22 * 32000);
});

test('phone mode falls back to the native encoder if Web Audio is absent or cannot start', async () => {
  for (const audio of ['absent', 'unavailable']) {
    const r = await start({ audio, preferPcm: true });
    assert.equal(r.encoders.length, 1);
    r.control.stop();
    r.native.emit('full file');
    r.native.onstop();
    assert.deepEqual(r.events, ['ready', 'audio']);
    assert.equal(r.files[0].args, 2);
    assert.equal(r.files[0].name, 'order.webm');
  }
});

test('PCM filtering runs once on stop and cannot suppress the original upload on error', async () => {
  for (const legacy of [true,false]) {
    const r=await start({legacy,preferPcm:true});
    let calls=0, size=0;
    r.win.WcwNoise=samples=>{
      calls++;
      size=samples.length;
      if (legacy) throw new Error('filter unavailable');
      samples[0]=123;
    };
    r.feed(2,.25);
    r.feed(2,0);
    r.feed(2,-.25);
    assert.equal(calls,0);
    r.control.stop();
    assert.equal(calls,1);
    assert.equal(size,96000);
    assert.equal(r.files.length,1);
    const wav=Buffer.from(await r.files[0].blob.arrayBuffer());
    assert.equal(wav.readUInt32LE(40),192000);
    assert.equal(wav.readInt16LE(44),legacy ? 8192 : 123);
    assert.equal(wav.readInt16LE(wav.length-2),-8192);
  }
});

test('steady room noise is reduced without shifting voiced passages or trimming the tail', () => {
  const win={};
  runInNewContext(noiseSource,{window:win});
  let seed=11;
  const samples=Int16Array.from({length:16000*6+79},(_,i)=>{
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const tone=i%16000<8000 ? 0 : 8600*Math.sin(2*Math.PI*375*i/16000);
    return Math.round(tone+(seed/4294967296-.5)*1400);
  });
  const original=samples.slice();
  assert(win.WcwNoise(samples));
  const power=(s,i)=>s.slice(i,i+6000).reduce((n,x)=>n+x*x,0);
  for (let i=0;i<96000;i+=16000) {
    assert(power(samples,i+1000)<power(original,i+1000)*.6);
    assert(power(samples,i+9000)>power(original,i+9000)*.85);
    assert(samples[i+9035]<-5500);
  }
  assert.deepEqual(samples.slice(-79),original.slice(-79));
});

test('short words, long takes, quiet recordings and continuous noise are byte-for-byte unchanged', () => {
  const win={};
  runInNewContext(noiseSource,{window:win});
  for (const [sec,noise,voice] of [[1,500,9000],[21,500,9000],[7,5,9000],[7,500,0],[7,0,0]]) {
    const data=Int16Array.from({length:sec*16000},(_,i)=>
      (i%2?noise:-noise)+(i%16000<8000?0:voice*Math.sin(i/11)));
    const original=data.slice();
    assert.equal(win.WcwNoise(data),false);
    assert.deepEqual(data,original);
  }
});
