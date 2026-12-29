/* Start directly from a tap. Audio stays in memory until the caller receives it. */
(function (win) {
  'use strict';
  var limits = win.WcwVoiceLimits;
  var LIMIT = limits.seconds, MAX_BYTES = limits.audioBytes, RATE = limits.wavRate;
  var UNSUPPORTED = '此浏览器不能录音，请用 Safari 或 Chrome 打开，或用键盘听写。';
  var INTERRUPTED = '录音已中断，请重新录音。';
  var EMPTY = '没有录到声音，请再试一次。';
  var TOO_BIG = '录音太大，请分开说。';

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

  // Legacy Safari: downsample as the audio arrives. Carry partial intervals
  // between buffers so 44.1 kHz input does not drift at buffer boundaries.
  function pcmWriter(sampleRate) {
    var view = new DataView(new ArrayBuffer(44 + RATE * LIMIT * 2));
    var pos = 44, phase = 0, sum = 0, count = 0;
    function write(input) {
      for (var i = 0; i < input.length && pos < view.byteLength; i++) {
        sum += input[i];
        count++;
        phase += RATE;
        if (phase >= sampleRate) {
          var value = Math.max(-1, Math.min(1, sum / count));
          while (phase >= sampleRate && pos < view.byteLength) {
            view.setInt16(pos, Math.round(value * (value < 0 ? 32768 : 32767)), true);
            pos += 2;
            phase -= sampleRate;
          }
          sum = count = 0;
        }
      }
      return pos === view.byteLength;
    }
    function wav() {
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
    return { write: write, wav: wav };
  }

  function start(callbacks) {
    var state = 'waiting', timer, stream, recorder, context, source, processor, pcm;
    var parts = [], bytes = 0, doc = win.document;
    var control = { stop: stop, cancel: function () { finish(); } };

    // Every terminal path, including a late permission result, goes through
    // this guard. Cancelling never delivers an audio or error callback.
    function finish(error, blob, filename) {
      if (state === 'done') return;
      state = 'done';
      clearTimeout(timer);
      win.removeEventListener('pagehide', interrupt);
      doc.removeEventListener('visibilitychange', visibility);
      if (recorder) {
        recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
        if (recorder.state !== 'inactive') {
          try { recorder.stop(); } catch (ignore) {}
        }
      }
      if (processor) {
        processor.onaudioprocess = null;
        processor.disconnect();
      }
      if (source) source.disconnect();
      release(stream);
      if (context && context.close) {
        var closing = context.close();
        if (closing) closing.catch(function () {});
      }
      stream = recorder = context = processor = source = pcm = parts = null;
      if (error) callbacks.onError(error);
      else if (blob) callbacks.onAudio(blob, filename);
    }

    function interrupt() { finish(INTERRUPTED); }
    function visibility() { if (doc.hidden) interrupt(); }
    function denied(error) {
      var blocked = error && (error.name === 'NotAllowedError' || error.name === 'SecurityError');
      finish(blocked ? '请允许此网站使用麦克风，或用键盘听写。' : '麦克风不可用，请检查设备或用键盘听写。');
    }
    function stop() {
      if (state === 'waiting') return finish();
      if (state !== 'recording') return;
      state = 'stopping';
      clearTimeout(timer);
      if (recorder) {
        // stop fires after the final dataavailable event. Release even if
        // the browser never finishes encoding.
        timer = setTimeout(interrupt, 10000);
        try { recorder.stop(); } catch (error) { interrupt(); }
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

    function recordNative(type) {
      recorder = type ? new win.MediaRecorder(stream, { mimeType: type }) : new win.MediaRecorder(stream);
      recorder.ondataavailable = function (event) {
        if (state === 'done' || !event.data || !event.data.size) return;
        bytes += event.data.size;
        if (bytes > MAX_BYTES) return finish(TOO_BIG);
        parts.push(event.data);
      };
      recorder.onerror = interrupt;
      recorder.onstop = function () {
        if (state !== 'stopping') return interrupt();
        if (!bytes) return finish(EMPTY);
        var mime = parts[0].type || recorder.mimeType || type;
        var ext = /\/webm/i.test(mime) ? 'webm' : /\/mp4/i.test(mime) ? 'mp4' : '';
        if (!ext) return finish(UNSUPPORTED);
        finish(null, new Blob(parts, { type: 'audio/' + ext }), 'order.' + ext);
      };
      recorder.start();
    }

    function recordPcm() {
      pcm = pcmWriter(context.sampleRate);
      source = context.createMediaStreamSource(stream);
      processor = context.createScriptProcessor(4096, 1, 1);
      processor.onaudioprocess = function (event) {
        if (state === 'recording' && pcm.write(event.inputBuffer.getChannelData(0))) stop();
      };
      source.connect(processor);
      processor.connect(context.destination); // No output samples: never play back the microphone.
    }

    function connect(input) {
      if (state !== 'waiting') return release(input);
      stream = input;
      stream.getTracks().forEach(function (track) { track.onended = interrupt; });
      try {
        if (context) recordPcm();
        else recordNative(type);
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
    var type = nativeType();
    try {
      // Old iPads require AudioContext to be created inside the user gesture,
      // before waiting for permission to use the microphone.
      if (type === null) {
        var Audio = win.AudioContext || win.webkitAudioContext;
        context = new Audio();
        if (context.resume) {
          var resuming = context.resume();
          if (resuming) resuming.catch(interrupt);
        }
      }
      win.navigator.mediaDevices.getUserMedia({ audio: true, video: false }).then(connect, denied);
    } catch (error) { setTimeout(function () { denied(error); }, 0); }
    return control;
  }

  win.WcwRecorder = { supported: supported, start: start };
})(window);
