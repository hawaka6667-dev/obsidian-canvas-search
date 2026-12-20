import { Component, Notice, TFile, setIcon, type App } from "obsidian";
import {
  applyHighlights,
  clearHighlightClasses,
  clearTextHighlights,
} from "./highlight";
import {
  DEFAULT_SEARCH_OPTIONS,
  findMatches,
  getMatchCountLabel,
  type SearchMatch,
  type SearchOptions,
  type SearchTarget,
} from "./search";
import type { CanvasSearchSettings } from "./settings";
import type {
  CanvasItemRuntime,
  CanvasNodeData,
  CanvasRuntime,
} from "./types";

class SearchCancelledError extends Error {
  constructor() {
    super("Search cancelled");
    this.name = "SearchCancelledError";
  }
}

interface SearchUi {
  panel: HTMLElement;
  input: HTMLInputElement;
  status: HTMLElement;
  previousButton: HTMLButtonElement;
  nextButton: HTMLButtonElement;
  closeButton: HTMLButtonElement;
}

export class CanvasSearchController extends Component {
  private readonly ownerDocument: Document;
  private readonly options: SearchOptions = { ...DEFAULT_SEARCH_OPTIONS };
  private buttonGroup: HTMLElement | null = null;
  private searchButton: HTMLButtonElement | null = null;
  private ui: SearchUi | null = null;
  private observer: MutationObserver | null = null;
  private debounceTimer: number | null = null;
  private requestId = 0;
  private matches: SearchMatch[] = [];
  private searchKey = "";
  private highlightedItems: CanvasItemRuntime[] = [];
  private activeItem: CanvasItemRuntime | undefined;
  private activeIndex = -1;
  private visible = false;
  private disposed = false;

  constructor(
    private readonly app: App,
    private readonly canvas: CanvasRuntime,
    private readonly settings: CanvasSearchSettings,
  ) {
    super();
    this.ownerDocument = canvas.wrapperEl.ownerDocument;
  }

  onload(): void {
    this.createPanel();
    this.ensureToolbarButton();
    this.registerDomEvent(
      this.canvas.wrapperEl,
      "keydown",
      (event) => this.onCanvasKeydown(event),
      { capture: true },
    );
    this.observer = new MutationObserver(() => {
      if (!this.disposed) this.ensureToolbarButton();
    });
    this.observer.observe(this.canvas.wrapperEl, {
      childList: true,
      subtree: true,
    });
    this.register(() => this.observer?.disconnect());
  }

  onunload(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.observer?.disconnect();
    this.observer = null;
    this.cancelPendingSearch();
    this.clearHighlights();
    this.ui?.panel.remove();
    this.ui = null;
    this.buttonGroup?.remove();
    this.buttonGroup = null;
    this.searchButton = null;
  }

  show(): void {
    if (this.disposed || !this.ui) return;
    this.visible = true;
    this.ui.panel.classList.add("is-visible");
    this.ui.input.focus();
    this.ui.input.select();
    if (this.ui.input.value) this.scheduleSearch(0);
  }

  hide(): void {
    if (this.disposed || !this.ui) return;
    this.cancelPendingSearch();
    this.visible = false;
    this.ui.panel.classList.remove("is-visible");
    this.clearHighlights();
    this.setStatus("");
    this.canvas.wrapperEl.focus();
  }

  toggle(): void {
    if (this.disposed) return;
    if (this.visible) this.hide();
    else this.show();
  }

  isVisible(): boolean {
    return this.visible;
  }

  isFor(canvas: CanvasRuntime): boolean {
    return this.canvas === canvas;
  }

