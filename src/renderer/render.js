// Draws a document onto a canvas. The editor preview, the gallery and the
// exported file all come through here, so what you see is what you export.
import {
  WIDTH, HEIGHT, CORNERS, DEFAULT_FRAMING, slotAsset, layerText, resolveColor, resolveFont, fitText, lineString,
} from './model.js';

const images = new Map(); // data URL -> Promise<HTMLImageElement>
const ready = new WeakMap(); // asset object -> decoded image

export function loadImage(src) {
  if (!images.has(src)) {
    const img = new Image();
    img.src = src;
    images.set(src, img.decode().then(() => img));
    if (images.size > 60) images.delete(images.keys().next().value);
  }
  return images.get(src);
}

/** Decode images and load fonts so that draw() can then run synchronously. */
export async function prepare(doc) {
  const jobs = doc.layers.map((l) => slotAsset(doc, l)).filter((a) => a && !ready.has(a))
    .map(async (a) => { ready.set(a, await loadImage(a.data).catch(() => null)); });
  for (const layer of doc.layers) {
    if (layer.type !== 'text') continue;
    const { family, weight } = resolveFont(layer, doc.style);
    const text = layerText(doc, layer);
    if (text) jobs.push(document.fonts.load(`${weight} 40px "${family}"`, text).catch(() => {}));
  }
  await Promise.all(jobs);
}

const hexAlpha = (hex, alpha) => {
  const base = hex.length === 9 ? parseInt(hex.slice(7), 16) / 255 : 1;
  return hex.slice(0, 7) + Math.round(alpha * base * 255).toString(16).padStart(2, '0');
};

function paint(ctx, fill, style, x, y, w, h) {
  if (typeof fill === 'string') return resolveColor(fill, style);
  let g;
  if (fill.type === 'radial') {
    g = ctx.createRadialGradient(x + w / 2, y + h / 2, 0, x + w / 2, y + h / 2, Math.hypot(w, h) / 2);
  } else {
    const a = (fill.angle * Math.PI) / 180;
    const reach = (Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a))) / 2;
    const [cx, cy, dx, dy] = [x + w / 2, y + h / 2, Math.cos(a) * reach, Math.sin(a) * reach];
    g = ctx.createLinearGradient(cx - dx, cy - dy, cx + dx, cy + dy);
  }
  for (const s of fill.stops) g.addColorStop(s.at, hexAlpha(resolveColor(s.color, style), s.alpha));
  return g;
}

// Canvas shadows ignore the transform, so scale them with it by hand.
function setShadow(ctx, shadow, style, scale) {
  if (!shadow) return;
  ctx.shadowColor = hexAlpha(resolveColor(shadow.color, style), shadow.alpha);
  ctx.shadowBlur = shadow.blur * scale;
  ctx.shadowOffsetX = shadow.x * scale;
  ctx.shadowOffsetY = shadow.y * scale;
}
const clearShadow = (ctx) => { ctx.shadowColor = 'transparent'; };

const cornerRadii = (radius, corners = 'all') => (corners === 'all' ? radius
  : CORNERS.slice(1).map((c) => (c === corners ? radius : 0)));

/** Skew slants the left and right edges: positive leans like "/". */
function outlinePath(ctx, { x, y, w, h, skew = 0, radius = 0, corners, mask }) {
  ctx.beginPath();
  if (mask === 'circle') ctx.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
  else if (skew) {
    const [l, r] = [Math.max(0, skew), Math.max(0, -skew)];
    ctx.moveTo(x + l, y); ctx.lineTo(x + w - r, y); ctx.lineTo(x + w - l, y + h); ctx.lineTo(x + r, y + h);
    ctx.closePath();
  } else ctx.roundRect(x, y, w, h, cornerRadii(Math.min(radius, w / 2, h / 2), corners));
}

function drawShape(ctx, layer, style, scale) {
  if (layer.blend) ctx.globalCompositeOperation = layer.blend;
  outlinePath(ctx, layer);
  if (layer.fill) {
    setShadow(ctx, layer.shadow, style, scale);
    ctx.fillStyle = paint(ctx, layer.fill, style, layer.x, layer.y, layer.w, layer.h);
    ctx.fill();
    clearShadow(ctx);
  }
  if (layer.stroke?.width) {
    ctx.strokeStyle = resolveColor(layer.stroke.color, style);
    ctx.lineWidth = layer.stroke.width;
    ctx.stroke();
  }
}

/** Where the picture lands inside its frame, given fit, zoom and pan. */
export function placeImage(iw, ih, layer, framing = DEFAULT_FRAMING) {
  const pick = layer.fit === 'contain' ? Math.min : Math.max;
  const k = pick(layer.w / iw, layer.h / ih) * framing.zoom;
  const [w, h] = [iw * k, ih * k];
  const slackY = layer.h - h;
  const baseY = layer.anchor === 'top' ? 0 : layer.anchor === 'bottom' ? slackY : slackY / 2;
  return {
    x: layer.x + (layer.w - w) / 2 + framing.x * layer.w,
    y: layer.y + baseY + framing.y * layer.h, w, h,
  };
}

