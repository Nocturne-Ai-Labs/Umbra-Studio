/* Blood's portable Stat has no birth time. Translate one no-follow stat to
 * size, creation, change and modification times (Unix nanoseconds).
 * Return 1 for files, 2 for directories, 0 for absent or special entries
 * and -1 for other errors. Six fields also request the file ID (low/high) and real change time.
 * In that mode return 3 for links or special entries so Gallery can
 * distinguish those from an absent sidecar. */
#ifndef _WIN32
#define _GNU_SOURCE
#endif
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
static int64_t ticks(FILETIME t) {
    int64_t raw = (int64_t)(((uint64_t)t.dwHighDateTime << 32) | t.dwLowDateTime);
    if (raw <= 0) return 0;
    int64_t offset = raw - 116444736000000000LL;
    if (offset > INT64_MAX / 100) return INT64_MAX;
    if (offset < INT64_MIN / 100) return INT64_MIN;
    return offset * 100;
}

static wchar_t *win_path(const unsigned char *p, size_t n, wchar_t **allocation) {
    if (!n || n > 131072 || memchr(p, 0, n)) return NULL;
    wchar_t *buffer = malloc((n + 10) * sizeof(*buffer));
    if (!buffer) return NULL;
    wchar_t *path = buffer + 8;
    int len = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, (const char *)p, (int)n, path, (int)n);
    if (!len) { free(buffer); return NULL; }
    path[len] = 0;
    for (int i = 0; i < len; ++i) if (path[i] == '/') path[i] = '\\';
    if (len >= MAX_PATH && path[1] == ':' && path[2] == '\\') {
        path -= 4;
        memcpy(path, L"\\\\?\\", 4 * sizeof(*path));
    } else if (len >= MAX_PATH && path[0] == '\\' && path[1] == '\\' && path[2] != '?' && path[2] != '.') {
        path -= 6;
        memcpy(path, L"\\\\?\\UNC\\", 8 * sizeof(*path));
    }
    *allocation = buffer;
    return path;
}

/* Blood's resolve() retains the input's casing. Gallery URLs need the
 * spelling on disk, including every component after a junction. Return
 * the native prefix as well, so Blood can distinguish UNC and DOS paths. */
int32_t studio_fs_realpath(const unsigned char *p, size_t n, unsigned char *out, size_t cap) {
    if (!cap || cap > 131072) return 0;
    wchar_t *buffer;
    wchar_t *path = win_path(p, n, &buffer);
    if (!path) return 0;
    HANDLE file = CreateFileW(path, 0, FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE,
                              NULL, OPEN_EXISTING, FILE_FLAG_BACKUP_SEMANTICS, NULL);
    free(buffer);
    if (file == INVALID_HANDLE_VALUE) return 0;
    int32_t bytes = 0;
    if (GetFileType(file) == FILE_TYPE_DISK) {
        wchar_t local[512];
        DWORD len = GetFinalPathNameByHandleW(file, local, 512, FILE_NAME_NORMALIZED | VOLUME_NAME_DOS);
        wchar_t *full = local;
        if (len >= 512) {
            DWORD count = len + 1;
            full = count <= 32769 ? malloc((size_t)count * sizeof(*full)) : NULL;
            len = full ? GetFinalPathNameByHandleW(file, full, count, FILE_NAME_NORMALIZED | VOLUME_NAME_DOS) : 0;
            if (len >= count) len = 0;
        }
        if (len) bytes = WideCharToMultiByte(CP_UTF8, WC_ERR_INVALID_CHARS, full, (int)len,
                                               (char *)out, (int)cap, NULL, NULL);
        if (full != local) free(full);
    }
    CloseHandle(file);
    return bytes;
}

/* The durable rename primitive can retry internally. Obtain delete access
 * before entering it, blocking in-place writers until replacement finishes.
 * Zero means a transient sharing violation. Other failures are permanent. */
uint64_t studio_pref_guard(const unsigned char *p, size_t n) {
    wchar_t *buffer;
    wchar_t *path = win_path(p, n, &buffer);
    if (!path) return UINT64_MAX;
    HANDLE file = CreateFileW(path, DELETE | FILE_READ_ATTRIBUTES,
                              FILE_SHARE_READ | FILE_SHARE_DELETE, NULL,
                              OPEN_EXISTING, FILE_FLAG_OPEN_REPARSE_POINT, NULL);
    DWORD code = file == INVALID_HANDLE_VALUE ? GetLastError() : ERROR_SUCCESS;
    free(buffer);
    if (file == INVALID_HANDLE_VALUE) {
        return code == ERROR_SHARING_VIOLATION || code == ERROR_LOCK_VIOLATION ? 0 : UINT64_MAX;
    }
    BY_HANDLE_FILE_INFORMATION info;
    if (!GetFileInformationByHandle(file, &info)
        || (info.dwFileAttributes & (FILE_ATTRIBUTE_DIRECTORY | FILE_ATTRIBUTE_REPARSE_POINT | FILE_ATTRIBUTE_READONLY))) {
        CloseHandle(file);
        return UINT64_MAX;
    }
    return (uint64_t)(uintptr_t)file;
}