  private createPanel(): void {
    const panel = this.canvas.wrapperEl.createDiv({
      cls: "canvas-search-enhanced-panel",
    });
    panel.setAttribute("role", "search");
    panel.setAttribute("aria-label", "Search in Canvas");

    const inputRow = panel.createDiv({ cls: "canvas-search-enhanced-input-row" });
    const input = inputRow.createEl("input", {
      type: "search",
      placeholder: "Search in Canvas",
      cls: "canvas-search-enhanced-input",
    });
    input.setAttribute("aria-label", "Search query");

    const previousButton = this.createIconButton(inputRow, "arrow-up", "Previous match");
    const nextButton = this.createIconButton(inputRow, "arrow-down", "Next match");
    const closeButton = this.createIconButton(inputRow, "x", "Close search");

    const optionsRow = panel.createDiv({ cls: "canvas-search-enhanced-options" });
    this.createCheckbox(optionsRow, "Match case", "caseSensitive");
    this.createCheckbox(optionsRow, "Regex", "regex");
    this.createCheckbox(optionsRow, "Groups", "searchGroups", true);
    this.createCheckbox(optionsRow, "Edges", "searchEdges", true);

    const footer = panel.createDiv({ cls: "canvas-search-enhanced-footer" });
    const status = footer.createDiv({
      cls: "canvas-search-enhanced-status",
      text: "",
    });
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");
    footer.createSpan({
      cls: "canvas-search-enhanced-hint",
      text: "Enter next · Shift+Enter previous · Esc close",
    });

    this.ui = {
      panel,
      input,
      status,
      previousButton,
      nextButton,
      closeButton,
    };
    this.registerDomEvent(input, "input", () => this.scheduleSearch());
    this.registerDomEvent(input, "keydown", (event) => this.onInputKeydown(event));
    this.registerDomEvent(previousButton, "click", () => void this.navigate(-1));
    this.registerDomEvent(nextButton, "click", () => void this.navigate(1));
    this.registerDomEvent(closeButton, "click", () => this.hide());
  }

  private createIconButton(
    container: HTMLElement,
    icon: string,
    label: string,
  ): HTMLButtonElement {
    const button = container.createEl("button", {
      cls: "canvas-search-enhanced-icon-button",
      attr: {
        type: "button",
        "aria-label": label,
      },
    });
    setIcon(button, icon);
    return button;
  }

  private createCheckbox(
    container: HTMLElement,
    label: string,
    key: keyof SearchOptions,
    checked = false,
  ): void {
    const labelElement = container.createEl("label", {
      cls: "canvas-search-enhanced-option",
    });
    const checkbox = labelElement.createEl("input", {
      type: "checkbox",
      attr: {
        "aria-label": label,
      },
    });
    checkbox.checked = checked;
    labelElement.createSpan({ text: label });
    this.registerDomEvent(checkbox, "change", () => {
      this.options[key] = checkbox.checked;
      this.scheduleSearch(0);
    });
  }

  private ensureToolbarButton(): void {
    if (this.disposed) return;
    if (this.searchButton?.isConnected) return;
    const controls =
      this.canvas.canvasControlsEl ??
      this.canvas.wrapperEl.querySelector<HTMLElement>(".canvas-controls");
    if (!controls) return;

    const group = controls.createDiv({
      cls: "canvas-control-group canvas-search-enhanced-control-group",
    });
    const button = group.createEl("button", {
      cls: "canvas-control-item",
      attr: { type: "button" },
    });
    button.setAttribute("aria-label", "Search in Canvas");
    setIcon(button, "search");
    controls.prepend(group);

    this.buttonGroup = group;
    this.searchButton = button;
    this.registerDomEvent(button, "click", () => this.toggle());
  }

