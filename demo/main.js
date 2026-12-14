import { createFlipbook, setPdfjsUrl } from "../src/index.js";

setPdfjsUrl(new URL("../node_modules/pdfjs-dist/", import.meta.url));

const $ = (id) => document.getElementById(id);
const main = document.querySelector("main");
let book = null;

async function open(source) {
  await book?.destroy();
  $("status").textContent = "Loading…";
  try {
    book = await createFlipbook($("book"), { source, hardCover: true, fit: "contain" });
    const show = ({ visiblePages, pageCount }) => ($("status").textContent = `${visiblePages.join("–")} / ${pageCount}`);
    book.on("pagechange", show);
    book.on("error", ({ error, page }) => console.error(`filp: page ${page} failed`, error));
    show(book);
    // Focus so the arrow keys work right away, without showing the keyboard focus ring.
    $("book").focus({ focusVisible: false });
  } catch (error) {
    book = null;
    $("status").textContent = "Could not open PDF";
    console.error(error);
  }
}

async function openFile(file) {
  if (file?.type === "application/pdf") await open(await file.arrayBuffer());
}

$("prev").onclick = () => book?.prev();
$("next").onclick = () => book?.next();
$("file").onchange = (e) => openFile(e.target.files[0]);
main.ondragover = (e) => {
  e.preventDefault();
  main.classList.add("dragging");
};
main.ondragleave = () => main.classList.remove("dragging");
main.ondrop = (e) => {
  e.preventDefault();
  main.classList.remove("dragging");
  openFile(e.dataTransfer.files[0]);
};

open(new URL("./sample.pdf", import.meta.url).href);
