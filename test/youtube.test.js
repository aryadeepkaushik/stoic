'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const {
  createYouTubeService,
  parseVideoLink,
  buildEmbedUrl,
  isVideoId,
  YouTubeError,
  EMBED_ORIGIN,
  SEARCH_ENDPOINT,
  VIDEOS_ENDPOINT,
} = require('../server/youtube');

const ID = 'dQw4w9WgXcQ';

function jsonResponse(body, { ok = true } = {}) {
  return { ok, status: ok ? 200 : 500, text: async () => JSON.stringify(body) };
}

// Records every fetch call, then answers with the handler's result.
function recordingFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    return handler(String(url), options);
  };
  return { calls, fetchImpl };
}

test('accepts watch, short, live, embed, and youtu.be links, plus bare IDs', () => {
  const inputs = [
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}&t=42`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube.com/live/${ID}`,
    ID,
    `  ${ID}  `,
  ];
  for (const input of inputs) {
    assert.equal(parseVideoLink(input), ID, input);
  }
  assert.equal(isVideoId(ID), true);
  assert.equal(isVideoId('short'), false);
});

test('rejects unsafe schemes, lookalike hosts, credentials, ports, and non-video pages', () => {
  const inputs = [
    `http://www.youtube.com/watch?v=${ID}`,
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    `ftp://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com.evil.example/watch?v=${ID}`,
    `https://evil.example/?https://www.youtube.com/watch?v=${ID}`,
    `https://www.youtube.com.attacker.test/watch?v=${ID}`,
    `https://user:pass@www.youtube.com/watch?v=${ID}`,
    `https://www.youtube.com:8443/watch?v=${ID}`,
    'https://www.youtube.com/results?search_query=test',
    'https://www.youtube.com/watch?v=too-short',
    'https://www.youtube.com/watch',
    'https://youtu.be/',
    `www.youtube.com/watch?v=${ID}`,
    'not a link',
    '',
    `https://www.youtube.com/watch?v=${'a'.repeat(301)}`,
  ];
  for (const input of inputs) {
    assert.equal(parseVideoLink(input), null, input);
  }
  for (const value of [null, undefined, 42, {}]) {
    assert.equal(parseVideoLink(value), null, String(value));
  }
});

test('builds embed URLs only from validated video IDs', () => {
  assert.equal(buildEmbedUrl(ID), `${EMBED_ORIGIN}/embed/${ID}?playsinline=1&rel=0`);

  const bad = ['../../etc', '<script>', 'short', 'dQw4w9WgXcQ/extra', 'dQw4w9WgXcQ?x=1', undefined, null, 12345678901];
  for (const value of bad) {
    assert.throws(
      () => buildEmbedUrl(value),
      (err) => err instanceof YouTubeError && err.code === 'invalid_id',
      String(value),
    );
  }
});

test('lookup calls only the YouTube API, never the submitted link', async () => {
  const { calls, fetchImpl } = recordingFetch(() =>
    jsonResponse({ items: [{ snippet: { title: 'Hello' }, status: { embeddable: true } }] }),
  );
  const yt = createYouTubeService({ apiKey: 'test-key', fetchImpl });

  const info = await yt.lookup(ID);
  assert.deepEqual(info, { videoId: ID, title: 'Hello', verified: true });

  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, VIDEOS_ENDPOINT);
  assert.equal(url.searchParams.get('id'), ID);
  assert.equal(calls[0].options.redirect, 'error');

  await assert.rejects(yt.lookup('not-valid'), { code: 'invalid_id' });
});

test('lookup refuses videos that are not embeddable or do not exist', async () => {
  const missing = createYouTubeService({
    apiKey: 'k',
    fetchImpl: recordingFetch(() => jsonResponse({ items: [] })).fetchImpl,
  });
  await assert.rejects(missing.lookup(ID), { code: 'not_found' });

  const blocked = createYouTubeService({
    apiKey: 'k',
    fetchImpl: recordingFetch(() =>
      jsonResponse({ items: [{ snippet: { title: 'x' }, status: { embeddable: false } }] }),
    ).fetchImpl,
  });
  await assert.rejects(blocked.lookup(ID), { code: 'not_embeddable' });
});

test('without an API key, lookup makes no network call and marks the video unverified', async () => {
  const { calls, fetchImpl } = recordingFetch(() => jsonResponse({}));
  const yt = createYouTubeService({ apiKey: '', fetchImpl });

  assert.equal(yt.enabled, false);
  assert.deepEqual(await yt.lookup(ID), { videoId: ID, title: 'YouTube video', verified: false });
  assert.equal(calls.length, 0);
});

