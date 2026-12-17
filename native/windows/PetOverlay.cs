// AgentPulse 桌面小伙伴的 Windows 窗口。与 native/macos/PetOverlay.m 做同一件事：
// 一只透明、置顶、不进任务栏的窗口，里面用 WebView2 打开 pet.json 给出的本机页面。
// 只能用 C# 5 写：Windows 自带的 csc.exe 不认识 ?.、$""、nameof 和 => 成员。

using System;
using System.Collections;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;

static class Program {
    [STAThread]
    static int Main(string[] args) {
        string directory = null;
        for (int i = 0; i < args.Length - 1; i++) {
            if (args[i] == "--dir") directory = args[i + 1];
        }
        if (directory == null) {
            Console.Error.WriteLine("usage: pet-overlay --dir <directory>");
            return 2;
        }
        try {
            Native.SetProcessDpiAwarenessContext(new IntPtr(-4));
        } catch (EntryPointNotFoundException) {
        }
        Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
        Application.ThreadException += delegate(object sender, ThreadExceptionEventArgs e) {
            PetWindow.Log("error " + e.Exception);
            Application.Exit();
        };
        Application.Run(new PetWindow(directory));
        return 0;
    }
}

sealed class PetWindow : Form {
    const string Shim = "window.webkit = { messageHandlers: { pet: { postMessage: function (m) { window.chrome.webview.postMessage(m); } } } };";

    readonly string directory;
    readonly double started;
    readonly List<RectangleF> hitRects = new List<RectangleF>();
    readonly System.Windows.Forms.Timer timer = new System.Windows.Forms.Timer();
    CoreWebView2Controller controller;
    CoreWebView2 web;
    bool capture;
    bool clickThrough = true;
    bool framed;
    string loadedUrl = "";
    string topology = "";
    Rectangle desktop;
    double scale = 1;
    int ticks;
    int revealToken;

    public PetWindow(string directory) {
        this.directory = directory;
        started = NowMs();
        Text = "AgentPulse";
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        TopMost = true;
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None;
        timer.Interval = 33;
        timer.Tick += delegate { Tick(); };
        Rebuild();
    }

    protected override CreateParams CreateParams {
        get {
            CreateParams cp = base.CreateParams;
            cp.Style = unchecked((int)Native.WS_POPUP);
            cp.ExStyle |= Native.WS_EX_TOOLWINDOW | Native.WS_EX_TOPMOST | Native.WS_EX_NOREDIRECTIONBITMAP | Native.WS_EX_LAYERED;
            if (clickThrough) cp.ExStyle |= Native.WS_EX_TRANSPARENT;
            return cp;
        }
    }

    protected override bool ShowWithoutActivation {
        get { return true; }
    }

    protected override void OnHandleCreated(EventArgs e) {
        base.OnHandleCreated(e);
        // 分层只在建窗时设一次，透明度 255 也只设一次。点击穿透只切 WS_EX_TRANSPARENT。
        Native.SetLayeredWindowAttributes(Handle, 0, 255, Native.LWA_ALPHA);
    }

    protected override void OnPaintBackground(PaintEventArgs e) {
    }

    protected override async void OnShown(EventArgs e) {
        base.OnShown(e);
        // 父进程的 STARTUPINFO 可能把第一次显示设成隐藏。再显示一次，且不抢焦点。
        Native.ShowWindow(Handle, Native.SW_SHOWNOACTIVATE);
        WritePid();
        timer.Start();
        try {
            CoreWebView2Environment environment = await CoreWebView2Environment.CreateAsync(null, Path.Combine(directory, "webview2"), null);
            CoreWebView2Controller created = await environment.CreateCoreWebView2ControllerAsync(Handle);
            created.DefaultBackgroundColor = Color.Transparent;
            created.ShouldDetectMonitorScaleChanges = false;
            created.RasterizationScale = scale;
            created.Bounds = new Rectangle(0, 0, ClientSize.Width, ClientSize.Height);
            CoreWebView2Settings settings = created.CoreWebView2.Settings;
            settings.AreDefaultContextMenusEnabled = false;
            settings.IsZoomControlEnabled = false;
            settings.AreBrowserAcceleratorKeysEnabled = false;
            settings.IsStatusBarEnabled = false;
            settings.IsPinchZoomEnabled = false;
            settings.AreDevToolsEnabled = false;
            await created.CoreWebView2.AddScriptToExecuteOnDocumentCreatedAsync(Shim);
            created.CoreWebView2.WebMessageReceived += OnWebMessage;
            created.CoreWebView2.NavigationCompleted += OnNavigationCompleted;
            created.CoreWebView2.ProcessFailed += OnProcessFailed;
            controller = created;
            web = created.CoreWebView2;
        } catch (Exception error) {
            Log("webview2 " + error.Message);
            Application.Exit();
            return;
        }
        Rebuild();
    }

