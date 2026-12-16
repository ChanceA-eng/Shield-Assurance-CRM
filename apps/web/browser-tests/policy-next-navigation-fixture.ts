export function useSearchParams() {
  return new URLSearchParams(window.location.search);
}
export function usePathname() {
  return '/policies';
}
export function useRouter() {
  return {
    push: (href: string) => window.history.pushState({}, '', href),
    replace: (href: string) => window.history.replaceState({}, '', href),
    back: () => window.history.back(),
  };
}
