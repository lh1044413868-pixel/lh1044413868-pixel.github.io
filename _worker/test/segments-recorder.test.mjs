import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import limits from '../../voice-limits.js';

const source = readFileSync(new URL('../../recorder.js', import.meta.url), 'utf8');

async function session({ mode = 'ios', rate = 44100, wait = false, firstError } = {}) {
  const win = new EventTarget();
  win.document = new EventTarget();
  win.WcwVoiceLimits = limits;
  const timers = new Map(), events = [], clips = [], encoders = [], constraints = [];
  let id = 0, processor, allow, grants = 0, contexts = 0, closed = 0, stopped = 0;
  const track = { stop() { stopped++; } };
  const stream = { getTracks: () => [track] };
  win.navigator = { mediaDevices: { getUserMedia(request) {
    constraints.push(JSON.parse(JSON.stringify(request)));
    grants++;
    if (firstError && grants === 1) return Promise.reject({ name: firstError });
    return wait ? new Promise(resolve => { allow = () => resolve(stream); }) : Promise.resolve(stream);
  } } };
  class Audio {
    sampleRate = rate;
    constructor() { contexts++; }
    resume() { return Promise.resolve(); }
    createMediaStreamSource(input) {
      assert.equal(input, stream);
      return { connect() {}, disconnect() {} };
    }
    createScriptProcessor() {
      return processor = { connect() {}, disconnect() {} };
    }
    close() { closed++; }
  }
  if (mode === 'ios') win.webkitAudioContext = Audio;
  if (mode === 'both') win.AudioContext = Audio;
  if (mode !== 'ios') win.MediaRecorder = class {
    static isTypeSupported(type) { return type.startsWith('audio/webm'); }
    constructor(input) {
      assert.equal(input, stream);
      encoders.push(this);
    }
    start() { this.state = 'recording'; }
    stop() { this.state = 'inactive'; }
    finish(...blocks) {
      assert.equal(this.state, 'inactive');
      for (const bytes of blocks) this.ondataavailable({ data: new Blob([bytes], { type: 'audio/webm' }) });
      this.onstop();
    }
  };
  runInNewContext(source, {
    window: win, Blob,
    setTimeout(fn, ms) { timers.set(++id, { fn, ms }); return id; },
    clearTimeout(key) { timers.delete(key); }
  });
  function fire(ms) {
    const match = [...timers].find(([, timer]) => timer.ms === ms);
    assert.ok(match, 'expected a timer of ' + ms + ' ms');
    timers.delete(match[0]);
    match[1].fn();
  }
  const controls = win.WcwRecorder.continuous({
    onReady() { events.push('ready'); },
    onSegment(blob, name) { events.push('segment'); clips.push({ blob, name }); },
    onStop() { events.push('stop'); },
    onError(reason) { events.push('error ' + reason); }
  });
  await Promise.resolve();
  if (firstError) await Promise.resolve();
  function feed(n, value = 0) {
    // Deliberately misalign device, VAD and resampler boundaries.
    const block = new Float32Array(2048);
    if (typeof value === 'number') block.fill(value);
    for (let i = 0; i < n; i += block.length) {
      const input = block.subarray(0, Math.min(n - i, block.length));
      if (typeof value === 'function') {
        for (let j = 0; j < input.length; j++) input[j] = value((i + j) / rate);
      }
      processor.onaudioprocess({ inputBuffer: { getChannelData: () => input } });
    }
  }
  return {
    win, track, controls, events, clips, encoders, fire, feed, allow, constraints,
    sound(seconds, value) { feed(Math.round(rate * seconds), value); },
    counts() { return { grants, contexts, closed, stopped, timers: timers.size }; }
  };
}

async function samples({ blob, name }) {
  assert.equal(name, 'order.wav');
  assert.equal(blob.type, 'audio/wav');
  const data = Buffer.from(await blob.arrayBuffer());
  assert.equal(data.toString('ascii', 0, 4), 'RIFF');
  assert.equal(data.toString('ascii', 8, 12), 'WAVE');
  assert.equal(data.readUInt32LE(4), data.length - 8);
  assert.equal(data.readUInt16LE(22), 1);
  assert.equal(data.readUInt32LE(24), limits.wavRate);
  assert.equal(data.readUInt16LE(34), 16);
  assert.equal(data.readUInt32LE(40), data.length - 44);
  return data.subarray(44);
}

