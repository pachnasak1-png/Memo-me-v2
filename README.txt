MEMO ME LIVE CHORD - V2 prototype

Files: index.html, manifest.webmanifest, sw.js

Features in this prototype:
- Uses the existing Supabase project URL and public publishable key.
- Keeps the existing Realtime channel name: memo-me-room-MEMO26.
- Sends song title, artist, source and URL to viewers.
- Search shortcuts open Google results restricted to Chordtabs or Busk Town. This is intentionally a search handoff, not direct scraping/API integration. After selecting a result, copy its URL and paste it into Memo Me.
- Share-ready text copy.
- Host request/approval handoff using Supabase Realtime Broadcast.

IMPORTANT LIMITATION:
The Host handoff in this prototype is a cooperative client-side demonstration only. Broadcast messages are not authenticated authorization and do not enforce a single Host against malicious clients or reconnect/race conditions. Before using Host permissions as a security boundary, implement server-side authorization using Supabase database tables, RLS and a transactional RPC/Edge Function. Do not treat the current client-side approval as secure access control.

Deploy:
Upload all three files together to Netlify (not only index.html). Test on two devices in the same room. Keep the old deployment until the new one is verified.
