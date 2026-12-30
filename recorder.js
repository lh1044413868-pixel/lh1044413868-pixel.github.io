/* Start directly from a tap. Audio stays in memory until the caller receives it. */
(function (win) {
  'use strict';
  var limits = win.WcwVoiceLimits;
  var LIMIT = limits.seconds, MAX_BYTES = limits.audioBytes, RATE = limits.wavRate;
  var UNSUPPORTED = '此浏览器不能录音，请用 Safari 或 Chrome 打开，或用键盘听写。';
  var INTERRUPTED = '录音已中断，请重新录音。';
  var EMPTY = '没有录到声音，请再试一次。';
  var TOO_BIG = '录音太大，请分开说。';
  var SEGMENT_SECONDS = 20;

  function nativeType() {
    var Recorder = win.MediaRecorder;
    if (!Recorder) return null;
    if (!Recorder.isTypeSupported) return ''; // Let early Safari use its default.
    var types = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'];
    for (var i = 0; i < types.length; i++) {
      if (Recorder.isTypeSupported(types[i])) return types[i];
    }
    return null;
  }

  function supported() {
    var media = win.navigator.mediaDevices;
    return !!(win.isSecureContext !== false && media && media.getUserMedia &&
      (nativeType() !== null || win.AudioContext || win.webkitAudioContext));
  }

  function release(stream) {
    if (stream) stream.getTracks().forEach(function (track) {
      track.onended = null;
      track.stop();
    });
  }

  // Carry partial intervals across input buffers AND cuts. This keeps every
  // output sample in order even at 44.1 kHz with irregular callback sizes.
  function resample(sampleRate, put) {
    var phase = 0, sum = 0, count = 0;
    return function (input) {
      for (var i = 0; i < input.length; i++) {
        sum += input[i];
        count++;
        phase += RATE;
        if (phase >= sampleRate) {
          var value = Math.max(-1, Math.min(1, sum / count));
          while (phase >= sampleRate) {
            phase -= sampleRate;
            if (put(Math.round(value * (value < 0 ? 32768 : 32767)))) return true;
          }
          sum = count = 0;
        }
      }
      return false;
    };
  }

  function wave(view, pos) {
    if (pos === 44) return null;
    function tag(offset, text) {
      for (var i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
    }
    tag(0, 'RIFF');
    view.setUint32(4, pos - 8, true);
    tag(8, 'WAVEfmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, RATE, true);
    view.setUint32(28, RATE * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    tag(36, 'data');
    view.setUint32(40, pos - 44, true);
    return new Blob([new Uint8Array(view.buffer, 0, pos)], { type: 'audio/wav' });
  }

  function pcmWriter(sampleRate) {
    var view = new DataView(new ArrayBuffer(44 + RATE * LIMIT * 2)), pos = 44;
    var write = resample(sampleRate, function (sample) {
      view.setInt16(pos, sample, true);
      pos += 2;
      return pos === view.byteLength;
    });
    return { write: write, wav: function () { return wave(view, pos); } };
  }

  // Estimate the background from the lower sixth of recent 20 ms windows.
  // Recompute every 100 ms, without waiting for an initial calibration period.
  function speechGate() {
    var levels = [], position = 0, floor = 0, hits = 0, mask = 0;
    var low = 0, gain = 1, filter = 0;
    var gate = { noisy: false, voice: false, analyse: analyse };
    function ascending(a, b) { return a - b; }
    function analyse(samples, n) {
      var sum = 0, power = 0, peak = 0, i, x;
      for (i = 0; i < n; i++) {
        x = samples[i];
        sum += x;
        power += x * x;
        peak = Math.max(peak, Math.abs(x));
      }
      var rms = Math.sqrt(power / n), mean = sum / n;
      // DC offsets must not raise the estimated background.
      levels[position] = Math.sqrt(Math.max(0, power / n - mean * mean));
      if (position % 5 === 0 || levels.length < 10) {
        floor = levels.slice().sort(ascending)[Math.floor(levels.length / 6)];
      }
      position = (position + 1) % 180;
      var threshold = Math.max(210, Math.min(3200, 2.5 * floor), 1.5 * floor);
      var strong = rms >= threshold && peak < rms * 8;
      // Four of seven windows reject isolated clicks and utensil impacts.
      hits += (strong ? 1 : 0) - ((mask >> 6) & 1);
      mask = ((mask << 1) & 127) | (strong ? 1 : 0);
      gate.voice = strong && hits >= 4;
      gate.noisy = floor > 210;

      // In noise, roll off low rumble and lower the gaps gently. Always
      // retain signal, including unvoiced consonants, in an open segment.
      var targetFilter = Math.min(0.75, Math.max(0, (floor - 180) / 500));
      var targetGain = 1 - targetFilter * Math.min(0.6, Math.max(0, 2 - rms / Math.max(1, floor)));
      if (!filter && !targetFilter && gain === 1) return;
      var nextGain = targetGain >= gain ? targetGain : gain + (targetGain - gain) * 0.3;
      var step = (nextGain - gain) / n, ramp = (targetFilter - filter) / n;
      for (i = 0; i < n; i++) {
        x = samples[i];
        low += 0.055 * (x - low);
        filter += ramp;
        gain += step;
        samples[i] = Math.max(-32768, Math.min(32767, Math.round((x - filter * low) * gain)));
      }
      filter = targetFilter;
      gain = nextGain;
    }
    return gate;
  }

  // In a noisy room allow more time either side of the detected vowels.
  // Buffer the onset while distinguishing a voice from a single knock.
  function pcmSegments(sampleRate, deliver) {
    var frame = new Int16Array(RATE / 50), used = 0, total = 0;
    var max = RATE * SEGMENT_SECONDS, view = new DataView(new ArrayBuffer(44 + max * 2));
    var lead = [], length = 0, lastVoice = 0, gate = speechGate(), noisy = false;

    function append(samples, n) {
      for (var i = 0; i < n; i++) view.setInt16(44 + 2 * length++, samples[i], true);
    }
    function flush(pause) {
      var tail = noisy ? 1.1 * RATE : RATE / 4;
      var end = pause ? lastVoice + tail : length;
      var blob = lastVoice ? wave(view, 44 + end * 2) : null;
      // Only carry samples outside the previous WAV into the next onset.
      var keep = Math.floor((length - end) / frame.length);
      if (lead.length > keep) lead.splice(0, lead.length - keep);
      length = lastVoice = 0;
      noisy = false;
      if (blob) deliver(blob, 'order.wav');
    }
    function commitFrame() {
      if (!used) return;
      gate.analyse(frame, used);
      if (!gate.voice) {
        if (lead.length === 48) lead.shift();
        lead.push(frame.slice(0, used));
      } else {
        if (!length) {
          var first = Math.max(0, lead.length - (gate.noisy ? 48 : 18));
          for (var i = first; i < lead.length; i++) append(lead[i], lead[i].length);
        }
        lead.length = 0;
      }
      if (length || gate.voice) {
        append(frame, used);
        if (gate.voice) {
          lastVoice = length;
          noisy = noisy || gate.noisy;
        }
      }
      used = 0;
      if (length - lastVoice >= 1.5 * RATE) flush(true);
      // Near the hard limit, take a shorter break if one is available.
      else if (length >= max - RATE * 2 && length - lastVoice >= 0.8 * RATE) flush(false);
      else if (length === max) flush(false);
    }
    var write = resample(sampleRate, function (sample) {
      frame[used++] = sample;
      if (used === frame.length) commitFrame();
      return ++total === LIMIT * RATE;
    });
    return {
      write: write,
      cut: function () { commitFrame(); flush(); }
    };
  }

  function capture(callbacks, split) {
    var state = 'waiting', timer, stream, context, source, processor, pcm;
    var active, pending = [], cutTimer, stopError, cancelled = false, doc = win.document;
    var control = { stop: stop, cancel: function () { cancelled = true; finish(); } };
    if (split) control.cut = cut;

    function releasePcm() {
      if (processor) {
        processor.onaudioprocess = null;
        processor.disconnect();
      }
      if (source) source.disconnect();
      if (context && context.close) {
        var closing = context.close();
        if (closing) closing.catch(function () {});
      }
      context = processor = source = pcm = null;
    }
    function detach(part) {
      clearTimeout(part.timer);
      var recorder = part.recorder;
      recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
      if (recorder.state !== 'inactive') {
        try { recorder.stop(); } catch (ignore) {}
      }
    }
    // One terminal callback, even on a late permission or encoder response.
    function finish(error, blob, filename) {
      if (state === 'done') return;
      state = 'done';
      clearTimeout(timer);
      clearTimeout(cutTimer);
      win.removeEventListener('pagehide', interrupt);
      doc.removeEventListener('visibilitychange', visibility);
      pending.forEach(detach);
      pending.length = 0;
      releasePcm();
      release(stream);
      stream = active = null;
      if (cancelled) return;
      if (error) callbacks.onError(error);
      else if (split) callbacks.onStop();
      else if (blob) callbacks.onAudio(blob, filename);
    }

    function interrupt() {
      if (!split || state === 'waiting') return finish(INTERRUPTED);
      if (state !== 'recording') return;
      stopError = INTERRUPTED;
      stop();
    }
    function visibility() { if (doc.hidden) interrupt(); }
    function denied(error) {
      var blocked = error && (error.name === 'NotAllowedError' || error.name === 'SecurityError');
      finish(blocked ? '请允许此网站使用麦克风，或用键盘听写。' : '麦克风不可用，请检查设备或用键盘听写。');
    }
    function microphone(audio) {
      function failed(error) {
        if (state !== 'waiting') return;
        // Some old WebKit builds only accept audio:true. Do not request
        // permission again if the user denied it.
        if (audio !== true && error &&
            /^(TypeError|OverconstrainedError|ConstraintNotSatisfiedError|NotSupportedError)$/.test(error.name)) {
          microphone(true);
        } else denied(error);
      }
      try { win.navigator.mediaDevices.getUserMedia({ audio: audio, video: false }).then(connect, failed); }
      catch (error) { setTimeout(function () { failed(error); }, 0); }
    }
    function cut() {
      if (state !== 'recording') return;
      if (pcm) pcm.cut();
      else sealNative();
    }
    function stop() {
      if (state === 'waiting') return finish();
      if (state !== 'recording') return;
      state = 'stopping';
      clearTimeout(timer);
      if (active) return sealNative();
      if (split) {
        pcm.cut();
        finish(stopError);
      } else {
        var blob = pcm.wav();
        if (blob) finish(null, blob, 'order.wav');
        else finish(EMPTY);
      }
    }
    function ready() {
      if (state !== 'waiting') return;
      state = 'recording';
      clearTimeout(timer);
      timer = setTimeout(stop, LIMIT * 1000);
      callbacks.onReady();
    }

    // A MediaRecorder timeslice may lack a container header. Finalize each
    // file and start the next encoder on the same stream immediately. Encoders
    // can finish out of order, so deliver only from the front of the queue.
    function sealNative() {
      clearTimeout(cutTimer);
      var part = active;
      active = null;
      part.timer = setTimeout(function () { finish(INTERRUPTED); }, 10000);
      try {
        if (part.recorder.state !== 'inactive') part.recorder.stop();
        if (state === 'recording') recordNative();
      } catch (error) { finish(INTERRUPTED); }
    }
    function drainNative() {
      while (pending.length && pending[0].done) {
        var part = pending.shift();
        detach(part);
        if (!part.bytes) {
          if (!split) return finish(EMPTY);
          continue;
        }
        var mime = part.parts[0].type || part.recorder.mimeType || type;
        var ext = /\/webm/i.test(mime) ? 'webm' : /\/mp4/i.test(mime) ? 'mp4' : '';
        if (!ext) return finish(UNSUPPORTED);
        var blob = new Blob(part.parts, { type: 'audio/' + ext });
        if (!split) return finish(null, blob, 'order.' + ext);
        callbacks.onSegment(blob, 'order.' + ext);
      }
      if (state === 'stopping' && !pending.length) finish(stopError);
    }
    function recordNative() {
      var recorder = type ? new win.MediaRecorder(stream, { mimeType: type }) : new win.MediaRecorder(stream);
      var part = active = { recorder: recorder, parts: [], bytes: 0 };
      pending.push(part);
      recorder.ondataavailable = function (event) {
        if (state === 'done' || !event.data || !event.data.size) return;
        part.bytes += event.data.size;
        if (part.bytes > MAX_BYTES) return finish(TOO_BIG);
        part.parts.push(event.data);
      };
      recorder.onerror = interrupt;
      recorder.onstop = function () {
        if (state === 'done') return;
        if (active === part) {
          if (!split) return finish(INTERRUPTED);
          active = null;
          stopError = INTERRUPTED;
          state = 'stopping';
        }
        part.done = true;
        drainNative();
      };
      recorder.start();
      if (split) cutTimer = setTimeout(cut, SEGMENT_SECONDS * 1000);
    }

    function recordPcm() {
      pcm = split ? pcmSegments(context.sampleRate, function (blob, name) {
        if (state !== 'done') callbacks.onSegment(blob, name);
      }) : pcmWriter(context.sampleRate);
      source = context.createMediaStreamSource(stream);
      processor = context.createScriptProcessor(split ? 2048 : 4096, 1, 1);
      processor.onaudioprocess = function (event) {
        if (state === 'recording' && pcm.write(event.inputBuffer.getChannelData(0))) stop();
      };
      source.connect(processor);
      processor.connect(context.destination); // Never play the microphone back.
    }

    function connect(input) {
      if (state !== 'waiting') return release(input);
      stream = input;
      stream.getTracks().forEach(function (track) { track.onended = interrupt; });
      try {
        if (context) {
          try { recordPcm(); }
          catch (error) {
            if (type === null) throw error;
            releasePcm();
          }
        }
        if (!context) recordNative();
      } catch (error) { return finish(UNSUPPORTED); }
      ready();
    }

    if (!supported()) {
      timer = setTimeout(function () { finish(UNSUPPORTED); }, 0);
      return control;
    }
    win.addEventListener('pagehide', interrupt);
    doc.addEventListener('visibilitychange', visibility);
    timer = setTimeout(function () { finish('麦克风未就绪，请检查录音权限后重试。'); }, 30000);
    var type = nativeType(), Audio = win.AudioContext || win.webkitAudioContext;
    // iOS requires this inside the original tap, before asynchronous permission.
    if (Audio && (split || type === null)) {
      try {
        context = new Audio();
        if (context.resume) {
          var resuming = context.resume();
          if (resuming) resuming.catch(function () { if (context) interrupt(); });
        }
      } catch (error) {
        releasePcm();
        if (type === null) {
          setTimeout(function () { finish(UNSUPPORTED); }, 0);
          return control;
        }
      }
    }
    microphone({ noiseSuppression: true, echoCancellation: true, autoGainControl: true });
    return control;
  }

  win.WcwRecorder = {
    supported: supported,
    start: function (callbacks) { return capture(callbacks, false); },
    continuous: function (callbacks) { return capture(callbacks, true); }
  };
})(window);
