import type { AnchorHTMLAttributes, ReactNode } from 'react';

export default function Link({ href, children, ...props }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & {
  href: string | { pathname: string; query?: Record<string, string> }; children?: ReactNode;
}): JSX.Element {
  const url = typeof href === 'string' ? href : `${href.pathname}?${new URLSearchParams(href.query).toString()}`;
  return <a href={url} {...props}>{children}</a>;
}