function scratch(w, h) {
  const c = new OffscreenCanvas(Math.max(1, Math.ceil(w)), Math.max(1, Math.ceil(h)));
  return [c, c.getContext('2d')];
}

function drawImage(ctx, layer, doc, scale, showEmpty) {
  const { style } = doc;
  const asset = slotAsset(doc, layer);
  const img = asset && ready.get(asset);
  if (!img) {
    if (showEmpty && layer.slot === 'profile') drawPlaceholder(ctx, layer, style);
    return;
  }
  // Compose the picture on its own canvas, so masks and tints only touch it.
  // The margin leaves room for the outline.
  const o = layer.outline?.width ?? 0;
  const m = o + 2;
  const [c, g] = scratch((layer.w + m * 2) * scale, (layer.h + m * 2) * scale);
  g.scale(scale, scale);
  g.translate(m - layer.x, m - layer.y);

  const framing = (layer.slot && doc.framing[layer.slot]) || DEFAULT_FRAMING;
  const at = placeImage(img.naturalWidth, img.naturalHeight, layer, framing);
  const p = layer.slot === 'logo' ? { brightness: 1, contrast: 1, saturate: 1 } : style.photo;
  g.filter = [
    `brightness(${p.brightness})`, `contrast(${p.contrast})`,
    `saturate(${layer.grayscale ? 0 : p.saturate})`,
    layer.blur ? `blur(${layer.blur * scale}px)` : '',
  ].join(' ');
  g.imageSmoothingQuality = 'high';
  g.save();
  if (framing.flip) { g.translate(at.x * 2 + at.w, 0); g.scale(-1, 1); }
  g.drawImage(img, at.x, at.y, at.w, at.h);
  g.restore();
  g.filter = 'none';

  if (layer.tint) {
    g.globalCompositeOperation = 'source-atop';
    g.globalAlpha = layer.tint.amount;
    g.fillStyle = resolveColor(layer.tint.color, style);
    g.fillRect(layer.x, layer.y, layer.w, layer.h);
    g.globalAlpha = 1;
  }

  // Frame mask. "none" still clips to the frame: a photo never spills out of its box.
  g.globalCompositeOperation = 'destination-in';
  outlinePath(g, { ...layer, radius: layer.mask === 'rounded' ? layer.radius : 0 });
  g.fillStyle = '#000';
  g.fill();

  if (layer.fade) {
    const edges = [
      ['left', layer.x, 0, layer.x + layer.w * layer.fade.left, 0],
      ['right', layer.x + layer.w, 0, layer.x + layer.w * (1 - layer.fade.right), 0],
      ['top', 0, layer.y, 0, layer.y + layer.h * layer.fade.top],
      ['bottom', 0, layer.y + layer.h, 0, layer.y + layer.h * (1 - layer.fade.bottom)],
    ];
    for (const [edge, x0, y0, x1, y1] of edges) {
      if (!layer.fade[edge]) continue;
      const fade = g.createLinearGradient(x0, y0, x1, y1);
      fade.addColorStop(0, '#0000');
      fade.addColorStop(1, '#000');
      g.fillStyle = fade;
      g.fillRect(layer.x - m, layer.y - m, layer.w + m * 2, layer.h + m * 2);
    }
  }

  let result = c;
  if (o) {
    // Stamp the silhouette around a circle, colour it, then put the picture on top.
    // Works for framed photos and for cut-outs with a transparent background.
    const [oc, og] = scratch(c.width, c.height);
    const steps = 48;
    for (let i = 0; i < steps; i++) {
      const a = (i / steps) * Math.PI * 2;
      og.drawImage(c, Math.cos(a) * o * scale, Math.sin(a) * o * scale);
    }
    og.globalCompositeOperation = 'source-in';
    og.fillStyle = resolveColor(layer.outline.color, style);
    og.fillRect(0, 0, oc.width, oc.height);
    og.globalCompositeOperation = 'source-over';
    og.drawImage(c, 0, 0);
    result = oc;
  }
  setShadow(ctx, layer.shadow, style, scale);
  ctx.drawImage(result, layer.x - m, layer.y - m, result.width / scale, result.height / scale);
  clearShadow(ctx);
}

function drawPlaceholder(ctx, layer, style) {
  ctx.save();
  outlinePath(ctx, { ...layer, radius: layer.mask === 'rounded' ? layer.radius : 0 });
  ctx.clip();
  ctx.globalAlpha *= 0.28;
  ctx.fillStyle = style.palette.text;
  const unit = Math.min(layer.w * 0.9, layer.h * 0.8);
  const cx = layer.x + layer.w / 2;
  const bottom = layer.y + layer.h;
  ctx.beginPath();
  ctx.arc(cx, bottom - unit * 0.78, unit * 0.21, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx, bottom, unit * 0.42, unit * 0.48, 0, Math.PI, 0);
  ctx.fill();
  ctx.restore();
}

