/* ScattaFrase.exe - native Win32 launcher (platform adapter only).
 *
 * It starts the Node.js "app host" shipped next to it (runtime\node.exe app\bootstrap\scripts\desktop-app.mjs ...),
 * tied to a Job Object so that the whole process tree dies with the launcher, reads its JSON-line events, opens the
 * control panel in the default browser, and keeps a very small window with a status line and two buttons.
 * The real UI (QR code, network choice, backup, restore...) lives in the browser panel served by the app host.
 *
 * Rules: Unicode (W) APIs only, no cmd.exe / PowerShell / PATH search, only system DLLs, no console window. */
#define WINVER 0x0A00
#define _WIN32_WINNT 0x0A00
#include <windows.h>
#include <shellapi.h>
#include <commctrl.h>
#include <objbase.h>
#include <stdio.h>
#include <string.h>
#include <wchar.h>
#include "strings.h"

#define APP_CLASS L"ScattaFraseLauncher"
#define MUTEX_NAME L"Local\\ScattaFrase.Desktop.Launcher"
#define WM_SF_REOPEN (WM_APP + 1)
#define WM_SF_EVENT (WM_APP + 2)
#define WM_SF_HOSTEXIT (WM_APP + 3)
#define MAX_LINE 65536
#define QUIT_TIMER 1
#define QUIT_WAIT_MS 30000
#define IDC_QUIT 1002
#define IDC_RETRY 1003

/* ---- parsed event (UTF-8 fields) ------------------------------------------------------------------------------ */
typedef struct {
    int gen;
    char event[32];
    char state[32];
    char code[160];
    char url[2048];
    char path[2048];
    int playing; /* -1 = absent */
    int bad;     /* a string was too long or malformed */
} Ev;

typedef struct {
    int gen;
    HANDLE proc, job, outR, reader;
} Host;

/* ---- globals (main thread unless noted) ----------------------------------------------------------------------- */
static HINSTANCE gInst;
static HWND gWnd, gStatus, gBtnOpen, gBtnRetry, gBtnQuit;
static HFONT gFont;
static HANDLE gMutex;
static int gLang = 1;
static UINT gDpi = 96;
static wchar_t gNode[32768], gCli[32768], gAppDir[32768];
static Host *gHost;            /* current host, NULL when none running */
static HANDLE gStdinW;         /* write end of the host stdin pipe */
static int gGen;
static volatile LONG gExpectedExit; /* read by the waiter thread */
static int gQuitting, gFailed, gPlaying, gWantOpen = 1, gFirstPanelDone, gHandoff;
static wchar_t gPanelUrl[2100];

/* dynamic DPI helpers (Windows 10 1607+; fall back to 96 dpi) */
typedef UINT(WINAPI *PFN_GetDpiForWindow)(HWND);
typedef BOOL(WINAPI *PFN_SPIFD)(UINT, UINT, PVOID, UINT, UINT);
typedef BOOL(WINAPI *PFN_AWREFD)(LPRECT, DWORD, BOOL, DWORD, UINT);
static PFN_GetDpiForWindow pGetDpiForWindow;
static PFN_SPIFD pSystemParametersInfoForDpi;
static PFN_AWREFD pAdjustWindowRectExForDpi;

static const wchar_t *T(int id) { return STR[id][gLang]; }

/* ---- small helpers -------------------------------------------------------------------------------------------- */
static int StartsWithI(const wchar_t *s, const wchar_t *prefix) {
    size_t n = wcslen(prefix);
    return n > 0 && wcslen(s) >= n && CompareStringOrdinal(s, (int)n, prefix, (int)n, TRUE) == CSTR_EQUAL;
}

static int IsFile(const wchar_t *p) {
    DWORD a = GetFileAttributesW(p);
    return a != INVALID_FILE_ATTRIBUTES && !(a & FILE_ATTRIBUTE_DIRECTORY);
}

static int IsDir(const wchar_t *p) {
    DWORD a = GetFileAttributesW(p);
    return a != INVALID_FILE_ATTRIBUTES && (a & FILE_ATTRIBUTE_DIRECTORY);
}

static int PickLanguage(void) {
    switch (PRIMARYLANGID(GetUserDefaultUILanguage())) {
    case LANG_ITALIAN: return 0;
    case LANG_FRENCH: return 2;
    case LANG_SPANISH: return 3;
    case LANG_GERMAN: return 4;
    default: return 1;
    }
}

static UINT WindowDpi(HWND w) { return pGetDpiForWindow && w ? pGetDpiForWindow(w) : 96; }
static int Sc(int v) { return MulDiv(v, (int)gDpi, 96); }

