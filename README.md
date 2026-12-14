# filp

A free, open-source PDF flipbook for the web, built on [PDF.js](https://github.com/mozilla/pdf.js) and [StPageFlip](https://github.com/Nodlik/StPageFlip). Plain JavaScript, no build step.

**[Live demo](https://bb4rn.github.io/filp/demo/)**

## Quick start

Paste this into any page. No install or build step; everything loads from jsDelivr.

```html
<script type="importmap">
  {
    "imports": {
      "pdfjs-dist": "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/build/pdf.mjs",
      "page-flip/": "https://cdn.jsdelivr.net/npm/page-flip@2.0.7/"
    }
  }
</script>
<link rel="stylesheet" href="https://cdn.jsdelivr.net/gh/bb4rn/filp@main/src/filp.css" />
<script type="module" src="https://cdn.jsdelivr.net/gh/bb4rn/filp@main/src/element.js"></script>

<pdf-flipbook src="brochure.pdf" pdfjs-url="https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/"></pdf-flipbook>
```

`@main` follows the latest code on `main`. The PDF must come from the same site, or from a server that allows cross-origin requests.

## Install

filp is installed from GitHub, not the npm registry:

```sh
npm install github:bb4rn/filp
```

## Usage

```js
import { createFlipbook, setPdfjsUrl } from "filp";
import "filp/filp.css";

setPdfjsUrl("/node_modules/pdfjs-dist/"); // see "PDF.js files"

const book = await createFlipbook(document.getElementById("book"), {
  source: "/brochure.pdf", // a URL, ArrayBuffer or Uint8Array
});

book.on("pagechange", ({ visiblePages, pageCount }) => {});
book.next();
book.prev();
book.goTo(5);
await book.destroy();
```

Or as a web component:

```js
import "filp/element";
```

```html
<pdf-flipbook src="/brochure.pdf" pdfjs-url="/node_modules/pdfjs-dist/"></pdf-flipbook>
```

Every option below is also an attribute in kebab-case (`start-page`, `hard-cover`, …), except `engine`; `source` is `src`. Set a boolean to `"false"` to turn it off. The element fires `filp-ready`, `filp-pagechange` and `filp-error`.

### Without a bundler

Map the package names with an import map:

```html
<script type="importmap">
  {
    "imports": {
      "filp": "/node_modules/filp/src/index.js",
      "filp/": "/node_modules/filp/src/",
      "pdfjs-dist": "/node_modules/pdfjs-dist/build/pdf.mjs",
      "page-flip/": "/node_modules/page-flip/"
    }
  }
</script>
```

The demo in `demo/` works this way.

## PDF.js files

PDF.js loads its worker, and the decoders, fonts and colour profiles that scanned and non-Latin PDFs need, from the `pdfjs-dist` package folder. Serve that folder and pass its URL to `setPdfjsUrl()` or the `pdfjsUrl` option. A CDN works too, if the version matches: `https://cdn.jsdelivr.net/npm/pdfjs-dist@<version>/`.

## Options

| Option               | Default          |                                                                    |
| -------------------- | ---------------- | ------------------------------------------------------------------ |
| `source`             | required         | URL of the PDF, or its bytes                                       |
| `pdfjsUrl`           |                  | URL of the `pdfjs-dist` folder                                     |
| `startPage`          | `1`              | Page to open at                                                    |
| `showCover`          | `true`           | Show the first page alone                                          |
| `hardCover`          | `false`          | Make the front and back cover sheets stiff                         |
| `fit`                | `"width"`        | `"contain"` fits the book inside the container's width and height  |
| `singlePageOnNarrow` | `true`           | Show one page at a time on narrow containers                       |
| `singlePageBelow`    | `640`            | Container width (px) below which one page is shown                 |
| `flippingTime`       | `700`            | Flip duration (ms)                                                 |
| `preload`            | `2`              | Spreads to render around the current one                           |
| `maxPixelRatio`      | `2`              | Cap on render resolution                                           |
| `keyboard`           | `true`           | Arrow keys, Page Up/Down, Home and End move between pages          |
| `label`              | `"PDF flipbook"` | Accessible name                                                    |
| `engine`             | StPageFlip       | A custom page-turning engine (see `src/engine.js`)                 |

Page numbers are one-based. A turning page can reach outside the book; if that makes your page scroll, set `overflow: hidden` on a surrounding element. Theme with the `--filp-page-background` and `--filp-placeholder` custom properties.

## Development

```sh
npm install
python3 -m http.server
```

Open http://localhost:8000/demo/.

## License

MIT
