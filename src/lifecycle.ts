export function isConnectedChild(
  root: HTMLElement,
  child: HTMLElement | null | undefined,
): child is HTMLElement {
  return Boolean(
    root.isConnected &&
      child?.isConnected &&
      root.contains(child),
  );
}
