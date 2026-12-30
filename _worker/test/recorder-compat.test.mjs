import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import limits from '../../voice-limits.js';

const source = readFileSync(new URL('../../recorder.js', import.meta.url), 'utf8');

function browser(options = {}) {
  const win = new EventTarget();
  win.document = new EventTarget();
  win.navigator = {};
  win.WcwVoiceLimits = limits;
  const timers = new Map(), requests = [], events = [], clips = [];
  let id = 0, resumeCount = 0, closed = 0, processor;
  const nav = win.navigator;
  function request(constraints, success, fail) {
    requests.push({ owner: this, constraints, success, fail });
  }
  if (options.legacy) nav[options.legacy] = request;
  if (options.standard) {
    nav.mediaDevices = {
      getUserMedia(constraints) {
        return new Promise((success, fail) => request.call(this, constraints, success, fail));
      }
    };
  }
  win.webkitAudioContext = class {
    sampleRate = 44100;
    state = options.suspended ? 'suspended' : 'running';
    resume() {
      resumeCount++;
      if (options.resume) return options.resume(resumeCount, this);
      return Promise.resolve();
    }
    createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    createScriptProcessor() { return processor = { connect() {}, disconnect() {} }; }
    close() { closed++; }
  };
  runInNewContext(source, {
    window: win, Blob,
    setTimeout(fn, ms) { timers.set(++id, { fn, ms }); return id; },
    clearTimeout(key) { timers.delete(key); }
  });
  const recorder = win.WcwRecorder;
  function start() {
    return recorder.continuous({
      onReady() { events.push('ready'); },
      onSegment(blob, name) { events.push('audio'); clips.push({ blob, name }); },
      onStop() { events.push('stop'); },
      onError(reason) { events.push('error ' + reason); }
    });
  }
  function grant(i = 0) {
    const track = { stops: 0, stop() { this.stops++; } };
    requests[i].success({ getTracks: () => [track] });
    return track;
  }
  function send() {
    processor.onaudioprocess({ inputBuffer: { getChannelData: () => new Float32Array(11025).fill(.25) } });
  }
  function fire(ms) {
    const timer = [...timers].find(([, t]) => t.ms === ms);
    assert.ok(timer, 'expected timer at ' + ms);
    timers.delete(timer[0]);
    timer[1].fn();
  }
  return { win, recorder, start, grant, send, fire, requests, events, clips, timers, closed: () => closed };
}

test('missing reports the specific unavailable capability without requesting the mic', () => {
  const b = browser(), r = b.recorder;
  assert.equal(r.missing(), 'media');
  b.win.isSecureContext = false;
  assert.equal(r.missing(), 'insecure');
  b.win.navigator.webkitGetUserMedia = () => assert.fail('must not request insecure microphone access');
  b.start();
  b.fire(0);
  assert.match(b.events[0], /error/);
  delete b.win.isSecureContext;
  b.win.location = { protocol: 'http:', hostname: 'example.invalid' };
  assert.equal(r.missing(), 'insecure');
  b.win.location.protocol = 'https:';
  assert.equal(r.missing(), '');
  assert.equal(r.supported(), true);
  delete b.win.webkitAudioContext;
  assert.equal(r.missing(), 'context');
  assert.equal(r.supported(), false);
  b.win.MediaRecorder = class { static isTypeSupported() { return true; } };
  assert.equal(r.missing(), '');
  assert.equal(b.requests.length, 0);
});

for (const legacy of ['webkitGetUserMedia', 'getUserMedia']) {
  test(legacy + ' binds navigator, records PCM and releases one stream on stop', async () => {
    const b = browser({ legacy });
    assert.equal(b.recorder.missing(), '');
    const controls = b.start();
    assert.equal(b.requests.length, 1);
    assert.equal(b.requests[0].owner, b.win.navigator);
    assert.equal(b.requests[0].constraints.audio, true);
    assert.equal(b.requests[0].constraints.video, false);
    const track = b.grant();
    b.send();
    controls.cut();
    b.send();
    controls.stop();
    assert.deepEqual(b.events, ['ready', 'audio', 'audio', 'stop']);
    for (const { blob, name } of b.clips) {
      assert.equal(name, 'order.wav');
      assert.equal(blob.type, 'audio/wav');
      const wav = Buffer.from(await blob.arrayBuffer());
      assert.equal(wav.readUInt32LE(24), 16000);
      assert.equal(wav.readUInt32LE(40), 8000);
    }
    assert.equal(track.stops, 1);
    assert.equal(b.closed(), 1);
    assert.equal(b.timers.size, 0);
  });
}

test('a rejected modern request never switches to a legacy permission path', async () => {
  const b = browser({ standard: true, legacy: 'webkitGetUserMedia' });
  b.start();
  assert.equal(b.requests[0].owner, b.win.navigator.mediaDevices);
  b.requests[0].fail({ name: 'NotAllowedError' });
  await Promise.resolve();
  assert.match(b.events[0], /请允许/);
  assert.equal(b.requests.length, 1);
  assert.equal(b.timers.size, 0);
  const old = browser({ legacy: 'getUserMedia' });
  old.start();
  old.requests[0].fail({ name: 'PermissionDeniedError' });
  assert.match(old.events[0], /请允许/);
  assert.equal(old.requests.length, 1);
});

test('a stale grant after a ten-second timeout cannot affect a successful retry', async () => {
  for (const options of [{ standard: true }, { legacy: 'webkitGetUserMedia' }]) {
    const b = browser(options);
    b.start();
    b.fire(10000);
    assert.match(b.events[0], /重试/);
    assert.equal(b.closed(), 1);
    const retry = b.start();
    const active = b.grant(1);
    const stale = b.grant(0);
    await Promise.resolve();
    assert.equal(stale.stops, 1);
    assert.equal(active.stops, 0);
    b.send();
    retry.stop();
    assert.deepEqual(b.events.slice(1), ['ready', 'audio', 'stop']);
    assert.equal(active.stops, 1);
    assert.equal(b.timers.size, 0);
  }
});

test('a pre-permission resume failure is recoverable and the first frame is retained', async () => {
  for (const reject of [false, true]) {
    const b = browser({
      legacy: 'webkitGetUserMedia', suspended: true,
      resume(n) {
        if (n === 1) {
          if (reject) return Promise.reject(new Error('not yet'));
          throw new Error('not yet');
        }
        return Promise.resolve();
      }
    });
    const controls = b.start();
    await Promise.resolve();
    assert.equal(b.requests.length, 1);
    b.grant();
    assert.deepEqual(b.events, []);
    b.send();
    controls.stop();
    assert.deepEqual(b.events, ['ready', 'audio', 'stop']);
    assert.equal(b.clips[0].blob.size, 8044);
    assert.equal(b.timers.size, 0);
  }
});

test('a connected but suspended microphone cannot silently hold the user in recording mode', () => {
  const b = browser({ legacy: 'getUserMedia', suspended: true, resume: () => new Promise(() => {}) });
  b.start();
  const track = b.grant();
  b.fire(4000);
  assert.equal(b.events.length, 1);
  assert.match(b.events[0], /没有收到音频/);
  assert.equal(track.stops, 1);
  assert.equal(b.closed(), 1);
  assert.equal(b.timers.size, 0);
});
