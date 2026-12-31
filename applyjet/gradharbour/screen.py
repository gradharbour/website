"""screen.py: the windows on this computer, for the ApplyJet app (desk.py). A customer's browser at work has one window for each form. They stand out of sight, where they work at
full speed and never take the keyboard from whoever sits here. Asked for, one of them comes beside the app: the app on the left, the form on the right.

Windows only. Elsewhere the windows open in sight, one a little further down than the other, and the person moves them. Only the standard library."""
import contextlib
import os
import time

import pc

SIDE = 420                      # how wide the app is while a form stands beside it
HIDDEN = pc.WINDOWS and not os.environ.get("GRADHARBOUR_HEADLESS")


def free():
    """Megabytes of memory that nobody uses just now, or None."""
    with contextlib.suppress(Exception):
        if pc.WINDOWS:
            import ctypes

            class Memory(ctypes.Structure):
                _fields_ = [("size", ctypes.c_ulong), ("load", ctypes.c_ulong), *((x, ctypes.c_ulonglong) for x in ("whole", "free", "a", "b", "c", "d", "e"))]
            m = Memory()
            m.size = ctypes.sizeof(m)
            return m.free // 2 ** 20 if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(m)) else None
        with open("/proc/meminfo", encoding="ascii") as f:
            return int(next(x for x in f if x.startswith("MemAvailable")).split()[1]) // 1024
    return None


def user32():
    import ctypes
    import ctypes.wintypes as w
    u = ctypes.WinDLL("user32", use_last_error=True)
    u.GetForegroundWindow.restype = w.HWND
    u.SetWindowPos.argtypes = [w.HWND, w.HWND, *[ctypes.c_int] * 4, ctypes.c_uint]
    u.GetWindowLongW.argtypes, u.SetWindowLongW.argtypes = [w.HWND, ctypes.c_int], [w.HWND, ctypes.c_int, ctypes.c_long]
    for name in ("SetForegroundWindow", "BringWindowToTop", "IsWindowVisible", "IsIconic"):
        getattr(u, name).argtypes = [w.HWND]
    u.ShowWindow.argtypes = [w.HWND, ctypes.c_int]
    u.PostMessageW.argtypes = [w.HWND, ctypes.c_uint, w.WPARAM, w.LPARAM]
    return ctypes, w, u


def windows(pid):
    """The windows of one Chrome: [(window, x, y, width, height)], the one in front first."""
    ctypes, w, u = user32()
    out, name, whose, r = [], ctypes.create_unicode_buffer(64), w.DWORD(), w.RECT()

    def each(h, _):
        u.GetWindowThreadProcessId(w.HWND(h), ctypes.byref(whose))
        if whose.value == pid and u.IsWindowVisible(h) and u.GetWindowTextLengthW(w.HWND(h)):
            u.GetClassNameW(w.HWND(h), name, 64)
            if name.value == "Chrome_WidgetWin_1" and u.GetWindowRect(w.HWND(h), ctypes.byref(r)):
                out.append((h, r.left, r.top, r.right - r.left, r.bottom - r.top))
        return True
    u.EnumWindows(ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)(each), 0)
    return out


def tells():
    """Whether this system says what stands on a window."""
    return HIDDEN


def titles(pid):
    """What stands on the windows of one Chrome, as anybody can read it: "Inbox (3) - name@gmail.com - Gmail - Google Chrome"."""
    ctypes, w, u = user32()
    out, whose = [], w.DWORD()

    def each(h, _):
        u.GetWindowThreadProcessId(w.HWND(h), ctypes.byref(whose))
        if whose.value == pid and u.IsWindowVisible(h) and (size := u.GetWindowTextLengthW(w.HWND(h))):
            text = ctypes.create_unicode_buffer(size + 1)
            u.GetWindowTextW(w.HWND(h), text, size + 1)
            out.append(text.value)
        return True
    u.EnumWindows(ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)(each), 0)
    return out


def close(pid):
    """Closes the windows of one Chrome as the cross in their corner does, also those out of sight, which "taskkill" does not find. With the last one Chrome ends and writes down who is signed in."""
    _, _, u = user32()
    for h, *_ in windows(pid):
        u.PostMessageW(h, 0x10, 0, 0)


def edge():
    """The left edge of all screens: a second one may stand to the left of the first."""
    return user32()[2].GetSystemMetrics(76)


def aside():
    """Where a form stands while nobody has to see it: [x, y, width, height]. None: this system shows every window."""
    return [edge() - 3200, 40, 1180, 860] if HIDDEN else None


def room():
    """The part of the screen that the taskbar leaves: (x, y, width, height)."""
    ctypes, w, u = user32()
    r = w.RECT()
    u.SystemParametersInfoW(48, 0, ctypes.byref(r), 0)
    return r.left, r.top, r.right - r.left, r.bottom - r.top


def dress(h, plain):
    """A window out of sight has no button in the taskbar: pressed, it would show nothing. plain: it is a window like any other again."""
    _, _, u = user32()
    now = u.GetWindowLongW(h, -20)
    want = now & ~0x80 if plain else (now | 0x80) & ~0x40000
    if want != now:
        u.ShowWindow(h, 0)
        u.SetWindowLongW(h, -20, want)
        u.ShowWindow(h, 8)                                       # shown again, without the keyboard


def quiet(pid):
    """The windows of this Chrome that are out of sight."""
    if HIDDEN:
        for h, x, _, width, _ in windows(pid):
            if x + width < edge():
                dress(h, False)


def raise_(h):
    """To the front, with the keyboard. Windows gives that only to a program that has it, so for a moment we belong to whoever has it."""
    ctypes, w, u = user32()
    if u.IsIconic(h):
        u.ShowWindow(h, 9)
    for order in (-1, -2):                                       # over everything, and a window like any other again
        u.SetWindowPos(h, order, 0, 0, 0, 0, 0x0043)
    me, other = ctypes.windll.kernel32.GetCurrentThreadId(), u.GetWindowThreadProcessId(w.HWND(u.GetForegroundWindow()), None)
    u.AttachThreadInput(me, other, True)
    try:
        u.BringWindowToTop(h)
        return bool(u.SetForegroundWindow(h))
    finally:
        u.AttachThreadInput(me, other, False)


def front(pid):
    """The form that was brought into sight comes to the front."""
    if not HIDDEN:
        return False
    for _ in range(20):                                          # Chrome moves it a moment after it was told to
        seen = [h for h, x, _, width, _ in windows(pid) if x + width > edge()]
        if seen:
            dress(seen[0], True)
            return raise_(seen[0])
        time.sleep(0.05)
    return False


def beside(pid):
    """The app goes to the left side. Where the form goes: [x, y, width, height]. None: the person moves the windows."""
    if not HIDDEN:
        return None
    _, _, u = user32()
    x, y, width, height = room()
    side = min(SIDE, width // 3)
    for h, *_ in windows(pid)[:1]:
        u.ShowWindow(h, 9)
        u.SetWindowPos(h, 0, x - 7, y, side + 14, height + 7, 0x0014)          # 7: a window's edge that nobody sees
        raise_(h)                                                # nothing else of this screen stands between the two
    return [x + side - 7, y, width - side + 14, height + 7]


def whole(pid):
    """The app has the screen for itself again, and the keyboard."""
    if HIDDEN:
        _, _, u = user32()
        for h, *_ in windows(pid)[:1]:
            u.ShowWindow(h, 3)
            raise_(h)
