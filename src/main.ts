import { Notice, Plugin, type WorkspaceLeaf } from "obsidian";
import { CanvasSearchController } from "./search-controller";
import { isReplaceShortcut, isSearchShortcut } from "./search";
import {
  CanvasSearchSettingTab,
  DEFAULT_SETTINGS,
  checkLatestRelease,
  normalizeSettings,
  showUpdateNotice,
  type CanvasSearchSettings,
} from "./settings";
import type { CanvasRuntime, CanvasViewLike } from "./types";

interface ControllerEntry {
  controller: CanvasSearchController;
  canvas: CanvasRuntime;
  view: CanvasViewLike;
}

export default class CanvasSearchPlugin extends Plugin {
  private readonly controllers = new Map<WorkspaceLeaf, ControllerEntry>();
  private readonly closingViews = new Map<
    WorkspaceLeaf,
    Pick<ControllerEntry, "canvas" | "view">
  >();
  private readonly shortcutWindows = new Set<Window>();
  settings: CanvasSearchSettings = { ...DEFAULT_SETTINGS };

  async onload(): Promise<void> {
    await this.loadSettings();
    this.addSettingTab(new CanvasSearchSettingTab(this.app, this));
    this.addCommand({
      id: "open-search",
      name: "Open search in Canvas",
      checkCallback: (checking) => {
        const controller = this.getActiveController();
        if (!controller) return false;
        if (!checking) controller.show();
        return true;
      },
    });
    this.addCommand({
      id: "open-replace",
      name: "Open replace in Canvas",
      checkCallback: (checking) => {
        const controller = this.getActiveController();
        if (!controller) return false;
        if (!checking) controller.show(true);
        return true;
      },
    });
    this.addCommand({
      id: "check-for-updates",
      name: "Check for updates",
      callback: () => void this.checkForUpdates(true),
    });

    this.registerEvent(
      this.app.workspace.on("layout-change", () => this.syncControllers()),
    );
    this.registerEvent(
      this.app.workspace.on("active-leaf-change", () => this.syncControllers()),
    );
    this.app.workspace.onLayoutReady(() => this.syncControllers());
  }

  onunload(): void {
    for (const entry of this.controllers.values()) this.removeController(entry);
    this.controllers.clear();
    this.closingViews.clear();
  }

  private syncControllers(): void {
    const currentLeaves = new Set(this.app.workspace.getLeavesOfType("canvas"));

    for (const [leaf, closing] of this.closingViews) {
      const view = currentLeaves.has(leaf) ? this.getCanvasView(leaf) : undefined;
      if (
        !view ||
        view !== closing.view ||
        view.canvas !== closing.canvas
      ) {
        this.closingViews.delete(leaf);
      }
    }

    for (const [leaf, entry] of this.controllers) {
      const view = currentLeaves.has(leaf) ? this.getCanvasView(leaf) : undefined;
      const canvas = view?.canvas;
      if (
        !view ||
        !canvas ||
        view !== entry.view ||
        canvas !== entry.canvas ||
        entry.controller.isDisposed()
      ) {
        if (
          entry.controller.isDisposed() &&
          view === entry.view &&
          canvas === entry.canvas
        ) {
          this.closingViews.set(leaf, {
            canvas: entry.canvas,
            view: entry.view,
          });
        }
        this.removeController(entry);
        this.controllers.delete(leaf);
      }
    }

    for (const leaf of currentLeaves) {
      if (this.closingViews.has(leaf)) continue;
      const view = this.getCanvasView(leaf);
      const canvas = view?.canvas;
      if (!canvas || this.controllers.has(leaf)) continue;
      const controller = new CanvasSearchController(this.app, canvas, this.settings);
      const entry = { controller, canvas, view };
      this.controllers.set(leaf, entry);
      view.addChild(controller);
      this.registerShortcutWindow(canvas.wrapperEl.ownerDocument);
    }
  }

  private removeController(entry: ControllerEntry): void {
    if (entry.controller.isDisposed()) return;
    entry.view.removeChild(entry.controller);
  }

  private registerShortcutWindow(ownerDocument: Document): void {
    const ownerWindow = ownerDocument.defaultView;
    if (!ownerWindow || this.shortcutWindows.has(ownerWindow)) return;
    this.shortcutWindows.add(ownerWindow);
    // Obsidian consumes Ctrl/Cmd+F during document capture, so handle it one phase earlier.
    this.registerDomEvent(
      ownerWindow,
      "keydown",
      (event) => this.onSearchShortcut(event),
      { capture: true },
    );
  }

  private onSearchShortcut(event: KeyboardEvent): void {
    const replace = isReplaceShortcut(event);
    if (!replace && !isSearchShortcut(event)) return;

    const controller = this.getActiveController();
    if (!controller || !controller.handlesShortcutTarget(event.target)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    controller.show(replace);
  }

  private getActiveController(): CanvasSearchController | undefined {
    this.syncControllers();
    const activeLeaf = this.app.workspace.getMostRecentLeaf();
    if (!activeLeaf) return undefined;
    return this.controllers.get(activeLeaf)?.controller;
  }

  private getCanvasView(leaf: WorkspaceLeaf): CanvasViewLike | undefined {
    const view = leaf.view as unknown as CanvasViewLike;
    const canvas = view.canvas;
    if (
      view.getViewType?.() !== "canvas" ||
      typeof view.addChild !== "function" ||
      typeof view.removeChild !== "function" ||
      !canvas?.wrapperEl ||
      !(canvas.nodes instanceof Map) ||
      !(canvas.edges instanceof Map)
    ) {
      return undefined;
    }
    return view;
  }

  async loadSettings(): Promise<void> {
    const saved = (await this.loadData()) as Partial<CanvasSearchSettings> | null;
    this.settings = normalizeSettings(saved);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
  }

  async checkForUpdates(notifyUpToDate: boolean): Promise<string> {
    try {
      const update = await checkLatestRelease(this.manifest.version);
      if (update) {
        showUpdateNotice(update.version, update.url);
        return `Canvas Search ${update.version} is available at ${update.url}`;
      }
      if (notifyUpToDate) {
        new Notice(`Canvas Search is up to date (v${this.manifest.version}).`);
      }
      return `Up to date (v${this.manifest.version}).`;
    } catch (error) {
      console.error("Canvas Search: update check failed", error);
      if (notifyUpToDate) {
        new Notice("Canvas Search: update check failed. See the console for details.");
      }
      return "Update check failed. See the console for details.";
    }
  }
}
