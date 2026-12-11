# Campaign sound

**Banners at Dawn** (`first-light.mp3`) is an original D minor score in 6/8. The horn call passes to the strings and flute, with harp, marching snare, bass drum and suspended cymbal. The instrumental recordings come from [Versilian Studios Chamber Orchestra 2 Community Edition](https://versilian-studios.com/vsco-community/) by Sam Gossner and contributors, [CC0](https://creativecommons.org/publicdomain/zero/1.0/).

**Unit responses** (`commands.mp3`) contains original English lines synthesized offline with [Kokoro](https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX) using the George and Daniel voices, plus synthesized boots, tack, kit and hoofbeats. The two whinnies and snort were edited from [Horse sound effect](https://commons.wikimedia.org/wiki/File:Horse_sound_effect.wav) by Zagzav12, CC0.

The atlas is mono at 24 kHz. Its offsets and durations are in `js/unit-audio.js`. Leave 160 ms of silence between clips when changing the mix. Both files play through the existing Web Audio mixer. No speech service or sample host is needed at runtime.