    protected override void OnFormClosed(FormClosedEventArgs e) {
        timer.Stop();
        if (controller != null) controller.Close();
        base.OnFormClosed(e);
    }

    protected override void WndProc(ref Message m) {
        if (m.Msg == Native.WM_DPICHANGED) {
            // 不让 WinForms 按新 DPI 改窗口大小。缩放变了会改拓扑，下一次 Rebuild 重新载入页面。
            m.Result = IntPtr.Zero;
            return;
        }
        if (m.Msg == Native.WM_ACTIVATE && (m.WParam.ToInt64() & 0xFFFF) == Native.WA_INACTIVE && capture && web != null) {
            web.ExecuteScriptAsync("window.petOutside&&window.petOutside()");
        }
        base.WndProc(ref m);
        if (m.Msg == Native.WM_DISPLAYCHANGE) Rebuild();
    }

    void Tick() {
        TrackMouse();
        ticks += 1;
        if (ticks % 30 != 0) return;
        CheckHeartbeat();
        Rebuild();
        if (IsHandleCreated) {
            Native.SetWindowPos(Handle, Native.HWND_TOPMOST, 0, 0, 0, 0, Native.SWP_NOMOVE | Native.SWP_NOSIZE | Native.SWP_NOACTIVATE);
        }
    }

    void CheckHeartbeat() {
        double newest = 0;
        string[] files;
        try {
            files = Directory.GetFiles(Path.Combine(directory, "heartbeats"));
        } catch (Exception) {
            files = new string[0];
        }
        foreach (string file in files) {
            string text = ReadShared(file);
            double value;
            if (text != null && double.TryParse(text.Trim(), NumberStyles.Float, CultureInfo.InvariantCulture, out value) && value > newest) {
                newest = value;
            }
        }
        double beat = newest > 0 ? newest : started;
        if (NowMs() - beat > 12000) {
            Log("heartbeat lost");
            Application.Exit();
        }
    }

    void Rebuild() {
        Screen[] screens = Screen.AllScreens;
        if (screens.Length == 0) return;
        Screen primary = Screen.PrimaryScreen;
        List<Rectangle> ordered = new List<Rectangle>();
        ordered.Add(primary.Bounds);
        foreach (Screen screen in screens) {
            if (!screen.Primary) ordered.Add(screen.Bounds);
        }
        Rectangle union = ordered[0];
        foreach (Rectangle bounds in ordered) union = Rectangle.Union(union, bounds);
        double k = PrimaryScale();
        StringBuilder key = new StringBuilder(k.ToString("R", CultureInfo.InvariantCulture));
        foreach (Rectangle bounds in ordered) key.Append('|').Append(Box(bounds, union, 1));
        if (key.ToString() != topology) {
            topology = key.ToString();
            desktop = union;
            scale = k;
            loadedUrl = "";
            if (controller != null) controller.RasterizationScale = k;
            if (!framed) PlaceDefault(primary.WorkingArea);
        }
        string url = ReadBaseUrl();
        if (url == null || web == null) return;
        List<string> boxes = new List<string>();
        foreach (Rectangle bounds in ordered) boxes.Add(Box(bounds, desktop, scale));
        string[] first = boxes[0].Split(',');
        string query = "px=" + first[0] + "&py=" + first[1] + "&pw=" + first[2] + "&ph=" + first[3]
            + "&screens=" + Uri.EscapeDataString(string.Join(";", boxes.ToArray()));
        Navigate(url + (url.IndexOf('?') >= 0 ? "&" : "?") + query);
    }

    void Navigate(string url) {
        if (url == loadedUrl) return;
        loadedUrl = url;
        web.Navigate(url);
    }

    void PlaceDefault(Rectangle work) {
        int w = (int)Math.Round(140 * scale);
        int h = (int)Math.Round(170 * scale);
        Rectangle next = new Rectangle(work.Right - (int)Math.Round(168 * scale), work.Bottom - (int)Math.Round(96 * scale) - h, w, h);
        if (IsHandleCreated) {
            Place(next);
        } else {
            Bounds = next;
        }
    }

