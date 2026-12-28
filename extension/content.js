(() => {
  const extensionApi = globalThis.browser ?? globalThis.chrome;
  const mediaByTweetId = new Map();
  const cardMediaByPoster = new Map();
  const mediaResolvers = new Map();
  const buttonContexts = new WeakMap();
  const toastTimers = new WeakMap();
  let detailHosts = new Set();
  let observer = null;
  let scanScheduled = false;
  let activeDownloads = 0;
  let updateCheckedAt = 0;
  let updateNotice = null;
  let updatePrompt = null;

  injectPageProbe();
  window.addEventListener("message", handlePageMessage, false);

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", start, { once: true });
  } else {
    start();
  }

  function start() {
    observer = new MutationObserver(scheduleScan);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["href", "src", "poster", "aria-label", "data-testid", "hidden"]
    });

    window.addEventListener("locationchange", scheduleScan);
    window.addEventListener("resize", scheduleScan);
    window.addEventListener("scroll", maybeShowUpdate, { passive: true });
    document.addEventListener("visibilitychange", maybeShowUpdate);
    patchHistory();
    scan();
  }

  function injectPageProbe() {
    const source = extensionApi.runtime.getURL("injected.js");
    const script = document.createElement("script");
    script.src = source;
    script.async = false;
    script.dataset.xvdl = "probe";
    (document.head || document.documentElement).appendChild(script);
    script.remove();
  }

  function patchHistory() {
    if (window.__xvdlHistoryPatched) {
      return;
    }

    window.__xvdlHistoryPatched = true;
    const notify = () => window.dispatchEvent(new Event("locationchange"));

    for (const method of ["pushState", "replaceState"]) {
      const original = history[method];
      history[method] = function patchedHistoryMethod(...args) {
        const result = original.apply(this, args);
        notify();
        return result;
      };
    }

    window.addEventListener("popstate", notify);
  }

  function handlePageMessage(event) {
    if (event.source !== window || event.data?.source !== "xvdl-page") {
      return;
    }

    if (event.data.type === "media-items") {
      const changed = new Set();
      for (const item of event.data.items || []) {
        if (!item.tweetId || !Array.isArray(item.variants) || item.variants.length === 0) {
          continue;
        }

        const items = mediaByTweetId.get(item.tweetId) || [];
        const key = mediaKey(item);
        const index = items.findIndex((previous) => mediaKey(previous) === key);
        const merged = mergeMediaItem(items[index], item);
        if (index < 0) items.push(merged);
        else items[index] = merged;
        mediaByTweetId.set(item.tweetId, items);
        changed.add(item.tweetId);

        if (merged.cardMedia && merged.poster) {
          const poster = normalizePoster(merged.poster);
          const matches = cardMediaByPoster.get(poster) || new Map();
          matches.set(key, merged);
          cardMediaByPoster.set(poster, matches);
        }
      }

      for (const tweetId of changed) {
        resolveMediaRequest(tweetId, mediaByTweetId.get(tweetId));
      }
      if (changed.size) {
        scheduleScan();
      }
    }
    if (event.data.type === "media-error" && event.data.tweetId) {
      rejectMediaRequest(event.data.tweetId, new Error(event.data.error || "Could not load video data."));
    }
  }

  function mergeMediaItem(previous, item) {
    const variants = new Map();

    for (const variant of previous?.variants || []) {
      if (variant.url) {
        variants.set(variant.url, variant);
      }
    }

    for (const variant of item.variants || []) {
      if (variant.url) {
        variants.set(variant.url, variant);
      }
    }

    return {
      ...previous,
      ...item,
      tweetId: item.tweetId || previous?.tweetId,
      mediaIndex: item.mediaIndex || previous?.mediaIndex || 0,
      cardMedia: item.cardMedia || previous?.cardMedia,
      poster: item.poster || previous?.poster || "",
      source: item.source || previous?.source || "",
      variants: [...variants.values()].sort(compareVariants)
    };
  }

  function mediaKey(item) {
    return `${item.sourceTweetId || item.tweetId}:${item.mediaId || item.poster || item.variants[0]?.url}`;
  }

  function scheduleScan() {
    if (scanScheduled) {
      return;
    }

    scanScheduled = true;
    requestAnimationFrame(() => {
      scanScheduled = false;
      scan();
    });
  }

  function scan() {
    enhanceStandaloneVideoPlayers();
    for (const article of document.querySelectorAll('article[data-testid="tweet"], article')) {
      enhanceArticle(article);
    }

    enhanceVideoThumbnails();
    maybeShowUpdate();
  }

  function maybeShowUpdate() {
    if (Date.now() - updateCheckedAt < 86_400_000 && !updateNotice || updatePrompt?.isConnected || activeDownloads || document.visibilityState !== "visible") {
      return;
    }
    if (document.querySelector(".xvdl-toast--visible")) return;

    const host = [...document.querySelectorAll(".xvdl-video-overlay-host")].find((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && rect.bottom > 0 && rect.top < window.innerHeight;
    });
    if (!host) return;

    if (updateNotice) {
      showUpdatePrompt(host);
    } else {
      updateCheckedAt = Date.now();
      extensionApi.runtime.sendMessage({ type: "xvdl-check-update" }).then((notice) => {
        if (/^\d{6}\.\d+$/.test(notice?.version)) {
          updateNotice = notice;
          maybeShowUpdate();
        }
      }).catch(() => {});
    }
  }

  function showUpdatePrompt(host) {
    const prompt = document.createElement("div");
    prompt.className = "xvdl-update-prompt";
    prompt.setAttribute("role", "status");
    prompt.setAttribute("aria-live", "polite");
    const label = document.createElement("span");
    label.textContent = `XVDL ${updateNotice.version} is available.`;
    const update = document.createElement("button");
    update.type = "button";
    update.textContent = "Update";
    const later = document.createElement("button");
    later.type = "button";
    later.textContent = "Later";
    const dismiss = () => {
      updateNotice = null;
      prompt.remove();
      updatePrompt = null;
    };
    later.addEventListener("click", dismiss);
    update.addEventListener("click", async () => {
      update.disabled = true;
      try {
        const response = await extensionApi.runtime.sendMessage({ type: "xvdl-open-update" });
        if (!response?.ok) throw new Error("Could not open XVDL.");
        dismiss();
      } catch {
        label.textContent = "Open XVDL from Applications and choose Check for Updates…";
        update.disabled = false;
      }
    });
    for (const type of ["click", "pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend"]) {
      prompt.addEventListener(type, stopButtonEvent);
    }
    prompt.append(label, update, later);
    host.append(prompt);
    updatePrompt = prompt;
  }

  function enhanceArticle(article) {
    if (!(article instanceof HTMLElement)) {
      return;
    }

    const targets = findVideoOverlayHosts(article);
    for (const button of article.querySelectorAll(".xvdl-download-button")) {
      if (!targets.includes(button.parentElement)) button.remove();
    }
    for (const target of targets) {
      target.classList.add("xvdl-video-overlay-host");
      const button = target.querySelector(":scope > .xvdl-download-button") || createButton();
      buttonContexts.set(button, target);
      refreshButtonMedia(button);
      if (button.parentElement !== target) target.append(button);
    }
  }

  function enhanceVideoThumbnails() {
    for (const link of document.querySelectorAll('a[href*="/status/"]')) {
      enhanceVideoThumbnail(link);
    }
  }

  function enhanceStandaloneVideoPlayers() {
    const tweetId = getTweetIdFromUrl(location.href);
    const targets = new Set();
    for (const video of tweetId ? document.querySelectorAll("video") : []) {
      if (video.closest("article")) continue;
      observer?.observe(video, { attributes: true, attributeFilter: ["style", "class"] });
      const target = normalizeStandaloneVideoHost(video);
      if (!target) continue;
      const media = selectMediaForHost(target, tweetId);
      if (!chooseBestVariant(media)) continue;

      targets.add(target);
      target.classList.remove("xvdl-thumbnail-overlay-host");
      target.classList.add("xvdl-video-overlay-host", "xvdl-detail-overlay-host");

      const button = target.querySelector(":scope > .xvdl-download-button") || createButton();
      button.classList.remove("xvdl-download-button--thumbnail");
      button.classList.add("xvdl-download-button--detail");
      buttonContexts.set(button, target);
      button.dataset.tweetId = tweetId;
      updateButton(button, media, tweetId);

      if (button.parentElement !== target) {
        target.append(button);
      }
    }

    // X can reuse a container and replace its classes while leaving our button in it.
    for (const host of detailHosts) {
      if (targets.has(host)) continue;
      host.querySelector(":scope > .xvdl-download-button--detail")?.remove();
      if (updatePrompt?.parentElement === host) updatePrompt.remove();
      host.classList.remove("xvdl-video-overlay-host", "xvdl-detail-overlay-host");
    }
    detailHosts = targets;
  }

  function enhanceVideoThumbnail(link) {
    if (!(link instanceof HTMLElement) || link.closest("article")) {
      return;
    }

    const tweetId = getTweetIdFromUrl(link.href);
    const target = findThumbnailOverlayHost(link);
    const existing = target?.querySelector(":scope > .xvdl-download-button") || null;
    if (existing?.classList.contains("xvdl-download-button--detail")) return;
    const nested = link.querySelector(":scope .xvdl-download-button--thumbnail");
    const media = selectMediaForHost(link, tweetId);

    if (!tweetId || !target || !isVideoThumbnailLink(link, media)) {
      existing?.remove();
      nested?.remove();
      return;
    }

    target.classList.add("xvdl-video-overlay-host", "xvdl-thumbnail-overlay-host");

    const button = existing || nested || createButton();
    button.classList.add("xvdl-download-button--thumbnail");
    buttonContexts.set(button, link);
    refreshButtonMedia(button);

    if (button.parentElement !== target) {
      target.append(button);
    }
  }

  function createButton() {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "xvdl-download-button";
    button.setAttribute("aria-label", "XVDL Download video");
    button.title = "Download video";
    button.innerHTML = [
      '<svg class="xvdl-download-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none">',
      '<path d="M12 3v11"/>',
      '<path d="m7 10 5 5 5-5"/>',
      '<path d="M5 20h14"/>',
      "</svg>",
      '<svg class="xvdl-spinner-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none">',
      '<circle cx="12" cy="12" r="8"/>',
      "</svg>",
      "<span>XVDL</span>"
    ].join("");

    for (const eventName of ["pointerdown", "pointerup", "mousedown", "mouseup", "touchstart", "touchend"]) {
      button.addEventListener(eventName, stopButtonEvent, true);
    }

    button.addEventListener("click", onDownloadClick, true);
    return button;
  }

  function updateButton(button, media, tweetId) {
    const ready = Boolean(media && chooseBestVariant(media));
    button.disabled = false;
    button.setAttribute("aria-disabled", String(!ready));
    button.classList.toggle("xvdl-download-button--ready", ready);
    button.classList.toggle("xvdl-download-button--pending", !ready);
    button.title = ready
      ? describeBestVariant(media)
      : tweetId
        ? "Video URL is still loading"
        : "Waiting for post video data";
  }

  function refreshButtonMedia(button) {
    const host = buttonContexts.get(button) || button.parentElement;
    const article = host?.closest("article");
    const tweetId = article ? findTweetId(article)
      : getTweetIdFromUrl(host?.href || location.href);
    const media = selectMediaForHost(host, tweetId, article);
    button.dataset.tweetId = tweetId || media?.tweetId || "";
    updateButton(button, media, button.dataset.tweetId);
    return media;
  }

  function normalizePoster(value) {
    try {
      const url = new URL(value, location.origin);
      return `${url.origin}${url.pathname.replace(/\.(?:jpe?g|png|webp)(?::\w+)?$/i, "")}`;
    } catch {
      return "";
    }
  }

  function selectMediaForHost(host, tweetId, article = host?.closest("article")) {
    if (!host) return null;
    const tweetIds = new Set([tweetId]);
    for (const link of article?.querySelectorAll('a[href*="/status/"]') || []) {
      const id = getTweetIdFromUrl(link.href);
      if (id) tweetIds.add(id);
    }
    const items = [...new Map([...tweetIds].flatMap((id) => mediaByTweetId.get(id) || [])
      .map((item) => [mediaKey(item), item])).values()];
    const video = host.querySelector("video");
    const posters = [video?.poster, ...[...host.querySelectorAll("img")]
      .map((img) => img.src).filter((url) => /(?:video_thumb|tweet_video_thumb)\//.test(url || ""))]
      .filter(Boolean)
      .map(normalizePoster);
    if (posters.length) {
      const matches = items.filter((item) => item.poster && posters.includes(normalizePoster(item.poster)));
      if (matches.length) return matches.length === 1 ? matches[0] : null;

      // A promoted card may link to the advertiser's site instead of its post.
      const cards = new Map(posters.flatMap((poster) => [...(cardMediaByPoster.get(poster) || [])]));
      return cards.size === 1 ? cards.values().next().value : null;
    }
    const src = video?.currentSrc || video?.src;
    if (/^https:\/\/video\.twimg\.com\//i.test(src || "")) {
      const matches = items.filter((item) => item.variants.some((variant) => variant.url === src));
      return matches.length === 1 ? matches[0] : null;
    }
    // An attachment route is useful for a modal/thumbnail without a poster.
    // Never apply the page route to every player in an article.
    const route = host.href || (!article ? location.href : "");
    const index = getMediaIndexFromUrl(route);
    if (index) {
      const ownerId = getTweetIdFromUrl(route);
      const matches = items.filter((item) => (item.sourceTweetId || item.tweetId) === ownerId && item.mediaIndex === index);
      return matches.length === 1 ? matches[0] : null;
    }
    return null;
  }

  function getMediaIndexFromUrl(value) {
    try {
      return Number(new URL(value, location.origin).pathname.match(/\/(?:video|photo)\/(\d+)(?:\/|$)/)?.[1] || 0);
    } catch {
      return 0;
    }
  }

  async function onDownloadClick(event) {
    event.preventDefault();
    event.stopPropagation();

    const button = event.currentTarget;
    if (button.classList.contains("xvdl-download-button--busy")) {
      return;
    }

    let media = refreshButtonMedia(button);
    const tweetId = button.dataset.tweetId;
    let variant = media ? chooseBestVariant(media) : null;

    if (!tweetId) {
      flashButton(button, "pending");
      return;
    }

    button.classList.add("xvdl-download-button--busy");
    button.setAttribute("aria-busy", "true");
    activeDownloads += 1;
    updatePrompt?.remove();
    updatePrompt = null;
    const toastHost = button.parentElement instanceof HTMLElement ? button.parentElement : document.documentElement;

    try {
      if (!variant) {
        await requestTweetMedia(tweetId);
        media = refreshButtonMedia(button);
        if (button.dataset.tweetId !== tweetId) return;
        variant = media ? chooseBestVariant(media) : null;
      }

      if (!variant) {
        flashButton(button, "pending");
        showToast(toastHost, "Video URL is still loading. Try again in a moment.", "error");
        return;
      }

      const ownerId = media.sourceTweetId || media.tweetId || tweetId;
      const count = (mediaByTweetId.get(ownerId) || mediaByTweetId.get(tweetId) || []).length;
      const filename = buildFilename(ownerId, variant, media, count);
      const response = await saveMediaWithNativeApp(variant.url, filename);
      if (response.status === "unknown") {
        showToast(toastHost, "Download status unavailable. The video may still be downloading; check Downloads before retrying.", "unknown");
        return;
      }

      flashButton(button, "done");
      showToast(toastHost, `Saved to: ${response.path || filenameFromPath(response.path) || filename}`, "done");
    } catch (error) {
      console.warn("[XVDL] Direct video download failed.", error);
      flashButton(button, "error");
      showToast(toastHost, formatDownloadError(error), "error");
    } finally {
      button.classList.remove("xvdl-download-button--busy");
      button.removeAttribute("aria-busy");
      activeDownloads -= 1;
      maybeShowUpdate();
    }
  }

  function stopButtonEvent(event) {
    event.stopPropagation();
  }

  async function saveMediaWithNativeApp(url, filename) {
    if (!isMp4Url(url)) {
      throw new Error("Only direct MP4 variants can be downloaded.");
    }

    const response = await new Promise((resolve) => {
      const port = extensionApi.runtime.connect({ name: "xvdl-download" });
      let submitted = false;
      let settled = false;
      const unavailable = {
        ok: false,
        error: "Could not connect to XVDL. Quit and reopen X or Safari, then try again. No download was started."
      };
      const onDisconnect = () => finish(submitted ? { status: "unknown" } : unavailable);
      const readyTimeout = window.setTimeout(() => finish(unavailable), 5000);
      // Safari unloads idle background workers even while a native reply is pending.
      const keepalive = window.setInterval(() => send({ type: "xvdl-keepalive" }), 15_000);

      function finish(result) {
        if (settled) return;
        settled = true;
        window.clearTimeout(readyTimeout);
        window.clearInterval(keepalive);
        port.onMessage.removeListener(onMessage);
        port.onDisconnect.removeListener(onDisconnect);
        port.disconnect();
        resolve(result);
      }

      function onMessage(message) {
        if (message?.type === "xvdl-ready") {
          if (submitted) return;
          window.clearTimeout(readyTimeout);
          submitted = true;
          send({ type: "xvdl-download", url, filename });
        } else if (submitted) {
          finish(message);
        }
      }

      function send(message) {
        try {
          port.postMessage(message);
        } catch {
          onDisconnect();
        }
      }

      port.onMessage.addListener(onMessage);
      port.onDisconnect.addListener(onDisconnect);
      // Confirm the background is listening before submitting a native download.
      send({ type: "xvdl-prepare" });
    });

    if (typeof response?.ok !== "boolean") {
      return { status: "unknown" };
    }

    if (!response.ok) {
      throw new Error(response.error || "Native download failed.");
    }

    return response;
  }

  function requestTweetMedia(tweetId) {
    const pending = mediaResolvers.get(tweetId);
    if (pending) {
      return pending.promise;
    }

    let timeout = 0;
    const promise = new Promise((resolve, reject) => {
      timeout = window.setTimeout(() => {
        mediaResolvers.delete(tweetId);
        reject(new Error("Timed out while loading video data."));
      }, 7000);

      mediaResolvers.set(tweetId, { reject, resolve, timeout });
    });
    mediaResolvers.get(tweetId).promise = promise;

    window.postMessage({
      source: "xvdl-content",
      type: "resolve-tweet-media",
      tweetId
    }, "*");

    return promise;
  }

  function resolveMediaRequest(tweetId, media) {
    const pending = mediaResolvers.get(tweetId);
    if (!pending) {
      return;
    }

    window.clearTimeout(pending.timeout);
    mediaResolvers.delete(tweetId);
    pending.resolve(media);
  }

  function rejectMediaRequest(tweetId, error) {
    const pending = mediaResolvers.get(tweetId);
    if (!pending) {
      return;
    }

    window.clearTimeout(pending.timeout);
    mediaResolvers.delete(tweetId);
    pending.reject(error);
  }

  function filenameFromPath(path) {
    const value = String(path || "");
    return value.split(/[\\/]/).filter(Boolean).pop() || "";
  }

  function formatDownloadError(error) {
    const message = String(error?.message || "Unknown error");
    if (/operation (couldn.?t|could not) be completed|operation not permitted|NSPOSIXErrorDomain Code=1/i.test(message)) {
      return "Download failed: XVDL needs network and Downloads permission. Install the latest release, reopen XVDL, then restart Safari.";
    }

    return `Download failed: ${message}`;
  }

  function showToast(host, message, state) {
    const toast = getToast(host);
    toast.textContent = message;
    toast.title = message;
    toast.dataset.xvdlState = state;
    toast.classList.add("xvdl-toast--visible");

    window.clearTimeout(toastTimers.get(toast));
    toastTimers.set(toast, window.setTimeout(() => {
      toast.classList.remove("xvdl-toast--visible");
      maybeShowUpdate();
    }, state === "error" ? 6000 : 3600));
  }

  function getToast(host) {
    let toast = [...host.children].find((child) => child.classList?.contains("xvdl-toast"));
    if (toast instanceof HTMLElement) {
      return toast;
    }

    toast = document.createElement("div");
    toast.className = "xvdl-toast";
    toast.setAttribute("role", "status");
    toast.setAttribute("aria-live", "polite");
    host.append(toast);
    return toast;
  }

  function flashButton(button, state) {
    button.dataset.xvdlFlash = state;
    window.setTimeout(() => {
      if (button.dataset.xvdlFlash === state) {
        delete button.dataset.xvdlFlash;
      }
    }, 900);
  }

  function findVideoOverlayHosts(article) {
    const candidates = article.querySelectorAll(
      '[data-testid="videoPlayer"], video, [aria-label*="Play video" i]'
    );

    const hosts = new Set();
    for (const candidate of candidates) {
      const host = normalizeVideoHost(candidate, article);
      if (host) {
        hosts.add(host);
      }
    }

    return [...hosts];
  }

  function normalizeStandaloneVideoHost(video) {
    if (!video.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return null;
    const rect = video.getBoundingClientRect();
    if (rect.width <= 120 || rect.height <= 120) return null;

    // The detail button is anchored to the top right. Never climb into a
    // page-sized wrapper just because a hidden or small video lives inside it.
    const player = video.closest('[data-testid="videoPlayer"]');
    for (const host of [player, video.parentElement]) {
      if (!(host instanceof HTMLElement) || host === document.body || host === document.documentElement) continue;
      if (host.querySelectorAll("video").length !== 1) continue;
      const bounds = host.getBoundingClientRect();
      if (bounds.width > 120 && bounds.height > 120 &&
          Math.abs(bounds.right - rect.right) <= 12 && Math.abs(bounds.top - rect.top) <= 48) {
        return host;
      }
    }
    return null;
  }

  function findThumbnailOverlayHost(link) {
    const linkRect = link.getBoundingClientRect();
    let host = link.parentElement;
    let depth = 0;

    while (host instanceof HTMLElement && depth < 4) {
      const hostRect = host.getBoundingClientRect();
      if (hostRect.width >= linkRect.width * 0.9 && hostRect.height >= linkRect.height * 0.9) {
        return host;
      }

      host = host.parentElement;
      depth += 1;
    }

    return link.parentElement instanceof HTMLElement ? link.parentElement : null;
  }

  function isVideoThumbnailLink(link, media) {
    if (!isMediaThumbnailLink(link)) {
      return false;
    }

    return Boolean(
      chooseBestVariant(media) ||
        linkPathLooksVideo(link.href) ||
        hasDurationText(link) ||
        hasVideoLabel(link)
    );
  }

  function isMediaThumbnailLink(link) {
    return Boolean(
      link.querySelector("img, video") ||
        /\/(?:photo|video)\/\d+(?:\?|$|\/)/i.test(new URL(link.href, location.origin).pathname)
    );
  }

  function linkPathLooksVideo(href) {
    return /\/video\/\d+(?:\?|$|\/)/i.test(new URL(href, location.origin).pathname);
  }

  function hasDurationText(element) {
    return /\b\d{1,2}:\d{2}(?::\d{2})?\b/.test(element.textContent || "");
  }

  function hasVideoLabel(element) {
    const labeled = [element, ...element.querySelectorAll("[aria-label], [data-testid]")];
    return labeled.some((node) => {
      const ariaLabel = node.getAttribute?.("aria-label") || "";
      const testId = node.getAttribute?.("data-testid") || "";
      return /video|play/i.test(`${ariaLabel} ${testId}`);
    });
  }

  function normalizeVideoHost(candidate, article) {
    let host = candidate;

    if (host instanceof HTMLVideoElement) {
      host = host.parentElement;
    }

    if (!(host instanceof HTMLElement)) {
      return null;
    }

    const player = host.closest('[data-testid="videoPlayer"]');
    if (player instanceof HTMLElement && article.contains(player) && player.querySelectorAll("video").length <= 1) {
      return player;
    }

    if (/^(a|button)$/i.test(host.tagName)) {
      host = host.parentElement;
    }

    while (host instanceof HTMLElement && host !== article) {
      const videos = host.querySelectorAll("video");
      if (videos.length > 1) return null;
      if (videos.length === 1 || host.matches('[aria-label*="Play video" i]')) {
        return host;
      }

      host = host.parentElement;
    }

    return null;
  }

  function findTweetId(article) {
    const currentUrlId = getTweetIdFromUrl(location.href);
    const candidates = [];

    for (const anchor of article.querySelectorAll('a[href*="/status/"]')) {
      const id = getTweetIdFromUrl(anchor.href);
      if (id) {
        candidates.push(id);
      }
    }

    if (currentUrlId && candidates.includes(currentUrlId)) {
      return currentUrlId;
    }

    const timeLink = article.querySelector('time')?.closest('a[href*="/status/"]');
    const timeLinkId = timeLink ? getTweetIdFromUrl(timeLink.href) : "";
    if (timeLinkId) {
      return timeLinkId;
    }

    return candidates[0] || currentUrlId || "";
  }

  function getTweetIdFromUrl(value) {
    try {
      const match = new URL(value, location.origin).pathname.match(/\/status(?:es)?\/(\d+)/);
      return match?.[1] || "";
    } catch {
      return "";
    }
  }

  function chooseBestVariant(media) {
    return [...(media?.variants || [])].filter(isMp4Variant).sort(compareVariants)[0] || null;
  }

  function compareVariants(a, b) {
    const aMp4 = isMp4Variant(a);
    const bMp4 = isMp4Variant(b);

    if (aMp4 !== bMp4) {
      return aMp4 ? -1 : 1;
    }

    const aBitrate = Number(a.bitrate || 0);
    const bBitrate = Number(b.bitrate || 0);
    return bBitrate - aBitrate;
  }

  function isMp4Variant(variant) {
    return /video\/mp4/i.test(variant?.contentType || "") || isMp4Url(variant?.url);
  }

  function isMp4Url(url) {
    return /\.mp4(?:\?|$)/i.test(String(url || ""));
  }

  function describeBestVariant(media) {
    const variant = chooseBestVariant(media);
    const bitrate = Number(variant?.bitrate || 0);
    if (bitrate > 0) {
      return `Download video (${Math.round(bitrate / 1000)} kbps)`;
    }

    return "Download video";
  }

  function buildFilename(tweetId, variant, media, count) {
    const extension = isMp4Url(variant.url) ? "mp4" : "m3u8";
    const bitrate = Number(variant.bitrate || 0);
    const quality = bitrate > 0 ? `-${Math.round(bitrate / 1000)}kbps` : "";
    const attachment = count > 1 || media.mediaIndex > 1 ? `-video-${media.mediaIndex || media.mediaId}` : "";
    return `x-${tweetId}${attachment}${quality}.${extension}`;
  }
})();