void studio_pref_release(uint64_t handle) {
    CloseHandle((HANDLE)(uintptr_t)handle);
}

/* No REPLACE_EXISTING. Portable Windows installs can be on exFAT where
 * hard links are unavailable. Both paths are siblings on one volume. */
int32_t studio_pref_create(const unsigned char *src, size_t ns, const unsigned char *dest, size_t nd) {
    wchar_t *a = NULL, *b = NULL;
    wchar_t *from = win_path(src, ns, &a);
    wchar_t *to = win_path(dest, nd, &b);
    BOOL ok = from && to && MoveFileExW(from, to, MOVEFILE_WRITE_THROUGH);
    DWORD code = !ok && from && to ? GetLastError() : ERROR_SUCCESS;
    free(a);
    free(b);
    if (code == ERROR_NOT_SAME_DEVICE || code == ERROR_NOT_SUPPORTED) return -1;
    return ok ? 1 : 0;
}

int32_t studio_fs_info(const unsigned char *p, size_t n, int64_t *out, size_t count) {
    if (count != 4 && count != 5 && count != 6) return -1;
    wchar_t *buffer;
    wchar_t *path = win_path(p, n, &buffer);
    if (!path) return -1;
    if (count == 6) {
        HANDLE file = CreateFileW(path, FILE_READ_ATTRIBUTES,
            FILE_SHARE_READ | FILE_SHARE_WRITE | FILE_SHARE_DELETE, NULL, OPEN_EXISTING,
            FILE_FLAG_BACKUP_SEMANTICS | FILE_FLAG_OPEN_REPARSE_POINT, NULL);
        DWORD error = file == INVALID_HANDLE_VALUE ? GetLastError() : ERROR_SUCCESS;
        free(buffer);
        if (file == INVALID_HANDLE_VALUE) {
            return error == ERROR_FILE_NOT_FOUND || error == ERROR_PATH_NOT_FOUND || error == ERROR_DIRECTORY ? 0 : -1;
        }
        FILE_BASIC_INFO basic;
        BY_HANDLE_FILE_INFORMATION info;
        BOOL ok = GetFileInformationByHandle(file, &info)
            && GetFileInformationByHandleEx(file, FileBasicInfo, &basic, sizeof(basic));
        CloseHandle(file);
        if (!ok) return -1;
        if (basic.FileAttributes & (FILE_ATTRIBUTE_DEVICE | FILE_ATTRIBUTE_REPARSE_POINT)) return 3;
        if (basic.FileAttributes & FILE_ATTRIBUTE_DIRECTORY) return 2;
        out[0] = (int64_t)(((uint64_t)info.nFileSizeHigh << 32) | info.nFileSizeLow);
        out[1] = ticks(info.ftCreationTime);
        out[2] = ticks((FILETIME){basic.ChangeTime.LowPart, (DWORD)basic.ChangeTime.HighPart});
        out[3] = ticks(info.ftLastWriteTime);
        out[4] = info.nFileIndexLow;
        out[5] = info.nFileIndexHigh;
        return 1;
    }
    WIN32_FILE_ATTRIBUTE_DATA data;
    BOOL ok = GetFileAttributesExW(path, GetFileExInfoStandard, &data);
    DWORD code = ok ? ERROR_SUCCESS : GetLastError();
    free(buffer);
    if (!ok) return (code == ERROR_FILE_NOT_FOUND || code == ERROR_PATH_NOT_FOUND || code == ERROR_DIRECTORY) ? 0 : -1;
    if (data.dwFileAttributes & FILE_ATTRIBUTE_DEVICE) return 0;
    // Listings skip reparse points. Transfers request only the fifth field
    // after a no-follow regular-file check, including hydrated cloud files.
    if (count == 4 && (data.dwFileAttributes & FILE_ATTRIBUTE_REPARSE_POINT)) return 0;
    out[0] = (int64_t)(((uint64_t)data.nFileSizeHigh << 32) | data.nFileSizeLow);
    out[1] = ticks(data.ftCreationTime);
    out[2] = 0;
    out[3] = ticks(data.ftLastWriteTime);
    if (count == 5) out[4] = ticks(data.ftLastAccessTime);
    return data.dwFileAttributes & FILE_ATTRIBUTE_DIRECTORY ? 2 : 1;
}
#else
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <sys/stat.h>

