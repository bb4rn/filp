import { PageFlip } from "page-flip/dist/js/page-flip.module.js";

/**
 * The flip engine is the only part of filp that knows how pages turn.
 * Everything else (PDF loading, rendering, the public API) talks to this
 * interface, so the StPageFlip adapter can be patched, forked or replaced
 * without breaking users.
 */

/**
 * @typedef {object} FlipEngineOptions
 * @property {number} pageWidth Natural page width in CSS pixels. Only the aspect ratio matters.
 * @property {number} pageHeight Natural page height in CSS pixels.
 * @property {boolean} showCover Show the first page alone, like a book cover.
 * @property {number} flippingTime Flip animation duration in milliseconds.
 * @property {boolean} usePortrait Switch to single-page view on narrow containers.
 * @property {number} portraitBelow Container width in CSS pixels below which a single page is shown.
 * @property {number} startIndex Zero-based page index to open at.
 */

/**
 * @typedef {object} PageSize
 * @property {number} width
 * @property {number} height
 */

/**
 * @typedef {object} FlipEngine
 * @property {(container: HTMLElement, pages: HTMLElement[], options: FlipEngineOptions) => void} mount
 *   Take over `container` and lay out `pages`. The engine owns their positioning from now on.
 * @property {() => void} next
 * @property {() => void} prev
 * @property {(index: number, animate: boolean) => void} goTo Go to a zero-based page index.
 * @property {() => number} currentIndex Zero-based index of the current page (the left page of a spread).
 * @property {() => boolean} isSpread Whether two pages are shown side by side.
 * @property {() => PageSize | null} pageSize On-screen size of a single page in CSS pixels, or null before layout.
 * @property {(listener: (index: number) => void) => () => void} onChange Called after a flip with the new index.
 * @property {(listener: () => void) => () => void} onLayout Called when switching between single page and spread.
 * @property {() => void} update Recalculate the layout after the container was resized.
 * @property {() => void} destroy
 */

/**
 * FlipEngine backed by StPageFlip (https://github.com/Nodlik/StPageFlip, MIT).
 * @implements {FlipEngine}
 */
export class StPageFlipEngine {
  /** @type {PageFlip | null} */
  #book = null;
  /** @type {Set<(index: number) => void>} */
  #changeListeners = new Set();
  /** @type {Set<() => void>} */
  #layoutListeners = new Set();

  /**
   * @param {HTMLElement} container
   * @param {HTMLElement[]} pages
   * @param {FlipEngineOptions} options
   */
  mount(container, pages, options) {
    // StPageFlip rewrites the element it is given, so give it its own.
    const wrapper = document.createElement("div");
    wrapper.className = "filp-engine";
    container.appendChild(wrapper);

    const book = new PageFlip(wrapper, {
      width: options.pageWidth,
      height: options.pageHeight,
      size: "stretch",
      // StPageFlip shows one page when the container is narrower than 2 x minWidth.
      minWidth: Math.max(options.portraitBelow / 2, 1),
      maxWidth: 4000,
      minHeight: 1,
      maxHeight: 4000,
      startPage: options.startIndex,
      showCover: options.showCover,
      flippingTime: options.flippingTime,
      usePortrait: options.usePortrait,
      maxShadowOpacity: 0.5,
    });

    book.on("flip", (e) => this.#changeListeners.forEach((l) => l(e.data)));
    book.on("changeOrientation", () => this.#layoutListeners.forEach((l) => l()));
    book.loadFromHTML(pages);
    fixHardPageOffset(book);
    // loadFromHTML builds the UI, which also applies minWidth as a CSS min-width.
    // That would make narrow containers overflow; filp only wants the threshold.
    wrapper.style.minWidth = "0";
    wrapper.style.minHeight = "0";
    this.#book = book;
  }

  next() {
    this.#book?.flipNext();
  }

  prev() {
    this.#book?.flipPrev();
  }

  /**
   * @param {number} index
   * @param {boolean} animate
   */
  goTo(index, animate) {
    const book = this.#book;
    if (!book) return;
    if (animate) {
      book.flip(index);
    } else {
      book.turnToPage(index);
      // turnToPage does not emit "flip", so report the change ourselves.
      const current = book.getCurrentPageIndex();
      this.#changeListeners.forEach((l) => l(current));
    }
  }

  /** @returns {number} */
  currentIndex() {
    return this.#book?.getCurrentPageIndex() ?? 0;
  }

  /** @returns {boolean} */
  isSpread() {
    return this.#book?.getOrientation() === "landscape";
  }

  /** @returns {PageSize | null} */
  pageSize() {
    if (!this.#book) return null;
    const rect = this.#book.getBoundsRect();
    if (!rect || rect.pageWidth <= 0) return null;
    return { width: rect.pageWidth, height: rect.height };
  }

  /**
   * @param {(index: number) => void} listener
   * @returns {() => void}
   */
  onChange(listener) {
    this.#changeListeners.add(listener);
    return () => this.#changeListeners.delete(listener);
  }

  /**
   * @param {() => void} listener
   * @returns {() => void}
   */
  onLayout(listener) {
    this.#layoutListeners.add(listener);
    return () => this.#layoutListeners.delete(listener);
  }

  update() {
    this.#book?.update();
  }

  destroy() {
    this.#changeListeners.clear();
    this.#layoutListeners.clear();
    if (!this.#book) return;
    stopRenderLoop(this.#book);
    // Also removes the wrapper it was mounted on.
    this.#book.destroy();
    this.#book = null;
  }
}

const STOP = new Error("filp: StPageFlip render loop stopped");

/**
 * StPageFlip runs a requestAnimationFrame loop that destroy() never stops, so a
 * destroyed book keeps drawing (and hiding pages) forever. The loop ends only if a
 * frame throws, so make the next frame throw, and keep that error out of the console.
 * @param {PageFlip} book
 */
function stopRenderLoop(book) {
  if (!stopRenderLoop.listening) {
    window.addEventListener("error", (e) => e.error === STOP && e.preventDefault());
    stopRenderLoop.listening = true;
  }
  /** @type {any} */ (book.getRender()).render = () => {
    throw STOP;
  };
}
stopRenderLoop.listening = false;

/** StPageFlip's PageOrientation.LEFT. */
const LEFT = 0;

/**
 * StPageFlip draws a turning hard page on the left as if the book started at the
 * container's left edge. When the book is centered (fit: "contain"), that page
 * comes loose from the spine. Shift it by the book's real offset. The fix goes on
 * StPageFlip's page class, once.
 * @param {PageFlip} book
 */
function fixHardPageOffset(book) {
  const proto = Object.getPrototypeOf(book.getPage(0));
  if (proto.filpFixed) return;
  const drawHard = proto.drawHard;
  proto.drawHard = function (/** @type {string} */ style) {
    drawHard.call(this, style);
    const left = this.render.getRect().left;
    if (this.orientation === LEFT && left) {
      this.element.style.transform = `translate3d(${left}px, 0, 0) rotateY(${this.state.hardDrawingAngle}deg)`;
    }
  };
  proto.filpFixed = true;
}
