/* For whole 16 kHz mono PCM takes with steady background noise. Runs once on
   stop. A clean take or one without clear quiet intervals is left alone. */
(function (win) {
  'use strict';
  var N = 256, hop = N / 2;
  var reverse = new Uint8Array(N), sine = new Float32Array(N), cosine = new Float32Array(N);
  var windowFn = new Float32Array(N);
  for (var i = 0; i < N; i++) {
    reverse[i] = (reverse[i >> 1] >> 1) | ((i & 1) << 7);
    sine[i] = Math.sin(2 * Math.PI * i / N);
    cosine[i] = Math.cos(2 * Math.PI * i / N);
    windowFn[i] = Math.sin(Math.PI * (i + 0.5) / N);
  }
  // In-place radix-2 transform. Inverse scaling happens during overlap-add.
  function transform(re, im, direction) {
    var a, b, j, k, x, y;
    for (a = 0; a < N; a++) {
      b = reverse[a];
      if (b <= a) continue;
      x = re[a]; re[a] = re[b]; re[b] = x;
      y = im[a]; im[a] = im[b]; im[b] = y;
    }
    for (var half = 1; half < N; half *= 2) {
      var step = hop / half;
      for (j = 0; j < N; j += half * 2) {
        for (a = j, k = 0; a < j + half; a++, k += step) {
          b = a + half;
          x = re[b] * cosine[k] - im[b] * sine[k] * direction;
          y = im[b] * cosine[k] + re[b] * sine[k] * direction;
          re[b] = re[a] - x; re[a] += x;
          im[b] = im[a] - y; im[a] += y;
        }
      }
    }
  }
  function reduce(samples) {
    var length = samples.length;
    // Isolated words lose consonants too easily. Bound work on older iPads.
    if (length < 5 * 16000 || length > 20 * 16000) return false;
    var frames = Math.floor((length - N) / hop) + 1;
    var levels = [], f, j, start;
    for (f = 0; f < frames; f++) {
      var sum = 0, sumSq = 0;
      start = f * hop;
      for (j = 0; j < N; j++) {
        var sample = samples[start + j];
        sum += sample;
        sumSq += sample * sample;
      }
      levels.push(Math.sqrt(Math.max(0, sumSq / N - sum * sum / (N * N))));
    }
    var sorted = levels.slice().sort(function (a,b) {return a-b;});
    // Require a stable noise floor, distinct from both silence and speech.
    var floor = sorted[Math.floor(frames * 0.15)];
    if (floor < 100 || floor > 1450 || sorted[Math.floor(frames * 0.05)] < floor * 0.7 ||
        sorted[Math.floor(frames * 0.25)] > floor * 1.35 ||
        sorted[Math.floor(frames * 0.95)] < floor * 3.5) return false;

    var background = new Float32Array(N), count = 0;
    function frame() {return {re:new Float32Array(N), im:new Float32Array(N), power:new Float32Array(N)};}
    function read(row, index) {
      var offset = index * hop;
      for (var n = 0; n < N; n++) {
        row.re[n] = samples[offset + n] * windowFn[n];
        row.im[n] = 0;
      }
      transform(row.re,row.im,-1);
      for (n = 0; n < N; n++) row.power[n] = row.re[n] * row.re[n] + row.im[n] * row.im[n];
    }
    var current = frame(), next = frame(), previous = frame();
    for (f = 0; f < frames; f++) {
      if (levels[f] >= floor * 1.2) continue;
      read(current,f);
      count++;
      for (j = 0; j < N; j++) background[j] += current.power[j];
    }
    if (count < 8) return false;
    var out = new Float32Array(length);
    read(current,0);
    previous.power.set(current.power);
    for (f = 0; f < frames; f++) {
      if (f + 1 < frames) read(next,f+1);
      else next.power.set(current.power);
      for (j = 0; j < N; j++) {
        // Smooth across adjacent frames and retain some energy in every band.
        var power = (2 * current.power[j] + previous.power[j] + next.power[j]) * 0.25;
        var gain = Math.max(0.18, 1 - 1.25 * background[j] / (count * power + 1e-8));
        current.re[j] *= gain;
        current.im[j] *= gain;
      }
      transform(current.re,current.im,1);
      for (j = 0; j < N; j++) out[f * hop + j] += windowFn[j] * current.re[j] / N;
      var tmp = previous;
      previous = current;
      current = next;
      next = tmp;
    }
    // Preserve the unpaired ends, including any final consonant at stop.
    for (j = hop; j < frames * hop; j++) samples[j] = Math.max(-32768,Math.min(32767,Math.round(out[j])));
    return true;
  }
  if (typeof module === 'object' && module.exports) module.exports = reduce;
  else win.WcwNoise = reduce;
})(typeof window === 'object' ? window : {});
