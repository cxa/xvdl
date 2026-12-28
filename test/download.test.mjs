import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import test from "node:test";
import vm from "node:vm";

const backgroundSource = await readFile(new URL("../extension/background.js", import.meta.url), "utf8");
const contentSource = await readFile(new URL("../extension/content.js", import.meta.url), "utf8");

test("an unavailable background reports no download started instead of unknown status", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const page = createPage({ backgroundUnavailable: true });
  await page.click();
  assert.equal(page.nativeCalls, 0);
  assert.equal(page.downloadMessages, 0, "do not submit a download before the background acknowledges readiness");
  assert.equal(page.toast().dataset.xvdlState, "error");
  assert.match(page.toast().textContent, /reopen/i);
  assert.match(page.toast().textContent, /No download was started/);
  assert.equal(page.openPorts, 0);
});

test("a background that never acknowledges readiness times out without submitting a download", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const page = createPage({ backgroundUnresponsive: true });
  const pending = page.click();
  t.mock.timers.tick(5000);
  await pending;
  assert.equal(page.nativeCalls, 0);
  assert.equal(page.downloadMessages, 0);
  assert.equal(page.toast().dataset.xvdlState, "error");
  assert.match(page.toast().textContent, /No download was started/);
  assert.equal(page.openPorts, 0);
  const sent = page.portMessages;
  t.mock.timers.tick(60_000);
  assert.equal(page.portMessages, sent, "stop connection traffic after readiness times out");
});

test("readiness replies submit once and cannot submit after the connection times out", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const page = createPage({ manualReady: true });
  const pending = page.click();
  assert.equal(page.nativeCalls, 0);
  page.ready();
  page.ready();
  assert.equal(page.nativeCalls, 1);
  assert.equal(page.downloadMessages, 1);
  assert.equal(page.toast(), undefined);
  page.complete({ ok: true, path: "/Downloads/video.mp4" });
  await pending;
  assert.equal(page.toast().dataset.xvdlState, "done");

  const late = createPage({ manualReady: true });
  const timedOut = late.click();
  t.mock.timers.tick(5000);
  await timedOut;
  late.ready();
  assert.equal(late.nativeCalls, 0);
  assert.equal(late.downloadMessages, 0);
  assert.equal(late.toast().dataset.xvdlState, "error");
});

test("long downloads keep their reply channel alive and report the actual result", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const page = createPage();
  const pending = page.click();

  // Model WebKit's 30-second background unload and 2-minute idle-port limit.
  for (let elapsed = 0; elapsed < 300_000; elapsed += 15_000) {
    t.mock.timers.tick(15_000);
    if ((elapsed + 15_000) % 30_000 === 0) page.unloadIdleBackground();
    await setImmediate();
    assert.equal(page.toast(), undefined, "a pending download must not report failure or success");
  }

  await page.click();
  assert.equal(page.nativeCalls, 1, "clicking a busy button must not download again");
  page.complete({ ok: true, path: "/Downloads/long-video.mp4" });
  await pending;
  assert.equal(page.toast().dataset.xvdlState, "done");
  assert.equal(page.toast().textContent, "Saved to: /Downloads/long-video.mp4");
  assert.equal(page.openPorts, 0);
  assert.equal(page.button.classList.contains("xvdl-download-button--busy"), false);
  const sent = page.portMessages;
  t.mock.timers.tick(60_000);
  assert.equal(page.portMessages, sent, "stop keepalive traffic when the download ends");
});

test("only an explicit native failure is shown as a download failure", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  for (const outcome of ["failure", "empty", "native-disconnect", "port-disconnect"]) {
    const page = createPage();
    const pending = page.click();
    if (outcome === "failure") page.complete({ ok: false, error: "Video request failed with HTTP 403." });
    if (outcome === "empty") page.complete(undefined);
    if (outcome === "native-disconnect") page.reject(new Error("Native connection closed."));
    if (outcome === "port-disconnect") page.disconnect();
    await pending;

    const toast = page.toast();
    if (outcome === "failure") {
      assert.equal(toast.dataset.xvdlState, "error");
      assert.match(toast.textContent, /Download failed: Video request failed with HTTP 403/);
    } else {
      assert.equal(toast.dataset.xvdlState, "unknown", outcome);
      assert.match(toast.textContent, /check Downloads/i);
      assert.doesNotMatch(toast.textContent, /Download failed|Saved to:/);
    }
    assert.equal(page.openPorts, 0);
    const sent = page.portMessages;
    t.mock.timers.tick(60_000);
    assert.equal(page.portMessages, sent);
  }
});