/** Text layout, shared by drawing and by the editor's selection box. */
export function layoutText(ctx, layer, doc) {
  const { family, weight } = resolveFont(layer, doc.style);
  const text = layerText(doc, layer);
  const font = (size) => `${layer.italic ? 'italic ' : ''}${weight} ${size}px "${family}", sans-serif`;
  const padX = layer.box?.padX ?? 0;
  const padY = layer.box?.padY ?? 0;
  const fit = fitText({
    text, w: layer.w - padX * 2, h: layer.h - padY * 2,
    max: layer.size, min: layer.minSize, lineHeight: layer.lineHeight,
    measureAt: (size) => {
      ctx.font = font(size);
      ctx.letterSpacing = `${layer.tracking * size}px`;
      // Tracking also adds a gap after the last letter; leave that out.
      return (s) => ctx.measureText(s).width - (s ? layer.tracking * size : 0);
    },
  });
  return { ...fit, text, font: font(fit.size), padX, padY };
}

function drawText(ctx, layer, doc, scale) {
  const { style } = doc;
  const t = layoutText(ctx, layer, doc);
  if (!t.text.trim()) return;
  ctx.font = t.font;
  ctx.letterSpacing = `${layer.tracking * t.size}px`;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  const step = t.size * layer.lineHeight;
  const height = t.lines.length * step;
  const slack = layer.h - t.padY * 2 - height;
  const top = layer.y + t.padY + (layer.valign === 'top' ? 0 : layer.valign === 'bottom' ? slack : slack / 2);
  const inner = layer.w - t.padX * 2;
  const offset = (width) => (layer.align === 'right' ? inner - width : layer.align === 'center' ? (inner - width) / 2 : 0);
  // Centre capitals within each line, so text sits true in boxes whatever the font.
  const caps = ctx.measureText('H').actualBoundingBoxAscent;

  if (layer.box) {
    setShadow(ctx, layer.shadow, style, scale);
    ctx.fillStyle = resolveColor(layer.box.color, style);
    ctx.beginPath();
    ctx.roundRect(layer.x + offset(t.width), top - t.padY, t.width + t.padX * 2, height + t.padY * 2, cornerRadii(layer.box.radius, layer.box.corners));
    ctx.fill();
    clearShadow(ctx);
  }
  const passes = [];
  if (layer.stroke?.width) passes.push('stroke');
  passes.push('fill');
  passes.forEach((pass, passIndex) => {
    if (passIndex === 0 && !layer.box) setShadow(ctx, layer.shadow, style, scale);
    t.lines.forEach((line, i) => {
      const width = ctx.measureText(lineString(line)).width - layer.tracking * t.size;
      let x = layer.x + t.padX + offset(width);
      const y = top + i * step + (step + caps) / 2;
      line.forEach((word, wi) => {
        for (const part of word) {
          if (pass === 'stroke') {
            ctx.lineJoin = 'round';
            ctx.lineWidth = layer.stroke.width * 2;
            ctx.strokeStyle = resolveColor(layer.stroke.color, style);
            ctx.strokeText(part.text, x, y);
          } else {
            ctx.fillStyle = resolveColor(part.accent ? layer.accentColor : layer.color, style);
            ctx.fillText(part.text, x, y);
          }
          x += ctx.measureText(part.text).width;
        }
        if (wi < line.length - 1) x += ctx.measureText(' ').width;
      });
    });
    clearShadow(ctx);
  });
}

/** Synchronous; call prepare(doc) first. */
export function draw(canvas, doc, { width = WIDTH, showEmpty = false } = {}) {
  const scale = width / WIDTH;
  canvas.width = width;
  canvas.height = Math.round(HEIGHT * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = doc.style.palette.background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const layer of doc.layers) {
    if (layer.hidden) continue;
    ctx.save();
    ctx.scale(scale, scale);
    ctx.globalAlpha = layer.opacity;
    if (layer.rotation) {
      ctx.translate(layer.x + layer.w / 2, layer.y + layer.h / 2);
      ctx.rotate((layer.rotation * Math.PI) / 180);
      ctx.translate(-layer.x - layer.w / 2, -layer.y - layer.h / 2);
    }
    if (layer.type === 'shape') drawShape(ctx, layer, doc.style, scale);
    else if (layer.type === 'image') drawImage(ctx, layer, doc, scale, showEmpty);
    else drawText(ctx, layer, doc, scale);
    ctx.restore();
  }
}

export async function render(canvas, doc, options) {
  await prepare(doc);
  draw(canvas, doc, options);
}

export const MAX_JPEG_BYTES = 2_000_000;

/** PNG is exact. JPEG steps quality down until it is under YouTube's classic 2 MB limit. */
export async function exportBlob(doc, type) {
  const canvas = new OffscreenCanvas(WIDTH, HEIGHT);
  await render(canvas, doc);
  if (type === 'image/png') return canvas.convertToBlob({ type });
  let blob;
  for (const quality of [0.95, 0.9, 0.85, 0.75, 0.6]) {
    blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    if (blob.size <= MAX_JPEG_BYTES) break;
  }
  return blob;
}
