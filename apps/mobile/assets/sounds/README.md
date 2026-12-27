# Deck sounds

All three are cut from one recording of a real deck: **"Tape Recorder, Insert/Eject | Sound
Effect" by Don Larkin Sounds** (https://www.youtube.com/watch?v=epUgGzOvBpk, published
2021-11-10), a cassette being put into a Panasonic tape recorder and ejected.

Its author publishes it as a free sound effect ("Download this sound effect for free",
"a high quality sound library made for creators", "more free sounds"). There is no formal
licence text; it is used here on the strength of that offer, with this credit. If the
author asks, or the project needs sounds with a licence that can be quoted,
`apps/mobile/scripts/make-sounds.py` makes stand-ins from arithmetic alone and writes them in
their place.

- `tone-entry.m4a`, 0.78 s of sound: between two entries of one day. The end of the recording
  (5.10 to 5.82 s): the mechanism sliding, then a click.
- `tone-day.m4a`, 1.68 s of sound: when playback crosses into another day. The start of the
  recording (0.15 to 1.77 s): two small clicks, a clunk, a pause, the main clunk.

- `key.m4a`, 0.08 s of sound: a key of the deck (PLAY, STOP, a recording saved). A small
  click near the start of `tone-day.m4a`, cut from that file.

How the two transition sounds were cut (the two channels are mixed to one **before** the 60 ms of silence is put
in front; the other way round delays one channel only and every click is heard twice):

```sh
ffmpeg -ss 5.10 -t 0.72 -i source.wav \
  -af "pan=mono|c0=0.5*c0+0.5*c1,afade=t=in:d=0.02,afade=t=out:st=0.62:d=0.10,adelay=60:all=1,volume=10.34dB" \
  -ar 48000 -c:a aac -b:a 96k tone-entry.m4a
ffmpeg -ss 0.15 -t 1.62 -i source.wav \
  -af "pan=mono|c0=0.5*c0+0.5*c1,afade=t=in:d=0.005,afade=t=out:st=1.55:d=0.07,adelay=60:all=1,volume=3.53dB" \
  -ar 48000 -c:a aac -b:a 96k tone-day.m4a
```

Each peaks at -1 dBFS and is played at half volume. The sound itself is otherwise as
recorded.

The key, with only 20 ms of silence in front, since it answers a press:

```sh
ffmpeg -ss 0.45 -t 0.08 -i tone-day.m4a \
  -af "pan=mono|c0=c0,afade=t=in:d=0.003,afade=t=out:st=0.05:d=0.03,adelay=20:all=1,volume=3.1dB" \
  -ar 48000 -c:a aac -b:a 96k key.m4a
```

The two transition sounds are then padded with silence to about 6 s, and `silence.m4a` is 6 s of nothing. The
player times the pause between two entries by how far this sound has played (up to 5.6 s):
a JavaScript timer does not run while the phone is locked, and a playing sound's reports do.
The padding is joined on with the sound's own packets copied, not encoded again:

```sh
ffmpeg -f lavfi -i anullsrc=r=48000:cl=mono -t 6 -c:a aac -b:a 96k silence.m4a
# for each sound, with REST = 6 s minus its length (5.22 s and 4.32 s):
ffmpeg -f lavfi -i anullsrc=r=48000:cl=mono -t REST -c:a aac -b:a 96k pad.m4a
printf "file 'tone.m4a'\nfile 'pad.m4a'\n" > list.txt
ffmpeg -f concat -safe 0 -i list.txt -c copy padded.m4a
```
