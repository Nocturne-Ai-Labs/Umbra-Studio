/* Opaque SQLite handles and slice conversion only. SQL, schema, validation,
   transaction boundaries and recovery decisions live in Blood. */
#include <limits.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include "vendor/sqlite3.h"

typedef struct {
    sqlite3 *connection;
    unsigned char *value;
    size_t length;
} StudioSql;

static uint64_t open_connection(const unsigned char *path, size_t size, int flags) {
    if (!size || size > INT_MAX || memchr(path, 0, size)) return 0;
    char *name = malloc(size + 1);
    if (!name) return 0;
    memcpy(name, path, size);
    name[size] = 0;
    StudioSql *db = calloc(1, sizeof(*db));
    if (!db) { free(name); return 0; }
    int rc = sqlite3_open_v2(name, &db->connection, flags | SQLITE_OPEN_NOFOLLOW | SQLITE_OPEN_NOMUTEX, NULL);
    free(name);
    if (rc != SQLITE_OK) {
        sqlite3_close(db->connection);
        free(db);
        return 0;
    }
    sqlite3_db_config(db->connection, SQLITE_DBCONFIG_DEFENSIVE, 1, NULL);
    sqlite3_db_config(db->connection, SQLITE_DBCONFIG_TRUSTED_SCHEMA, 0, NULL);
    /* Only this separate process waits. Studio's HTTP event loop stays free. */
    sqlite3_busy_timeout(db->connection, (flags & SQLITE_OPEN_CREATE) ? 4000 : 0);
    return (uint64_t)(uintptr_t)db;
}

uint64_t studio_sql_open(const unsigned char *path, size_t size) {
    return open_connection(path, size, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_URI);
}

uint64_t studio_sql_existing(const unsigned char *path, size_t size) {
    return open_connection(path, size, SQLITE_OPEN_READWRITE | SQLITE_OPEN_URI);
}

uint64_t studio_sql_readonly(const unsigned char *path, size_t size) {
    return open_connection(path, size, SQLITE_OPEN_READONLY);
}

void studio_sql_close(uint64_t handle) {
    StudioSql *db = (StudioSql *)(uintptr_t)handle;
    if (!db) return;
    sqlite3_close(db->connection);
    free(db->value);
    free(db);
}

/* Execute exactly one statement and return its scalar text byte count.
   Bound values are always data. A negative result is a SQLite error code. */
int64_t studio_sql_run(uint64_t handle, const unsigned char *sql, size_t n,
        const unsigned char *a, size_t na, const unsigned char *b, size_t nb) {
    StudioSql *db = (StudioSql *)(uintptr_t)handle;
    sqlite3_stmt *stmt = NULL;
    const char *tail = NULL;
    if (!db || !n || n > INT_MAX || na > INT_MAX || nb > INT_MAX) return -SQLITE_MISUSE;
    free(db->value);
    db->value = NULL;
    db->length = 0;
    int rc = sqlite3_prepare_v2(db->connection, (const char *)sql, (int)n, &stmt, &tail);
    if (rc != SQLITE_OK) return -rc;
    if (!stmt || tail != (const char *)sql + n) {
        sqlite3_finalize(stmt);
        return -SQLITE_MISUSE;
    }
    int count = sqlite3_bind_parameter_count(stmt);
    if (count > 2) rc = SQLITE_RANGE;
    if (rc == SQLITE_OK && count >= 1)
        rc = sqlite3_bind_text(stmt, 1, na ? (const char *)a : "", (int)na, SQLITE_STATIC);
    if (rc == SQLITE_OK && count >= 2)
        rc = sqlite3_bind_text(stmt, 2, nb ? (const char *)b : "", (int)nb, SQLITE_STATIC);
    if (rc == SQLITE_OK) rc = sqlite3_step(stmt);
    if (rc == SQLITE_ROW) {
        const unsigned char *text = sqlite3_column_text(stmt, 0);
        int length = sqlite3_column_bytes(stmt, 0);
        if (length > 64 * 1024 * 1024) rc = SQLITE_TOOBIG;
        else if (length > 0) {
            db->value = malloc((size_t)length);
            if (!db->value || !text) rc = SQLITE_NOMEM;
            else {
                memcpy(db->value, text, (size_t)length);
                db->length = (size_t)length;
            }
        }
        if (rc == SQLITE_ROW) {
            rc = sqlite3_step(stmt);
            if (rc == SQLITE_ROW) rc = SQLITE_MISMATCH;
        }
    }
    int end = sqlite3_finalize(stmt);
    if (rc != SQLITE_DONE) return -rc;
    return end == SQLITE_OK ? (int64_t)db->length : -end;
}

int32_t studio_sql_copy(uint64_t handle, unsigned char *out, size_t n) {
    StudioSql *db = (StudioSql *)(uintptr_t)handle;
    if (!db || db->length != n) return 0;
    if (n) memcpy(out, db->value, n);
    return 1;
}
