using System;
using System.ComponentModel;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

internal static class MouseHook
{
    private const int WH_KEYBOARD_LL = 13;
    private const int WH_MOUSE_LL = 14;
    private const int WM_KEYDOWN = 0x0100;
    private const int WM_KEYUP = 0x0101;
    private const int WM_SYSKEYDOWN = 0x0104;
    private const int WM_SYSKEYUP = 0x0105;
    private const int WM_XBUTTONDOWN = 0x020B;
    private const int WM_XBUTTONUP = 0x020C;
    private const uint WM_QUIT = 0x0012;
    private const int VK_SHIFT = 0x10;
    private const int VK_CONTROL = 0x11;
    private const int VK_MENU = 0x12;
    private const int VK_LWIN = 0x5B;
    private const int VK_RWIN = 0x5C;
    private const int VK_LSHIFT = 0xA0;
    private const int VK_RSHIFT = 0xA1;
    private const int VK_LCONTROL = 0xA2;
    private const int VK_RCONTROL = 0xA3;
    private const int VK_LMENU = 0xA4;
    private const int VK_RMENU = 0xA5;

    // Static references keep both reverse-P/Invoke delegates alive until shutdown.
    private static readonly HookProc MouseCallback = OnMouse;
    private static readonly HookProc KeyboardCallback = OnKeyboard;
    private static IntPtr mouseHook;
    private static IntPtr keyboardHook;
    private static uint messageThreadId;
    private static int selectedButton;
    private static int selectedKey;
    private static int selectedModifiers;
    private static bool buttonPressed;
    private static bool keyHeld;
    private static bool keySwallowed;
    private static int exitCode;

    private static int Main(string[] args)
    {
        int parentPid;
        if (args.Length != 4 || (args[0] != "0" && args[0] != "1" && args[0] != "2") ||
            !int.TryParse(args[1], NumberStyles.None, CultureInfo.InvariantCulture, out parentPid) ||
            parentPid <= 0 ||
            !int.TryParse(args[2], NumberStyles.None, CultureInfo.InvariantCulture, out selectedKey) ||
            selectedKey < 1 || selectedKey > 254 ||
            !int.TryParse(args[3], NumberStyles.None, CultureInfo.InvariantCulture, out selectedModifiers) ||
            selectedModifiers < 0 || selectedModifiers > 15)
        {
            return ReportError("usage: Quanwen.MouseHook.exe <0|1|2> <parent-pid> <key-vk:1..254> <modifiers:0..15>");
        }

        selectedButton = int.Parse(args[0], CultureInfo.InvariantCulture);
        Process parent = null;
        Timer parentTimer = null;
        try
        {
            parent = Process.GetProcessById(parentPid);
            if (parent.HasExited)
                return ReportError("parent-not-running");

            messageThreadId = GetCurrentThreadId();
            NativeMessage message;
            // Create this thread's message queue before the timer can post WM_QUIT.
            PeekMessage(out message, IntPtr.Zero, 0, 0, 0);

            IntPtr module = GetModuleHandle(null);
            if (module == IntPtr.Zero)
                return ReportError(Win32Error("get-module-handle"));

            keyboardHook = SetWindowsHookEx(WH_KEYBOARD_LL, KeyboardCallback, module, 0);
            if (keyboardHook == IntPtr.Zero)
                return ReportError(Win32Error("set-keyboard-hook"));

            if (selectedButton != 0)
            {
                mouseHook = SetWindowsHookEx(WH_MOUSE_LL, MouseCallback, module, 0);
                if (mouseHook == IntPtr.Zero)
                    return ReportError(Win32Error("set-mouse-hook"));
            }

            parentTimer = new Timer(CheckParent, parent, 1000, 1000);
            if (!WriteLine("ready"))
                return ReportError("stdout-unavailable");

            int result;
            while ((result = GetMessage(out message, IntPtr.Zero, 0, 0)) > 0)
            {
                TranslateMessage(ref message);
                DispatchMessage(ref message);
            }
            if (result == -1)
                ReportError(Win32Error("get-message"));
        }
        catch (ArgumentException)
        {
            ReportError("parent-not-found");
        }
        catch (Win32Exception exception)
        {
            ReportError("win32-" + exception.NativeErrorCode.ToString(CultureInfo.InvariantCulture));
        }
        catch (Exception)
        {
            // Never emit exception messages, process details, or input data.
            ReportError("input-hook-failed");
        }
        finally
        {
            if (parentTimer != null)
            {
                // Finish any in-flight parent check before disposing its Process.
                using (ManualResetEvent finished = new ManualResetEvent(false))
                {
                    if (parentTimer.Dispose(finished))
                        finished.WaitOne();
                }
            }
            if (mouseHook != IntPtr.Zero)
            {
                if (!UnhookWindowsHookEx(mouseHook))
                    ReportError(Win32Error("unhook-mouse-hook"));
                mouseHook = IntPtr.Zero;
            }
            if (keyboardHook != IntPtr.Zero)
            {
                if (!UnhookWindowsHookEx(keyboardHook))
                    ReportError(Win32Error("unhook-keyboard-hook"));
                keyboardHook = IntPtr.Zero;
            }
            if (parent != null)
                parent.Dispose();
        }
        return exitCode;
    }

