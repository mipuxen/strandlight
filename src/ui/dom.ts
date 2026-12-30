/**
 * Safe DOM builder. Text is always set with textContent, never parsed as HTML,
 * so nothing a user types (or a scene file contains) can inject markup.
 */
type Attrs = Record<string, string | number | boolean | undefined>;
type Child = Node | string | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'text') node.textContent = String(v);
    else node.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children) if (c) node.append(c);
  return node;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

export function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | number> = {},
  ...children: SVGElement[]
): SVGElementTagNameMap[K] {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  node.append(...children);
  return node;
}

/** Small inline icons drawn as SVG paths (24×24, stroke-based). */
const ICONS: Record<string, string> = {
  menu: 'M4 7h16M4 12h16M4 17h16',
  undo: 'M9 14 4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3',
  redo: 'm15 14 5-5-5-5M20 9H10a6 6 0 0 0 0 12h3',
  clear: 'M5 7h14M10 7V4h4v3m-7 0 1 13h8l1-13',
  camera: 'M3 8h4l2-3h6l2 3h4v11H3zM12 17a4 4 0 1 0 0-8 4 4 0 0 0 0 8z',
  record: 'M12 19a7 7 0 1 0 0-14 7 7 0 0 0 0 14z',
  stop: 'M7 7h10v10H7z',
  help: 'M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6V14M12 17.5v.5',
  loop: 'M17 2l4 4-4 4M3 11V9a3 3 0 0 1 3-3h15M7 22l-4-4 4-4M21 13v2a3 3 0 0 1-3 3H3',
  globe:
    'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9s1-6.5 3.5-9z',
  close: 'M6 6l12 12M18 6 6 18',
  lock: 'M7 11V8a5 5 0 0 1 10 0v3M6 11h12v9H6z',
  mood: 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
};

export function icon(name: keyof typeof ICONS | string): SVGSVGElement {
  return svg(
    'svg',
    {
      viewBox: '0 0 24 24',
      width: 20,
      height: 20,
      fill: 'none',
      stroke: 'currentColor',
      'stroke-width': 1.6,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      'aria-hidden': 'true',
    },
    svg('path', { d: ICONS[name] ?? '' }),
  );
}

/** Strandlight's mark: one string of light pulled between two points. */
export function logoMark(size = 24): SVGSVGElement {
  const id = `sl${Math.random().toString(36).slice(2, 7)}`;
  const grad = svg(
    'linearGradient',
    { id: `${id}g`, x1: 0, y1: 1, x2: 1, y2: 0 },
    svg('stop', { offset: 0, 'stop-color': '#FF4FD8' }),
    svg('stop', { offset: 1, 'stop-color': '#7CF7FF' }),
  );
  return svg(
    'svg',
    { viewBox: '0 0 64 64', width: size, height: size, 'aria-hidden': 'true', class: 'logo-mark' },
    svg('defs', {}, grad),
    svg('rect', { width: 64, height: 64, rx: 15, fill: '#0B0D1C' }),
    svg('path', {
      d: 'M17 47 C 26 38, 36 28, 47 17',
      stroke: `url(#${id}g)`,
      'stroke-width': 3.6,
      'stroke-linecap': 'round',
      fill: 'none',
    }),
    svg('circle', { cx: 17, cy: 47, r: 4.2, fill: '#FF4FD8' }),
    svg('circle', { cx: 47, cy: 17, r: 4.2, fill: '#7CF7FF' }),
  );
}