test('upstream failures become a plain error that never contains the API key', async () => {
  const secret = 'SECRET-KEY-VALUE-123';

  const throwing = createYouTubeService({
    apiKey: secret,
    fetchImpl: async () => {
      throw new Error(`request failed for key ${secret}`);
    },
  });
  await assert.rejects(throwing.lookup(ID), (err) => {
    assert.equal(err.code, 'upstream');
    assert.equal(err.message.includes(secret), false);
    return true;
  });

  const failing = createYouTubeService({
    apiKey: secret,
    fetchImpl: recordingFetch(() => jsonResponse({ error: 'nope' }, { ok: false })).fetchImpl,
  });
  await assert.rejects(failing.lookup(ID), { code: 'upstream' });
});

test('search drops malformed items, keeps markup as plain text, and serves repeats from cache', async () => {
  const markup = '<img src=x onerror=alert(1)>';
  const { calls, fetchImpl } = recordingFetch(() =>
    jsonResponse({
      items: [
        { id: { videoId: ID }, snippet: { title: markup, channelTitle: '<b>Chan</b>' } },
        { id: { videoId: 'short' }, snippet: { title: 'bad id' } },
        { id: {}, snippet: { title: 'no id' } },
        { snippet: { title: 'no id object' } },
        null,
      ],
    }),
  );
  const yt = createYouTubeService({ apiKey: 'k', fetchImpl });

  const first = await yt.search('Lofi Music');
  assert.deepEqual(first, [{ videoId: ID, title: markup, channel: '<b>Chan</b>', durationSec: 0, viewCount: 0 }]);

  const made = calls.length; // search plus the details lookup
  await yt.search('lofi music');
  assert.equal(calls.length, made);

  const url = new URL(calls[0].url);
  assert.equal(url.origin + url.pathname, SEARCH_ENDPOINT);
  assert.equal(url.searchParams.get('type'), 'video');
  assert.equal(url.searchParams.get('videoEmbeddable'), 'true');
});

test('search requires an API key and at least two characters', async () => {
  const off = createYouTubeService({
    apiKey: '',
    fetchImpl: recordingFetch(() => jsonResponse({})).fetchImpl,
  });
  await assert.rejects(off.search('lofi'), { code: 'disabled' });

  const on = createYouTubeService({
    apiKey: 'k',
    fetchImpl: recordingFetch(() => jsonResponse({})).fetchImpl,
  });
  await assert.rejects(on.search('a'), { code: 'query' });
  await assert.rejects(on.search('   '), { code: 'query' });
});

test('fetchPlaylist is allowed by getJson allowlist and filters private/deleted items', async () => {
  const { calls, fetchImpl } = recordingFetch(() =>
    jsonResponse({
      items: [
        { snippet: { title: 'Track One', resourceId: { videoId: ID } } },
        { snippet: { title: 'Deleted video', resourceId: { videoId: 'aaaaaaaaaaa' } } },
        { snippet: { title: 'Private video', resourceId: { videoId: 'bbbbbbbbbbb' } } },
        { snippet: { title: 'Duplicate', resourceId: { videoId: ID } } },
      ],
    }),
  );
  const yt = createYouTubeService({ apiKey: 'test-key', fetchImpl });
  const items = await yt.fetchPlaylist('PL1234567890abcdef');
  assert.deepEqual(items, [{ videoId: ID, title: 'Track One' }]);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].url.startsWith('https://www.googleapis.com/youtube/v3/playlistItems?'));
});

test('oembedFallback recovers title on quotaExceeded without leaking API key', async () => {
  const secret = 'SECRET-QUOTA-KEY';
  const { calls, fetchImpl } = recordingFetch((url) => {
    if (url.includes('googleapis.com')) {
      return {
        ok: false,
        status: 403,
        text: async () => JSON.stringify({
          error: { message: `quota exceeded for ${secret}`, errors: [{ reason: 'quotaExceeded' }] },
        }),
      };
    }
    if (url.includes('youtube.com/oembed')) {
      return jsonResponse({ title: 'Recovered Track Title' });
    }
    throw new Error(`unexpected url: ${url}`);
  });
  const yt = createYouTubeService({ apiKey: secret, fetchImpl, oembedFallback: true });
  const info = await yt.lookup(ID);
  assert.deepEqual(info, { videoId: ID, title: 'Recovered Track Title', verified: false });
  assert.equal(calls.length, 2);
});
