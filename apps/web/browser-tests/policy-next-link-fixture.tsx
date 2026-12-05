import type { ComponentProps } from 'react';

export default function Link(props: ComponentProps<'a'>): JSX.Element {
  return <a {...props} />;
}
