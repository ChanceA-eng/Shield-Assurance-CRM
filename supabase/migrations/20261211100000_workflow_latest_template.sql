begin;
do $migration$
declare definition text; old_pattern text:='^[a-z][a-z0-9_]{0,79}:[1-9][0-9]{0,8}$';
  new_pattern text:='^[a-z][a-z0-9_]{0,79}:(latest|[1-9][0-9]{0,8})$';
begin
  definition:=pg_get_functiondef('public.validate_workflow_definition(jsonb)'::regprocedure);
  if strpos(definition,new_pattern)>0 then
    return;
  end if;
  if strpos(definition,old_pattern)=0 then
    raise exception 'Workflow template validation changed; review the migration';
  end if;
  execute replace(definition,old_pattern,new_pattern);
end
$migration$;
notify pgrst,'reload schema';
commit;
