import { expect, it } from 'vitest';
import { courseDescription } from './course-description';

it('gives editors a next step and does not direct other staff to an inaccessible editor', () => {
  expect(courseDescription(null, true)).toBe('No description yet. Add one in Course Builder.');
  expect(courseDescription('  ', false)).toBe('No course description available.');
  expect(courseDescription('Course overview', false)).toBe('Course overview');
});
