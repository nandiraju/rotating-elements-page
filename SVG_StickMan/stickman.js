/*
 * StickMan - a fully rigged SVG character driven by plain numbers.
 *
 * Every joint and facial feature is a number in `man.state`. GSAP (or anything
 * else) tweens those numbers; once per frame the rig is solved and drawn.
 *
 *   const man = new StickMan(svgElement, { x: 600, groundY: 900 });
 *   man.emote('laugh');
 *   man.play('somersault').then(() => man.walkTo(200));
 *   gsap.to(man.state, { armLA: 170, smile: -1, duration: 0.5 });
 *
 * Conventions (all angles in degrees):
 *   L / R        the viewer's left and right
 *   arm?A        shoulder: 0 hangs down, 90 is straight out, 180 is straight up
 *   arm?B        elbow: positive keeps curling outward/up, negative folds inward
 *   foot?X/Y     ankle target from the body centre / ground; legs are solved (IK)
 *   turn         -1 faces left, 0 faces the viewer, 1 faces right
 *   stick        1 keeps the lowest point of the body on the ground (rolls, lying)
 *
 * Requires GSAP 3.
 */
(function (global) {
  'use strict';

  var gsap = global.gsap;
  var NS = 'http://www.w3.org/2000/svg';
  var RAD = Math.PI / 180;
  var CX = 288;        // body centre line in drawing space
  var GROUND = 700;    // sole level in drawing space
  var ANKLE_Y = 672;
  var HIP_Y = 500;
  var SPINE = 177;
  var NECK = { x: 270, y: 322 };

  /* ------------------------------------------------------------------ math */

  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function smooth(a, b, v) { var t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); }
  function pt(x, y) { return { x: x, y: y }; }
  function dist(a, b) { return Math.hypot(b.x - a.x, b.y - a.y); }
  function rot(x, y, deg) {
    var c = Math.cos(deg * RAD), s = Math.sin(deg * RAD);
    return pt(x * c - y * s, x * s + y * c);
  }
  function rotAbout(p, o, deg) { var r = rot(p.x - o.x, p.y - o.y, deg); return pt(r.x + o.x, r.y + o.y); }
  function n(v) { return Math.round(v * 100) / 100; }
  function xy(p) { return n(p.x) + ' ' + n(p.y); }
  function rand(a, b) { return a + Math.random() * (b - a); }

  /* Parse an absolute M/L/C/Z path once, then re-emit it through a point mapper. */
  function compile(d) {
    var out = [];
    d.replace(/([MLCZ])([^MLCZ]*)/g, function (_, c, args) {
      var v = (args.match(/-?[\d.]+/g) || []).map(Number), pts = [];
      for (var i = 0; i < v.length; i += 2) pts.push(pt(v[i], v[i + 1]));
      out.push({ c: c, p: pts });
    });
    return out;
  }
  function emit(cmds, map) {
    return cmds.map(function (k) { return k.c + k.p.map(function (p) { return xy(map(p.x, p.y)); }).join(' '); }).join('');
  }

  /* ------------------------------------------- geometry traced from the art */

  var ART = {
    jaw: compile('M152 162C136 179 130 197 130 217C130 280 190 323 265 323C345 323 418.5 280 418.5 213C418.5 170 393 135 358 121.5'),
    hair: compile('M126 202C119 190 119 178 119.5 165L95 179C99 155 108 130 121.5 112.5L91 126C100 100 120 78 157.5 72L115 65C120 49 160 42 192.5 60.5C210 38 240 16 272.5 8L256 35C275 26 300 18 326 18.5L311 38.5C325 37 350 37 365 39.5C383 43 388 60 377 63C374 64 371 64 368 64C388 72 406 82 420 94L397.5 109C418 121 429 150 421.5 184'),
    fringe: compile('M201 87C170 95 143.5 128 142 149C140 162 148 164 160 160.5C196 147 227 120 246 92C258 115 280 136 303 141.5C317 143 318 124 307 112'),
    curl: compile('M317 132C325 141.5 343 146 353 138C360 130 360 120 351 108.5'),
    hairline: compile('L353 139C344 147 325 144 316 133L303 141.5C280 136 258 115 246 91.5C227 120 196 147 160 160Z'),
    earL: 'M126 194C102 191.5 82.5 206 82.5 226C82.5 248 102 263 132 252',
    earR: 'M420 169C446 159 469.5 175 469.5 198C469.5 221 446 238.5 420 227.5',
    shirt: compile('M219.8 323C221 375 212 432 185.5 489C245 510.5 320 510.5 380 490C386.5 487 387 478 382.5 465C369 430 347 380 323.5 322')
  };

  /* Heads. Everything below the hairline, and the whole rig, is shared. */
  var HEADS = {
    boy: { label: 'Boy', hair: ART.hair, fringe: ART.fringe.concat(ART.curl), hairline: ART.hairline },
    girl: {
      label: 'Girl', lashes: true,
      hair: compile('M127 202C108 112 168 27 272 25C380 23 438 98 421 186'),
      fringe: compile('M286 26C296 40 301 56 300 74C274 122 208 154 152 162M300 74C308 98 332 115 358 121.5M236 62C214 92 184 112 154 122M338 60C350 78 368 92 390 100'),
      hairline: compile('C332 115 308 98 300 74C274 122 208 154 152 162Z'),
      tails: {
        L: { tie: pt(140, 88), d: 'M140 88C108 38 50 48 33 102C24 138 44 162 27 194C64 190 94 170 102 140C107 118 126 108 140 88ZM72 92C60 112 64 136 60 154' },
        R: { tie: pt(408, 84), d: 'M408 84C440 34 498 44 515 98C524 134 504 158 521 190C484 186 454 166 446 136C441 114 422 104 408 84ZM476 88C488 108 484 132 488 150' }
      }
    }
  };

  /* Reference joint positions. Lengths and the signature pose derive from these. */
  var REF = {
    L: { s: -1, shoulder: pt(218, 323), elbow: pt(119, 349), wrist: pt(48.5, 286),
         fingers: [pt(75, 282.5), pt(48.5, 249), pt(11, 270)],
         hip: pt(202.5, 562), ankle: pt(184.5, 672), knee: pt(193.5, 617) },
    R: { s: 1, shoulder: pt(323, 321), elbow: pt(420, 344), wrist: pt(533, 291),
         fingers: [pt(508.5, 273.5), pt(527.5, 251.5), pt(570, 277.5)],
         hip: pt(343, 565), ankle: pt(449, 538), knee: pt(385, 579) }
  };
  var EYE = { L: pt(207.5, 186), R: pt(323.5, 176.5), r: 13.5 };
  var BROW = { L: pt(205, 153), R: pt(325, 143) };

  function outAngle(a, b, s) { return Math.atan2(s * (b.x - a.x), b.y - a.y) / RAD; }
  function wrap(a) { while (a > 180) a -= 360; while (a < -180) a += 360; return a; }

  ['L', 'R'].forEach(function (k) {
    var r = REF[k];
    r.up = dist(r.shoulder, r.elbow); r.fore = dist(r.elbow, r.wrist);
    r.thigh = dist(r.hip, r.knee); r.shin = dist(r.knee, r.ankle);
    r.A = outAngle(r.shoulder, r.elbow, r.s);
    var f = outAngle(r.elbow, r.wrist, r.s);
    r.B = wrap(f - r.A);
    r.digits = r.fingers.map(function (p) { return { a: wrap(outAngle(r.wrist, p, r.s) - f), l: dist(r.wrist, p) }; });
  });

  /* Feet, relative to the ankle with the toe along +x: a standing shoe, and the
     leaf-shaped kicked-up shoe of the original drawing. Same topology, so they morph. */
  var SHOE = [[58.5, 21.5], [49, -3.5], [16, -10.5], [2.5, -1], [0, 5], [-3, 11], [-5.5, 17], [16, 18.5], [37, 20], [58.5, 21.5]];
  var LEAF = [[36, 13.5], [28, 3], [16, -2], [3, -0.5], [-15, 1], [-32, 19], [-34.5, 35], [-12, 44], [17, 35], [36, 13.5]];

  /* ------------------------------------------------------------- parameters */

  // name: [default, min, max, group, label]
  var P = {
    x: [0, -4000, 4000, 'root', 'Position'],
    y: [0, -500, 60, 'root', 'Height'],
    rot: [0, -360, 360, 'root', 'Rotation'],
    pivY: [430, 0, 700, 'root', 'Rotation centre'],
    squash: [0, -0.3, 0.4, 'root', 'Squash'],
    scale: [1, 0.3, 1.6, 'root', 'Scale'],
    stick: [0, 0, 1, 'root', 'Stick to ground'],

    turn: [0, -1, 1, 'body', 'Turn'],
    hipX: [0, -80, 80, 'body', 'Hips side'],
    hipY: [-5, -20, 135, 'body', 'Hips drop'],
    pelvis: [0, -40, 40, 'body', 'Hips tilt'],
    torso: [0, -80, 80, 'body', 'Lean'],
    stretch: [1, 0.6, 1.3, 'body', 'Torso stretch'],
    shrug: [0, -10, 30, 'body', 'Shrug'],

    head: [0, -45, 45, 'head', 'Tilt'],
    headTurn: [0, -1, 1, 'head', 'Look left or right'],
    nod: [0, -1, 1, 'head', 'Look up or down'],
    headX: [0, -40, 40, 'head', 'Slide'],
    headY: [0, -30, 40, 'head', 'Bob'],
    hairX: [0, -40, 40, 'head', 'Hair sway'],
    hairY: [0, -40, 40, 'head', 'Hair lift'],

    armLA: [26, -60, 190, 'armL', 'Shoulder'],
    armLB: [14, -165, 165, 'armL', 'Elbow'],
    handL: [0, -120, 120, 'armL', 'Wrist'],
    spreadL: [0.8, 0, 1.4, 'armL', 'Finger spread'],
    f1L: [1, 0, 1.3, 'armL', 'Inner finger'],
    f2L: [1, 0, 1.3, 'armL', 'Middle finger'],
    f3L: [1, 0, 1.3, 'armL', 'Outer finger'],
    armLZ: [0, -1, 1, 'armL', 'Behind or in front'],
    armRA: [26, -60, 190, 'armR', 'Shoulder'],
    armRB: [14, -165, 165, 'armR', 'Elbow'],
    handR: [0, -120, 120, 'armR', 'Wrist'],
    spreadR: [0.8, 0, 1.4, 'armR', 'Finger spread'],
    f1R: [1, 0, 1.3, 'armR', 'Inner finger'],
    f2R: [1, 0, 1.3, 'armR', 'Middle finger'],
    f3R: [1, 0, 1.3, 'armR', 'Outer finger'],
    armRZ: [0, -1, 1, 'armR', 'Behind or in front'],

    footLX: [-92, -260, 260, 'legL', 'Foot side'],
    footLY: [0, -220, 60, 'legL', 'Foot height'],
    footLR: [0, -90, 120, 'legL', 'Toe up'],
    footLD: [-1, -1, 1, 'legL', 'Toe direction'],
    footLeafL: [0, 0, 1, 'legL', 'Kicked shape'],
    kneeL: [-1, -1, 1, 'legL', 'Knee direction'],
    footRX: [66, -260, 260, 'legR', 'Foot side'],
    footRY: [0, -220, 60, 'legR', 'Foot height'],
    footRR: [0, -90, 120, 'legR', 'Toe up'],
    footRD: [1, -1, 1, 'legR', 'Toe direction'],
    footLeafR: [0, 0, 1, 'legR', 'Kicked shape'],
    kneeR: [1, -1, 1, 'legR', 'Knee direction'],

    gait: [0, 0, 1, 'gait', 'Walk cycle'],
    gaitRun: [0, 0, 1, 'gait', 'Walk to run'],
    gaitArms: [1, 0, 1, 'gait', 'Arms swing'],
    gaitLoop: [0, 0, 3, 'gait', 'Steps on the spot'],

    eyeL: [0, 0, 1, 'eyes', 'Left closed'],
    eyeR: [0, 0, 1, 'eyes', 'Right closed'],
    curveL: [1, -1, 1, 'eyes', 'Left closed curve'],
    curveR: [1, -1, 1, 'eyes', 'Right closed curve'],
    lidL: [0, 0, 1, 'eyes', 'Left lid'],
    lidR: [0, 0, 1, 'eyes', 'Right lid'],
    lidA: [0, -30, 30, 'eyes', 'Lid slant'],
    wide: [0, 0, 1.3, 'eyes', 'Eye whites'],
    pupil: [1, 0.3, 1.8, 'eyes', 'Pupil size'],
    lookX: [0, -1, 1, 'eyes', 'Look side'],
    lookY: [0, -1, 1, 'eyes', 'Look up or down'],
    heart: [0, 0, 1.3, 'eyes', 'Heart eyes'],
    star: [0, 0, 1.3, 'eyes', 'Star eyes'],
    spiral: [0, 0, 1.3, 'eyes', 'Spiral eyes'],
    cross: [0, 0, 1.3, 'eyes', 'Squeezed eyes'],

    brow: [0, 0, 1, 'brows', 'Visible'],
    browLY: [0, -22, 22, 'brows', 'Left height'],
    browRY: [0, -22, 22, 'brows', 'Right height'],
    browLA: [0, -40, 40, 'brows', 'Left slant'],
    browRA: [0, -40, 40, 'brows', 'Right slant'],
    browC: [0.4, -1, 1, 'brows', 'Arch'],

    smile: [1, -1.3, 1.5, 'mouth', 'Frown to smile'],
    mouthW: [1, 0.1, 1.2, 'mouth', 'Width'],
    open: [0, 0, 1.4, 'mouth', 'Open'],
    round: [0, 0, 1, 'mouth', 'Round'],
    flat: [0, 0, 1, 'mouth', 'Flat top lip'],
    mouthX: [0, -40, 40, 'mouth', 'Side'],
    mouthY: [0, -30, 40, 'mouth', 'Height'],
    mouthR: [0, -30, 30, 'mouth', 'Slant'],
    wavy: [0, 0, 1, 'mouth', 'Wobble'],
    teeth: [0, 0, 1, 'mouth', 'Teeth'],
    grit: [0, 0, 1, 'mouth', 'Gritted teeth'],
    tongue: [0, 0, 1, 'mouth', 'Tongue inside'],
    blep: [0, 0, 1, 'mouth', 'Tongue out'],

    blush: [0, 0, 1, 'extras', 'Blush'],
    tears: [0, 0, 1, 'extras', 'Tear streams'],
    well: [0, 0, 1, 'extras', 'Tear in eye'],
    sweat: [0, 0, 1, 'extras', 'Sweat drop'],
    vein: [0, 0, 1.2, 'extras', 'Anger mark'],
    gloom: [0, 0, 1, 'extras', 'Gloom lines'],
    shade: [0, 0, 1, 'extras', 'Shadow over eyes'],
    breath: [1, 0, 3, 'extras', 'Breathing'],
    shake: [0, 0, 12, 'extras', 'Tremble']
  };
  var FACE_GROUPS = { eyes: 1, brows: 1, mouth: 1, extras: 1 };
  var DEFAULTS = {}, FACE = {}, STAND = {};
  Object.keys(P).forEach(function (k) {
    DEFAULTS[k] = P[k][0];
    if (FACE_GROUPS[P[k][3]]) FACE[k] = P[k][0];
    else if (k !== 'x' && k !== 'scale') STAND[k] = P[k][0];
  });

  /* Shorthand: one key sets both sides. */
  var BOTH = {
    armA: ['armLA', 'armRA'], armB: ['armLB', 'armRB'], hand: ['handL', 'handR'], spread: ['spreadL', 'spreadR'],
    armZ: ['armLZ', 'armRZ'], f1: ['f1L', 'f1R'], f2: ['f2L', 'f2R'], f3: ['f3L', 'f3R'],
    footY: ['footLY', 'footRY'], footR: ['footLR', 'footRR'], footD: ['footLD', 'footRD'], knee: ['kneeL', 'kneeR'],
    eye: ['eyeL', 'eyeR'], curve: ['curveL', 'curveR'], lid: ['lidL', 'lidR'],
    browY: ['browLY', 'browRY'], browA: ['browLA', 'browRA']
  };
  function expand(o) {
    var out = {};
    Object.keys(o || {}).forEach(function (k) {
      if (BOTH[k]) { out[BOTH[k][0]] = o[k]; out[BOTH[k][1]] = o[k]; }
    });
    Object.keys(o || {}).forEach(function (k) { if (!BOTH[k]) out[k] = o[k]; });
    return out;
  }
  function body(o) { return Object.assign({}, STAND, expand(o)); }

  /* Arm angles that put a hand on a point of the drawing (upright torso). */
  function reach(side, x, y, fold) {
    var r = REF[side], s = r.shoulder, d = clamp(Math.hypot(x - s.x, y - s.y), Math.abs(r.up - r.fore) + 14, r.up + r.fore - 1);
    var base = outAngle(s, pt(x, y), r.s);
    var a = Math.acos(clamp((r.up * r.up + d * d - r.fore * r.fore) / (2 * r.up * d), -1, 1)) / RAD;
    var b = 180 - Math.acos(clamp((r.up * r.up + r.fore * r.fore - d * d) / (2 * r.up * r.fore), -1, 1)) / RAD;
    var out = {};
    if (fold === undefined) fold = 1;
    out['arm' + side + 'A'] = base - a * fold;
    out['arm' + side + 'B'] = b * fold;
    out['arm' + side + 'Z'] = 1;
    return out;
  }
  function both(yy, inset, fold) { // mirrored reach: hands `inset` from the face centre
    return Object.assign(reach('L', 268 - inset, yy, fold), reach('R', 268 + inset, yy, fold));
  }

  /* The exact pose of the original drawing. */
  var SIGNATURE = body({
    hipY: 0,
    armLA: REF.L.A, armLB: REF.L.B, armRA: REF.R.A, armRB: REF.R.B, spread: 1,
    footLX: REF.L.ankle.x - CX, kneeL: -1,
    footRX: REF.R.ankle.x - CX, footRY: REF.R.ankle.y - ANKLE_Y, footRR: 90, footLeafR: 1, kneeR: -1
  });

  /* ---------------------------------------------------------------- drawing */

  var CSS =
    '.sm-l{fill:none;stroke:var(--sm-ink);stroke-width:var(--sm-w);stroke-linecap:round;stroke-linejoin:round}' +
    '.sm-halo{fill:none;stroke:var(--sm-halo);stroke-width:calc(var(--sm-w) + 9px);stroke-linecap:round;stroke-linejoin:round}' +
    '.sm-f{stroke:none}.sm-ink{fill:var(--sm-ink);stroke:none}' +
    '.sm-skin{fill:var(--sm-skin)}.sm-hair{fill:var(--sm-hair)}.sm-shirt{fill:var(--sm-shirt)}' +
    '.sm-shorts{fill:var(--sm-shorts)}.sm-shoe{fill:var(--sm-shoes)}' +
    '.sm-tear{fill:var(--sm-tear);stroke:none}.sm-warm{fill:var(--sm-warm);stroke:none}' +
    '.sm-thin{stroke-width:calc(var(--sm-w)*.72)}.sm-fine{stroke-width:calc(var(--sm-w)*.28)}.sm-say{font:600 30px var(--sm-font,system-ui,sans-serif);fill:var(--sm-text)}';

  var LOOK = {
    ink: '#cccccc', paper: '#ffffff', skin: '#ffffff', hair: '#ffffff', shirt: '#ffffff', shorts: '#ffffff', shoes: '#ffffff', bow: '#ffffff',
    mouth: '#cccccc', eye: '#ffffff', tear: '#7cc4ee', warm: '#f2806e', text: '#555555', width: 13
  };

  var SHAPE = {
    heart: 'M0 9C-4 5 -11 1 -11 -5C-11 -11 -3 -12 0 -6C3 -12 11 -11 11 -5C11 1 4 5 0 9Z',
    star: 'M0 -12L3.4 -4.2L11.6 -3.6L5.3 1.8L7.2 10L0 5.6L-7.2 10L-5.3 1.8L-11.6 -3.6L-3.4 -4.2Z',
    drop: 'M0 -12C5 -4 8 0 8 5C8 10 4 12 0 12C-4 12 -8 10 -8 5C-8 0 -5 -4 0 -12Z',
    note: 'M-3 8C-3 11 -6 13 -9 13C-12 13 -14 11 -14 9C-14 6 -11 4 -8 4C-7 4 -6 4 -5 5L-5 -13L11 -17L11 4C11 7 8 9 5 9C2 9 0 7 0 5C0 2 3 0 6 0C7 0 8 0 9 1L9 -9L-3 -6Z',
    z: 'M-9 -10L9 -10L-9 10L9 10',
    q: 'M-8 -10C-8 -20 9 -20 9 -9C9 -1 0 -2 0 7M0 18L0 18.1',
    bang: 'M0 -18L0 5M0 18L0 18.1',
    spark: 'M0 -13C1 -3 3 -1 13 0C3 1 1 3 0 13C-1 3 -3 1 -13 0C-3 -1 -1 -3 0 -13Z',
    puff: 'M-12 5C-18 -3 -8 -10 -3 -7C1 -15 13 -11 11 -3C18 1 13 9 7 7C2 12 -8 11 -12 5Z',
    dot: 'M-5 0C-5 -7 5 -7 5 0C5 7 -5 7 -5 0Z',
    bit: 'M-7 -4L7 -4L7 4L-7 4Z',
    broken: 'M-2 9C-6 5 -13 1 -13 -5C-13 -11 -6 -12 -3 -8L-6 -3L-1 1ZM3 10C7 6 13 1 13 -5C13 -11 6 -12 2 -7L0 -3L5 1Z',
    scribble: 'M-16 2C-18 -12 6 -18 10 -6C13 6 -12 12 -12 0C-12 -10 14 -12 16 0C18 12 -6 16 -4 4C-3 -4 8 -4 8 4',
    bulb: 'M-6 8C-6 2 -12 0 -12 -8C-12 -23 12 -23 12 -8C12 0 6 2 6 8ZM-5 16L5 16',
    vein: 'M-5 -14C-5 -6 -7 -5 -14 -5M5 -14C5 -6 7 -5 14 -5M-5 14C-5 6 -7 5 -14 5M5 14C5 6 7 5 14 5'
  };
  // kind: [shape, class, gravity, life, size, options]
  var FX = {
    heart: ['heart', 'sm-warm', -60, 1.7, 1.5], star: ['star', 'sm-ink', 260, 1.1, 1.2],
    tear: ['drop', 'sm-tear', 900, 1.4, 0.95], sweat: ['drop', 'sm-tear', 620, 0.9, 0.9],
    note: ['note', 'sm-ink', -40, 1.7, 1.25], z: ['z', 'sm-l sm-thin', -22, 2.6, 1.5],
    question: ['q', 'sm-l sm-thin', -20, 1.6, 1.3], bang: ['bang', 'sm-l', 0, 0.9, 1.4],
    spark: ['spark', 'sm-ink', 0, 0.9, 1.4], puff: ['puff', 'sm-l sm-thin', -40, 0.8, 1],
    steam: ['puff', 'sm-l sm-thin', -120, 0.9, 1.1], spit: ['dot', 'sm-tear', 700, 0.7, 0.8],
    broken: ['broken', 'sm-warm', 60, 1.8, 1.7], scribble: ['scribble', 'sm-l sm-fine', -14, 1.5, 2], bulb: ['bulb', 'sm-l sm-fine', -10, 2, 2],
    confetti: ['bit', 'sm-warm', 520, 2, 1]
  };

  var UID = 0;

  function StickMan(svg, options) {
    var o = options || {};
    this.svg = svg;
    this.id = 'sm' + (++UID);
    this.state = Object.assign({}, DEFAULTS, SIGNATURE);
    this.state.x = o.x || 0;
    this.state.scale = o.scale || 1;
    this.groundY = o.groundY === undefined ? GROUND : o.groundY;
    this.bounds = o.bounds || [-Infinity, Infinity];
    this.calm = !!o.reducedMotion;
    this.emotion = 'smile';
    this.character = HEADS[o.character] ? o.character : 'boy';
    this.speed = 1;
    this.move = null;
    this._face = null; this._body = null;
    this._phase = 0; this._time = 0; this._prev = null;
    this._hair = { x: 0, y: 0, vx: 0, vy: 0 };
    this._gaze = { x: 0, y: 0, tx: 0, ty: 0 };
    this._blink = { v: 0, next: 1.6, t: -1 };
    this._talk = 0; this._voice = 0; this._voiceTo = 0; this._tilt = 0; this._glance = null; this._blinks = 0; this._parts = []; this._emitAt = 0; this._drag = null;
    this._events = {};
    this._build(!!o.headOnly);
    this.setLook(o.look || {});
    this.render(this.state);
    if (o.auto !== false) {
      var self = this;
      this._tick = function (t, ms) { self.update(Math.min(ms, 50) / 1000 * self.speed); };
      gsap.ticker.add(this._tick);
    }
  }

  var proto = StickMan.prototype;

  proto._el = function (tag, cls, parent, attrs) {
    var e = document.createElementNS(NS, tag);
    if (cls) e.setAttribute('class', cls);
    for (var k in attrs || {}) e.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(e);
    return e;
  };

  proto._build = function (headOnly) {
    var el = this._el.bind(this), self = this, g = {};
    this.parts = g;
    this.root = el('g', 'stickman', this.svg);
    el('style', '', this.root).textContent = CSS;
    g.shadow = el('ellipse', 'sm-ink', this.root, { opacity: 0.22, ry: 7 });
    g.figure = el('g', 'sm-figure', this.root);
    g.back = el('g', '', g.figure);
    g.legs = el('g', '', g.figure);
    ['L', 'R'].forEach(function (k) {
      var leg = g['leg' + k] = el('g', 'sm-leg', g.legs, { 'data-part': 'leg' + k });
      g['shinHalo' + k] = el('path', 'sm-halo', leg);
      g['limb' + k] = el('path', 'sm-l', leg);
      g['foot' + k] = el('path', 'sm-l sm-shoe', leg);
    });
    g.trunk = el('g', '', g.figure, { 'data-part': 'body' });
    g.shorts = el('path', 'sm-l sm-shorts', g.trunk);
    g.neck = el('path', 'sm-l', g.trunk);
    g.shirt = el('path', 'sm-l sm-shirt', g.trunk);
    g.head = el('g', '', g.figure, { 'data-part': 'head' });
    ['L', 'R'].forEach(function (k) {
      var t = HEADS.girl.tails[k], b = g['tail' + k] = el('g', '', g.head);
      el('path', 'sm-l sm-hair', b, { d: t.d });
    });
    g.earL = el('path', 'sm-l sm-skin', g.head, { d: ART.earL });
    g.earR = el('path', 'sm-l sm-skin', g.head, { d: ART.earR });
    g.hair = el('path', 'sm-l sm-hair', g.head);
    g.face = el('path', 'sm-f sm-skin', g.head);
    g.jaw = el('path', 'sm-l', g.head);
    g.fringe = el('path', 'sm-l', g.head);
    ['L', 'R'].forEach(function (k) { var t = HEADS.girl.tails[k].tie; g['tie' + k] = el('circle', 'sm-l', g.head, { cx: t.x, cy: t.y, r: 13, style: 'fill:var(--sm-bow)' }); });
    var fc = el('clipPath', '', g.head, { id: this.id + '-f' });
    g.faceClip = el('path', '', fc);
    g.gloom = el('path', 'sm-l', g.head, { style: 'stroke-width:5px' });
    g.blush = el('path', 'sm-l', g.head, { style: 'stroke:var(--sm-warm);stroke-width:5px' });
    g.tears = el('path', 'sm-l', g.head, { style: 'stroke:var(--sm-tear);stroke-width:11px', 'stroke-dasharray': '26 9' });
    ['L', 'R'].forEach(function (k) {
      var e = g['eye' + k] = el('g', '', g.head);
      g['white' + k] = el('circle', 'sm-l', e, { style: 'fill:var(--sm-eye);stroke-width:8px' });
      g['dot' + k] = el('path', 'sm-l', e);
      g['glint' + k] = el('circle', 'sm-f', e, { style: 'fill:var(--sm-eye)' });
      g['lidP' + k] = el('path', 'sm-f sm-skin', e);
      g['lid' + k] = el('path', 'sm-l', e, { style: 'stroke-width:9px' });
      g['lash' + k] = el('path', 'sm-l', e, { style: 'stroke-width:6.5px' });
      g['heart' + k] = el('path', 'sm-warm', e, { d: SHAPE.heart });
      g['star' + k] = el('path', 'sm-ink', e, { d: SHAPE.star });
      g['spiral' + k] = el('path', 'sm-l', e, { style: 'stroke-width:5.5px', d: spiralPath() });
      g['cross' + k] = el('path', 'sm-l', e, { style: 'stroke-width:10px', d: k === 'L' ? 'M-13 -13L11 0L-13 13' : 'M13 -13L-11 0L13 13' });
      g['well' + k] = el('path', 'sm-tear', e, { d: SHAPE.drop });
      g['brow' + k] = el('path', 'sm-l sm-thin', g.head);
    });
    g.shade = el('path', 'sm-ink', g.head, { 'clip-path': 'url(#' + this.id + '-f)' });
    var clip = el('clipPath', '', g.head, { id: this.id + '-m' });
    g.mouthClip = el('path', '', clip);
    g.mouthIn = el('g', '', g.head, { 'clip-path': 'url(#' + this.id + '-m)' });
    g.mouthFill = el('path', 'sm-f', g.mouthIn, { style: 'fill:var(--sm-mouth)' });
    g.tongue = el('ellipse', 'sm-warm', g.mouthIn);
    g.teeth = el('path', '', g.mouthIn, { style: 'fill:none;stroke:var(--sm-eye)' });
    g.grit = el('path', '', g.mouthIn, { style: 'fill:var(--sm-eye);stroke:none' });
    g.gritL = el('path', 'sm-l', g.mouthIn, { style: 'stroke-width:4.5px' });
    g.blep = el('path', 'sm-l', g.head, { style: 'fill:var(--sm-warm);stroke-width:9px' });
    g.mouth = el('path', 'sm-l', g.head);
    g.sweat = el('path', 'sm-tear', g.head, { d: SHAPE.drop });
    g.vein = el('path', 'sm-l', g.head, { d: SHAPE.vein, style: 'stroke:var(--sm-warm);stroke-width:6px' });
    g.front = el('g', '', g.figure);
    ['L', 'R'].forEach(function (k) {
      var a = g['arm' + k] = el('g', 'sm-arm', g.front, { 'data-part': 'arm' + k });
      g['armHalo' + k] = el('path', 'sm-halo', a);
      g['armLine' + k] = el('path', 'sm-l', a);
      g['hand' + k] = el('path', 'sm-l', a);
    });
    g.fx = el('g', 'sm-fx', this.root, { 'pointer-events': 'none' });
    g.bubble = el('g', 'sm-bubble', this.root, { 'pointer-events': 'none', opacity: 0 });
    g.bubbleBox = el('path', 'sm-l', g.bubble, { style: 'fill:var(--sm-paper);stroke-width:7px' });
    g.bubbleText = el('text', 'sm-say', g.bubble, { 'text-anchor': 'middle' });
    if (headOnly) [g.shadow, g.legs, g.trunk, g.armL, g.armR].forEach(function (e) { e.remove(); });
    self._headOnly = headOnly;
  };

  function spiralPath() {
    var d = '';
    for (var i = 0; i <= 44; i++) {
      var a = i / 44 * Math.PI * 4.6, r = 1 + i / 44 * 19;
      d += (i ? 'L' : 'M') + n(Math.cos(a) * r) + ' ' + n(Math.sin(a) * r);
    }
    return d;
  }

  /** Colours and line weight. Keys: ink paper skin hair shirt shorts shoes bow mouth eye tear warm text width */
  proto.setLook = function (look) {
    this.look = Object.assign({}, this.look || LOOK, look);
    var l = this.look, st = this.root.style;
    Object.keys(l).forEach(function (k) { if (k !== 'width') st.setProperty('--sm-' + k, l[k]); });
    // the halo separates a limb from lines behind it; on coloured clothes it would show
    st.setProperty('--sm-halo', l.shirt === l.paper ? l.paper : 'transparent');
    st.setProperty('--sm-w', l.width + 'px');
    return this;
  };

  /** Swap the head: 'boy' or 'girl'. The pose and any move in progress carry on. */
  proto.setCharacter = function (name) {
    if (!HEADS[name]) throw new Error('Unknown character: ' + name);
    this.character = name;
    this.render(this._resolved || this.state);
    this._fire('character', name);
    return this;
  };

  /* A two-bone limb drawn as one smooth hose that really passes through the joint. */
  function hose(S, E, W) {
    var a1 = Math.atan2(E.y - S.y, E.x - S.x), a2 = Math.atan2(W.y - E.y, W.x - E.x);
    var bend = wrap((a2 - a1) / RAD) * RAD, l1 = dist(S, E), l2 = dist(E, W), half = bend / 2;
    var ease = 1 - 0.6 * smooth(1.1, 2.7, Math.abs(bend));
    var h = 1 / (3 * Math.pow(Math.cos(half / 2), 2));
    var t0 = a1 - half * ease, tm = a1 + half, t1 = a2 + half * ease;
    h = Math.min(h, 0.42);
    var c1 = pt(S.x + Math.cos(t0) * l1 * h, S.y + Math.sin(t0) * l1 * h);
    var c2 = pt(E.x - Math.cos(tm) * l1 * h, E.y - Math.sin(tm) * l1 * h);
    var c3 = pt(E.x + Math.cos(tm) * l2 * h, E.y + Math.sin(tm) * l2 * h);
    var c4 = pt(W.x - Math.cos(t1) * l2 * h, W.y - Math.sin(t1) * l2 * h);
    var tail = 'C' + xy(c3) + ' ' + xy(c4) + ' ' + xy(W);
    return { d: 'M' + xy(S) + 'C' + xy(c1) + ' ' + xy(c2) + ' ' + xy(E) + tail, tail: 'M' + xy(E) + tail };
  }

  function solveLeg(A, T, l1, l2, knee) {
    var d = dist(A, T), L = l1 + l2, max = L * 1.14, ux, uy;
    if (d < 1) { T = pt(A.x, A.y + 1); d = 1; }
    ux = (T.x - A.x) / d; uy = (T.y - A.y) / d;
    if (d > max) { d = max; T = pt(A.x + ux * d, A.y + uy * d); }
    var min = Math.abs(l1 - l2) + 8;
    var k = d > L ? d / L : 1, a1 = l1 * k, a2 = l2 * k, dd = Math.max(d, min);
    var a = (dd * dd + a1 * a1 - a2 * a2) / (2 * dd), h = Math.sqrt(Math.max(0, a1 * a1 - a * a)) * knee;
    a = Math.min(a, d);
    return { E: pt(A.x + ux * a + uy * h, A.y + uy * a - ux * h), T: T };
  }

  /* Draw one resolved set of parameters. Pure function of `r`. */
  proto.render = function (r) {
    var g = this.parts, self = this, samples = [];
    function set(el, d) { el.setAttribute('d', d); }
    function vis(el, v) { el.style.display = v ? '' : 'none'; }

    /* torso frame: a spine that bends from pelvis angle to torso angle */
    var wide = 1 - 0.34 * Math.abs(r.turn), hipW = 1 - 0.42 * Math.abs(r.turn);
    var base = pt(CX + r.hipX, HIP_Y + r.hipY);
    function spine(x, y) {
      var t = (HIP_Y - y) / SPINE;
      if (t <= 0) {
        var q = rot((x - CX) * hipW, y - HIP_Y, r.pelvis);
        return pt(base.x + q.x, base.y + q.y);
      }
      var px = base.x, py = base.y, N = 4, i, th;
      for (i = 0; i < N; i++) {
        th = (r.pelvis + (r.torso - r.pelvis) * t * (i + 0.5) / N) * RAD;
        px += Math.sin(th) * SPINE * r.stretch * t / N;
        py -= Math.cos(th) * SPINE * r.stretch * t / N;
      }
      th = (r.pelvis + (r.torso - r.pelvis) * t) * RAD;
      var dx = (x - CX) * lerp(hipW, wide, clamp(t * 4, 0, 1)) / Math.sqrt(r.stretch);
      return pt(px + Math.cos(th) * dx, py + Math.sin(th) * dx);
    }

    /* head frame */
    var neck = spine(NECK.x, NECK.y), hA = r.torso + r.head;
    var slide = rot(r.headX, r.headY, r.torso);
    var headO = pt(neck.x + slide.x, neck.y + slide.y);
    function headPt(x, y) { var q = rot(x - NECK.x, y - NECK.y, hA); return pt(q.x + headO.x, q.y + headO.y); }
    g.head.setAttribute('transform', this._headOnly ? 'rotate(' + n(r.head) + ' 270 220)' :
      'translate(' + xy(headO) + ') rotate(' + n(hA) + ') translate(' + (-NECK.x) + ' ' + (-NECK.y) + ')');
    this._drawHead(r, set, vis);

    var M;
    if (!this._headOnly) {
      /* legs and shorts */
      var ankles = {}, swing = {}, hips = {};
      ['L', 'R'].forEach(function (k) {
        var ref = REF[k], T = pt(CX + r['foot' + k + 'X'], ANKLE_Y + r['foot' + k + 'Y']);
        var top = spine(k === 'L' ? 228 : 342, 508), hip0 = spine(ref.hip.x, ref.hip.y);
        var rest = Math.atan2(hip0.y - top.y, hip0.x - top.x), want = Math.atan2(T.y - top.y, T.x - top.x);
        var diff = wrap((want - rest) / RAD);
        // thigh opens the trouser leg part of the way
        swing[k] = clamp(diff * 0.4, -26, 26);
        // the original drawing has rigid shorts: cancel the swing it would produce there
        swing[k] = (swing[k] - swingRef[k] * refWeight(r, k)) * (1 - r['footLeaf' + k]);
        hips[k] = { top: top };
        var hip = rotAbout(hip0, top, swing[k]);
        var bent = r['footLeaf' + k]; // the kicked leg in the drawing has uneven halves; standing legs are even
        var s = solveLeg(hip, T, k === 'L' ? ref.thigh : lerp(56, ref.thigh, bent), k === 'L' ? ref.shin : lerp(56, ref.shin, bent), r['knee' + k]);
        ankles[k] = s.T;
        var line = hose(hip, s.E, s.T);
        set(g['limb' + k], line.d); set(g['shinHalo' + k], line.tail);

        var dir = r['foot' + k + 'D'], leaf = r['footLeaf' + k], pad = (1 - Math.abs(dir)) * 15;
        var pts = SHOE.map(function (p, i) {
          var x = lerp(p[0], LEAF[i][0], leaf) * dir, y = lerp(p[1], LEAF[i][1], leaf);
          if (i === 0 || i === 9) x += pad; else if (i === 6) x -= pad;
          else if (i === 1) x += pad; else if (i === 5 || i === 4) x -= pad * 0.8;
          var q = rot(x, y, -dir * r['foot' + k + 'R']);
          return pt(q.x + s.T.x, q.y + s.T.y);
        });
        samples.push(pts[0], pts[6]);
        set(g['foot' + k], 'M' + xy(pts[0]) + 'C' + pts.slice(1, 4).map(xy).join(' ') + 'C' + pts.slice(4, 7).map(xy).join(' ') + 'C' + pts.slice(7, 10).map(xy).join(' ') + 'Z');
      });
      function sh(k, x, y) { return rotAbout(spine(x, y), hips[k].top, swing[k]); }
      var outL = sh('L', 186, 538), outR = sh('R', 389, 551);
      set(g.shorts, 'M' + xy(spine(206, 462)) + 'L' + xy(spine(193, 497)) + 'L' + xy(outL) +
        'C' + [sh('L', 186, 552), sh('L', 198, 559.5), sh('L', 215, 560.8)].map(xy).join(' ') +
        'C' + [sh('L', 232, 563.5), sh('L', 248, 563.5), sh('L', 264, 563.5)].map(xy).join(' ') +
        'L' + xy(spine(268.5, 536.5)) + 'L' + xy(spine(310.5, 532.5)) + 'L' + xy(sh('R', 313.5, 565)) +
        'C' + [sh('R', 338, 567), sh('R', 366, 561), outR].map(xy).join(' ') +
        'L' + xy(spine(378.5, 495)) + 'L' + xy(spine(366, 462)));
      samples.push(outL, outR);
      set(g.shirt, emit(ART.shirt, spine) + 'Z');
      set(g.neck, 'M' + xy(spine(270, 332)) + 'L' + xy(headPt(270, 300)));
      samples.push(spine(185, 489), spine(380, 490));

      /* arms */
      ['L', 'R'].forEach(function (k) {
        var ref = REF[k], s = ref.s;
        // a shrug lifts the elbow; the shoulder itself stays tucked under the chin
        var S = spine(ref.shoulder.x, ref.shoulder.y - Math.min(r.shrug, 2)), lifted = spine(ref.shoulder.x, ref.shoulder.y - r.shrug);
        function dir(a, l, o) { var q = rot(s * Math.sin(a * RAD) * l, Math.cos(a * RAD) * l, r.torso); return pt(o.x + q.x, o.y + q.y); }
        var A = r['arm' + k + 'A'], B = A + r['arm' + k + 'B'];
        var E = dir(A, ref.up, lifted), W = dir(B, ref.fore, E), line = hose(S, E, W);
        set(g['armLine' + k], line.d);
        var mid = ref.digits[1].a, spread = r['spread' + k], d = '';
        ref.digits.forEach(function (f, i) {
          var tip = dir(B + r['hand' + k] + mid + (f.a - mid) * spread, Math.max(1, f.l * r['f' + (i + 1) + k]), W);
          d += 'M' + xy(W) + 'L' + xy(tip);
          if (i === 1) samples.push(tip);
        });
        set(g['hand' + k], d);
        set(g['armHalo' + k], line.tail + d);
        var far = s * r.turn > 0.35, z = r['arm' + k + 'Z'];
        var layer = z < -0.5 || (far && z < 0.5) ? g.back : g.front;
        if (g['arm' + k].parentNode !== layer) layer.appendChild(g['arm' + k]);
        self['_wrist' + k] = W;
      });
      var first = r.turn >= 0 ? g.legR : g.legL;
      if (g.legs.firstChild !== first) g.legs.insertBefore(first, g.legs.firstChild);

      /* root transform, optionally rolled along the ground */
      [[130, 217], [155, 285], [205, 313], [265, 322], [340, 310], [395, 275], [418, 213], [83, 226], [469, 198],
       [95, 179], [91, 126], [115, 65], [192, 52], [273, 8], [326, 18], [383, 50], [420, 94]].concat(HEADS[this.character].tails ? [[33, 102], [30, 180], [515, 98], [518, 176]] : []).forEach(function (p) { samples.push(headPt(p[0], p[1])); });
      var sx = 1 + r.squash * 0.55, sy = 1 - r.squash, low = -1e9, loX = 1e9, hiX = -1e9;
      samples.forEach(function (p) {
        var q = rotAbout(pt(CX + (p.x - CX) * sx, GROUND + (p.y - GROUND) * sy), pt(CX, r.pivY), r.rot);
        low = Math.max(low, q.y); loX = Math.min(loX, q.x); hiX = Math.max(hiX, q.x);
      });
      var y = r.y + r.stick * (GROUND - 6.5 - low);
      M = { sx: sx, sy: sy, y: y, x: r.x, rot: r.rot, pivY: r.pivY, scale: r.scale };
      g.figure.setAttribute('transform',
        'translate(' + n(r.x) + ' ' + n(this.groundY) + ') scale(' + n(r.scale) + ') translate(' + (-CX) + ' ' + n(y - GROUND) + ')' +
        ' rotate(' + n(r.rot) + ' ' + CX + ' ' + n(r.pivY) + ') translate(' + CX + ' ' + GROUND + ') scale(' + (Math.round(sx * 1e4) / 1e4) + ' ' + (Math.round(sy * 1e4) / 1e4) + ') translate(' + (-CX) + ' ' + (-GROUND) + ')');
      var lift = clamp((GROUND - (low + y)) / 320, 0, 1), span = clamp(hiX - loX, 200, 520);
      g.shadow.setAttribute('cx', n(r.x + ((loX + hiX) / 2 - CX) * r.scale));
      g.shadow.setAttribute('cy', n(this.groundY + 9));
      g.shadow.setAttribute('rx', n(span * 0.36 * r.scale * (1 - lift * 0.55)));
      g.shadow.setAttribute('opacity', n(this.shadowless ? 0 : 0.24 * (1 - lift * 0.7)));
    }
    this._frame = { M: M, headPt: headPt };
  };

  /* How much a leg is in its original-drawing position (the shorts are rigid there). */
  var swingRef = { L: 0, R: 0 };
  function refWeight(r, k) {
    var dx = r['foot' + k + 'X'] - SIGNATURE['foot' + k + 'X'], dy = r['foot' + k + 'Y'] - SIGNATURE['foot' + k + 'Y'];
    return 1 - smooth(0, 90, Math.hypot(dx, dy));
  }
  (function () {
    [['L', 228], ['R', 342]].forEach(function (e) {
      var ref = REF[e[0]], top = pt(CX + (e[1] - CX), 508);
      var rest = Math.atan2(ref.hip.y - top.y, ref.hip.x - top.x), want = Math.atan2(ref.ankle.y - top.y, ref.ankle.x - top.x);
      swingRef[e[0]] = clamp(wrap((want - rest) / RAD) * 0.4, -26, 26);
    });
  })();

  proto._drawHead = function (r, set, vis) {
    var g = this.parts, yaw = clamp(r.turn * 0.9 + r.headTurn, -1.15, 1.15), nod = r.nod;
    var HC = 274, HR = 146;
    /* features sit on a ball: yaw rotates them round it */
    function ball(x, y, w) {
      if (w === undefined) w = 1;
      var u = clamp((x - HC) / HR, -0.99, 0.99);
      var nx = HC + HR * Math.sin(Math.asin(u) + yaw * 29 * RAD * w);
      var v = clamp((y - 215) / 110, -1, 1);
      return pt(nx, y + nod * 26 * (1 - v * v * 0.7) * w);
    }
    function line(x, y) { var u = (x - HC) / 122; return ball(x, y, clamp(1 - u * u * u * u, 0, 1) * 0.5); }
    var H = HEADS[this.character], girl = !!H.tails;
    function tress(x, y) {
      var w = clamp((190 - y) / 180, 0, 1); w *= w;
      return pt(x + (r.hairX - yaw * 14) * w, y + (r.hairY + nod * 7) * w);
    }
    /* a smooth cap of hair moves far less than loose spikes */
    set(g.hair, emit(H.hair, girl ? function (x, y) { var q = tress(x, y); return pt(lerp(x, q.x, 0.3), lerp(y, q.y, 0.3)); } : tress));
    ['L', 'R'].forEach(function (k) {
      vis(g['tail' + k], girl); vis(g['tie' + k], girl);
      if (!girl) return;
      var s = k === 'L' ? -1 : 1, c = HEADS.girl.tails[k].tie, far = clamp(s * yaw, 0, 1.15), near = clamp(-s * yaw, 0, 1.15);
      var dx = -s * (far * 24 + near * 10), dy = -nod * 8;
      // bunches trail the head: the hair spring swings them and the head tilt lets them hang
      var a = -r.hairX * 1.5 - r.head * 0.5 - s * r.hairY * 1.9;
      g['tail' + k].setAttribute('transform', 'translate(' + n(dx) + ' ' + n(dy) + ') rotate(' + n(clamp(a, -48, 48)) + ' ' + c.x + ' ' + c.y + ')');
      g['tie' + k].setAttribute('transform', 'translate(' + n(dx + c.x) + ' ' + n(dy + c.y) + ') scale(' + n(Math.max(0.01, 1 - smooth(0.25, 0.6, far))) + ') translate(' + (-c.x) + ' ' + (-c.y) + ')');
    });
    var jaw = emit(ART.jaw, function (x, y) { return pt(x, y); });
    set(g.jaw, jaw);
    var faceD = jaw + emit(H.hairline, line);
    set(g.face, faceD);
    vis(g.shade, r.shade > 0.02);
    if (r.shade > 0.02) {
      set(g.faceClip, faceD);
      set(g.shade, 'M100 60L450 60L450 ' + n(196 + nod * 20) + 'Q280 ' + n(226 + nod * 20) + ' 100 ' + n(206 + nod * 20) + 'Z');
      g.shade.style.opacity = n(0.34 * clamp(r.shade, 0, 1));
    }
    function fr(x, y) { var a = line(x, y), b = tress(x, y); return pt(a.x + (b.x - x) * 0.7, a.y + (b.y - y) * 0.7); }
    set(g.fringe, emit(H.fringe, girl ? line : fr));
    g.earL.setAttribute('transform', 'translate(' + n(yaw > 0 ? yaw * 12 : -yaw * 34) + ' ' + n(-nod * 12) + ')');
    g.earR.setAttribute('transform', 'translate(' + n(yaw < 0 ? yaw * 12 : -yaw * 34) + ' ' + n(-nod * 12) + ')');

    var fx = clamp(1 - r.heart - r.star - r.spiral - r.cross, 0, 1), t = this._time || 0;
    ['L', 'R'].forEach(function (k) {
      var s = k === 'L' ? -1 : 1, c = ball(EYE[k].x, EYE[k].y), near = 1 - 0.16 * clamp(s * yaw, 0, 1);
      var w = r.wide, gx = r.lookX * 10, gy = r.lookY * 9;
      g['eye' + k].setAttribute('transform', 'translate(' + n(c.x + gx * (1 - clamp(w, 0, 1))) + ' ' + n(c.y + gy * (1 - clamp(w, 0, 1))) + ') scale(' + n(near) + ' 1)');
      var px = gx * clamp(w, 0, 1), py = gy * clamp(w, 0, 1), shut = r['eye' + k], cv = r['curve' + k];
      var R = 27 * w * (1 - 0.9 * shut) * fx;
      vis(g['white' + k], R > 2); g['white' + k].setAttribute('r', n(Math.max(0, R)));
      var width = lerp(EYE.r * 2 * r.pupil, 11, smooth(0, 1, shut)) * fx, half = 17 * shut * fx + 0.01;
      vis(g['dot' + k], fx > 0.02);
      g['dot' + k].style.strokeWidth = n(width) + 'px';
      var by = cv * 9 * shut;
      set(g['dot' + k], 'M' + n(px - half) + ' ' + n(py + by) + 'Q' + n(px) + ' ' + n(py - by * 1.9) + ' ' + n(px + half) + ' ' + n(py + by));
      var gl = clamp((r.pupil - 1.1) * 12, 0, 6) * (1 - shut) * fx;
      vis(g['glint' + k], gl > 0.3);
      g['glint' + k].setAttribute('r', n(gl)); g['glint' + k].setAttribute('cx', n(px - 5 * r.pupil)); g['glint' + k].setAttribute('cy', n(py - 5 * r.pupil));
      var lid = r['lid' + k] * (1 - shut) * fx, er = Math.max(EYE.r * r.pupil, 27 * w + 5 * clamp(w * 3, 0, 1));
      vis(g['lidP' + k], lid > 0.02); vis(g['lid' + k], lid > 0.02);
      if (lid > 0.02) {
        var ly = -er + 2 * er * lid, la = s * r.lidA, e = er + 3;
        var tr = 'rotate(' + n(la) + ' 0 ' + n(ly) + ')';
        set(g['lidP' + k], 'M' + n(-e) + ' ' + n(ly) + 'L' + n(-e) + ' ' + n(-er - 6) + 'L' + n(e) + ' ' + n(-er - 6) + 'L' + n(e) + ' ' + n(ly) + 'Z');
        set(g['lid' + k], 'M' + n(-e) + ' ' + n(ly) + 'L' + n(e) + ' ' + n(ly));
        g['lidP' + k].setAttribute('transform', tr); g['lid' + k].setAttribute('transform', tr);
        g['lid' + k].style.opacity = smooth(0.02, 0.15, lid);
      }
      vis(g['lash' + k], !!H.lashes && fx > 0.5);
      if (H.lashes && fx > 0.5) {
        // lashes ride the outer corner of whatever the eye is doing: dot, white, lid or closed arc
        var q0 = Math.max(0, 1 - shut), lx = lerp(17, er, q0) * 0.86, lyy = lerp(by + 1, -er * 0.5 + er * 1.5 * lid, q0), up2 = lerp(cv > 0 ? 0.2 : -0.1, 1, q0);
        var ox = px * q0, oy = py * q0;
        set(g['lash' + k], 'M' + n(ox + s * lx) + ' ' + n(oy + lyy) + 'L' + n(ox + s * (lx + 11)) + ' ' + n(oy + lyy - 9 * up2) +
          'M' + n(ox + s * (lx + 2)) + ' ' + n(oy + lyy + 7 * q0) + 'L' + n(ox + s * (lx + 13)) + ' ' + n(oy + lyy + lerp(8, 4, q0)));
      }
      var beat = 1 + 0.12 * Math.sin(t * 9);
      [['heart', 2.1 * beat, 0], ['star', 2 * beat, Math.sin(t * 3) * 8], ['spiral', 1.15, t * 260 * s], ['cross', 1, 0]].forEach(function (q) {
        var v = r[q[0]], node = g[q[0] + k];
        vis(node, v > 0.02);
        if (v > 0.02) node.setAttribute('transform', 'rotate(' + n(q[2]) + ') scale(' + n(q[1] * v) + ')');
      });
      vis(g['well' + k], r.well > 0.02);
      g['well' + k].setAttribute('transform', 'translate(' + n(s * 14) + ' ' + n(17 + r.well * 3) + ') scale(' + n(r.well) + ')');

      var b = ball(BROW[k].x, BROW[k].y), bl = 21 * r.brow * near, ang = s * r['brow' + k + 'A'];
      vis(g['brow' + k], r.brow > 0.02);
      g['brow' + k].style.opacity = smooth(0, 0.5, r.brow);
      var raise = Math.max(0, w - 0.3) * 12, cy = r.browC * 9;
      g['brow' + k].setAttribute('transform', 'translate(' + n(b.x) + ' ' + n(b.y + r['brow' + k + 'Y'] - raise) + ') rotate(' + n(ang) + ')');
      set(g['brow' + k], 'M' + n(-bl) + ' ' + n(cy / 2) + 'Q0 ' + n(-cy) + ' ' + n(bl) + ' ' + n(cy / 2));
    });

    /* mouth: two lips sharing corners. Equal depth draws a single line. */
    var mc = ball(267.75, 225.25), W = r.mouthW * (1 - 0.14 * Math.abs(yaw)), my = mc.y + r.mouthY + (r.smile < 1 ? (1 - r.smile) * 15 : 0);
    var top = r.smile * (1 - r.flat * clamp(r.open * 2, 0, 1)) - r.open * r.round, bot = r.smile * (1 - r.round * clamp(r.open * 1.5, 0, 1) * 0.9) + r.open * 1.5;
    var kx = lerp(1, 1.75, r.round * clamp(r.open * 3, 0, 1));
    var L = pt(-74.25 * W, 4.75 * W), Rr = pt(74.25 * W, -4.75 * W);
    function lip(d) { return [L, pt(-42.75 * W * kx, 2.75 * W + 41 * d), pt(32.25 * W * kx, -2.05 * W + 49 * d), Rr]; }
    var up = lip(top), dn = lip(bot);
    var place = 'translate(' + n(mc.x + r.mouthX) + ' ' + n(my) + ') rotate(' + n(r.mouthR) + ')';
    var upD, dnD;
    if (r.wavy > 0.01) {
      var pts = function (q, rev) {
        var out = [];
        for (var i = 0; i <= 36; i++) {
          var u = i / 36, v = 1 - u, a = v * v * v, b = 3 * v * v * u, c = 3 * v * u * u, d = u * u * u;
          out.push(pt(a * q[0].x + b * q[1].x + c * q[2].x + d * q[3].x, a * q[0].y + b * q[1].y + c * q[2].y + d * q[3].y +
            Math.sin(u * Math.PI * 6 + t * 7) * 6.5 * r.wavy * Math.sin(Math.PI * clamp(u * 3, 0, 0.5)) * (u > 0.83 ? (1 - u) * 6 : 1)));
        }
        return (rev ? out.reverse() : out).map(xy).join('L');
      };
      upD = 'M' + pts(up); dnD = 'L' + pts(dn, true);
    } else {
      upD = 'M' + xy(up[0]) + 'C' + up.slice(1).map(xy).join(' ');
      dnD = 'C' + xy(dn[2]) + ' ' + xy(dn[1]) + ' ' + xy(dn[0]);
    }
    var isOpen = bot - top > 0.02, shape = upD + dnD + 'Z';
    set(g.mouth, isOpen ? shape : upD);
    g.mouth.setAttribute('transform', place);
    vis(g.mouthIn, isOpen);
    if (isOpen) {
      set(g.mouthClip, shape); g.mouthClip.setAttribute('transform', place);
      set(g.mouthFill, shape); g.mouthFill.setAttribute('transform', place);
      var bottomY = 45 * 0.75 * bot;
      g.tongue.setAttribute('transform', place);
      g.tongue.setAttribute('cx', 0); g.tongue.setAttribute('cy', n(bottomY + 4)); g.tongue.setAttribute('rx', n(46 * W)); g.tongue.setAttribute('ry', n(24 * r.tongue * clamp(r.open * 1.4, 0, 1)));
      vis(g.teeth, r.teeth > 0.02); set(g.teeth, upD); g.teeth.setAttribute('transform', place);
      g.teeth.style.strokeWidth = n(13 + 26 * r.teeth) + 'px';
      vis(g.grit, r.grit > 0.02); vis(g.gritL, r.grit > 0.02);
      if (r.grit > 0.02) {
        set(g.grit, shape); g.grit.setAttribute('transform', place); g.grit.style.opacity = r.grit;
        var gd = '';
        for (var i = -3; i <= 3; i++) gd += 'M' + n(i * 18 * W) + ' -90L' + n(i * 18 * W) + ' 120';
        var ml = lip((top + bot) / 2);
        set(g.gritL, gd + 'M' + xy(ml[0]) + 'C' + ml.slice(1).map(xy).join(' ')); g.gritL.setAttribute('transform', place); g.gritL.style.opacity = r.grit;
      }
    }
    vis(g.blep, r.blep > 0.02);
    if (r.blep > 0.02) {
      var bh = 34 * r.blep, yy = 45 * 0.75 * bot - 2;
      set(g.blep, 'M2 ' + n(yy) + 'L2 ' + n(yy + bh * 0.5) + 'C2 ' + n(yy + bh * 1.25) + ' 34 ' + n(yy + bh * 1.25) + ' 34 ' + n(yy + bh * 0.5) + 'L34 ' + n(yy - 3));
      g.blep.setAttribute('transform', place);
    }

    vis(g.blush, r.blush > 0.02);
    if (r.blush > 0.02) {
      var bd = '';
      [[167, 220], [366, 206]].forEach(function (p) {
        var c = ball(p[0], p[1]);
        for (var j = -1; j <= 1; j++) bd += 'M' + n(c.x + j * 11 + 4) + ' ' + n(c.y - 7) + 'L' + n(c.x + j * 11 - 4) + ' ' + n(c.y + 7);
      });
      set(g.blush, bd); g.blush.style.opacity = clamp(r.blush, 0, 1);
    }
    vis(g.tears, r.tears > 0.02);
    if (r.tears > 0.02) {
      var a = ball(EYE.L.x - 6, 204), b = ball(EYE.R.x + 8, 195);
      set(g.tears, 'M' + xy(a) + 'C' + n(a.x - 14) + ' 225 ' + n(a.x - 20) + ' 250 ' + n(a.x - 19) + ' 278M' + xy(b) + 'C' + n(b.x + 14) + ' 220 ' + n(b.x + 22) + ' 245 ' + n(b.x + 20) + ' 274');
      g.tears.style.opacity = clamp(r.tears, 0, 1); g.tears.setAttribute('stroke-dashoffset', n(-t * 150));
    }
    vis(g.sweat, r.sweat > 0.02);
    var sp = ball(388, 168);
    g.sweat.setAttribute('transform', 'translate(' + n(sp.x - 4) + ' ' + n(sp.y + ((t * 0.5) % 1) * 14) + ') scale(' + n(1.15 * r.sweat) + ')');
    vis(g.vein, r.vein > 0.02);
    g.vein.setAttribute('transform', 'translate(378 88) scale(' + n(r.vein * (1.15 + 0.12 * Math.sin(t * 12))) + ')');
    vis(g.gloom, r.gloom > 0.02);
    if (r.gloom > 0.02) {
      var gl2 = '';
      [[262, 133], [276, 145], [290, 152], [304, 157], [345, 158], [360, 152], [374, 152]].forEach(function (p, i) { var q = ball(p[0], p[1], 0.5); gl2 += 'M' + xy(q) + 'L' + n(q.x) + ' ' + n(q.y + (12 + (i % 3) * 7) * r.gloom); });
      set(g.gloom, gl2); g.gloom.style.opacity = clamp(r.gloom, 0, 1);
    }
  };

  /* ---------------------------------------------------------------- per frame */

  proto.update = function (dt) {
    var s = this.state, t = (this._time += dt), r = Object.assign({}, s), self = this, calm = this.calm ? 0 : 1;
    if (this._drag) this._dragStep(dt, s, r);
    var prev = this._prev || { x: s.x, y: s.y, vx: 0, vy: 0, rot: s.rot };

    /* breathing: feet are pinned by IK, so the whole body settles over them */
    var br = Math.sin(t * 2.1) * s.breath * calm;
    r.stretch += br * 0.009; r.hipY += (br - s.breath * calm) * 1.1 * (1 - s.stick); r.armLA += br * 1.3; r.armRA += br * 1.3; r.head += Math.sin(t * 1.05) * 0.7 * s.breath * calm;

    /* walk / run cycle. Phase follows distance, so planted feet do not slide. */
    if (s.gait > 0.001) {
      var f = s.turn < 0 ? -1 : 1, run = s.gaitRun, duty = lerp(0.6, 0.36, run), D = lerp(205, 400, run);
      this._phase += (s.x - prev.x) / s.scale * f / D + s.gaitLoop * dt;
      this._gait(r, s.gait, f, run, duty, D * duty);
    }

    /* tremble */
    if (s.shake > 0.01) { r.hipX += Math.sin(t * 61) * s.shake * 0.5; r.head += Math.sin(t * 73) * s.shake * 0.4; r.headX += Math.sin(t * 67) * s.shake * 0.5; r.armLA += Math.sin(t * 59) * s.shake * 0.6; r.armRA += Math.sin(t * 63) * s.shake * 0.6; }

    /* gaze */
    var gz = this._gaze, k = 1 - Math.exp(-dt * 9);
    var gl = this._glance;
    if (gl && (gl.left -= dt) <= 0) { gl = this._glance = null; gz.tx = gz.ty = 0; }
    this._tilt += ((gl ? gl.tilt : 0) - this._tilt) * k; r.head += this._tilt;
    gz.x += (gz.tx - gz.x) * k; gz.y += (gz.ty - gz.y) * k;
    var free = clamp(1 - Math.abs(s.lookX) * 1.6, 0, 1) * (1 - clamp(Math.abs(s.rot) / 40, 0, 1));
    r.lookX = clamp(r.lookX + gz.x * free, -1, 1); r.lookY = clamp(r.lookY + gz.y * free, -1, 1);
    var pull = gl ? 0.62 : 0.22;
    r.headTurn += gz.x * pull * free; r.nod += gz.y * pull * free;

    /* blinks */
    var b = this._blink;
    b.next -= dt;
    if (b.next < 0) { b.t = 0; b.next = --this._blinks > 0 ? 0.3 : Math.random() < 0.18 ? 0.28 : rand(2, 5.2); }
    if (b.t >= 0) { b.t += dt / 0.17; b.v = b.t < 1 ? Math.sin(Math.PI * b.t) : 0; if (b.t >= 1) b.t = -1; }
    if (b.v > 0 && s.heart + s.star + s.spiral + s.cross < 0.1) {
      ['L', 'R'].forEach(function (q) {
        if (s['eye' + q] < 0.5) { r['curve' + q] = lerp(s['curve' + q], -0.35, 1 - s['eye' + q]); r['eye' + q] = Math.max(s['eye' + q], b.v); }
      });
    }

    /* talking */
    if (this._talk > 0.01) {
      var m = Math.abs(Math.sin(t * 11) * Math.sin(t * 6.3 + 1)) * this._talk;
      r.open = Math.max(r.open, 0.12 + m * 0.5); r.round = Math.max(r.round, 0.25 + 0.4 * Math.abs(Math.sin(t * 4.1)));
      r.mouthW *= lerp(1, 0.55, this._talk); r.smile *= lerp(1, 0.6, this._talk); r.nod += Math.sin(t * 5) * 0.08 * this._talk;
    }

    /* real speech: the mouth follows the loudness of the voice */
    this._voice += (this._voiceTo - this._voice) * (1 - Math.exp(-dt * 26));
    if (this._voice > 0.015) {
      var vo = clamp(this._voice, 0, 1), sh = 0.5 + 0.5 * Math.sin(t * 7.3) * Math.sin(t * 4.1 + 1);
      r.open = Math.max(r.open * (1 - vo * 0.4), 0.1 + vo * 0.75); r.round = Math.max(r.round, sh * 0.6);
      r.mouthW *= lerp(1, 0.6 + 0.25 * (1 - sh), Math.min(1, vo * 3)); r.smile *= lerp(1, 0.6, Math.min(1, vo * 3));
      r.tongue = Math.max(r.tongue, vo); r.nod += Math.sin(t * 4.3) * 0.1 * vo; r.headY -= vo * 3;
    }

    /* hair is a damped spring pulled by the body's acceleration */
    var vx = dt ? (s.x - prev.x) / dt : 0, vy = dt ? (r.y + r.hipY - prev.y) / dt : 0, vr = dt ? (s.rot + r.head + r.torso - prev.rot) / dt : 0;
    var ax = clamp(-(vx * 0.03 + vr * 0.1), -26, 26), ay = clamp(-vy * 0.02, -20, 20), h = this._hair, st = Math.min(dt, 0.033);
    h.vx += ((ax - h.x) * 190 - h.vx * 13) * st; h.vy += ((ay - h.y) * 190 - h.vy * 13) * st;
    h.x += h.vx * st; h.y += h.vy * st;
    r.hairX += h.x; r.hairY += h.y;
    this._prev = { x: s.x, y: r.y + r.hipY, rot: s.rot + r.head + r.torso };

    this.render(r);
    this._resolved = r;
    this._fxStep(dt);
    var em = EMOTIONS[this._faceName || this.emotion];
    if (em && em.fx && (this._emitAt -= dt) < 0) { this._emitAt = em.fx[1]; self.fx(em.fx[0], em.fx[2]); }
    if (this._bubbleOn) this._placeBubble();
    if (this.onUpdate) this.onUpdate(r);
  };

  proto._gait = function (r, w, f, run, duty, S) {
    var p0 = this._phase, hipBase = { L: -42, R: 28 };
    var lift = lerp(34, 78, run), bob = Math.cos(p0 * Math.PI * 4 - lerp(0.7, 1.9, run));
    ['L', 'R'].forEach(function (k, i) {
      var p = ((p0 + (i ? 0.5 : 0)) % 1 + 1) % 1, x, y, a, u, e;
      if (p < duty) {
        u = p / duty; x = S / 2 - S * u;
        // heel strike, flat, then peel off the toe
        a = 24 * (1 - smooth(0, 0.22, u)) - lerp(34, 48, run) * smooth(0.62, 1, u);
        y = -lerp(20, 34, run) * smooth(0.62, 1, u) - 5 * (1 - smooth(0, 0.22, u));
      } else {
        u = (p - duty) / (1 - duty); e = u * u * (3 - 2 * u);
        x = -S / 2 + S * e;
        a = lerp(-lerp(34, 48, run), 24, smooth(0.15, 0.9, u));
        y = -lift * Math.sin(Math.PI * Math.pow(u, 0.75)) - lerp(20, 34, run) * (1 - u) - 5 * u;
      }
      r['foot' + k + 'X'] = lerp(r['foot' + k + 'X'], hipBase[k] * 0.55 + x * f, w);
      r['foot' + k + 'Y'] = lerp(r['foot' + k + 'Y'], y, w);
      r['foot' + k + 'R'] = lerp(r['foot' + k + 'R'], a, w);
      r['foot' + k + 'D'] = lerp(r['foot' + k + 'D'], f, w);
      r['knee' + k] = lerp(r['knee' + k], f, w);
      var sg = k === 'L' ? -1 : 1, sw = -Math.cos((p - 0.02) * Math.PI * 2) * lerp(30, 52, run) * f, aw = w * r.gaitArms;
      r['arm' + k + 'A'] = lerp(r['arm' + k + 'A'], sg * (sw + 4 * f), aw);
      r['arm' + k + 'B'] = lerp(r['arm' + k + 'B'], sg * f * lerp(24 + sw * f * 0.35, 92, run), aw);
      r['spread' + k] = lerp(r['spread' + k], 0.55, aw);
    });
    r.hipY = lerp(r.hipY, lerp(9, 16, run) - bob * lerp(6, 15, run), w);
    r.y += -w * run * 16 * (0.5 + 0.5 * bob);
    r.torso += w * f * lerp(3, 13, run) + w * Math.sin(p0 * Math.PI * 2) * 1.5;
    r.pelvis += w * Math.sin(p0 * Math.PI * 2) * lerp(3, 4, run) + w * f * 2;
    r.head += -w * f * lerp(1, 7, run) - w * Math.sin(p0 * Math.PI * 4) * 1.6;
    r.headY += w * bob * lerp(2, 4, run);
  };

  /* ---------------------------------------------------------- world positions */

  proto._world = function (p) {
    var M = this._frame.M;
    var q = rotAbout(pt(CX + (p.x - CX) * M.sx, GROUND + (p.y - GROUND) * M.sy), pt(CX, M.pivY), M.rot);
    return pt(M.x + (q.x - CX) * M.scale, this.groundY + (q.y + M.y - GROUND) * M.scale);
  };
  /** Stage position of a point of the head, given in drawing coordinates. */
  proto.headPoint = function (x, y) { return this._world(this._frame.headPt(x, y)); };
  proto.handPoint = function (side) { return this._world(this['_wrist' + side]); };

  /** Make him watch a stage position. Call with nothing to look ahead again. */
  proto.lookAt = function (x, y) {
    var g = this._gaze;
    if (this._glance) return this;
    if (x === undefined) { g.tx = g.ty = 0; return this; }
    var h = this.headPoint(268, 190), dx = x - h.x, dy = y - h.y, d = Math.hypot(dx, dy) || 1, m = Math.min(1, d / 260);
    g.tx = dx / d * m; g.ty = dy / d * m;
    return this;
  };

  /** Look somewhere for a while: x and y from -1 to 1, tilt in degrees. Layers over any move. */
  proto.glance = function (x, y, tilt, seconds) {
    this._gaze.tx = x; this._gaze.ty = y;
    this._glance = { tilt: tilt || 0, left: seconds || 2.5 };
    return this;
  };
  proto.blink = function (times) { this._blinks = times || 1; this._blink.next = 0; return this; };
  /** Loudness of a live voice, 0 to 1. Call it every frame while audio plays. */
  proto.setVoiceLevel = function (v) { this._voiceTo = clamp(v || 0, 0, 1); return this; };
  /** Change parts of the face on top of the current emotion, until the next one. */
  proto.setFace = function (p, duration) {
    var e = EMOTIONS[this._faceName || this.emotion], extra = Object.assign({}, this._faceExtra, expand(p));
    if (this._face) this._face.kill();
    this._faceExtra = extra;
    this._face = gsap.timeline().to(this.state, Object.assign({}, FACE, expand(e.face), extra, { duration: duration || 0.3, ease: 'power2.out' }));
    return this;
  };

  /* ---------------------------------------------------------------- particles */

  /** Emit particles: heart star tear sweat note z question bang spark puff steam spit broken scribble bulb confetti */
  proto.fx = function (kind, opt) {
    if (this._headOnly || !FX[kind]) return this;
    opt = opt || {};
    var def = FX[kind], count = opt.n || 1, self = this;
    for (var i = 0; i < count && this._parts.length < 140; i++) {
      var from = opt.from || 'top', o, sg = Math.random() < 0.5 ? -1 : 1, v;
      if (from === 'eyes') { o = self.headPoint(sg < 0 ? 190 : 342, 195); v = pt(sg * rand(80, 200), rand(-260, -120)); }
      else if (from === 'mouth') { o = self.headPoint(268, 250); v = pt((self.state.turn || 0.3) * rand(300, 620), rand(-60, 160)); }
      else if (from === 'ears') { o = self.headPoint(sg < 0 ? 85 : 468, 205); v = pt(sg * rand(120, 200), rand(-60, 0)); }
      else if (from === 'feet') { o = pt(self.state.x + rand(-110, 110) * self.state.scale, self.groundY - 8); v = pt((o.x - self.state.x) * 1.8, rand(-70, -20)); }
      else if (from === 'side') { o = self.headPoint(440, 70); v = pt(rand(20, 60), rand(-70, -40)); }
      else if (from === 'brow') { o = self.headPoint(sg < 0 ? 130 : 420, 130); v = pt(sg * rand(90, 190), rand(-260, -140)); }
      else if (from === 'sky') { o = pt(self.state.x + rand(-330, 330), self.groundY - rand(720, 900)); v = pt(rand(-40, 40), rand(0, 80)); }
      else { o = self.headPoint(rand(90, 460), rand(-30, 60)); v = pt(rand(-50, 50), rand(-120, -50)); }
      var node = this._el('path', def[1], this.parts.fx, { d: SHAPE[def[0]] });
      if (kind === 'confetti') node.style.fill = ['var(--sm-warm)', 'var(--sm-tear)', 'var(--sm-ink)'][i % 3];
      this._parts.push({ el: node, x: o.x, y: o.y, vx: v.x * (opt.speed || 1), vy: v.y * (opt.speed || 1), g: def[2], life: def[3] * rand(0.8, 1.15), age: 0,
        size: def[4] * rand(0.8, 1.2) * (opt.size || 1) * this.state.scale, rot: kind === 'tear' ? 0 : rand(-18, 18), vr: kind === 'confetti' ? rand(-400, 400) : kind === 'star' ? rand(-150, 150) : 0, kind: kind });
    }
    return this;
  };
  proto._fxStep = function (dt) {
    var floor = this.groundY;
    this._parts = this._parts.filter(function (p) {
      p.age += dt; p.vy += p.g * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt;
      if (p.kind === 'confetti') { p.vy = Math.min(p.vy, 210); p.x += Math.sin(p.age * 6 + p.size * 9) * 1.2; }
      if (p.kind === 'heart' || p.kind === 'note' || p.kind === 'z') p.x += Math.sin(p.age * 4) * 0.7;
      var u = p.age / p.life, wet = p.kind === 'tear' || p.kind === 'sweat' || p.kind === 'spit';
      if (u >= 1 || (wet && p.y > floor)) { p.el.remove(); return false; }
      var sc = p.size * (p.kind === 'puff' || p.kind === 'steam' || p.kind === 'z' ? 0.5 + u * 0.9 : smooth(0, 0.14, u) * (p.kind === 'spark' ? 1 - u : 1));
      p.el.setAttribute('transform', 'translate(' + n(p.x) + ' ' + n(p.y) + ') rotate(' + n(wet ? Math.atan2(p.vy, p.vx) / RAD - 90 : p.rot) + ') scale(' + n(Math.max(0.01, sc)) + ')');
      p.el.setAttribute('opacity', n(1 - smooth(0.65, 1, u)));
      return true;
    });
  };

  /* ------------------------------------------------------------ speech bubble */

  /** Speech bubble. `silent` shows it without moving the mouth. */
  proto.say = function (text, seconds, silent) {
    var g = this.parts, self = this, lines = [''], words = String(text).split(/\s+/);
    words.forEach(function (w) {
      var i = lines.length - 1;
      if ((lines[i] + ' ' + w).trim().length > 20 && lines[i]) lines.push(w); else lines[i] = (lines[i] + ' ' + w).trim();
    });
    while (g.bubbleText.firstChild) g.bubbleText.firstChild.remove();
    lines.forEach(function (l, i) { var ts = self._el('tspan', '', g.bubbleText, { x: 0, y: -(lines.length - 1 - i) * 36 - 46 }); ts.textContent = l; });
    var w = 0; try { w = g.bubbleText.getBBox().width; } catch (e) { w = lines[0].length * 15; }
    var hw = Math.max(46, w / 2 + 26), top = -(lines.length * 36) - 52, r = 26;
    g.bubbleBox.setAttribute('d', 'M' + (-hw + r) + ' ' + top + 'L' + (hw - r) + ' ' + top + 'Q' + hw + ' ' + top + ' ' + hw + ' ' + (top + r) + 'L' + hw + ' ' + (-26 - r) + 'Q' + hw + ' -26 ' + (hw - r) + ' -26L16 -26L-6 0L-10 -26L' + (-hw + r) + ' -26Q' + (-hw) + ' -26 ' + (-hw) + ' ' + (-26 - r) + 'L' + (-hw) + ' ' + (top + r) + 'Q' + (-hw) + ' ' + top + ' ' + (-hw + r) + ' ' + top + 'Z');
    this._bubbleHW = hw; this._bubbleH = -top; this._bubbleOn = true; this._bubbleS = 0.6;
    if (this._sayTl) this._sayTl.kill();
    var dur = seconds || Math.max(1.4, text.length * 0.07);
    return new Promise(function (res) {
      self._sayTl = gsap.timeline({ onComplete: function () { self._bubbleOn = false; res(); } })
        .to(g.bubble, { opacity: 1, duration: 0.15 }, 0).to(self, { _bubbleS: 1, duration: 0.35, ease: 'back.out(2)' }, 0)
        .to(self, { _talk: silent ? 0 : 1, duration: 0.15 }, 0).to(self, { _talk: 0, duration: 0.2 }, dur)
        .to(g.bubble, { opacity: 0, duration: 0.25 }, dur + 0.7);
    });
  };
  proto._placeBubble = function () {
    var h = this.headPoint(300, -14), b = this.bounds, hw = this._bubbleHW;
    var x = clamp(h.x, isFinite(b[0]) ? b[0] - 150 + hw : -1e9, isFinite(b[1]) ? b[1] + 150 - hw : 1e9);
    this.parts.bubble.setAttribute('transform', 'translate(' + n(x) + ' ' + n(Math.max(h.y, this._bubbleH + 12)) + ') scale(' + n(this._bubbleS) + ')');
  };

  /* --------------------------------------------------------------- performing */

  proto.on = function (name, fn) { (this._events[name] = this._events[name] || []).push(fn); return this; };
  proto._fire = function (name, v) { (this._events[name] || []).forEach(function (f) { f(v); }); };

  /** Tween any parameters: man.pose({ armLA: 150, smile: -1 }, 0.4). Accepts a saved pose name too. */
  proto.pose = function (p, duration, ease) {
    var v = typeof p === 'string' ? POSES[p] : expand(p), self = this;
    if (typeof p === 'string') { this._endBody(); this.move = null; this._fire('move', null); }
    return new Promise(function (res) {
      gsap.to(self.state, Object.assign({}, v, { duration: duration === undefined ? 0.5 : duration, ease: ease || 'power2.inOut', overwrite: 'auto', onComplete: res }));
    });
  };

  /** Show an emotion. The body joins in unless a move is playing. opt: { intensity, faceOnly } */
  proto.emote = function (name, opt) {
    var e = EMOTIONS[name]; opt = opt || {};
    if (!e) throw new Error('Unknown emotion: ' + name);
    this.emotion = name; this._intensity = opt.intensity === undefined ? 1 : opt.intensity; this._faceOnly = !!opt.faceOnly;
    if (this.move === 'posed') this.move = null;
    this._setFace(name);
    if (!this.move && !this._drag && !opt.faceOnly) this._rest(0.4);
    this._fire('emotion', name);
    return this;
  };

  proto._setFace = function (name) {
    var e = EMOTIONS[name], s = this.state, k = this._intensity === undefined ? 1 : this._intensity;
    var v = Object.assign({}, FACE, expand(e.face)), key;
    if (k !== 1) for (key in v) v[key] = lerp(FACE[key], v[key], k);
    if (this._face) this._face.kill();
    this._faceName = name; this._emitAt = 0.25; this._faceExtra = null;
    var tl = this._face = gsap.timeline();
    tl.to(s, Object.assign({}, v, { duration: e.snap || 0.34, ease: e.snap ? 'back.out(2)' : 'power2.out' }));
    if (e.faceLoop) tl.add(e.faceLoop(gsap.timeline({ repeat: -1 }), s, this));
    if (e.enter) e.enter(this);
  };

  proto._endBody = function () {
    if (this._body) { this._body.kill(); this._body = null; }
    gsap.killTweensOf(this.state, Object.keys(STAND).concat('x').join(','));
    this.state.rot = wrap(this.state.rot);
    if (this._done) { var d = this._done; this._done = null; d(false); }
  };

  /* Settle into the body language of the current emotion. */
  proto._rest = function (dur) {
    var e = EMOTIONS[this.emotion], use = !this._faceOnly, s = this.state;
    if (this._body) this._body.kill();
    var tl = this._body = gsap.timeline();
    var target = use && e.body ? (e.body === 'signature' ? SIGNATURE : body(e.body)) : body({});
    tl.to(s, Object.assign({}, target, { duration: dur || 0.45, ease: 'power2.inOut' }));
    if (use && e.bodyLoop && !this.calm) tl.add(e.bodyLoop(gsap.timeline({ repeat: -1 }), s, this));
  };

  /** Play a move. Resolves true when it finishes, false when something replaces it. */
  proto.play = function (name, opt) {
    var m = MOVES[name], self = this;
    if (!m) return Promise.reject(new Error('Unknown move: ' + name));
    if (this._drag) return Promise.resolve(false);
    this._endBody();
    this.move = name; this._fire('move', name);
    this._setFace(m.face && this.emotion === 'smile' ? m.face : this.emotion);
    return new Promise(function (res) {
      self._done = res;
      var tl = self._body = gsap.timeline({ onComplete: function () { self._finish(); } });
      var api = {
        tl: tl, s: self.state, man: self, opt: opt || {},
        to: function (p, d, ease, at) { tl.to(self.state, Object.assign(body(p), { duration: d, ease: ease || 'power2.inOut' }), at); return api; },
        add: function (p, d, ease, at) { tl.to(self.state, Object.assign(expand(p), { duration: d, ease: ease || 'power2.inOut' }), at); return api; },
        call: function (fn, at) { tl.call(fn, null, at); return api; },
        loop: function (times, fn) {
          var l = gsap.timeline({ repeat: times - 1 });
          fn(function (p, d, ease, at) { l.to(self.state, Object.assign(expand(p), { duration: d, ease: ease || 'sine.inOut' }), at); }, l);
          tl.add(l); return api;
        }
      };
      m.run(api, self);
    });
  };
  proto._finish = function () {
    var d = this._done; this._done = null; this.move = null;
    this.state.rot = wrap(this.state.rot);
    if (this._faceName !== this.emotion) this._setFace(this.emotion);
    this._rest(0.45); this._fire('move', null);
    if (d) d(true);
  };
  /** Freeze every loop where it is so the parameters can be posed by hand. keepFace leaves the face alive. */
  proto.hold = function (keepFace) {
    if (this.move === 'posed') return this;
    this._endBody(); if (this._face && !keepFace) this._face.kill();
    this.move = 'posed'; this._fire('move', 'posed');
    return this;
  };
  /** The current pose as a plain object holding only what differs from standing. */
  proto.getPose = function () {
    var out = {}, s = this.state;
    Object.keys(DEFAULTS).forEach(function (k) { if (k !== 'x' && k !== 'scale' && Math.abs(s[k] - DEFAULTS[k]) > 0.005) out[k] = n(s[k]); });
    return out;
  };
  /** Stop the current move and settle. */
  proto.stop = function () { if (this.move) { this._endBody(); this._finish(); } return this; };

  proto._clampX = function (x) { return clamp(x, this.bounds[0], this.bounds[1]); };
  /* Pick the side with room for a travelling move. */
  proto._dir = function (want, need) {
    var l = this.state.x - this.bounds[0], r = this.bounds[1] - this.state.x;
    if (want) return want;
    return r >= need || r >= l ? 1 : -1;
  };

  /** Walk (or run) to a stage x. opt: { run, speed } */
  proto.walkTo = function (x, opt) { return this.play('walkTo', Object.assign({ x: x }, opt)); };

  /* ------------------------------------------------------------- picking up */

  proto.grab = function (x, y) {
    this._endBody(); this.move = 'held'; this._fire('move', 'held');
    var s = this.state;
    this._drag = { x: x, y: y, vx: 0, vy: 0, dx: s.x - x, dy: (s.y - y), r: s.rot, vr: 0, px: x };
    this._setFace('surprised');
    gsap.to(s, Object.assign(body({ armA: 118, armB: 24, spread: 1.1, footLX: -78, footRX: 54, footY: 26, footR: -46 }), { duration: 0.35, ease: 'power2.out' }));
    var keep = this; ['y', 'rot', 'pivY'].forEach(function (k) { gsap.killTweensOf(keep.state, k); });
    gsap.to(s, { pivY: 120, duration: 0.35 });
    return this;
  };
  proto.dragTo = function (x, y) { if (this._drag) { this._drag.x = x; this._drag.y = y; } return this; };
  proto._dragStep = function (dt, s, r) {
    var d = this._drag, k = 1 - Math.exp(-dt * 16), tx = this._clampX(d.x + d.dx), ty = Math.min(0, d.y + d.dy), ox = s.x, oy = s.y;
    s.x += (tx - s.x) * k; s.y += (ty - s.y) * k;
    d.vx = lerp(d.vx, (s.x - ox) / Math.max(dt, 0.001), 0.3); d.vy = lerp(d.vy, (s.y - oy) / Math.max(dt, 0.001), 0.3);
    d.vr += ((clamp(d.vx * 0.045, -50, 50) - s.rot) * 70 - d.vr * 6) * Math.min(dt, 0.033); s.rot += d.vr * Math.min(dt, 0.033);
    var t = this._time, air = clamp(-s.y / 60, 0, 1);
    s.footLX = -78 + Math.sin(t * 9) * 26 * air - s.rot * 0.5; s.footRX = 54 + Math.sin(t * 9 + 2) * 26 * air - s.rot * 0.5;
    ['x', 'y', 'rot', 'footLX', 'footRX'].forEach(function (q) { r[q] = s[q]; });
  };
  proto.release = function () {
    var d = this._drag, self = this, s = this.state;
    if (!d) return this;
    this._drag = null;
    gsap.killTweensOf(s, Object.keys(STAND).join(','));
    var h = Math.max(0, -s.y), up = clamp(-d.vy * 0.12, 0, 130), T = 0.12 + Math.sqrt((h + up) / 1500), tl = this._body = gsap.timeline({ onComplete: function () { self._finish(); } });
    tl.to(s, { x: this._clampX(s.x + clamp(d.vx, -1400, 1400) * T * 0.8), duration: T + (up ? 0.18 : 0), ease: 'none' }, 0);
    if (up) tl.to(s, { y: s.y - up, duration: 0.18, ease: 'power2.out' }, 0);
    tl.to(s, { y: 0, duration: T, ease: 'power2.in' }).to(s, { rot: 0, pivY: STAND.pivY, duration: T, ease: 'power1.inOut' }, '<');
    if (h > 60) {
      tl.call(function () { self.fx('puff', { n: 7, from: 'feet' }); self._setFace(h > 190 ? 'dizzy' : 'smile'); });
      tl.to(s, Object.assign(body({ hipY: 62, squash: 0.1, armA: 70, armB: 20, head: 5, footLX: -112, footRX: 88 }), { duration: 0.1, ease: 'power2.out' }));
      tl.to(s, Object.assign(body({}), { duration: 0.6, ease: 'back.out(1.8)' }));
      if (h > 190) tl.to(s, { hipX: 22, torso: 7, head: 9, duration: 0.4, ease: 'sine.inOut', yoyo: true, repeat: 3 });
    } else this._setFace(this.emotion);
    return this;
  };

  proto.destroy = function () {
    if (this._tick) gsap.ticker.remove(this._tick);
    [this._face, this._body, this._sayTl].forEach(function (t) { if (t) t.kill(); });
    gsap.killTweensOf(this.state); this.root.remove();
  };

  /* ---------------------------------------------------------------- emotions */
  /* face / body: parameters. faceLoop / bodyLoop: repeating timelines that start and
     end on those parameters. fx: [kind, seconds between, options].                 */

  function loopTo(tl, s, list, ease) {
    list.forEach(function (q) { tl.to(s, Object.assign(expand(q[0]), { duration: q[1], ease: q[2] || ease || 'sine.inOut' })); });
    return tl;
  }
  var hips = Object.assign(reach('L', 180, 470, -1), reach('R', 388, 470, -1), { f1: 0.2, f2: 0.4, f3: 0.2, armZ: 0 });
  var LAUGH = { eye: 1, curve: 1, smile: 0.75, open: 0.85, flat: 0.85, teeth: 0.7, tongue: 1, brow: 1, browY: -8, browA: 6, mouthY: -10 };

  var WIPE = reach('R', 352, 205);

  var EMOTIONS = {
    smile: { label: 'Smile', group: 'Happy', face: {}, body: 'signature' },
    happy: { label: 'Happy', group: 'Happy', also: 'joy joyful glad cheerful', face: { smile: 1.15, open: 0.28, flat: 0.5, teeth: 0.6, brow: 1, browY: -7, blush: 0.5 }, body: { armA: 48, armB: 46 },
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ hipX: -9, torso: 3, head: -5 }, 0.5], [{ hipX: 9, torso: -3, head: 5 }, 1], [{ hipX: 0, torso: 0, head: 0 }, 0.5]]); } },
    laugh: { label: 'Laugh', group: 'Happy', also: 'laughing lol', face: LAUGH, body: Object.assign({ torso: -5, head: -9, armRA: 52, armRB: 60 }, reach('L', 236, 452, -1)),
      faceLoop: function (t, s) { return loopTo(t, s, [[{ open: 0.5 }, 0.11], [{ open: 0.85 }, 0.11]]); },
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ hipY: 12, headY: 7, shrug: 8 }, 0.11], [{ hipY: -5, headY: 0, shrug: 0 }, 0.11]]); } },
    tearsOfJoy: { label: 'Crying laughing', group: 'Happy', face: Object.assign({}, LAUGH, { open: 1.05, well: 1, blush: 0.6 }),
      body: Object.assign({ torso: 16, head: 13, hipY: 24 }, reach('L', 232, 440, -1), reach('R', 300, 440, -1)), fx: ['tear', 0.22, { from: 'eyes' }],
      faceLoop: function (t, s) { return loopTo(t, s, [[{ open: 0.65 }, 0.1], [{ open: 1.05 }, 0.1]]); },
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ hipY: 36, torso: 19, headY: 8 }, 0.12], [{ hipY: 24, torso: 16, headY: 0 }, 0.12]]); } },
    excited: { label: 'Excited', group: 'Happy', also: 'thrilled', face: { smile: 1.1, open: 0.8, flat: 0.75, teeth: 0.6, tongue: 1, pupil: 1.4, brow: 1, browY: -13, mouthY: -8, blush: 0.5 }, body: { armA: 96, armB: 26, spread: 1.2 }, fx: ['spark', 0.28, {}],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ hipY: 26, squash: 0.04, armA: 82 }, 0.12], [{ hipY: -8, y: -44, squash: -0.05, armA: 110, footY: 12, footR: -30 }, 0.15, 'power2.out'], [{ hipY: -5, y: 0, squash: 0, armA: 96, footY: 0, footR: 0 }, 0.15, 'power2.in']]); } },
    love: { label: 'In love', group: 'Happy', also: 'love adore', face: { heart: 1, smile: 1.2, open: 0.45, flat: 0.7, teeth: 0.3, tongue: 0.8, blush: 1, brow: 1, browY: -14, browA: 8 }, body: Object.assign({ torso: 4, head: -7, kneeL: 1, kneeR: -1 }, reach('L', 252, 378, -1), reach('R', 290, 378, -1), { spread: 0.4 }), fx: ['heart', 0.34, {}],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ hipX: -12, head: 8, torso: -4 }, 0.9], [{ hipX: 12, head: -7, torso: 4 }, 0.9]]); } },
    starstruck: { label: 'Starstruck', group: 'Happy', face: { star: 1, smile: 1, open: 0.9, flat: 0.8, tongue: 1, teeth: 0.5, brow: 1, browY: -14, mouthY: -8 }, body: both(285, 108), fx: ['spark', 0.24, {}] },
    proud: { label: 'Proud', group: 'Happy', also: 'pride', face: { eye: 1, curve: 1, smile: 0.95, brow: 1, browY: -10, blush: 0.3 }, body: Object.assign({}, hips, { torso: -5, nod: -0.6, stretch: 1.06, footLX: -108, footRX: 84 }) },
    calm: { label: 'Calm', group: 'Happy', also: 'peaceful content serene relaxed', face: { eye: 1, curve: -0.8, smile: 0.5, mouthW: 0.6, breath: 1.8, brow: 1, browY: -3 }, body: { armA: 34, armB: 8 } },
    wink: { label: 'Wink', group: 'Happy', face: { eyeR: 1, curveR: 1, smile: 1.1, mouthR: -6, brow: 1, browLY: -11, browRY: 5 }, body: { head: 9, torso: 2, armRA: 74, armRB: 62, f1R: 1.1, f2R: 0.15, f3R: 0.15, spreadR: 0.2 } },
    silly: { label: 'Silly', group: 'Happy', also: 'goofy playful', face: { eyeL: 1, curveL: 1, pupil: 1.35, smile: 1.1, open: 0.25, blep: 1, brow: 1, browLY: 4, browRY: -14 }, body: Object.assign(reach('L', 92, 238), reach('R', 458, 214), { spread: 1.3, head: -10 }),
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ hand: 28, head: 10 }, 0.22], [{ hand: -14 }, 0.22], [{ hand: 28, head: -10 }, 0.22], [{ hand: 0 }, 0.22]]); } },
    smug: { label: 'Smug', group: 'Happy', face: { lid: 0.46, lookX: 0.55, smile: 0.6, mouthW: 0.62, mouthR: -13, mouthX: 14, brow: 1, browLY: 3, browRY: -13, browA: -5 }, body: Object.assign({}, hips, { torso: -4, head: 7 }) },
    cheeky: { label: 'Mischievous', group: 'Happy', face: { lid: 0.3, lidA: 15, smile: 1.15, open: 0.5, flat: 0.45, grit: 1, mouthY: -8, brow: 1, browA: -22, browY: 3 }, body: Object.assign({ torso: 7, shrug: 10, head: 4 }, reach('L', 258, 398, -1), reach('R', 284, 398, -1)),
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ armLB: -84, armRB: -108 }, 0.2], [{ armLB: -108, armRB: -84 }, 0.2]]); } },

    surprised: { label: 'Surprised', group: 'Startled', also: 'surprise', snap: 0.22, face: { wide: 1, pupil: 0.75, smile: 0, mouthW: 0.42, open: 0.75, round: 1, brow: 1, browY: -10, browC: 0.9 }, body: { armA: 76, armB: 60, spread: 1.3, shrug: 10, torso: -3, headY: -6, stretch: 1.05 }, enter: function (m) { m.fx('bang', { from: 'side', n: 1 }); } },
    shocked: { label: 'Shocked', group: 'Startled', snap: 0.18, face: { wide: 1.25, pupil: 0.4, smile: 0, mouthW: 0.5, open: 1.15, round: 1, mouthY: 4, brow: 1, browY: -12, browA: 8, gloom: 1 }, body: both(278, 118) },
    scared: { label: 'Scared', group: 'Startled', also: 'fear afraid frightened', face: { wide: 1.05, pupil: 0.5, smile: -0.25, mouthW: 0.85, wavy: 1, brow: 1, browA: 22, browY: -8, sweat: 1, shake: 5 }, body: Object.assign({ hipY: 22, shrug: 16, headY: 8, kneeL: 1, kneeR: -1, footLX: -66, footRX: 42 }, reach('L', 306, 396, -1), reach('R', 234, 404, -1), { spread: 0.4 }), fx: ['sweat', 0.5, { from: 'brow' }] },
    nervous: { label: 'Nervous', group: 'Startled', face: { smile: 0.4, open: 0.48, flat: 0.5, grit: 1, mouthW: 0.8, brow: 1, browA: 18, browY: -4, sweat: 1, shake: 1.5 }, body: Object.assign({ shrug: 10, kneeL: 1, kneeR: -1 }, reach('L', 262, 420, -1), reach('R', 282, 420, -1)),
      faceLoop: function (t, s) { return loopTo(t, s, [[{ lookX: -0.9 }, 0.14], [{ lookX: -0.9 }, 0.8], [{ lookX: 0.9 }, 0.16], [{ lookX: 0.9 }, 0.7], [{ lookX: 0 }, 0.14]]); } },
    confused: { label: 'Confused', group: 'Startled', also: 'confusion puzzled', face: { smile: -0.3, mouthW: 0.5, mouthR: -10, brow: 1, browLY: 5, browRY: -15, browLA: -12, browRA: 10, lookX: 0.4, lookY: -0.7 }, body: Object.assign({ head: 13, torso: 2 }, reach('R', 412, 150)), fx: ['question', 1.1, { from: 'side' }],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ handR: 22 }, 0.14], [{ handR: -12 }, 0.14], [{ handR: 22 }, 0.14], [{ handR: 0 }, 0.14], [{ handR: 0 }, 0.8]]); } },

    sad: { label: 'Sad', group: 'Sad', also: 'sadness unhappy upset', face: { smile: -0.75, mouthW: 0.68, brow: 1, browA: 22, browY: -3, lookY: 0.8, lid: 0.12, lidA: -14 }, body: { torso: 5, head: 8, nod: 0.65, hipY: 12, armLA: 19, armRA: 25, armB: 0, spread: 0.45, shrug: -8, headY: 8, stretch: 0.95 },
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ hipX: -5, head: 4 }, 1.5], [{ hipX: 0, head: 8 }, 1.5]]); } },
    cry: { label: 'Cry', group: 'Sad', also: 'crying weep tears', face: { eye: 1, curve: -0.9, smile: -0.85, mouthW: 0.7, wavy: 0.35, brow: 1, browA: 26, browY: -2, tears: 1 }, body: Object.assign({ torso: 4, head: 6, hipY: 14, nod: 0.3, shrug: 10 }, WIPE, { armLA: 20, armLB: 6, f1R: 0.35, f2R: 0.4, f3R: 0.35 }), fx: ['tear', 0.3, { from: 'eyes', speed: 0.5 }],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ armRB: WIPE.armRB + 16, shrug: 16, headY: 5 }, 0.24], [{ armRB: WIPE.armRB, shrug: 10, headY: 0 }, 0.3], [{ shrug: 17, headY: 6 }, 0.16], [{ shrug: 10, headY: 0 }, 0.5]]); } },
    sob: { label: 'Bawling', group: 'Sad', face: { cross: 1, smile: -0.5, open: 1.1, mouthW: 0.8, round: 0.45, tongue: 1, brow: 1, browA: 24, browY: -4, tears: 1, blush: 0.5 }, body: { torso: -4, nod: -0.75, head: -4, armA: 26, armB: 26, f1: 0.3, f2: 0.35, f3: 0.3 }, fx: ['tear', 0.06, { from: 'eyes', n: 2, speed: 1.35 }],
      faceLoop: function (t, s) { return loopTo(t, s, [[{ open: 0.85 }, 0.16], [{ open: 1.1 }, 0.16]]); },
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ head: 5, armA: 34, hipY: 8 }, 0.18], [{ head: -4, armA: 26, hipY: -5 }, 0.18]]); } },
    pleading: { label: 'Pleading', group: 'Sad', face: { pupil: 1.75, smile: -0.4, mouthW: 0.34, brow: 1, browA: 26, browY: -11, well: 0.6, blush: 0.5 }, body: Object.assign({ head: -6, nod: -0.2, hipY: 14 }, reach('L', 258, 362, -1), reach('R', 284, 362, -1), { spread: 0.2 }) },
    hurt: { label: 'In pain', group: 'Sad', also: 'hurt pain ouch', face: { cross: 1, smile: -0.3, open: 0.6, grit: 1, mouthW: 0.8, brow: 1, browA: -14, well: 0.7, shake: 2 }, body: Object.assign({ torso: 11, hipY: 24, head: 6, shrug: 12 }, reach('L', 240, 440, -1), reach('R', 304, 440, -1)), fx: ['star', 0.35, {}] },
    guilty: { label: 'Guilty', group: 'Sad', also: 'guilt', face: { lookX: -0.8, lookY: 0.5, smile: -0.3, mouthW: 0.45, mouthX: -8, brow: 1, browA: 20, browY: -4, sweat: 0.8 }, body: { headTurn: -0.45, nod: 0.35, shrug: 12, armA: 20, armB: -30, armZ: -1, kneeL: 1, kneeR: 1 } },
    lonely: { label: 'Lonely', group: 'Sad', also: 'alone', face: { smile: -0.45, mouthW: 0.4, lid: 0.35, lidA: -10, lookY: 0.6, lookX: 0.3, brow: 1, browA: 18, gloom: 0.8 }, body: Object.assign({ hipY: 124, torso: 4, head: 9, nod: 0.5, headY: 6, footLX: -126, footRX: 106, footR: 0, kneeL: -1, kneeR: 1 }, reach('L', 196, 452, -1), reach('R', 372, 452, -1)) },

    angry: { label: 'Angry', group: 'Angry', also: 'anger mad cross', face: { lid: 0.24, lidA: 22, smile: -0.7, mouthW: 0.66, brow: 1, browA: -27, browY: 7, browC: 0, vein: 1 }, body: Object.assign({}, hips, { torso: 5, shrug: 8, footLX: -112, footRX: 88 }),
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ footRR: 26 }, 0.13], [{ footRR: 0 }, 0.1, 'power2.in'], [{ footRR: 0 }, 0.2]]); } },
    furious: { label: 'Furious', group: 'Angry', also: 'fury livid', snap: 0.2, face: { lid: 0.22, lidA: 26, pupil: 0.8, smile: -0.55, open: 0.85, grit: 1, mouthW: 0.95, mouthY: -6, brow: 1, browA: -34, browY: 10, browC: -0.2, vein: 1.2, blush: 1, shake: 5 }, body: { armA: 70, armB: 66, f1: 0.25, f2: 0.3, f3: 0.25, torso: 4, shrug: 14, hipY: 20, footLX: -126, footRX: 100 }, fx: ['steam', 0.12, { from: 'ears' }],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ armA: 86, armB: 52, hipY: 10 }, 0.16], [{ armA: 70, armB: 66, hipY: 20 }, 0.12, 'power2.in']]); } },
    annoyed: { label: 'Annoyed', group: 'Angry', also: 'irritated', face: { lid: 0.5, lookX: 0.75, lookY: -0.3, smile: -0.2, mouthW: 0.5, mouthX: 10, brow: 1, browLA: -14, browRA: -4, browLY: 8, browRY: -8 }, body: Object.assign({ head: -5, headTurn: 0.2 }, reach('L', 316, 410, -1), reach('R', 222, 418, -1), { spread: 0.3 }) },
    disgusted: { label: 'Disgusted', group: 'Angry', also: 'disgust gross yuck', face: { lid: 0.4, lidA: 10, smile: -0.6, open: 0.22, wavy: 0.6, mouthW: 0.7, mouthR: 7, blep: 0.7, brow: 1, browLA: -20, browRA: -8, browLY: 8, browRY: -4 }, body: { headTurn: -0.45, torso: -8, head: -7, armRA: 74, armRB: 62, armLA: 70, armLB: 62, hand: 22 } },
    determined: { label: 'Determined', group: 'Angry', face: { lid: 0.18, lidA: 17, smile: 0.35, mouthW: 0.55, brow: 1, browA: -22, browY: 5, browC: 0.1 }, body: { armRA: 72, armRB: 68, f1: 0.25, f2: 0.3, f3: 0.25, armLA: 40, armLB: -60, torso: 4, footLX: -116, footRX: 90 },
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ armRA: 94, armRB: 34 }, 0.3], [{ armRA: 72, armRB: 68 }, 0.12, 'power3.in'], [{ armRA: 72 }, 0.8]]); } },

    neutral: { label: 'Neutral', group: 'Low', face: { smile: 0.12, mouthW: 0.6 }, body: {} },
    thoughtful: { label: 'Thoughtful', group: 'Low', also: 'thinking pensive', face: { lookX: 0.6, lookY: -0.85, smile: 0.1, mouthW: 0.4, mouthX: 12, brow: 1, browLY: 2, browRY: -12 }, body: Object.assign({ head: 6, nod: -0.15 }, reach('R', 312, 306, -1), reach('L', 318, 428, -1), { f2R: 0.9, f1R: 0.2, f3R: 0.2 }) },
    shy: { label: 'Shy', group: 'Low', face: { lookX: -0.6, lookY: 0.5, smile: 0.6, mouthW: 0.42, blush: 1, brow: 1, browA: 16, browY: -6 }, body: Object.assign({ head: 10, nod: 0.2, shrug: 10, kneeL: 1, kneeR: -1, footLX: -60, footRX: 36, footLD: 0.8, footRD: -0.8 }, reach('L', 258, 440, -1), reach('R', 282, 440, -1)),
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ hipX: -10, torso: 4 }, 0.8], [{ hipX: 10, torso: -4 }, 1.2], [{ hipX: 0, torso: 0 }, 0.6]]); } },
    embarrassed: { label: 'Embarrassed', group: 'Low', face: { eye: 1, curve: 1, smile: 0.5, open: 0.18, wavy: 0.6, mouthW: 0.75, blush: 1, sweat: 1, brow: 1, browA: 20 }, body: Object.assign({ head: -9, shrug: 8, armLA: 16, armLB: 8 }, reach('R', 424, 158)),
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ handR: 24 }, 0.16], [{ handR: -10 }, 0.16]]); } },
    bored: { label: 'Bored', group: 'Low', also: 'boredom', face: { lid: 0.56, smile: -0.12, mouthW: 0.5, mouthX: -10, lookX: -0.4, brow: 1, browY: 4, browC: 0 }, body: Object.assign({ torso: 7, head: 12, hipX: 14, armRA: 26, armRB: 0 }, reach('L', 178, 300), { spreadL: 0.4 }) },
    sleepy: { label: 'Sleepy', group: 'Low', also: 'drowsy', face: { lid: 0.68, smile: 0, mouthW: 0.28, open: 0.1, round: 1, brow: 1, browY: -6, browC: 0.8, breath: 2 }, body: { armLA: 19, armRA: 25, armB: 0, spread: 0.4, torso: 4, headY: 6 }, fx: ['z', 1.3, { from: 'side' }],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ head: 15, nod: 0.6, hipY: 14 }, 2, 'power1.in'], [{ head: -3, nod: -0.1, hipY: -5 }, 0.24, 'power2.out'], [{ head: 0, nod: 0 }, 0.9]]); },
      faceLoop: function (t, s) { return loopTo(t, s, [[{ lid: 0.98 }, 2, 'power1.in'], [{ lid: 0.3 }, 0.24, 'power2.out'], [{ lid: 0.68 }, 0.9]]); } },
    tired: { label: 'Exhausted', group: 'Low', also: 'tired worn out', face: { lid: 0.5, lidA: -10, smile: -0.1, open: 0.4, mouthW: 0.5, round: 0.6, tongue: 1, sweat: 1, brow: 1, browA: 16 }, body: Object.assign({ torso: 13, hipY: 30, head: 7, nod: 0.3 }, { armA: 12, armB: -22, footLX: -112, footRX: 88 }), fx: ['sweat', 0.7, { from: 'brow', speed: 0.5 }],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ stretch: 1.05, shrug: 12, headY: -5 }, 0.45], [{ stretch: 1, shrug: 0, headY: 0 }, 0.5]]); } },
    dizzy: { label: 'Dizzy', group: 'Low', face: { spiral: 1, smile: -0.1, wavy: 1, mouthW: 0.7, brow: 1, browLY: -10, browRY: 2 }, body: { armA: 48, armB: 22 }, fx: ['star', 0.4, {}],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ hipX: -20, torso: 8, head: 10, pelvis: -4 }, 0.6], [{ hipX: 20, torso: -8, head: -10, pelvis: 4 }, 1.1], [{ hipX: 0, torso: 0, head: 0, pelvis: 0 }, 0.5]]); } },
    sick: { label: 'Sick', group: 'Low', also: 'ill nauseous', face: { lid: 0.5, lidA: -8, smile: -0.35, wavy: 1, mouthW: 0.62, brow: 1, browA: 18, sweat: 1, gloom: 1 }, body: Object.assign({ torso: 10, hipY: 20, head: 7 }, reach('L', 244, 446, -1), reach('R', 284, 290, -1)),
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ hipX: -8, head: 10 }, 0.9], [{ hipX: 0, head: 7 }, 0.9]]); } }
  };

  var CLENCH = { f1: 0.25, f2: 0.3, f3: 0.25 };
  function merge() { return Object.assign.apply(null, [{}].concat([].slice.call(arguments))); }
  var CROSSED = merge(reach('L', 316, 410, -1), reach('R', 222, 418, -1), { spread: 0.3 });
  var HEART = merge(reach('L', 296, 386, -1), { spreadL: 0.4 });       // one hand on the heart
  var BOTHHEART = merge(reach('L', 284, 384, -1), reach('R', 262, 396, -1), { spread: 0.4 });
  var CHEEKS = both(285, 108);

  Object.assign(EMOTIONS, {
    hatred: { label: 'Hatred', group: 'Angry', also: 'hate loathing', face: { lid: 0.34, lidA: 24, pupil: 0.72, lookY: -0.35, smile: -0.45, open: 0.85, grit: 1, mouthW: 0.78, mouthR: 6, brow: 1, browA: -36, browY: 11, browC: -0.2, shade: 1, shake: 1.6 }, body: merge(CLENCH, { armA: 40, armB: 26, torso: 4, nod: 0.45, shrug: 12, hipY: 14, headY: 6, footLX: -122, footRX: 96 }), fx: ['steam', 0.5, { from: 'ears', speed: 0.5 }],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ shrug: 19, armA: 45, stretch: 1.03 }, 0.9], [{ shrug: 12, armA: 40, stretch: 1 }, 0.9]]); } },
    rage: { label: 'Rage', group: 'Angry', also: 'screaming yelling outburst', snap: 0.18, face: { lid: 0.2, lidA: 28, pupil: 0.6, wide: 0.5, smile: -0.3, open: 1.2, flat: 0.4, teeth: 1, tongue: 1, mouthW: 0.85, mouthY: -4, brow: 1, browA: -38, browY: 8, browC: -0.3, vein: 1.2, blush: 1, shake: 6 }, body: merge(CLENCH, { armA: 92, armB: 40, torso: -4, nod: -0.35, hipY: 16, footLX: -130, footRX: 104 }), fx: ['steam', 0.07, { from: 'ears', speed: 1.5 }],
      faceLoop: function (t, s) { return loopTo(t, s, [[{ open: 0.95 }, 0.09], [{ open: 1.2 }, 0.09]]); },
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ footLY: -44, footLR: 10, torso: 5, armA: 100 }, 0.16], [{ footLY: 0, footLR: 0, torso: 0, armA: 84, hipY: 26 }, 0.08, 'power3.in'], [{ footRY: -44, footRR: 10, torso: -8, armA: 100, hipY: 16 }, 0.16], [{ footRY: 0, footRR: 0, torso: -4, armA: 92 }, 0.08, 'power3.in']]); } },
    frustrated: { label: 'Frustrated', group: 'Angry', also: 'exasperated fed up', face: { cross: 1, smile: -0.4, open: 0.8, grit: 1, mouthW: 0.8, brow: 1, browA: -24, browY: 4, blush: 0.5, shake: 2 }, body: merge(reach('L', 122, 150), reach('R', 424, 150), { torso: 3, hipY: 10 }), fx: ['scribble', 0.8, {}],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ head: -8, hand: 20 }, 0.16], [{ head: 8, hand: -16 }, 0.2], [{ head: 0, hand: 0 }, 0.12]]); } },
    contempt: { label: 'Contempt', group: 'Angry', also: 'scorn disdain sneer', face: { lid: 0.52, lookX: -0.5, lookY: 0.55, smile: 0.12, mouthW: 0.5, mouthR: -19, mouthX: 16, brow: 1, browLA: -12, browRA: 8, browLY: 6, browRY: -14 }, body: merge(CROSSED, { nod: -0.55, head: -6, torso: -5, stretch: 1.04 }) },
    jealous: { label: 'Jealous', group: 'Angry', also: 'envy envious', face: { lid: 0.42, lidA: 12, lookX: 1, smile: -0.5, mouthW: 0.42, mouthX: -12, mouthR: 8, brow: 1, browLA: -24, browRA: -12, browLY: 8, browRY: 0, blush: 0.5 }, body: merge(CROSSED, { headTurn: -0.35, head: -5, shrug: 8 }),
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ footRR: 24 }, 0.14], [{ footRR: 0 }, 0.1, 'power2.in'], [{ footRR: 0 }, 0.35]]); } },
    bitter: { label: 'Bitter', group: 'Angry', also: 'resentful resentment grudge', face: { lid: 0.4, lidA: 16, lookX: -0.8, lookY: 0.2, smile: -0.6, mouthW: 0.46, brow: 1, browA: -20, browY: 8, shade: 0.5 }, body: merge(CROSSED, { headTurn: 0.4, nod: 0.25, shrug: 10, torso: 3 }) },
    vengeful: { label: 'Vengeful', group: 'Angry', also: 'revenge evil villain', face: { lid: 0.34, lidA: 24, pupil: 0.8, smile: 1.1, open: 0.5, flat: 0.45, grit: 1, mouthY: -8, brow: 1, browA: -34, browY: 8, browC: -0.1, shade: 1 }, body: merge({ torso: 6, nod: 0.4, shrug: 14, hipY: 12 }, reach('L', 258, 398, -1), reach('R', 284, 398, -1), CLENCH),
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ headY: 5, shrug: 20 }, 0.16], [{ headY: 0, shrug: 14 }, 0.16], [{ headY: 5, shrug: 20 }, 0.16], [{ headY: 0, shrug: 14 }, 0.16], [{ headY: 0 }, 0.7]]); } },
    offended: { label: 'Offended', group: 'Angry', also: 'insulted indignant', snap: 0.24, face: { wide: 0.75, pupil: 0.75, smile: -0.4, mouthW: 0.42, open: 0.55, round: 0.8, brow: 1, browLA: -16, browRA: -16, browY: -6, blush: 0.6 }, body: merge(HEART, { torso: -7, head: -5, armRA: 64, armRB: 62, stretch: 1.04 }) },
    stubborn: { label: 'Stubborn', group: 'Angry', also: 'defiant sulky sulking pout', face: { eye: 1, curve: -0.5, smile: -0.8, mouthW: 0.38, brow: 1, browA: -20, browY: 6, blush: 0.5 }, body: merge(CROSSED, { headTurn: -0.7, nod: -0.35, head: -5, footLX: -112, footRX: 88 }) },
    suspicious: { label: 'Suspicious', group: 'Angry', also: 'distrust doubt', face: { lid: 0.5, lidA: 7, smile: -0.15, mouthW: 0.42, mouthX: 8, brow: 1, browLA: -18, browRA: -6, browLY: 9, browRY: -7 }, body: merge({ torso: 8, head: 5, headTurn: 0.2, armLA: 30 }, reach('R', 312, 306, -1), { f2R: 0.9, f1R: 0.2, f3R: 0.2 }),
      faceLoop: function (t, s) { return loopTo(t, s, [[{ lookX: 0.9 }, 0.5], [{ lookX: 0.9 }, 0.9], [{ lookX: -0.9 }, 0.7], [{ lookX: -0.9 }, 0.9], [{ lookX: 0 }, 0.4]]); } },
    impatient: { label: 'Impatient', group: 'Angry', also: 'waiting hurry', face: { lid: 0.38, lookX: 0.6, lookY: -0.5, smile: -0.3, mouthW: 0.5, brow: 1, browA: -12, browY: 2 }, body: merge(hips, { head: 6, hipX: -8 }),
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ footRR: 30 }, 0.11], [{ footRR: 0 }, 0.09, 'power2.in']]); } },

    heartbroken: { label: 'Heartbroken', group: 'Sad', also: 'breakup rejected', face: { lid: 0.2, lidA: -18, pupil: 1.2, smile: -0.8, mouthW: 0.55, wavy: 0.4, well: 1, brow: 1, browA: 28, browY: -4 }, body: merge(BOTHHEART, { torso: 8, head: 8, nod: 0.4, hipY: 22, shrug: 8 }), fx: ['broken', 0.8, {}],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ shrug: 14, headY: 5 }, 0.2], [{ shrug: 8, headY: 0 }, 0.4], [{ shrug: 8 }, 0.9]]); } },
    grief: { label: 'Grief', group: 'Sad', also: 'mourning loss', face: { eye: 1, curve: -0.9, smile: -0.9, mouthW: 0.6, brow: 1, browA: 30, browY: -2, tears: 0.9, shade: 0.5 }, body: merge(both(206, 50), { hipY: 124, torso: 5, head: 5, nod: 0.5, headY: 8, footLX: -126, footRX: 106, spread: 0.6 }), fx: ['tear', 0.5, { from: 'eyes', speed: 0.4 }],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ torso: 8, headY: 14 }, 0.45], [{ torso: 5, headY: 8 }, 0.6]]); } },
    despair: { label: 'Despair', group: 'Sad', also: 'hopeless depressed', face: { wide: 0.9, pupil: 0.45, smile: -0.5, mouthW: 0.5, open: 0.4, round: 0.4, brow: 1, browA: 28, browY: -6, gloom: 1, shade: 0.9 }, body: merge(reach('L', 122, 160), reach('R', 424, 160), { torso: 6, nod: 0.4, hipY: 34, kneeL: 1, kneeR: -1 }) },
    disappointed: { label: 'Disappointed', group: 'Sad', also: 'let down', face: { lid: 0.42, lidA: -8, lookY: 0.5, lookX: -0.3, smile: -0.5, mouthW: 0.5, mouthR: 5, brow: 1, browA: 14 }, body: { head: -7, nod: 0.3, hipY: 8, shrug: -8, armLA: 19, armRA: 25, armB: 0, spread: 0.5 },
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ headTurn: -0.35 }, 0.5], [{ headTurn: 0.35 }, 0.8], [{ headTurn: 0 }, 0.5], [{ headTurn: 0 }, 1]]); } },
    ashamed: { label: 'Ashamed', group: 'Sad', also: 'shame humiliated', face: { eye: 1, curve: -0.6, smile: -0.5, mouthW: 0.42, wavy: 0.5, blush: 1, brow: 1, browA: 26 }, body: merge(both(190, 50), { nod: 0.6, head: 6, hipY: 22, shrug: 10, kneeL: 1, kneeR: -1, footLX: -62, footRX: 38, spread: 0.9 }) },
    regretful: { label: 'Regretful', group: 'Sad', also: 'regret remorse sorry', face: { eye: 1, curve: -0.4, smile: -0.3, open: 0.75, grit: 1, mouthW: 0.7, brow: 1, browA: 22, browY: -3 }, body: merge(reach('R', 408, 150), { head: 8, nod: 0.3, armLA: 22, hipY: 10 }) },
    homesick: { label: 'Nostalgic', group: 'Sad', also: 'homesick longing wistful missing', face: { lookX: 0.5, lookY: -0.8, pupil: 1.25, smile: 0.35, mouthW: 0.42, well: 0.7, brow: 1, browA: 18, browY: -6 }, body: merge(HEART, { head: 9, armRA: 26, nod: -0.2 }) },
    sympathy: { label: 'Sympathy', group: 'Sad', also: 'compassion empathy pity', face: { pupil: 1.25, smile: -0.2, mouthW: 0.42, brow: 1, browA: 24, browY: -6 }, body: merge(HEART, { head: -9, torso: 4, armRA: 62, armRB: 14, handR: 30 }) },

    panic: { label: 'Panic', group: 'Startled', also: 'panicked terror', face: { wide: 1.2, pupil: 0.45, smile: -0.2, mouthW: 0.8, open: 0.8, round: 0.2, wavy: 0.7, brow: 1, browA: 24, browY: -10, sweat: 1, shake: 4 }, body: { armA: 104, armB: 20, spread: 1.3, hipY: 8 }, fx: ['sweat', 0.14, { from: 'brow' }],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ armLA: 112, armRA: 70, footLY: -40, headTurn: -0.5, hipX: 8 }, 0.12], [{ armLA: 70, footLY: 0, armRA: 112 }, 0.1], [{ footRY: -40, headTurn: 0.5, hipX: -8 }, 0.12], [{ armLA: 104, armRA: 104, footRY: 0, headTurn: 0, hipX: 0 }, 0.1]]); } },
    horrified: { label: 'Horrified', group: 'Startled', also: 'horror terrified', snap: 0.2, face: { wide: 1.3, pupil: 0.3, smile: -0.5, mouthW: 0.7, open: 1, round: 0.5, brow: 1, browA: 28, browY: -10, gloom: 1, shade: 0.5, shake: 3 }, body: merge(CHEEKS, { torso: -10, hipX: 10, hipY: 14, shrug: 12 }) },
    anxious: { label: 'Anxious', group: 'Startled', also: 'worried worry stress', face: { wide: 0.6, pupil: 0.8, smile: -0.35, mouthW: 0.5, wavy: 0.7, brow: 1, browA: 24, browY: -5, sweat: 1, shake: 1.5 }, body: merge(reach('R', 290, 292, -1), reach('L', 318, 428, -1), { shrug: 10, f2R: 0.7, f1R: 0.4, f3R: 0.4 }), fx: ['scribble', 1.5, {}],
      faceLoop: function (t, s) { return loopTo(t, s, [[{ lookX: -0.8 }, 0.2], [{ lookX: -0.8 }, 0.6], [{ lookX: 0.8 }, 0.25], [{ lookX: 0.8 }, 0.5], [{ lookX: 0 }, 0.2]]); } },
    overwhelmed: { label: 'Overwhelmed', group: 'Startled', also: 'burnout stressed', face: { spiral: 1, smile: -0.4, open: 0.4, wavy: 0.8, mouthW: 0.75, brow: 1, browA: 24, sweat: 1, gloom: 0.7 }, body: merge(reach('L', 122, 160), reach('R', 424, 160), { hipY: 18, shrug: 10 }), fx: ['scribble', 0.4, {}],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ torso: 6, head: 7 }, 0.5], [{ torso: -6, head: -7 }, 0.9], [{ torso: 0, head: 0 }, 0.45]]); } },
    awe: { label: 'In awe', group: 'Startled', also: 'amazed wonder wow', face: { wide: 0.85, pupil: 1.2, lookY: -0.7, smile: 0.5, mouthW: 0.42, open: 0.6, round: 0.7, brow: 1, browY: -10, browC: 0.9, blush: 0.3 }, body: { nod: -0.5, armA: 50, armB: 40, spread: 1.2, stretch: 1.04 }, fx: ['spark', 0.5, {}] },
    curious: { label: 'Curious', group: 'Startled', also: 'interested intrigued', face: { pupil: 1.35, lookX: 0.5, smile: 0.5, mouthW: 0.45, brow: 1, browLY: -2, browRY: -13 }, body: merge({ torso: 13, head: 8, hipX: -12, headTurn: 0.3 }, hips), fx: ['question', 1.6, { from: 'side' }] },

    hopeful: { label: 'Hopeful', group: 'Happy', also: 'hope wishing', face: { pupil: 1.45, lookY: -0.6, smile: 0.8, mouthW: 0.6, brow: 1, browA: 16, browY: -9, blush: 0.4 }, body: merge(reach('L', 258, 372, -1), reach('R', 284, 372, -1), { spread: 0.2, nod: -0.35 }), fx: ['spark', 0.9, {}] },
    grateful: { label: 'Grateful', group: 'Happy', also: 'thankful thanks', face: { eye: 1, curve: 1, smile: 0.9, mouthW: 0.75, brow: 1, browA: 14, browY: -6, blush: 0.8 }, body: merge(BOTHHEART, { head: 5 }), fx: ['heart', 1.1, {}],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ torso: 12, nod: 0.5, hipY: 8 }, 0.6], [{ torso: 12 }, 0.3], [{ torso: 0, nod: 0, hipY: -5 }, 0.6], [{ torso: 0 }, 0.9]]); } },
    touched: { label: 'Touched', group: 'Happy', also: 'moved happy tears', face: { pupil: 1.6, smile: 0.7, mouthW: 0.55, wavy: 0.4, well: 1, brow: 1, browA: 24, browY: -9, blush: 0.7 }, body: merge(BOTHHEART, { head: -8, shrug: 6 }), fx: ['tear', 1.2, { from: 'eyes', speed: 0.35 }] },
    relieved: { label: 'Relieved', group: 'Happy', also: 'phew relief', face: { eye: 1, curve: -0.7, smile: 0.5, open: 0.3, round: 0.3, mouthW: 0.45, brow: 1, browA: 14, browY: -5, sweat: 0.8 }, body: merge(reach('R', 392, 150), { head: -5, armLA: 24 }), fx: ['sweat', 1.4, { from: 'brow', speed: 0.6 }],
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ stretch: 1.06, shrug: 12 }, 0.7], [{ stretch: 0.97, shrug: -6, hipY: 12 }, 0.9], [{ stretch: 1, shrug: 0, hipY: -5 }, 0.8]]); } },
    amused: { label: 'Amused', group: 'Happy', also: 'giggle chuckle', face: { eye: 1, curve: 1, smile: 1.1, mouthW: 0.7, brow: 1, browY: -8, blush: 0.5 }, body: merge(reach('R', 290, 270, -1), { armLA: 26, shrug: 6, head: 6 }),
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ shrug: 14, headY: 5 }, 0.12], [{ shrug: 6, headY: 0 }, 0.12]]); } },
    confident: { label: 'Confident', group: 'Happy', also: 'brave strong bold', face: { lid: 0.16, lidA: 8, smile: 0.9, mouthW: 0.75, mouthR: -5, brow: 1, browA: -13, browY: -2 }, body: merge(hips, { stretch: 1.06, nod: -0.25, footLX: -116, footRX: 92 }) },
    inspired: { label: 'Inspired', group: 'Happy', also: 'idea eureka', face: { pupil: 1.4, lookY: -0.7, smile: 1, open: 0.5, flat: 0.7, teeth: 0.4, tongue: 1, brow: 1, browY: -13 }, body: { armRA: 88, armRB: 50, f1R: 0.2, f2R: 1.3, f3R: 0.2, stretch: 1.05, armLA: 40, armLB: 40 }, enter: function (m) { m.fx('bulb', { from: 'side', size: 1.4 }); }, fx: ['spark', 0.5, {}] },

    doubtful: { label: 'Skeptical', group: 'Low', also: 'doubt unsure sceptical', face: { lidL: 0.45, lookX: 0.3, smile: -0.2, mouthW: 0.46, mouthR: -12, brow: 1, browLY: 8, browRY: -16, browLA: -10, browRA: 8 }, body: merge(CROSSED, { head: 8, torso: -3 }) },
    indifferent: { label: 'Indifferent', group: 'Low', also: 'numb apathy whatever', face: { lid: 0.48, smile: 0, mouthW: 0.5 }, body: { armLA: 19, armRA: 25, armB: 0, spread: 0.4, shrug: -6 },
      bodyLoop: function (t, s) { return loopTo(t, s, [[{ shrug: -6 }, 1.6], [{ shrug: 16, armA: 34, armB: 40 }, 0.3], [{ shrug: 16 }, 0.35], [{ shrug: -6, armLA: 19, armRA: 25, armB: 0 }, 0.4]]); } },
    cold: { label: 'Freezing', group: 'Low', also: 'cold shivering', face: { smile: -0.2, open: 0.75, grit: 1, mouthW: 0.72, wavy: 0.25, brow: 1, browA: 20, blush: 0.7, shake: 6 }, body: merge(reach('L', 306, 396, -1), reach('R', 234, 404, -1), { spread: 0.3, shrug: 18, headY: 8, hipY: 16, kneeL: 1, kneeR: -1, footLX: -64, footRX: 40 }) }
  });

  /* ------------------------------------------------------------------- moves */

  var TUCK = function (f) {
    return { turn: f * 0.85, hipY: 8, torso: f * 34, pelvis: f * 4, stretch: 0.78, head: f * 22, headY: 16, footLX: f * 34 - 22, footRX: f * 34 + 14, footY: -84, footR: -20, footD: f, knee: f,
      armLA: -f * 6, armLB: -f * 40, armRA: f * 6, armRB: f * 40, armZ: 0 };
  };
  var FIST = { f1: 0.25, f2: 0.3, f3: 0.25 };
  function mix() { return Object.assign.apply(null, [{}].concat([].slice.call(arguments))); }
  function land(a, p) {
    a.call(function () { a.man.fx('puff', { n: 5, from: 'feet' }); });
    a.to(mix({ hipY: 56, squash: 0.08, armA: 62, armB: 18, headY: 10 }, p), 0.09, 'power2.out').to({ rot: (p && p.rot) || 0 }, 0.5, 'back.out(2)');
  }
  function without(o, keys) { keys.forEach(function (k) { delete o[k]; }); return o; }
  function flip(dir, turns) {
    return function (a, m) {
      var s = m.state, tl = a.tl, f = m._dir(a.opt.dir, 260), end = 360 * turns * f * dir;
      var x = m._clampX(s.x + f * (dir > 0 ? 230 : -130)), T = 0.34 + turns * 0.1, H = -170 - turns * 70, free = ['rot', 'y', 'pivY'];
      a.to({ turn: f * 0.7, hipY: 66, torso: f * 16, squash: 0.05, armLA: f * 42, armRA: -f * 42, armB: 10, footD: f, knee: f, footLX: -40, footRX: 30 }, 0.36, 'power2.out');
      a.to({ turn: f * 0.8, hipY: -8, squash: -0.09, armA: 112, armB: 10, footD: f, knee: f, footR: -48, footY: 4, footLX: -40, footRX: 30 }, 0.12, 'power2.in');
      tl.addLabel('air', '>-0.02');
      tl.to(s, { y: H, duration: T, ease: 'power2.out' }, 'air').to(s, { y: 0, duration: T, ease: 'power2.in' }, 'air+=' + T);
      tl.to(s, { x: x, duration: T * 2, ease: 'none' }, 'air').to(s, { pivY: 360, duration: 0.2 }, 'air');
      tl.to(s, { rot: end, duration: T * 1.86, ease: 'sine.inOut' }, 'air+=' + T * 0.08);
      tl.to(s, Object.assign(without(body(TUCK(f)), free), { duration: T * 0.6, ease: 'power2.out' }), 'air+=0.04');
      tl.to(s, Object.assign(without(body({ turn: f * 0.4, armA: 100, armB: 14, footY: 12, footR: -22, footLX: -70, footRX: 50 }), free), { duration: T * 0.6, ease: 'power1.inOut' }), 'air+=' + T * 1.4);
      land(a, { rot: end, turn: f * 0.3 });
    };
  }

  var MOVES = {
    walkTo: { hidden: true, run: function (a, m) {
      var x = m._clampX(a.opt.x), dx = x - m.state.x, f = dx < 0 ? -1 : 1, run = a.opt.run ? 1 : 0, d = Math.abs(dx);
      if (d < 12) { a.to({}, 0.2); return; }
      var speed = (a.opt.speed || (run ? 620 : 235)) * m.state.scale, T = Math.max(0.45, d / speed + 0.25);
      m._phase = 0.02;
      a.to({ turn: f * 0.85, gait: 1, gaitRun: run, footD: f }, 0.26, 'power2.out');
      a.tl.to(m.state, { x: x, duration: T, ease: CRUISE(T) }, 0.1);
      a.to({ turn: f * 0.2 }, 0.32, 'power2.inOut', '>-0.16');
    } },
    walk: { label: 'Walk', group: 'Travel', run: function (a, m) { travel(a, m, 0); } },
    run: { label: 'Run', group: 'Travel', face: 'determined', run: function (a, m) { travel(a, m, 1); } },
    sneak: { label: 'Sneak', group: 'Travel', face: 'cheeky', run: function (a, m) {
      var f = m._dir(a.opt.dir, 330), x0 = m.state.x, N = 4;
      var base = { turn: f * 0.8, hipY: 44, torso: f * 16, head: -f * 6, footD: f, knee: f, armLA: -f * 48, armLB: -f * 66, armRA: f * 58, armRB: f * 70, armZ: 1, spread: 0.5, hand: 20 };
      a.to(mix(base, { footLX: -20, footRX: 12 }), 0.4);
      for (var i = 0; i < N; i++) {
        var k = i % 2 ? 'R' : 'L', o = i % 2 ? 'L' : 'R', u = {}, v = {};
        u['foot' + k + 'Y'] = -62; u['foot' + k + 'X'] = f * 34; u['foot' + k + 'R'] = -30; u['foot' + o + 'X'] = -f * 18; u.hipY = 34; u.x = m._clampX(x0 + f * (i * 78 + 30));
        v['foot' + k + 'Y'] = 0; v['foot' + k + 'X'] = f * 46; v['foot' + k + 'R'] = 0; v['foot' + o + 'X'] = -f * 46; v.hipY = 52; v.x = m._clampX(x0 + f * (i + 1) * 78);
        a.add(u, 0.42, 'power1.out').add(v, 0.3, 'power1.in').add({ headTurn: i % 2 ? -f * 1 : 0 }, 0.2);
      }
    } },
    moonwalk: { label: 'Moonwalk', group: 'Travel', face: 'smug', run: function (a, m) {
      var f = -m._dir(a.opt.dir, 420), x0 = m.state.x, S = 92, N = 6;
      var A = { turn: f * 0.9, hipY: 14, torso: f * 5, head: f * 6, footD: f, knee: f, armLA: -f * 24, armLB: -f * 30, armRA: f * 20, armRB: f * 34 };
      a.to(mix(A, { footLX: -f * S / 2, footLR: -42, footLY: -24, footRX: f * S / 2 }), 0.4);
      for (var i = 0; i < N; i++) {
        var p = i % 2 ? 'R' : 'L', q = i % 2 ? 'L' : 'R', u = {}, w = {};
        u['foot' + p + 'X'] = f * S / 2; u['foot' + q + 'X'] = -f * S / 2; u.x = m._clampX(x0 - f * (i + 1) * S); u.armLA = (i % 2 ? -1 : 1) * 24; u.armRA = (i % 2 ? 1 : -1) * 24;
        a.add(u, 0.42, 'sine.inOut');
        w['foot' + p + 'R'] = 0; w['foot' + p + 'Y'] = 0; w['foot' + q + 'R'] = -42; w['foot' + q + 'Y'] = -24;
        a.add(w, 0.13, 'power2.out');
      }
      a.call(function () { m.fx('spark', { n: 5 }); });
    } },

    jump: { label: 'Jump', group: 'Acrobatics', face: 'happy', run: function (a) {
      a.to({ hipY: 64, torso: 6, squash: 0.05, armA: -26, armB: -8, head: 4 }, 0.3, 'power2.out')
        .to({ hipY: -8, y: -50, squash: -0.1, armA: 110, armB: 16, footR: -52, footY: 12 }, 0.1, 'power2.in')
        .to({ y: -215, armA: 104, armB: 24, footLX: -118, footRX: 92, footY: -34, footR: -22, spread: 1.3 }, 0.34, 'power2.out')
        .to({ y: 0, armA: 104, armB: 14, footY: 10, footR: -16 }, 0.32, 'power2.in');
      land(a);
    } },
    somersault: { label: 'Somersault', group: 'Acrobatics', face: 'determined', run: function (a, m) {
      var f = m._dir(a.opt.dir, 560), x = m._clampX(m.state.x + f * 560), t = TUCK(f);
      a.to({ turn: f * 0.7, armA: 112, armB: 14, stretch: 1.05, footD: f, footLX: -40, footRX: 28 }, 0.36, 'power2.out');
      a.to(mix(t, { rot: f * 34, stick: 1, pivY: 420 }), 0.36, 'power2.in');
      a.tl.to(m.state, { x: m.state.x + (x - m.state.x) * 0.12, duration: 0.36, ease: 'power2.in' }, '<');
      a.add({ rot: f * 318, x: x }, 0.95, 'sine.inOut');
      a.to({ turn: f * 0.5, rot: f * 360, stick: 0, hipY: 58, torso: f * 18, armA: 84, armB: 12, footD: f, knee: f, footLX: -50, footRX: 40 }, 0.24, 'power1.out');
      a.call(function () { m.fx('puff', { n: 4, from: 'feet' }); });
      a.to({ rot: f * 360, armA: 108, armB: 18, stretch: 1.05, spread: 1.2 }, 0.36, 'back.out(1.6)').to({ rot: f * 360, armA: 108, armB: 18, spread: 1.2 }, 0.4);
    } },
    frontflip: { label: 'Front flip', group: 'Acrobatics', face: 'determined', run: flip(1, 1) },
    backflip: { label: 'Backflip', group: 'Acrobatics', face: 'determined', run: flip(-1, 1) },
    doubleflip: { label: 'Double flip', group: 'Acrobatics', face: 'determined', run: flip(1, 2) },
    cartwheel: { label: 'Cartwheel', group: 'Acrobatics', face: 'happy', run: function (a, m) {
      var f = m._dir(a.opt.dir, 600), x = m._clampX(m.state.x + f * 600), star = { armA: 112, armB: 10, spread: 1.2, footLX: -150, footRX: 126, footY: -22, footR: -10 };
      a.to({ armA: 110, armB: 14, torso: -f * 8, hipY: 6, footLX: f < 0 ? -140 : -92, footRX: f > 0 ? 116 : 66, stretch: 1.04 }, 0.4, 'power2.out');
      a.to(mix(star, { rot: f * 50, stick: 1 }), 0.28, 'power1.in');
      a.add({ rot: f * 312, x: x }, 0.95, 'sine.inOut');
      a.to({ rot: f * 360, hipY: 30, armA: 110, armB: 8, footLX: -110, footRX: 86 }, 0.24, 'power1.out').to({ rot: f * 360, armA: 108, armB: 18 }, 0.4, 'back.out(1.8)');
    } },
    headstand: { label: 'Headstand', group: 'Acrobatics', face: 'nervous', run: function (a) {
      var up = { rot: 180, stick: 1, armA: 128, armB: 34, spread: 1.2, footLX: -60, footRX: 40, footY: 4, footR: -30 };
      a.to({ hipY: 70, torso: 30, head: 20, armA: 120, turn: 0.5 }, 0.4).to(up, 0.65, 'back.out(1.2)');
      a.loop(2, function (to) {
        to({ footLX: -150, footRX: 130, footY: -10, rot: 184 }, 0.4); to({ footLX: 10, footRX: -20, footY: 4, rot: 176 }, 0.45); to({ footLX: -60, footLY: -50, footRX: 40, rot: 183 }, 0.3); to({ footLX: -60, footLY: 4, rot: 180 }, 0.3);
      });
      a.to({ rot: 360, hipY: 50, armA: 90 }, 0.55, 'power2.in').to({ rot: 360 }, 0.4, 'back.out(2)');
    } },
    headspin: { label: 'Headspin', group: 'Acrobatics', face: 'cheeky', run: function (a) {
      a.to({ hipY: 70, torso: 30, head: 20, armA: 120, turn: 0.5 }, 0.34).to({ rot: 180, stick: 1, armA: 120, armB: 40, footLX: -110, footRX: 90, footY: -30 }, 0.5, 'power2.out');
      a.loop(7, function (to) {
        to({ turn: 1, footLX: 40, footRX: -60, armA: 96 }, 0.13, 'sine.out'); to({ turn: -1, footLX: -30, footRX: 60 }, 0.22); to({ turn: 0, footLX: -110, footRX: 90, armA: 120 }, 0.13, 'sine.in');
      });
      a.to({ rot: 360, hipY: 46, armA: 90 }, 0.5, 'power2.in');
      a.to(mix({ rot: 360, torso: -4, armRA: 108, armRB: 30 }, reach('L', 316, 410, -1)), 0.3, 'back.out(2)').to(mix({ rot: 360, torso: -4, armRA: 108, armRB: 30 }, reach('L', 316, 410, -1)), 0.6);
    } },
    jacks: { label: 'Star jumps', group: 'Acrobatics', face: 'happy', run: function (a) {
      a.to({ hipY: 14, armA: 18, footLX: -70, footRX: 46 }, 0.2);
      a.loop(5, function (to) {
        to({ y: -38, armA: 96 }, 0.14, 'power1.out'); to({ y: 0, armA: 110, armB: 20, footLX: -152, footRX: 126, hipY: 24 }, 0.14, 'power1.in');
        to({ y: -38, armA: 96 }, 0.14, 'power1.out'); to({ y: 0, armA: 18, armB: 14, footLX: -70, footRX: 46, hipY: 14 }, 0.14, 'power1.in');
      });
    } },

    groove: { label: 'Groove', group: 'Dance', face: 'happy', run: function (a, m) {
      a.to({ hipX: -24, torso: 8, head: -8, pelvis: -7, hipY: 18, armLA: 66, armLB: 70, armRA: 40, armRB: 60 }, 0.25);
      a.loop(6, function (to, l) {
        l.call(function () { m.fx('note'); });
        to({ hipY: 4, headY: -4 }, 0.125); to({ hipX: 24, torso: -8, head: 8, pelvis: 7, hipY: 18, headY: 4, armLA: 40, armLB: 60, armRA: 66, armRB: 70, footLR: 20, footRR: 0 }, 0.25);
        to({ hipY: 4, headY: -4 }, 0.125); to({ hipX: -24, torso: 8, head: -8, pelvis: -7, hipY: 18, headY: 4, armLA: 66, armLB: 70, armRA: 40, armRB: 60, footLR: 0, footRR: 20 }, 0.25);
      });
    } },
    disco: { label: 'Disco', group: 'Dance', face: 'cheeky', run: function (a, m) {
      var pt1 = { f1R: 0.2, f2R: 1.2, f3R: 0.2 }, down = mix({ hipX: -16, pelvis: -8, torso: -7, head: -6, turn: -0.25, hipY: 22, armRA: 18, armRB: -62, armRZ: 1 }, reach('L', 180, 470, -1), pt1, { armLZ: 0 });
      a.to(down, 0.3);
      a.loop(5, function (to, l) {
        l.call(function () { m.fx('note'); });
        to({ hipX: 20, pelvis: 9, torso: 7, head: 8, turn: 0.25, armRA: 112, armRB: 14, hipY: 6, nod: -0.4 }, 0.24, 'back.out(1.8)'); to({ hipY: 14 }, 0.14); to({ hipY: 6 }, 0.12);
        to({ hipX: -16, pelvis: -8, torso: -7, head: -6, turn: -0.25, armRA: 18, armRB: -62, hipY: 22, nod: 0.2 }, 0.24, 'back.out(1.4)'); to({ hipY: 12 }, 0.14); to({ hipY: 22 }, 0.12);
      });
    } },
    floss: { label: 'Floss', group: 'Dance', face: 'silly', run: function (a, m) {
      a.to(mix({ hipX: 26, pelvis: 8, armLA: 52, armLB: 0, armRA: -38, armRB: 0, hipY: 12 }, FIST), 0.25);
      a.loop(6, function (to, l) {
        l.call(function () { m.fx('note'); });
        to({ hipX: -26, pelvis: -8, armLA: -38, armRA: 52, armLZ: 1, armRZ: 1, head: 4 }, 0.19);
        to({ hipX: 26, pelvis: 8, armLA: 52, armRA: -38, armLZ: -1, armRZ: -1, head: -4 }, 0.19);
        to({ hipX: -26, pelvis: -8, armLA: -38, armRA: 52, head: 4 }, 0.19);
        to({ hipX: 26, pelvis: 8, armLA: 52, armRA: -38, head: -4 }, 0.19);
      });
    } },
    twist: { label: 'Twist', group: 'Dance', face: 'happy', run: function (a, m) {
      a.to(mix({ hipY: 20, turn: -0.5, armLA: 44, armLB: 82, armRA: 44, armRB: 82, footLD: -1, footRD: 0.2 }, FIST), 0.25);
      a.loop(4, function (to, l) {
        l.call(function () { m.fx('note'); });
        [20, 44, 64, 44].forEach(function (h) {
          to({ turn: 0.5, hipY: h + 6, armLA: 64, armRA: 26, footLD: -0.2, footRD: 1, pelvis: -6, head: 5 }, 0.17); to({ turn: -0.5, hipY: h, armLA: 26, armRA: 64, footLD: -1, footRD: 0.2, pelvis: 6, head: -5 }, 0.17);
        });
        to({ hipY: 20 }, 0.1);
      });
    } },
    robot: { label: 'Robot', group: 'Dance', face: 'neutral', run: function (a) {
      var e = 'power4.out', k = [
        { armLA: 90, armLB: 64, armRA: 90, armRB: -90, spread: 0.2 }, { armLA: 90, armLB: -90, armRA: 90, armRB: 64, spread: 0.2, head: 12 },
        { armLA: 90, armLB: -90, armRA: 90, armRB: 64, spread: 0.2, head: -12, turn: 0.4 }, { armLA: 20, armLB: 64, armRA: 20, armRB: 64, spread: 0.2, turn: -0.4, hipY: 30 },
        { armLA: 90, armLB: 0, armRA: 90, armRB: 0, spread: 0.2, torso: 12, hand: 40 }, { armLA: 90, armLB: 0, armRA: 90, armRB: 0, spread: 0.2, torso: -12, hand: -40 },
        { armLA: 90, armLB: -100, armRA: 90, armRB: -100, armZ: 1, spread: 0.2, nod: 0.6, torso: 8, hipY: 24 }];
      k.concat(k.slice(0, 4)).forEach(function (p) { a.to(p, 0.3, e).to(p, 0.12); });
    } },
    guitar: { label: 'Air guitar', group: 'Dance', face: 'excited', run: function (a, m) {
      var hold = mix({ torso: -8, head: -6, hipY: 26, footLX: -124, footRX: 100, armLA: 78, armLB: 34 }, reach('R', 312, 470, -1), FIST);
      a.to(hold, 0.3);
      var b = hold.armRB;
      a.loop(7, function (to, l) {
        l.call(function () { m.fx('note'); });
        to({ armRB: b + 34, head: 12, nod: 0.5, hipY: 34 }, 0.12); to({ armRB: b - 14, head: -8, nod: -0.4, hipY: 22 }, 0.12); to({ armRB: b + 34, head: 12, nod: 0.5, armLB: 46, hipY: 34 }, 0.12); to({ armRB: b, head: -6, nod: 0, armLB: 34, hipY: 26 }, 0.12);
      });
      a.add({ armRA: 110, armRB: 16, torso: -14 }, 0.22, 'back.out(2)').add({ armRA: 106 }, 0.5);
    } },

    wave: { label: 'Wave', group: 'Gestures', face: 'happy', run: function (a) {
      a.to({ armRA: 86, armRB: 42, spreadR: 1.1, head: 5, torso: -3, armLA: 30 }, 0.35, 'back.out(1.4)');
      a.loop(4, function (to) { to({ armRB: 64, handR: 14, head: 7 }, 0.17); to({ armRB: 14, handR: -14, head: 4 }, 0.2); to({ armRB: 42, handR: 0 }, 0.1); });
    } },
    clap: { label: 'Clap', group: 'Gestures', face: 'happy', run: function (a) {
      var c = mix(reach('L', 258, 392, -1), reach('R', 284, 392, -1), { spread: 0.45 }), o = mix(reach('L', 214, 400, -1), reach('R', 330, 400, -1), { spread: 0.7 });
      a.to(o, 0.3); a.loop(8, function (to) { to(mix(c, { hipY: 7, headY: 3 }), 0.09, 'power2.in'); to(mix(o, { hipY: -5, headY: 0 }), 0.13, 'power2.out'); });
    } },
    celebrate: { label: 'Celebrate', group: 'Gestures', face: 'excited', run: function (a, m) {
      a.to({ hipY: 46, armA: 40, armB: 70 }, 0.22, 'power2.out');
      a.call(function () { m.fx('confetti', { n: 44, from: 'sky' }); });
      a.loop(3, function (to) { to({ y: -105, hipY: -4, armA: 110, armB: 16, footY: -20, footLX: -116, footRX: 92 }, 0.24, 'power2.out'); to({ y: 0, footY: 0, footLX: -92, footRX: 66, hipY: 4 }, 0.22, 'power2.in'); to({ hipY: 40, armA: 84, armB: 46 }, 0.1, 'power2.out'); });
      a.to({ armA: 108, armB: 18, spread: 1.2 }, 0.3, 'back.out(2)').to({ armA: 108, armB: 18, spread: 1.2 }, 0.5);
    } },
    bow: { label: 'Bow', group: 'Gestures', run: function (a) {
      var p = mix({ turn: 0.45, torso: 44, pelvis: 8, hipX: -16, head: 14, nod: 0.5, footRD: 1, footLD: 0.2, armLA: 70, armLB: 12 }, reach('R', 268, 430, -1));
      a.to({ armA: 96, armB: 10, turn: 0.2 }, 0.35).to(p, 0.6).to(p, 0.5).to({}, 0.6);
    } },
    shrug: { label: 'Shrug', group: 'Gestures', face: 'confused', run: function (a) {
      var p = { shrug: 24, armA: 42, armB: 78, hand: 26, spread: 1.2, head: 11, headY: 10 };
      a.to(p, 0.28, 'back.out(2)').to(p, 0.9).to({}, 0.35);
    } },
    nod: { label: 'Nod yes', group: 'Gestures', run: function (a) { a.to({}, 0.2); a.loop(3, function (to) { to({ nod: 0.85, headY: 8, head: 2 }, 0.17); to({ nod: -0.35, headY: -2, head: 0 }, 0.19); to({ nod: 0, headY: 0 }, 0.08); }); } },
    shakeHead: { label: 'Shake no', group: 'Gestures', face: 'annoyed', run: function (a) { a.to({}, 0.2); a.loop(3, function (to) { to({ headTurn: -0.8, head: -3 }, 0.14); to({ headTurn: 0.8, head: 3 }, 0.24); to({ headTurn: 0, head: 0 }, 0.12); }); } },
    point: { label: 'Point', group: 'Gestures', face: 'happy', run: function (a) {
      var p = { turn: 0.4, armRA: 92, armRB: 2, armRZ: 1, handR: -REF.R.digits[1].a, f1R: 0.2, f2R: 1.3, f3R: 0.2, spreadR: 0.4, torso: 6, hipX: 8 };
      a.to({ armRA: 50, armRB: 70, turn: 0.1 }, 0.2).to(p, 0.22, 'back.out(2)').add({ armRA: 86 }, 0.25).add({ armRA: 94 }, 0.25).to(p, 0.6);
    } },
    thumbsUp: { label: 'Thumbs up', group: 'Gestures', face: 'wink', run: function (a, m) {
      var p = { armRA: 66, armRB: 62, f1R: 0.15, f2R: 1.2, f3R: 0.15, spreadR: 0.2, handR: 30, head: 7, torso: -3 };
      a.to({ armRA: 30, armRB: 110, hipY: 14 }, 0.2).to(p, 0.28, 'back.out(2.6)').call(function () { var h = m.handPoint('R'), q = m.fx('spark', { n: 3 })._parts.slice(-3); q.forEach(function (z) { z.x = h.x + rand(-40, 40); z.y = h.y - rand(30, 80); z.vy = -20; }); }).to(p, 1);
    } },
    salute: { label: 'Salute', group: 'Gestures', face: 'determined', run: function (a) {
      var p = mix({ stretch: 1.05, armLA: 8, armLB: 0, footLX: -70, footRX: 46, spread: 0.15 }, reach('R', 408, 178));
      a.to(p, 0.26, 'power3.out').to(p, 1).to({}, 0.3);
    } },
    flex: { label: 'Flex', group: 'Gestures', face: 'proud', run: function (a) {
      var u = mix({ armA: 88, armB: 58, footLX: -116, footRX: 90, hipY: 8, stretch: 1.04 }, FIST), d = mix({ armA: 62, armB: -100, footLX: -116, footRX: 90, hipY: 18, torso: 6, armZ: 1 }, FIST);
      a.to(u, 0.4, 'back.out(1.8)').add({ armB: 68 }, 0.16).add({ armB: 54 }, 0.16).add({ armB: 68 }, 0.16).to(d, 0.4, 'back.out(1.6)').to(d, 0.6);
    } },
    facepalm: { label: 'Facepalm', group: 'Gestures', face: 'annoyed', run: function (a) {
      var p = mix({ head: 7, nod: 0.55, torso: 5, shrug: 4 }, reach('R', 286, 196), { spreadR: 0.7 });
      a.to({ armRA: 96, armRB: 60 }, 0.22).to(p, 0.16, 'power3.in').add({ headY: 7 }, 0.1).loop(2, function (to) { to({ head: 2 }, 0.3); to({ head: 10 }, 0.3); }).to(p, 0.3);
    } },
    peekaboo: { label: 'Peekaboo', group: 'Gestures', face: 'happy', run: function (a, m) {
      var c = mix(both(196, 46), { spread: 0.5, hipY: 24, head: 4 });
      a.to(c, 0.3).to(c, 0.65).add({ hipY: 34 }, 0.2).to({ armA: 88, armB: 40, spread: 1.4, hipY: -4, headY: -6 }, 0.22, 'back.out(2.4)').call(function () { m.fx('spark', { n: 6 }); }).to({ armA: 88, armB: 40, spread: 1.4 }, 0.8);
    } },

    sit: { label: 'Sit down', group: 'Everyday', run: function (a) {
      var p = { hipY: 124, footLX: -170, footRX: 146, footY: 2, footR: 46, armA: 44, armB: -16, torso: -2, kneeL: -1, kneeR: 1 };
      a.to({ hipY: 70, torso: 14, armA: 50 }, 0.35, 'power1.in').to(p, 0.28, 'bounce.out');
      a.loop(4, function (to) { to({ footLR: 24, footRR: 66, head: 5 }, 0.45); to({ footLR: 66, footRR: 24, head: -5 }, 0.45); });
      a.to({ hipY: 70, torso: 16, armA: 60 }, 0.35);
    } },
    sleep: { label: 'Sleep', group: 'Everyday', face: 'sleepy', run: function (a, m) {
      var lie = { rot: -84, stick: 1, pivY: 430, armLA: 120, armLB: 40, armRA: 14, armRB: 8, footLX: -74, footRX: 44, footY: 2, head: 3 };
      a.to({ armA: 110, armB: 18, torso: -6, nod: -0.5, stretch: 1.06 }, 0.6).to({ hipY: 90, torso: 10 }, 0.5).to(lie, 0.7, 'power2.inOut');
      a.call(function () { m._face.kill(); gsap.to(m.state, { lid: 0, lidL: 0, lidR: 0, eyeL: 1, eyeR: 1, curveL: -0.8, curveR: -0.8, duration: 0.3 }); });
      a.loop(3, function (to) { to({ stretch: 1.05, armRA: 20 }, 0.9); to({ stretch: 1, armRA: 14 }, 1.1); });
      a.to({ hipY: 80, armA: 70 }, 0.6).to({ armA: 110, armB: 18, stretch: 1.07 }, 0.5);
    } },
    meditate: { label: 'Meditate', group: 'Everyday', face: 'calm', run: function (a) {
      var p = { hipY: 118, footLX: 22, footRX: -52, footY: 2, kneeL: -1, kneeR: 1, footLD: 1, footRD: -1, armA: 52, armB: -24, hand: 50, f1: 0.5, f3: 0.5 };
      a.to(p, 0.7).to(mix(p, { y: -90 }), 1.2, 'sine.inOut');
      a.loop(2, function (to) { to({ y: -110, stretch: 1.04 }, 1); to({ y: -90, stretch: 1 }, 1); });
      a.to(p, 0.8, 'sine.in');
    } },
    stretch: { label: 'Stretch', group: 'Everyday', face: 'calm', run: function (a) {
      a.to({ armA: 114, armB: 18, stretch: 1.12, hipY: -8, footR: -12, footY: -5, nod: -0.5 }, 0.7).add({ torso: -16, hipX: 10 }, 0.6).add({ torso: 16, hipX: -10 }, 0.9).add({ torso: 0, hipX: 0 }, 0.5);
    } },
    squats: { label: 'Squats', group: 'Everyday', face: 'determined', run: function (a) {
      a.to(mix({ footLX: -120, footRX: 94 }, { armA: 40 }), 0.25); a.loop(4, function (to) { to({ hipY: 84, armA: 86, torso: 4 }, 0.38); to({ hipY: -5, armA: 40, torso: 0 }, 0.32); });
    } },
    kick: { label: 'Kick', group: 'Everyday', face: 'determined', run: function (a, m) {
      a.to({ turn: 0.5, torso: 8, hipX: -8, footRX: -60, footRY: -46, footRR: -50, kneeR: 1, armLA: 70, armRA: 50, hipY: 10 }, 0.3, 'power2.out')
        .to({ turn: 0.5, torso: -20, hipX: -12, footRX: 176, footRY: -118, footRR: 20, kneeR: 1, armLA: 44, armRA: 96, armRB: 10, hipY: 0 }, 0.14, 'power3.in').call(function () { m.fx('star', { n: 3 }); }).add({ footRY: -108 }, 0.22).to({}, 0.4);
    } },
    sneeze: { label: 'Sneeze', group: 'Everyday', face: 'sick', run: function (a, m) {
      a.to({ torso: -6, nod: -0.5, shrug: 8 }, 0.45).to({ torso: -14, nod: -0.9, shrug: 18, stretch: 1.08, armA: 46, armB: 60 }, 0.5, 'power1.in').to({ torso: -15, nod: -1, shrug: 20, stretch: 1.09, armA: 48, armB: 62 }, 0.2)
        .to({ turn: 0.3, torso: 30, head: 16, nod: 0.7, hipY: 34, armA: 12, armB: -20, y: 0, squash: 0.03 }, 0.09, 'power4.in').call(function () { m.fx('spit', { n: 12, from: 'mouth' }); }).to({ turn: 0.2, torso: 22, head: 10, hipY: 22 }, 0.35).to({}, 0.45);
    } },
    trip: { label: 'Trip over', group: 'Everyday', face: 'surprised', run: function (a, m) {
      var f = m._dir(a.opt.dir, 420), x = m._clampX(m.state.x + f * 260);
      a.to({ turn: f * 0.85, gait: 1, footD: f }, 0.2); a.tl.to(m.state, { x: m._clampX(m.state.x + f * 150), duration: 0.65, ease: 'power1.in' }, 0.05);
      a.to({ turn: f * 0.8, rot: f * 24, y: -46, armA: 124, armB: 16, spread: 1.3, footLX: -f * 60, footRX: -f * 30, footY: -40, footD: f, knee: f }, 0.2, 'power2.out').add({ x: x }, 0.5, 'power1.out', '<');
      a.to({ turn: f * 0.8, rot: f * 80, stick: 1, armA: 120, armB: 10, footD: f, footLX: -30, footRX: 20, footR: -30, knee: f }, 0.24, 'power2.in', '>-0.28');
      a.call(function () { m.fx('star', { n: 6 }); m.fx('puff', { n: 4, from: 'feet' }); m._setFace('dizzy'); }).add({ squash: 0.05 }, 0.07).add({ squash: 0 }, 0.2).add({ footLY: -50, footRY: 4 }, 0.3).add({ footLY: 0, footRY: 0 }, 0.4).add({ head: 0 }, 0.5);
      a.to({ hipY: 84, armA: 50 }, 0.6).to({}, 0.45, 'back.out(1.6)');
    } }
  };

  /* Ease with short ramps and a constant-speed middle, for walking. */
  function CRUISE(T) {
    var r = Math.min(0.45, 0.36 / T), v = 1 / (1 - r);
    return function (p) { return p < r ? v * p * p / (2 * r) : p > 1 - r ? 1 - v * (1 - p) * (1 - p) / (2 * r) : v * (p - r / 2); };
  }
  function travel(a, m, run) {
    var f = m._dir(a.opt.dir, 300), far = f > 0 ? m.bounds[1] : m.bounds[0], d = run ? 900 : 560;
    a.opt.run = run;
    a.opt.x = isFinite(far) ? m.state.x + f * Math.min(d, Math.abs(far - m.state.x)) : m.state.x + f * d;
    MOVES.walkTo.run(a, m);
  }

  var POSES = { signature: SIGNATURE, stand: STAND };

  StickMan.PARAMS = P;
  StickMan.CHARACTERS = HEADS;
  StickMan.EMOTIONS = EMOTIONS;
  StickMan.MOVES = MOVES;
  StickMan.POSES = POSES;
  StickMan.LOOK = LOOK;
  StickMan.expand = expand;
  StickMan.body = body;
  StickMan.reach = reach;
  StickMan.REF = REF;

  /** A still portrait of an emotion in the same line work. Returns an <svg>. */
  StickMan.portrait = function (name, look, character) {
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', character === 'girl' ? '14 -4 520 340' : '66 -4 420 340'); svg.setAttribute('aria-hidden', 'true');
    var m = new StickMan(svg, { headOnly: true, auto: false, look: look, character: character }), e = EMOTIONS[name];
    Object.assign(m.state, FACE, expand(e.face));
    m.state.shake = 0; m.state.head = clamp((e.body && e.body.head) || 0, -9, 9);
    m.state.nod = ((e.body && e.body.nod) || 0) * 0.6; m.state.headTurn = (e.body && e.body.headTurn) || 0;
    m.render(m.state);
    return svg;
  };

  global.StickMan = StickMan;
})(window);
