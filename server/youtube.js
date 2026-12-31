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
const FETCH_TIMEOUT_MS = 5000;
const STATS_TIMEOUT_MS = 2000;
const MAX_RESPONSE_CHARS = 200000;
const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // unverified against YouTube policy
const CACHE_MAX_ENTRIES = 1000;
const CONTROL_CHARS_RE = /[\u0000-\u001F\u007F-\u009F\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

class YouTubeError extends Error {
  constructor(code) {
    super(code);
    this.name = 'YouTubeError';
    this.code = code;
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

function createYouTubeService({ apiKey = '', fetchImpl = globalThis.fetch, now = Date.now } = {}) {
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
    if (endpoint !== SEARCH_ENDPOINT && endpoint !== VIDEOS_ENDPOINT) {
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
      if (!response || !response.ok) throw new YouTubeError('upstream');
      const text = await response.text();
      if (typeof text !== 'string' || text.length > MAX_RESPONSE_CHARS) {
        throw new YouTubeError('upstream');
      }
      return JSON.parse(text);
    } catch {
      throw new YouTubeError('upstream');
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

    // Fetch view counts in a single cheap batch (1 quota unit) and sort popular results first.
    if (results.length > 0) {
      try {
        const statsData = await getJson(VIDEOS_ENDPOINT, {
          part: 'statistics,contentDetails',
          id: results.map((r) => r.videoId).join(','),
        }, STATS_TIMEOUT_MS);
        const statsItems = Array.isArray(statsData && statsData.items) ? statsData.items : [];
        const counts = new Map();
        const durations = new Map();
        for (const s of statsItems) {
          if (!s || !isVideoId(s.id)) continue;
          if (s.statistics) counts.set(s.id, Number.parseInt(s.statistics.viewCount, 10) || 0);
          if (s.contentDetails && s.contentDetails.duration) {
            durations.set(s.id, parseDurationSec(s.contentDetails.duration));
          }
        }
        for (const r of results) {
          if (counts.has(r.videoId)) r.viewCount = counts.get(r.videoId);
          if (durations.has(r.videoId)) r.durationSec = durations.get(r.videoId);
        }
        results.sort((a, b) => b.viewCount - a.viewCount);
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

  // Checks a validated video ID before it is queued.
  // Without an API key, no network call is made and the video is marked unverified.
  async function lookup(videoId) {
    if (!isVideoId(videoId)) throw new YouTubeError('invalid_id');
    if (!enabled) return { videoId, title: 'YouTube video', verified: false };

    const data = await getJson(VIDEOS_ENDPOINT, { part: 'snippet,status', id: videoId });
    const item = Array.isArray(data && data.items) ? data.items[0] : undefined;
    if (!item) throw new YouTubeError('not_found');
    if (!item.status || item.status.embeddable !== true) {
      throw new YouTubeError('not_embeddable');
    }
    const title = cleanText(item.snippet && item.snippet.title, TITLE_MAX) || 'Untitled video';
    return { videoId, title, verified: true };
  }

  return { enabled, parseVideoLink, search, lookup };
}

module.exports = {
  createYouTubeService,
  parseVideoLink,
  buildEmbedUrl,
  isVideoId,
  YouTubeError,
  EMBED_ORIGIN,
  SEARCH_ENDPOINT,
  VIDEOS_ENDPOINT,
};