test("update prompts wait for downloads and their result, then open the updater or dismiss", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"], now: Date.UTC(2026, 8, 7) });
  const page = createPage({ updateVersion: "260907.1" });
  const download = page.click();
  page.showUpdate();
  await setImmediate();
  assert.equal(page.prompt(), undefined);
  assert.equal(page.updateChecks, 0);

  page.complete({ ok: true, path: "/Downloads/video.mp4" });
  await download;
  assert.equal(page.updateChecks, 0, "let the download result remain visible");
  t.mock.timers.tick(3600);
  await setImmediate();
  assert.equal(page.prompt().children[0].textContent, "XVDL 260907.1 is available.");

  const second = page.click();
  assert.equal(page.prompt(), undefined, "hide an existing update prompt when downloading");
  page.complete({ ok: true, path: "/Downloads/video-2.mp4" });
  await second;
  t.mock.timers.tick(3600);
  await setImmediate();
  assert.ok(page.prompt());
  assert.equal(page.updateChecks, 1);
  page.openUpdateResult = { ok: false };
  await page.prompt().children[1].click();
  assert.match(page.prompt().children[0].textContent, /Open XVDL from Applications/);
  assert.equal(page.prompt().children[1].disabled, false);
  page.openUpdateResult = { ok: true };
  await page.prompt().children[1].click();
  page.showUpdate();
  assert.equal(page.prompt(), undefined);
  assert.equal(page.openUpdateCalls, 2);

  const later = createPage({ updateVersion: "260907.1" });
  later.showUpdate();
  await setImmediate();
  await later.prompt().children[2].click();
  later.showUpdate();
  assert.equal(later.prompt(), undefined);
  assert.equal(later.openUpdateCalls, 0);
  t.mock.timers.tick(86_400_000);
  later.showUpdate();
  await setImmediate();
  assert.ok(later.prompt(), "a long-lived tab can remind again the next day");
  assert.equal(later.updateChecks, 2);
});