/* Only the local panel is ever opened: http://127.0.0.1:<port>[/...] with printable ASCII, nothing else. */
static int ValidPanelUrl(const char *u) {
    static const char prefix[] = "http://127.0.0.1:";
    size_t n = sizeof prefix - 1;
    if (strncmp(u, prefix, n) != 0) return 0;
    const char *p = u + n;
    int digits = 0;
    while (*p >= '0' && *p <= '9') { p++; digits++; }
    if (digits < 1 || digits > 5) return 0;
    if (*p != '/' && *p != '\0') return 0;
    for (; *p; p++)
        if ((unsigned char)*p <= 0x20 || (unsigned char)*p >= 0x7f || *p == '"' || *p == '<' || *p == '>' || *p == '\\') return 0;
    return 1;
}

static int Utf8ToWide(const char *s, wchar_t *out, int cap) {
    int n = MultiByteToWideChar(CP_UTF8, MB_ERR_INVALID_CHARS, s, -1, out, cap);
    if (n <= 0) { if (cap > 0) out[0] = 0; return 0; }
    return 1;
}

static void OpenUrl(const char *u8) {
    wchar_t w[2100];
    if (!ValidPanelUrl(u8) || !Utf8ToWide(u8, w, 2100)) return;
    ShellExecuteW(NULL, L"open", w, NULL, NULL, SW_SHOWNORMAL);
}

/* ---- minimal tolerant JSON (flat object, strings / true / false / null) ---------------------------------------- */
static void PutUtf8(unsigned cp, char *out, size_t cap, size_t *len, int *ok) {
    char b[4];
    int n;
    if (cp < 0x80) { b[0] = (char)cp; n = 1; }
    else if (cp < 0x800) { b[0] = (char)(0xC0 | (cp >> 6)); b[1] = (char)(0x80 | (cp & 63)); n = 2; }
    else if (cp < 0x10000) { b[0] = (char)(0xE0 | (cp >> 12)); b[1] = (char)(0x80 | ((cp >> 6) & 63)); b[2] = (char)(0x80 | (cp & 63)); n = 3; }
    else { b[0] = (char)(0xF0 | (cp >> 18)); b[1] = (char)(0x80 | ((cp >> 12) & 63)); b[2] = (char)(0x80 | ((cp >> 6) & 63)); b[3] = (char)(0x80 | (cp & 63)); n = 4; }
    if (!out) return;
    if (*len + (size_t)n >= cap) { *ok = 0; return; }
    memcpy(out + *len, b, (size_t)n);
    *len += (size_t)n;
}

static int Hex4(const char *p, unsigned *v) {
    unsigned r = 0;
    for (int i = 0; i < 4; i++) {
        char c = p[i];
        unsigned d;
        if (c >= '0' && c <= '9') d = (unsigned)(c - '0');
        else if (c >= 'a' && c <= 'f') d = (unsigned)(c - 'a' + 10);
        else if (c >= 'A' && c <= 'F') d = (unsigned)(c - 'A' + 10);
        else return 0;
        r = r * 16 + d;
    }
    *v = r;
    return 1;
}

/* *pp points at the opening quote. Returns 1 if well formed and (when out != NULL) it fitted. Advances past the string. */
static int ParseString(const char **pp, char *out, size_t cap) {
    const char *p = *pp + 1;
    size_t len = 0;
    int ok = 1;
    if (out && cap) out[0] = 0;
    for (;;) {
        unsigned char c = (unsigned char)*p;
        if (!c) { *pp = p; return 0; }
        if (c == '"') { p++; break; }
        if (c == '\\') {
            char e = p[1];
            p += 2;
            switch (e) {
            case '"': PutUtf8('"', out, cap, &len, &ok); break;
            case '\\': PutUtf8('\\', out, cap, &len, &ok); break;
            case '/': PutUtf8('/', out, cap, &len, &ok); break;
            case 'b': PutUtf8(8, out, cap, &len, &ok); break;
            case 'f': PutUtf8(12, out, cap, &len, &ok); break;
            case 'n': PutUtf8(10, out, cap, &len, &ok); break;
            case 'r': PutUtf8(13, out, cap, &len, &ok); break;
            case 't': PutUtf8(9, out, cap, &len, &ok); break;
            case 'u': {
                unsigned v, lo;
                if (!Hex4(p, &v)) { *pp = p; return 0; }
                p += 4;
                if (v >= 0xD800 && v < 0xDC00) {
                    if (p[0] == '\\' && p[1] == 'u' && Hex4(p + 2, &lo) && lo >= 0xDC00 && lo < 0xE000) {
                        v = 0x10000 + ((v - 0xD800) << 10) + (lo - 0xDC00);
                        p += 6;
                    } else ok = 0;
                } else if (v >= 0xDC00 && v < 0xE000) ok = 0;
                if (v == 0) ok = 0;
                else PutUtf8(v, out, cap, &len, &ok);
                break;
            }
            default: *pp = p; return 0;
            }
            continue;
        }
        if (c < 0x20) ok = 0;
        if (out) {
            if (len + 1 >= cap) ok = 0;
            else out[len++] = (char)c;
        }
        p++;
    }
    if (out && cap) out[len < cap ? len : cap - 1] = 0;
    *pp = p;
    return ok;
}

