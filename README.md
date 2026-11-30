# SwipeMusic

Swipe je Top 2000 bij elkaar: luister naar elk nummer, rechts is erin, links is eruit.

- **Zonder account:** iedereen swipet door de Top 2000 van 2025, met fragmenten van 30 seconden. De lijst is te kopiëren als tekst.
- **Met Spotify (optioneel):** eigen liked songs en playlists als stapel, hele nummers, en de lijst als playlist in Spotify.

## Opbouw

- `public/index.html`, `public/app.js`: de app.
- `public/songs.json`: de Top 2000 van 2025 (titel, artiest, jaar), op volgorde van positie.
- `server.js`: Node-server zonder dependencies. Serveert de app en zoekt op de achtergrond hoezen en fragmenten op bij iTunes (`/api/meta`). Dat duurt na elke deploy een uur of twee; tot die tijd zoekt de browser ze zelf op.

## Deployen (Railway)

1. Service vanuit deze repo; startcommando `node server.js` wordt automatisch herkend.
2. Maak onder Networking een publiek domein aan.
3. Optioneel, voor de Spotify-koppeling: zet de variabele `SPOTIFY_CLIENT_ID` op de Client ID van je Spotify-app. Bezoekers hoeven die dan niet zelf in te vullen.
   De Redirect URI in je Spotify-app is het adres van de app, met slash aan het eind.

## Goed om te weten

- Spotify Development Mode: maximaal vijf accounts, die bij User Management van de Spotify-app moeten staan; de eigenaar heeft Premium nodig.
- Keuzes en voortgang staan in de browser (localStorage), per toestel.
- Lokaal: `NO_WARM=1 node server.js` en open `http://127.0.0.1:3000/`.
