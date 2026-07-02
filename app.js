(function () {
  "use strict";

  const TABS = ["overview", "usage"];
  const OVERVIEW_ANCHORS = new Set([
    "topics",
    "features",
    "chain",
    "amp",
    "tone-match",
    "standard",
    "download",
  ]);
  const LANG_KEY = "mgp2-lang";
  const GEO_ENDPOINT = "https://ipwho.is/";
  const DEVICE_BREAKPOINT_PHONE = 767;
  const DEVICE_BREAKPOINT_TABLET = 1200;
  let scrollAnimId = null;
  const HERO_CAROUSEL_MS = 6200;
  const HERO_SLIDE_DURATION_MS = 820;
  let heroTimer = null;
  let heroAnimId = null;
  let heroState = { slides: [], index: 0 };
  let heroPausedByHover = false;
  let currentAssetDevice = "desktop";

  function getScrollY() {
    return window.scrollY || document.documentElement.scrollTop || 0;
  }

  /** easeOutExpo: 初速が速く、終わりでゆっくり止まる */
  function easeOutExpo(t) {
    return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
  }

  function prefersReducedMotion() {
    return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  function afterLayout(fn) {
    requestAnimationFrame(() => {
      requestAnimationFrame(fn);
    });
  }

  function syncStickyScrollOffset() {
    const tabs = document.querySelector(".site-tabs");
    const subnav = document.getElementById("overview-subnav");
    if (!tabs) return 0;

    const tabsH = tabs.offsetHeight;
    document.documentElement.style.setProperty("--tabs-bar-height", `${tabsH}px`);

    const subnavVisible = subnav && !subnav.hidden;
    const subnavH = subnavVisible ? subnav.offsetHeight : 0;
    const offset = tabsH + subnavH + 32;

    document.documentElement.style.setProperty("--site-sticky-offset", `${offset}px`);
    return offset;
  }

  function getStickyScrollOffset() {
    const tabs = document.querySelector(".site-tabs");
    const subnav = document.getElementById("overview-subnav");
    if (!tabs) return syncStickyScrollOffset();

    const tabsRect = tabs.getBoundingClientRect();
    const tabsStuck = tabsRect.top <= 1;

    if (tabsStuck) {
      let bottom = tabsRect.bottom;
      if (subnav && !subnav.hidden) {
        bottom = Math.max(bottom, subnav.getBoundingClientRect().bottom);
      }
      return bottom + 32;
    }

    return syncStickyScrollOffset();
  }

  function getScrollAnchor(el) {
    return el;
  }

  function getElementScrollTop(el, { align = "section" } = {}) {
    if (!el) return 0;
    const y = el.getBoundingClientRect().top + getScrollY();
    if (align === "start") return y;

    const margin = parseFloat(getComputedStyle(el).scrollMarginTop);
    const offset = !Number.isNaN(margin) && margin > 0 ? margin : getStickyScrollOffset();
    return y - offset;
  }

  function resolveScrollTop(topOrGetter) {
    const maxTop = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
    const raw = typeof topOrGetter === "function" ? topOrGetter() : topOrGetter;
    return Math.max(0, Math.min(raw, maxTop));
  }

  function smoothScrollTo(topOrGetter, { duration = 900 } = {}) {
    if (scrollAnimId !== null) {
      cancelAnimationFrame(scrollAnimId);
      scrollAnimId = null;
    }

    if (prefersReducedMotion()) {
      window.scrollTo(0, resolveScrollTop(topOrGetter));
      return;
    }

    const ms = Math.min(1200, Math.max(450, duration));
    const startTime = performance.now();
    let startY = null;
    let delta = null;

    function step(now) {
      if (startY === null) {
        syncStickyScrollOffset();
        startY = getScrollY();
        const targetY = resolveScrollTop(topOrGetter);
        delta = targetY - startY;
        if (Math.abs(delta) < 1) {
          scrollAnimId = null;
          return;
        }
      }

      const t = Math.min((now - startTime) / ms, 1);
      window.scrollTo(0, startY + delta * easeOutExpo(t));

      if (t < 1) {
        scrollAnimId = requestAnimationFrame(step);
      } else {
        scrollAnimId = null;
      }
    }

    scrollAnimId = requestAnimationFrame(step);
  }

  function smoothScrollToElement(el, { align = "section" } = {}) {
    if (!el) return;
    const anchor = align === "start" ? el : getScrollAnchor(el);
    smoothScrollTo(() => getElementScrollTop(anchor, { align }));
  }

  function smoothScrollToTop() {
    smoothScrollTo(0, { duration: 800 });
  }

  /** ブラウザの hash ジャンプを避けて URL だけ更新 */
  function updateHash(id) {
    const hash = id ? `#${id}` : "";
    const url = `${location.pathname}${location.search}${hash}`;
    if (location.hash !== hash) {
      history.pushState(null, "", url);
    }
    navigateFromHash();
  }

  function getNested(obj, path) {
    return path.split(".").reduce((acc, key) => acc?.[key], obj);
  }

  /** URL またはユーザーが保存した言語（自動判定より優先） */
  function resolveExplicitLang() {
    const params = new URLSearchParams(location.search);
    const fromQuery = params.get("lang");
    if (fromQuery === "ja" || fromQuery === "en") return fromQuery;
    const stored = localStorage.getItem(LANG_KEY);
    if (stored === "ja" || stored === "en") return stored;
    return null;
  }

  /** GeoIP 失敗時: 日本時間帯なら ja、それ以外は en */
  function fallbackLangByTimezone() {
    try {
      const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
      if (tz === "Asia/Tokyo") return "ja";
    } catch (_) {
      /* ignore */
    }
    return "en";
  }

  /** 接続元の国コードで判定（JP → ja、それ以外 → en） */
  async function detectLangFromCountry() {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(GEO_ENDPOINT, { signal: controller.signal });
      if (!res.ok) throw new Error("geo request failed");
      const data = await res.json();
      if (!data.success || !data.country_code) throw new Error("geo response invalid");
      return data.country_code === "JP" ? "ja" : "en";
    } finally {
      clearTimeout(timeoutId);
    }
  }

  function resolveTab() {
    const hash = location.hash.replace(/^#/, "");
    if (TABS.includes(hash)) return hash;
    // if (window.MGP2_BLOG?.articleIdFromHash(location.hash)) return "articles";
    if (OVERVIEW_ANCHORS.has(hash)) return "overview";
    return "overview";
  }

  /*
  function syncArticlesPanel(tab) {
    if (!window.MGP2_BLOG) return;
    const lang = localStorage.getItem(LANG_KEY) || document.documentElement.lang || "ja";
    if (tab !== "articles") return;

    const postId = window.MGP2_BLOG.articleIdFromHash(location.hash);
    if (postId) {
      window.MGP2_BLOG.openArticle(postId, lang);
    } else {
      window.MGP2_BLOG.showList();
      window.MGP2_BLOG.refresh(lang);
    }
  }
  */

  function updateOverviewNavActive() {
    const subnav = document.getElementById("overview-subnav");
    if (!subnav) return;

    const overviewPanel = document.querySelector('[data-tab-panel="overview"]');
    const isOverviewVisible = overviewPanel && !overviewPanel.hidden;
    const links = Array.from(subnav.querySelectorAll('a[href^="#"]'));

    if (!isOverviewVisible) {
      links.forEach((link) => {
        link.classList.remove("is-active");
        link.removeAttribute("aria-current");
      });
      return;
    }

    const markerY = getStickyScrollOffset() + 8;
    let activeId = null;

    links.forEach((link) => {
      const id = link.getAttribute("href")?.slice(1);
      if (!id) return;
      const section = document.getElementById(id);
      if (!section) return;
      const rect = section.getBoundingClientRect();
      if (rect.top <= markerY) {
        activeId = id;
      }
    });

    if (!activeId && links.length) {
      const fallback = links[0].getAttribute("href");
      activeId = fallback ? fallback.slice(1) : null;
    }

    links.forEach((link) => {
      const id = link.getAttribute("href")?.slice(1);
      const active = id && id === activeId;
      link.classList.toggle("is-active", !!active);
      if (active) {
        link.setAttribute("aria-current", "true");
      } else {
        link.removeAttribute("aria-current");
      }
    });
  }

  function strings(lang) {
    return window.MGP2_CONTENT?.[lang] ?? window.MGP2_CONTENT.ja;
  }

  function getCurrentLang() {
    const fromStorage = localStorage.getItem(LANG_KEY);
    if (fromStorage === "ja" || fromStorage === "en") return fromStorage;
    return document.documentElement.lang === "en" ? "en" : "ja";
  }

  function detectAssetDevice() {
    const w = window.innerWidth || document.documentElement.clientWidth || 0;
    if (w <= DEVICE_BREAKPOINT_PHONE) return "phone";
    if (w <= DEVICE_BREAKPOINT_TABLET) return "tablet";
    return "desktop";
  }

  const DEVICE_FALLBACK_ORDER = {
    phone: ["phone", "tablet", "desktop"],
    tablet: ["tablet", "desktop", "phone"],
    desktop: ["desktop", "tablet", "phone"],
  };

  const LANG_SPECIFIC_ASSETS = new Set([
    "app-store-badge.svg",
  ]);

  const DEVICE_SPECIFIC_SHARED_ASSETS = new Set([
    "hero-01-main.png",
    "edition-free.png",
    "edition-standard.png",
    "usage-15-edition-free.png",
    "usage-16-edition-standard.png",
  ]);

  function resolveAssetPath(fileNameOrPath, lang, device) {
    if (!fileNameOrPath) return "";
    if (fileNameOrPath.includes("/")) return fileNameOrPath;
    if (LANG_SPECIFIC_ASSETS.has(fileNameOrPath)) {
      return `assets/${lang}/${fileNameOrPath}`;
    }
    if (DEVICE_SPECIFIC_SHARED_ASSETS.has(fileNameOrPath)) {
      return `assets/shared/${device}/${fileNameOrPath}`;
    }
    return `assets/shared/${fileNameOrPath}`;
  }

  function assetPathCandidates(fileName, lang, device) {
    const order = DEVICE_FALLBACK_ORDER[device] || ["desktop"];
    return order.map((d) => resolveAssetPath(fileName, lang, d));
  }

  /** 概要タブ figure 用 · 読込前のレイアウトシフト防止 */
  const OVERVIEW_ASSET_SIZE = {
    "amp-panel.png": [2100, 900],
    "amp-solid-state.png": [800, 500],
    "amp-tube.png": [800, 500],
    "amp-nam.png": [800, 500],
    "tone-match.png": [1600, 1200],
    "edition-free.png": [1600, 1000],
    "edition-standard.png": [1600, 1000],
  };

  const TOPIC_ASSET_SIZE = {
    "amp-nam.png": [800, 500],
    "dual-nam-ir.png": [2000, 1500],
    "tone-match.png": [1600, 1200],
  };

  function applyFigureAspectRatio(figure, width, height) {
    if (!figure || !(width > 0 && height > 0)) return;
    figure.style.aspectRatio = `${width} / ${height}`;
  }

  function attachResponsiveAssetImg(img, fileName, lang, device, options = {}) {
    const { figure, fallbackWidth, fallbackHeight, onLoaded } = options;
    const candidates = assetPathCandidates(fileName, lang, device);
    let index = 0;

    if (figure && fallbackWidth > 0 && fallbackHeight > 0) {
      applyFigureAspectRatio(figure, fallbackWidth, fallbackHeight);
    }

    const loadNext = () => {
      if (index >= candidates.length) {
        img.remove();
        if (figure) figure.classList.remove("media-slot--loaded");
        return;
      }
      img.src = candidates[index];
      index += 1;
    };

    img.onerror = loadNext;
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        applyFigureAspectRatio(figure, img.naturalWidth, img.naturalHeight);
      }
      if (figure) figure.classList.add("media-slot--loaded");
      onLoaded?.(img);
    };

    loadNext();
  }

  function hydrateOverviewFigures(lang, device) {
    document.querySelectorAll("[data-asset-file]").forEach((figure) => {
      const fileName = figure.dataset.assetFile;
      if (!fileName) return;

      const fileEl = figure.querySelector(".media-slot-file");
      if (fileEl) {
        fileEl.textContent = resolveAssetPath(fileName, lang, device);
      }

      let img = figure.querySelector("img[data-site-asset]");
      if (!img) {
        img = document.createElement("img");
        img.dataset.siteAsset = "true";
        img.loading = "lazy";
        img.decoding = "async";
        const titleEl = figure.querySelector(".media-slot-title");
        if (titleEl) img.alt = titleEl.textContent.trim();
        figure.insertBefore(img, figure.firstChild);
      }

      const [fw, fh] = OVERVIEW_ASSET_SIZE[fileName] || [];
      attachResponsiveAssetImg(img, fileName, lang, device, {
        figure,
        fallbackWidth: fw,
        fallbackHeight: fh,
      });
    });
  }

  function refreshAssetMedia(t) {
    const lang = getCurrentLang();
    renderHeroCarousel(t);
    renderTopics(t);
    hydrateOverviewFigures(lang, currentAssetDevice);
    renderUsageSections(t);
  }

  function applyI18n(lang) {
    const t = strings(lang);
    document.documentElement.lang = lang;

    const title = getNested(t, "meta.title");
    const desc = getNested(t, "meta.description");
    if (title) document.title = title;
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc && desc) metaDesc.setAttribute("content", desc);

    document.querySelectorAll("[data-i18n]").forEach((el) => {
      const value = getNested(t, el.dataset.i18n);
      if (value != null) el.textContent = value;
    });

    document.querySelectorAll("[data-i18n-html]").forEach((el) => {
      const value = getNested(t, el.dataset.i18nHtml);
      if (value != null) el.innerHTML = value;
    });

    document.querySelectorAll("[data-i18n-aria]").forEach((el) => {
      const value = getNested(t, el.dataset.i18nAria);
      if (value != null) el.setAttribute("aria-label", value);
    });

    document.querySelectorAll("[data-lang-btn]").forEach((btn) => {
      const active = btn.dataset.langBtn === lang;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", active ? "true" : "false");
    });

    updateStoreBadges(t);

    updateTabIndicator();
    syncStickyScrollOffset();
    renderChainFlow(t);
    refreshAssetMedia(t);

    if (window.MGP2_BLOG) {
      window.MGP2_BLOG.refresh(lang);
    }
  }

  function updateStoreBadges(t) {
    const targets = [
      {
        img: document.getElementById("hero-app-store-badge"),
        link: document.getElementById("hero-app-store-link"),
      },
      {
        img: document.getElementById("download-app-store-badge"),
        link: document.getElementById("download-app-store-link"),
      },
    ];

    const badgePath = t?.assets?.appStoreBadge;
    const badgeAlt = t?.download?.badgeAlt;
    const badgeAria = t?.download?.badgeAria;
    const appStoreUrl = t?.download?.appStoreUrl;

    targets.forEach(({ img, link }) => {
      if (!img || !link) return;
      if (badgePath) img.src = `assets/${badgePath}`;
      if (badgeAlt) img.alt = badgeAlt;
      if (badgeAria) link.setAttribute("aria-label", badgeAria);
      link.href = appStoreUrl || "#";
    });
  }

  function appendUsageSubheading(block, entry) {
    const heading = document.createElement("h3");
    heading.className = "usage-subheading";

    const emoji = entry.icon === "tip" ? "💡" : entry.icon;
    if (emoji) {
      heading.classList.add("usage-subheading--marked");
      const mark = document.createElement("span");
      mark.className = "usage-subheading__mark";
      mark.setAttribute("aria-hidden", "true");
      mark.textContent = emoji;
      heading.append(mark);
    }

    const label = document.createElement("span");
    label.className = "usage-subheading__label";
    label.textContent = entry.text || "";
    heading.appendChild(label);
    block.appendChild(heading);
  }

  function createUsageImageFigure(item, lang, device) {
    const figure = document.createElement("figure");
    figure.className = "media-slot media-slot--usage usage-figure";

    const resolvedPath = resolveAssetPath(item.file || "", lang, device);

    const img = document.createElement("img");
    img.alt = item.alt || "";
    img.loading = "lazy";
    img.decoding = "async";
    attachResponsiveAssetImg(img, item.file || "", lang, device, {
      figure,
      fallbackWidth: item.width,
      fallbackHeight: item.height,
    });

    const caption = document.createElement("figcaption");
    caption.className = "media-slot-empty";

    const visualTitle = document.createElement("span");
    visualTitle.className = "media-slot-title";
    visualTitle.textContent = item.title || item.file || "IMAGE";

    const visualFile = document.createElement("span");
    visualFile.className = "media-slot-file media-slot-file--compact";
    visualFile.textContent = resolvedPath;

    caption.append(visualTitle, visualFile);

    if (item.hint) {
      const visualHint = document.createElement("span");
      visualHint.className = "media-slot-hint media-slot-hint--compact";
      visualHint.textContent = item.hint;
      caption.appendChild(visualHint);
    }

    if (item.width) img.width = item.width;
    if (item.height) img.height = item.height;

    figure.append(img, caption);
    return figure;
  }

  function getUsageEntries(section) {
    if (Array.isArray(section.blocks) && section.blocks.length > 0) {
      return section.blocks;
    }
    if (Array.isArray(section.points) && section.points.length > 0) {
      return section.points;
    }
    return [];
  }

  function renderUsageSectionBody(section, block, lang, device) {
    const entries = getUsageEntries(section);
    if (!entries.length) return;

    let list = null;

    const flushList = () => {
      if (list && list.childNodes.length > 0) {
        block.appendChild(list);
      }
      list = null;
    };

    const ensureList = () => {
      if (!list) {
        list = document.createElement("ul");
        list.className = "bullet";
      }
      return list;
    };

    entries.forEach((entry) => {
      if (entry?.type === "subheading") {
        flushList();
        appendUsageSubheading(block, entry);
        return;
      }

      if (entry?.type === "text") {
        flushList();
        const paragraph = document.createElement("p");
        paragraph.className = "usage-text";
        paragraph.textContent = entry.text || "";
        block.appendChild(paragraph);
        return;
      }

      if (entry?.type === "image") {
        const item = document.createElement("li");
        item.className = "usage-bullet-image";
        item.appendChild(createUsageImageFigure(entry, lang, device));
        ensureList().appendChild(item);
        return;
      }

      const text = entry?.type === "point" ? entry.text : entry;
      if (typeof text === "string" && text) {
        const item = document.createElement("li");
        item.textContent = text;
        ensureList().appendChild(item);
      }
    });

    flushList();
  }

  function renderUsageSections(t) {
    const container = document.getElementById("usage-sections");
    if (!container) return;

    container.innerHTML = "";
    const sections = Array.isArray(t?.usage?.sections) ? t.usage.sections : [];
    const lang = getCurrentLang();
    const device = currentAssetDevice;

    sections.forEach((section) => {
      const block = document.createElement("article");
      block.className = "info-card usage-section";

      const heading = document.createElement("h2");
      heading.textContent = section.title || "";
      block.appendChild(heading);

      if (section.lead) {
        const intro = document.createElement("p");
        intro.className = "usage-section-lead";
        intro.textContent = section.lead;
        block.appendChild(intro);
      }

      renderUsageSectionBody(section, block, lang, device);

      container.appendChild(block);
    });
  }

  function renderChainFlow(t) {
    const container = document.getElementById("chain-flow");
    if (!container) return;

    container.innerHTML = "";
    const steps = Array.isArray(t?.chain?.steps) ? t.chain.steps : [];
    steps.forEach((step, idx) => {
      const pill = document.createElement("span");
      pill.className = "chain-step";
      pill.textContent = step;
      container.appendChild(pill);

      if (idx < steps.length - 1) {
        const arrow = document.createElement("span");
        arrow.className = "chain-arrow";
        arrow.setAttribute("aria-hidden", "true");
        arrow.textContent = "→";
        container.appendChild(arrow);
      }
    });

    const flowAria = t?.chain?.flowAria;
    if (flowAria) container.setAttribute("aria-label", flowAria);
  }

  function renderTopics(t) {
    const list = document.getElementById("topics-list");
    if (!list) return;
    list.innerHTML = "";

    const lang = getCurrentLang();
    const device = currentAssetDevice;
    const items = Array.isArray(t?.topics?.items) ? t.topics.items : [];
    items.forEach((item, idx) => {
      const row = document.createElement("div");
      row.className = idx % 2 === 1 ? "split-block topic-row topic-row--reverse" : "split-block topic-row";

      const figure = document.createElement("figure");
      figure.className = "media-slot media-slot--feature";

      const caption = document.createElement("figcaption");
      caption.className = "media-slot-empty";

      const visualTitle = document.createElement("span");
      visualTitle.className = "media-slot-title";
      visualTitle.textContent = item.badge || "TOPIC";

      const visualFile = document.createElement("span");
      visualFile.className = "media-slot-file";
      const resolvedPath = resolveAssetPath(item.visualFile || "topic-image.png", lang, device);
      visualFile.textContent = resolvedPath;

      const visualHint = document.createElement("span");
      visualHint.className = "media-slot-hint";
      visualHint.textContent = item.visualHint || "";

      caption.append(visualTitle, visualFile, visualHint);

      const img = document.createElement("img");
      img.alt = item.title || "Topic";
      img.loading = "lazy";
      img.decoding = "async";
      const topicFile = item.visualFile || "topic-image.png";
      const [tw, th] = TOPIC_ASSET_SIZE[topicFile] || [2000, 1500];
      attachResponsiveAssetImg(img, topicFile, lang, device, {
        figure,
        fallbackWidth: tw,
        fallbackHeight: th,
      });
      figure.append(img, caption);

      const card = document.createElement("article");
      card.className = "topic-copy";

      const title = document.createElement("h2");
      title.className = "topic-title";
      title.textContent = item.title || "";

      const body = document.createElement("p");
      body.className = "section-lead";
      body.textContent = item.body || "";

      card.append(title, body);

      if (Array.isArray(item.points) && item.points.length > 0) {
        const ul = document.createElement("ul");
        ul.className = "bullet";
        item.points.forEach((point) => {
          const li = document.createElement("li");
          li.textContent = point;
          ul.appendChild(li);
        });
        card.appendChild(ul);
      }

      row.append(figure, card);
      list.appendChild(row);
    });
  }

  function stopHeroCarousel() {
    if (heroTimer !== null) {
      clearInterval(heroTimer);
      heroTimer = null;
    }
  }

  function stopHeroSlideAnimation() {
    if (heroAnimId !== null) {
      cancelAnimationFrame(heroAnimId);
      heroAnimId = null;
    }
  }

  function startHeroCarousel() {
    stopHeroCarousel();
    if (heroState.slides.length > 1 && !heroPausedByHover) {
      heroTimer = setInterval(() => activateHeroSlide(heroState.index + 1), HERO_CAROUSEL_MS);
    }
  }

  function activateHeroSlide(nextIndex) {
    const total = heroState.slides.length;
    if (!total) return;
    const prevIndex = heroState.index;
    const resolvedIndex = ((nextIndex % total) + total) % total;
    heroState.index = resolvedIndex;

    const track = document.getElementById("hero-carousel-track");
    const dots = document.getElementById("hero-carousel-dots");
    const counter = document.getElementById("hero-carousel-counter");
    if (!track || !dots || !counter) return;

    const slideWidth = track.clientWidth || 1;
    const fromX = -prevIndex * slideWidth;
    const toX = -resolvedIndex * slideWidth;
    stopHeroSlideAnimation();

    if (Math.abs(toX - fromX) < 1) {
      track.style.transform = `translateX(${toX}px)`;
      heroAnimId = null;
    } else {
      const startedAt = performance.now();
      const duration = prefersReducedMotion() ? 0 : HERO_SLIDE_DURATION_MS;
      function step(now) {
        if (duration <= 0) {
          track.style.transform = `translateX(${toX}px)`;
          heroAnimId = null;
          return;
        }
        const t = Math.min((now - startedAt) / duration, 1);
        const eased = easeOutExpo(t);
        const x = fromX + (toX - fromX) * eased;
        track.style.transform = `translateX(${x}px)`;
        if (t < 1) {
          heroAnimId = requestAnimationFrame(step);
        } else {
          heroAnimId = null;
        }
      }
      heroAnimId = requestAnimationFrame(step);
    }

    track.querySelectorAll(".hero-carousel__slide").forEach((slide, idx) => {
      slide.setAttribute("aria-hidden", idx === heroState.index ? "false" : "true");
    });
    dots.querySelectorAll(".hero-carousel__dot").forEach((dot, idx) => {
      dot.classList.toggle("is-active", idx === heroState.index);
    });
    counter.textContent = `${heroState.index + 1} / ${total}`;
    syncHeroCarouselAspect(resolvedIndex);
  }

  function syncHeroCarouselAspect(index) {
    const carousel = document.getElementById("hero-carousel");
    const track = document.getElementById("hero-carousel-track");
    if (!carousel || !track) return;

    const slide = track.children[index];
    const img = slide?.querySelector("img");
    const meta = heroState.slides[index];
    const w = img?.naturalWidth || meta?.width || 2400;
    const h = img?.naturalHeight || meta?.height || 900;
    applyFigureAspectRatio(carousel, w, h);
  }

  function renderHeroCarousel(t) {
    const track = document.getElementById("hero-carousel-track");
    const dots = document.getElementById("hero-carousel-dots");
    const counter = document.getElementById("hero-carousel-counter");
    if (!track || !dots || !counter) return;

    stopHeroCarousel();
    track.innerHTML = "";
    dots.innerHTML = "";

    const lang = getCurrentLang();
    const device = currentAssetDevice;
    const slides = Array.isArray(t?.hero?.slides) ? t.hero.slides : [];
    heroState = { slides, index: 0 };
    const carousel = document.getElementById("hero-carousel");

    if (!slides.length) {
      counter.textContent = "";
      if (carousel) carousel.classList.add("hero-carousel--single");
      stopHeroSlideAnimation();
      return;
    }

    slides.forEach((slide, idx) => {
      const holder = document.createElement("div");
      holder.className = "hero-carousel__slide";
      holder.setAttribute("aria-hidden", idx === 0 ? "false" : "true");

      const img = document.createElement("img");
      img.alt = slide.alt || "MGP-2 visual";
      img.loading = idx === 0 ? "eager" : "lazy";
      img.decoding = "async";
      attachResponsiveAssetImg(img, slide.src, lang, device, {
        fallbackWidth: slide.width,
        fallbackHeight: slide.height,
        onLoaded: () => {
          if (carousel) carousel.classList.add("media-slot--loaded");
          if (idx === heroState.index) syncHeroCarouselAspect(idx);
        },
      });
      holder.appendChild(img);
      track.appendChild(holder);

      if (slides.length > 1) {
        const dot = document.createElement("button");
        dot.type = "button";
        dot.className = "hero-carousel__dot";
        if (idx === 0) dot.classList.add("is-active");
        dot.setAttribute("aria-label", `slide ${idx + 1}`);
        dot.addEventListener("click", () => {
          activateHeroSlide(idx);
          startHeroCarousel();
        });
        dots.appendChild(dot);
      }
    });

    if (slides.length > 1) {
      counter.textContent = `1 / ${slides.length}`;
    } else {
      counter.textContent = "";
    }
    if (carousel) {
      carousel.classList.toggle("hero-carousel--single", slides.length <= 1);
    }
    stopHeroSlideAnimation();
    track.style.transform = "translateX(0px)";
    syncHeroCarouselAspect(0);

    const prevBtn = document.getElementById("hero-carousel-prev");
    const nextBtn = document.getElementById("hero-carousel-next");

    if (prevBtn) {
      prevBtn.onclick = () => {
        activateHeroSlide(heroState.index - 1);
        startHeroCarousel();
      };
    }
    if (nextBtn) {
      nextBtn.onclick = () => {
        activateHeroSlide(heroState.index + 1);
        startHeroCarousel();
      };
    }
    if (carousel) {
      carousel.onmouseenter = () => {
        heroPausedByHover = true;
        stopHeroCarousel();
      };
      carousel.onmouseleave = () => {
        heroPausedByHover = false;
        startHeroCarousel();
      };
    }

    startHeroCarousel();
  }

  function updateTabIndicator() {
    const track = document.querySelector(".site-tabs__track");
    const indicator = document.querySelector(".site-tabs__indicator");
    const active = document.querySelector(".site-tab[aria-selected='true']");
    if (!track || !indicator || !active) return;

    const width = active.offsetWidth;
    const x = active.offsetLeft;
    indicator.style.width = `${width}px`;
    indicator.style.transform = `translateX(${x}px)`;
    indicator.classList.add("is-ready");
  }

  function setLang(lang, { pushHistory = true } = {}) {
    localStorage.setItem(LANG_KEY, lang);
    applyI18n(lang);
    if (pushHistory) {
      const url = new URL(location.href);
      url.searchParams.set("lang", lang);
      history.replaceState(null, "", url);
    }
  }

  function showTab(tab, { scrollTarget = null, scrollToTabs = false } = {}) {
    const active = TABS.includes(tab) ? tab : "overview";

    document.querySelectorAll("[data-tab-panel]").forEach((panel) => {
      const isActive = panel.dataset.tabPanel === active;
      panel.hidden = !isActive;
    });

    document.querySelectorAll("[data-tab]").forEach((btn) => {
      const selected = btn.dataset.tab === active;
      btn.setAttribute("aria-selected", selected ? "true" : "false");
      btn.tabIndex = selected ? 0 : -1;
    });

    const subnav = document.getElementById("overview-subnav");
    if (subnav) subnav.hidden = active !== "overview";

    syncStickyScrollOffset();
    requestAnimationFrame(updateTabIndicator);

    if (scrollTarget) {
      const el = document.getElementById(scrollTarget);
      if (el) {
        afterLayout(() => {
          afterLayout(() => smoothScrollToElement(el));
        });
      }
      return;
    }

    if (scrollToTabs) {
      const tabsEl = document.querySelector(".site-tabs");
      if (tabsEl) {
        afterLayout(() => smoothScrollToElement(tabsEl, { align: "start" }));
      }
    }

    // syncArticlesPanel(active);
    requestAnimationFrame(updateOverviewNavActive);
  }

  function navigateFromHash() {
    const hash = location.hash.replace(/^#/, "");
    const tab = resolveTab();
    const scrollTarget = OVERVIEW_ANCHORS.has(hash) ? hash : null;
    showTab(tab, { scrollTarget });
    // syncArticlesPanel(tab);
  }

  function setTab(tab, { scrollToTabs = true } = {}) {
    const active = TABS.includes(tab) ? tab : "overview";
    const current = location.hash.replace(/^#/, "");
    if (current !== active) {
      updateHash(active);
    } else {
      showTab(active, { scrollToTabs });
    }
  }

  /*
  function openArticle(postId) {
    const prefix = window.MGP2_BLOG?.ARTICLE_HASH_PREFIX ?? "article-";
    const hash = `${prefix}${postId}`;
    const url = `${location.pathname}${location.search}#${hash}`;
    if (location.hash.replace(/^#/, "") !== hash) {
      history.pushState(null, "", url);
    }
    showTab("articles", { scrollToTabs: true });
    syncArticlesPanel("articles");
  }

  function setArticlesTab({ scrollToTabs = true } = {}) {
    setTab("articles", { scrollToTabs });
  }

  window.MGP2_openArticle = openArticle;
  window.MGP2_setArticlesTab = setArticlesTab;
  */

  function initTabs() {
    document.querySelectorAll("[data-tab]").forEach((btn) => {
      btn.addEventListener("click", () => setTab(btn.dataset.tab));
    });

    document.querySelectorAll("[data-lang-btn]").forEach((btn) => {
      btn.addEventListener("click", () => setLang(btn.dataset.langBtn));
    });

    window.addEventListener("hashchange", navigateFromHash);
    window.addEventListener("popstate", navigateFromHash);
    window.addEventListener("resize", () => {
      syncStickyScrollOffset();
      updateTabIndicator();
      updateOverviewNavActive();
      const nextDevice = detectAssetDevice();
      if (nextDevice !== currentAssetDevice) {
        currentAssetDevice = nextDevice;
        refreshAssetMedia(strings(getCurrentLang()));
      }
    });

    let navTicking = false;
    window.addEventListener(
      "scroll",
      () => {
        if (navTicking) return;
        navTicking = true;
        requestAnimationFrame(() => {
          updateOverviewNavActive();
          navTicking = false;
        });
      },
      { passive: true }
    );

    document.querySelectorAll("#overview-subnav a[href^='#']").forEach((link) => {
      link.addEventListener("click", (e) => {
        const id = link.getAttribute("href").slice(1);
        if (!id) return;
        e.preventDefault();
        updateHash(id);
      });
    });

    document.querySelectorAll('a[href^="#"]').forEach((link) => {
      if (link.closest("#overview-subnav")) return;
      link.addEventListener("click", (e) => {
        const id = link.getAttribute("href").slice(1);
        const isArticle = id.startsWith(window.MGP2_BLOG?.ARTICLE_HASH_PREFIX ?? "article-");
        if (!id || (!TABS.includes(id) && !OVERVIEW_ANCHORS.has(id) && !isArticle)) return;
        e.preventDefault();
        updateHash(id);
      });
    });
  }

  function initBackToTop() {
    const btn = document.getElementById("back-to-top");
    if (!btn) return;

    const threshold = 480;
    let ticking = false;

    function updateVisibility() {
      const show = getScrollY() > threshold;
      btn.hidden = false;
      btn.classList.toggle("is-visible", show);
      ticking = false;
    }

    window.addEventListener(
      "scroll",
      () => {
        if (!ticking) {
          ticking = true;
          requestAnimationFrame(updateVisibility);
        }
      },
      { passive: true }
    );

    btn.addEventListener("click", () => {
      smoothScrollToTop();
    });

    updateVisibility();
  }

  async function init() {
    if (!window.MGP2_CONTENT) return;
    currentAssetDevice = detectAssetDevice();
    initTabs();
    initBackToTop();
    syncStickyScrollOffset();
    navigateFromHash();

    const explicit = resolveExplicitLang();
    if (explicit) {
      setLang(explicit, { pushHistory: false });
      return;
    }

    // 国判定の間はタイムゾーンで仮表示（オフライン時のフォールバック兼用）
    applyI18n(fallbackLangByTimezone());

    try {
      const detected = await detectLangFromCountry();
      setLang(detected, { pushHistory: false });
    } catch (_) {
      setLang(fallbackLangByTimezone(), { pushHistory: false });
    }

    requestAnimationFrame(updateTabIndicator);
    requestAnimationFrame(updateOverviewNavActive);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