static const char *SkipWs(const char *p) {
    while (*p == ' ' || *p == '\t' || *p == '\r') p++;
    return p;
}

/* Skips any value (nested objects/arrays included) up to a top-level ',' or '}'. */
static const char *SkipValue(const char *p) {
    int depth = 0;
    for (; *p; p++) {
        if (*p == '"') {
            if (!ParseString(&p, NULL, 0)) return p;
            p--;
        } else if (*p == '{' || *p == '[') depth++;
        else if (*p == '}' || *p == ']') { if (depth == 0) return p; depth--; }
        else if (*p == ',' && depth == 0) return p;
    }
    return p;
}

static int ParseLine(const char *line, Ev *ev) {
    memset(ev, 0, sizeof *ev);
    ev->playing = -1;
    const char *p = SkipWs(line);
    if (*p != '{') return 0;
    p++;
    for (;;) {
        char key[40];
        p = SkipWs(p);
        if (*p == '}') break;
        if (*p != '"') return 0;
        if (!ParseString(&p, key, sizeof key)) key[0] = 0;
        p = SkipWs(p);
        if (*p != ':') return 0;
        p = SkipWs(p + 1);
        if (*p == '"') {
            char *dst = NULL;
            size_t cap = 0;
            if (!strcmp(key, "event")) { dst = ev->event; cap = sizeof ev->event; }
            else if (!strcmp(key, "state")) { dst = ev->state; cap = sizeof ev->state; }
            else if (!strcmp(key, "code")) { dst = ev->code; cap = sizeof ev->code; }
            else if (!strcmp(key, "url")) { dst = ev->url; cap = sizeof ev->url; }
            else if (!strcmp(key, "path")) { dst = ev->path; cap = sizeof ev->path; }
            if (!ParseString(&p, dst, cap) && dst) { dst[0] = 0; ev->bad = 1; }
        } else if (!strcmp(key, "playing") && !strncmp(p, "true", 4)) { ev->playing = 1; p += 4; }
        else if (!strcmp(key, "playing") && !strncmp(p, "false", 5)) { ev->playing = 0; p += 5; }
        else p = SkipValue(p);
        p = SkipWs(p);
        if (*p == ',') { p++; continue; }
        if (*p == '}') break;
        return 0;
    }
    return ev->event[0] != 0;
}

/* ---- host pipe: reader thread -------------------------------------------------------------------------------- */
static void PostEvent(Host *h, const Ev *src) {
    Ev *e = (Ev *)HeapAlloc(GetProcessHeap(), 0, sizeof *e);
    if (!e) return;
    *e = *src;
    e->gen = h->gen;
    if (!gWnd || !PostMessageW(gWnd, WM_SF_EVENT, 0, (LPARAM)e)) HeapFree(GetProcessHeap(), 0, e);
}

static DWORD WINAPI ReaderProc(LPVOID arg) {
    Host *h = (Host *)arg;
    char *line = (char *)HeapAlloc(GetProcessHeap(), 0, MAX_LINE + 1);
    char buf[4096];
    size_t len = 0;
    int over = 0;
    DWORD n;
    Ev ev;
    if (!line) return 1;
    while (ReadFile(h->outR, buf, sizeof buf, &n, NULL) && n) {
        for (DWORD i = 0; i < n; i++) {
            char c = buf[i];
            if (c == '\n') {
                if (!over && len) { line[len] = 0; if (ParseLine(line, &ev)) PostEvent(h, &ev); }
                len = 0;
                over = 0;
            } else if (!over) {
                if (len >= MAX_LINE) { over = 1; len = 0; }
                else line[len++] = c;
            }
        }
    }
    if (!over && len) { line[len] = 0; if (ParseLine(line, &ev)) PostEvent(h, &ev); }
    HeapFree(GetProcessHeap(), 0, line);
    return 0;
}

/* Waits for the host, gives its children a grace period to finish, then kills whatever is left in the job. */
static DWORD WINAPI WaiterProc(LPVOID arg) {
    Host *h = (Host *)arg;
    WaitForSingleObject(h->proc, INFINITE);
    DWORD grace = InterlockedCompareExchange(&gExpectedExit, 0, 0) ? 30000 : 5000;
    for (DWORD waited = 0; waited < grace; waited += 100) {
        JOBOBJECT_BASIC_ACCOUNTING_INFORMATION info;
        if (!QueryInformationJobObject(h->job, JobObjectBasicAccountingInformation, &info, sizeof info, NULL)) break;
        if (info.ActiveProcesses == 0) break;
        Sleep(100);
    }
    TerminateJobObject(h->job, 1);
    WaitForSingleObject(h->reader, 5000);
    DWORD code = 0;
    GetExitCodeProcess(h->proc, &code);
    PostMessageW(gWnd, WM_SF_HOSTEXIT, (WPARAM)h->gen, (LPARAM)code);
    return 0;
}

static void SetStatus(const wchar_t *text) { if (gStatus) SetWindowTextW(gStatus, text); }

