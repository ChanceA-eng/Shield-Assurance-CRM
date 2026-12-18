const search = new URLSearchParams(window.location.search);
export function useSearchParams() { return search; }
export function usePathname() { return '/clients/11111111-1111-4111-8111-111111111111'; }
export function useParams() { return { clientId: '11111111-1111-4111-8111-111111111111' }; }
export function useRouter() {
  return { push: (href: string) => window.history.pushState({}, '', href), replace: (href: string) => window.history.replaceState({}, '', href), back: () => window.history.back() };
}
