"use strict";

// Layout uses the 2048 px Photoshop template. Both views scale these coordinates.
const SIZE = 2048;
const MAX_LINE_WIDTH = SIZE - 112;
const LINE_HEIGHT = 84;
const PADDING = 33;
const HALF_BAND = 75;
const $ = id => document.getElementById(id);
const scene = $("scene");
const frame = $("frame");
const caption = $("caption");
const linesBox = $("lines");
const ribbon = $("ribbon");
const measure = $("measure");
const save = $("save");
const fileInput = $("file");
const fileError = $("file-error");
const status = $("status");
const segmenter = typeof Intl.Segmenter === "function"
  ? new Intl.Segmenter("ru", { granularity: "grapheme" }) : null;

let photo = null;
let generation = 0;
let loading = false;
let exporting = false;
let fontReady = false;
let lines = [];
let position = "top";
let bandHeight = 0;
let downloadUrl = null;
let downloadTimer = 0;

// Approximate the original purple opacity mask. Each edge stays 75 px high
// while the strip between the edges grows with additional lines.
const colorStops = [[0, 1], [.25, .97], [.43, .85], [.62, .60], [.77, .31], [.88, .12], [1, 0]];
const color = alpha => `rgba(184,52,202,${alpha})`;
const cssStops = colorStops.map(([at, alpha]) => `${color(alpha)} ${at * 100}%`).join(", ");
const radiusX = SIZE * .60;
const centerX = SIZE * .515;

function gradientParts(height) {
  const mid = height - 2 * HALF_BAND;
  return [
    { y: 0, height: HALF_BAND, center: HALF_BAND, radius: 185 },
    { y: HALF_BAND, height: mid, center: mid / 2, radius: 1000000 },
    { y: HALF_BAND + mid, height: HALF_BAND, center: 0, radius: 185 }
  ].filter(part => part.height > 0);
}

function fits(text) {
  measure.textContent = text;
  return measure.getBoundingClientRect().width <= MAX_LINE_WIDTH;
}

function wrapCaption(text) {
  const result = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.trim().split(/\s+/u)) {
      const candidate = line ? `${line} ${word}` : word;
      if (fits(candidate)) {
        line = candidate;
        continue;
      }
      if (line) result.push(line);
      line = word;
      if (fits(word)) continue;
      line = "";
      const letters = segmenter ? segmenter.segment(word) : word;
      for (const item of letters) {
        const letter = item.segment ?? item;
        if (line && !fits(line + letter)) {
          result.push(line);
          line = "";
        }
        line += letter;
      }
    }
    result.push(line);
  }
  measure.textContent = "";
  return result;
}

function updateControls() {
  save.disabled = !photo || !fontReady || loading || exporting || !lines.length || bandHeight > SIZE;
}

function render() {
  lines = fontReady && caption.value.trim() ? wrapCaption(caption.value) : [];
  bandHeight = lines.length * LINE_HEIGHT + 2 * PADDING;
  ribbon.hidden = !lines.length;
  ribbon.classList.toggle("bottom", position === "bottom");
  linesBox.replaceChildren();
  for (const text of lines) {
    const row = document.createElement("div");
    row.className = "caption-line";
    const baseline = document.createElement("i");
    baseline.className = "baseline";
    row.append(text, baseline);
    linesBox.append(row);
  }
  const shading = $("shading");
  shading.replaceChildren();
  if (lines.length) {
    for (const part of gradientParts(bandHeight)) {
      const strip = document.createElement("div");
      strip.style.top = part.y + "px";
      strip.style.height = part.height + "px";
      strip.style.backgroundImage = `radial-gradient(ellipse ${radiusX}px ${part.radius}px at ${centerX}px ${part.center}px, ${cssStops})`;
      shading.append(strip);
    }
  }
  if (bandHeight > SIZE) status.textContent = "Подпись выше фотографии. Сократите текст или уберите пустые строки.";
  updateControls();
}

function scalePreview() {
  scene.style.transform = `scale(${frame.getBoundingClientRect().width / SIZE})`;
}
new ResizeObserver(scalePreview).observe(frame);
scalePreview();

async function openFile(file) {
  if (!file || exporting) return;
  const version = ++generation;
  fileError.textContent = "";
  const url = URL.createObjectURL(file);
  let adopted = false;
  loading = true;
  updateControls();
  status.textContent = "Открываем фото…";
  try {
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
      throw new Error("Выберите фотографию в формате JPG, PNG или WebP.");
    const img = new Image();
    img.src = url;
    await img.decode().catch(() => { throw new Error("Не удалось прочитать изображение. Попробуйте другой файл."); });
    if (version !== generation) return;
    if (img.naturalWidth !== img.naturalHeight)
      throw new Error(`Фото ${img.naturalWidth} × ${img.naturalHeight} не подходит. Выберите квадратное фото или обрежьте это до пропорций 1:1 и загрузите снова.`);
    const old = photo;
    img.id = "photo";
    img.alt = "Выбранная фотография";
    $("photo").replaceWith(img);
    photo = { img, url, name: file.name };
    adopted = true;
    if (old) URL.revokeObjectURL(old.url);
    $("file-info").textContent = `${file.name} · ${img.naturalWidth} × ${img.naturalHeight}`;
    $("file-row").hidden = false;
    $("empty").hidden = true;
    scene.hidden = false;
    status.textContent = "";
    render();
  } catch (error) {
    if (version === generation) {
      status.textContent = "";
      fileError.textContent = error.message;
      fileError.scrollIntoView({ block: "nearest", behavior: "instant" });
    }
  } finally {
    if (!adopted) URL.revokeObjectURL(url);
    if (version === generation) {
      loading = false;
      updateControls();
    }
  }
}

