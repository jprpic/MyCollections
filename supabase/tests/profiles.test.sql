begin;

select plan(10);

insert into auth.users (id, email, raw_user_meta_data)
values
    (
        '10000000-0000-0000-0000-0000000000ad',
        'ada@example.test',
        '{"given_name":"  Ada  "}'
    ),
    (
        '10000000-0000-0000-0000-00000000dead',
        'password-user@example.test',
        '{}'
    );

select is(
    (select display_name
     from public.profiles
     where id = '10000000-0000-0000-0000-0000000000ad'),
    'Ada',
    'the profile trigger copies the trimmed given name'
);

select is(
    (select display_name
     from public.profiles
     where id = '10000000-0000-0000-0000-00000000dead'),
    'Collector 0000dead',
    'a user without a given name gets the generated Collector display name'
);

select is(
    (select count(*)::integer
     from public.profiles
     where id = '10000000-0000-0000-0000-0000000000ad'),
    1,
    'each user gets exactly one profile'
);

select is(
    (select server_revision
     from public.profiles
     where id = '10000000-0000-0000-0000-0000000000ad'),
    1::bigint,
    'a sign-up profile starts at revision 1 so the first delta pull delivers it'
);

select is(
    (select high_water_revision
     from public.sync_streams
     where owner_id = '10000000-0000-0000-0000-0000000000ad'
       and entity_type = 'profile'),
    1::bigint,
    'the sign-up profile stream high-water mark matches its revision'
);

select throws_ok(
    $$ insert into public.profiles (id, display_name)
       values ('10000000-0000-0000-0000-0000000000ad', 'Duplicate') $$,
    '23505',
    null,
    'a second profile for the same user is rejected'
);

set local role authenticated;
select set_config('request.jwt.claim.sub',
                  '10000000-0000-0000-0000-0000000000ad',
                  true);

select is(
    (select count(*)::integer
     from public.profiles
     where id in (
         '10000000-0000-0000-0000-0000000000ad',
         '10000000-0000-0000-0000-00000000dead'
     )),
    2,
    'an authenticated user can select profiles'
);

update public.profiles
set display_name = 'Ada Lovelace'
where id = '10000000-0000-0000-0000-0000000000ad';

select is(
    (select display_name
     from public.profiles
     where id = '10000000-0000-0000-0000-0000000000ad'),
    'Ada Lovelace',
    'an owner can update their own display name'
);

update public.profiles
set display_name = 'Hacked'
where id = '10000000-0000-0000-0000-00000000dead';

select is(
    (select display_name
     from public.profiles
     where id = '10000000-0000-0000-0000-00000000dead'),
    'Collector 0000dead',
    'a non-owner update leaves the other profile unchanged'
);

reset role;
set local role anon;

select throws_ok(
    $$ select * from public.profiles $$,
    '42501',
    null,
    'the anonymous role cannot select profiles'
);

reset role;

select * from finish();
rollback;
