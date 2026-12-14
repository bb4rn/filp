import { GlobalWorkerOptions, RenderingCancelledException, getDocument } from "pdfjs-dist";

/** @typedef {string | URL | ArrayBuffer | Uint8Array} PdfSource */

/**
 * @typedef {object} PageRender
 * @property {Promise<{ canvas: HTMLCanvasElement }>} promise
 * @property {() => void} cancel
 */

/** Absolute URL of the pdfjs-dist folder, ending in "/". */
let pdfjsUrl = "";

/**
 * Tell filp where the pdfjs-dist package folder is served, for example
 * "/node_modules/pdfjs-dist/". PDF.js loads its worker from there, and the
 * decoders, fonts and colour profiles that scanned and non-Latin PDFs need.
 * Call this once before creating a flipbook.
 *
 * @param {string | URL} url
 */
export function setPdfjsUrl(url) {
  // Absolute, because the worker resolves relative URLs against its own location.
  pdfjsUrl = new URL(String(url).replace(/\/?$/, "/"), document.baseURI).href;
  GlobalWorkerOptions.workerSrc = `${pdfjsUrl}build/pdf.worker.min.mjs`;
}

/** A loaded PDF that renders pages on demand. Create it with `PdfDocument.load()`. */
export class PdfDocument {
  /** @type {import("pdfjs-dist").PDFDocumentProxy} */
  #doc;
  /** @type {import("pdfjs-dist").PDFDocumentLoadingTask} */
  #loadingTask;

  /**
   * @param {import("pdfjs-dist").PDFDocumentProxy} doc
   * @param {import("pdfjs-dist").PDFDocumentLoadingTask} loadingTask
   */
  constructor(doc, loadingTask) {
    this.#doc = doc;
    this.#loadingTask = loadingTask;
  }

  /**
   * @param {PdfSource} source
   * @param {string | URL} [url] The pdfjs-dist folder, if setPdfjsUrl() was not called.
   * @returns {Promise<PdfDocument>}
   */
  static async load(source, url) {
    if (url) setPdfjsUrl(url);
    if (!pdfjsUrl) {
      throw new Error(
        "filp: tell filp where pdfjs-dist is served with setPdfjsUrl() or the pdfjsUrl option. " +
          "See https://github.com/bb4rn/filp#pdfjs-files",
      );
    }
    const loadingTask = getDocument({
      ...(typeof source === "string" || source instanceof URL
        ? { url: String(source) }
        : // PDF.js transfers the buffer to the worker, so pass a copy and leave the caller's intact.
          { data: source instanceof Uint8Array ? source.slice() : new Uint8Array(source.slice(0)) }),
      wasmUrl: `${pdfjsUrl}wasm/`,
      cMapUrl: `${pdfjsUrl}cmaps/`,
      standardFontDataUrl: `${pdfjsUrl}standard_fonts/`,
      iccUrl: `${pdfjsUrl}iccs/`,
    });
    const doc = await loadingTask.promise;
    return new PdfDocument(doc, loadingTask);
  }

  /** @returns {number} */
  get pageCount() {
    return this.#doc.numPages;
  }

  /**
   * Zero-based page access; PDF.js counts from 1 and caches pages itself.
   * @param {number} index
   */
  page(index) {
    return this.#doc.getPage(index + 1);
  }

  /**
   * Natural size of a page in CSS pixels (PDF points at 96 dpi), rotation applied.
   * @param {number} index
   * @returns {Promise<{ width: number, height: number }>}
   */
  async pageSize(index) {
    const viewport = (await this.page(index)).getViewport({ scale: 1 });
    return { width: viewport.width, height: viewport.height };
  }

  /**
   * Render a page so it fits inside a box of `boxWidth` x `boxHeight` CSS pixels,
   * at `pixelRatio` device pixels per CSS pixel.
   *
   * @param {number} index
   * @param {number} boxWidth
   * @param {number} boxHeight
   * @param {number} pixelRatio
   * @returns {PageRender}
   */
  render(index, boxWidth, boxHeight, pixelRatio) {
    /** @type {import("pdfjs-dist").RenderTask | null} */
    let task = null;
    let cancelled = false;

    const promise = (async () => {
      const page = await this.page(index);
      if (cancelled) throw new RenderingCancelledException("Rendering cancelled");
      const natural = page.getViewport({ scale: 1 });
      // Fit the page in the box, keeping its shape.
      const fit = Math.min(boxWidth / natural.width, boxHeight / natural.height);
      const viewport = page.getViewport({ scale: fit * pixelRatio });

      const canvas = document.createElement("canvas");
      // Rounded down, so the page covers every pixel; the sub-pixel rest is cut off.
      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      // Exact, unrounded width, relative to the box so it still fits after small
      // resizes; a page the box's shape fills it with no sliver at the edges.
      // The aspect ratio keeps the page's own shape whatever the box: never stretched.
      canvas.style.width = `${((natural.width * fit) / boxWidth) * 100}%`;
      canvas.style.aspectRatio = `${natural.width} / ${natural.height}`;

      task = page.render({ canvas, viewport });
      await task.promise;
      return { canvas };
    })();

    return {
      promise,
      cancel() {
        cancelled = true;
        task?.cancel();
      },
    };
  }

  /** @returns {Promise<void>} */
  destroy() {
    // PDF.js v6 tears a document down through the task that loaded it.
    return this.#loadingTask.destroy();
  }
}

/**
 * @param {unknown} error
 * @returns {boolean}
 */
export function isCancellation(error) {
  return error instanceof RenderingCancelledException;
}
