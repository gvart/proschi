import { getRectOfNodes, type Node } from 'reactflow';
import { track } from '../../services/metrics';

const PADDING = 32;

export function fileNameFor(title: string | undefined, extension: string): string {
  const base =
    (title ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'diagram';
  return `${base}.${extension}`;
}

/** Every download of the editor (images, .proschi files, the backup) goes through here, so it counts as an `export`. */
export function downloadUrl(url: string, fileName: string) {
  track('export');
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
}

export function downloadText(text: string, fileName: string) {
  downloadBlob(new Blob([text], { type: 'text/plain;charset=utf-8' }), fileName);
}

export function downloadBlob(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  downloadUrl(url, fileName);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function paperColor(): string {
  const channels = getComputedStyle(document.documentElement).getPropertyValue('--c-paper').trim();
  return channels ? `rgb(${channels})` : '#ffffff';
}

/** A PNG's pixel ratio: 2× on every plan, 3× on Pro (pro_exports, ExportMenu.tsx). */
export type PngScale = 2 | 3;
const PNG_SCALE: PngScale = 2;

/** Space between the diagram and the legend in an exported image. */
const LEGEND_GAP = 32;

/**
 * Renders the whole diagram (not just the visible part) to PNG or SVG.
 * `nodes` must be React Flow's internal nodes so nested positions are absolute.
 * A `legend` element (the canvas's legend panel) is copied to the right of the
 * diagram, aligned with its bottom. A PNG at another `scale` than 2× is
 * named `<name>@<scale>x.png`.
 */
export async function exportImage(format: 'png' | 'svg', nodes: Node[], viewport: HTMLElement, fileName: string, legend?: HTMLElement, scale: PngScale = PNG_SCALE) {
  // html-to-image is only needed here, so it loads on the first export.
  const { toPng, toSvg } = await import('html-to-image');
  const bounds = { ...getRectOfNodes(nodes) };
  const copy = legend ? placeLegend(legend, viewport, bounds) : undefined;
  const restore = inlineSvgStyles(viewport);
  try {
    await renderImage(format, viewport, bounds, fileName, toPng, toSvg, scale);
  } finally {
    restore();
    copy?.remove();
  }
}

/** What the stylesheet may set on the shapes and labels inside an SVG. */
const SVG_STYLES = [
  'display', 'visibility', 'opacity', 'color',
  'fill', 'fill-opacity', 'stroke', 'stroke-width', 'stroke-opacity', 'stroke-dasharray', 'stroke-linecap', 'stroke-linejoin', 'paint-order',
  'font-family', 'font-size', 'font-weight', 'font-style', 'letter-spacing', 'text-anchor', 'dominant-baseline',
];

/**
 * Writes the computed style of everything inside the viewport's SVGs (the
 * connections and their labels) inline, and returns what undoes it.
 * html-to-image copies an <svg> whole, with its own computed style but not its
 * descendants': in the image, which has no stylesheet, a line would lose its
 * stroke and a label's background turn black. The page looks the same meanwhile.
 */
function inlineSvgStyles(viewport: HTMLElement): () => void {
  // All read before any is written, so the browser computes the styles once.
  const read = Array.from(viewport.querySelectorAll<SVGElement>('svg *'))
    .filter((element) => element instanceof SVGElement)
    .map((element) => {
      const computed = getComputedStyle(element);
      return { element, values: SVG_STYLES.map((name) => [name, computed.getPropertyValue(name)] as const) };
    });
  const undo: (() => void)[] = [];
  for (const { element, values } of read) {
    const { style } = element;
    for (const [name, value] of values) {
      const before = style.getPropertyValue(name);
      const priority = style.getPropertyPriority(name);
      style.setProperty(name, value, priority);
      const written = style.getPropertyValue(name);
      undo.push(() => {
        // Changed meanwhile (React drew it again): the newer value stays.
        if (style.getPropertyValue(name) !== written) return;
        if (before) style.setProperty(name, before, priority);
        else style.removeProperty(name);
      });
    }
  }
  return () => undo.forEach((step) => step());
}

/** Puts a copy of the legend into the viewport at the diagram's bottom right and grows `bounds` to take it in. */
function placeLegend(legend: HTMLElement, viewport: HTMLElement, bounds: { x: number; y: number; width: number; height: number }): HTMLElement {
  const copy = legend.cloneNode(true) as HTMLElement;
  copy.style.position = 'absolute';
  // The whole legend, not the scrolled panel.
  copy.style.maxHeight = 'none';
  // As wide as on screen: placed absolutely, it would otherwise shrink and wrap its labels.
  copy.style.width = `${legend.offsetWidth}px`;
  copy.style.left = `${bounds.x + bounds.width + LEGEND_GAP}px`;
  viewport.appendChild(copy);
  const { offsetWidth: w, offsetHeight: h } = copy;
  const top = Math.min(bounds.y, bounds.y + bounds.height - h);
  copy.style.top = `${bounds.y + bounds.height - h}px`;
  bounds.width += LEGEND_GAP + w;
  bounds.height += bounds.y - top;
  bounds.y = top;
  return copy;
}

async function renderImage(
  format: 'png' | 'svg',
  viewport: HTMLElement,
  bounds: { x: number; y: number; width: number; height: number },
  fileName: string,
  toPng: typeof import('html-to-image').toPng,
  toSvg: typeof import('html-to-image').toSvg,
  scale: PngScale,
) {
  const width = Math.ceil(bounds.width + PADDING * 2);
  const height = Math.ceil(bounds.height + PADDING * 2);
  const options = {
    // The page's paper colour, so a dark-theme export keeps its contrast.
    backgroundColor: paperColor(),
    width,
    height,
    style: {
      width: `${width}px`,
      height: `${height}px`,
      transform: `translate(${PADDING - bounds.x}px, ${PADDING - bounds.y}px) scale(1)`,
    },
  };
  const url = format === 'png' ? await toPng(viewport, { ...options, pixelRatio: scale }) : await toSvg(viewport, options);
  downloadUrl(url, format === 'png' && scale !== PNG_SCALE ? fileName.replace(/\.png$/, `@${scale}x.png`) : fileName);
}

/** The size link previews show (Open Graph's 1.91:1). */
export const PREVIEW_WIDTH = 1200;
export const PREVIEW_HEIGHT = 630;
/** A small diagram is not blown up past this. */
const PREVIEW_MAX_ZOOM = 1.5;

/** Bytes of the image a base64 data URL holds. */
export const dataUrlBytes = (url: string): number => Math.floor(((url.length - url.indexOf(',') - 1) * 3) / 4);

/**
 * The transform that fits `bounds` centred on a `width`×`height` card with
 * `padding` round it, never zoomed past PREVIEW_MAX_ZOOM.
 */
export function previewTransform(bounds: { x: number; y: number; width: number; height: number }, width: number, height: number, padding: number) {
  const zoom = Math.min((width - 2 * padding) / Math.max(bounds.width, 1), (height - 2 * padding) / Math.max(bounds.height, 1), PREVIEW_MAX_ZOOM);
  const x = (width - bounds.width * zoom) / 2 - bounds.x * zoom;
  const y = (height - bounds.height * zoom) / 2 - bounds.y * zoom;
  return { zoom, x, y };
}

/**
 * The box round every node React Flow drew in `viewport`, in flow
 * coordinates: each node element is placed with `translate(x, y)` at its
 * absolute position, and its offset size is unscaled.
 */
export function drawnBounds(viewport: HTMLElement): { x: number; y: number; width: number; height: number } | undefined {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const element of viewport.querySelectorAll<HTMLElement>('.react-flow__node')) {
    const match = /translate\(\s*(-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(element.style.transform);
    if (!match) continue;
    const x = Number(match[1]);
    const y = Number(match[2]);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + element.offsetWidth);
    bottom = Math.max(bottom, y + element.offsetHeight);
  }
  return right > left && bottom > top ? { x: left, y: top, width: right - left, height: bottom - top } : undefined;
}

/**
 * The link preview of a short link: the whole diagram centred on a
 * 1200×630 PNG, as a data URL. Tries half the size when the first is over
 * `maxBytes`; undefined when neither fits or nothing is drawn.
 */
export async function renderPreviewPng(viewport: HTMLElement, maxBytes: number): Promise<string | undefined> {
  const bounds = drawnBounds(viewport);
  if (!bounds) return undefined;
  const { toPng } = await import('html-to-image');
  const restore = inlineSvgStyles(viewport);
  try {
    for (const factor of [1, 0.5]) {
      const width = PREVIEW_WIDTH * factor;
      const height = PREVIEW_HEIGHT * factor;
      const { zoom, x, y } = previewTransform(bounds, width, height, PADDING * factor);
      const url = await toPng(viewport, {
        backgroundColor: paperColor(),
        width,
        height,
        pixelRatio: 1,
        style: { width: `${width}px`, height: `${height}px`, transform: `translate(${x}px, ${y}px) scale(${zoom})`, transformOrigin: '0 0' },
      });
      if (dataUrlBytes(url) <= maxBytes) return url;
    }
  } finally {
    restore();
  }
  return undefined;
}