static void SetFailedUi(int failed) {
    gFailed = failed;
    ShowWindow(gBtnOpen, failed ? SW_HIDE : SW_SHOW);
    ShowWindow(gBtnRetry, failed ? SW_SHOW : SW_HIDE);
    SendMessageW(gBtnOpen, BM_SETSTYLE, failed ? BS_PUSHBUTTON : BS_DEFPUSHBUTTON, TRUE);
    SendMessageW(gBtnRetry, BM_SETSTYLE, failed ? BS_DEFPUSHBUTTON : BS_PUSHBUTTON, TRUE);
    if (failed) SetFocus(gBtnRetry);
}

static void CloseHostHandles(void) {
    if (gStdinW) { CloseHandle(gStdinW); gStdinW = NULL; }
    if (gHost) {
        if (gHost->job) { TerminateJobObject(gHost->job, 1); CloseHandle(gHost->job); }
        if (gHost->proc) CloseHandle(gHost->proc);
        if (gHost->outR) CloseHandle(gHost->outR);
        if (gHost->reader) CloseHandle(gHost->reader);
        HeapFree(GetProcessHeap(), 0, gHost);
        gHost = NULL;
    }
}

/* Starts the app host. Returns 0 on success or the Windows error code. */
static DWORD StartHost(void) {
    DWORD err = 0;
    HANDLE inR = NULL, inW = NULL, outR = NULL, outW = NULL, job = NULL;
    SECURITY_ATTRIBUTES sa = { sizeof sa, NULL, TRUE };
    STARTUPINFOEXW si;
    PROCESS_INFORMATION pi;
    LPPROC_THREAD_ATTRIBUTE_LIST attrs = NULL;
    SIZE_T attrSize = 0;
    wchar_t cmd[98304];
    HANDLE inherit[2];
    Host *h = NULL;
    memset(&si, 0, sizeof si);
    memset(&pi, 0, sizeof pi);

    if (!CreatePipe(&inR, &inW, &sa, 65536) || !CreatePipe(&outR, &outW, &sa, 65536)) { err = GetLastError(); goto fail; }
    SetHandleInformation(inW, HANDLE_FLAG_INHERIT, 0);
    SetHandleInformation(outR, HANDLE_FLAG_INHERIT, 0);

    job = CreateJobObjectW(NULL, NULL);
    if (!job) { err = GetLastError(); goto fail; }
    JOBOBJECT_EXTENDED_LIMIT_INFORMATION lim;
    memset(&lim, 0, sizeof lim);
    lim.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
    if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, &lim, sizeof lim)) { err = GetLastError(); goto fail; }

    InitializeProcThreadAttributeList(NULL, 1, 0, &attrSize);
    attrs = (LPPROC_THREAD_ATTRIBUTE_LIST)HeapAlloc(GetProcessHeap(), 0, attrSize);
    if (!attrs || !InitializeProcThreadAttributeList(attrs, 1, 0, &attrSize)) { err = GetLastError(); if (!err) err = ERROR_OUTOFMEMORY; goto fail; }
    inherit[0] = inR;
    inherit[1] = outW;
    if (!UpdateProcThreadAttribute(attrs, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, inherit, sizeof inherit, NULL, NULL)) { err = GetLastError(); goto fail; }

    si.StartupInfo.cb = sizeof si;
    si.StartupInfo.dwFlags = STARTF_USESTDHANDLES | STARTF_USESHOWWINDOW;
    si.StartupInfo.wShowWindow = SW_HIDE;
    si.StartupInfo.hStdInput = inR;
    si.StartupInfo.hStdOutput = outW;
    si.StartupInfo.hStdError = outW;
    si.lpAttributeList = attrs;

    _snwprintf(cmd, sizeof cmd / sizeof cmd[0], L"\"%ls\" \"%ls\" --launcher windows --lang %hs", gNode, gCli, LANG_CODES[gLang]);
    cmd[sizeof cmd / sizeof cmd[0] - 1] = 0;

    /* lpApplicationName is the absolute node.exe: no PATH search, no shell. */
    if (!CreateProcessW(gNode, cmd, NULL, NULL, TRUE, CREATE_NO_WINDOW | CREATE_SUSPENDED | EXTENDED_STARTUPINFO_PRESENT | CREATE_UNICODE_ENVIRONMENT, NULL, gAppDir, &si.StartupInfo, &pi)) {
        err = GetLastError();
        goto fail;
    }
    if (!AssignProcessToJobObject(job, pi.hProcess)) {
        err = GetLastError();
        TerminateProcess(pi.hProcess, 1);
        CloseHandle(pi.hThread);
        CloseHandle(pi.hProcess);
        goto fail;
    }
    DeleteProcThreadAttributeList(attrs);
    HeapFree(GetProcessHeap(), 0, attrs);
    attrs = NULL;
    CloseHandle(inR);
    inR = NULL;
    CloseHandle(outW);
    outW = NULL;

    h = (Host *)HeapAlloc(GetProcessHeap(), HEAP_ZERO_MEMORY, sizeof *h);
    if (!h) { TerminateJobObject(job, 1); CloseHandle(pi.hThread); CloseHandle(pi.hProcess); err = ERROR_OUTOFMEMORY; goto fail; }
    h->gen = ++gGen;
    h->proc = pi.hProcess;
    h->job = job;
    h->outR = outR;
    job = NULL;
    outR = NULL;
    gStdinW = inW;
    inW = NULL;
    gHost = h;
    InterlockedExchange(&gExpectedExit, 0);
    h->reader = CreateThread(NULL, 0, ReaderProc, h, 0, NULL);
    HANDLE waiter = h->reader ? CreateThread(NULL, 0, WaiterProc, h, 0, NULL) : NULL;
    if (!h->reader || !waiter) {
        err = GetLastError();
        if (waiter) CloseHandle(waiter);
        ResumeThread(pi.hThread); /* let it run so the job can be torn down cleanly below */
        CloseHandle(pi.hThread);
        CloseHostHandles();
        return err ? err : ERROR_OUTOFMEMORY;
    }
    CloseHandle(waiter);
    ResumeThread(pi.hThread);
    CloseHandle(pi.hThread);
    return 0;

