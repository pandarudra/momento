import { cleanTitleFromFilename } from '../utils/format-time.js';
import { storageService } from './storage-service.js';

const artworkUrlCache = new Map();

function readSynchsafeInt(bytes, offset) {
  return (
    ((bytes[offset] & 0x7f) << 21) |
    ((bytes[offset + 1] & 0x7f) << 14) |
    ((bytes[offset + 2] & 0x7f) << 7) |
    (bytes[offset + 3] & 0x7f)
  );
}

function readUInt32BE(bytes, offset) {
  return (
    ((bytes[offset] << 24) |
      (bytes[offset + 1] << 16) |
      (bytes[offset + 2] << 8) |
      bytes[offset + 3]) >>>
    0
  );
}

function readUInt24BE(bytes, offset) {
  return (bytes[offset] << 16) | (bytes[offset + 1] << 8) | bytes[offset + 2];
}

function decodeText(bytes, encodingByte) {
  if (!bytes || bytes.length === 0) return '';
  let charset = 'iso-8859-1';
  if (encodingByte === 1) charset = 'utf-16';
  else if (encodingByte === 2) charset = 'utf-16be';
  else if (encodingByte === 3) charset = 'utf-8';

  try {
    const decoder = new TextDecoder(charset);
    return decoder.decode(bytes).replace(/\0+$/, '').trim();
  } catch {
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/\0+$/, '').trim();
  }
}

function parseApicFrame(body, isV22) {
  if (!body || body.length < 6) return null;
  const encoding = body[0];
  let cursor = 1;
  let mime = 'image/jpeg';

  if (isV22) {
    const fmt = String.fromCharCode(body[1], body[2], body[3]).toLowerCase();
    mime = fmt === 'png' ? 'image/png' : 'image/jpeg';
    cursor = 4;
  } else {
    let end = cursor;
    while (end < body.length && body[end] !== 0) end += 1;
    mime = new TextDecoder('latin1').decode(body.subarray(cursor, end)) || 'image/jpeg';
    cursor = end + 1;
  }

  if (cursor >= body.length) return null;
  cursor += 1; // picture type byte

  // Skip description string (terminated by 0x00 or 0x00 0x00 for UTF-16)
  if (encoding === 1 || encoding === 2) {
    while (cursor + 1 < body.length && !(body[cursor] === 0 && body[cursor + 1] === 0)) {
      cursor += 2;
    }
    cursor += 2;
  } else {
    while (cursor < body.length && body[cursor] !== 0) {
      cursor += 1;
    }
    cursor += 1;
  }

  if (cursor >= body.length) return null;
  const imageBytes = body.slice(cursor);
  if (imageBytes.length < 32) return null;
  return new Blob([imageBytes], { type: mime });
}

export function parseID3v2Buffer(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
  if (bytes.length < 10) return null;
  if (bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) {
    return null;
  }

  const version = bytes[3];
  const tagSize = readSynchsafeInt(bytes, 6);
  const tagEnd = Math.min(bytes.length, 10 + tagSize);
  let pos = 10;

  // Skip extended header if flag bit 6 is set
  if ((bytes[5] & 0x40) !== 0 && pos + 4 <= tagEnd) {
    const extSize = version >= 4 ? readSynchsafeInt(bytes, pos) : readUInt32BE(bytes, pos);
    pos += version >= 4 ? extSize : extSize + 4;
  }

  const result = {
    title: '',
    artist: '',
    album: '',
    year: '',
    trackNumber: null,
    artworkBlob: null,
  };

  const isV22 = version === 2;
  const headerLen = isV22 ? 6 : 10;

  while (pos + headerLen <= tagEnd) {
    if (bytes[pos] === 0) break;

    let frameId;
    let frameSize;
    if (isV22) {
      frameId = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2]);
      frameSize = readUInt24BE(bytes, pos + 3);
    } else {
      frameId = String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
      frameSize = version >= 4 ? readSynchsafeInt(bytes, pos + 4) : readUInt32BE(bytes, pos + 4);
    }

    pos += headerLen;
    if (frameSize <= 0 || pos + frameSize > tagEnd) break;

    const body = bytes.subarray(pos, pos + frameSize);
    pos += frameSize;

    if (frameId === 'TIT2' || frameId === 'TT2') {
      result.title = decodeText(body.subarray(1), body[0]);
    } else if (frameId === 'TPE1' || frameId === 'TP1') {
      result.artist = decodeText(body.subarray(1), body[0]);
    } else if (frameId === 'TALB' || frameId === 'TAL') {
      result.album = decodeText(body.subarray(1), body[0]);
    } else if (frameId === 'TYER' || frameId === 'TDRC' || frameId === 'TYE') {
      const yr = decodeText(body.subarray(1), body[0]);
      if (yr) result.year = yr.slice(0, 4);
    } else if (frameId === 'TRCK' || frameId === 'TRK') {
      const trk = decodeText(body.subarray(1), body[0]);
      const parsed = parseInt(trk.split('/')[0], 10);
      if (Number.isFinite(parsed) && parsed > 0) result.trackNumber = parsed;
    } else if (frameId === 'TLEN' || frameId === 'TLE') {
      const ms = parseInt(decodeText(body.subarray(1), body[0]), 10);
      if (Number.isFinite(ms) && ms > 0) result.duration = ms / 1000;
    } else if ((frameId === 'APIC' || frameId === 'PIC') && !result.artworkBlob) {
      result.artworkBlob = parseApicFrame(body, isV22);
    }
  }

  return result;
}

