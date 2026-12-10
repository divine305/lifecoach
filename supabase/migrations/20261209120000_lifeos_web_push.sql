create extension if not exists pg_cron;
create extension if not exists pg_net;

alter table public.notifications
  add column if not exists push_claimed_at timestamptz;

create table if not exists public.push_subscriptions (
  endpoint text primary key check (endpoint like 'https://%'),
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (char_length(endpoint) between 1 and 2048),
  check (char_length(p256dh) between 40 and 200),
  check (char_length(auth) between 16 and 100)
);

create index if not exists push_subscriptions_user_idx on public.push_subscriptions (user_id);

do $$
begin
  if not exists (
    select 1
    from pg_trigger
    where tgname = 'push_subscriptions_set_updated_at'
      and tgrelid = 'public.push_subscriptions'::regclass
      and not tgisinternal
  ) then
    create trigger push_subscriptions_set_updated_at
      before update on public.push_subscriptions
      for each row execute function public.set_updated_at();
  end if;
end;
$$;

alter table public.push_subscriptions enable row level security;
revoke all on public.push_subscriptions from public, anon, authenticated;
grant all on public.push_subscriptions to service_role;

create index if not exists notifications_push_due_idx
  on public.notifications (remind_at, push_claimed_at)
  where remind_at is not null and delivered_at is null and read_at is null;

create or replace function public.claim_due_push_notifications(p_limit integer default 100)
returns table (
  id uuid,
  user_id uuid,
  title text,
  body text,
  action_url text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'Push notification service authorization is required.' using errcode = '42501';
  end if;

  return query
  with due as (
    select notification.id
    from public.notifications as notification
    where notification.remind_at is not null
      and notification.remind_at <= now()
      and notification.delivered_at is null
      and notification.read_at is null
      and (
        notification.push_claimed_at is null
        or notification.push_claimed_at < now() - interval '10 minutes'
      )
      and exists (
        select 1
        from public.push_subscriptions as subscription
        where subscription.user_id = notification.user_id
      )
    order by notification.remind_at
    limit least(greatest(coalesce(p_limit, 100), 1), 500)
    for update of notification skip locked
  ),
  claimed as (
    update public.notifications as notification
    set push_claimed_at = now()
    from due
    where notification.id = due.id
    returning notification.id, notification.user_id, notification.title, notification.body, notification.action_url
  )
  select claimed.id, claimed.user_id, claimed.title, claimed.body, claimed.action_url
  from claimed;
end;
$$;

revoke all on function public.claim_due_push_notifications(integer) from public, anon, authenticated;
grant execute on function public.claim_due_push_notifications(integer) to service_role;

do $$
begin
  if not exists (
    select 1
    from cron.job
    where jobname = 'lifeos-push-reminders'
  ) then
    perform cron.schedule(
      'lifeos-push-reminders',
      '* * * * *',
      $job$
        select net.http_post(
          url := project_url.decrypted_secret || '/functions/v1/push-reminders',
          headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'x-push-cron-secret', cron_secret.decrypted_secret
          ),
          body := '{}'::jsonb
        )
        from vault.decrypted_secrets as project_url
        cross join vault.decrypted_secrets as cron_secret
        where project_url.name = 'lifeos_project_url'
          and cron_secret.name = 'lifeos_push_cron_secret';
      $job$
    );
  end if;
end;
$$;