function createPage({ updateVersion = "", backgroundUnavailable = false, backgroundUnresponsive = false, manualReady = false } = {}) {
  let complete, reject, nativeCalls = 0, portMessages = 0, lastActivity = Date.now();
  let downloadMessages = 0;
  let ready;
  const downloads = [];
  let updateChecks = 0, openUpdateCalls = 0, openUpdateResult = { ok: true };
  const storage = {};
  const connections = new Set();
  const pendingReplies = new Set();
  const onMessage = event(), onConnect = event();
  vm.runInNewContext(backgroundSource, {
    Date,
    browser: { storage: { local: {
      get: async () => storage,
      set: async (value) => Object.assign(storage, value)
    } }, runtime: {
      onMessage, onConnect,
      getManifest: () => ({ version: "260907.0" }),
      sendNativeMessage: async (app, message) => {
        if (message.type === "check-update") { updateChecks++; return { ok: true, version: updateVersion }; }
        if (message.type === "open-update") { openUpdateCalls++; return openUpdateResult; }
        nativeCalls++;
        downloads.push(message);
        return new Promise((resolve, fail) => { complete = resolve; reject = fail; });
      }
    } }
  });
  const runtime = {
    getURL: (path) => path,
    sendMessage: (message) => new Promise((resolve) => {
      pendingReplies.add(resolve);
      onMessage.fire(message, {}, resolve);
    }),
    connect: ({ name }) => {
      const client = { name, onMessage: event(), onDisconnect: event() };
      const server = { name, onMessage: event(), onDisconnect: event() };
      let closed = false;
      client.disconnect = server.disconnect = () => {
        if (closed) return;
        closed = true;
        connections.delete(client);
        server.onDisconnect.fire();
        client.onDisconnect.fire();
      };
      for (const [from, to] of [[client, server], [server, client]]) {
        from.postMessage = (message) => {
          assert.equal(closed, false, "must not send on a closed port");
          lastActivity = Date.now();
          portMessages++;
          if (from === client && message.type === "xvdl-download") downloadMessages++;
          if (backgroundUnavailable || backgroundUnresponsive) return;
          if (manualReady && message.type === "xvdl-ready") {
            ready = () => to.onMessage.fire(message);
            return;
          }
          to.onMessage.fire(message);
        };
      }
      connections.add(client);
      if (backgroundUnavailable) queueMicrotask(() => client.disconnect());
      else if (!backgroundUnresponsive) onConnect.fire(server);
      return client;
    }
  };
  const host = new Element();
  host.video = new VideoElement();
  host.video.parentElement = host;
  host.video.poster = "https://pbs.twimg.com/ext_tw_video_thumb/example/img/video.jpg";
  const location = { href: "https://x.com/example/status/2096755738123338145", origin: "https://x.com" };
  const window = { addEventListener() {}, postMessage: () => {}, setTimeout, clearTimeout, setInterval, clearInterval, innerHeight: 900 };
  vm.runInNewContext(contentSource.replace(/\}\)\(\);\s*$/, "window.check = { onDownloadClick, mediaByTweetId, maybeShowUpdate, handlePageMessage, requestTweetMedia, selectMediaForHost, enhanceArticle, enhanceStandaloneVideoPlayers, enhanceVideoThumbnail }; })();"), {
    browser: { runtime }, window, HTMLElement: Element, Date,
    HTMLVideoElement: VideoElement, URL, location, requestAnimationFrame() {},
    console: { warn() {} },
    document: {
      readyState: "loading", addEventListener() {},
      visibilityState: updateVersion ? "visible" : "hidden",
      querySelector: () => host.children.find((child) => child.classList.contains("xvdl-toast--visible")),
      querySelectorAll(selector) {
        if (selector === "video") return host.querySelectorAll("video");
        if (selector === '[data-testid="videoPlayer"], video') return [host.player, host.video].filter(Boolean);
        return [host];
      },
      createElement: () => new Element(),
      head: { appendChild() {} }
    }
  });
  const button = new Element();
  button.parentElement = host;
  button.dataset.tweetId = "2096755738123338145";
  window.check.mediaByTweetId.set(button.dataset.tweetId, [{
    tweetId: button.dataset.tweetId,
    mediaId: "example",
    mediaIndex: 1,
    poster: host.video.poster,
    variants: [{ url: "https://video.twimg.com/example.mp4", contentType: "video/mp4" }]
  }]);
  return {
    button,
    host, location, downloads,
    check: window.check,
    receiveMedia: (items) => window.check.handlePageMessage({ source: window, data: { source: "xvdl-page", type: "media-items", items } }),
    click: () => window.check.onDownloadClick({ currentTarget: button, preventDefault() {}, stopPropagation() {} }),
    ready: () => ready(),
    complete: (response) => complete(response),
    reject: (error) => reject(error),
    disconnect: () => { for (const port of connections) port.disconnect(); },
    toast: () => host.children.find((child) => child.classList.contains("xvdl-toast")),
    prompt: () => host.children.find((child) => child.classList.contains("xvdl-update-prompt")),
    showUpdate: () => window.check.maybeShowUpdate(),
    set openUpdateResult(value) { openUpdateResult = value; },
    get updateChecks() { return updateChecks; },
    get openUpdateCalls() { return openUpdateCalls; },
    get nativeCalls() { return nativeCalls; },
    get downloadMessages() { return downloadMessages; },
    get portMessages() { return portMessages; },
    get openPorts() { return connections.size; },
    unloadIdleBackground() {
      if (connections.size && Date.now() - lastActivity < 120_000) return;
      for (const reply of pendingReplies) reply(undefined);
      for (const port of connections) port.disconnect();
    }
  };
}

function event() {
  const listeners = new Set();
  return {
    addListener: (listener) => listeners.add(listener),
    removeListener: (listener) => listeners.delete(listener),
    fire: (...args) => { for (const listener of listeners) listener(...args); }
  };
}

