import { StPageFlipEngine } from "./engine.js";
import { PdfDocument, isCancellation } from "./pdf.js";

/** @typedef {import("./engine.js").FlipEngine} FlipEngine */
/** @typedef {import("./engine.js").PageSize} PageSize */
/** @typedef {import("./pdf.js").PdfSource} PdfSource */
/** @typedef {import("./pdf.js").PageRender} PageRender */

/**
 * @typedef {object} FlipbookOptions
 * @property {PdfSource} source URL of the PDF, or its bytes.
 * @property {string | URL} [pdfjsUrl] Where the pdfjs-dist folder is served. Not needed if you called setPdfjsUrl().
 * @property {number} [startPage] One-based page to open at. Default 1.
 * @property {boolean} [showCover] Show the first page alone, like a book cover. Default true.
 * @property {boolean} [hardCover] Make the front and back cover sheets stiff, like a hardcover. Default false.
 * @property {number} [flippingTime] Flip animation duration in milliseconds. Default 700.
 * @property {boolean} [singlePageOnNarrow] Show one page at a time when the container is narrow. Default true.
 * @property {number} [singlePageBelow] Container width in CSS pixels below which one page is shown. Default 640.
 * @property {"width" | "contain"} [fit] "width": the book fills the container's width and sets its own
 *   height. "contain": the book fits inside the container's width and height, so the container needs a
 *   height. Default "width".
 * @property {number} [preload] Spreads to render ahead of and behind the current one. Default 2.
 * @property {boolean} [keyboard] Turn pages with the arrow, Page Up/Down, Home and End keys. Default true.
 * @property {number} [maxPixelRatio] Upper bound for the render resolution, to keep memory use in check. Default 2.
 * @property {string} [label] Accessible name of the flipbook. Default "PDF flipbook".
 * @property {FlipEngine} [engine] Swap in another page-turning engine. Defaults to StPageFlip.
 */

/**
 * @typedef {object} PageChangeDetail
 * @property {number} page One-based number of the current page (the left page of a spread).
 * @property {number[]} visiblePages One-based numbers of every page on screen.
 * @property {number} pageCount
 */

/**
 * @typedef {object} FlipbookEvents
 * @property {{ pageCount: number }} ready
 * @property {PageChangeDetail} pagechange
 * @property {{ error: unknown, page?: number }} error
 */

/**
 * @typedef {object} PageSlot
 * @property {HTMLElement} element
 * @property {HTMLElement} content
 * @property {HTMLCanvasElement | null} canvas
 * @property {PageSize | null} renderedBox Page box the current canvas was rendered for.
 * @property {PageRender | null} task
 * @property {PageSize | null} taskBox
 */

const MAX_CONCURRENT_RENDERS = 2;
/** Re-render a page once its on-screen size differs from its render by more than this. */
const RERENDER_THRESHOLD = 0.15;

/**
 * A PDF shown as a flipbook. Create one with `createFlipbook()` or `Flipbook.create()`,
 * not with `new`, because loading the PDF is asynchronous.
 */
export class Flipbook {
  /** @type {HTMLElement} */
  container;
  /** @type {Required<Omit<FlipbookOptions, "source" | "pdfjsUrl" | "engine">>} */
  #options;
  /** @type {FlipEngine} */
  #engine;
  /** @type {PdfDocument | null} */
  #doc = null;
  /** @type {PageSlot[]} */
  #slots = [];
  /** @type {number[]} */
  #queue = [];
  #running = 0;
  /** @type {Map<string, Set<(detail: any) => void>>} */
  #listeners = new Map();
  /** @type {Array<() => void>} */
  #cleanup = [];
  /** @type {HTMLElement | null} */
  #liveRegion = null;
  /** Visible pages last reported, so engine echoes do not repeat events. */
  #lastVisible = "";
  #destroyed = false;

  /**
   * Load a PDF into `container` and show it as a flipbook.
   * @param {HTMLElement} container
   * @param {FlipbookOptions} options
   * @returns {Promise<Flipbook>}
   */
  static async create(container, options) {
    const book = new Flipbook(container, options);
    await book.#load(options.source, options.pdfjsUrl);
    return book;
  }