test('iOS PCM ignores idle time, retains a soft onset and cuts after 1.5 seconds of quiet', async () => {
  const r = await session();
  r.sound(21, .001);
  r.controls.cut();
  r.sound(3, .003);
  r.sound(.6, .5);
  r.sound(1.48);
  assert.deepEqual(r.events, ['ready']);
  r.sound(.02);
  assert.deepEqual(r.events, ['ready', 'segment']);
  const audio = await samples(r.clips[0]);
  assert.equal(audio.length, 2 * 18400); // 300 ms lead + 600 ms speech + 250 ms tail
  assert.equal(audio.readInt16LE(0), 98);
  assert.equal(audio.readInt16LE(2 * 4800), 16384);
  assert.equal(audio.readInt16LE(2 * (4800 + 9600 - 1)), 16384);
  r.sound(3);
  r.controls.stop();
  assert.deepEqual(r.events, ['ready', 'segment', 'stop']);
  assert.deepEqual(r.counts(), { grants: 1, contexts: 1, closed: 1, stopped: 1, timers: 0 });
});

test('a soft consonant just before the pause boundary belongs to the next phrase', async () => {
  const r = await session();
  r.sound(.5, .25);
  r.sound(1.3);
  r.sound(.2, -.004);
  assert.equal(r.clips.length, 1);
  r.sound(.4, .25);
  r.controls.stop();
  const [first, second] = await Promise.all(r.clips.map(samples));
  assert.equal(first.readInt16LE(first.length - 2), 0);
  assert.equal(second.length, 2 * 11200);
  assert.equal(second.readInt16LE(2 * 1600), -131);
  assert.equal(second.readInt16LE(2 * 4800), 8192);
});

test('Web Audio wins over MediaRecorder and a 20-second cut, manual cut and stop preserve each sample', async () => {
  const r = await session({ mode: 'both' });
  r.sound(20, .25);
  assert.equal(r.clips.length, 1);
  r.feed(17247, -.5);
  r.controls.cut();
  r.controls.cut();
  r.feed(23691, -.5);
  r.controls.stop();
  r.controls.stop();
  assert.equal(r.encoders.length, 0);
  assert.deepEqual(r.events, ['ready', 'segment', 'segment', 'segment', 'stop']);
  const [first, second, third] = await Promise.all(r.clips.map(samples));
  assert.equal(first.length, 2 * 20 * 16000);
  assert.equal(first.readInt16LE(first.length - 2), 8192);
  assert.equal(second.readInt16LE(0), -16384);
  assert.equal(third.readInt16LE(third.length - 2), -16384);
  assert.equal(second.length + third.length, 2 * Math.floor((17247 + 23691) * 16000 / 44100));
  assert.deepEqual(r.counts(), { grants: 1, contexts: 1, closed: 1, stopped: 1, timers: 0 });
});

test('the wall clock submits the final speech before onStop, even after several cuts', async () => {
  const r = await session({ rate: 48000 });
  r.sound(.7, .1);
  r.controls.cut();
  r.sound(.8, -.25);
  r.fire(300000);
  assert.deepEqual(r.events, ['ready', 'segment', 'segment', 'stop']);
  assert.equal((await samples(r.clips[1])).readInt16LE(0), -8192);
  assert.equal(r.counts().timers, 0);
});

test('the five-minute PCM sample limit includes silence even if the wall timer is delayed', async () => {
  const r = await session();
  r.sound(299.5);
  r.sound(.5, .5);
  assert.deepEqual(r.events, ['ready', 'segment', 'stop']);
  const tail = await samples(r.clips[0]);
  assert.equal(tail.length, 2 * 12800);
  assert.equal(tail.readInt16LE(tail.length - 2), 16384);
  assert.equal(r.counts().stopped, 1);
});

test('track loss and backgrounding each send the residual PCM exactly once before the error', async () => {
  for (const cause of ['track', 'hidden']) {
    const r = await session();
    r.sound(.33, .3);
    if (cause === 'track') r.track.onended();
    else {
      r.win.document.hidden = true;
      r.win.document.dispatchEvent(new Event('visibilitychange'));
    }
    r.win.dispatchEvent(new Event('pagehide'));
    r.controls.stop();
    assert.deepEqual(r.events.slice(0, 2), ['ready', 'segment']);
    assert.match(r.events[2], /中断/);
    assert.equal(r.events.length, 3);
    assert.equal((await samples(r.clips[0])).length, 2 * 5280);
    assert.equal(r.counts().stopped, 1);
  }
});

test('cancel discards the current segment, including when microphone permission arrives late', async () => {
  for (const wait of [false, true]) {
    const r = await session({ wait });
    if (!wait) r.sound(.5, .1);
    r.controls.cancel();
    if (wait) { r.allow(); await Promise.resolve(); }
    assert.deepEqual(r.events, wait ? [] : ['ready']);
    assert.deepEqual(r.counts(), { grants: 1, contexts: 1, closed: 1, stopped: 1, timers: 0 });
  }
});

