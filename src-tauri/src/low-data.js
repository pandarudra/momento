// Runs in every frame of the main window, and acts only inside YouTube's player. YouTube sends 480p
// however small the video is shown, and its player no longer takes requests for less. It does follow
// the choice its own quality menu saves, so start that at 144p. Whatever someone picks there is kept.
if (location.hostname.endsWith('youtube-nocookie.com')) {
  try {
    const now = Date.now();
    const saved = JSON.parse(localStorage.getItem('yt-player-quality'));
    if (!(saved?.expiration > now)) {
      const data = JSON.stringify({ quality: 144, previousQuality: 144 });
      localStorage.setItem('yt-player-quality', JSON.stringify({ data, creation: now, expiration: now + 30 * 86_400_000 }));
    }
  } catch {
    /* storage blocked: YouTube decides */
  }
}
