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