fail:
    if (attrs) { DeleteProcThreadAttributeList(attrs); HeapFree(GetProcessHeap(), 0, attrs); }
    if (inR) CloseHandle(inR);
    if (inW) CloseHandle(inW);
    if (outR) CloseHandle(outR);
    if (outW) CloseHandle(outW);
    if (job) CloseHandle(job);
    return err ? err : ERROR_GEN_FAILURE;
}

static int SendCmd(const char *json_line) {
    DWORD n = 0;
    if (!gStdinW) return 0;
    return WriteFile(gStdinW, json_line, (DWORD)strlen(json_line), &n, NULL) && n == strlen(json_line);
}

/* ---- window ---------------------------------------------------------------------------------------------------- */
static void Relayout(void) {
    NONCLIENTMETRICSW ncm;
    HFONT old = gFont;
    memset(&ncm, 0, sizeof ncm);
    ncm.cbSize = sizeof ncm;
    if (pSystemParametersInfoForDpi ? pSystemParametersInfoForDpi(SPI_GETNONCLIENTMETRICS, sizeof ncm, &ncm, 0, gDpi)
                                    : SystemParametersInfoW(SPI_GETNONCLIENTMETRICS, sizeof ncm, &ncm, 0))
        gFont = CreateFontIndirectW(&ncm.lfMessageFont);
    else
        gFont = (HFONT)GetStockObject(DEFAULT_GUI_FONT);
    HWND all[] = { gStatus, gBtnOpen, gBtnRetry, gBtnQuit };
    for (int i = 0; i < 4; i++) SendMessageW(all[i], WM_SETFONT, (WPARAM)gFont, TRUE);
    if (old && old != gFont) DeleteObject(old);
    MoveWindow(gStatus, Sc(16), Sc(16), Sc(408), Sc(76), TRUE);
    MoveWindow(gBtnOpen, Sc(16), Sc(108), Sc(200), Sc(34), TRUE);
    MoveWindow(gBtnRetry, Sc(16), Sc(108), Sc(200), Sc(34), TRUE);
    MoveWindow(gBtnQuit, Sc(224), Sc(108), Sc(200), Sc(34), TRUE);
}

static void SetWindowSizeForDpi(void) {
    RECT r = { 0, 0, Sc(440), Sc(158) };
    DWORD style = (DWORD)GetWindowLongPtrW(gWnd, GWL_STYLE);
    if (pAdjustWindowRectExForDpi) pAdjustWindowRectExForDpi(&r, style, FALSE, 0, gDpi);
    else AdjustWindowRectEx(&r, style, FALSE, 0);
    SetWindowPos(gWnd, NULL, 0, 0, r.right - r.left, r.bottom - r.top, SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE);
}

static void ShowFront(void) {
    if (IsIconic(gWnd)) ShowWindow(gWnd, SW_RESTORE);
    else ShowWindow(gWnd, SW_SHOW);
    SetForegroundWindow(gWnd);
}

static void BeginQuit(int confirm) {
    if (gQuitting) return;
    if (confirm && gPlaying && gHost) {
        if (MessageBoxW(gWnd, T(S_CONFIRM_QUIT), L"ScattaFrase", MB_YESNO | MB_ICONQUESTION | MB_DEFBUTTON2) != IDYES) return;
    }
    gQuitting = 1;
    EnableWindow(gBtnOpen, FALSE);
    EnableWindow(gBtnRetry, FALSE);
    EnableWindow(gBtnQuit, FALSE);
    SetStatus(T(S_ST_STOPPING));
    if (!gHost) { DestroyWindow(gWnd); return; }
    InterlockedExchange(&gExpectedExit, 1);
    SendCmd("{\"cmd\":\"quit\"}\n");
    CloseHandle(gStdinW);
    gStdinW = NULL;
    SetTimer(gWnd, QUIT_TIMER, QUIT_WAIT_MS, NULL); /* last resort: kill the job; HOSTEXIT then closes the window */
}