int32_t studio_fs_realpath(const unsigned char *p, size_t n, unsigned char *out, size_t cap) {
    if (!n || n > 131072 || !cap || cap > 131072 || memchr(p, 0, n)) return 0;
    char *path = strndup((const char *)p, n);
    char *full = path ? realpath(path, NULL) : NULL;
    free(path);
    if (!full) return 0;
    size_t len = strlen(full);
    if (len > cap) len = 0;
    memcpy(out, full, len);
    free(full);
    return (int32_t)len;
}

/* POSIX rename has no Windows share flags. Blood still checks identity
 * and expected bytes on every host. */
uint64_t studio_pref_guard(const unsigned char *p, size_t n) {
    (void)p;
    (void)n;
    return 1;
}

void studio_pref_release(uint64_t handle) {
    (void)handle;
}

int32_t studio_pref_create(const unsigned char *src, size_t ns, const unsigned char *dest, size_t nd) {
    if (!ns || !nd || ns > 131072 || nd > 131072 || memchr(src, 0, ns) || memchr(dest, 0, nd)) return 0;
    char *from = strndup((const char *)src, ns);
    char *to = strndup((const char *)dest, nd);
    int ok = 0;
    if (from && to) {
        if (renameat2(AT_FDCWD, from, AT_FDCWD, to, RENAME_NOREPLACE) == 0) ok = 1;
        // A bind mount can report the same st_dev but still return EXDEV.
        // Only verified transfers can fall back to exclusive copy.
        else if (errno == EXDEV || errno == ENOSYS || errno == EOPNOTSUPP || errno == EINVAL) ok = -1;
    }
    free(from);
    free(to);
    return ok;
}

static int64_t nanos(int64_t sec, int64_t ns) {
    if (sec > (INT64_MAX - ns) / 1000000000) return INT64_MAX;
    if (sec < INT64_MIN / 1000000000) return INT64_MIN;
    return sec * 1000000000 + ns;
}

int32_t studio_fs_info(const unsigned char *p, size_t n, int64_t *out, size_t count) {
    if ((count != 4 && count != 5 && count != 6) || !n || n > 131072 || memchr(p, 0, n)) return -1;
    char *path = malloc(n + 1);
    if (!path) return -1;
    memcpy(path, p, n);
    path[n] = 0;
    struct statx st;
    unsigned mode;
    if (statx(AT_FDCWD, path, AT_SYMLINK_NOFOLLOW | AT_NO_AUTOMOUNT,
              STATX_INO | STATX_SIZE | STATX_ATIME | STATX_MTIME | STATX_CTIME | STATX_BTIME | STATX_TYPE, &st) == 0) {
        mode = st.stx_mode;
        if (count == 6) {
            out[4] = (uint32_t)st.stx_ino;
            out[5] = st.stx_ino >> 32;
        }
        out[0] = (int64_t)st.stx_size;
        out[1] = st.stx_mask & STATX_BTIME ? nanos(st.stx_btime.tv_sec, st.stx_btime.tv_nsec) : 0;
        out[2] = nanos(st.stx_ctime.tv_sec, st.stx_ctime.tv_nsec);
        out[3] = nanos(st.stx_mtime.tv_sec, st.stx_mtime.tv_nsec);
        if (count == 5) out[4] = nanos(st.stx_atime.tv_sec, st.stx_atime.tv_nsec);
    } else {
        struct stat s;
        if (lstat(path, &s)) {
            int code = errno;
            free(path);
            return (code == ENOENT || code == ENOTDIR) ? 0 : -1;
        }
        mode = s.st_mode;
        if (count == 6) {
            out[4] = (uint32_t)s.st_ino;
            out[5] = (uint64_t)s.st_ino >> 32;
        }
        out[0] = s.st_size;
        out[1] = 0;
        out[2] = nanos(s.st_ctim.tv_sec, s.st_ctim.tv_nsec);
        out[3] = nanos(s.st_mtim.tv_sec, s.st_mtim.tv_nsec);
        if (count == 5) out[4] = nanos(s.st_atim.tv_sec, s.st_atim.tv_nsec);
    }
    free(path);
    return S_ISREG(mode) ? 1 : S_ISDIR(mode) ? 2 : (count == 6 ? 3 : 0);
}
#endif
