'use strict';

// YouTube helpers for Stoic. Everything here runs on the server.
// - Parses links. Only https links on youtube.com, m.youtube.com, www.youtube.com,
//   and youtu.be are accepted. Video IDs are checked against a strict pattern.
// - Calls only two YouTube Data API v3 endpoints, and only when an API key is set.
// - Never fetches a link a user submitted. Never downloads, proxies, or stores media,
//   and never returns stream URLs. Playback happens in the browser through
//   YouTube's official embedded player.
// - Caches search results for a short time. Whether this is permitted by YouTube's
//   policies has not been checked.

const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;
const ALLOWED_HOSTS = new Set(['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be']);
const PATH_RE = /^\/(shorts|embed|live)\/([^/]+)$/;
const MAX_INPUT = 300;
const MAX_QUERY = 100;
const MIN_QUERY = 2;
const TITLE_MAX = 200;
const CHANNEL_MAX = 100;
const RESULT_LIMIT = 10;
const EMBED_ORIGIN = 'https://www.youtube.com';
const SEARCH_ENDPOINT = 'https://www.googleapis.com/youtube/v3/search';
const VIDEOS_ENDPOINT = 'https://www.googleapis.com/youtube/v3/videos';
const PLAYLIST_ITEMS_ENDPOINT = 'https://www.googleapis.com/youtube/v3/playlistItems';
const OEMBED_ENDPOINT = 'https://www.youtube.com/oembed';
const QUOTA_REASONS = new Set(['quotaExceeded', 'dailyLimitExceeded', 'rateLimitExceeded']);
const PLAYLIST_ID_RE = /^[A-Za-z0-9_-]{10,80}$/;
const AUDIO_EXT_RE = /\.(mp3|m4a|ogg|opus|wav|flac|aac)(?:$|[?#])/i;
const SOUNDCLOUD_PATH_RE = /^\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+\/?$/;
const PRIVATE_HOST_RE = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|0\.|169\.254\.|\[::1\])/i;
const FETCH_TIMEOUT_MS = 7500;
const STATS_TIMEOUT_MS = 2500;
const MAX_RESPONSE_CHARS = 200000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // unverified against YouTube policy
const CACHE_MAX_ENTRIES = 1000;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

class YouTubeError extends Error {
  constructor(code, meta) {
    super(code);
    this.name = 'YouTubeError';
    this.code = code;
    if (meta && typeof meta === 'object') {
      if (Number.isInteger(meta.status)) this.status = meta.status;
      if (typeof meta.reason === 'string') this.reason = meta.reason;
      if (typeof meta.detail === 'string') this.detail = meta.detail;
    }
  }
}

function isVideoId(value) {
  return typeof value === 'string' && VIDEO_ID_RE.test(value);
}

// Removes control and bidi characters, collapses whitespace, and limits length
// in characters. Returns '' for anything that is not text.
function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  const squished = value.replace(CONTROL_CHARS_RE, ' ').replace(/\s+/g, ' ').trim();
  return Array.from(squished).slice(0, max).join('').trim();
}

// Returns the 11-character video ID from a bare ID or an allowed link, or null.
function parseVideoLink(input) {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (text.length === 0 || text.length > MAX_INPUT) return null;
  if (VIDEO_ID_RE.test(text)) return text;

  let url;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:') return null;
  if (url.username !== '' || url.password !== '') return null;
  if (url.port !== '') return null;
  if (!ALLOWED_HOSTS.has(url.hostname)) return null;

  let id = null;
  if (url.hostname === 'youtu.be') {
    id = url.pathname.slice(1);
  } else if (url.pathname === '/watch') {
    id = url.searchParams.get('v');
  } else {
    const match = PATH_RE.exec(url.pathname);
    id = match ? match[2] : null;
  }
  return isVideoId(id) ? id : null;
}

// Builds the standard embed address from a validated ID only.
function buildEmbedUrl(videoId) {
  if (!isVideoId(videoId)) throw new YouTubeError('invalid_id');
  return `${EMBED_ORIGIN}/embed/${videoId}?playsinline=1&rel=0`;
}