static void OnOpenPressed(void) {
    if (gQuitting || !gHost) return;
    gWantOpen = 1;
    if (!SendCmd("{\"cmd\":\"open-panel\"}\n")) gWantOpen = 0;
}

static void OnRetry(void) {
    DWORD err;
    if (gQuitting || gHost) return;
    SetFailedUi(0);
    gPlaying = 0;
    gWantOpen = 1;
    SetStatus(T(S_ST_STARTING));
    err = StartHost();
    if (err) {
        wchar_t msg[300];
        _snwprintf(msg, 300, T(S_STARTFAIL), (unsigned long)err);
        msg[299] = 0;
        SetStatus(msg);
        SetFailedUi(1);
    }
}

static void HandleEvent(Ev *e) {
    if (!gHost || e->gen != gHost->gen || gQuitting) {
        /* While quitting only a "fatal"/"open-path" would matter: ignore everything. */
        return;
    }
    if (!strcmp(e->event, "panel")) {
        if (e->bad || !ValidPanelUrl(e->url) || !Utf8ToWide(e->url, gPanelUrl, 2100)) return;
        if (gWantOpen || !gFirstPanelDone) { OpenUrl(e->url); gWantOpen = 0; gFirstPanelDone = 1; }
    } else if (!strcmp(e->event, "handoff")) {
        if (!e->bad && ValidPanelUrl(e->url)) OpenUrl(e->url);
        gHandoff = 1;
        ShowWindow(gWnd, SW_HIDE);
        BeginQuit(0);
    } else if (!strcmp(e->event, "state")) {
        wchar_t msg[300];
        if (e->playing >= 0) gPlaying = e->playing;
        if (!strcmp(e->state, "starting")) SetStatus(T(S_ST_STARTING));
        else if (!strcmp(e->state, "ready")) SetStatus(T(S_ST_READY));
        else if (!strcmp(e->state, "restoring")) SetStatus(T(S_ST_RESTORING));
        else if (!strcmp(e->state, "stopping")) SetStatus(T(S_ST_STOPPING));
        else if (!strcmp(e->state, "error")) {
            wchar_t code[170];
            if (!e->code[0] || !Utf8ToWide(e->code, code, 170)) lstrcpyW(code, L"?");
            _snwprintf(msg, 300, T(S_ST_ERROR), code);
            msg[299] = 0;
            SetStatus(msg);
        }
    } else if (!strcmp(e->event, "open-path")) {
        wchar_t path[2100];
        if (!e->bad && e->path[0] && Utf8ToWide(e->path, path, 2100) && IsDir(path)) ShellExecuteW(NULL, L"open", path, NULL, NULL, SW_SHOWNORMAL);
    } else if (!strcmp(e->event, "fatal")) {
        wchar_t code[170], msg[400];
        if (!e->code[0] || !Utf8ToWide(e->code, code, 170)) lstrcpyW(code, L"?");
        _snwprintf(msg, 400, T(S_FATAL), code);
        msg[399] = 0;
        MessageBoxW(gWnd, msg, L"ScattaFrase", MB_OK | MB_ICONERROR);
        if (gHost) TerminateJobObject(gHost->job, 1);
        gQuitting = 1; /* the HOSTEXIT message closes the window */
        InterlockedExchange(&gExpectedExit, 1);
        SetStatus(T(S_ST_STOPPING));
    } else if (!strcmp(e->event, "exit")) {
        InterlockedExchange(&gExpectedExit, 1);
        gQuitting = 1;
        EnableWindow(gBtnOpen, FALSE);
        EnableWindow(gBtnRetry, FALSE);
        EnableWindow(gBtnQuit, FALSE);
        SetStatus(T(S_ST_STOPPING));
        SetTimer(gWnd, QUIT_TIMER, QUIT_WAIT_MS, NULL);
    }
}