async function readStreamPrefix(url, maxBytes = 900_000) {
  const controller = new AbortController();
  const response = await fetch(url, { signal: controller.signal });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  if (!response.body) {
    const buf = await response.arrayBuffer();
    return new Uint8Array(buf.slice(0, maxBytes));
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  let targetSize = maxBytes;

  try {
    while (total < targetSize) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      chunks.push(value);
      total += value.byteLength;

      // Once we have the 10-byte ID3 header, clamp targetSize to the exact tag end
      if (chunks.length === 1 && total >= 10) {
        const head = chunks[0];
        if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
          const id3Size = readSynchsafeInt(head, 6);
          targetSize = Math.min(maxBytes, 10 + id3Size);
        } else {
          // No ID3v2 header — stop immediately
          break;
        }
      }
    }
  } finally {
    try {
      await reader.cancel();
    } catch {
      /* ignore */
    }
    controller.abort();
  }

  const merged = new Uint8Array(Math.min(total, targetSize));
  let offset = 0;
  for (const chunk of chunks) {
    const take = Math.min(chunk.byteLength, merged.length - offset);
    if (take <= 0) break;
    merged.set(chunk.subarray(0, take), offset);
    offset += take;
  }
  return merged;
}

function probeAudioDuration(src) {
  return new Promise((resolve) => {
    const audio = new Audio();
    audio.preload = 'metadata';
    let settled = false;

    const finish = (dur) => {
      if (settled) return;
      settled = true;
      audio.removeAttribute('src');
      audio.load();
      resolve(Number.isFinite(dur) && dur > 0 ? dur : 0);
    };

    const timer = setTimeout(() => finish(0), 6000);
    audio.addEventListener(
      'loadedmetadata',
      () => {
        clearTimeout(timer);
        finish(audio.duration);
      },
      { once: true }
    );
    audio.addEventListener(
      'error',
      () => {
        clearTimeout(timer);
        finish(0);
      },
      { once: true }
    );
    audio.src = src;
  });
}

function getArtworkUrl(cacheKey, blob) {
  if (!blob) return '';
  if (artworkUrlCache.has(cacheKey)) {
    return artworkUrlCache.get(cacheKey);
  }
  const url = URL.createObjectURL(blob);
  artworkUrlCache.set(cacheKey, url);
  return url;
}

/** What the app needs from an entry in the cache. */
function toTags(entry, filename) {
  const { cacheKey, artworkBlob, thumbBlob, ...tags } = entry;
  if (tags.untitled) tags.title = cleanTitleFromFilename(filename) || 'Untitled Track';
  const artworkUrl = getArtworkUrl(cacheKey, artworkBlob);
  return { ...tags, artworkUrl, thumbUrl: getArtworkUrl(`${cacheKey}:thumb`, thumbBlob) || artworkUrl, metadataLoaded: true };
}

/** The picture as a JPEG no larger than `size`, or as it was if that is no smaller. */
async function shrink(blob, image, size) {
  const scale = Math.min(1, size / Math.max(image.width, image.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  // Read back at once, so keep it off the graphics card.
  canvas.getContext('2d', { willReadFrequently: true }).drawImage(image, 0, 0, canvas.width, canvas.height);
  const small = await new Promise((done) => canvas.toBlob(done, 'image/jpeg', 0.88));
  canvas.width = 0; // gives its memory back now rather than some time later
  return small && small.size < blob.size ? small : blob;
}

/**
 * Saves an entry and returns the saved copy, whose pictures stay on disk instead of in memory. A shown
 * cover takes as much memory as it has pixels however small it is drawn, so lists get one of their own.
 */
async function save(entry) {
  const small = { ...entry, thumbBlob: null };
  if (entry.artworkBlob) {
    try {
      const image = await createImageBitmap(entry.artworkBlob);
      small.artworkBlob = await shrink(entry.artworkBlob, image, 512);
      small.thumbBlob = await shrink(entry.artworkBlob, image, 128);
      image.close();
    } catch {
      /* not a picture that can be read: keep it as it is */
    }
  }
  await storageService.setCachedMetadata(small);
  return (await storageService.getCachedMetadata(entry.cacheKey)) || small;
}

export async function extractTrackMetadata(trackInput) {
  const { cacheKey, filename } = trackInput;
  const cached = await storageService.getCachedMetadata(cacheKey);
  if (cached?.title) return toTags('thumbBlob' in cached ? cached : await save(cached), filename);

  let parsed = null;
  let readable = !trackInput.missing;
  try {
    if (trackInput.file) {
      const headSlice = new Uint8Array(await trackInput.file.slice(0, 10).arrayBuffer());
      if (headSlice[0] === 0x49 && headSlice[1] === 0x44 && headSlice[2] === 0x33) {
        const size = 10 + readSynchsafeInt(headSlice, 6);
        const tagSlice = await trackInput.file.slice(0, Math.min(size, 2_000_000)).arrayBuffer();
        parsed = parseID3v2Buffer(tagSlice);
      }
    } else if (readable) {
      const prefix = await readStreamPrefix(trackInput.src, 1_500_000);
      parsed = parseID3v2Buffer(prefix);
    }
  } catch {
    readable = false;
  }

  const metadata = {
    cacheKey,
    title: parsed?.title || cleanTitleFromFilename(filename) || 'Untitled Track',
    untitled: !parsed?.title,
    artist: parsed?.artist || 'Unknown Artist',
    album: parsed?.album || 'Unknown Album',
    year: parsed?.year || '',
    trackNumber: parsed?.trackNumber || null,
    duration: parsed?.duration || trackInput.duration || 0,
    artworkBlob: parsed?.artworkBlob || null,
  };

  if (!metadata.duration && readable) {
    metadata.duration = await probeAudioDuration(trackInput.src);
  }

  // A file that could not be opened now may be fine later, so only remember what was really read.
  return { ...toTags(readable ? await save(metadata) : metadata, filename), metadataLoaded: readable };
}