class Element {
  dataset = {};
  children = [];
  className = "";
  classes = new Set();
  listeners = {};
  classList = {
    add: (...names) => names.forEach((name) => this.classes.add(name)),
    remove: (...names) => names.forEach((name) => this.classes.delete(name)),
    contains: (name) => this.classes.has(name) || this.className.split(" ").includes(name),
    toggle: (name, force) => { if (force) this.classes.add(name); else this.classes.delete(name); }
  };
  closest(selector) {
    if (selector === "article") return this.article || this.parentElement?.closest(selector) || null;
    if (selector === '[data-testid="videoPlayer"]') return this.player || this.parentElement?.closest(selector) || null;
    if (selector === 'a[href*="/status/"]') return this.href ? this : this.parentElement?.closest(selector) || null;
    return null;
  }
  querySelector(selector) {
    if (selector === "video") return this.video || null;
    if (selector.includes(".xvdl-download-button")) return this.children.find((child) => child.classList.contains("xvdl-download-button")) || null;
    if (selector === "time") return null;
    return null;
  }
  querySelectorAll(selector) {
    if (selector === "video") return this.videos || (this.video ? [this.video] : []);
    if (selector === 'a[href*="/status/"]') return this.links || [];
    if (selector === "img") return this.images || [];
    if (selector === ".xvdl-download-button") return (this.hosts || []).flatMap((host) => host.children.filter((child) => child.classList.contains("xvdl-download-button")));
    if (selector.includes("videoPlayer")) return this.candidates || [];
    return [];
  }
  contains(element) { return element === this || element.article === this || this.hosts?.includes(element); }
  matches() { return false; }
  setAttribute() {}
  removeAttribute() {}
  addEventListener(type, listener) { this.listeners[type] = listener; }
  click() { return this.listeners.click?.(); }
  get isConnected() { return Boolean(this.parentElement); }
  checkVisibility() { return !this.hidden; }
  getBoundingClientRect() { return { width: 600, height: 400, top: 0, bottom: 400, left: 0, right: 600 }; }
  remove() {
    if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((child) => child !== this);
    this.parentElement = null;
  }
  append(...children) {
    for (const child of children) { child.parentElement = this; this.children.push(child); }
  }
}

class VideoElement extends Element {}

test("each video downloads its own best variant and a distinct attachment filename", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const page = createPage();
  const items = await reportedMediaItems();
  // A different bitrate must never make a button select the other attachment.
  items[1].variants.forEach((variant) => { variant.bitrate /= 2; });
  page.receiveMedia(items);
  page.location.href = `https://x.com/yltx9x/status/${items[0].tweetId}`;
  for (const [index, item] of items.entries()) {
    page.host.video.poster = item.poster.replace(/\.jpg$/, "?format=webp&name=medium");
    const pending = page.click();
    assert.equal(page.downloads[index].url, item.variants.at(-1).url);
    assert.match(page.downloads[index].filename, new RegExp(`-video-${index + 1}-`));
    page.complete({ ok: true, path: `/Downloads/video-${index + 1}.mp4` });
    await pending;
  }
  assert.notEqual(page.downloads[0].filename, page.downloads[1].filename);
});

test("every article player gets one button; rescans and replaced players do not duplicate buttons", async () => {
  const page = createPage();
  const items = await reportedMediaItems();
  page.receiveMedia(items);
  const article = new Element();
  article.links = [{ href: `https://x.com/example/status/${items[0].tweetId}` }];
  article.hosts = items.map((item) => {
    const host = new Element();
    host.article = article;
    host.player = host;
    host.video = new VideoElement();
    host.video.parentElement = host;
    host.video.poster = item.poster;
    return host;
  });
  article.candidates = article.hosts.flatMap((host) => [host, host.video]);
  page.check.enhanceArticle(article);
  page.check.enhanceArticle(article);
  assert.deepEqual(article.hosts.map((host) => host.children.length), [1, 1]);
  assert.ok(article.hosts.every((host) => host.children[0].classList.contains("xvdl-download-button--ready")));
  article.candidates = [article.hosts[1].video];
  page.check.enhanceArticle(article);
  assert.equal(article.hosts[0].children.length, 0);
  assert.equal(article.hosts[1].children.length, 1);
  // Some X layouts put multiple players under a shared videoPlayer wrapper.
  const group = new Element();
  group.player = group;
  group.article = article;
  group.videos = article.hosts.map((host) => host.video);
  article.hosts.forEach((host) => { host.player = group; });
  article.candidates = [group, ...group.videos];
  page.check.enhanceArticle(article);
  assert.deepEqual(article.hosts.map((host) => host.children.length), [1, 1]);
  assert.equal(group.children.length, 0);
});