  private onInputKeydown(event: KeyboardEvent): void {
    if (event.key === "Enter") {
      event.preventDefault();
      void this.navigate(event.shiftKey ? -1 : 1);
    } else if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      this.hide();
    }
  }

  private onCanvasKeydown(event: KeyboardEvent): void {
    if (this.disposed) return;
    const hasModifier = event.ctrlKey || event.metaKey;
    if (!hasModifier || event.altKey || event.shiftKey || event.key.toLowerCase() !== "f") {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    this.show();
  }

  private scheduleSearch(delay = 120): void {
    if (this.disposed) return;
    this.cancelPendingSearch();
    const timeoutWindow = this.ownerDocument.defaultView ?? window;
    this.debounceTimer = timeoutWindow.setTimeout(() => {
      this.debounceTimer = null;
      void this.search();
    }, delay);
  }

  private cancelPendingSearch(): void {
    if (this.debounceTimer !== null) {
      (this.ownerDocument.defaultView ?? window).clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.requestId += 1;
  }

  private async search(): Promise<void> {
    if (this.disposed || !this.ui) return;
    const query = this.ui.input.value;
    this.activeIndex = -1;
    this.activeItem = undefined;

    if (!query) {
      this.matches = [];
      this.searchKey = "";
      this.clearHighlights();
      this.setStatus("");
      return;
    }

    const requestId = ++this.requestId;
    this.setStatus("Searching… 0%");

    let targets: SearchTarget[];
    try {
      targets = await this.buildTargets(requestId);
    } catch (error) {
      if (error instanceof SearchCancelledError || this.disposed || requestId !== this.requestId) {
        return;
      }
      console.error("Search in Canvas: failed to read canvas content", error);
      this.setStatus("Search failed");
      new Notice("Search in Canvas: could not read one or more nodes.");
      return;
    }

    if (this.disposed || requestId !== this.requestId) return;

    try {
      this.matches = findMatches(query, targets, this.options);
      this.searchKey = this.getSearchKey(query);
      this.applyCurrentHighlights();
      this.setStatus(this.getResultCountStatus());
    } catch (error) {
      if (error instanceof SyntaxError) {
        this.matches = [];
        this.clearHighlights();
        this.setStatus("Invalid regular expression");
        return;
      }
      throw error;
    }
  }

  private async buildTargets(requestId: number): Promise<SearchTarget[]> {
    this.assertRequestActive(requestId);
    const data = this.canvas.getData?.();
    if (!data?.nodes) return this.buildTargetsFromRuntime();

    const targets: SearchTarget[] = [];
    for (let index = 0; index < data.nodes.length; index += 1) {
      const node = data.nodes[index];
      if (!node) continue;
      this.assertRequestActive(requestId);
      if (node.type === "group" && !this.options.searchGroups) continue;
      targets.push(await this.buildNodeTarget(node, requestId));
      if ((index + 1) % this.settings.searchBatchSize === 0) {
        this.setStatus(
          `Searching… ${Math.round(((index + 1) / data.nodes.length) * 100)}%`,
        );
        await this.yieldToMain(requestId);
      }
    }

    if (this.options.searchEdges) {
      for (const edge of data.edges ?? []) {
        this.assertRequestActive(requestId);
        if (!edge.label) continue;
        targets.push({
          id: edge.id,
          kind: "edge",
          label: edge.label,
          text: edge.label,
        });
      }
    }
    return targets;
  }

  private buildTargetsFromRuntime(): SearchTarget[] {
    const targets: SearchTarget[] = [];
    for (const node of this.canvas.nodes.values()) {
      const text = node.text ?? node.filePath ?? node.url ?? node.label;
      if (!text) continue;
      targets.push({
        id: node.id,
        kind: "node",
        label: node.label ?? node.filePath ?? "Canvas node",
        text,
      });
    }
    if (this.options.searchEdges) {
      for (const edge of this.canvas.edges.values()) {
        if (!edge.label) continue;
        targets.push({
          id: edge.id,
          kind: "edge",
          label: edge.label,
          text: edge.label,
        });
      }
    }
    return targets;
  }

  private async buildNodeTarget(
    node: CanvasNodeData,
    requestId: number,
  ): Promise<SearchTarget> {
    this.assertRequestActive(requestId);
    switch (node.type) {
      case "text":
        return {
          id: node.id,
          kind: "node",
          label: node.text?.slice(0, 80) || "Text node",
          text: node.text ?? "",
        };
      case "link":
        return {
          id: node.id,
          kind: "node",
          label: node.url ?? "Link node",
          text: node.url ?? "",
        };
      case "group":
        return {
          id: node.id,
          kind: "node",
          label: node.label ?? "Group",
          text: node.label ?? "",
        };
      case "file": {
        const path = node.file ?? "";
        const file = path ? this.app.vault.getAbstractFileByPath(path) : null;
        if (
          file instanceof TFile &&
          file.extension === "md" &&
          file.stat.size > this.settings.maxFileSizeKb * 1024
        ) {
          return {
            id: node.id,
            kind: "node",
            label: file.basename,
            text: path,
          };
        }
        const content =
          file instanceof TFile && file.extension === "md"
            ? await this.app.vault.cachedRead(file)
            : "";
        this.assertRequestActive(requestId);
        return {
          id: node.id,
          kind: "node",
          label: file instanceof TFile ? file.basename : path || "File node",
          text: [path, node.subpath ?? "", content].filter(Boolean).join("\n"),
        };
      }
      default: {
        const fallback = String(node.text ?? node.label ?? node.file ?? node.url ?? "");
        return {
          id: node.id,
          kind: "node",
          label: fallback.slice(0, 80) || "Canvas node",
          text: fallback,
        };
      }
    }
  }

  private async navigate(direction: 1 | -1): Promise<void> {
    if (this.disposed || !this.ui) return;
    if (this.searchKey !== this.getSearchKey(this.ui.input.value)) {
      this.cancelPendingSearch();
      await this.search();
    }
    if (this.disposed || !this.ui || !this.matches.length) return;

    if (this.activeIndex < 0) {
      this.activeIndex = direction > 0 ? 0 : this.matches.length - 1;
    } else {
      this.activeIndex =
        (this.activeIndex + direction + this.matches.length) % this.matches.length;
    }

    const match = this.matches[this.activeIndex];
    if (!match) return;
    const item = this.getRuntimeItem(match);
    this.activeItem = item;
    this.applyCurrentHighlights();
    this.setStatus(
      `${this.activeIndex + 1} / ${this.matches.length} · ${match.label}`,
    );

    if (item && typeof this.canvas.selectOnly === "function") {
      try {
        this.canvas.selectOnly(item);
        this.canvas.zoomToSelection();
      } catch (error) {
        console.warn("Search in Canvas: could not select the matched item", error);
      }
    }
  }

  private getRuntimeItem(match: SearchMatch): CanvasItemRuntime | undefined {
    return match.kind === "edge"
      ? this.canvas.edges.get(match.id)
      : this.canvas.nodes.get(match.id);
  }

  private getSearchKey(query: string): string {
    return [
      query,
      this.options.caseSensitive ? "1" : "0",
      this.options.regex ? "1" : "0",
      this.options.searchEdges ? "1" : "0",
      this.options.searchGroups ? "1" : "0",
    ].join("\u001f");
  }

  private getResultCountStatus(): string {
    const count = getMatchCountLabel(this.matches.length);
    const uniqueItems = new Set(this.matches.map((match) => `${match.kind}:${match.id}`));
    return uniqueItems.size > this.settings.maxHighlightNodes
      ? `${count} · highlighting first ${this.settings.maxHighlightNodes}`
      : count;
  }

  private applyCurrentHighlights(): void {
    if (this.disposed || !this.ui) return;
    clearHighlightClasses(this.highlightedItems, this.activeItem);
    const items = this.matches
      .map((match) => this.getRuntimeItem(match))
      .filter((item): item is CanvasItemRuntime => item !== undefined);
    this.highlightedItems = [...new Set(items)].slice(
      0,
      this.settings.maxHighlightNodes,
    );
    applyHighlights(
      this.ownerDocument,
      this.highlightedItems,
      this.activeItem,
      this.ui.input.value,
      this.options,
    );
  }

  private clearHighlights(): void {
    clearHighlightClasses(this.highlightedItems, this.activeItem);
    clearTextHighlights(this.ownerDocument);
    this.highlightedItems = [];
    this.activeItem = undefined;
  }

  private setStatus(text: string): void {
    if (!this.disposed && this.ui) this.ui.status.textContent = text;
  }

  private assertRequestActive(requestId: number): void {
    if (this.disposed || requestId !== this.requestId) {
      throw new SearchCancelledError();
    }
  }

  private async yieldToMain(requestId: number): Promise<void> {
    await new Promise<void>((resolve) => {
      const timeoutWindow = this.ownerDocument.defaultView ?? window;
      timeoutWindow.setTimeout(resolve, 0);
    });
    this.assertRequestActive(requestId);
  }
}