    private static IntPtr OnMouse(int code, IntPtr wParam, IntPtr lParam)
    {
        long message = wParam.ToInt64();
        if (code >= 0 && selectedButton != 0 && (message == WM_XBUTTONDOWN || message == WM_XBUTTONUP))
        {
            // Read only MSLLHOOKSTRUCT.mouseData at offset 8, never coordinates.
            int button = (Marshal.ReadInt32(lParam, 8) >> 16) & 0xFFFF;
            if (button == selectedButton)
            {
                if (message == WM_XBUTTONDOWN)
                {
                    if (!buttonPressed)
                    {
                        buttonPressed = true;
                        EmitEvent("mouse:down");
                    }
                }
                else if (buttonPressed)
                {
                    buttonPressed = false;
                    EmitEvent("mouse:up");
                }
                // Suppress both halves of only the bound button's press.
                return new IntPtr(1);
            }
        }
        return CallNextHookEx(mouseHook, code, wParam, lParam);
    }

    private static IntPtr OnKeyboard(int code, IntPtr wParam, IntPtr lParam)
    {
        long message = wParam.ToInt64();
        bool isDown = message == WM_KEYDOWN || message == WM_SYSKEYDOWN;
        bool isUp = message == WM_KEYUP || message == WM_SYSKEYUP;
        if (code >= 0 && (isDown || isUp))
        {
            int key = Marshal.ReadInt32(lParam, 0);
            // Modifier state is not updated yet during this callback.
            if (isUp && keyHeld && (ModifierForKey(key) & selectedModifiers) != 0)
                ReleaseKey();

            if (key == selectedKey)
            {
                if (isDown)
                {
                    // Keep swallowing repeats even if a modifier already ended the chord.
                    if (keySwallowed)
                        return new IntPtr(1);
                    if (CurrentModifiers() == selectedModifiers)
                    {
                        keySwallowed = true;
                        keyHeld = true;
                        EmitEvent("key:down");
                        return new IntPtr(1);
                    }
                }
                else if (keySwallowed)
                {
                    keySwallowed = false;
                    ReleaseKey();
                    return new IntPtr(1);
                }
            }
        }
        return CallNextHookEx(keyboardHook, code, wParam, lParam);
    }

    private static int CurrentModifiers()
    {
        int modifiers = 0;
        if ((GetAsyncKeyState(VK_CONTROL) & 0x8000) != 0)
            modifiers |= 1;
        if ((GetAsyncKeyState(VK_MENU) & 0x8000) != 0)
            modifiers |= 2;
        if ((GetAsyncKeyState(VK_SHIFT) & 0x8000) != 0)
            modifiers |= 4;
        if ((GetAsyncKeyState(VK_LWIN) & 0x8000) != 0 || (GetAsyncKeyState(VK_RWIN) & 0x8000) != 0)
            modifiers |= 8;
        return modifiers;
    }

    private static int ModifierForKey(int key)
    {
        switch (key)
        {
            case VK_CONTROL:
            case VK_LCONTROL:
            case VK_RCONTROL:
                return 1;
            case VK_MENU:
            case VK_LMENU:
            case VK_RMENU:
                return 2;
            case VK_SHIFT:
            case VK_LSHIFT:
            case VK_RSHIFT:
                return 4;
            case VK_LWIN:
            case VK_RWIN:
                return 8;
            default:
                return 0;
        }
    }

    private static void ReleaseKey()
    {
        if (keyHeld)
        {
            keyHeld = false;
            EmitEvent("key:up");
        }
    }

    private static void EmitEvent(string name)
    {
        if (!WriteLine(name))
        {
            ReportError("stdout-unavailable");
            RequestQuit();
        }
    }

    private static void CheckParent(object state)
    {
        try
        {
            if (((Process)state).HasExited)
                RequestQuit();
        }
        catch (Exception)
        {
            ReportError("parent-check-failed");
            RequestQuit();
        }
    }

    private static void RequestQuit()
    {
        if (!PostThreadMessage(messageThreadId, WM_QUIT, UIntPtr.Zero, IntPtr.Zero))
            ReportError(Win32Error("post-quit"));
    }

    private static string Win32Error(string operation)
    {
        return operation + "-failed-" + Marshal.GetLastWin32Error().ToString(CultureInfo.InvariantCulture);
    }

    private static int ReportError(string message)
    {
        Interlocked.Exchange(ref exitCode, 1);
        WriteLine("error:" + message);
        return 1;
    }

    private static bool WriteLine(string line)
    {
        try
        {
            Console.Out.WriteLine(line);
            Console.Out.Flush();
            return true;
        }
        catch (IOException) { return false; }
        catch (ObjectDisposedException) { return false; }
    }

    private delegate IntPtr HookProc(int code, IntPtr wParam, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct NativePoint
    {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct NativeMessage
    {
        public IntPtr HWnd;
        public uint Message;
        public UIntPtr WParam;
        public IntPtr LParam;
        public uint Time;
        public NativePoint Point;
        public uint Private;
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr SetWindowsHookEx(int idHook, HookProc callback, IntPtr module, uint threadId);

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool UnhookWindowsHookEx(IntPtr hookHandle);

    [DllImport("user32.dll")]
    private static extern IntPtr CallNextHookEx(IntPtr hookHandle, int code, IntPtr wParam, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int virtualKey);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern int GetMessage(out NativeMessage message, IntPtr window, uint min, uint max);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool PeekMessage(out NativeMessage message, IntPtr window, uint min, uint max, uint remove);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool TranslateMessage(ref NativeMessage message);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr DispatchMessage(ref NativeMessage message);

    [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool PostThreadMessage(uint threadId, uint message, UIntPtr wParam, IntPtr lParam);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern IntPtr GetModuleHandle(string moduleName);

    [DllImport("kernel32.dll")]
    private static extern uint GetCurrentThreadId();
}
