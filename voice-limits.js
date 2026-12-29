// Shared by the browser recorder and the Cloudflare Worker. Even an iPad
// using uncompressed 16-bit mono WAV must fit a whole recording in one upload.
(function () {
  'use strict';
  var limits = {
    seconds: 300,
    wavRate: 16000,
    audioBytes: 12 * 1024 * 1024,
    textChars: 8000,
    transcribeMs: 60000,
    parseMs: 45000
  };
  if (typeof module === 'object' && module.exports) module.exports = limits;
  else window.WcwVoiceLimits = limits;
})();
