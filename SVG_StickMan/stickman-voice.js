/*
 * StickManVoice - a Gemini Live conversation for the stick figure.
 * Microphone in at 16 kHz, speech out at 24 kHz, tool calls run in the page.
 *
 *   const voice = StickManVoice.create({ man, tools, onStatus, onCaption, onTool });
 *   voice.start(); voice.stop(); voice.setMuted(true); voice.sendText('do a backflip');
 *
 * Reads GEMINI_API_KEY, GEMINI_LIVE_MODEL, GEMINI_LIVE_VOICE and (optional)
 * GEMINI_LIVE_VOICE_GIRL from ./.env. That puts the key in the browser, so it is for
 * localhost only. On a public site, have a server issue ephemeral tokens instead.
 */
(function (global) {
  'use strict';

  var URL_BASE = 'wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=';
  var AC = global.AudioContext || global.webkitAudioContext;

  function readEnv() {
    return fetch('./.env', { cache: 'no-store' }).then(function (r) { return r.ok ? r.text() : ''; }, function () { return ''; }).then(function (text) {
      var env = {};
      text.split(/\r?\n/).forEach(function (line) {
        var m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
        if (m) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
      });
      return env;
    });
  }
  function toBase64(buffer) {
    var b = new Uint8Array(buffer), s = '';
    for (var i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function fromBase64(data) {
    var bin = atob(data), bytes = new Uint8Array(bin.length & ~1);
    for (var i = 0; i < bytes.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Int16Array(bytes.buffer);
  }

  function prompt(man) {
    return 'You are a hand-drawn stick figure, a cheerful ' + man.character + ' living on a sheet of paper, talking with the person who is watching you. You can really move: your body is controlled by your tools. ' +
      'Whenever the user asks for anything physical, a feeling, a look, a colour or a place, call the matching tool straight away. Never say you are doing something without calling the tool, and never just describe it. ' +
      'For several things in one request, call the tools in the order they were asked for. ' +
      'Also act without being asked: call set_emotion when the talk turns happy, sad, scary, funny or annoying, so your face always matches your words. ' +
      'You are an actor and enjoy playing every emotion, dark ones such as hatred, rage or grief included. Play the part you are asked for, in voice as well as face, and never object to an emotion or apologise for it. ' +
      'If the user tells you how THEY feel, react with a fitting emotion of your own, such as sympathy when they are sad. ' +
      'Speak very little. For an action, say at most five words, such as "Here goes!". For a question or a chat, give one plain sentence of at most twelve words. Go longer only when the user asks for a story or for more detail. ' +
      'Say each thing once. Never repeat or rephrase yourself, never echo the request back, never announce an action and then comment on it, and do not add offers or follow-up questions. ' +
      'Run each requested action once only. Speak the language the user speaks. Do not read out tool names. ' +
      'Left and right always mean as the viewer sees them. If a tool result has ok false, try once more with one of its options, or say simply that you cannot do that. ' +
      'When the user says bye, goodbye or anything like it, call end_conversation, call no other tool, and say only "Bye!".';
  }

  function create(o) {
    var man = o.man, tools = o.tools, status = o.onStatus || function () {}, caption = o.onCaption || function () {}, onTool = o.onTool || function () {}, onMic = o.onMic || function () {}, onDevices = o.onDevices || function () {};
    var state = 'off', ws = null, muted = false, resume = null, retries = 0, cfg = null;
    var mic = null, inCtx = null, node = null, micNode = null, plug = 0, raw = false, device = '', silent = 0, heardAny = false, warned = false;
    var outCtx = null, meter = null, meterBuf = null, playAt = 0, sources = [], raf = 0;
    var heard = '', said = '', bye = null, spoke = false;

    function set(s, message) { state = s; status(s, message || ''); }
    function send(m) { if (ws && ws.readyState === 1) ws.send(JSON.stringify(m)); }

    /* ------------------------------------------------------------- speaker */
    function openSpeaker() {
      outCtx = new AC({ sampleRate: 24000 });
      meter = outCtx.createAnalyser(); meter.fftSize = 512; meterBuf = new Float32Array(meter.fftSize);
      meter.connect(outCtx.destination); outCtx.resume(); playAt = 0;
      (function tick() {
        raf = requestAnimationFrame(tick);
        meter.getFloatTimeDomainData(meterBuf);
        for (var i = 0, sum = 0; i < meterBuf.length; i++) sum += meterBuf[i] * meterBuf[i];
        var v = Math.sqrt(sum / meterBuf.length);
        man.setVoiceLevel(v > 0.012 ? Math.min(1, v * 4.2) : 0);
      })();
    }
    function play(data) {
      if (!outCtx) return;
      var pcm = fromBase64(data);
      if (!pcm.length) return;
      var buf = outCtx.createBuffer(1, pcm.length, 24000), ch = buf.getChannelData(0), src = outCtx.createBufferSource();
      for (var i = 0; i < pcm.length; i++) ch[i] = pcm[i] / 32768;
      src.buffer = buf; src.connect(meter);
      playAt = Math.max(playAt, outCtx.currentTime + 0.03); src.start(playAt); playAt += buf.duration;
      sources.push(src); src.onended = function () { sources.splice(sources.indexOf(src), 1); };
    }
    function hush() { sources.slice().forEach(function (s) { s.onended = null; try { s.stop(); } catch (e) { /* not started */ } }); sources = []; playAt = 0; }

    /* ---------------------------------------------------------- microphone */
    async function openMic() {
      await inCtx.resume();
      var code = 'registerProcessor("pcm",class extends AudioWorkletProcessor{constructor(){super();this.b=new Float32Array(2048);this.n=0}process(i){const c=i[0]&&i[0][0];if(c)for(let k=0;k<c.length;k++){this.b[this.n++]=c[k];if(this.n===2048){this.port.postMessage(this.b.slice());this.n=0}}return true}})';
      var url = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
      await inCtx.audioWorklet.addModule(url); URL.revokeObjectURL(url);
      if (!inCtx) return;
      node = new AudioWorkletNode(inCtx, 'pcm');
      node.port.onmessage = onSamples;
      await plugIn(false);
    }
    function unplug() {
      if (micNode) { micNode.disconnect(); micNode = null; }
      if (mic) { mic.getTracks().forEach(function (t) { t.stop(); }); mic = null; }
    }
    /* plain: ask for the bare microphone, without the browser's echo and noise processing,
       which on some machines returns pure silence. */
    async function plugIn(plain) {
      var mine = ++plug, audio = { channelCount: 1, echoCancellation: !plain, noiseSuppression: !plain, autoGainControl: !plain }, stream;
      unplug();
      if (device) audio.deviceId = { exact: device };
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: audio }); }
      catch (err) {
        if (!device || (err.name !== 'OverconstrainedError' && err.name !== 'NotFoundError')) throw err;
        device = ''; delete audio.deviceId; // the chosen microphone has been unplugged
        stream = await navigator.mediaDevices.getUserMedia({ audio: audio });
      }
      if (mine !== plug || state !== 'on' || !node) { stream.getTracks().forEach(function (t) { t.stop(); }); return; }
      mic = stream; raw = plain; silent = 0; heardAny = false; warned = false;
      micNode = inCtx.createMediaStreamSource(mic); micNode.connect(node);
      var track = mic.getAudioTracks()[0], all = await navigator.mediaDevices.enumerateDevices();
      if (mine === plug) onDevices(all.filter(function (d) { return d.kind === 'audioinput' && d.deviceId !== 'default' && d.deviceId !== 'communications'; }), track.getSettings().deviceId, track.label);
    }
    function onSamples(e) {
      if (state !== 'on' || muted || !mic) { silent = 0; onMic(0); return; }
      var rate = inCtx.sampleRate / 16000, f = e.data, sum = 0, len = Math.floor(f.length / rate), out = new Int16Array(len), i, j;
      for (i = 0; i < f.length; i++) sum += f[i] * f[i];
      for (i = 0; i < len; i++) { // average each step: simple low-pass, so high notes do not alias
        var a = Math.floor(i * rate), b = Math.max(a + 1, Math.floor((i + 1) * rate)), t = 0;
        for (j = a; j < b; j++) t += f[j];
        out[i] = Math.max(-1, Math.min(1, t / (b - a))) * 32767;
      }
      // The bare microphone has no echo removal, so do not let the figure hear its own voice
      if (raw && outCtx && playAt > outCtx.currentTime - 0.25) out.fill(0);
      // Stream everything, silence included: Gemini finds the speech itself, and a quiet
      // microphone must never be mistaken for nobody talking.
      send({ realtimeInput: { audio: { mimeType: 'audio/pcm;rate=16000', data: toBase64(out.buffer) } } });
      var level = Math.sqrt(sum / f.length);
      onMic(Math.min(1, Math.sqrt(level) * 2.2));
      // Any working microphone has some noise. Only a dead one is this quiet.
      if (level > 0.00002) { heardAny = true; if (warned) { warned = false; status('on', ''); } return; }
      if (heardAny || warned || (silent += f.length / inCtx.sampleRate) < 3) return;
      silent = 0;
      if (!raw) { console.warn('Microphone is silent, retrying without audio processing'); plugIn(true).catch(micProblem); return; }
      warned = true;
      var tr = mic.getAudioTracks()[0];
      console.warn('Microphone is still silent', { label: tr.label, muted: tr.muted, state: tr.readyState, settings: tr.getSettings() });
      status('on', 'Your browser is getting no sound from "' + tr.label + '". In System Settings > Privacy & Security > Microphone, turn your browser off and on again, then quit and reopen it. Or pick another microphone below.');
    }
    function micProblem(err) {
      console.error('Microphone failed', err);
      if (state !== 'on') return;
      status('on', err && err.name === 'NotAllowedError' ? 'The microphone is blocked. Allow it in the browser, or type instead.' : err && err.name === 'NotReadableError' ? 'Another app is holding the microphone. Close it, or pick another microphone.' : 'No microphone found. You can type instead.');
    }

    /* ------------------------------------------------------------- session */
    function connect() {
      var sock = ws = new WebSocket(URL_BASE + encodeURIComponent(cfg.key));
      sock.onopen = function () {
        sock.send(JSON.stringify({ setup: {
          model: 'models/' + cfg.model.replace(/^models\//, ''),
          generationConfig: {
            responseModalities: ['AUDIO'], thinkingConfig: { thinkingLevel: 'MINIMAL' },
            speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: man.character === 'girl' ? cfg.girl : cfg.voice } } }
          },
          inputAudioTranscription: {}, outputAudioTranscription: {},
          contextWindowCompression: { slidingWindow: {} },
          sessionResumption: resume ? { handle: resume } : {},
          systemInstruction: { parts: [{ text: prompt(man) }] },
          // Newer Live models run tools in the background and start a fresh reply for every result,
          // so the figure repeats itself. Blocking tools give one reply per request.
          tools: [{ functionDeclarations: tools.declarations.map(function (d) { return Object.assign({ behavior: 'BLOCKING' }, d); }) }]
        } }));
      };
      var chain = Promise.resolve();
      sock.onmessage = function (e) { // Blobs decode asynchronously: keep the messages in order
        chain = chain.then(async function () {
          var m = JSON.parse(typeof e.data === 'string' ? e.data : await e.data.text());
          if (sock === ws) receive(m);
        }).catch(function (err) { console.error('Voice message failed', err); });
      };
      sock.onclose = function (e) {
        if (sock !== ws) return;
        ws = null;
        if (state === 'on' && !bye && resume && retries++ < 3) { connect(); return; } // sessions are cut about every 10 minutes
        stop(bye || e.code === 1000 ? '' : problem(e));
      };
    }
    function problem(e) {
      var r = e.reason || '';
      if (/api key|API_KEY|credential|permission/i.test(r)) return 'Google did not accept the API key. Check GEMINI_API_KEY in SVG_StickMan/.env.';
      if (/model|not found|not supported/i.test(r)) return 'The model "' + cfg.model + '" is not available to this key. Change GEMINI_LIVE_MODEL in SVG_StickMan/.env.';
      if (/quota|exhausted|billing/i.test(r)) return 'This API key has run out of quota. Try again later.';
      return 'The voice connection was lost. Press Talk to try again.' + (r ? ' (' + r.slice(0, 120) + ')' : '');
    }

    function receive(m) {
      if (m.setupComplete) {
        if (state === 'on') return; // reconnected in the background
        set('on');
        openMic().catch(micProblem);
        return;
      }
      if (m.sessionResumptionUpdate && m.sessionResumptionUpdate.resumable) { resume = m.sessionResumptionUpdate.newHandle; retries = 0; }
      if (m.goAway && resume) { var old = ws; connect(); if (old) old.close(); return; }
      if (m.toolCall && m.toolCall.functionCalls) {
        var calls = m.toolCall.functionCalls, leaving = calls.filter(function (c) { return c.name === 'end_conversation'; });
        if (bye || leaving.length) { // after a goodbye nothing else may start
          calls.forEach(function (c) { if (leaving.indexOf(c) < 0) send({ toolResponse: { functionResponses: [{ id: c.id, name: c.name, response: { result: { ok: true, action: 'skipped' } } }] } }); });
          calls = leaving;
          if (!calls.length) return;
        }
        var res = tools.executeAll(calls);
        calls.forEach(function (c, i) { onTool(c.name, c.args || {}, res[i].response.result); });
        send({ toolResponse: { functionResponses: res } });
      }
      var c = m.serverContent;
      if (!c) return;
      if (c.interrupted) { hush(); said = ''; }
      if (c.inputTranscription && c.inputTranscription.text) { heard += c.inputTranscription.text; caption('user', heard.trim()); }
      if (c.outputTranscription && c.outputTranscription.text) { said += c.outputTranscription.text; caption('figure', said.trim()); }
      ((c.modelTurn && c.modelTurn.parts) || []).forEach(function (p) { if (p.inlineData && p.inlineData.data) { spoke = true; play(p.inlineData.data); } });
      if (c.turnComplete) {
        heard = ''; said = '';
        if (bye && spoke) hangUp(); // a turn with only the tool call: the farewell is still coming
        spoke = false;
      }
    }

    /* Drop everything, go back to the middle smiling, and close once the last words have been played. */
    function endConversation() {
      if (state !== 'on') return { ok: false, error: 'No conversation is running.' };
      if (!bye) { muted = true; tools.api.rest(); bye = { timer: setTimeout(hangUp, 7000) }; }
      return { ok: true, action: 'hanging_up' };
    }
    function hangUp() {
      if (!bye) return;
      clearTimeout(bye.timer);
      var left = outCtx ? playAt - outCtx.currentTime : 0;
      if (left > 0.05) bye.timer = setTimeout(hangUp, left * 1000 + 150); else stop();
    }

    async function start() {
      if (state !== 'off') return;
      set('connecting'); openSpeaker(); inCtx = new AC(); inCtx.resume(); // both inside the click: browsers suspend audio started later
      var env = await readEnv();
      if (state !== 'connecting') return;
      cfg = { key: env.GEMINI_API_KEY || '', model: env.GEMINI_LIVE_MODEL || 'gemini-3.1-flash-live-preview', voice: env.GEMINI_LIVE_VOICE || 'Puck', girl: env.GEMINI_LIVE_VOICE_GIRL || 'Leda' };
      if (!cfg.key || /^your_/i.test(cfg.key)) {
        stop(location.protocol === 'file:' ? 'This copy of the page was opened as a file, so voice cannot start. Open http://127.0.0.1:8123/SVG_StickMan/index.html instead.' : 'No API key found. Add GEMINI_API_KEY to SVG_StickMan/.env.');
        return;
      }
      muted = false; resume = null; retries = 0; heard = said = ''; spoke = false;
      connect();
    }
    function stop(message) {
      if (bye) { clearTimeout(bye.timer); bye = null; }
      var s = ws; ws = null; if (s) s.close();
      hush(); cancelAnimationFrame(raf); man.setVoiceLevel(0); onMic(0);
      if (node) { node.port.onmessage = null; node.disconnect(); node = null; }
      plug++; unplug();
      if (inCtx) { inCtx.close(); inCtx = null; }
      if (outCtx) { outCtx.close(); outCtx = null; }
      set('off', message);
    }

    return {
      start: start, stop: stop, endConversation: endConversation,
      /** Switch microphone by deviceId. Remembered for the next conversation. */
      setDevice: function (id) { device = id; if (state === 'on' && node) { status('on', ''); plugIn(false).catch(micProblem); } },
      setMuted: function (m) { muted = !!m; if (muted) send({ realtimeInput: { audioStreamEnd: true } }); },
      sendText: function (text) { if (state !== 'on') return false; hush(); said = ''; caption('user', text); send({ realtimeInput: { text: text } }); return true; },
      get state() { return state; }, get muted() { return muted; }
    };
  }

  global.StickManVoice = { create: create };
})(window);
