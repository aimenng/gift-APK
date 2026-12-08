-- Keep relationship transitions inside one transaction. The advisory lock is
-- deliberately shared by accept/reject/disconnect: two-person product scale,
-- correctness first; no cross-instance JS mutex or compensating HTTP rollback.
begin;

create or replace function public.respond_binding_request(
  p_request_id uuid,
  p_target_user_id uuid,
  p_action text
) returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_request public.binding_requests%rowtype;
  v_requester public.users%rowtype;
  v_target public.users%rowtype;
begin
  if p_action is null or p_action not in ('accept', 'reject') then
    raise exception 'invalid binding action' using errcode = '22023';
  end if;
  -- Fixed namespace for ALL relationship lifecycle writers in this migration.
  perform pg_advisory_xact_lock(705351892, 1);
  select * into v_request from public.binding_requests
    where id = p_request_id and target_user_id = p_target_user_id for update;
  if not found then return jsonb_build_object('outcome', 'not_found'); end if;
  if v_request.status <> 'pending' then return jsonb_build_object('outcome', 'already_processed'); end if;
  if v_request.expires_at <= clock_timestamp() then
    update public.binding_requests set status = 'expired', updated_at = clock_timestamp() where id = p_request_id;
    return jsonb_build_object('outcome', 'expired');
  end if;
  perform 1 from public.users where id in (v_request.requester_user_id, v_request.target_user_id) order by id for update;
  select * into v_requester from public.users where id = v_request.requester_user_id;
  select * into v_target from public.users where id = v_request.target_user_id;
  if v_requester.id is null or v_target.id is null or v_requester.id = v_target.id then
    return jsonb_build_object('outcome', 'not_found');
  end if;

  if p_action = 'reject' then
    update public.binding_requests set status = 'rejected', confirmed_at = clock_timestamp(), updated_at = clock_timestamp() where id = p_request_id;
  else
    if v_requester.partner_id is not null or v_requester.bound_invitation_code is not null
      or v_target.partner_id is not null or v_target.bound_invitation_code is not null then
      update public.binding_requests set status = 'rejected', confirmed_at = clock_timestamp(), updated_at = clock_timestamp() where id = p_request_id;
      return jsonb_build_object('outcome', 'conflict');
    end if;
    update public.users set partner_id = v_target.id, bound_invitation_code = v_target.invitation_code
      where id = v_requester.id returning * into v_requester;
    update public.users set partner_id = v_requester.id, bound_invitation_code = v_requester.invitation_code
      where id = v_target.id returning * into v_target;
    update public.binding_requests set status = 'accepted', confirmed_at = clock_timestamp(), updated_at = clock_timestamp() where id = p_request_id;
    insert into public.user_settings(user_id, is_connected) values (v_requester.id, true), (v_target.id, true)
      on conflict (user_id) do update set is_connected = true, updated_at = clock_timestamp();
    -- Retire other pending requests involving either participant, including the
    -- reverse invitation. A later disconnect cannot revive an old invitation.
    update public.binding_requests set status = 'cancelled', updated_at = clock_timestamp()
      where status = 'pending' and id <> p_request_id
        and (requester_user_id in (v_requester.id, v_target.id) or target_user_id in (v_requester.id, v_target.id));
  end if;
  return jsonb_build_object(
    'outcome', case when p_action = 'accept' then 'accepted' else 'rejected' end,
    'requester', to_jsonb(v_requester) - 'password_hash' - 'token_version',
    'target', to_jsonb(v_target) - 'password_hash' - 'token_version'
  );
end;
$$;

create or replace function public.disconnect_binding(
  p_user_id uuid,
  p_expected_partner_id uuid
) returns jsonb
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_self public.users%rowtype;
  v_partner public.users%rowtype;
  v_affected uuid[];
begin
  perform pg_advisory_xact_lock(705351892, 1);
  perform 1 from public.users where id in (p_user_id, p_expected_partner_id) order by id for update;
  select * into v_self from public.users where id = p_user_id;
  if not found then return jsonb_build_object('outcome', 'not_found'); end if;
  if v_self.partner_id is distinct from p_expected_partner_id then
    return jsonb_build_object('outcome', 'conflict');
  end if;
  select * into v_partner from public.users where id = v_self.partner_id and partner_id = v_self.id;
  v_affected := array[v_self.id];
  if v_partner.id is not null then v_affected := array_append(v_affected, v_partner.id); end if;
  update public.users set partner_id = null, bound_invitation_code = null where id = any(v_affected);
  insert into public.user_settings(user_id, is_connected) select unnest(v_affected), false
    on conflict (user_id) do update set is_connected = false, updated_at = clock_timestamp();
  update public.binding_requests set status = 'cancelled', updated_at = clock_timestamp()
    where status = 'pending' and (requester_user_id = any(v_affected) or target_user_id = any(v_affected));
  select * into v_self from public.users where id = p_user_id;
  return jsonb_build_object(
    'outcome', 'disconnected',
    'user', to_jsonb(v_self) - 'password_hash' - 'token_version',
    'partner', case when v_partner.id is null then null else to_jsonb(v_partner) - 'password_hash' - 'token_version' end
  );
end;
$$;

-- Explicit backend-only access, even when platform default privileges change.
revoke all on function public.respond_binding_request(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.disconnect_binding(uuid, uuid) from public, anon, authenticated;
grant execute on function public.respond_binding_request(uuid, uuid, text) to service_role;
grant execute on function public.disconnect_binding(uuid, uuid) to service_role;

insert into public.schema_migrations(version) values ('20261208_binding_lifecycle_atomic') on conflict (version) do nothing;
notify pgrst, 'reload schema';
commit;