static LRESULT CALLBACK WndProc(HWND w, UINT m, WPARAM wp, LPARAM lp) {
    switch (m) {
    case WM_CREATE:
        gWnd = w;
        gDpi = WindowDpi(w);
        gStatus = CreateWindowExW(0, L"STATIC", T(S_ST_STARTING), WS_CHILD | WS_VISIBLE | SS_LEFT, 0, 0, 10, 10, w, (HMENU)(INT_PTR)1001, gInst, NULL);
        gBtnOpen = CreateWindowExW(0, L"BUTTON", T(S_OPEN), WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_DEFPUSHBUTTON, 0, 0, 10, 10, w, (HMENU)(INT_PTR)IDOK, gInst, NULL);
        gBtnRetry = CreateWindowExW(0, L"BUTTON", T(S_RETRY), WS_CHILD | WS_TABSTOP | BS_PUSHBUTTON, 0, 0, 10, 10, w, (HMENU)(INT_PTR)IDC_RETRY, gInst, NULL);
        gBtnQuit = CreateWindowExW(0, L"BUTTON", T(S_QUIT), WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON, 0, 0, 10, 10, w, (HMENU)(INT_PTR)IDC_QUIT, gInst, NULL);
        if (!gStatus || !gBtnOpen || !gBtnRetry || !gBtnQuit) return -1;
        Relayout();
        SetWindowSizeForDpi();
        return 0;
    case WM_COMMAND:
        switch (LOWORD(wp)) {
        case IDOK: if (gFailed) OnRetry(); else OnOpenPressed(); return 0;
        case IDC_RETRY: OnRetry(); return 0;
        case IDC_QUIT: BeginQuit(1); return 0;
        case IDCANCEL: ShowWindow(w, SW_MINIMIZE); return 0;
        }
        break;
    case WM_DPICHANGED: {
        const RECT *r = (const RECT *)lp;
        gDpi = HIWORD(wp);
        Relayout();
        SetWindowPos(w, NULL, r->left, r->top, r->right - r->left, r->bottom - r->top, SWP_NOZORDER | SWP_NOACTIVATE);
        return 0;
    }
    case WM_SF_REOPEN:
        if (!gQuitting) { ShowFront(); if (gHost) OnOpenPressed(); }
        return 0;
    case WM_SF_EVENT: {
        Ev *e = (Ev *)lp;
        if (e) { HandleEvent(e); HeapFree(GetProcessHeap(), 0, e); }
        return 0;
    }
    case WM_SF_HOSTEXIT:
        if (gHost && (int)wp == gHost->gen) {
            CloseHostHandles();
            KillTimer(w, QUIT_TIMER);
            if (gQuitting || gHandoff || InterlockedCompareExchange(&gExpectedExit, 0, 0)) DestroyWindow(w);
            else {
                SetStatus(T(S_HOSTEXIT));
                SetFailedUi(1);
                gPlaying = 0;
            }
        }
        return 0;
    case WM_TIMER:
        if (wp == QUIT_TIMER && gHost) { KillTimer(w, QUIT_TIMER); TerminateJobObject(gHost->job, 1); }
        return 0;
    case WM_CLOSE:
        BeginQuit(1);
        return 0;
    case WM_QUERYENDSESSION:
        return TRUE;
    case WM_ENDSESSION:
        if (wp && gHost) {
            SendCmd("{\"cmd\":\"quit\"}\n");
            if (gStdinW) { CloseHandle(gStdinW); gStdinW = NULL; }
            WaitForSingleObject(gHost->proc, 2500);
            TerminateJobObject(gHost->job, 1);
        }
        return 0;
    case WM_DESTROY:
        PostQuitMessage(0);
        return 0;
    }
    return DefWindowProcW(w, m, wp, lp);
}

/* ---- startup --------------------------------------------------------------------------------------------------- */
static int ResolvePaths(void) {
    DWORD n;
    wchar_t *self = (wchar_t *)HeapAlloc(GetProcessHeap(), 0, 32768 * sizeof(wchar_t));
    if (!self) return 0;
    n = GetModuleFileNameW(NULL, self, 32768);
    if (n == 0 || n >= 32767) { HeapFree(GetProcessHeap(), 0, self); return 0; }
    wchar_t *slash = wcsrchr(self, L'\\');
    if (!slash) { HeapFree(GetProcessHeap(), 0, self); return 0; }
    *slash = 0; /* self now holds the directory */
    _snwprintf(gNode, 32768, L"%ls\\runtime\\node.exe", self);
    _snwprintf(gCli, 32768, L"%ls\\app\\bootstrap\\scripts\\desktop-app.mjs", self);
    _snwprintf(gAppDir, 32768, L"%ls\\app", self);
    gNode[32767] = gCli[32767] = gAppDir[32767] = 0;
    int ok = IsFile(gNode) && IsFile(gCli) && IsDir(gAppDir);
    if (!ok) {
        wchar_t temp[MAX_PATH + 1], longTemp[32768], longSelf[32768];
        int inTemp = 0;
        DWORD t = GetTempPathW(MAX_PATH, temp);
        if (t > 0 && t < MAX_PATH) {
            DWORD a = GetLongPathNameW(temp, longTemp, 32768);
            DWORD b = GetLongPathNameW(self, longSelf, 32768);
            if (a > 0 && a < 32768 && b > 0 && b < 32768) inTemp = StartsWithI(longSelf, longTemp);
        }
        if (!inTemp) inTemp = (wcsstr(self, L"\\Temp1_") != NULL);
        wchar_t msg[1200];
        _snwprintf(msg, 1200, L"%ls%ls", T(S_MISSING), inTemp ? T(S_ZIPHINT) : L"");
        msg[1199] = 0;
        MessageBoxW(NULL, msg, L"ScattaFrase", MB_OK | MB_ICONERROR);
    }
    HeapFree(GetProcessHeap(), 0, self);
    return ok;
}