test('MediaRecorder-only devices rotate complete files on one stream and deliver in recording order', async () => {
  const r = await session({ mode: 'native' });
  r.controls.cut();
  r.fire(20000);
  assert.equal(r.encoders.length, 3);
  r.controls.stop();
  r.encoders[2].finish('last-file');
  r.encoders[1].finish(''); // no data to upload
  assert.deepEqual(r.events, ['ready']);
  r.encoders[0].finish('first-', 'file');
  assert.deepEqual(r.events, ['ready', 'segment', 'segment', 'stop']);
  assert.deepEqual(await Promise.all(r.clips.map(c => c.blob.text())), ['first-file', 'last-file']);
  assert.ok(r.clips.every(c => c.blob.type === 'audio/webm' && c.name === 'order.webm'));
  assert.deepEqual(r.counts(), { grants: 1, contexts: 0, closed: 0, stopped: 1, timers: 0 });
});

test('an interrupted native recorder finishes its last file or releases after an encoder timeout', async () => {
  for (const timeout of [false, true]) {
    const r = await session({ mode: 'native' });
    r.track.onended();
    if (timeout) r.fire(10000);
    else r.encoders[0].finish('last');
    assert.match(r.events.pop(), /中断/);
    assert.deepEqual(r.events, timeout ? ['ready'] : ['ready', 'segment']);
    assert.equal(r.counts().stopped, 1);
    assert.equal(r.counts().timers, 0);
  }
});

test('microphone processing is requested, with a plain-audio fallback only for unsupported constraints', async () => {
  const r = await session({ firstError: 'OverconstrainedError' });
  assert.deepEqual(r.constraints, [
    { audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true }, video: false },
    { audio: true, video: false }
  ]);
  assert.deepEqual(r.events, ['ready']);
  r.controls.stop();
  const denied = await session({ firstError: 'NotAllowedError' });
  assert.equal(denied.constraints.length, 1);
  assert.match(denied.events[0], /请允许/);
});

const tone = (hz, t) => Math.sin(2 * Math.PI * hz * t);
const room = t => .026 * tone(80, t) + .012 * tone(180, t) + .007 * tone(915, t);
const speech = t => .14 * tone(230, t) + .09 * tone(460, t) + .055 * tone(1380, t);

test('steady fan noise and isolated knocks do not start or extend an order', async () => {
  const r = await session({ rate: 16000 });
  const knocks = t => room(t) + (t % 1.7 < .025 ? .45 * tone(1200, t) : 0);
  r.sound(22, knocks);
  r.controls.cut();
  assert.deepEqual(r.events, ['ready']);
  r.sound(.7, t => room(t) + speech(t));
  r.sound(.5, room);
  r.sound(.98, knocks);
  assert.equal(r.clips.length, 0);
  r.sound(.02, room);
  assert.equal(r.clips.length, 1);
  r.controls.stop();
  assert.deepEqual(r.events, ['ready', 'segment', 'stop']);
});

test('background attenuation keeps weak syllables either side of both speech bursts', async () => {
  const r = await session({ rate: 16000 });
  r.sound(2, room);
  const burst = t => room(t) + (t < .32 || t >= .86 ? .13 : 1) * speech(t);
  for (let i = 0; i < 2; i++) {
    r.sound(1.26, burst);
    r.sound(1.9, room);
  }
  r.controls.stop();
  assert.equal(r.clips.length, 2);
  for (const clip of r.clips) {
    const pcm = await samples(clip);
    const power = (s, duration) => {
      const p = Math.round(s * 16000), n = Math.round(duration * 16000);
      let sum = 0;
      for (let j = 0; j < n; j++) sum += (pcm.readInt16LE(2 * (p + j)) / 32768) ** 2;
      return Math.sqrt(sum / n);
    };
    const noise = power(.06, .15);
    assert.ok(noise < .015, 'quiet background is attenuated');
    const onset = pcm.length / 32000 - 1.10 - .86;
    assert.ok(onset > .2);
    assert.ok(power(onset + .04, .20) > noise * 1.15);
    assert.ok(power(onset + .4, .32) > .085);
    assert.ok(power(onset + .92, .26) > noise * 1.15);
  }
});

test('a short natural gap near twenty seconds avoids a mid-word hard cut', async () => {
  const r = await session({ rate: 16000 });
  r.sound(17.6, .25);
  r.sound(.8, 0);
  assert.equal(r.clips.length, 1);
  assert.equal((await samples(r.clips[0])).length, 2 * 16000 * 18.4);
  r.sound(2, -.25);
  r.controls.stop();
  assert.equal(r.clips.length, 2);
  assert.equal((await samples(r.clips[1])).readInt16LE(0), -8192);
});
