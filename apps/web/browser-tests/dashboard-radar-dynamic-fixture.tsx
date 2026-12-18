import type { ComponentType } from 'react';

export default function dynamic(_loader: unknown, options?: { loading?: ComponentType }): ComponentType {
  return options?.loading ?? (() => null);
}
