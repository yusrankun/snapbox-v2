# SNAPBOX V2 — Private LDR Photobooth

## Run locally
Requirements: Node.js 18+.

```bash
npm install
npm run dev
```

Vite runs at http://localhost:5173 and the Socket.IO signaling server at http://localhost:3001. Open the Vite URL, create a room, then open the invite link in another browser/device.

## Production
```bash
npm run build
npm start
```
Set `NODE_ENV=production` and `PORT` on your host. Express serves `dist/` and Socket.IO from the same origin.

## Mobile / remote testing
Camera access requires HTTPS on phones. `localhost` is allowed for local development, but it only refers to the current device. Deploy the app to an HTTPS host to test across cities and networks.

## WebRTC networking
The project includes public Google STUN servers. STUN will not connect every network. For reliable production use, configure a TURN service (such as coturn or a managed TURN provider) in `rtcConfig` inside `src/main.js`.

## Privacy
- Six-character private room code, max two participants.
- Server relays room state and WebRTC signaling only; it does not receive or store camera streams or photo images.
- Browser WebRTC media is encrypted in transit.
- Photo strip is composed locally in each participant's browser.
- Room state is held in server memory and disappears on server restart.
- A room with one participant expires after 30 minutes.
- Anyone with the invitation code may attempt to join; share it privately.

## Current limitations
Capture is near-simultaneous, not frame-perfect: network latency and browser rendering can cause small timing differences. TURN, rate limiting, stricter origin policy, persistent room storage and production monitoring are recommended before public launch.


## Latest photobooth updates
- Frame selection is now available after the photo session, with an immediate photo-strip preview.
- Added Solo Photo mode: take four self-portraits without creating or joining a room.
- Shared-room sessions still use synchronized countdowns and side-by-side captures; filters remain host-controlled.
