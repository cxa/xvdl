import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

const injectedSource = await readFile(new URL("../extension/injected.js", import.meta.url), "utf8");
const outerTweetId = "2095691052720255179";
const quotedTweetId = "2095318278654804133";
const videoUrl = "https://video.twimg.com/ext_tw_video/example/10368k/example.mp4";

test("resolves video attached directly to the requested tweet", async () => {
  const tweet = makeVideoTweet(quotedTweetId);
  const probe = createProbe(new Map([[quotedTweetId, tweetResult(tweet)]]));

  const message = await probe(quotedTweetId);

  assert.equal(message.type, "media-items");
  assert.equal(message.items[0].tweetId, quotedTweetId);
  assert.equal(message.items[0].variants[0].url, videoUrl);
});

test("resolves the video when the requested tweet quotes a video tweet", async () => {
  const quotedTweet = makeVideoTweet(quotedTweetId);
  const outerTweet = {
    rest_id: outerTweetId,
    legacy: {
      id_str: outerTweetId,
      full_text: "Quote post"
    },
    quoted_status_result: {
      result: quotedTweet
    }
  };
  const probe = createProbe(new Map([[outerTweetId, tweetResult(outerTweet)]]));

  const message = await probe(outerTweetId);

  assert.equal(message.type, "media-items");
  assert.ok(message.items.some((item) => item.tweetId === outerTweetId));
  assert.ok(message.items.some((item) => item.variants[0].url === videoUrl));
});

function makeVideoTweet(tweetId) {
  return {
    rest_id: tweetId,
    legacy: {
      id_str: tweetId,
      full_text: "Video post",
      extended_entities: {
        media: [
          {
            expanded_url: `https://x.com/example/status/${tweetId}/video/1`,
            video_info: {
              variants: [
                {
                  bitrate: 10_368_000,
                  content_type: "video/mp4",
                  url: videoUrl
                }
              ]
            }
          }
        ]
      }
    }
  };
}

function tweetResult(result) {
  return {
    data: {
      tweetResult: {
        result
      }
    }
  };
}

function createProbe(responses) {
  const listeners = new Map();
  let receiveMessage;
  const window = {
    fetch: async (url) => {
      const variables = JSON.parse(new URL(url, "https://x.com").searchParams.get("variables"));
      return new Response(JSON.stringify(responses.get(variables.tweetId)), {
        headers: { "content-type": "application/json" },
        status: 200
      });
    },
    addEventListener: (type, listener) => listeners.set(type, listener),
    postMessage: (message) => receiveMessage?.(message)
  };

  class MockXmlHttpRequest {
    addEventListener() {}
    open() {}
    send() {}
  }

  vm.runInNewContext(injectedSource, {
    document: {
      cookie: "ct0=test",
      documentElement: { lang: "en" },
      scripts: []
    },
    PerformanceObserver: undefined,
    Response,
    URL,
    URLSearchParams,
    window,
    XMLHttpRequest: MockXmlHttpRequest
  });

  return (tweetId) => new Promise((resolve) => {
    receiveMessage = resolve;
    listeners.get("message")({
      data: {
        source: "xvdl-content",
        tweetId,
        type: "resolve-tweet-media"
      },
      source: window
    });
  });
}

test("keeps both videos from the reported tweet separate despite identical expanded URLs", async () => {
  const fixture = JSON.parse(await readFile(new URL("fixtures/multi-video-tweet.json", import.meta.url), "utf8"));
  const probe = createProbe(new Map([[fixture.id_str, tweetResult(fixture)]]));
  const message = await probe(fixture.id_str);

  assert.equal(message.type, "media-items");
  assert.equal(message.items.length, 2);
  assert.deepEqual(Array.from(message.items, (item) => item.mediaIndex), [1, 2]);
  assert.equal(new Set(message.items.map((item) => item.mediaId)).size, 2);
  for (const [index, item] of message.items.entries()) {
    assert.equal(item.poster, fixture.mediaDetails[index].media_url_https);
    assert.deepEqual(Array.from(item.variants, (variant) => variant.url), fixture.mediaDetails[index].video_info.variants.map((variant) => variant.url));
  }
});

test("attachment indices include photos and duplicated entities do not duplicate videos", async () => {
  const tweet = makeVideoTweet(quotedTweetId);
  const video = tweet.legacy.extended_entities.media[0];
  video.id_str = "2095318278654804000";
  video.media_url_https = "https://pbs.twimg.com/ext_tw_video_thumb/2095318278654804000/img/video.jpg";
  const photo = { type: "photo", media_url_https: "https://pbs.twimg.com/media/photo.jpg" };
  tweet.legacy.extended_entities.media = [photo, video];
  tweet.legacy.entities = { media: [photo, video] };
  const message = await createProbe(new Map([[quotedTweetId, tweetResult(tweet)]]))(quotedTweetId);
  assert.equal(message.items.length, 1);
  assert.equal(message.items[0].mediaIndex, 2);
});

test("quoted multi-video fallback preserves media identity and attachment order", async () => {
  const fixture = JSON.parse(await readFile(new URL("fixtures/multi-video-tweet.json", import.meta.url), "utf8"));
  const tweet = { rest_id: outerTweetId, legacy: { id_str: outerTweetId, full_text: "Quote" }, quoted_status_result: { result: fixture } };
  const message = await createProbe(new Map([[outerTweetId, tweetResult(tweet)]]))(outerTweetId);
  assert.equal(message.items.length, 2);
  assert.ok(message.items.every((item) => item.tweetId === outerTweetId));
  assert.deepEqual(Array.from(message.items, (item) => item.mediaIndex), [1, 2]);
});

test("a direct video does not hide the quoted tweet's separate video", async () => {
  const direct = makeVideoTweet(outerTweetId);
  const quoted = makeVideoTweet(quotedTweetId);
  quoted.legacy.extended_entities.media[0].video_info.variants[0].url = "https://video.twimg.com/ext_tw_video/quoted/vid/720x720/quoted.mp4";
  direct.quoted_status_result = { result: quoted };
  const message = await createProbe(new Map([[outerTweetId, tweetResult(direct)]]))(outerTweetId);
  assert.equal(message.items.length, 2);
  assert.deepEqual(Array.from(message.items, (item) => item.sourceTweetId), [outerTweetId, quotedTweetId]);
  assert.deepEqual(Array.from(message.items, (item) => item.tweetId), [outerTweetId, quotedTweetId]);
});

test("extended attachments take precedence over a partial entities list", async () => {
  const tweet = makeVideoTweet(quotedTweetId);
  const media = tweet.legacy.extended_entities.media[0];
  const photo = { type: "photo", media_url_https: "https://pbs.twimg.com/media/photo.jpg" };
  tweet.legacy = { ...tweet.legacy, entities: { media: [media] }, extended_entities: { media: [photo, media] } };
  const message = await createProbe(new Map([[quotedTweetId, tweetResult(tweet)]]))(quotedTweetId);
  assert.equal(message.items.length, 1);
  assert.equal(message.items[0].mediaIndex, 2);
});