function createYouTubeService({ apiKey = '', fetchImpl = globalThis.fetch, now = Date.now, oembedFallback = false } = {}) {
  const key = typeof apiKey === 'string' ? apiKey.trim() : '';
  const enabled = key.length > 0;
  const cache = new Map(); // "search:<query>" -> { value, expiresAt }
  const inFlight = new Map(); // deduplicate concurrent identical searches

  function cacheGet(id) {
    const entry = cache.get(id);
    if (!entry) return null;
    if (entry.expiresAt <= now()) {
      cache.delete(id);
      return null;
    }
    return entry.value;
  }

  // Evicts the oldest entries when full. Never clears the whole cache.
  function cacheSet(id, value) {
    cache.delete(id);
    while (cache.size >= CACHE_MAX_ENTRIES) {
      cache.delete(cache.keys().next().value);
    }
    cache.set(id, { value, expiresAt: now() + CACHE_TTL_MS });
  }

  // Calls only the two allowed endpoints. Redirects are refused, the request times out,
  // and oversized responses are rejected. Every failure becomes a plain "upstream" error,
  // so the API key never appears in an error message or a log line.
  async function getJson(endpoint, params, timeoutMs = FETCH_TIMEOUT_MS) {
    if (endpoint !== SEARCH_ENDPOINT && endpoint !== VIDEOS_ENDPOINT && endpoint !== PLAYLIST_ITEMS_ENDPOINT) {
      throw new YouTubeError('upstream');
    }
    const url = new URL(endpoint);
    for (const [name, value] of Object.entries(params)) {
      url.searchParams.set(name, String(value));
    }
    url.searchParams.set('key', key);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchImpl(url.toString(), {
        redirect: 'error',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!response || !response.ok) {
        const status = response ? response.status : 0;
        let reason = `http_${status}`;
        let detail = '';
        try {
          const errText = await response.text();
          const parsed = JSON.parse(errText);
          const apiReason = parsed && parsed.error && Array.isArray(parsed.error.errors) && parsed.error.errors[0]
            ? parsed.error.errors[0].reason
            : (parsed && parsed.error && parsed.error.status);
          if (typeof apiReason === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(apiReason)) {
            reason = apiReason;
          }
          const rawMsg = parsed && parsed.error && typeof parsed.error.message === 'string'
            ? parsed.error.message
            : '';
          if (rawMsg) {
            detail = rawMsg
              .replace(/AIza[0-9A-Za-z_-]+/g, '[redacted]')
              .replace(/https?:\/\/\S+/g, '[url]')
              .replace(/[\r\n]+/g, ' ')
              .slice(0, 140)
              .trim();
          }
        } catch {}
        throw new YouTubeError('upstream', { status, reason, detail });
      }
      const text = await response.text();
      if (typeof text !== 'string' || text.length > MAX_RESPONSE_CHARS) {
        throw new YouTubeError('upstream', { reason: 'oversized_response' });
      }
      return JSON.parse(text);
    } catch (err) {
      if (err instanceof YouTubeError) throw err;
      const reason = err && err.name === 'AbortError' ? 'timeout' : 'network_or_parse';
      throw new YouTubeError('upstream', { reason });
    } finally {
      clearTimeout(timer);
    }
  }

  // Searches embeddable videos. Returns [{videoId, title, channel}].
  // Throws "disabled" without an API key, and "query" for a query under two characters.
  function parseDurationSec(iso) {
    if (typeof iso !== 'string') return 0;
    const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso);
    if (!m) return 0;
    return (Number(m[1] || 0) * 3600) + (Number(m[2] || 0) * 60) + Number(m[3] || 0);
  }

  async function search(rawQuery, { musicOnly = false } = {}) {
    if (!enabled) throw new YouTubeError('disabled');
    const query = cleanText(rawQuery, MAX_QUERY);
    if (Array.from(query).length < MIN_QUERY) throw new YouTubeError('query');

    const cacheId = `search:${musicOnly ? 'm:' : ''}${query.toLowerCase()}`;
    const hit = cacheGet(cacheId);
    if (hit) return hit.slice();
    if (inFlight.has(cacheId)) return (await inFlight.get(cacheId)).slice();

    const work = (async () => {
    const params = {
      part: 'snippet',
      type: 'video',
      videoEmbeddable: 'true',
      maxResults: RESULT_LIMIT,
      q: query,
    };
    if (musicOnly) params.videoCategoryId = '10';
    const data = await getJson(SEARCH_ENDPOINT, params);
    const items = Array.isArray(data && data.items) ? data.items : [];

    const results = [];
    for (const item of items) {
      const videoId = item && item.id ? item.id.videoId : undefined;
      if (!isVideoId(videoId)) continue;
      const snippet = item.snippet && typeof item.snippet === 'object' ? item.snippet : {};
      results.push({
        videoId,
        title: cleanText(snippet.title, TITLE_MAX) || 'Untitled video',
        channel: cleanText(snippet.channelTitle, CHANNEL_MAX),
        viewCount: 0,
        durationSec: 0,
      });
    }

    // Fetch snippet (categoryId), statistics (viewCount), and contentDetails (duration)
    // in a single batch (1 quota unit), then rank with intent-aware priority:
    // - Music/song queries float official songs & audio tracks to the top.
    // - Non-music video queries (tutorial, review, podcast, gameplay, etc.) float videos to the top.
    // - Log-scaled view count acts as a tiebreaker so unrelated viral clips cannot hijack #1.
    if (results.length > 0) {
      try {
        const statsData = await getJson(VIDEOS_ENDPOINT, {
          part: 'snippet,statistics,contentDetails',
          id: results.map((r) => r.videoId).join(','),
        }, STATS_TIMEOUT_MS);
        const statsItems = Array.isArray(statsData && statsData.items) ? statsData.items : [];
        const counts = new Map();
        const durations = new Map();
        const categories = new Map();
        for (const s of statsItems) {
          if (!s || !isVideoId(s.id)) continue;
          if (s.statistics) counts.set(s.id, Number.parseInt(s.statistics.viewCount, 10) || 0);
          if (s.contentDetails && s.contentDetails.duration) {
            durations.set(s.id, parseDurationSec(s.contentDetails.duration));
          }
          if (s.snippet && typeof s.snippet.categoryId === 'string') {
            categories.set(s.id, s.snippet.categoryId);
          }
        }

        const qLower = query.toLowerCase();
        const qTerms = qLower.split(/\s+/).filter((t) => t.length >= 2);
        const VIDEO_INTENT_RE = /\b(tutorial|review|podcast|interview|vlog|trailer|gameplay|walkthrough|explained|documentary|highlights?|reaction|full match|lecture|news|unboxing|guide|how to|comedy|prank|scene|episode|ep\s*\d+|top\s*\d+|vs\.?|car|cars|racing|race|crash|drift|exhaust|sound check)\b/i;
        const MUSIC_INTENT_RE = /\b(song|audio|lyrics?|official audio|official video|music video|remix|acoustic|cover|album|instrumental|slowed|reverb|lofi|lo-fi|feat\.?|ft\.?|track|music|mv|ost|theme|soundtrack|beat|type beat|prod\.?)\b/i;
        const MUSIC_TITLE_RE = /\b(official audio|official music video|official video|official visualizer|visualizer|lyrics?|lyric video|audio|music video|ft\.?|feat\.?|remix|acoustic|mv)\b/i;
        const OFFICIAL_CHAN_RE = /(- topic$|vevo$|records$|music$|official|t-series|sony music|warner|universal|atlantic|republic|def jam|interscope|columbia|xo|ovo|yg|hybe|jyp|smtown)/i;
        const CLUTTER_ON_MUSIC_RE = /\b(reaction|reacts|review|tutorial|podcast|interview|lesson|how to play|karaoke|1 hour|10 hours|loop|sped up|nightcore|bass boosted|ranking|tier list|explained|breakdown|unboxing)\b/i;

        const explicitVideoIntent = !musicOnly && VIDEO_INTENT_RE.test(qLower);
        const explicitMusicIntent = musicOnly || MUSIC_INTENT_RE.test(qLower);
        const musicCount = results.filter((r) => categories.get(r.videoId) === '10').length;
        const preferMusic = explicitMusicIntent || (!explicitVideoIntent && musicCount >= 2);

        const scored = results.map((r, idx) => {
          const catId = categories.get(r.videoId) || '';
          const vc = counts.has(r.videoId) ? counts.get(r.videoId) : 0;
          const dur = durations.has(r.videoId) ? durations.get(r.videoId) : 0;
          r.viewCount = vc;
          r.durationSec = dur;

          const tLower = r.title.toLowerCase();
          const cLower = r.channel.toLowerCase();
          let score = (results.length - idx) * 2.4; // keep YouTube relevance order meaningful

          // Exact phrase & term coverage
          if (tLower.includes(qLower)) score += 14;
          else if (qTerms.length > 1) {
            const matched = qTerms.filter((t) => tLower.includes(t) || cLower.includes(t)).length;
            score += (matched / qTerms.length) * 10;
          }

          // Log-scaled popularity tiebreaker (prevents unrelated 500M-view clips hijacking #1)
          if (vc > 0) score += Math.log10(vc + 1) * 1.6;

          const isMusicCat = catId === '10';
          const hasMusicTitle = MUSIC_TITLE_RE.test(r.title);
          const hasOfficialChan = OFFICIAL_CHAN_RE.test(cLower);
          const isClutter = CLUTTER_ON_MUSIC_RE.test(r.title);

          if (preferMusic) {
            if (isMusicCat) score += 16;
            if (hasOfficialChan) score += 10;
            if (hasMusicTitle) score += 8;
            if (dur >= 75 && dur <= 480) score += 5; // typical song length (1:15 - 8:00)
            if (dur > 0 && dur < 55) score -= 12; // likely a Short
            if (dur > 1800 && !/\b(album|mix|playlist|concert|live)\b/i.test(qLower)) score -= 10;
            if (isClutter && !VIDEO_INTENT_RE.test(qLower)) score -= 14;
          } else {
            // Video/non-music intent: favor actual videos matching query over unrelated audio tracks
            if (!isMusicCat) score += 12;
            if (/- topic$/i.test(cLower) && !MUSIC_INTENT_RE.test(qLower)) score -= 12;
            if (isClutter && VIDEO_INTENT_RE.test(qLower)) score += 6;
          }

          return { r, score, idx };
        });

        scored.sort((a, b) => (b.score - a.score) || (b.r.viewCount - a.r.viewCount) || (a.idx - b.idx));
        results.splice(0, results.length, ...scored.map((s) => s.r));
      } catch {
        // Keep relevance order if stats lookup fails.
      }
    }

    cacheSet(cacheId, results);
    return results;
    })();

    inFlight.set(cacheId, work);
    try {
      return (await work).slice();
    } finally {
      inFlight.delete(cacheId);
    }
  }

  // Fetches public title/author via YouTube oEmbed (uses zero Data API quota).
  // Only called with a strictly validated 11-char videoId.
  async function lookupOEmbed(videoId) {
    if (!isVideoId(videoId)) throw new YouTubeError('invalid_id');
    const url = new URL(OEMBED_ENDPOINT);
    url.searchParams.set('url', `https://www.youtube.com/watch?v=${videoId}`);
    url.searchParams.set('format', 'json');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), STATS_TIMEOUT_MS);
    try {
      const response = await fetchImpl(url.toString(), {
        redirect: 'error',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (!response || !response.ok) return null;
      const text = await response.text();
      if (typeof text !== 'string' || text.length > 20000) return null;
      const parsed = JSON.parse(text);
      const title = cleanText(parsed && parsed.title, TITLE_MAX);
      if (!title) return null;
      return { videoId, title, verified: false };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  // Checks a validated video ID before it is queued.
  // Caches verified lookups to save API quota. When oembedFallback is enabled
  // and the API key is missing or hits quota (403/429), falls back to oEmbed.
  async function lookup(videoId) {
    if (!isVideoId(videoId)) throw new YouTubeError('invalid_id');
    if (!enabled) {
      if (oembedFallback) {
        const hit = cacheGet(`lookup:oe:${videoId}`);
        if (hit) return { ...hit };
        const oe = await lookupOEmbed(videoId);
        if (oe) {
          cacheSet(`lookup:oe:${videoId}`, oe);
          return { ...oe };
        }
      }
      return { videoId, title: 'YouTube video', verified: false };
    }

    const cacheId = `lookup:${videoId}`;
    const hit = cacheGet(cacheId);
    if (hit) return { ...hit };

    try {
      const data = await getJson(VIDEOS_ENDPOINT, { part: 'snippet,status', id: videoId });
      const item = Array.isArray(data && data.items) ? data.items[0] : undefined;
      if (!item) throw new YouTubeError('not_found');
      if (!item.status || item.status.embeddable !== true) {
        throw new YouTubeError('not_embeddable');
      }
      const title = cleanText(item.snippet && item.snippet.title, TITLE_MAX) || 'Untitled video';
      const result = { videoId, title, verified: true };
      cacheSet(cacheId, result);
      return { ...result };
    } catch (err) {
      const isQuota = err instanceof YouTubeError
        && err.code === 'upstream'
        && (err.status === 403 || err.status === 429 || QUOTA_REASONS.has(err.reason));
      if (oembedFallback && isQuota) {
        const oe = await lookupOEmbed(videoId);
        if (oe) {
          cacheSet(`lookup:oe:${videoId}`, oe);
          return { ...oe };
        }
      }
      throw err;
    }
  }

  async function fetchPlaylist(playlistId, maxItems = 25) {
    if (typeof playlistId !== 'string' || !PLAYLIST_ID_RE.test(playlistId)) {
      throw new YouTubeError('invalid_id');
    }
    if (!enabled) throw new YouTubeError('disabled');
    const limit = Math.max(1, Math.min(50, Math.trunc(Number(maxItems) || 25)));
    const data = await getJson(PLAYLIST_ITEMS_ENDPOINT, {
      part: 'snippet',
      playlistId,
      maxResults: String(limit),
    });
    const raw = Array.isArray(data && data.items) ? data.items : [];
    const items = [];
    const seen = new Set();
    for (const entry of raw) {
      const sn = entry && entry.snippet;
      const vid = sn && sn.resourceId && sn.resourceId.videoId;
      if (!isVideoId(vid) || seen.has(vid)) continue;
      const title = cleanText(sn.title, TITLE_MAX) || 'Untitled video';
      if (title === 'Deleted video' || title === 'Private video') continue;
      seen.add(vid);
      items.push({ videoId: vid, title });
    }
    return items;
  }

  return { enabled, parseVideoLink, parsePlaylistLink, parseDirectMediaLink, fetchPlaylist, search, lookup, lookupOEmbed };
}

const crypto = require('node:crypto');

function parsePlaylistLink(input) {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (!text || text.length > MAX_INPUT) return null;
  let url;
  try { url = new URL(text); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  if (!ALLOWED_HOSTS.has(url.hostname)) return null;
  const list = url.searchParams.get('list');
  return list && PLAYLIST_ID_RE.test(list) ? list : null;
}

function parseDirectMediaLink(input) {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (!text || text.length > 400) return null;
  let url;
  try { url = new URL(text); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return null;
  if (PRIVATE_HOST_RE.test(url.hostname)) return null;
  const hash = crypto.createHash('sha256').update(url.href).digest('base64url').slice(0, 16);
  if ((url.hostname === 'soundcloud.com' || url.hostname === 'www.soundcloud.com') && SOUNDCLOUD_PATH_RE.test(url.pathname)) {
    const parts = url.pathname.split('/').filter(Boolean);
    const title = cleanText(parts[1].replace(/[-_]+/g, ' '), TITLE_MAX) || 'SoundCloud track';
    return { source: 'soundcloud', mediaId: `sc:${hash}`, url: url.href, title };
  }
  if (AUDIO_EXT_RE.test(url.pathname + url.search)) {
    const base = url.pathname.split('/').pop() || 'Audio track';
    const clean = cleanText(decodeURIComponent(base).replace(/\.[a-z0-9]+$/i, '').replace(/[-_]+/g, ' '), TITLE_MAX) || 'Audio track';
    return { source: 'audio', mediaId: `audio:${hash}`, url: url.href, title: clean };
  }
  return null;
}

module.exports = {
  createYouTubeService,
  parseVideoLink,
  parsePlaylistLink,
  parseDirectMediaLink,
  buildEmbedUrl,
  isVideoId,
  YouTubeError,
  EMBED_ORIGIN,
  SEARCH_ENDPOINT,
  VIDEOS_ENDPOINT,
  PLAYLIST_ITEMS_ENDPOINT,
  OEMBED_ENDPOINT,
};