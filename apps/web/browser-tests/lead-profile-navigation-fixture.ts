export function useSearchParams(): URLSearchParams { return new URLSearchParams(window.location.search); }
export function usePathname(): string { return '/leads'; }
export function useRouter() {
  return {
    push: (href: string) => window.history.pushState({}, '', href),
    replace: (href: string) => window.history.replaceState({}, '', href),
    back: () => window.history.back(),
  };
}
