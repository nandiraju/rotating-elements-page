# Articulated monkey SVG

monkey.svg is a manually reconstructed, transparent, pure-vector illustration based on the supplied reference. It contains no embedded raster image. Some contours differ from the source; it is not a pixel-exact automatic trace.

Inline the SVG markup in your HTML or React component to access its groups. Loading it through an `<img>` does not expose its internal DOM to the page.

## Animate a part

Each articulated group has a stable ID. `data-pivot` gives a suggested rotation pivot in the SVG's 244 × 612 coordinate system. These are starting points for rigging, not a skeleton solver.

```js
const svg = document.querySelector('svg');
const tail = svg.querySelector('#tail');
const [x, y] = tail.dataset.pivot.split(' ').map(Number);
let start;
function tick(time) {
  start ??= time;
  const angle = Math.sin((time - start) / 500) * 8;
  tail.setAttribute('transform', `rotate(${angle} ${x} ${y})`);
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);
```

## Main group IDs

- `vine`
- `tail`
- `torso`, `belly`
- `head`, `head-fur`, `face-mask`
- `ear-left`, `ear-right`
- `brow-left`, `brow-right`
- `eye-left`, `eye-right`, `pupil-left`, `pupil-right`
- `muzzle`, `mouth`, `nose`
- `upper-arm`, `upper-hand`
- `front-arm`, `front-hand`
- `back-leg`, `back-foot`
- `front-leg`, `front-foot`
- `lower-grip`, `lower-hand`

Head features are nested in `head`; hands are nested in their corresponding arm group, and feet in legs. Transforming a parent moves its children. Keep motion modest: rotating limbs independently can reveal seams or detach a grip from the vine. Coordinated climbing requires updating the vine/grips together. The source is a single pose; hidden anatomy is approximated rather than fully illustrated for every possible pose.

To use multiple instances inline, prefix all IDs and gradient URL references per instance to avoid duplicate document IDs.

## Controlling the monkey from code or a voice agent (index.html)

`window.MonkeyAPI` has one function per action. `window.MonkeyTools` wraps the same actions for client-side tool calling: pass `MonkeyTools.declarations` to the agent and run its calls with `MonkeyTools.execute(name, args)`. The built-in Gemini Live session already does this.

| Tool | Function | Arguments |
| --- | --- | --- |
| `jump_to_corner` | `jumpToCorner(corner)` | `top-left`, `top-right`, `bottom-left`, `bottom-right`, `random` |
| | `jumpTopLeft()`, `jumpTopRight()`, `jumpBottomLeft()`, `jumpBottomRight()` | |
| `jump_to_vine` | `jumpToVine()` | |
| `jump_all_corners` | `jumpAllCorners()` | |
| `somersault` | `somersault(flips, direction)` | 1 to 3, `forward` or `backward` |
| `swing_bigger` / `swing_smaller` | `swingBigger(steps)` / `swingSmaller(steps)` | levels add up, 8 is the widest |
| `stop_swing` | `stopSwing()` | |
| `swing_vine` | `swingVine(strength, direction)` | `gentle`, `medium`, `big`; `left`, `right` |
| `go_off_screen` | `goOffScreen(comeBack)` | `top`, `bottom`, `random` |
| `climb_rope` | `climbRope(direction, steps)` | `up`, `down`, `top`, `bottom`, `middle` |
| `spin_around_rope` | `spinAround(side)` | `toggle`, `left`, `right` |
| `move_limb` | `moveLimb(limb, pose)` | `arm`, `front_leg`, `back_leg`; `up`, `out`, `down` |
| `look` | `look(direction)` | `left`, `right`, `up`, `down`, `viewer` |
| `tilt_head` | `tiltHead(direction)` | `left`, `right` |
| `say_hi`, `laugh`, `scratch_head` | `sayHi()`, `laugh()`, `scratchHead()` | |
| `blink` | `blink(times)` | 1 to 5 |
| `wiggle_ears`, `wag_tail`, `shake_leaves` | `wiggleEars()`, `wagTail()`, `shakeLeaves()` | |
| `dance` | `dance(style, seconds)` | `medley`, `groove`, `disco`, `kick`, `shimmy`, `twist`; 3 to 40 |
| `stop_dance` | `stopDance()` | |
| `end_conversation` | (voice session only) | says goodbye, then closes the session and the microphone |
| `set_mood` | `setMood(mood)` | `chill`, `climb`, `wave`, `playful`, `curious` |
| `set_hold_pose`, `toggle_pause` | `setHoldPose(hold)`, `setPaused(paused)` | boolean |
| `reset_monkey`, `get_monkey_state` | `reset()`, `getState()` | |

Jumps, somersaults and off-screen trips that are requested while another one is running are queued (up to 8) and carried out in order.