    void ApplyCssFrame(double x, double y, double w, double h) {
        if (w < 8 || h < 8 || w > 20000 || h > 20000 || desktop.IsEmpty || !IsHandleCreated) return;
        Rectangle next = new Rectangle(
            desktop.X + (int)Math.Round(x * scale),
            desktop.Y + (int)Math.Round(y * scale),
            (int)Math.Round(w * scale),
            (int)Math.Round(h * scale));
        framed = true;
        Rectangle previous = Bounds;
        if (next == previous) return;
        bool jump = Math.Abs(next.Width - previous.Width) / scale > 240
            || Math.Abs(next.Height - previous.Height) / scale > 240
            || Math.Abs(next.X - previous.X) / scale > 180
            || Math.Abs(next.Y - previous.Y) / scale > 180;
        if (jump && controller != null) controller.IsVisible = false;
        Place(next);
        if (!jump || controller == null) return;
        int token = ++revealToken;
        System.Windows.Forms.Timer reveal = new System.Windows.Forms.Timer();
        reveal.Interval = 50;
        reveal.Tick += delegate {
            reveal.Stop();
            reveal.Dispose();
            if (token == revealToken && controller != null) controller.IsVisible = true;
        };
        reveal.Start();
    }

    void Place(Rectangle next) {
        Native.SetWindowPos(Handle, Native.HWND_TOPMOST, next.X, next.Y, next.Width, next.Height, Native.SWP_NOACTIVATE);
        if (controller != null) controller.Bounds = new Rectangle(0, 0, next.Width, next.Height);
    }

    void OnWebMessage(object sender, CoreWebView2WebMessageReceivedEventArgs e) {
        IDictionary<string, object> body;
        try {
            body = new JavaScriptSerializer().DeserializeObject(e.WebMessageAsJson) as IDictionary<string, object>;
        } catch (Exception) {
            return;
        }
        if (body == null) return;
        string type = Field(body, "type") as string;
        if (type == "frame") {
            ApplyCssFrame(Number(Field(body, "x")), Number(Field(body, "y")), Number(Field(body, "w")), Number(Field(body, "h")));
            return;
        }
        if (type != "hit") return;
        bool was = capture;
        try {
            capture = Convert.ToBoolean(Field(body, "capture"), CultureInfo.InvariantCulture);
        } catch (Exception) {
            capture = false;
        }
        hitRects.Clear();
        IList rows = Field(body, "rects") as IList;
        if (rows != null) {
            foreach (object row in rows) {
                IList values = row as IList;
                if (values == null || values.Count != 4) continue;
                hitRects.Add(new RectangleF((float)Number(values[0]), (float)Number(values[1]), (float)Number(values[2]), (float)Number(values[3])));
            }
        }
        if (capture && !was && controller != null) controller.MoveFocus(CoreWebView2MoveFocusReason.Programmatic);
    }

