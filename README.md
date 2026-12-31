# Eyeline

Teleprompter and camera in one, made for one iPhone 17e. The script floats beside the front lens and is never in the video. Works offline, no account, nothing leaves the phone.

## Use

1. Open the site in Safari, tap Share, then Add to Home Screen. Open it from the icon.
2. Write or paste a script. **Full script** scrolls at your pace. **Bullets** shows one line at a time.
3. Hold the phone upright for a reel (9:16) or sideways for YouTube (16:9). Portrait Orientation Lock must be off for sideways.
4. **Clap** after a mistake: the script goes back to that sentence. Say it again.
5. Save the video and the edit file with **Save to Files**. Photos may shrink a video when it is uploaded from there.

Cues in square brackets, such as `[show: McBurney point]`, appear in yellow, are not counted, and are listed with their times in the edit file.

## How it works

- **Pace:** each word gets time by its length, digits and punctuation; the total equals words divided by words a minute. After a take that you read to the end, the app measures speech from the sound level (pauses over 1.5 s left out) and uses the middle of the last three takes.
- **Pieces:** a new file starts at the first silence after 4 minutes, at 5 minutes at the latest, or by size, so each stays under 500 MB. Add `?piece=10` to the address to try it with 10 second pieces.
- **Safety:** video is saved every second while recording. Leaving the app, a call, or turning the phone stops the recording and keeps it.
- **Sideways bug:** Safari can record the front camera turned (WebKit bug 323550). The app compares the picture on screen with what the camera reports, and records a redrawn copy when they differ. It also checks every finished video and switches method if one came out turned.
- **Framing guide:** 14% top, 35% bottom, 6% sides. These are Meta's margins for Reels ads; Instagram publishes none for ordinary reels.

Video is 1080p at 30 frames a second, about 91 MB a minute at the requested quality. The phone may choose a different quality.

## Files

`prompter.js` rules, `camera.js` camera and recorder, `db.js` storage, `app.js` screens, `sw.js` offline copy (raise `VERSION` after any change), `fonts/` Lexend (SIL Open Font License).

## Tests

`npm test` (Node 18+). `npm run test:browser` needs Playwright and ffmpeg.
