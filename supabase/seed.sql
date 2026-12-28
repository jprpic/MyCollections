create extension if not exists pgcrypto;

insert into auth.users (
    instance_id,
    id,
    aud,
    role,
    email,
    encrypted_password,
    email_confirmed_at,
    raw_app_meta_data,
    raw_user_meta_data,
    created_at,
    updated_at,
    confirmation_token,
    email_change,
    email_change_token_new,
    recovery_token
)
values
    (
        '00000000-0000-0000-0000-000000000000',
        '50000000-0000-0000-0000-000000000001',
        'authenticated',
        'authenticated',
        'collector@mycollections.test',
        crypt('LocalCollector123!', gen_salt('bf')),
        now(),
        '{"provider":"email","providers":["email"]}',
        '{}',
        now(),
        now(),
        '',
        '',
        '',
        ''
    ),
    (
        '00000000-0000-0000-0000-000000000000',
        '50000000-0000-0000-0000-000000000002',
        'authenticated',
        'authenticated',
        'reader@mycollections.test',
        crypt('LocalReader123!', gen_salt('bf')),
        now(),
        '{"provider":"email","providers":["email"]}',
        '{}',
        now(),
        now(),
        '',
        '',
        '',
        ''
    )
on conflict (id) do update
set
    email = excluded.email,
    encrypted_password = excluded.encrypted_password,
    email_confirmed_at = excluded.email_confirmed_at,
    raw_app_meta_data = excluded.raw_app_meta_data,
    raw_user_meta_data = excluded.raw_user_meta_data,
    updated_at = excluded.updated_at;

insert into auth.identities (
    id,
    user_id,
    identity_data,
    provider,
    provider_id,
    last_sign_in_at,
    created_at,
    updated_at
)
values
    (
        '50000000-0000-0000-0000-000000000001',
        '50000000-0000-0000-0000-000000000001',
        jsonb_build_object(
            'sub', '50000000-0000-0000-0000-000000000001',
            'email', 'collector@mycollections.test',
            'email_verified', true,
            'phone_verified', false
        ),
        'email',
        '50000000-0000-0000-0000-000000000001',
        now(),
        now(),
        now()
    ),
    (
        '50000000-0000-0000-0000-000000000002',
        '50000000-0000-0000-0000-000000000002',
        jsonb_build_object(
            'sub', '50000000-0000-0000-0000-000000000002',
            'email', 'reader@mycollections.test',
            'email_verified', true,
            'phone_verified', false
        ),
        'email',
        '50000000-0000-0000-0000-000000000002',
        now(),
        now(),
        now()
    )
on conflict (provider_id, provider) do update
set
    identity_data = excluded.identity_data,
    last_sign_in_at = excluded.last_sign_in_at,
    updated_at = excluded.updated_at;
