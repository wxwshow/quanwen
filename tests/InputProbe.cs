using System;
using System.Runtime.InteropServices;

internal static class InputProbe
{
    [DllImport("user32.dll")]
    private static extern void keybd_event(byte key, byte scan, uint flags, UIntPtr extra);
    [DllImport("user32.dll")]
    private static extern void mouse_event(uint flags, uint x, uint y, uint data, UIntPtr extra);
    private static int Main(string[] args)
    {
        if (args.Length != 1) return 1;
        switch (args[0])
        {
            case "key-down": keybd_event(119, 0, 0, UIntPtr.Zero); break;
            case "key-up": keybd_event(119, 0, 2, UIntPtr.Zero); break;
            case "mouse-down": mouse_event(0x0080, 0, 0, 1, UIntPtr.Zero); break;
            case "mouse-up": mouse_event(0x0100, 0, 0, 1, UIntPtr.Zero); break;
            default: return 1;
        }
        return 0;
    }
}