function clearEditor() {
  generation++;
  loading = false;
  $("photo").removeAttribute("src");
  if (photo) URL.revokeObjectURL(photo.url);
  photo = null;
  fileInput.value = "";
  fileError.textContent = "";
  caption.value = "";
  $("file-info").textContent = "";
  $("file-row").hidden = true;
  scene.hidden = true;
  $("empty").hidden = false;
  render();
}

function drawPhoto(canvas) {
  const size = photo.img.naturalWidth;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Браузеру не удалось подготовить JPG.");
  ctx.scale(size / SIZE, size / SIZE);
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, SIZE, SIZE);
  ctx.drawImage(photo.img, 0, 0, SIZE, SIZE);
  ctx.translate(0, position === "top" ? 0 : SIZE - bandHeight);
  for (const part of gradientParts(bandHeight)) {
    ctx.save();
    ctx.translate(centerX, part.y + part.center);
    ctx.scale(radiusX, part.radius);
    const gradient = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    for (const [at, alpha] of colorStops) gradient.addColorStop(at, color(alpha));
    ctx.fillStyle = gradient;
    ctx.fillRect(-centerX / radiusX, -part.center / part.radius, SIZE / radiusX, part.height / part.radius);
    ctx.restore();
  }
  const fontStyle = getComputedStyle(measure);
  ctx.font = `${fontStyle.fontWeight} ${fontStyle.fontSize} ${fontStyle.fontFamily}`;
  ctx.fillStyle = "white";
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  for (const [i, line] of lines.entries()) {
    const baseline = linesBox.children[i].lastElementChild.offsetTop;
    ctx.fillText(line, SIZE / 2, PADDING + i * LINE_HEIGHT + baseline);
  }
}

function releaseDownload() {
  clearTimeout(downloadTimer);
  if (downloadUrl) URL.revokeObjectURL(downloadUrl);
  downloadUrl = null;
}

async function download() {
  if (save.disabled) return;
  exporting = true;
  updateControls();
  status.textContent = "Готовим JPG…";
  const canvas = document.createElement("canvas");
  const version = generation;
  try {
    drawPhoto(canvas);
    const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", .95));
    if (version !== generation) return;
    if (!blob) throw new Error("Не удалось создать JPG. Попробуйте фото меньшего разрешения.");
    const link = document.createElement("a");
    releaseDownload();
    downloadUrl = URL.createObjectURL(blob);
    link.href = downloadUrl;
    link.download = photo.name.replace(/\.[^.]+$/, "") + "-подпись.jpg";
    document.body.append(link);
    link.click();
    link.remove();
    // Let the browser take ownership of the download before releasing the Blob.
    downloadTimer = setTimeout(releaseDownload, 30000);
    clearEditor();
    status.textContent = "Скачивание началось. Можно выбрать следующее фото.";
  } catch (error) {
    status.textContent = error.message;
  } finally {
    canvas.width = canvas.height = 0;
    exporting = false;
    updateControls();
  }
}

for (const id of ["choose", "replace"]) $(id).onclick = () => fileInput.click();
fileInput.onchange = () => {
  const file = fileInput.files[0];
  fileInput.value = "";
  openFile(file);
};
for (const type of ["dragover", "drop"]) {
  window.addEventListener(type, event => {
    if (event.dataTransfer.types.includes("Files")) event.preventDefault();
  });
}
frame.ondragover = event => {
  event.preventDefault();
  frame.classList.add("dragging");
};
frame.ondragleave = () => frame.classList.remove("dragging");
frame.ondrop = event => {
  event.preventDefault();
  frame.classList.remove("dragging");
  openFile(event.dataTransfer.files[0]);
};
caption.oninput = () => { status.textContent = ""; render(); };
for (const radio of document.querySelectorAll('input[name="position"]')) {
  radio.onchange = () => { position = radio.value; render(); };
}
save.onclick = download;
window.addEventListener("pagehide", () => { clearEditor(); releaseDownload(); status.textContent = ""; });
async function loadCaptionFont() {
  if (location.protocol === "file:") {
    const localFont = new FontFace("CaptionFutura", 'url("fonts/FuturaMediumC.ttf")');
    try {
      await localFont.load();
      document.fonts.add(localFont);
      document.documentElement.style.setProperty("--caption-font", "69px CaptionFutura, sans-serif");
      return;
    } catch {
      // The public checkout includes Jost; the original font is optional locally.
    }
  }
  await document.fonts.load("500 69px CaptionJost");
}

loadCaptionFont().then(() => {
  fontReady = true;
  render();
}).catch(() => { status.textContent = "Не удалось загрузить шрифт подписи. Перезагрузите страницу."; });
