/* ListenMe provider adapter.
 * S3 Pro (TTS) and transcribe-stream-2 (STT) have no public API docs I could verify,
 * so every endpoint/field below is an ASSUMPTION. Edit ONLY this file to match the real API.
 */
(function () {
  const LM = (window.LM = window.LM || {});

  LM.SPECS = { firstAudioMs: 90, wordAccuracy: 99.92, usdPerHour: 0.88 };

  LM.defaults = {
    mode: 'demo', // 'demo' = browser built-in speech, 'api' = S3 Pro + transcribe-stream-2
    baseUrl: 'https://api.your-provider.com',
    apiKey: '',
    ttsModel: 's3-pro',
    sttModel: 'transcribe-stream-2',
    voice: 'default',
    lang: 'en-US',
    llmUrl: '', // optional OpenAI-compatible /chat/completions URL for the Agent tab
    llmKey: '',
    llmModel: ''
  };

  LM.loadSettings = () => {
    try { return Object.assign({}, LM.defaults, JSON.parse(localStorage.getItem('lm.settings') || '{}')); }
    catch (e) { return Object.assign({}, LM.defaults); }
  };
  LM.saveSettings = (s) => { try { localStorage.setItem('lm.settings', JSON.stringify(s)); } catch (e) {} };

  const trim = (u) => u.replace(/\/+$/, '');
  const auth = (s) => (s.apiKey ? { Authorization: 'Bearer ' + s.apiKey } : {});

  /* ---------- Text-to-Speech ---------- */
  // Returns { firstAudioMs, durationSec, stop() } ; resolves when playback ends.
  LM.speak = async function (text, s, hooks) {
    hooks = hooks || {};
    if (s.mode === 'demo') return demoSpeak(text, s, hooks);

    const t0 = performance.now();
    const res = await fetch(trim(s.baseUrl) + '/v1/tts', { // ASSUMED endpoint
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, auth(s)),
      body: JSON.stringify({ model: s.ttsModel, input: text, voice: s.voice, response_format: 'mp3' }) // ASSUMED body
    });
    if (!res.ok) throw new Error('TTS failed: ' + res.status + ' ' + (await res.text()).slice(0, 200));
    const reader = res.body.getReader();
    const chunks = [];
    let first = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (first === null) { first = Math.round(performance.now() - t0); hooks.onFirstAudio && hooks.onFirstAudio(first); }
      chunks.push(value);
    }
    const blob = new Blob(chunks, { type: res.headers.get('content-type') || 'audio/mpeg' });
    const audio = new Audio(URL.createObjectURL(blob));
    let handle = { firstAudioMs: first, durationSec: 0, stop: () => audio.pause() };
    await new Promise((resolve, reject) => {
      audio.onloadedmetadata = () => { handle.durationSec = audio.duration || 0; };
      audio.onended = resolve;
      audio.onerror = () => reject(new Error('Could not play audio'));
      audio.play().catch(reject);
    });
    hooks.onDone && hooks.onDone(handle);
    return handle;
  };

  function demoSpeak(text, s, hooks) {
    return new Promise((resolve, reject) => {
      if (!('speechSynthesis' in window)) return reject(new Error('Speech synthesis not supported here'));
      const t0 = performance.now();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = s.lang;
      const handle = { firstAudioMs: null, durationSec: 0, stop: () => speechSynthesis.cancel() };
      u.onstart = () => { handle.firstAudioMs = Math.round(performance.now() - t0); hooks.onFirstAudio && hooks.onFirstAudio(handle.firstAudioMs); };
      u.onend = () => { handle.durationSec = (performance.now() - t0) / 1000; hooks.onDone && hooks.onDone(handle); resolve(handle); };
      u.onerror = (e) => (e.error === 'canceled' || e.error === 'interrupted' ? resolve(handle) : reject(new Error('TTS error: ' + e.error)));
      speechSynthesis.cancel();
      speechSynthesis.speak(u);
    });
  }

  /* ---------- Streaming Speech-to-Text ---------- */
  // cb: { onPartial(text), onFinal(text), onError(err), onSeconds(sec) } ; returns { stop() }
  LM.startListening = async function (s, cb) {
    if (s.mode === 'demo') return demoListen(s, cb);

    const wsUrl = trim(s.baseUrl).replace(/^http/, 'ws') + '/v1/stt/stream' + // ASSUMED endpoint
      '?model=' + encodeURIComponent(s.sttModel) + '&sample_rate=16000&encoding=pcm_s16le' +
      (s.apiKey ? '&token=' + encodeURIComponent(s.apiKey) : ''); // browsers can't set WS headers
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
    const ctx = new (window.AudioContext || window.webkitAudioContext)({ sampleRate: 16000 });
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(2048, 1, 1);
    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    let seconds = 0, open = false, stopped = false;

    ws.onopen = () => { open = true; };
    ws.onerror = () => cb.onError && cb.onError(new Error('STT connection error'));
    ws.onmessage = (ev) => {
      try {
        const m = JSON.parse(ev.data); // ASSUMED message: { type: 'partial'|'final', text }
        if (m.type === 'partial') cb.onPartial && cb.onPartial(m.text || '');
        else if (m.type === 'final' && m.text) cb.onFinal && cb.onFinal(m.text);
      } catch (e) {}
    };
    proc.onaudioprocess = (e) => {
      if (!open || stopped) return;
      const f = e.inputBuffer.getChannelData(0);
      const out = new Int16Array(f.length);
      for (let i = 0; i < f.length; i++) { const v = Math.max(-1, Math.min(1, f[i])); out[i] = v < 0 ? v * 0x8000 : v * 0x7fff; }
      ws.send(out.buffer);
      seconds += f.length / 16000;
      cb.onSeconds && cb.onSeconds(seconds);
    };
    src.connect(proc);
    proc.connect(ctx.destination);

    return {
      stop() {
        stopped = true;
        try { proc.disconnect(); src.disconnect(); } catch (e) {}
        stream.getTracks().forEach((t) => t.stop());
        try { ws.send(JSON.stringify({ type: 'end' })); } catch (e) {}
        setTimeout(() => { try { ws.close(); } catch (e) {} ctx.close(); }, 800);
      }
    };
  };

  function demoListen(s, cb) {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) throw new Error('Speech recognition is not supported in this browser. Use Chrome/Edge, or switch to API mode.');
    const r = new SR();
    r.continuous = true; r.interimResults = true; r.lang = s.lang;
    const t0 = performance.now();
    let on = true;
    const tick = setInterval(() => cb.onSeconds && cb.onSeconds((performance.now() - t0) / 1000), 500);
    r.onresult = (e) => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) cb.onFinal && cb.onFinal(t.trim()); else interim += t;
      }
      cb.onPartial && cb.onPartial(interim);
    };
    r.onerror = (e) => { if (e.error !== 'no-speech' && e.error !== 'aborted') cb.onError && cb.onError(new Error('Mic error: ' + e.error)); };
    r.onend = () => { if (on) { try { r.start(); } catch (e) {} } };
    r.start();
    return { stop() { on = false; clearInterval(tick); try { r.stop(); } catch (e) {} } };
  }

  /* ---------- File transcription ---------- */
  LM.transcribeFile = async function (file, s) {
    if (s.mode === 'demo') throw new Error('File transcription needs API mode (add your endpoint in Settings).');
    const fd = new FormData();
    fd.append('file', file);
    fd.append('model', s.sttModel);
    const res = await fetch(trim(s.baseUrl) + '/v1/stt', { method: 'POST', headers: auth(s), body: fd }); // ASSUMED
    if (!res.ok) throw new Error('Transcription failed: ' + res.status);
    const j = await res.json();
    return j.text || '';
  };

  /* ---------- Agent brain (optional LLM) ---------- */
  LM.reply = async function (history, s) {
    if (!s.llmUrl) return 'You said: ' + history[history.length - 1].content; // echo mode
    const res = await fetch(s.llmUrl, {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/json' }, s.llmKey ? { Authorization: 'Bearer ' + s.llmKey } : {}),
      body: JSON.stringify({
        model: s.llmModel,
        messages: [{ role: 'system', content: 'You are a concise voice assistant. Reply in one or two short spoken sentences.' }].concat(history)
      })
    });
    if (!res.ok) throw new Error('LLM failed: ' + res.status);
    const j = await res.json();
    return (j.choices && j.choices[0] && j.choices[0].message.content) || '';
  };
})();
