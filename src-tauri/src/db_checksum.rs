//! The first migration's checksum, whatever the line endings it was built
//! with. tauri-plugin-sql (sqlx) keeps a SHA-384 of each migration's text in
//! the database and refuses to start when it changed. Migration 1 is
//! src/db/schema.sql, taken as it is on disk (include_str!): CRLF in a
//! Windows checkout (the Windows, Linux and Android builds made from a
//! Windows folder), LF in a git clone elsewhere (macOS, Linux, the CI). The same file, the other line endings: the checksum kept
//! is put to this build's, before the database is opened. Anything else
//! (another text) is left alone, for sqlx to say.

use sha2::{Digest, Sha384};
use tauri::{AppHandle, Manager, Runtime};

/// The checksum to write instead of `stored`, or None: the same as this
/// build's, or not the same text with other line endings.
pub fn wanted(stored: &[u8], sql: &str) -> Option<Vec<u8>> {
    let current = Sha384::digest(sql.as_bytes()).to_vec();
    if stored == current.as_slice() {
        return None;
    }
    let lf = sql.replace("\r\n", "\n");
    let crlf = lf.replace('\n', "\r\n");
    let same_text = [lf, crlf].iter().any(|v| Sha384::digest(v.as_bytes()).as_slice() == stored);
    if same_text { Some(current) } else { None }
}

/// Puts migration 1's checksum right in `kaona.db` (the plugin's file, in the
/// app config dir), if it has one from the other line endings. Run by a
/// plugin registered before tauri-plugin-sql, which opens the database in
/// its own setup (`preload` in tauri.conf.json).
pub fn repair<R: Runtime>(app: &AppHandle<R>, sql: &'static str) {
    let Ok(dir) = app.path().app_config_dir() else { return };
    let file = dir.join("kaona.db");
    if !file.exists() {
        return;
    }
    let Some(path) = file.to_str().map(|s| s.to_string()) else { return };
    match tauri::async_runtime::block_on(repair_file(&path, sql)) {
        Ok(true) => eprintln!("[db] migration 1 : empreinte reprise (fins de ligne)"),
        Ok(false) => {}
        Err(e) => eprintln!("[db] migration 1 : empreinte non vérifiée : {e}"),
    }
}

/// The same on a database file: true when the checksum was put right.
pub async fn repair_file(path: &str, sql: &str) -> Result<bool, sqlx::Error> {
    use sqlx::{Connection, SqliteConnection};
    let mut conn = SqliteConnection::connect(&format!("sqlite:{path}")).await?;
    // No table yet (a new database): nothing to put right.
    let row: Option<(Vec<u8>,)> = sqlx::query_as("select checksum from _sqlx_migrations where version = 1")
        .fetch_optional(&mut conn)
        .await
        .unwrap_or(None);
    let mut fixed = false;
    if let Some((stored,)) = row {
        if let Some(want) = wanted(&stored, sql) {
            sqlx::query("update _sqlx_migrations set checksum = ? where version = 1").bind(want).execute(&mut conn).await?;
            fixed = true;
        }
    }
    conn.close().await?;
    Ok(fixed)
}

/// That repair as a plugin, to register just before tauri-plugin-sql.
pub fn plugin<R: Runtime>(sql: &'static str) -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("kaona-db-checksum")
        .setup(move |app, _api| {
            repair(app, sql);
            Ok(())
        })
        .build()
}

#[cfg(test)]
mod tests {
    use super::*;

    const SQL_LF: &str = "create table a (x int);\ncreate table b (y int);\n";

    #[test]
    fn other_line_endings_are_taken_over() {
        let crlf = SQL_LF.replace('\n', "\r\n");
        let stored_crlf = Sha384::digest(crlf.as_bytes()).to_vec();
        let stored_lf = Sha384::digest(SQL_LF.as_bytes()).to_vec();
        // Built from git (LF), a database made by a Windows build (CRLF): fixed.
        assert_eq!(wanted(&stored_crlf, SQL_LF), Some(stored_lf.clone()));
        // And the other way round.
        assert_eq!(wanted(&stored_lf, &crlf), Some(stored_crlf.clone()));
        // The same: nothing to do.
        assert_eq!(wanted(&stored_lf, SQL_LF), None);
    }

    #[test]
    fn a_database_from_the_other_line_endings_opens() {
        let dir = std::env::temp_dir().join(format!("kaona-db-checksum-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("kaona.db");
        let _ = std::fs::remove_file(&file);
        let path = file.to_str().unwrap().to_string();
        let crlf = SQL_LF.replace('\n', "\r\n");
        tauri::async_runtime::block_on(async {
            use sqlx::{Connection, SqliteConnection};
            // A database made by a Windows build: sqlx's table with the CRLF checksum.
            let mut c = SqliteConnection::connect(&format!("sqlite:{path}?mode=rwc")).await.unwrap();
            sqlx::query("create table _sqlx_migrations (version bigint primary key, description text not null, installed_on timestamp not null default current_timestamp, success boolean not null, checksum blob not null, execution_time bigint not null)").execute(&mut c).await.unwrap();
            sqlx::query("insert into _sqlx_migrations (version, description, success, checksum, execution_time) values (1, 'initial schema', 1, ?, 0)").bind(Sha384::digest(crlf.as_bytes()).to_vec()).execute(&mut c).await.unwrap();
            c.close().await.unwrap();
            // A build from git (LF): put right, once.
            assert!(repair_file(&path, SQL_LF).await.unwrap());
            assert!(!repair_file(&path, SQL_LF).await.unwrap());
            let mut c = SqliteConnection::connect(&format!("sqlite:{path}")).await.unwrap();
            let (sum,): (Vec<u8>,) = sqlx::query_as("select checksum from _sqlx_migrations where version = 1").fetch_one(&mut c).await.unwrap();
            assert_eq!(sum, Sha384::digest(SQL_LF.as_bytes()).to_vec());
            c.close().await.unwrap();
            // A new database (no table): nothing to do.
            let fresh = dir.join("fresh.db");
            std::fs::File::create(&fresh).unwrap();
            assert!(!repair_file(fresh.to_str().unwrap(), SQL_LF).await.unwrap());
        });
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn another_text_is_left_to_sqlx() {
        let other = Sha384::digest(b"create table c (z int);\n").to_vec();
        assert_eq!(wanted(&other, SQL_LF), None);
    }
}
