import type { Component } from "obsidian";

export interface CanvasNodeData {
  id: string;
  type?: string;
  text?: string;
  file?: string;
  subpath?: string;
  url?: string;
  label?: string;
  [key: string]: unknown;
}

export interface CanvasEdgeData {
  id: string;
  label?: string;
  fromNode: string;
  toNode: string;
  [key: string]: unknown;
}

export interface CanvasData {
  nodes?: CanvasNodeData[];
  edges?: CanvasEdgeData[];
}

export interface CanvasItemRuntime {
  id: string;
  nodeEl?: HTMLElement;
  lineGroupEl?: SVGElement;
  labelElement?: HTMLElement;
  text?: string;
  filePath?: string;
  url?: string;
  label?: string;
  startEditing?: () => void;
}

export interface CanvasRuntime {
  getData?: () => CanvasData;
  setData?: (data: CanvasData) => void;
  requestSave?: (pushHistory?: boolean) => void;
  nodes: Map<string, CanvasItemRuntime>;
  edges: Map<string, CanvasItemRuntime>;
  wrapperEl: HTMLElement;
  canvasControlsEl?: HTMLElement;
  selectOnly: (item: CanvasItemRuntime) => void;
  zoomToSelection: () => void;
}

export interface CanvasViewLike {
  addChild: Component["addChild"];
  removeChild: Component["removeChild"];
  canvas?: CanvasRuntime;
  file?: {
    path: string;
  };
  getViewType?: () => string;
}
