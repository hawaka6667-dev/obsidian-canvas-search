import { Component, Notice, TFile, setIcon, type App } from "obsidian";
import {
  applyHighlights,
  clearHighlightClasses,
  clearTextHighlights,
} from "./highlight";
import {
  DEFAULT_SEARCH_OPTIONS,
  findMatches,
  getReplacementText,
  getMatchCountLabel,
  type SearchMatch,
  type SearchOptions,
  type SearchTarget,
} from "./search";
import { isConnectedChild } from "./lifecycle";
import type { CanvasSearchSettings } from "./settings";
import type {
  CanvasEdgeData,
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

class UnsafeRegexError extends Error {
  constructor() {
    super("The regular expression exceeded the safe execution time.");
    this.name = "UnsafeRegexError";
  }
}

const REGEX_WORKER_SOURCE = `
self.onmessage = (event) => {
  try {
    const { targets, source, flags, maximumMatches } = event.data;
    const expression = new RegExp(source, flags);
    const matches = [];
    for (const target of targets) {
      expression.lastIndex = 0;
      let occurrence = 0;
      for (const match of target.text.matchAll(expression)) {
        if (match.index === undefined || match[0].length === 0) continue;
        matches.push({
          id: target.id,
          kind: target.kind,
          label: target.label,
          text: target.text,
          start: match.index,
          end: match.index + match[0].length,
          occurrence,
          captures: Array.from(match).slice(1),
          namedCaptures: match.groups
        });
        occurrence += 1;
        if (matches.length >= maximumMatches) break;
      }
      if (matches.length >= maximumMatches) break;
    }
    self.postMessage({ matches });
  } catch (error) {
    self.postMessage({ error: String(error) });
  }
};
`;

interface SearchUi {
  panel: HTMLElement;
  input: HTMLInputElement;
  replaceToggle: HTMLButtonElement;
  replaceRow: HTMLElement;
  replaceInput: HTMLInputElement;
  replaceButton: HTMLButtonElement;
  replaceAllButton: HTMLButtonElement;
  status: HTMLElement;
  previousButton: HTMLButtonElement;
  nextButton: HTMLButtonElement;
  closeButton: HTMLButtonElement;
}

interface ActiveRegexTask {
  cancel: () => void;
}

export class CanvasSearchController extends Component {
  private readonly ownerDocument: Document;
  private readonly options: SearchOptions = { ...DEFAULT_SEARCH_OPTIONS };
  private buttonGroup: HTMLElement | null = null;
  private searchButton: HTMLButtonElement | null = null;
  private toolbarButtonClickCleanup: (() => void) | null = null;
  private ui: SearchUi | null = null;
  private observer: MutationObserver | null = null;
  private connectionObserver: MutationObserver | null = null;
  private debounceTimer: number | null = null;
  private readonly pendingYieldCancellations = new Set<() => void>();
  private activeRegexTask: ActiveRegexTask | null = null;
  private requestId = 0;
  private matches: SearchMatch[] = [];
  private searchKey = "";
  private highlightedItems: CanvasItemRuntime[] = [];
  private activeItem: CanvasItemRuntime | undefined;
  private activeIndex = -1;
  private visible = false;
  private replaceVisible = false;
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
    this.observeCanvas();
  }

  private observeCanvas(): void {
    this.disconnectObservers();
    if (this.disposed) return;
    const Observer = this.ownerDocument.defaultView?.MutationObserver;
    if (!Observer) return;
    const wrapper = this.canvas.wrapperEl;
    if (!wrapper.isConnected) {
      const connectionRoot = this.ownerDocument.documentElement;
      this.connectionObserver = new Observer(() => {
        if (this.disposed || !wrapper.isConnected) return;
        this.observeCanvas();
        this.ensureToolbarButton();
      });
      this.connectionObserver.observe(connectionRoot, {
        childList: true,
        subtree: true,
      });
      return;
    }
    this.observer = new Observer(() => {
      if (this.disposed) return;
      if (!wrapper.isConnected) {
        this.observeCanvas();
        return;
      }
      this.ensureToolbarButton();
    });
    this.observer.observe(wrapper, {
      childList: true,
      subtree: true,
    });

    const ancestors = this.getCanvasAncestors();
    this.connectionObserver = new Observer(() => {
      if (this.disposed) return;
      if (
        !wrapper.isConnected ||
        !this.hasSameNodes(ancestors, this.getCanvasAncestors())
      ) {
        this.observeCanvas();
        this.ensureToolbarButton();
      }
    });
    for (const ancestor of ancestors) {
      this.connectionObserver.observe(ancestor, { childList: true });
    }
  }

  private disconnectObservers(): void {
    this.observer?.disconnect();
    this.observer?.takeRecords();
    this.observer = null;
    this.connectionObserver?.disconnect();
    this.connectionObserver?.takeRecords();
    this.connectionObserver = null;
  }

  private getCanvasAncestors(): Node[] {
    const ancestors: Node[] = [];
    let ancestor = this.canvas.wrapperEl.parentNode;
    while (ancestor) {
      ancestors.push(ancestor);
      ancestor = ancestor.parentNode;
    }
    return ancestors;
  }

  private hasSameNodes(left: Node[], right: Node[]): boolean {
    return (
      left.length === right.length &&
      left.every((node, index) => node === right[index])
    );
  }

  onunload(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.disconnectObservers();
    this.cancelPendingSearch();
    this.clearHighlights();
    this.ui?.panel.remove();
    this.ui = null;
    this.removeToolbarButton();
  }

  show(replace = false): void {
    if (this.disposed || !this.ui) return;
    this.visible = true;
    this.ui.panel.classList.add("is-visible");
    if (replace) this.setReplaceVisible(true);
    const input = this.replaceVisible ? this.ui.replaceInput : this.ui.input;
    input.focus();
    input.select();
    if (this.ui.input.value) this.scheduleSearch(0);
  }

  hide(): void {
    if (this.disposed || !this.ui) return;
    this.cancelPendingSearch();
    this.visible = false;
    this.ui.panel.classList.remove("is-visible");
    this.setReplaceVisible(false);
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

  isDisposed(): boolean {
    return this.disposed;
  }

  handlesShortcutTarget(target: EventTarget | null): boolean {
    if (this.disposed || !target || typeof target !== "object") return false;
    const node = target as Node;
    return (
      node === this.ownerDocument.body ||
      node === this.ownerDocument.documentElement ||
      this.canvas.wrapperEl.contains(node)
    );
  }

  private createPanel(): void {
    const panel = this.canvas.wrapperEl.createDiv({
      cls: "canvas-search-enhanced-panel",
    });
    panel.setAttribute("role", "search");
    panel.setAttribute("aria-label", "Search in Canvas");

    const inputRow = panel.createDiv({ cls: "canvas-search-enhanced-input-row" });
    const replaceToggle = inputRow.createEl("button", {
      text: "▾",
      cls: "canvas-search-enhanced-replace-toggle",
      attr: {
        type: "button",
        "aria-label": "Show replace controls",
      },
    });
    replaceToggle.setAttribute("aria-expanded", "false");
    const input = inputRow.createEl("input", {
      type: "search",
      placeholder: "Search in Canvas",
      cls: "canvas-search-enhanced-input",
    });
    input.setAttribute("aria-label", "Search query");

    const nextButton = this.createIconButton(inputRow, "arrow-down", "Next match");
    const previousButton = this.createIconButton(inputRow, "arrow-up", "Previous match");
    const closeButton = this.createIconButton(inputRow, "x", "Close search");

    const replaceRow = panel.createDiv({
      cls: "canvas-search-enhanced-replace-row",
    });
    const replaceInput = replaceRow.createEl("input", {
      type: "text",
      placeholder: "Replace with",
      cls: "canvas-search-enhanced-input",
    });
    replaceInput.setAttribute("aria-label", "Replacement text");
    const replaceButton = replaceRow.createEl("button", {
      text: "Replace",
      attr: { type: "button" },
    });
    const replaceAllButton = replaceRow.createEl("button", {
      text: "Replace all",
      attr: { type: "button" },
    });
    const bottomRow = panel.createDiv({ cls: "canvas-search-enhanced-bottom-row" });
    const optionsRow = bottomRow.createDiv({ cls: "canvas-search-enhanced-options" });
    this.createCheckbox(optionsRow, "Match case", "caseSensitive");
    this.createCheckbox(optionsRow, "Regex", "regex");
    this.createCheckbox(optionsRow, "Groups", "searchGroups", true);
    this.createCheckbox(optionsRow, "Edges", "searchEdges", true);

    const footer = bottomRow.createDiv({ cls: "canvas-search-enhanced-footer" });
    const hint = footer.createSpan({ cls: "canvas-search-enhanced-hint" });
    hint.appendText("Enter ┘ · Shift+Enter ┘ · Esc ");
    hint.appendText("╵");

    const statusRow = panel.createDiv({
      cls: "canvas-search-enhanced-status-row",
    });
    const status = statusRow.createDiv({
      cls: "canvas-search-enhanced-status",
      text: "",
    });
    status.setAttribute("role", "status");
    status.setAttribute("aria-live", "polite");

    this.ui = {
      panel,
      input,
      replaceToggle,
      replaceRow,
      replaceInput,
      replaceButton,
      replaceAllButton,
      status,
      previousButton,
      nextButton,
      closeButton,
    };
    this.registerDomEvent(replaceToggle, "click", () =>
      this.setReplaceVisible(!this.replaceVisible),
    );
    this.registerDomEvent(input, "input", () => this.scheduleSearch());
    this.registerDomEvent(input, "keydown", (event) => this.onInputKeydown(event));
    this.registerDomEvent(previousButton, "click", () => void this.navigate(-1));
    this.registerDomEvent(nextButton, "click", () => void this.navigate(1));
    this.registerDomEvent(closeButton, "click", () => this.hide());
    this.registerDomEvent(replaceInput, "keydown", (event) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      void this.replaceMatches(false);
    });
    this.registerDomEvent(replaceButton, "click", () => void this.replaceMatches(false));
    this.registerDomEvent(replaceAllButton, "click", () => void this.replaceMatches(true));
  }

  private setReplaceVisible(visible: boolean): void {
    if (this.disposed || !this.ui) return;
    this.replaceVisible = visible;
    this.ui.panel.classList.toggle("is-replace-visible", visible);
    this.ui.replaceRow.classList.toggle("is-visible", visible);
    this.ui.replaceToggle.setAttribute("aria-expanded", String(visible));
    this.ui.replaceToggle.setAttribute(
      "aria-label",
      visible ? "Hide replace controls" : "Show replace controls",
    );
    this.ui.replaceToggle.textContent = visible ? "▴" : "▾";
    if (visible) {
      this.ui.replaceInput.focus();
      this.ui.replaceInput.select();
    }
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
    this.removeToolbarButton();
    const wrapper = this.canvas.wrapperEl;
    if (!wrapper.isConnected) return;
    const configuredControls = this.canvas.canvasControlsEl;
    const controls = isConnectedChild(wrapper, configuredControls)
      ? configuredControls
      : wrapper.querySelector<HTMLElement>(".canvas-controls");
    if (!isConnectedChild(wrapper, controls)) return;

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
    const onClick = () => this.toggle();
    button.addEventListener("click", onClick);
    this.toolbarButtonClickCleanup = () =>
      button.removeEventListener("click", onClick);
  }

  private removeToolbarButton(): void {
    this.toolbarButtonClickCleanup?.();
    this.toolbarButtonClickCleanup = null;
    this.buttonGroup?.remove();
    this.buttonGroup = null;
    this.searchButton = null;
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
    this.requestId += 1;
    if (this.debounceTimer !== null) {
      (this.ownerDocument.defaultView ?? window).clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
    this.activeRegexTask?.cancel();
    this.activeRegexTask = null;
    for (const cancel of [...this.pendingYieldCancellations]) cancel();
  }

  private async search(): Promise<void> {
    if (this.disposed || !this.ui) return;
    const query = this.ui.input.value;
    this.activeIndex = -1;
    this.activeItem = undefined;
    this.matches = [];
    this.searchKey = "";
    this.clearHighlights();

    if (!query) {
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
      this.matches = await this.findMatchesInBatches(query, targets, requestId);
      this.searchKey = this.getSearchKey(query);
      this.applyCurrentHighlights();
      this.setStatus(this.getResultCountStatus());
    } catch (error) {
      if (error instanceof SearchCancelledError || this.disposed || requestId !== this.requestId) {
        return;
      }
      if (error instanceof SyntaxError) {
        this.matches = [];
        this.clearHighlights();
        this.setStatus("Invalid regular expression");
        return;
      }
      if (error instanceof UnsafeRegexError) {
        this.matches = [];
        this.clearHighlights();
        this.setStatus("Unsafe regular expression (stopped after 750 ms)");
        return;
      }
      throw error;
    }
  }

  private async buildTargets(requestId: number): Promise<SearchTarget[]> {
    this.assertRequestActive(requestId);
    const data = this.canvas.getData?.();
    if (!data?.nodes) return this.buildTargetsFromRuntime(requestId);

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
      const edges = data.edges ?? [];
      for (let index = 0; index < edges.length; index += 1) {
        const edge = edges[index];
        if (!edge) continue;
        this.assertRequestActive(requestId);
        if (!edge.label) continue;
        targets.push({
          id: edge.id,
          kind: "edge",
          label: edge.label,
          text: edge.label,
        });
        if ((index + 1) % this.settings.searchBatchSize === 0) {
          await this.yieldToMain(requestId);
        }
      }
    }
    return targets;
  }

  private async buildTargetsFromRuntime(requestId: number): Promise<SearchTarget[]> {
    const targets: SearchTarget[] = [];
    let processed = 0;
    for (const node of this.canvas.nodes.values()) {
      this.assertRequestActive(requestId);
      const text = node.text ?? node.filePath ?? node.url ?? node.label;
      if (!text) continue;
      targets.push({
        id: node.id,
        kind: "node",
        label: node.label ?? node.filePath ?? "Canvas node",
        text,
      });
      processed += 1;
      if (processed % this.settings.searchBatchSize === 0) {
        await this.yieldToMain(requestId);
      }
    }
    if (this.options.searchEdges) {
      for (const edge of this.canvas.edges.values()) {
        this.assertRequestActive(requestId);
        if (!edge.label) continue;
        targets.push({
          id: edge.id,
          kind: "edge",
          label: edge.label,
          text: edge.label,
        });
        processed += 1;
        if (processed % this.settings.searchBatchSize === 0) {
          await this.yieldToMain(requestId);
        }
      }
    }
    return targets;
  }

  private async findMatchesInBatches(
    query: string,
    targets: SearchTarget[],
    requestId: number,
  ): Promise<SearchMatch[]> {
    const matches: SearchMatch[] = [];
    const batchSize = this.settings.searchBatchSize;

    for (let index = 0; index < targets.length; index += batchSize) {
      this.assertRequestActive(requestId);
      const remaining = this.settings.maxMatches - matches.length;
      if (remaining <= 0) break;
      const batch = targets.slice(index, index + batchSize);
      const batchMatches = this.options.regex
        ? await this.runRegexWorker(query, batch, requestId, remaining)
        : findMatches(query, batch, this.options, remaining);
      for (const match of batchMatches) matches.push(match);
      this.setStatus(
        `Matching… ${Math.round((Math.min(index + batchSize, targets.length) / Math.max(targets.length, 1)) * 100)}%`,
      );
      await this.yieldToMain(requestId);
    }
    return matches;
  }

  private async runRegexWorker(
    query: string,
    targets: SearchTarget[],
    requestId: number,
    maximumMatches: number,
  ): Promise<SearchMatch[]> {
    const ownerWindow = this.ownerDocument.defaultView;
    if (!ownerWindow?.Worker || !ownerWindow.URL) {
      throw new UnsafeRegexError();
    }

    const workerUrl = ownerWindow.URL.createObjectURL(
      new ownerWindow.Blob([REGEX_WORKER_SOURCE], { type: "text/javascript" }),
    );
    let worker: Worker;
    try {
      worker = new ownerWindow.Worker(workerUrl);
    } catch (error) {
      ownerWindow.URL.revokeObjectURL(workerUrl);
      throw error;
    }

    let task: ActiveRegexTask;
    return await new Promise<SearchMatch[]>((resolve, reject) => {
      let settled = false;
      let timeout = 0;
      const finish = (complete: () => void) => {
        if (settled) return;
        settled = true;
        ownerWindow.clearTimeout(timeout);
        worker.terminate();
        ownerWindow.URL.revokeObjectURL(workerUrl);
        if (this.activeRegexTask === task) this.activeRegexTask = null;
        complete();
      };
      task = {
        cancel: () => finish(() => reject(new SearchCancelledError())),
      };
      this.activeRegexTask?.cancel();
      this.activeRegexTask = task;
      timeout = ownerWindow.setTimeout(() => {
        finish(() => reject(new UnsafeRegexError()));
      }, 750);

      worker.onerror = (event) => {
        finish(() => reject(event.error ?? new Error(event.message)));
      };
      worker.onmessage = (
        event: MessageEvent<{ matches?: SearchMatch[]; error?: string }>,
      ) => {
        if (event.data.error) {
          finish(() => reject(new SyntaxError(event.data.error)));
          return;
        }
        finish(() => resolve(event.data.matches ?? []));
      };
      try {
        worker.postMessage({
          source: query,
          flags: this.options.caseSensitive ? "g" : "giu",
          targets,
          maximumMatches,
        });
      } catch (error) {
        finish(() => reject(error));
      }
    }).finally(() => {
      this.assertRequestActive(requestId);
    });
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

  private async replaceMatches(all: boolean): Promise<void> {
    if (this.disposed || !this.ui || !this.visible) return;
    const query = this.ui.input.value;
    const replacementText = this.ui.replaceInput.value;
    const expectedKey = this.getSearchKey(query);
    if (this.searchKey !== expectedKey) {
      this.cancelPendingSearch();
      await this.search();
    }
    const completedRequestId = this.requestId;
    if (
      this.disposed ||
      !this.ui ||
      !this.visible ||
      this.requestId !== completedRequestId ||
      this.searchKey !== expectedKey ||
      this.ui.input.value !== query ||
      this.ui.replaceInput.value !== replacementText ||
      !this.matches.length
    ) {
      return;
    }

    const data = this.canvas.getData?.();
    if (!data?.nodes || !this.canvas.setData || !this.canvas.requestSave) {
      this.setStatus("Replace is unavailable for this Canvas");
      return;
    }

    const selected =
      !all && this.activeIndex >= 0 ? this.matches[this.activeIndex] : undefined;
    const candidates = all ? this.matches : [selected ?? this.matches[0]];
    const grouped = new Map<string, SearchMatch[]>();
    for (const match of candidates) {
      if (!match) continue;
      const key = `${match.kind}:${match.id}`;
      const group = grouped.get(key) ?? [];
      group.push(match);
      grouped.set(key, group);
    }

    const nodesById = new Map(data.nodes.map((node) => [node.id, node]));
    const edgesById = new Map(data.edges?.map((edge) => [edge.id, edge]));
    let replacementCount = 0;
    for (const matches of grouped.values()) {
      const item = matches[0];
      if (!item) continue;
      const datum: CanvasNodeData | CanvasEdgeData | undefined =
        item.kind === "edge"
          ? edgesById.get(item.id)
          : nodesById.get(item.id);
      if (!datum) continue;

      const field =
        item.kind === "edge"
          ? "label"
          : datum.type === "text"
            ? "text"
            : datum.type === "group"
              ? "label"
              : datum.type === "link"
                ? "url"
                : undefined;
      if (!field) continue;

      const originalValue = datum[field];
      if (typeof originalValue !== "string") continue;
      const pieces: string[] = [];
      let cursor = 0;
      for (const match of [...matches].sort((left, right) => left.start - right.start)) {
        const replacement = getReplacementText(
          match,
          replacementText,
          this.options.regex,
        );
        if (
          match.start < 0 ||
          match.end < match.start ||
          match.text.slice(match.start, match.end) !==
            originalValue.slice(match.start, match.end)
        ) {
          continue;
        }
        pieces.push(originalValue.slice(cursor, match.start), replacement);
        cursor = match.end;
        replacementCount += 1;
      }
      if (cursor === 0) continue;
      pieces.push(originalValue.slice(cursor));
      datum[field] = pieces.join("");
    }

    if (!replacementCount) {
      this.setStatus("No editable Canvas matches");
      return;
    }

    try {
      this.canvas.setData(data);
      this.canvas.requestSave(false);
    } catch (error) {
      console.error("Search in Canvas: failed to replace matches", error);
      this.setStatus("Replace failed");
      new Notice("Search in Canvas: could not save the replacements.");
      return;
    }
    this.matches = [];
    this.searchKey = "";
    this.activeIndex = -1;
    this.activeItem = undefined;
    this.clearHighlights();
    this.setStatus(`Replaced ${replacementCount}`);
    this.scheduleSearch(0);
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
    const matchLimit =
      this.matches.length >= this.settings.maxMatches
        ? ` · limit ${this.settings.maxMatches}`
        : "";
    const uniqueItems = new Set(this.matches.map((match) => `${match.kind}:${match.id}`));
    return uniqueItems.size > this.settings.maxHighlightNodes
      ? `${count}${matchLimit} · highlighting first ${this.settings.maxHighlightNodes}`
      : `${count}${matchLimit}`;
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
      this.activeIndex >= 0 ? this.matches[this.activeIndex] : undefined,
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
    if (this.disposed || !this.ui) return;
    this.ui.status.textContent = text;
    this.ui.status.parentElement?.classList.toggle("is-visible", text.length > 0);
  }

  private assertRequestActive(requestId: number): void {
    if (this.disposed || requestId !== this.requestId) {
      throw new SearchCancelledError();
    }
  }

  private async yieldToMain(requestId: number): Promise<void> {
    await new Promise<void>((resolve) => {
      const timeoutWindow = this.ownerDocument.defaultView ?? window;
      let complete = false;
      let timer = 0;
      const finish = () => {
        if (complete) return;
        complete = true;
        timeoutWindow.clearTimeout(timer);
        this.pendingYieldCancellations.delete(finish);
        resolve();
      };
      this.pendingYieldCancellations.add(finish);
      timer = timeoutWindow.setTimeout(finish, 0);
    });
    this.assertRequestActive(requestId);
  }
}
