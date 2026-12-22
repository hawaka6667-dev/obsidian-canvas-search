import { describe, expect, it, vi } from "vitest";

const controllerState = vi.hoisted(() => ({
  created: [] as Array<{
    disposed: boolean;
    load: () => void;
    unload: () => void;
    isDisposed: () => boolean;
  }>,
}));

vi.mock("obsidian", () => ({
  Notice: class {},
  Plugin: class {
    registerDomEvent(): void {}
  },
}));

vi.mock("./settings", () => ({
  CanvasSearchSettingTab: class {},
  DEFAULT_SETTINGS: {},
  checkLatestRelease: vi.fn(),
  normalizeSettings: vi.fn((settings) => settings ?? {}),
  showUpdateNotice: vi.fn(),
}));

vi.mock("./search-controller", () => ({
  CanvasSearchController: class {
    disposed = false;

    constructor() {
      controllerState.created.push(this);
    }

    load(): void {}

    unload(): void {
      this.disposed = true;
    }

    isDisposed(): boolean {
      return this.disposed;
    }
  },
}));

import CanvasSearchPlugin from "./main";
import type { CanvasRuntime, CanvasViewLike } from "./types";

interface MutableLeaf {
  view: CanvasViewLike;
}

interface PluginInternals {
  syncControllers: () => void;
}

function createCanvas(): CanvasRuntime {
  const ownerWindow = {} as Window;
  const ownerDocument = {
    defaultView: ownerWindow,
  } as unknown as Document;
  const controls = {
    isConnected: true,
  } as HTMLElement;
  const wrapperEl = {
    contains: (element: Node) => element === controls,
    isConnected: true,
    ownerDocument,
  } as unknown as HTMLElement;
  return {
    canvasControlsEl: controls,
    nodes: new Map(),
    edges: new Map(),
    wrapperEl,
    selectOnly: vi.fn(),
    zoomToSelection: vi.fn(),
  };
}

function createView(canvas: CanvasRuntime): CanvasViewLike & {
  children: Array<{ load: () => void; unload: () => void }>;
} {
  const children: Array<{ load: () => void; unload: () => void }> = [];
  return {
    canvas,
    children,
    addChild<T extends { load: () => void }>(child: T): T {
      children.push(
        child as T & { unload: () => void },
      );
      child.load();
      return child;
    },
    removeChild<T extends { unload: () => void }>(child: T): T {
      const index = children.indexOf(
        child as unknown as { load: () => void; unload: () => void },
      );
      if (index >= 0) children.splice(index, 1);
      child.unload();
      return child;
    },
    getViewType: () => "canvas",
  } as unknown as CanvasViewLike & {
    children: Array<{ load: () => void; unload: () => void }>;
  };
}

describe("Canvas controller ownership", () => {
  it("attaches to the Canvas View and removes the child during close sync", () => {
    controllerState.created.length = 0;
    const canvas = createCanvas();
    const view = createView(canvas);
    const leaf: MutableLeaf = { view };
    const leaves = new Set([leaf]);
    const workspace = {
      getLeavesOfType: vi.fn(() => [...leaves]),
    };
    const plugin = new CanvasSearchPlugin({} as never, {} as never);
    Object.defineProperty(plugin, "app", {
      value: { workspace },
    });

    (plugin as unknown as PluginInternals).syncControllers();
    const first = controllerState.created[0];
    expect(first).toBeDefined();
    expect(view.children).toHaveLength(1);

    Object.defineProperty(canvas.wrapperEl, "isConnected", {
      configurable: true,
      value: false,
    });
    leaves.clear();
    (plugin as unknown as PluginInternals).syncControllers();

    expect(first?.isDisposed()).toBe(true);
    expect(view.children).toHaveLength(0);
  });

  it("replaces the controller when a leaf swaps Canvas runtimes", () => {
    controllerState.created.length = 0;
    const view = createView(createCanvas());
    const leaf: MutableLeaf = { view };
    const plugin = new CanvasSearchPlugin({} as never, {} as never);
    Object.defineProperty(plugin, "app", {
      value: {
        workspace: {
          getLeavesOfType: () => [leaf],
        },
      },
    });
    const sync = () =>
      (plugin as unknown as PluginInternals).syncControllers();

    sync();
    const first = controllerState.created[0];
    view.canvas = createCanvas();
    sync();

    expect(first?.isDisposed()).toBe(true);
    expect(controllerState.created).toHaveLength(2);
    expect(view.children).toHaveLength(1);
  });

  it("attaches before Obsidian creates its Canvas controls", () => {
    controllerState.created.length = 0;
    const canvas = createCanvas();
    delete canvas.canvasControlsEl;
    const view = createView(canvas);
    const leaf: MutableLeaf = { view };
    const plugin = new CanvasSearchPlugin({} as never, {} as never);
    Object.defineProperty(plugin, "app", {
      value: {
        workspace: {
          getLeavesOfType: () => [leaf],
        },
      },
    });

    (plugin as unknown as PluginInternals).syncControllers();

    expect(controllerState.created).toHaveLength(1);
    expect(view.children).toHaveLength(1);
  });

  it("attaches while the Canvas wrapper is still detached", () => {
    controllerState.created.length = 0;
    const canvas = createCanvas();
    Object.defineProperty(canvas.wrapperEl, "isConnected", {
      value: false,
    });
    const view = createView(canvas);
    const leaf: MutableLeaf = { view };
    const plugin = new CanvasSearchPlugin({} as never, {} as never);
    Object.defineProperty(plugin, "app", {
      value: {
        workspace: {
          getLeavesOfType: () => [leaf],
        },
      },
    });

    (plugin as unknown as PluginInternals).syncControllers();

    expect(controllerState.created).toHaveLength(1);
    expect(view.children).toHaveLength(1);
  });

  it("does not recreate a controller disposed by its closing View", () => {
    controllerState.created.length = 0;
    const canvas = createCanvas();
    const view = createView(canvas);
    const leaf: MutableLeaf = { view };
    const plugin = new CanvasSearchPlugin({} as never, {} as never);
    Object.defineProperty(plugin, "app", {
      value: {
        workspace: {
          getLeavesOfType: () => [leaf],
        },
      },
    });
    const sync = () =>
      (plugin as unknown as PluginInternals).syncControllers();

    sync();
    const first = controllerState.created[0];
    first?.unload();
    view.children.length = 0;
    sync();
    sync();

    expect(controllerState.created).toHaveLength(1);
    expect(view.children).toHaveLength(0);
  });
});
