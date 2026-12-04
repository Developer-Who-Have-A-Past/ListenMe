# ListenMe

Voice AI built for voice agents: **S3 Pro** (text-to-speech) and **transcribe-stream-2** (speech-to-text).
Targets: ~90 ms to first audio, 99.92% word accuracy, ~$0.88 per hour of audio.

One web codebase (`www/`) ships as a website, a Windows app (Electron) and an Android app (Capacitor).

## Important: connect the real API
I couldn't find public docs for S3 Pro or transcribe-stream-2, so the endpoints in
`www/providers.js` are placeholders (marked `ASSUMED`): `POST /v1/tts`, `WS /v1/stt/stream`,
`POST /v1/stt`. Change them there to match your provider's real API. Nothing else needs editing.

Until then the app runs in **Demo mode** using the browser's built-in speech, so the UI and the
voice-agent loop work right away. Switch to API mode in Settings.

The speed, accuracy and price figures shown in the app are your stated model specs; the app measures
real first-audio time, but accuracy is not measured. The cost tile is an estimate at $0.88/hour.

## Run
- Website: `npm run web` then open http://localhost:5173 (mic needs https or localhost)
- Windows (dev): `npm install && npm run desktop`
- Windows installer: push to GitHub, run the **Build ListenMe** workflow, download `ListenMe-windows`
- Android APK: same workflow, download `ListenMe-android-apk` (debug APK; sign it for Play Store)
- Website hosting: the workflow deploys `www/` to GitHub Pages (enable Pages > Source: GitHub Actions)

## Security
API keys are saved in local storage on the device. That is fine for your own apps, but don't ship a
key inside a public website: point `baseUrl` at your own small proxy that adds the key server-side.
