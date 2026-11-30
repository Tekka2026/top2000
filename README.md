# Top 2000 swipe

Swipe door je Spotify liked songs: rechts is erin, links is eruit. Je keuze gaat als playlist terug naar Spotify.

Eén statische pagina (`public/index.html`) plus een kleine Node-server zonder dependencies.

## Deployen (Railway)

1. Nieuwe service vanuit deze repo. Startcommando: `node server.js` (wordt automatisch herkend).
2. Maak onder Networking een publiek domein aan.
3. Zet dat adres, met slash aan het eind, als Redirect URI in je Spotify-app op https://developer.spotify.com/dashboard.
4. Open de pagina, plak je Client ID en koppel.

## Goed om te weten

- Spotify Development Mode vereist Premium; je account moet bij User Management van de app staan.
- Keuzes en voortgang staan in de browser (localStorage), per toestel.
- Lokaal: `node server.js` en open `http://127.0.0.1:3000/` (niet `localhost`).
