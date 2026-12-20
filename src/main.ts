import { Plugin, type WorkspaceLeaf } from "obsidian";
import { CanvasSearchController } from "./search-controller";
import type { CanvasRuntime, CanvasViewLike } from "./types";

export default class CanvasSearchPlugin extends Plugin {
  private readonly controllers = new Map<WorkspaceLeaf, CanvasSearchController>();

  onload(): void {
    this.addCommand({
      id: "open-search",
      name: "Open search in Canvas",
      hotkeys: [
        {
          modifiers: ["Mod"],
          key: "f",
        },
      ],
      checkCallback: (checking) => {
        const controller = this.getActiveController();
        if (!controller) return false;
        if (!checking) controller.show();
        return true;
      },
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
    for (const controller of this.controllers.values()) controller.unload();
    this.controllers.clear();
  }

  private syncControllers(): void {
    const currentLeaves = new Set(this.app.workspace.getLeavesOfType("canvas"));

    for (const [leaf, controller] of this.controllers) {
      const canvas = currentLeaves.has(leaf) ? this.getCanvas(leaf) : undefined;
      if (!canvas || !controller.isFor(canvas)) {
        controller.unload();
        this.controllers.delete(leaf);
      }
    }

    for (const leaf of currentLeaves) {
      const canvas = this.getCanvas(leaf);
      if (!canvas || this.controllers.has(leaf)) continue;
      const controller = new CanvasSearchController(this.app, canvas);
      controller.load();
      this.controllers.set(leaf, controller);
    }
  }

  private getActiveController(): CanvasSearchController | undefined {
    this.syncControllers();
    const activeLeaf = this.app.workspace.getMostRecentLeaf();
    if (!activeLeaf) return undefined;
    return this.controllers.get(activeLeaf);
  }

  private getCanvas(leaf: WorkspaceLeaf): CanvasRuntime | undefined {
    const view = leaf.view as unknown as CanvasViewLike;
    const canvas = view.canvas;
    if (
      view.getViewType?.() !== "canvas" ||
      !canvas?.wrapperEl ||
      !(canvas.nodes instanceof Map) ||
      !(canvas.edges instanceof Map)
    ) {
      return undefined;
    }
    return canvas;
  }
}
