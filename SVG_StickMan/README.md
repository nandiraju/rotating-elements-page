# Stick Man

A hand-drawn SVG figure (boy or girl) with a full numeric rig, 74 emotions and 40 moves, that can be controlled by voice through Gemini Live.

## Run it

Voice needs a local server, because the page reads the key from `.env` and browsers block that for files opened directly.

```sh
cd SVG_StickMan
cp .env.example .env        # then add your key
python3 -m http.server 8123 --bind 127.0.0.1
```

Open <http://127.0.0.1:8123/>, press **Talk** and allow the microphone.

> The key is read by the browser. Keep this on localhost and never upload `.env`. For a public site, have a server issue [ephemeral tokens](https://ai.google.dev/gemini-api/docs/ephemeral-tokens).

## Files

| File | What it does |
| --- | --- |
| `stickman.js` | The figure: rig, emotions, moves. Needs GSAP 3. |
| `stickman-tools.js` | The functions an agent can call, with their declarations. |
| `stickman-voice.js` | The Gemini Live session: microphone, speech, lip sync, tool calls. |
| `index.html` | Stage and controls. |

## Using the tools with any agent

```js
StickManTools.declarations                          // function declarations for the agent
StickManTools.execute('do_move', { move: 'disco' }) // run one call, returns JSON at once
StickManTools.executeAll(functionCalls)             // run one message's calls, returns functionResponses
StickManAPI.doMove('disco')                         // the same functions from your own code
```

Results look like `{ ok: true, action, status: 'started' | 'queued' }` or `{ ok: false, error, options }`, so the agent can correct itself.

| Tool | Function | Arguments |
| --- | --- | --- |
| `set_emotion` | `setEmotion(emotion, when)` | any of the 74 emotions |
| `do_move` | `doMove(move, { times, direction, when })` | any of the 40 moves; 1 to 10 times |
| `walk` | `walk(direction, distance, run, when)` | `left`, `right`; `little`, `medium`, `far` |
| `go_to` | `goTo(place, run, when)` | `far_left`, `left`, `center`, `right`, `far_right` |
| `move_arm` | `moveArm(side, position, hand, when)` | `down`, `out`, `up`, `bent`, `behind_back`, `on_hip`, `on_chest`, `on_belly`, `on_head`, `over_eye`, `over_mouth` |
| `move_leg` | `moveLeg(side, position, when)` | `down`, `lifted`, `out_to_side`, `kicked_back` |
| `set_stance` | `setStance({ feet, lean, crouch, face, when })` | |
| `change_face` | `changeFace({ eyes, mouth, eyebrows, blushing, crying })` | single parts, on top of the emotion |
| `look`, `tilt_head`, `blink` | `look(direction, seconds)`, `tiltHead(direction, seconds)`, `blink(times)` | |
| `show_effect` | `showEffect(effect, amount)` | hearts, confetti, music notes and more |
| `show_words` | `showWords(text)` | speech bubble |
| `set_character` | `setCharacter(character)` | `boy`, `girl`, `other` |
| `set_style`, `set_colour` | `setStyle(style)`, `setColour(part, colour)` | presets; CSS colour names or `#rrggbb` |
| `set_size`, `set_speed` | `setSize(size)`, `setSpeed(speed)` | |
| `freeze`, `stop`, `reset` | `setPaused(frozen)`, `stop()`, `reset()` | |
| `get_state` | `getState()` | |
| `end_conversation` | (voice session only) | stops everything, returns to the middle with a smile (`rest()`), says bye, then closes the session and the microphone |

Physical actions queue and play in order (up to 12 waiting). `when: 'now'` interrupts instead. Touching the figure or the on-screen controls clears the queue. Left and right are always the viewer's.

New entries added to `EMOTIONS` or `MOVES` in `stickman.js` appear in the tools automatically.