  /**
   * Use `Flipbook.create()` instead.
   * @param {HTMLElement} container
   * @param {FlipbookOptions} options
   */
  constructor(container, options) {
    this.container = container;
    this.#engine = options.engine ?? new StPageFlipEngine();
    this.#options = {
      startPage: options.startPage ?? 1,
      showCover: options.showCover ?? true,
      hardCover: options.hardCover ?? false,
      flippingTime: options.flippingTime ?? 700,
      singlePageOnNarrow: options.singlePageOnNarrow ?? true,
      singlePageBelow: options.singlePageBelow ?? 640,
      fit: options.fit ?? "width",
      preload: options.preload ?? 2,
      keyboard: options.keyboard ?? true,
      maxPixelRatio: options.maxPixelRatio ?? 2,
      label: options.label ?? "PDF flipbook",
    };
  }

  /** One-based number of the current page. */
  get page() {
    return this.#engine.currentIndex() + 1;
  }

  get pageCount() {
    return this.#slots.length;
  }

  /** One-based numbers of every page on screen. */
  get visiblePages() {
    return this.#visibleIndices().map((i) => i + 1);
  }

  next() {
    this.#engine.next();
  }

  prev() {
    this.#engine.prev();
  }

  /**
   * Go to a one-based page number.
   * @param {number} page
   * @param {{ animate?: boolean }} [options]
   */
  goTo(page, { animate = true } = {}) {
    const index = clamp(Math.round(page) - 1, 0, this.pageCount - 1);
    this.#engine.goTo(index, animate);
  }

  /**
   * @template {keyof FlipbookEvents} K
   * @param {K} event
   * @param {(detail: FlipbookEvents[K]) => void} listener
   * @returns {() => void} A function that removes the listener.
   */
  on(event, listener) {
    let set = this.#listeners.get(event);
    if (!set) this.#listeners.set(event, (set = new Set()));
    set.add(listener);
    return () => this.off(event, listener);
  }

  /**
   * @template {keyof FlipbookEvents} K
   * @param {K} event
   * @param {(detail: FlipbookEvents[K]) => void} listener
   */
  off(event, listener) {
    this.#listeners.get(event)?.delete(listener);
  }

  /**
   * Tear everything down and release the PDF. The container is left empty.
   * @returns {Promise<void>}
   */
  async destroy() {
    if (this.#destroyed) return;
    this.#destroyed = true;
    this.#queue = [];
    for (const slot of this.#slots) {
      slot.task?.cancel();
      releaseCanvas(slot.canvas);
    }
    this.#cleanup.forEach((fn) => fn());
    this.#cleanup = [];
    this.#listeners.clear();
    this.#engine.destroy();
    this.#liveRegion?.remove();
    this.container.classList.remove("filp", "filp--contain");
    this.container.removeAttribute("aria-roledescription");
    this.#slots = [];
    const doc = this.#doc;
    this.#doc = null;
    await doc?.destroy();
  }

  /**
   * @param {PdfSource} source
   * @param {string | URL} [pdfjsUrl]
   */
  async #load(source, pdfjsUrl) {
    const doc = await PdfDocument.load(source, pdfjsUrl);
    if (this.#destroyed) {
      await doc.destroy();
      return;
    }
    this.#doc = doc;

    // The most common page shape sets the book's proportions. Pages of another
    // shape keep theirs and lean against the spine; nothing is stretched.
    const sizes = await Promise.all(Array.from({ length: doc.pageCount }, (_, i) => doc.pageSize(i)));
    const size = mostCommonShape(sizes);
    this.#setupContainer();
    this.#slots = Array.from({ length: doc.pageCount }, (_, i) => this.#createSlot(i, doc.pageCount));

    const engine = this.#engine;
    engine.mount(
      this.container,
      this.#slots.map((s) => s.element),
      {
        pageWidth: size.width,
        pageHeight: size.height,
        showCover: this.#options.showCover,
        flippingTime: this.#options.flippingTime,
        usePortrait: this.#options.singlePageOnNarrow,
        portraitBelow: this.#options.singlePageBelow,
        startIndex: clamp(this.#options.startPage - 1, 0, doc.pageCount - 1),
      },
    );
    this.#cleanup.push(
      engine.onChange(() => this.#handlePageChange()),
      engine.onLayout(() => this.#handlePageChange()),
    );
    this.#observeResize();
    if (this.#options.keyboard) this.#bindKeyboard();

    this.#emit("ready", { pageCount: doc.pageCount });
    this.#handlePageChange();
  }

  #setupContainer() {
    const c = this.container;
    c.classList.add("filp");
    if (this.#options.fit === "contain") c.classList.add("filp--contain");
    c.setAttribute("role", "region");
    c.setAttribute("aria-roledescription", "flipbook");
    if (!c.hasAttribute("aria-label")) c.setAttribute("aria-label", this.#options.label);
    if (this.#options.keyboard && !c.hasAttribute("tabindex")) c.tabIndex = 0;

    const live = document.createElement("div");
    live.className = "filp-sr-only";
    live.setAttribute("aria-live", "polite");
    c.appendChild(live);
    this.#liveRegion = live;
  }

  /**
   * @param {number} index
   * @param {number} count
   * @returns {PageSlot}
   */
  #createSlot(index, count) {
    const element = document.createElement("div");
    element.className = "filp-page is-loading";
    if (this.#options.hardCover && isCoverSheet(index, count, this.#options.showCover)) {
      element.dataset.density = "hard";
    }
    // Which side of the spine the page sits on in a spread, so a page narrower
    // than its box can lean against the spine.
    element.dataset.side = (index % 2 === 1) === this.#options.showCover ? "left" : "right";
    const content = document.createElement("div");
    content.className = "filp-page__content";
    content.setAttribute("role", "img");
    content.setAttribute("aria-label", `Page ${index + 1}`);
    element.appendChild(content);
    return { element, content, canvas: null, renderedBox: null, task: null, taskBox: null };
  }

  #handlePageChange() {
    this.#schedule();
    const visiblePages = this.visiblePages;
    const key = visiblePages.join(",");
    if (key === this.#lastVisible) return;
    this.#lastVisible = key;
    if (this.#liveRegion) {
      this.#liveRegion.textContent =
        visiblePages.length > 1
          ? `Pages ${visiblePages[0]} and ${visiblePages[1]} of ${this.pageCount}`
          : `Page ${visiblePages[0]} of ${this.pageCount}`;
    }
    this.#emit("pagechange", { page: this.page, visiblePages, pageCount: this.pageCount });
  }

  /** @returns {number[]} */
  #visibleIndices() {
    const current = this.#engine.currentIndex();
    if (!this.#engine.isSpread()) return [current];
    // With a cover, the first page stands alone; otherwise spreads start on even indices.
    if (this.#options.showCover && current === 0) return [0];
    const left = this.#options.showCover ? current - ((current + 1) % 2) : current - (current % 2);
    return [left, left + 1].filter((i) => i >= 0 && i < this.pageCount);
  }

  /** Decide which pages need rendering, in order of distance from the current page. */
  #schedule() {
    if (this.#destroyed || !this.#doc) return;
    const visible = this.#visibleIndices();
    const perSpread = this.#engine.isSpread() ? 2 : 1;
    const ahead = this.#options.preload * perSpread;
    const first = visible[0];
    const last = visible[visible.length - 1];
    const wantFrom = Math.max(0, first - ahead);
    const wantTo = Math.min(this.pageCount - 1, last + ahead);
    // Keep a little more than we render, so flipping back and forth does not thrash.
    const keepFrom = first - ahead - perSpread * 2;
    const keepTo = last + ahead + perSpread * 2;

    const box = this.#engine.pageSize();
    if (!box) return;
    /** @type {number[]} */
    const wanted = [];
    this.#slots.forEach((slot, i) => {
      if (i < keepFrom || i > keepTo) {
        this.#drop(slot);
        return;
      }
      if (i < wantFrom || i > wantTo) return;
      if (needsRender(slot.task ? slot.taskBox : slot.renderedBox, box)) {
        slot.task?.cancel();
        slot.task = null;
        wanted.push(i);
      }
    });

    /** @param {number} i */
    const distance = (i) => (i < first ? first - i : i > last ? i - last : 0);
    this.#queue = wanted.sort((a, b) => distance(a) - distance(b));
    this.#pump();
  }

  #pump() {
    while (this.#running < MAX_CONCURRENT_RENDERS && this.#queue.length > 0) {
      this.#renderSlot(/** @type {number} */ (this.#queue.shift()));
    }
  }

  /** @param {number} index */
  #renderSlot(index) {
    const doc = this.#doc;
    const box = this.#engine.pageSize();
    if (!doc || !box) return;
    const slot = this.#slots[index];
    const ratio = Math.min(window.devicePixelRatio || 1, this.#options.maxPixelRatio);
    const task = doc.render(index, box.width, box.height, ratio);
    slot.task = task;
    slot.taskBox = box;
    this.#running++;

    task.promise
      .then(({ canvas }) => {
        if (slot.task !== task || this.#destroyed) {
          releaseCanvas(canvas);
          return;
        }
        releaseCanvas(slot.canvas);
        slot.content.replaceChildren(canvas);
        slot.canvas = canvas;
        slot.renderedBox = box;
        slot.element.classList.remove("is-loading");
      })
      .catch((error) => {
        if (!isCancellation(error) && !this.#destroyed) this.#emit("error", { error, page: index + 1 });
      })
      .finally(() => {
        if (slot.task === task) slot.task = null;
        this.#running--;
        this.#pump();
      });
  }

  /** @param {PageSlot} slot */
  #drop(slot) {
    slot.task?.cancel();
    slot.task = null;
    if (!slot.canvas) return;
    releaseCanvas(slot.canvas);
    slot.canvas = null;
    slot.renderedBox = null;
    slot.content.replaceChildren();
    slot.element.classList.add("is-loading");
  }

  #observeResize() {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const observer = new ResizeObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        this.#engine.update();
        this.#schedule();
      }, 150);
    });
    observer.observe(this.container);
    this.#cleanup.push(() => {
      clearTimeout(timer);
      observer.disconnect();
    });
  }

  #bindKeyboard() {
    /** @param {KeyboardEvent} e */
    const onKey = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      switch (e.key) {
        case "ArrowRight":
        case "ArrowDown":
        case "PageDown":
          this.next();
          break;
        case "ArrowLeft":
        case "ArrowUp":
        case "PageUp":
          this.prev();
          break;
        case "Home":
          this.goTo(1);
          break;
        case "End":
          this.goTo(this.pageCount);
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    this.container.addEventListener("keydown", onKey);
    this.#cleanup.push(() => this.container.removeEventListener("keydown", onKey));
  }

  /**
   * @template {keyof FlipbookEvents} K
   * @param {K} event
   * @param {FlipbookEvents[K]} detail
   */
  #emit(event, detail) {
    this.#listeners.get(event)?.forEach((listener) => listener(detail));
  }
}

