import { Flipbook } from "./flipbook.js";

/** @typedef {import("./flipbook.js").FlipbookEvents} FlipbookEvents */

/**
 * <pdf-flipbook src="/brochure.pdf"></pdf-flipbook>
 *
 * Attributes: src, start-page, flipping-time, preload, single-page-below, max-pixel-ratio, label,
 * fit ("width" or "contain"), pdfjs-url, and the boolean attributes show-cover,
 * hard-cover, single-page-on-narrow and keyboard, which accept "false" to switch
 * off a default.
 *
 * Events (bubbling): filp-ready, filp-pagechange, filp-error, with the same
 * detail objects as Flipbook's events.
 *
 * Renders into its light DOM, so filp.css must be loaded on the page.
 */
export class PdfFlipbookElement extends HTMLElement {
  static observedAttributes = ["src"];

  /** @type {Flipbook | null} */
  #book = null;
  #loading = 0;

  /** The underlying Flipbook, once loaded. */
  get flipbook() {
    return this.#book;
  }

  next() {
    this.#book?.next();
  }

  prev() {
    this.#book?.prev();
  }

  /**
   * @param {number} page
   * @param {{ animate?: boolean }} [options]
   */
  goTo(page, options) {
    this.#book?.goTo(page, options);
  }

  connectedCallback() {
    if (!this.#book) void this.#load();
  }

  disconnectedCallback() {
    this.#loading++;
    void this.#book?.destroy();
    this.#book = null;
  }

  /**
   * @param {string} name
   * @param {string | null} oldValue
   * @param {string | null} newValue
   */
  attributeChangedCallback(name, oldValue, newValue) {
    if (!this.isConnected || oldValue === newValue) return;
    void this.#load();
  }

  async #load() {
    const src = this.getAttribute("src");
    const attempt = ++this.#loading;
    await this.#book?.destroy();
    this.#book = null;
    if (!src) return;

    /** @param {string} name */
    const bool = (name) => {
      const value = this.getAttribute(name);
      return value === null ? undefined : value !== "false";
    };
    /** @param {string} name */
    const num = (name) => {
      const value = this.getAttribute(name);
      return value === null ? undefined : Number(value);
    };

    try {
      const book = await Flipbook.create(this, {
        source: src,
        pdfjsUrl: this.getAttribute("pdfjs-url") ?? undefined,
        startPage: num("start-page"),
        flippingTime: num("flipping-time"),
        preload: num("preload"),
        singlePageBelow: num("single-page-below"),
        maxPixelRatio: num("max-pixel-ratio"),
        label: this.getAttribute("label") ?? undefined,
        fit: this.getAttribute("fit") === "contain" ? "contain" : undefined,
        showCover: bool("show-cover"),
        hardCover: bool("hard-cover"),
        singlePageOnNarrow: bool("single-page-on-narrow"),
        keyboard: bool("keyboard"),
      });
      // A newer load or a disconnect started while this one was in flight.
      if (attempt !== this.#loading) {
        await book.destroy();
        return;
      }
      this.#book = book;
      book.on("pagechange", (detail) => this.#fire("pagechange", detail));
      book.on("error", (detail) => this.#fire("error", detail));
      this.#fire("ready", { pageCount: book.pageCount });
      this.#fire("pagechange", { page: book.page, visiblePages: book.visiblePages, pageCount: book.pageCount });
    } catch (error) {
      if (attempt === this.#loading) this.#fire("error", { error });
    }
  }

  /**
   * @template {keyof FlipbookEvents} K
   * @param {K} name
   * @param {FlipbookEvents[K]} detail
   */
  #fire(name, detail) {
    this.dispatchEvent(new CustomEvent(`filp-${name}`, { detail, bubbles: true }));
  }
}

if (!customElements.get("pdf-flipbook")) {
  customElements.define("pdf-flipbook", PdfFlipbookElement);
}