    void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e) {
        if (e.IsSuccess) {
            Log("loaded");
            return;
        }
        Log("navigation failed " + e.WebErrorStatus);
        loadedUrl = "";
    }

    void OnProcessFailed(object sender, CoreWebView2ProcessFailedEventArgs e) {
        Log("webview2 process failed " + e.ProcessFailedKind);
        if (e.ProcessFailedKind == CoreWebView2ProcessFailedKind.BrowserProcessExited) {
            Application.Exit();
            return;
        }
        loadedUrl = "";
    }

    void TrackMouse() {
        if (!IsHandleCreated) return;
        Native.POINT mouse;
        if (!Native.GetCursorPos(out mouse)) return;
        Rectangle frame = Bounds;
        double localX = (mouse.X - frame.X) / scale;
        double localY = (mouse.Y - frame.Y) / scale;
        bool inside = false;
        foreach (RectangleF rect in hitRects) {
            if (localX >= rect.Left - 2 && localX <= rect.Right + 2 && localY >= rect.Top - 2 && localY <= rect.Bottom + 2) {
                inside = true;
                break;
            }
        }
        SetClickThrough(!(capture || inside));
    }

    void SetClickThrough(bool on) {
        if (on == clickThrough) return;
        clickThrough = on;
        int style = Native.GetWindowLong(Handle, Native.GWL_EXSTYLE);
        style = on ? style | Native.WS_EX_TRANSPARENT : style & ~Native.WS_EX_TRANSPARENT;
        Native.SetWindowLong(Handle, Native.GWL_EXSTYLE, style);
    }

    void WritePid() {
        string target = Path.Combine(directory, "helper.pid");
        string temp = target + ".tmp";
        try {
            File.WriteAllText(temp, Process.GetCurrentProcess().Id.ToString(CultureInfo.InvariantCulture));
            Native.MoveFileEx(temp, target, Native.MOVEFILE_REPLACE_EXISTING);
        } catch (Exception error) {
            Log("helper.pid " + error.Message);
        }
    }

    string ReadBaseUrl() {
        string text = ReadShared(Path.Combine(directory, "pet.json"));
        if (text == null) return null;
        IDictionary<string, object> body;
        try {
            body = new JavaScriptSerializer().DeserializeObject(text) as IDictionary<string, object>;
        } catch (Exception) {
            return null;
        }
        if (body == null) return null;
        string url = Field(body, "url") as string;
        if (url == null || !url.StartsWith("http://127.0.0.1:", StringComparison.Ordinal)) return null;
        return url;
    }

    double PrimaryScale() {
        Native.POINT origin = new Native.POINT();
        IntPtr monitor = Native.MonitorFromPoint(origin, Native.MONITOR_DEFAULTTOPRIMARY);
        uint dpiX;
        uint dpiY;
        try {
            if (Native.GetDpiForMonitor(monitor, Native.MDT_EFFECTIVE_DPI, out dpiX, out dpiY) != 0 || dpiX == 0) return 1;
        } catch (Exception) {
            return 1;
        }
        return dpiX / 96.0;
    }

    // 扩展那边随时可能在写或删这些文件，读的时候不能挡住它。
    static string ReadShared(string file) {
        try {
            using (FileStream stream = new FileStream(file, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
            using (StreamReader reader = new StreamReader(stream, Encoding.UTF8)) {
                return reader.ReadToEnd();
            }
        } catch (Exception) {
            return null;
        }
    }

    static object Field(IDictionary<string, object> body, string name) {
        object value;
        return body.TryGetValue(name, out value) ? value : null;
    }

    static double Number(object value) {
        try {
            double parsed = Convert.ToDouble(value, CultureInfo.InvariantCulture);
            return double.IsNaN(parsed) || double.IsInfinity(parsed) ? 0 : parsed;
        } catch (Exception) {
            return 0;
        }
    }

    static string Box(Rectangle bounds, Rectangle union, double k) {
        return Whole((bounds.X - union.X) / k) + "," + Whole((bounds.Y - union.Y) / k) + "," + Whole(bounds.Width / k) + "," + Whole(bounds.Height / k);
    }

    static string Whole(double value) {
        return ((int)Math.Round(value)).ToString(CultureInfo.InvariantCulture);
    }

    static double NowMs() {
        return (DateTime.UtcNow - new DateTime(1970, 1, 1, 0, 0, 0, DateTimeKind.Utc)).TotalMilliseconds;
    }

    public static void Log(string text) {
        Console.Error.WriteLine("[agent-pulse-pet] " + text);
        Console.Error.Flush();
    }
}

static class Native {
    public const uint WS_POPUP = 0x80000000;
    public const int WS_EX_TOPMOST = 0x8;
    public const int WS_EX_TRANSPARENT = 0x20;
    public const int WS_EX_TOOLWINDOW = 0x80;
    public const int WS_EX_LAYERED = 0x80000;
    public const int WS_EX_NOREDIRECTIONBITMAP = 0x200000;
    public const int GWL_EXSTYLE = -20;
    public const uint LWA_ALPHA = 0x2;
    public const uint SWP_NOSIZE = 0x1;
    public const uint SWP_NOMOVE = 0x2;
    public const uint SWP_NOACTIVATE = 0x10;
    public const int SW_SHOWNOACTIVATE = 4;
    public const int WM_ACTIVATE = 0x0006;
    public const int WM_DISPLAYCHANGE = 0x007E;
    public const int WM_DPICHANGED = 0x02E0;
    public const int WA_INACTIVE = 0;
    public const uint MONITOR_DEFAULTTOPRIMARY = 1;
    public const int MDT_EFFECTIVE_DPI = 0;
    public const uint MOVEFILE_REPLACE_EXISTING = 1;
    public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
    }

    [DllImport("user32.dll")]
    public static extern bool SetProcessDpiAwarenessContext(IntPtr value);

    [DllImport("user32.dll")]
    public static extern bool SetLayeredWindowAttributes(IntPtr hwnd, uint key, byte alpha, uint flags);

    [DllImport("user32.dll")]
    public static extern int GetWindowLong(IntPtr hwnd, int index);

    [DllImport("user32.dll")]
    public static extern int SetWindowLong(IntPtr hwnd, int index, int value);

    [DllImport("user32.dll")]
    public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int width, int height, uint flags);

    [DllImport("user32.dll")]
    public static extern bool ShowWindow(IntPtr hwnd, int command);

    [DllImport("user32.dll")]
    public static extern bool GetCursorPos(out POINT point);

    [DllImport("user32.dll")]
    public static extern IntPtr MonitorFromPoint(POINT point, uint flags);

    [DllImport("shcore.dll")]
    public static extern int GetDpiForMonitor(IntPtr monitor, int type, out uint dpiX, out uint dpiY);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    public static extern bool MoveFileEx(string from, string to, uint flags);
}
