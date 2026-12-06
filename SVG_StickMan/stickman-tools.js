/*
 * StickManTools - the functions a voice agent can call.
 *
 *   const tools = StickManTools.create(man, hooks);
 *   tools.declarations            // hand these to the agent (Gemini function declarations)
 *   tools.execute(name, args)     // run one call, returns a plain JSON result at once
 *   tools.api.doMove('dance')     // or call the same functions from your own code
 *
 * Calls never block: physical actions join a queue and play one after another, so
 * "somersault, then dance, then bow" works as three calls in a row. Expressions,
 * looks and colours happen straight away.
 *
 * "left" and "right" always mean the viewer's left and right.
 */
(function (global) {
  'use strict';

  var StickMan = global.StickMan, gsap = global.gsap;
  var MAX_QUEUE = 12;

  /* ----------------------------------------------------------------- lookup */

  function words(s) { return String(s == null ? '' : s).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim(); }

  /* Agents do not always send the exact enum value, so accept labels and near words too. */
  function find(map, asked) {
    var q = words(asked), keys = Object.keys(map).filter(function (k) { return !map[k].hidden; });
    if (!q) return null;
    function by(test) { for (var i = 0; i < keys.length; i++) if (test(keys[i], map[keys[i]])) return keys[i]; return null; }
    function tight(s) { return words(s).replace(/ /g, ''); }
    return by(function (k) { return tight(k) === tight(q); }) ||
      by(function (k, d) { return tight(d.label) === tight(q); }) ||
      by(function (k, d) { return (' ' + (d.also || '') + ' ').indexOf(' ' + q + ' ') >= 0; }) ||
      (q.length > 3 ? by(function (k, d) { return words(k).indexOf(q) === 0 || words(d.label).indexOf(q) === 0; }) : null);
  }
  function visible(map) { return Object.keys(map).filter(function (k) { return !map[k].hidden; }); }
  function clamp(v, a, b, dflt) { v = Number(v); return isFinite(v) ? Math.min(b, Math.max(a, v)) : dflt; }
  function fail(message, options) { var r = { ok: false, error: message }; if (options) r.options = options; return r; }

  var paint = null;
  function toHex(colour) {
    paint = paint || document.createElement('canvas').getContext('2d');
    var c = String(colour || '').trim().toLowerCase();
    if (!global.CSS || !CSS.supports('color', c)) c = c.replace(/\s+/g, '');
    if (!CSS.supports('color', c)) return null;
    paint.fillStyle = '#000000'; paint.fillStyle = c;
    return /^#[0-9a-f]{6}$/.test(paint.fillStyle) ? paint.fillStyle : null;
  }

  /* ------------------------------------------------------------ pose tables */

  var ARM = {
    down: { A: 26, B: 14 }, out: { A: 88, B: 4 }, up: { A: 110, B: 20 }, bent: { A: 72, B: 66 }, behind_back: { A: 20, B: -30, Z: -1 },
    on_hip: { at: { L: [180, 470], R: [388, 470] }, fold: -1 }, on_chest: { at: { L: [290, 386], R: [250, 392] }, fold: -1 }, on_belly: { at: { L: [246, 446], R: [300, 446] }, fold: -1 },
    on_head: { at: { L: [120, 146], R: [424, 146] }, fold: 1 }, over_eye: { at: { L: [216, 190], R: [320, 184] }, fold: 1 }, over_mouth: { at: { L: [246, 284], R: [286, 284] }, fold: -1 }
  };
  var HAND = { open: { f: [1, 1, 1], spread: 0.9 }, wide: { f: [1.1, 1.1, 1.1], spread: 1.35 }, fist: { f: [0.25, 0.3, 0.25], spread: 0.6 }, point: { f: [0.2, 1.3, 0.2], spread: 0.4, aim: true }, two_fingers: { f: [0.15, 1.2, 1.2], spread: 0.8 } };
  var LEG = { down: 1, lifted: 1, out_to_side: 1, kicked_back: 1 };
  var STANCE = { normal: [-92, 66], apart: [-140, 114], together: [-62, 36] };
  var MOUTH = {
    smile: { smile: 1.1, open: 0 }, big_smile: { smile: 1.1, open: 0.5, flat: 0.6, teeth: 0.7 }, frown: { smile: -0.8, mouthW: 0.7, open: 0 }, open: { smile: 0.2, open: 0.8, round: 0.9, mouthW: 0.45, tongue: 1 },
    straight: { smile: 0.05, mouthW: 0.6, open: 0, wavy: 0 }, tongue_out: { smile: 1, open: 0.25, blep: 1 }, gritted_teeth: { smile: 0.1, open: 0.75, grit: 1, mouthW: 0.8 }
  };
  var CLEAR_MOUTH = { open: 0, round: 0, flat: 0, teeth: 0, grit: 0, blep: 0, wavy: 0, tongue: 0, mouthW: 1 };
  var NO_FX = { heart: 0, star: 0, spiral: 0, cross: 0, wide: 0, lid: 0, eye: 0, pupil: 1 };
  var EYES = {
    open: {}, closed: { eye: 1, curve: -0.7 }, happy_closed: { eye: 1, curve: 1 }, wide: { wide: 1, pupil: 0.75 }, half_closed: { lid: 0.5 }, big: { pupil: 1.5 },
    wink_left: { eyeL: 1, curveL: 1 }, wink_right: { eyeR: 1, curveR: 1 }, hearts: { heart: 1 }, stars: { star: 1 }, dizzy: { spiral: 1 }, squeezed: { cross: 1 }
  };
  var BROWS = { hidden: { brow: 0 }, raised: { brow: 1, browY: -12, browA: 0 }, angry: { brow: 1, browY: 6, browA: -28 }, worried: { brow: 1, browY: -4, browA: 24 }, one_raised: { brow: 1, browLY: 4, browRY: -15, browA: 0 } };
  var LOOK_AT = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1], up_left: [-0.75, -0.75], up_right: [0.75, -0.75], down_left: [-0.75, 0.75], down_right: [0.75, 0.75], viewer: [0, 0] };
  var PLACE = { far_left: 0, left: 0.25, center: 0.5, right: 0.75, far_right: 1 };
  var EFFECTS = { hearts: ['heart', {}], stars: ['star', {}], sparkles: ['spark', {}], music_notes: ['note', {}], confetti: ['confetti', { from: 'sky' }], tears: ['tear', { from: 'eyes' }], question_marks: ['question', {}], exclamation: ['bang', {}], steam: ['steam', { from: 'ears' }], sweat: ['sweat', { from: 'brow' }], zzz: ['z', { from: 'side' }], broken_hearts: ['broken', {}], light_bulb: ['bulb', { from: 'side' }], scribbles: ['scribble', {}], dust: ['puff', { from: 'feet' }] };
  var PAINT = { line: 'ink', background: 'paper', skin: 'skin', hair: 'hair', shirt: 'shirt', shorts: 'shorts', shoes: 'shoes', hair_ties: 'bow', mouth: 'mouth', tears: 'tear', hearts: 'warm' };
  var SPEED = { very_slow: 0.3, slow: 0.6, normal: 1, fast: 1.4 };

  /* ---------------------------------------------------------------- factory */

  /*
   * hooks (all optional) let the page keep its own controls in step:
   *   before()               called before every action
   *   looks                  { name: look } presets for set_style
   *   setLook(look, name)    setSpeed(value)    setSize(value)
   *   endConversation()      hang up the voice session
   */
  function create(man, hooks) {
    hooks = hooks || {};
    var queue = [], running = null, turn = 0, frozen = false, speed = 1, batch = null;
    var setLook = hooks.setLook || function (l) { man.setLook(l); };
    var setSpeed = hooks.setSpeed || function (v) { man.speed = v; gsap.globalTimeline.timeScale(v); };
    var setSize = hooks.setSize || function () {};
    var looks = hooks.looks || { Original: StickMan.LOOK };

    function wait(s) { return new Promise(function (res) { gsap.delayedCall(s, res); }); }

    function pump() {
      if (running || !queue.length) return;
      var mine = turn, step = running = queue.shift();
      Promise.resolve().then(function () { return mine === turn ? step.run() : true; }).catch(function () { return false; }).then(function (done) {
        if (mine !== turn) return;                // something newer took over
        running = null;
        if (done === false) queue = [];           // the user grabbed or clicked the figure
        pump();
      });
    }
    function clear() { turn++; queue = []; running = null; }
    /* Queue a physical action. `now` drops whatever is playing. */
    function act(name, when, run, info) {
      if (frozen) api.setPaused(false);
      if (when === 'now') clear();
      else if (queue.length >= MAX_QUEUE) return fail('Too many actions are waiting. Let some finish, or call stop.');
      var waits = !!running || queue.length > 0;
      queue.push({ name: name, run: run });
      if (batch) batch.acted = true;
      pump();
      return Object.assign({ ok: true, action: name, status: waits ? 'queued' : 'started' }, info);
    }
    function sideKeys(side) { return side === 'both' ? ['L', 'R'] : side === 'left' ? ['L'] : side === 'right' ? ['R'] : null; }
    function strike(pose, seconds) {
      if (man.move && man.move !== 'posed') man.stop();
      man.hold(true);
      return man.pose(pose, seconds || 0.4).then(function () { return wait(queue.length ? 0.7 : 0); });
    }

    var api = {
      /* ---- feelings and face ---- */
      setEmotion: function (emotion, when) {
        var k = find(StickMan.EMOTIONS, emotion);
        if (!k) return fail('Unknown emotion: ' + emotion, visible(StickMan.EMOTIONS));
        // "do a flip and then be sad": an emotion asked for after a move in the same breath waits its turn
        if (when === 'next' || (!when && batch && batch.acted)) return act('emotion:' + k, 'next', function () { man.emote(k); return wait(queue.length ? 2.2 : 0); }, { emotion: k });
        man.emote(k);
        if (batch) { // and a move asked for after an emotion gives it a moment to read
          if (!running && !queue.length) { queue.push({ name: 'emotion:' + k, run: function () { return wait(queue.length ? 1.4 : 0); } }); pump(); }
        }
        return { ok: true, action: 'emotion', emotion: k, status: 'started' };
      },
      changeFace: function (o) {
        o = o || {};
        var p = {}, bad = null;
        [['eyes', EYES, NO_FX], ['mouth', MOUTH, CLEAR_MOUTH], ['eyebrows', BROWS, {}]].forEach(function (q) {
          var v = o[q[0]];
          if (v == null) return;
          if (!q[1][v]) { bad = fail('Unknown ' + q[0] + ': ' + v, Object.keys(q[1])); return; }
          Object.assign(p, StickMan.expand(q[2]), StickMan.expand(q[1][v]));
        });
        if (bad) return bad;
        if (o.blushing != null) p.blush = o.blushing ? 1 : 0;
        if (o.crying != null) p.tears = o.crying ? 1 : 0;
        if (!Object.keys(p).length) return fail('Say which part of the face to change: eyes, mouth, eyebrows, blushing or crying.');
        man.setFace(p);
        return { ok: true, action: 'face_changed' };
      },
      look: function (direction, seconds) {
        var d = LOOK_AT[direction];
        if (!d) return fail('Unknown direction: ' + direction, Object.keys(LOOK_AT));
        man.glance(d[0], d[1], 0, clamp(seconds, 0.5, 15, 2.5));
        return { ok: true, action: 'look', direction: direction };
      },
      tiltHead: function (direction, seconds) {
        if (direction !== 'left' && direction !== 'right') return fail('Tilt left or right.', ['left', 'right']);
        man.glance(0, 0, direction === 'left' ? -15 : 15, clamp(seconds, 0.5, 15, 2.5));
        return { ok: true, action: 'tilt_head', direction: direction };
      },
      blink: function (times) { times = Math.round(clamp(times, 1, 6, 2)); man.blink(times); return { ok: true, action: 'blink', times: times }; },

      /* ---- whole body ---- */
      doMove: function (move, o) {
        o = o || {};
        var k = find(StickMan.MOVES, move);
        if (!k) return fail('Unknown move: ' + move, visible(StickMan.MOVES));
        var times = Math.round(clamp(o.times, 1, 10, 1)), dir = o.direction === 'left' ? -1 : o.direction === 'right' ? 1 : 0;
        return act(k, o.when, async function () {
          var mine = turn;
          for (var i = 0; i < times; i++) { if (!await man.play(k, dir ? { dir: dir } : {})) return false; if (mine !== turn) return true; }
          return true;
        }, { times: times });
      },
      walk: function (direction, distance, run, when) {
        if (direction !== 'left' && direction !== 'right') return fail('Walk left or right.', ['left', 'right']);
        var f = direction === 'left' ? -1 : 1, size = { little: 0.16, medium: 0.35, far: 1 }[distance] || 0.35;
        return act(run ? 'run' : 'walk', when, function () { return man.walkTo(man.state.x + f * size * (man.bounds[1] - man.bounds[0]), { run: !!run }); }, { direction: direction });
      },
      goTo: function (place, run, when) {
        if (!(place in PLACE)) return fail('Unknown place: ' + place, Object.keys(PLACE));
        return act('go_to:' + place, when, function () { return man.walkTo(man.bounds[0] + PLACE[place] * (man.bounds[1] - man.bounds[0]), { run: !!run }); });
      },

      /* ---- single limbs, held until the next emotion or move ---- */
      moveArm: function (side, position, hand, when) {
        var ks = sideKeys(side), a = ARM[position || 'up'], h = hand ? HAND[hand] : HAND.open;
        if (!ks) return fail('Which arm?', ['left', 'right', 'both']);
        if (!a) return fail('Unknown arm position: ' + position, Object.keys(ARM));
        if (!h) return fail('Unknown hand shape: ' + hand, Object.keys(HAND));
        var p = {};
        ks.forEach(function (k) {
          if (a.at) Object.assign(p, StickMan.reach(k, a.at[k][0], a.at[k][1], a.fold));
          else { p['arm' + k + 'A'] = a.A; p['arm' + k + 'B'] = a.B; p['arm' + k + 'Z'] = a.Z || 0; }
          h.f.forEach(function (v, i) { p['f' + (i + 1) + k] = v; });
          p['spread' + k] = h.spread; p['hand' + k] = h.aim ? -StickMan.REF[k].digits[1].a : 0;
        });
        return act('move_arm', when, function () { return strike(p); }, { side: side, position: position || 'up' });
      },
      moveLeg: function (side, position, when) {
        var k = side === 'left' ? 'L' : side === 'right' ? 'R' : null;
        if (!k) return fail('Which leg? One leg has to stay on the ground.', ['left', 'right']);
        if (!LEG[position]) return fail('Unknown leg position: ' + position, Object.keys(LEG));
        var s = k === 'L' ? -1 : 1, home = k === 'L' ? -92 : 66, other = k === 'L' ? 'R' : 'L', p = {}, f = 'foot' + k;
        p[f + 'D'] = s; p['footLeaf' + k] = 0; p['knee' + k] = s; p[f + 'X'] = home; p[f + 'Y'] = 0; p[f + 'R'] = 0;
        // put the other foot down so there is something to stand on
        p['foot' + other + 'X'] = k === 'L' ? 66 : -92; p['foot' + other + 'Y'] = 0; p['foot' + other + 'R'] = 0; p['footLeaf' + other] = 0; p['knee' + other] = -s;
        if (position === 'lifted') { p[f + 'Y'] = -72; p[f + 'X'] = home + s * 12; p[f + 'R'] = -12; }
        if (position === 'out_to_side') { p[f + 'Y'] = -78; p[f + 'X'] = home + s * 92; p[f + 'R'] = 8; }
        if (position === 'kicked_back') { p[f + 'X'] = home + s * 94; p[f + 'Y'] = -134; p[f + 'R'] = 90; p['footLeaf' + k] = 1; p['knee' + k] = -s; }
        return act('move_leg', when, function () { return strike(p); }, { side: side, position: position });
      },
      setStance: function (o) {
        o = o || {};
        var p = {};
        if (o.feet != null) { if (!STANCE[o.feet]) return fail('Unknown feet: ' + o.feet, Object.keys(STANCE)); Object.assign(p, { footLX: STANCE[o.feet][0], footRX: STANCE[o.feet][1], footLY: 0, footRY: 0, footLR: 0, footRR: 0, footLeafL: 0, footLeafR: 0, kneeL: -1, kneeR: 1 }); }
        if (o.lean != null) p.torso = { left: -16, right: 16, none: 0 }[o.lean] || 0;
        if (o.crouch != null) p.hipY = o.crouch ? 64 : -5;
        if (o.face != null) p.turn = { left: -0.85, right: 0.85, viewer: 0 }[o.face] || 0;
        if (!Object.keys(p).length) return fail('Give at least one of feet, lean, crouch or face.');
        return act('set_stance', o.when, function () { return strike(p, 0.5); });
      },

      /* ---- control ---- */
      stop: function () {
        clear();
        if (frozen) api.setPaused(false);
        man.stop(); man.emote(man.emotion, { faceOnly: true });
        return { ok: true, action: 'stopped' };
      },
      setPaused: function (paused) {
        frozen = !!paused;
        if (frozen) { man.speed = 0; gsap.globalTimeline.timeScale(0.0001); } else setSpeed(speed);
        return { ok: true, action: frozen ? 'frozen' : 'moving' };
      },
      /** Drop everything and go back to the middle with a plain smile. Keeps colours, size and character. */
      rest: function () {
        clear(); speed = 1; api.setPaused(false);
        man.stop(); man.emote('smile');
        return api.goTo('center');
      },
      reset: function () {
        clear(); speed = 1; api.setPaused(false);
        man.stop(); man.emote('smile');
        setSize(1); gsap.to(man.state, { scale: 1, duration: 0.4 });
        setLook(Object.assign({}, StickMan.LOOK), 'Original');
        return api.goTo('center');
      },

      /* ---- appearance ---- */
      setCharacter: function (character) {
        if (character === 'other') character = man.character === 'girl' ? 'boy' : 'girl';
        if (!StickMan.CHARACTERS[character]) return fail('Unknown character: ' + character, Object.keys(StickMan.CHARACTERS));
        if (man.character !== character) { man.setCharacter(character); man.fx('spark', { n: 6 }); }
        return { ok: true, action: 'character', character: character };
      },
      setStyle: function (style) {
        var name = Object.keys(looks).filter(function (n) { return words(n) === words(style); })[0];
        if (!name) return fail('Unknown style: ' + style, Object.keys(looks).map(function (n) { return words(n).replace(/ /g, '_'); }));
        setLook(Object.assign({}, StickMan.LOOK, looks[name]), name);
        return { ok: true, action: 'style', style: name };
      },
      setColour: function (part, colour) {
        if (!PAINT[part]) return fail('Unknown part: ' + part, Object.keys(PAINT));
        var hex = toHex(colour), l = {};
        if (!hex) return fail('Not a colour: ' + colour + '. Use a CSS colour name or #rrggbb.');
        l[PAINT[part]] = hex; setLook(l);
        return { ok: true, action: 'colour', part: part, colour: hex };
      },
      setSize: function (size) {
        var now = man.state.scale, v = { tiny: 0.4, small: 0.65, normal: 1, big: 1.15, smaller: now * 0.78, bigger: now * 1.25 }[size];
        if (!v) return fail('Unknown size: ' + size, ['tiny', 'small', 'normal', 'big', 'smaller', 'bigger']);
        v = clamp(v, 0.35, 1.2, 1); setSize(v);
        gsap.to(man.state, { scale: v, duration: 0.45, ease: 'back.out(1.8)' });
        return { ok: true, action: 'size', size: Math.round(v * 100) / 100 };
      },
      setSpeed: function (s) {
        if (!SPEED[s]) return fail('Unknown speed: ' + s, Object.keys(SPEED));
        speed = SPEED[s]; frozen = false; setSpeed(speed);
        return { ok: true, action: 'speed', speed: s };
      },
      showEffect: function (effect, amount) {
        var e = EFFECTS[effect];
        if (!e) return fail('Unknown effect: ' + effect, Object.keys(EFFECTS));
        var count = ({ few: 3, some: 8, lots: 20 }[amount] || 8) * (effect === 'confetti' ? 4 : 1);
        if (effect === 'exclamation' || effect === 'light_bulb') count = 1;
        // spread the rest over a second so they do not come out as one lump
        if (effect === 'confetti') man.fx(e[0], Object.assign({ n: count }, e[1]));
        else for (var i = 0; i < count; i++) gsap.delayedCall(i * Math.min(0.12, 1.4 / count), function () { man.fx(e[0], Object.assign({}, e[1])); });
        return { ok: true, action: 'effect', effect: effect };
      },
      showWords: function (text) {
        text = String(text || '').trim().slice(0, 90);
        if (!text) return fail('No words given.');
        man.say(text, null, true);
        return { ok: true, action: 'words_shown' };
      },
      getState: function () {
        var b = man.bounds, u = (man.state.x - b[0]) / Math.max(1, b[1] - b[0]);
        return {
          ok: true, character: man.character, emotion: man.emotion, doing: man.move === 'walkTo' ? 'walking' : man.move || 'standing',
          waiting: queue.map(function (s) { return s.name; }), place: u < 0.12 ? 'far_left' : u < 0.38 ? 'left' : u < 0.62 ? 'center' : u < 0.88 ? 'right' : 'far_right', frozen: frozen
        };
      }
    };

    /* -------------------------------------------------------- declarations */

    var S = function (description, values) { var o = { type: 'STRING', description: description }; if (values) o.enum = values; return o; };
    var N = function (description) { return { type: 'INTEGER', description: description }; };
    var B = function (description) { return { type: 'BOOLEAN', description: description }; };
    var WHEN = S('next (default) waits for the current action to finish. now interrupts it: use it only when the user clearly wants to change what is happening.', ['next', 'now']);
    var SIDE = ['left', 'right'];
    function tool(name, description, properties, required, run) {
      var d = { name: name, description: description, parameters: { type: 'OBJECT', properties: properties || {} } };
      if (required && required.length) d.parameters.required = required;
      return { declaration: d, run: run };
    }
    var list = [
      tool('set_emotion', 'Feel and show an emotion with face and body. Lasts until the next emotion. Use it when the user asks for a feeling, and also on your own to match the mood of the conversation.',
        { emotion: S('The feeling to show.', visible(StickMan.EMOTIONS)), when: S('now shows it at once. next waits for the moves already asked for, for example "do a flip, then be sad".', ['now', 'next']) }, ['emotion'],
        function (a) { return api.setEmotion(a.emotion, a.when); }),
      tool('do_move', 'Perform one whole-body move: travel, acrobatics, dances, gestures or everyday actions. For several moves, call it once per move, in order. For just "dance", pick any of groove, disco, floss, twist, robot or guitar.',
        { move: S('The move. jacks is star jumps, guitar is air guitar, nod means yes and shakeHead means no.', visible(StickMan.MOVES)), times: N('How many times to repeat it, 1 to 10. Default 1.'), direction: S('Which way to travel, for moves that travel.', SIDE), when: WHEN }, ['move'],
        function (a) { return api.doMove(a.move, a); }),
      tool('walk', 'Walk or run left or right.', { direction: S('Which way.', SIDE), distance: S('How far. Default medium.', ['little', 'medium', 'far']), run: B('true to run.'), when: WHEN }, ['direction'],
        function (a) { return api.walk(a.direction, a.distance, a.run, a.when); }),
      tool('go_to', 'Walk or run to a place on the stage.', { place: S('Where to go.', Object.keys(PLACE)), run: B('true to run.'), when: WHEN }, ['place'],
        function (a) { return api.goTo(a.place, a.run, a.when); }),
      tool('move_arm', 'Put one or both arms in a position and keep them there. For waving, clapping, pointing or saluting use do_move instead.',
        { side: S('Which arm, as the viewer sees it.', ['left', 'right', 'both']), position: S('Where the arm goes.', Object.keys(ARM)), hand: S('Shape of the hand. Default open.', Object.keys(HAND)), when: WHEN }, ['side', 'position'],
        function (a) { return api.moveArm(a.side, a.position, a.hand, a.when); }),
      tool('move_leg', 'Put one leg in a position and keep it there, standing on the other. For a kick use do_move.', { side: S('Which leg, as the viewer sees it.', SIDE), position: S('Where the leg goes.', Object.keys(LEG)), when: WHEN }, ['side', 'position'],
        function (a) { return api.moveLeg(a.side, a.position, a.when); }),
      tool('set_stance', 'Change how the body stands: feet, leaning, crouching, or which way it faces.', { feet: S('How the feet are placed.', Object.keys(STANCE)), lean: S('Lean the body.', ['left', 'right', 'none']), crouch: B('true to crouch, false to stand up.'), face: S('Turn the body.', ['left', 'right', 'viewer']), when: WHEN }, [],
        function (a) { return api.setStance(a); }),
      tool('change_face', 'Change single parts of the face and keep the rest, for example close the eyes, wink, stick out the tongue, raise an eyebrow. For a whole feeling use set_emotion.',
        { eyes: S('The eyes.', Object.keys(EYES)), mouth: S('The mouth.', Object.keys(MOUTH)), eyebrows: S('The eyebrows.', Object.keys(BROWS)), blushing: B('Red cheeks on or off.'), crying: B('Streams of tears on or off.') }, [],
        function (a) { return api.changeFace(a); }),
      tool('look', 'Look in a direction for a moment.', { direction: S('Where to look.', Object.keys(LOOK_AT)), seconds: N('How long, 1 to 15. Default 2.') }, ['direction'], function (a) { return api.look(a.direction, a.seconds); }),
      tool('tilt_head', 'Tilt the head for a moment.', { direction: S('Which way.', SIDE), seconds: N('How long, 1 to 15. Default 2.') }, ['direction'], function (a) { return api.tiltHead(a.direction, a.seconds); }),
      tool('blink', 'Blink the eyes.', { times: N('How many times, 1 to 6. Default 2.') }, [], function (a) { return api.blink(a.times); }),
      tool('show_effect', 'Show a burst of small drawings around the figure.', { effect: S('What to show.', Object.keys(EFFECTS)), amount: S('How many. Default some.', ['few', 'some', 'lots']) }, ['effect'], function (a) { return api.showEffect(a.effect, a.amount); }),
      tool('show_words', 'Show written words in a speech bubble. Only when the user wants to see something written. You already speak out loud.', { text: S('Up to 90 characters.') }, ['text'], function (a) { return api.showWords(a.text); }),
      tool('set_character', 'Become the boy or the girl.', { character: S('Who to be. other swaps.', Object.keys(StickMan.CHARACTERS).concat('other')) }, ['character'], function (a) { return api.setCharacter(a.character); }),
      tool('set_style', 'Change the whole drawing style.', { style: S('original is pale grey lines, ink is dark lines, chalkboard is light on dark, coloured_in is full colour.', Object.keys(looks).map(function (n) { return words(n).replace(/ /g, '_'); })) }, ['style'], function (a) { return api.setStyle(a.style); }),
      tool('set_colour', 'Colour one part, for example a red shirt.', { part: S('What to colour.', Object.keys(PAINT)), colour: S('A CSS colour name such as red or navy, or #rrggbb.') }, ['part', 'colour'], function (a) { return api.setColour(a.part, a.colour); }),
      tool('set_size', 'Grow or shrink.', { size: S('The new size.', ['tiny', 'small', 'normal', 'big', 'smaller', 'bigger']) }, ['size'], function (a) { return api.setSize(a.size); }),
      tool('set_speed', 'Change how fast everything moves, for example slow motion.', { speed: S('The speed.', Object.keys(SPEED)) }, ['speed'], function (a) { return api.setSpeed(a.speed); }),
      tool('freeze', 'Freeze like a statue, or start moving again.', { frozen: B('true to freeze, false to move again.') }, ['frozen'], function (a) { return api.setPaused(a.frozen); }),
      tool('stop', 'Stop the current action and forget everything still waiting.', {}, [], function () { return api.stop(); }),
      tool('reset', 'Go back to how things were at the start: size, colours, speed, place and pose.', {}, [], function () { return api.reset(); }),
      tool('get_state', 'Check who you are, how you feel, where you are and what you are doing.', {}, [], function () { return api.getState(); })
    ];
    if (hooks.endConversation) list.push(tool('end_conversation', 'Hang up. Call it when the user says bye or wants to stop talking. It also stops every action and brings you back to the middle, smiling.', {}, [], function () { return hooks.endConversation(); }));

    var byName = {};
    list.forEach(function (t) { byName[t.declaration.name] = t; });
    function execute(name, args) {
      var t = byName[name];
      if (!t) return fail('Unknown tool: ' + name, Object.keys(byName));
      if (hooks.before && name !== 'get_state') hooks.before(name);
      try { return t.run(args || {}); } catch (e) { return fail(e.message); }
    }
    return {
      api: api,
      declarations: list.map(function (t) { return t.declaration; }),
      execute: execute,
      /** Run the calls of one agent message. Keeps "a move, then a feeling" in order. */
      executeAll: function (calls) {
        batch = { acted: false };
        try { return calls.map(function (c) { return { id: c.id, name: c.name, response: { result: execute(c.name, c.args) } }; }); }
        finally { batch = null; }
      },
      /** Forget waiting actions, for when the user takes over by hand. */
      clear: clear
    };
  }

  global.StickManTools = { create: create };
})(window);
