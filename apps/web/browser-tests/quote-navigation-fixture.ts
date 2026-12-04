export function useWorkspaceNavigation() {
  return { navigate: () => undefined };
}
export function useUnsavedChanges() {
  return { confirmDiscard: () => true };
}