test("modal routes select attachment 2 and reused players rebind to the current poster", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const page = createPage();
  const items = await reportedMediaItems();
  page.receiveMedia(items);
  page.location.href = `https://x.com/example/status/${items[0].tweetId}/video/2`;
  page.host.video.poster = "";
  const second = page.click();
  assert.equal(page.downloads[0].url, items[1].variants.at(-1).url);
  page.complete({ ok: true });
  await second;
  page.host.video.poster = items[0].poster;
  const first = page.click();
  assert.equal(page.downloads[1].url, items[0].variants.at(-1).url);
  page.complete({ ok: true });
  await first;
});

test("partial media never defaults to the first video; late media is matched before downloading", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const page = createPage();
  const items = await reportedMediaItems();
  page.receiveMedia([items[0]]);
  page.location.href = `https://x.com/example/status/${items[0].tweetId}`;
  page.host.video.poster = items[1].poster;
  const pending = page.click();
  assert.equal(page.nativeCalls, 0);
  page.receiveMedia(items);
  await setImmediate();
  assert.equal(page.downloads[0].url, items[1].variants.at(-1).url);
  page.complete({ ok: true });
  await pending;

  page.host.video.poster = "https://pbs.twimg.com/amplify_video_thumb/unrelated/img/video.jpg";
  const ambiguous = page.click();
  page.receiveMedia(items);
  await ambiguous;
  assert.equal(page.nativeCalls, 1);
  assert.equal(page.toast().dataset.xvdlState, "error");
});

test("a media request is shared and resolves only after the complete batch is cached", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const page = createPage();
  const items = await reportedMediaItems();
  const first = page.check.requestTweetMedia(items[0].tweetId);
  const second = page.check.requestTweetMedia(items[0].tweetId);
  assert.equal(first, second);
  page.receiveMedia(items);
  assert.equal((await first).length, 2);
  page.receiveMedia([{ ...items[0], variants: items[0].variants.slice(0, 1), mediaIndex: 0 }]);
  assert.equal(page.check.mediaByTweetId.get(items[0].tweetId).length, 2);
  assert.equal(page.check.mediaByTweetId.get(items[0].tweetId)[0].variants.length, items[0].variants.length);
  assert.equal(page.check.mediaByTweetId.get(items[0].tweetId)[0].mediaIndex, 1);
});

test("direct and quoted videos retain separate owners even when both are attachment 1", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const page = createPage();
  const items = await reportedMediaItems();
  const outerId = "2096755738123338145";
  const direct = { ...items[0], tweetId: outerId, sourceTweetId: outerId };
  const quoted = { ...items[1], sourceTweetId: items[1].tweetId, mediaIndex: 1 };
  page.receiveMedia([direct, quoted]);
  const article = new Element();
  article.links = [outerId, quoted.tweetId].map((id) => ({ href: `https://x.com/example/status/${id}` }));
  page.host.article = article;
  page.host.video.poster = quoted.poster;
  const pending = page.click();
  assert.equal(page.downloads[0].url, quoted.variants.at(-1).url);
  assert.match(page.downloads[0].filename, new RegExp(`^x-${quoted.sourceTweetId}`));
  page.complete({ ok: true });
  await pending;
});

test("a promoted card can download its video without a post permalink", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval", "Date"] });
  const page = createPage();
  const [card] = await reportedMediaItems();
  card.cardMedia = true;
  page.receiveMedia([card]);
  page.location.href = "https://x.com/home";
  page.host.article = new Element();
  page.host.video.poster = card.poster.replace(/\.jpg$/, "?format=webp&name=medium");

  const pending = page.click();
  assert.equal(page.downloads.length, 1);
  assert.equal(page.downloads[0].url, card.variants.at(-1).url);
  assert.match(page.downloads[0].filename, new RegExp(`^x-${card.tweetId}`));
  page.complete({ ok: true });
  await pending;
  assert.equal(page.toast().dataset.xvdlState, "done");

  const otherTweetId = "2096755738123338147";
  page.receiveMedia([{ ...card, tweetId: otherTweetId, sourceTweetId: otherTweetId }]);
  await page.click();
  assert.equal(page.downloads.length, 1, "a shared poster cannot identify a card's owner on its own");
});