/**
 * Load a PDF into `container` and show it as a flipbook.
 * @param {HTMLElement} container
 * @param {FlipbookOptions} options
 * @returns {Promise<Flipbook>}
 */
export function createFlipbook(container, options) {
  return Flipbook.create(container, options);
}

/**
 * Whether a page is printed on the front or back cover sheet. A sheet turns as
 * one piece, so both of its sides must be equally stiff or the turn tears apart.
 * With a cover, sheets are pages (0,1), (2,3), …; without one, (0), (1,2), ….
 * @param {number} index
 * @param {number} count
 * @param {boolean} showCover
 */
function isCoverSheet(index, count, showCover) {
  /** @param {number} i */
  const sheet = (i) => (showCover ? Math.floor(i / 2) : Math.floor((i + 1) / 2));
  return sheet(index) === sheet(0) || sheet(index) === sheet(count - 1);
}

/**
 * Whether a page rendered for box `had` must render again for box `want`: when
 * its size or its shape changed noticeably. (CSS keeps the page's shape meanwhile.)
 * @param {PageSize | null} had
 * @param {PageSize} want
 */
function needsRender(had, want) {
  if (!had) return true;
  const resized = Math.abs(had.width - want.width) / want.width > RERENDER_THRESHOLD;
  const reshaped = Math.abs(had.width / had.height - want.width / want.height) > 0.01;
  return resized || reshaped;
}

/**
 * The size whose shape (width / height, to two decimals) most pages share.
 * @param {PageSize[]} sizes
 */
function mostCommonShape(sizes) {
  /** @type {Map<string, { size: PageSize, count: number }>} */
  const shapes = new Map();
  for (const size of sizes) {
    const key = (size.width / size.height).toFixed(2);
    const shape = shapes.get(key) ?? { size, count: 0 };
    shape.count++;
    shapes.set(key, shape);
  }
  return [...shapes.values()].reduce((a, b) => (b.count > a.count ? b : a)).size;
}

/**
 * @param {number} value
 * @param {number} min
 * @param {number} max
 */
function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

/**
 * Shrinking a canvas frees its backing memory right away instead of waiting for GC.
 * @param {HTMLCanvasElement | null} canvas
 */
function releaseCanvas(canvas) {
  if (!canvas) return;
  canvas.width = 0;
  canvas.height = 0;
}
