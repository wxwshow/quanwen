using System;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Imaging;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

internal static class ScreenGrab
{
    private static Timer parentTimer;

    private static int Main(string[] args)
    {
        int parentPid;
        if (args.Length != 1 || !int.TryParse(args[0], NumberStyles.None, CultureInfo.InvariantCulture, out parentPid) || parentPid <= 0)
            return Fail("usage: Quanwen.ScreenGrab.exe <parent-pid>");
        try
        {
            Process parent = Process.GetProcessById(parentPid);
            if (parent.HasExited)
                return Fail("parent-not-running");
            parentTimer = new Timer(CheckParent, parent, 1000, 1000);
            TrySetDpiAware();
            if (!WriteLine("ready"))
                return 1;

            string line;
            while ((line = Console.In.ReadLine()) != null)
            {
                string[] parts = line.Trim().Split(' ');
                int x, y, width, height, quality;
                if (parts.Length != 6 || parts[0] != "grab" ||
                    !int.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out x) ||
                    !int.TryParse(parts[2], NumberStyles.Integer, CultureInfo.InvariantCulture, out y) ||
                    !int.TryParse(parts[3], NumberStyles.None, CultureInfo.InvariantCulture, out width) ||
                    !int.TryParse(parts[4], NumberStyles.None, CultureInfo.InvariantCulture, out height) ||
                    !int.TryParse(parts[5], NumberStyles.None, CultureInfo.InvariantCulture, out quality) ||
                    width < 1 || height < 1 || width > 16384 || height > 16384 || quality < 1 || quality > 100)
                {
                    WriteLine("error:bad-command");
                    continue;
                }
                try
                {
                    byte[] jpeg = Capture(x, y, width, height, quality);
                    Stream output = Console.OpenStandardOutput();
                    byte[] header = Encoding.ASCII.GetBytes("ok " + jpeg.Length.ToString(CultureInfo.InvariantCulture) + "\n");
                    output.Write(header, 0, header.Length);
                    output.Write(jpeg, 0, jpeg.Length);
                    output.Flush();
                }
                catch (Exception)
                {
                    // Never emit exception details or screen content in error text.
                    WriteLine("error:grab-failed");
                }
            }
        }
        catch (ArgumentException)
        {
            return Fail("parent-not-found");
        }
        catch (Exception)
        {
            return Fail("grab-helper-failed");
        }
        return 0;
    }

    private static byte[] Capture(int x, int y, int width, int height, int quality)
    {
        using (Bitmap bitmap = new Bitmap(width, height, PixelFormat.Format32bppArgb))
        {
            using (Graphics graphics = Graphics.FromImage(bitmap))
                graphics.CopyFromScreen(x, y, 0, 0, new Size(width, height), CopyPixelOperation.SourceCopy);
            ImageCodecInfo jpegCodec = null;
            foreach (ImageCodecInfo codec in ImageCodecInfo.GetImageEncoders())
            {
                if (codec.FormatID == ImageFormat.Jpeg.Guid)
                {
                    jpegCodec = codec;
                    break;
                }
            }
            if (jpegCodec == null)
                throw new InvalidOperationException();
            using (EncoderParameters parameters = new EncoderParameters(1))
            {
                parameters.Param[0] = new EncoderParameter(System.Drawing.Imaging.Encoder.Quality, (long)quality);
                using (MemoryStream stream = new MemoryStream())
                {
                    bitmap.Save(stream, jpegCodec, parameters);
                    return stream.ToArray();
                }
            }
        }
    }

    private static void TrySetDpiAware()
    {
        try
        {
            if (!SetProcessDpiAwarenessContext(new IntPtr(-4)))
                SetProcessDPIAware();
        }
        catch (EntryPointNotFoundException)
        {
            SetProcessDPIAware();
        }
    }

    private static void CheckParent(object state)
    {
        try
        {
            if (((Process)state).HasExited)
                Environment.Exit(0);
        }
        catch (Exception)
        {
            Environment.Exit(0);
        }
    }

    private static int Fail(string message)
    {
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

    [DllImport("user32.dll", SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool SetProcessDPIAware();
}