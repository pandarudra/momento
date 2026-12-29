/** Reading YouTube links and looking up what they point to. Playing them is core/youtube-player.js. */

const HOSTS = new Set(['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com', 'youtu.be']);
const VIDEO_ID = /^[\w-]{11}$/;

/** `{ video }`, `{ list }` or null. A video opened from inside a playlist means just that video. */
export function parseYouTubeLink(text) {
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(text.trim()) ? text.trim() : `https://${text.trim()}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^www\./, '');
  if (!HOSTS.has(host)) return null;
  const [first, second] = url.pathname.split('/').filter(Boolean);
  const video =
    host === 'youtu.be' ? first : ['shorts', 'embed', 'live', 'v'].includes(first) ? second : url.searchParams.get('v');
  if (VIDEO_ID.test(video)) return { video };
  const list = url.searchParams.get('list');
  return /^[\w-]{12,}$/.test(list) ? { list } : null;
}

export const isYouTubeSrc = (src) => /\/youtube(\.html)?#v=/.test(src);

/** Title and channel of a video. Throws a message fit to show when it can't be added. */
export async function lookUpVideo(id) {
  const link = encodeURIComponent(`https://www.youtube.com/watch?v=${id}`);
  let res;
  try {
    res = await fetch(`https://www.youtube.com/oembed?format=json&url=${link}`);
  } catch {
    throw new Error('YouTube could not be reached. Check your internet connection');
  }
  if (res.status === 401 || res.status === 403) throw new Error('Its owner only lets this video play on YouTube itself');
  if (!res.ok) throw new Error('YouTube has no video at that link');
  const { title, author_name: channel } = await res.json();
  // YouTube Music's own uploads come from channels named "Artist - Topic".
  return { id, title: String(title), artist: String(channel).replace(/ - Topic$/, '') };
}

const plain = (text) =>
  String(text).replace(/&(amp|lt|gt|quot|#39);/g, (_, name) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[name]);

/** Asks YouTube's Data API, which needs the person's own key. Throws a message fit to show. */
async function askYouTube(what, params, key) {
  let res;
  let reply;
  try {
    res = await fetch(`https://www.googleapis.com/youtube/v3/${what}?${new URLSearchParams(params)}`, {
      headers: { 'X-Goog-Api-Key': key },
    });
    reply = await res.json();
  } catch {
    throw new Error('YouTube could not be reached. Check your internet connection');
  }
  if (res.ok) return reply;
  const why = JSON.stringify(reply.error || {});
  if (/API_KEY_INVALID/.test(why)) throw new Error("Google doesn't recognise that key");
  if (/SERVICE_DISABLED|accessNotConfigured/.test(why)) throw new Error('Turn on "YouTube Data API v3" for that key in Google Cloud first');
  if (res.status === 429 || /quotaExceeded|RATE_LIMIT_EXCEEDED/.test(why)) throw new Error("That's all the searches Google allows for today");
  throw new Error(reply.error?.message || 'YouTube could not answer');
}

/** Throws if the key doesn't work. Doesn't use up a search. */
export const checkKey = (key) => askYouTube('videos', { part: 'id', id: 'jNQXAC9IVRw' }, key);

/** Videos that match and may be played here. Google allows a free key 100 of these a day. */
export async function searchVideos(query, key) {
  const { items = [] } = await askYouTube(
    'search',
    { part: 'snippet', type: 'video', videoEmbeddable: 'true', maxResults: 8, q: query },
    key
  );
  return items
    .filter((item) => VIDEO_ID.test(item.id?.videoId))
    .map(({ id, snippet }) => ({ id: id.videoId, title: plain(snippet.title), artist: plain(snippet.channelTitle).replace(/ - Topic$/, '') }));
}

/** The videos in a public or unlisted playlist, as far as YouTube's player will list them (200). */
export function listPlaylist(page, list) {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    const finish = (settle, value) => {
      clearTimeout(timer);
      removeEventListener('message', onMessage);
      frame.remove();
      settle(value);
    };
    const fail = () => finish(reject, new Error('That playlist could not be opened. It may be private'));
    const onMessage = ({ source, data }) => {
      if (source !== frame.contentWindow) return;
      if (data.type === 'playlist') finish(resolve, data.ids.filter((id) => VIDEO_ID.test(id)));
      else if (data.type === 'error') fail();
    };
    const timer = setTimeout(fail, 15000);
    addEventListener('message', onMessage);
    frame.src = `${page}#list=${list}`;
    document.body.append(frame);
  });
}