static int HandOffToRunningInstance(void) {
    AllowSetForegroundWindow(ASFW_ANY);
    for (int i = 0; i < 100; i++) { /* the first instance may still be creating its window */
        HWND other = FindWindowW(APP_CLASS, NULL);
        if (other) { PostMessageW(other, WM_SF_REOPEN, 0, 0); return 1; }
        Sleep(100);
    }
    return 0;
}

int WINAPI wWinMain(HINSTANCE inst, HINSTANCE prev, PWSTR cmdline, int show) {
    (void)prev;
    (void)cmdline;
    (void)show;
    /* Executable may run from Downloads: never load DLLs from the exe folder or the current directory. */
    HMODULE k32 = GetModuleHandleW(L"kernel32.dll");
    typedef BOOL(WINAPI * PFN_SDDD)(DWORD);
    PFN_SDDD sddd = k32 ? (PFN_SDDD)(void *)GetProcAddress(k32, "SetDefaultDllDirectories") : NULL;
    if (sddd) sddd(LOAD_LIBRARY_SEARCH_SYSTEM32);
    SetDllDirectoryW(L"");

    gInst = inst;
    gLang = PickLanguage();
    {   /* optional "--lang xx" (used by tests and by support) */
        int argc = 0;
        wchar_t **argv = CommandLineToArgvW(GetCommandLineW(), &argc);
        if (argv) {
            for (int i = 1; i + 1 < argc; i++) {
                if (!wcscmp(argv[i], L"--lang")) {
                    for (int l = 0; l < LANG_COUNT; l++) {
                        wchar_t code[8];
                        _snwprintf(code, 8, L"%hs", LANG_CODES[l]);
                        if (!wcscmp(argv[i + 1], code)) gLang = l;
                    }
                }
            }
            LocalFree(argv);
        }
    }
    HMODULE u32 = GetModuleHandleW(L"user32.dll");
    if (u32) {
        pGetDpiForWindow = (PFN_GetDpiForWindow)(void *)GetProcAddress(u32, "GetDpiForWindow");
        pSystemParametersInfoForDpi = (PFN_SPIFD)(void *)GetProcAddress(u32, "SystemParametersInfoForDpi");
        pAdjustWindowRectExForDpi = (PFN_AWREFD)(void *)GetProcAddress(u32, "AdjustWindowRectExForDpi");
    }

    if (!ResolvePaths()) return 1;

    gMutex = CreateMutexW(NULL, FALSE, MUTEX_NAME);
    if (gMutex && GetLastError() == ERROR_ALREADY_EXISTS) {
        HandOffToRunningInstance();
        return 0;
    }

    CoInitializeEx(NULL, COINIT_APARTMENTTHREADED | COINIT_DISABLE_OLE1DDE);
    INITCOMMONCONTROLSEX icc = { sizeof icc, ICC_STANDARD_CLASSES };
    InitCommonControlsEx(&icc);

    WNDCLASSEXW wc;
    memset(&wc, 0, sizeof wc);
    wc.cbSize = sizeof wc;
    wc.lpfnWndProc = WndProc;
    wc.hInstance = inst;
    wc.hCursor = LoadCursorW(NULL, IDC_ARROW);
    wc.hbrBackground = (HBRUSH)(COLOR_BTNFACE + 1);
    wc.lpszClassName = APP_CLASS;
    wc.hIcon = (HICON)LoadImageW(inst, MAKEINTRESOURCEW(1), IMAGE_ICON, GetSystemMetrics(SM_CXICON), GetSystemMetrics(SM_CYICON), LR_DEFAULTCOLOR);
    wc.hIconSm = (HICON)LoadImageW(inst, MAKEINTRESOURCEW(1), IMAGE_ICON, GetSystemMetrics(SM_CXSMICON), GetSystemMetrics(SM_CYSMICON), LR_DEFAULTCOLOR);
    if (!RegisterClassExW(&wc)) return 1;

    HWND w = CreateWindowExW(0, APP_CLASS, L"ScattaFrase", WS_OVERLAPPED | WS_CAPTION | WS_SYSMENU | WS_MINIMIZEBOX,
                             CW_USEDEFAULT, CW_USEDEFAULT, 460, 200, NULL, NULL, inst, NULL);
    if (!w) return 1;
    ShowWindow(w, SW_SHOWNORMAL);
    UpdateWindow(w);

    DWORD err = StartHost();
    if (err) {
        wchar_t msg[300];
        _snwprintf(msg, 300, T(S_STARTFAIL), (unsigned long)err);
        msg[299] = 0;
        SetStatus(msg);
        SetFailedUi(1);
    }

    MSG msg;
    while (GetMessageW(&msg, NULL, 0, 0) > 0) {
        if (IsDialogMessageW(w, &msg)) continue;
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
    CloseHostHandles(); /* closes (and kills) the job */
    if (gFont) DeleteObject(gFont);
    if (gMutex) CloseHandle(gMutex);
    CoUninitialize();
    return 0;
}
