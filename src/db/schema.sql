-- Kaona on-device database (SQLite). Migration 1.
-- Applied by tauri-plugin-sql at start-up (see src-tauri/src/lib.rs).
-- The browser build keeps the same records in localStorage (src/db/local-db.js).

create table if not exists local_tracks (
  id             text primary key,            -- 'local:' + hash of the path
  file_uri       text not null unique,        -- absolute path
  title          text not null,
  artist         text not null,
  album          text,
  album_artist   text,
  track_no       integer,
  disc_no        integer,
  year           integer,
  genre          text,
  duration_ms    integer not null default 0,
  artwork_uri    text,                        -- cover file in the app cache
  isrc           text,
  server_track_id text,                       -- tracks.id on kaona-api once resolved
  release_id     text,                        -- when downloaded from Uppwind
  folder         text not null,               -- the watched folder it came from
  file_size      integer,
  modified_ms    integer,
  added_at       integer not null,
  play_count     integer not null default 0,
  last_played_at integer
);
create index if not exists local_tracks_album_idx on local_tracks (album_artist, album, disc_no, track_no);
create index if not exists local_tracks_artist_idx on local_tracks (artist);
create index if not exists local_tracks_folder_idx on local_tracks (folder);

create table if not exists local_folders (
  path         text primary key,
  added_at     integer not null,
  last_scan_at integer,
  track_count  integer not null default 0
);

create table if not exists servers (
  id         text primary key,
  kind       text not null default 'subsonic',
  name       text not null,
  url        text not null,
  username   text not null,
  token      text not null,                   -- md5(password + salt); the password is never stored
  salt       text not null,
  added_at   integer not null,
  last_ok_at integer
);

create table if not exists local_playlists (
  id         text primary key,
  server_id  text,                            -- playlists.id on kaona-api when it is a synced room
  title      text not null,
  updated_at integer not null
);

create table if not exists local_playlist_items (
  playlist_id text not null references local_playlists(id) on delete cascade,
  position    integer not null,
  track_id    text not null,
  primary key (playlist_id, position)
);

create table if not exists play_log (
  id          integer primary key autoincrement,
  track_id    text not null,
  ctx_key     text,
  started_at  integer not null,
  ms_played   integer not null,
  duration_ms integer not null default 0,
  counted     integer not null default 0,     -- met the listen rule
  synced      integer not null default 0      -- sent to kaona-api
);
create index if not exists play_log_unsynced_idx on play_log (synced, started_at);

create table if not exists likes (
  track_id   text primary key,
  created_at integer not null,
  synced     integer not null default 0
);

create table if not exists settings (
  key   text primary key,
  value text not null                          -- JSON
);
