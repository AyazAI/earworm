# Earworm

**An AI you download by ear. One phone plays 12 seconds of sound, another hears it, and a working AI appears.**

![One phone plays the sound and the other learns words from it](demo.gif)

The AI recognises doodles. It knows 12 words: cat, fish, house, flower, bicycle, glasses, umbrella, snowman, boat, clock, butterfly and guitar. All of it, weights and words, is 427 bytes, and those bytes travel through the air as a chirp and a burst of tones. While the second phone listens, you can watch the words arrive one at a time and see it start to guess what you drew.

## Try it

1. Open the [live page](https://ayazai.github.io/earworm/) on two devices.
2. Press **Listen** on one. Draw something while you wait.
3. Press **Play the AI** on the other, turn it up and hold them close.

Only one device? Press **Listen**, then **Play it to myself**.

The sound survives being recorded, so `demo.mp4` works as well: press Listen and play the video near your phone. You can also save the AI as a sound file and send it to someone.

To run it yourself, `python3 -m http.server`, then http://localhost:8000. Browsers only give the microphone to `localhost` and `https` pages.

## Teach it your own words

Press **Teach it your own words**, draw two to six things three times each, and press **Learn these**. It trains in your browser in a few seconds. Then play it to a friend's phone. Nobody else has that AI, so it can't have been hiding in the page.

## Is the AI really in the sound?

The page contains the shape of the network and no weights. The ready-made AI is in `doodles.js`, which the page asks for only when you press Play or Save, or teach it. A page that only listens never loads it. The test in `test/page.test.js` checks this. You can also load the page, turn on airplane mode, and then listen.

## How it works

**The brain** (`src/brain.js`) is a small convolutional network with 978 numbers. The weights are 3 bits each and the thresholds are 4. It gets 87% right on 24,000 [Quick, Draw!](https://quickdraw.withgoogle.com/data) doodles it never saw. Each word travels with its own weights, after the shared part that sees, so the network is usable before the sound ends.

**The sound** (`src/modem.js`):

- A rising chirp from 1.1 to 7.1 kHz says where the message starts.
- Then, every 53 ms, eight tones play at once. Each is one of 16, so each moment carries 32 bits.
- Half of those bits are there for repair (a rate 1/2 convolutional code with 1,024 states, soft Viterbi decoding). Neighbouring bits are shuffled up to a second or so apart, so a cough doesn't wipe out one spot.
- Odd and even moments use different frequencies, so the echo of one doesn't land on the next.
- A 32-bit checksum decides whether it worked. If a try fails, the next one is added to it.

## How tough is it?

`node test/modem.test.js` plays random 400-byte messages through simulated conditions. Each of these got through 8 times out of 8:

| Condition | |
|---|---|
| White noise | 5 dB louder than the signal |
| Low rumble | 8 dB louder than the signal |
| Echo | up to 1.2 s, like a tiled bathroom, with echoes louder than the direct sound |
| Coughs | 0.15 s of loud noise every 2.5 s |
| A steady whistle, a clipped speaker, a clock running 0.02% fast | |
| Video sound | AAC at 64 kbps, also across an echoey room |
| Voice note | Opus at 24 kbps |

The demo video's soundtrack fails once it is squeezed to 32 kbps stereo AAC. These are simulations, and real speakers and microphones will find new ways to be difficult. Reports are welcome.

## What it can't do

It always picks one of the words it knows, even if you draw something else. It holds up to six words of your own. A listening page that keeps losing audio, for example on a very busy computer, will miss the message. Some phones filter the microphone even when a page asks them not to.

## Files

| | |
|---|---|
| `index.html`, `src/app.js` | the page |
| `src/modem.js` | bytes to sound and back, no dependencies, works in Node too |
| `src/brain.js` | the network, its training and its packing |
| `doodles.js` | the ready-made AI |
| `train/train.py` | trains it again (PyTorch, on a CPU). The shipped weights came from a longer search than its 12-minute default, so expect a slightly lower score |
| `tools/` | makes the demo video and the preview picture |

The modem on its own:

```js
const M = require('./src/modem.js');
const sound = M.encode(new Uint8Array([1, 2, 3]));          // 24 kHz samples
const ear = new M.Listener(e => e.type === 'done' && console.log(e.bytes));
ear.push(sound); ear.push(new Float32Array(24000));         // feed it in any size pieces
```

## Earlier work

[ggwave](https://github.com/ggerganov/ggwave) by Georgi Gerganov sends short text by sound between all kinds of devices and is a better choice for that. Dial-up modems did the rest decades ago.

## License

MIT. The doodles used for training and in the video are from the Quick, Draw! dataset by Google, under CC BY 4.0. The typeface in the title is Unbounded, under the SIL Open Font License.