test("mixed media thumbnails use attachment indices and never bind the photo to a video", async () => {
  const page = createPage();
  const [item] = await reportedMediaItems();
  item.mediaIndex = 2;
  page.receiveMedia([item]);
  const link = new Element();
  link.href = `https://x.com/example/status/${item.tweetId}/photo/2`;
  assert.equal(page.check.selectMediaForHost(link, item.tweetId).mediaId, item.mediaId);
  link.href = `https://x.com/example/status/${item.tweetId}/photo/1`;
  assert.equal(page.check.selectMediaForHost(link, item.tweetId), null);
  link.href = `https://x.com/example/status/${item.tweetId}/photo/2`;
  link.images = [{ src: item.poster.replace(/\.jpg$/, "?format=jpg&name=small") }];
  const host = new Element();
  host.append(link);
  page.check.enhanceVideoThumbnail(link);
  assert.equal(host.children.length, 2);
  assert.ok(host.children[1].classList.contains("xvdl-download-button--ready"));
  page.check.enhanceVideoThumbnail(link);
  assert.equal(host.children.length, 2);
});

async function reportedMediaItems() {
  const fixture = JSON.parse(await readFile(new URL("fixtures/multi-video-tweet.json", import.meta.url), "utf8"));
  return fixture.mediaDetails.map((media, index) => ({
    tweetId: fixture.id_str,
    sourceTweetId: fixture.id_str,
    mediaId: media.video_info.variants[0].url.match(/amplify_video\/([^/]+)/)[1],
    mediaIndex: index + 1,
    poster: media.media_url_https,
    variants: media.video_info.variants.map((variant) => ({ ...variant, contentType: variant.content_type }))
  }));
}

test("hidden and undersized videos cannot put a detail button on a page-sized ancestor", () => {
  const page = createPage();
  const video = page.host.video;
  video.hidden = true;
  page.check.enhanceStandaloneVideoPlayers();
  assert.equal(page.host.children.length, 0);
  video.hidden = false;
  video.getBoundingClientRect = () => ({ width: 0, height: 0, top: 0, right: 0 });
  page.check.enhanceStandaloneVideoPlayers();
  assert.equal(page.host.children.length, 0);
  video.getBoundingClientRect = () => ({ width: 240, height: 160, top: 100, right: 240 });
  page.check.enhanceStandaloneVideoPlayers();
  assert.equal(page.host.children.length, 0);
});

test("a standalone player needs matching post media and loses its overlay when emptied", () => {
  const page = createPage();
  const { host } = page;
  host.player = host;
  const poster = host.video.poster;
  host.video.poster = "https://pbs.twimg.com/ext_tw_video_thumb/other.jpg";
  page.check.enhanceStandaloneVideoPlayers();
  assert.equal(host.children.length, 0);
  host.video.poster = poster;
  page.check.enhanceStandaloneVideoPlayers();
  assert.equal(host.children.length, 1);
  host.video = null;
  page.check.enhanceStandaloneVideoPlayers();
  assert.equal(host.children.length, 0);
  assert.ok(!host.classList.contains("xvdl-video-overlay-host"));
  assert.ok(!host.classList.contains("xvdl-detail-overlay-host"));
});

test("leaving a post clears the detail overlay even if the player stays mounted", () => {
  const page = createPage();
  page.check.enhanceStandaloneVideoPlayers();
  assert.equal(page.host.children.length, 1);
  page.host.classes.clear();
  page.location.href = "https://x.com/home";
  page.check.enhanceStandaloneVideoPlayers();
  assert.equal(page.host.children.length, 0);
  assert.ok(!page.host.classList.contains("xvdl-video-overlay-host"));
});

test("a thumbnail becoming a standalone player reuses its button and updates its media binding", async () => {
  const page = createPage();
  const items = await reportedMediaItems();
  page.receiveMedia(items);
  page.location.href = `https://x.com/example/status/${items[0].tweetId}/video/2`;
  const link = new Element();
  link.href = page.location.href;
  link.images = [{ src: items[1].poster }];
  page.host.video = null;
  page.host.append(link);
  page.check.enhanceVideoThumbnail(link);
  const button = page.host.children[1];
  assert.ok(button.classList.contains("xvdl-download-button--thumbnail"));

  page.host.video = new VideoElement();
  page.host.video.parentElement = page.host;
  page.host.video.poster = items[1].poster;
  page.check.enhanceStandaloneVideoPlayers();
  page.check.enhanceVideoThumbnail(link);
  assert.equal(page.host.children.length, 2);
  assert.equal(page.host.children[1], button);
  assert.ok(button.classList.contains("xvdl-download-button--detail"));
  assert.equal(button.classList.contains("xvdl-download-button--thumbnail"), false);
  assert.ok(button.classList.contains("xvdl-download-button--ready"));
});
