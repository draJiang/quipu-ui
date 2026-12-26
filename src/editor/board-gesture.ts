const activeRoots = new Set<Element>();
const restListeners = new WeakMap<Element, Set<() => void>>();

export function setBoardRootGesturing(root: Element | null, active: boolean): void {
  if (!root) return;
  if (active) {
    activeRoots.add(root);
    return;
  }
  activeRoots.delete(root);
  const listeners = restListeners.get(root);
  restListeners.delete(root);
  listeners?.forEach(run => run());
}

export function isBoardRootGesturing(root: Element | null): boolean {
  return !!root && activeRoots.has(root);
}

export function isAnyBoardGesturing(): boolean {
  for (const root of activeRoots) {
    if (root.isConnected) return true;
    activeRoots.delete(root);
  }
  return false;
}

export function whenBoardRests(root: Element | null, run: () => void): (() => void) | undefined {
  if (!root || !isBoardRootGesturing(root)) {
    run();
    return;
  }
  const listeners = restListeners.get(root) ?? new Set<() => void>();
  restListeners.set(root, listeners);
  listeners.add(run);
  return () => {
    listeners.delete(run);
  };
}
