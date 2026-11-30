import { expect, it, vi } from 'vitest';

const { redirect } = vi.hoisted(() => ({ redirect: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect }));

import CommissionsPage from './page';

it('redirects the commissions landing route to the team section', () => {
  CommissionsPage();
  expect(redirect).toHaveBeenCalledWith('/commissions/team');
});
