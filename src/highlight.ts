import {
  createSearchExpression,
  type SearchMatch,
  type SearchOptions,
} from "./search";
import type { CanvasItemRuntime } from "./types";

const MATCH_HIGHLIGHT = "canvas-search-enhanced-matches";
const ACTIVE_HIGHLIGHT = "canvas-search-enhanced-active";

type HighlightRegistry = {
  delete: (name: string) => boolean;
  set: (name: string, highlight: object) => void;
};

type HighlightConstructor = new (...ranges: Range[]) => object;

type HighlightWindow = Window & {
  Highlight?: HighlightConstructor;
  CSS?: typeof CSS & {
    highlights?: HighlightRegistry;
  };
};

function getElement(item: CanvasItemRuntime): HTMLElement | SVGElement | undefined {
  return item.nodeEl ?? item.lineGroupEl ?? item.labelElement;
}

function getHighlightApi(ownerDocument: Document):
  | { Highlight: HighlightConstructor; registry: HighlightRegistry }
  | undefined {
  const highlightWindow = ownerDocument.defaultView as HighlightWindow | null;
  if (!highlightWindow?.Highlight || !highlightWindow.CSS?.highlights) return undefined;
  return {
    Highlight: highlightWindow.Highlight,
    registry: highlightWindow.CSS.highlights,
  };
}

interface MatchedRange {
  range: Range;
  start: number;
}

function rangesForExpression(
  root: HTMLElement | SVGElement,
  expression: RegExp,
  maximumRanges = 1000,
): MatchedRange[] {
  const ranges: MatchedRange[] = [];
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  let textNode = walker.nextNode();

  while (textNode) {
    if (textNode.nodeType === 3 && textNode.nodeValue) textNodes.push(textNode as Text);
    textNode = walker.nextNode();
  }

  const offsets: number[] = [];
  let fullText = "";
  for (const node of textNodes) {
    offsets.push(fullText.length);
    fullText += node.nodeValue ?? "";
  }

  expression.lastIndex = 0;
  for (const match of fullText.matchAll(expression)) {
    if (ranges.length >= maximumRanges) break;
    const start = match.index;
    if (start === undefined || match[0].length === 0) continue;
    const end = start + match[0].length;
    const startSegment = findSegment(textNodes, offsets, start);
    const endSegment = findSegment(textNodes, offsets, Math.max(start, end - 1));
    if (!startSegment || !endSegment) continue;

    const range = root.ownerDocument.createRange();
    range.setStart(startSegment.node, start - startSegment.offset);
    range.setEnd(endSegment.node, end - endSegment.offset);
    ranges.push({ range, start });
  }

  return ranges;
}

function findSegment(
  nodes: Text[],
  offsets: number[],
  characterOffset: number,
): { node: Text; offset: number } | undefined {
  for (let index = nodes.length - 1; index >= 0; index -= 1) {
    const offset = offsets[index];
    const node = nodes[index];
    if (offset !== undefined && node && characterOffset >= offset) {
      return { node, offset };
    }
  }
  return undefined;
}

export function clearHighlightClasses(items: CanvasItemRuntime[], activeItem?: CanvasItemRuntime): void {
  const uniqueItems = new Set(items);
  if (activeItem) uniqueItems.add(activeItem);
  for (const item of uniqueItems) {
    getElement(item)?.classList.remove(
      "canvas-search-enhanced-node",
      "canvas-search-enhanced-active-node",
    );
  }
}

export function clearTextHighlights(ownerDocument: Document): void {
  const api = getHighlightApi(ownerDocument);
  api?.registry.delete(MATCH_HIGHLIGHT);
  api?.registry.delete(ACTIVE_HIGHLIGHT);
}

export function applyHighlights(
  ownerDocument: Document,
  items: CanvasItemRuntime[],
  activeItem: CanvasItemRuntime | undefined,
  activeMatch: SearchMatch | undefined,
  query: string,
  options: Pick<SearchOptions, "caseSensitive" | "regex">,
): void {
  clearTextHighlights(ownerDocument);
  clearHighlightClasses(items);

  const matchRanges: Range[] = [];
  const activeRanges: Range[] = [];
  if (options.regex) {
    for (const item of items) {
      const element = getElement(item);
      if (!element) continue;
      element.classList.add("canvas-search-enhanced-node");
      if (item === activeItem) {
        element.classList.add("canvas-search-enhanced-active-node");
      }
    }
    return;
  }

  const expression = createSearchExpression(query, options);

  for (const item of items) {
    const element = getElement(item);
    if (!element) continue;

    element.classList.add("canvas-search-enhanced-node");
    const itemRanges = rangesForExpression(
      element,
      expression,
      1000 - matchRanges.length,
    );
    matchRanges.push(...itemRanges.map(({ range }) => range));
    if (item === activeItem) {
      element.classList.add("canvas-search-enhanced-active-node");
      const activeRange =
        activeMatch?.occurrence !== undefined
          ? itemRanges[activeMatch.occurrence]
          : activeMatch
            ? itemRanges.find(({ start }) => start === activeMatch.start)
            : undefined;
      if (activeRange) activeRanges.push(activeRange.range);
    }
    if (matchRanges.length >= 1000 && activeRanges.length >= 1000) break;
  }

  const api = getHighlightApi(ownerDocument);
  if (!api) return;
  if (matchRanges.length > 0) {
    api.registry.set(MATCH_HIGHLIGHT, new api.Highlight(...matchRanges));
  }
  if (activeRanges.length > 0) {
    api.registry.set(ACTIVE_HIGHLIGHT, new api.Highlight(...activeRanges));
  }
}
