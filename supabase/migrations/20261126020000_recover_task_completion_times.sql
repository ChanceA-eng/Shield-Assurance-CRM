with latest_completion as (
  select distinct on (metadata->>'record_id')
    metadata->>'record_id' as record_id,
    coalesce(nullif(metadata #>> '{after,completed_at}', '')::timestamptz, occurred_at) as completed_at
  from public.client_activities
  where activity_type = 'task_completed'
    and metadata->>'record_table' = 'tasks'
    and metadata->>'record_id' is not null
    and occurred_at is not null
  order by metadata->>'record_id', occurred_at desc
)
update public.tasks task
set completed_at = latest_completion.completed_at
from latest_completion
where task.status = 'completed'
  and task.completed_at is null
  and task.id::text = latest_completion.record_id
  and latest_completion.completed_at is not null;
