'use client';
import { useEffect, useMemo, useState } from 'react';
import SectionLayout from '../../components/crm/SectionLayout';
import { CONTRACTOR_MASTER_COURSE_TITLE } from '../../lib/learning/catalog/contractor-liability-course';
import { courseDescription } from '../../lib/learning/course-description';
import { useWorkspaceNavigation } from '../../context/WorkspaceNavigationContext';
import { useStaffWorkspace } from '../../context/StaffWorkspaceContext';

interface ProgressItem {
  lessonId: string;
  completed: boolean;
  percent: number;
  lastViewedAt: string;
}

interface CourseListItem {
  id: string;
  title: string;
  description: string | null;
  level: 'BEGINNER' | 'INTERMEDIATE' | 'ADVANCED';
  modules: Array<{
    id: string;
    title: string;
    order?: number;
    lessons: Array<{ id: string; title: string }>;
  }>;
}

export default function LearningCenterPage(): JSX.Element {
  const { navigate } = useWorkspaceNavigation();
  const canEdit = useStaffWorkspace() === 'full';
  const [courses, setCourses] = useState<CourseListItem[]>([]);
  const [progress, setProgress] = useState<ProgressItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [installing, setInstalling] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadRevision, setLoadRevision] = useState(0);

  useEffect(() => {
    let active = true;
    async function load(): Promise<void> {
      setLoading(true);
      setLoadError(null);
      try {
        const [coursesRes, progressRes] = await Promise.all([
          fetch('/api/learning/courses/list'),
          fetch('/api/learning/progress/get'),
        ]);
        if (!coursesRes.ok || !progressRes.ok) {
          const failed = !coursesRes.ok ? coursesRes : progressRes;
          const payload = (await failed.json()) as { message?: string };
          throw new Error(payload.message ?? 'Learning progress could not be loaded. Refresh and retry.');
        }
        const coursesPayload = (await coursesRes.json()) as { courses?: CourseListItem[] };
        const progressPayload = (await progressRes.json()) as { progress?: ProgressItem[] };
        if (active) {
          setCourses(coursesPayload.courses ?? []);
          setProgress(progressPayload.progress ?? []);
        }
      } catch (error) {
        if (active) setLoadError(error instanceof Error ? error.message : 'Learning progress could not be loaded. Refresh and retry.');
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => { active = false; };
  }, [loadRevision]);

  async function startFlagshipCourse(): Promise<void> {
    setInstalling(true);
    setStartError(null);

    try {
      const importResponse = await fetch('/api/learning/courses/import/contractor-liability-master', {
        method: 'POST',
      });
      if (!importResponse.ok) {
        const payload = (await importResponse.json()) as { message?: string };
        throw new Error(payload.message ?? 'Unable to start course import right now.');
      }

      const importPayload = (await importResponse.json()) as { courseId?: string };

      const coursesRes = await fetch('/api/learning/courses/list');
      if (!coursesRes.ok) {
        const payload = (await coursesRes.json()) as { message?: string };
        throw new Error(payload.message ?? 'Unable to load courses after import.');
      }

      const coursesPayload = (await coursesRes.json()) as { courses?: CourseListItem[] };
      const latestCourses = coursesPayload.courses ?? [];
      setCourses(latestCourses);

      const importedCourse = latestCourses.find((course) => course.id === importPayload.courseId || course.title === CONTRACTOR_MASTER_COURSE_TITLE);
      if (importedCourse) {
        navigate(`/learning/course/${importedCourse.id}/overview`);
        return;
      }

      navigate('/learning/course-builder');
    } catch (error) {
      setStartError(error instanceof Error ? error.message : 'Unable to start the course right now.');
    } finally {
      setInstalling(false);
    }
  }

  const completedByLesson = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const item of progress) {
      map.set(item.lessonId, item.completed);
    }
    return map;
  }, [progress]);

  const cards = useMemo(() => {
    return courses.map((course) => {
      const lessons = course.modules.flatMap((module) => module.lessons);
      const total = lessons.length;
      const completed = lessons.filter((lesson) => completedByLesson.get(lesson.id) === true).length;
      const lessonIds = new Set(lessons.map((lesson) => lesson.id));
      const recentlyViewed = progress
        .filter((item) => lessonIds.has(item.lessonId) && !item.completed)
        .sort((left, right) => Date.parse(right.lastViewedAt) - Date.parse(left.lastViewedAt))[0];
      const resumeLesson = (recentlyViewed
        ? lessons.find((lesson) => lesson.id === recentlyViewed.lessonId)
        : null) ?? lessons.find((lesson) => completedByLesson.get(lesson.id) !== true) ?? lessons[0] ?? null;

      return {
        id: course.id,
        title: course.title,
        description: course.description,
        level: course.level,
        modulesCount: course.modules.length,
        totalLessons: total,
        completedLessons: completed,
        completionPercent: total > 0 ? Math.round((completed / total) * 100) : 0,
        resumeLessonId: resumeLesson?.id ?? null,
      };
    });
  }, [courses, completedByLesson, progress]);

  const flagshipCourse = useMemo(
    () => cards.find((course) => course.title === CONTRACTOR_MASTER_COURSE_TITLE) ?? null,
    [cards],
  );

  return (
    <SectionLayout title="Learning Center">
      <div className="space-y-4">
        <div className="rounded-lg border border-cui-border bg-white p-4 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-bold text-cui-text">Courses</h2>
            {canEdit && <a href="/learning/course-builder" className="crm-button-primary">
              Open Learning Studio
            </a>}
          </div>
        </div>

        <div className="rounded-lg border border-cui-border bg-cui-light p-4 shadow-card">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="mt-1 text-base font-bold text-cui-dark">Contractor Liability and Risk Master Course</h3>
            </div>

            {loading ? <div aria-hidden="true" className="h-9 w-36 animate-pulse rounded-lg bg-cui-light" />
              : loadError ? null
              : flagshipCourse ? (
              <div className="flex flex-wrap gap-2">
                <a
                  href={`/learning/course/${flagshipCourse.id}/overview`}
                  className="crm-button-primary"
                >
                  Start Learning
                </a>
                {canEdit && <a href={`/learning/course-builder/${flagshipCourse.id}`} className="crm-button">
                  Open in Studio
                </a>}
              </div>
            ) : canEdit ? (
              <button
                type="button"
                disabled={installing}
                onClick={() => {
                  void startFlagshipCourse();
                }}
                className="crm-button-primary"
              >
                {installing ? 'Starting...' : 'Start Course'}
              </button>
            ) : <p className="text-sm text-cui-muted">The course has not been installed by an administrator.</p>}
          </div>
          {startError ? (
            <p role="alert" className="mt-2 text-xs font-semibold text-cui-text">{startError}</p>
          ) : null}
        </div>

        {loadError ? <p role="alert" className="rounded-lg border border-cui-danger/30 bg-cui-danger/10 p-3 text-sm text-cui-text">
          {loadError}{' '}
          <button type="button" className="font-semibold underline" onClick={() => setLoadRevision((revision) => revision + 1)}>Retry</button>
        </p> : null}

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {loading ? <div role="status" aria-label="Loading courses and progress" className="grid grid-cols-1 gap-4 lg:col-span-2 lg:grid-cols-2">
            {[0, 1].map((item) => <div key={item} aria-hidden="true" className="h-36 animate-pulse rounded-xl border border-cui-border bg-white" />)}
          </div> : null}
          {cards.map((course) => (
            <article key={course.id} className="rounded-lg border border-cui-border bg-white p-4 shadow-sm">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-cui-muted">{course.level}</p>
              <h3 className="mt-1 text-base font-bold text-cui-text">{course.title}</h3>
              <p className="mt-1 text-xs text-cui-muted">
                {courseDescription(course.description, canEdit)}
              </p>

              <div className="mt-3 flex items-center justify-between text-xs text-cui-muted">
                <span>{course.modulesCount} modules</span>
                <span>{course.completedLessons}/{course.totalLessons} lessons complete</span>
              </div>

              <div className="mt-2 h-2 w-full rounded-full bg-cui-body">
                <div className="h-2 rounded-full bg-cui-primary-strong" style={{ width: `${course.completionPercent}%` }} />
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                {canEdit && <a href={`/learning/course-builder/${course.id}`} className="crm-button">
                  Edit Course
                </a>}
                {course.resumeLessonId ? (
                  <a href={`/learning/course/${course.id}/overview`} className="crm-button-primary">
                    Open Course
                  </a>
                ) : null}
              </div>
            </article>
          ))}
        </div>
      </div>
    </SectionLayout>
  );
}
