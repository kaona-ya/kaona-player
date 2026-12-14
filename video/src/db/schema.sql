-- Kaona Video Player SQLite Schema v1

create table if not exists settings (
    key text primary key,
    value text not null
);

create table if not exists servers (
    id text primary key,
    name text not null,
    kind text not null default 'jellyfin',
    url text not null,
    fallback_url text not null default '',
    username text not null default '',
    token text not null default '',
    user_id text not null default '',
    added_at integer not null
);

create table if not exists folders (
    path text primary key,
    added_at integer not null
);

create table if not exists local_videos (
    id text primary key,
    path text not null unique,
    folder text not null,
    title text not null,
    year integer,
    container text not null default '',
    size integer not null default 0,
    mtime integer not null default 0,
    dv_profile text not null default '',
    hdr_type text not null default '',
    resolution text not null default '',
    audio_tag text not null default '',
    duration_sec real not null default 0,
    position_sec real not null default 0,
    watched integer not null default 0,
    play_count integer not null default 0,
    last_played_at integer
);

create table if not exists watch_history (
    item_id text primary key,
    title text not null,
    subtitle text not null default '',
    source_kind text not null default 'local',
    server_id text not null default '',
    poster_url text not null default '',
    backdrop_url text not null default '',
    stream_url text not null default '',
    local_path text not null default '',
    dv_profile text not null default '',
    hdr_type text not null default '',
    resolution text not null default '',
    position_sec real not null default 0,
    duration_sec real not null default 0,
    updated_at integer not null
);

