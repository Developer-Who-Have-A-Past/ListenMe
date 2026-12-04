(function () {
  const $ = (id) => document.getElementById(id);
  let settings = LM.loadSettings();
  let totalSecs = 0;      // audio seconds this session (TTS playback + mic streamed)
  let sttBase = 0;        // mic seconds from earlier listening runs
  let ttsSecs = 0;

  /* ---------- metrics ---------- */
  const fmt = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  function renderMetrics() {
    totalSecs = ttsSecs + sttBase;
    $('mSecs').textContent = fmt(totalSecs);
    $('mCost').textContent = '$' + ((totalSecs / 3600) * LM.SPECS.usdPerHour).toFixed(4);
  }
  const setFirst = (ms) => { $('mFirst').textContent = ms == null ? '–' : ms + ' ms'; };
  const say = (id, msg, err) => { const el = $(id); el.textContent = msg || ''; el.classList.toggle('err', !!err); };

  function refreshMode() {
    $('modeChip').textContent = settings.mode === 'api' ? 'API mode' : 'Demo mode';
  }
  refreshMode();

  /* ---------- tabs ---------- */
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
    document.querySelectorAll('.panel').forEach((p) => p.classList.toggle('active', p.id === t.dataset.tab));
  }));

  /* ---------- settings ---------- */
  const dlg = $('settings'), form = $('settingsForm');
  $('openSettings').addEventListener('click', () => {
    Object.keys(LM.defaults).forEach((k) => { if (form.elements[k]) form.elements[k].value = settings[k] || ''; });
    dlg.showModal();
  });
  form.addEventListener('submit', (e) => {
    if (e.submitter && e.submitter.value === 'save') {
      Object.keys(LM.defaults).forEach((k) => { if (form.elements[k]) settings[k] = form.elements[k].value.trim(); });
      LM.saveSettings(settings);
      refreshMode();
    }
  });

  /* ---------- Speak ---------- */
  let speaking = null;
  $('btnSpeak').addEventListener('click', async () => {
    const text = $('ttsText').value.trim();
    if (!text) return;
    say('ttsStatus', 'Generating…');
    try {
      speaking = LM.speak(text, settings, { onFirstAudio: (ms) => { setFirst(ms); say('ttsStatus', 'First audio in ' + ms + ' ms · playing'); } });
      const h = await speaking;
      ttsSecs += h.durationSec || 0; renderMetrics();
      say('ttsStatus', 'Done.');
    } catch (e) { say('ttsStatus', e.message, true); }
  });
  $('btnStopSpeak').addEventListener('click', () => { speechSynthesis.cancel(); document.querySelectorAll('audio').forEach((a) => a.pause()); });

  /* ---------- Listen ---------- */
  let listener = null, finalText = '', partial = '';
  const drawTranscript = () => {
    const el = $('transcript');
    el.textContent = '';
    el.append(document.createTextNode(finalText));
    if (partial) { const s = document.createElement('span'); s.className = 'partial'; s.textContent = partial; el.append(s); }
    el.scrollTop = el.scrollHeight;
  };
  function stopListening() {
    if (listener) { listener.stop(); listener = null; }
    $('btnListen').textContent = '🎤 Start listening'; $('btnListen').classList.remove('on');
  }
  $('btnListen').addEventListener('click', async () => {
    if (listener) { stopListening(); say('sttStatus', 'Stopped.'); return; }
    try {
      const base = sttBase; let run = 0;
      listener = await LM.startListening(settings, {
        onPartial: (t) => { partial = t; drawTranscript(); },
        onFinal: (t) => { finalText += (finalText ? ' ' : '') + t; partial = ''; drawTranscript(); },
        onSeconds: (sec) => { run = sec; sttBase = base + run; renderMetrics(); },
        onError: (e) => { say('sttStatus', e.message, true); stopListening(); }
      });
      $('btnListen').textContent = '■ Stop'; $('btnListen').classList.add('on');
      say('sttStatus', 'Listening…');
    } catch (e) { say('sttStatus', e.message, true); listener = null; }
  });
  $('btnClear').addEventListener('click', () => { finalText = ''; partial = ''; drawTranscript(); });
  $('btnCopy').addEventListener('click', () => { navigator.clipboard && navigator.clipboard.writeText(finalText).then(() => say('sttStatus', 'Copied.')); });
  $('fileIn').addEventListener('change', async (e) => {
    const f = e.target.files[0]; if (!f) return;
    say('sttStatus', 'Transcribing ' + f.name + '…');
    try {
      const t = await LM.transcribeFile(f, settings);
      finalText += (finalText ? '\n' : '') + t; drawTranscript(); say('sttStatus', 'Done.');
    } catch (err) { say('sttStatus', err.message, true); }
    e.target.value = '';
  });

  /* ---------- Voice Agent ---------- */
  let agentOn = false, agentListener = null, history = [], busy = false;
  const addMsg = (who, text) => {
    const d = document.createElement('div'); d.className = 'msg ' + who; d.textContent = text;
    $('chat').append(d); $('chat').scrollTop = $('chat').scrollHeight;
  };
  async function agentListen() {
    if (!agentOn) return;
    try {
      agentListener = await LM.startListening(settings, {
        onPartial: (t) => say('agentStatus', t ? '… ' + t : 'Listening…'),
        onFinal: async (text) => {
          if (busy || !text) return;
          busy = true;
          agentListener && agentListener.stop(); agentListener = null; // avoid hearing itself
          addMsg('user', text); history.push({ role: 'user', content: text });
          say('agentStatus', 'Thinking…');
          try {
            const reply = await LM.reply(history, settings);
            history.push({ role: 'assistant', content: reply }); addMsg('bot', reply);
            const h = await LM.speak(reply, settings, { onFirstAudio: setFirst });
            ttsSecs += h.durationSec || 0; renderMetrics();
          } catch (e) { say('agentStatus', e.message, true); }
          busy = false;
          if (agentOn) { say('agentStatus', 'Listening…'); agentListen(); }
        },
        onSeconds: (sec) => { /* counted in Listen tab only to keep the demo simple */ },
        onError: (e) => say('agentStatus', e.message, true)
      });
      say('agentStatus', 'Listening…');
    } catch (e) { say('agentStatus', e.message, true); agentOn = false; setAgentBtn(); }
  }
  function setAgentBtn() {
    $('btnAgent').textContent = agentOn ? '■ Stop agent' : '🎙 Start agent';
    $('btnAgent').classList.toggle('on', agentOn);
  }
  $('btnAgent').addEventListener('click', () => {
    agentOn = !agentOn; setAgentBtn();
    if (agentOn) agentListen();
    else { agentListener && agentListener.stop(); agentListener = null; speechSynthesis.cancel(); say('agentStatus', 'Stopped.'); }
  });
  $('btnAgentClear').addEventListener('click', () => { history = []; $('chat').textContent = ''; });

  /* ---------- PWA ---------- */
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
