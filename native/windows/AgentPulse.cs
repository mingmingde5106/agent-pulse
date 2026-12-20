using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

static class AgentPulse {
    const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
    const string Name = "AgentPulse";

    [STAThread]
    static int Main() {
        try {
            bool first;
            using (var instance = new Mutex(false, @"Local\AgentPulse.Tray", out first)) {
                if (!first) return 0;
                Application.EnableVisualStyles();
                Run();
            }
            return 0;
        } catch (Exception ex) {
            MessageBox.Show(ex.Message, Name, MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    static void Run() {
        string root = AppDomain.CurrentDomain.BaseDirectory;
        var start = new ProcessStartInfo {
            FileName = Path.Combine(root, @"resources\node.exe"),
            Arguments = @"resources\out\desktop.js",
            WorkingDirectory = root,
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true
        };
        if (!File.Exists(start.FileName) || !File.Exists(Path.Combine(root, start.Arguments))) {
            throw new FileNotFoundException("找不到 node.exe 或 desktop.js，请重新安装 AgentPulse。");
        }

        using (var context = new ApplicationContext())
        using (var menu = new ContextMenuStrip())
        using (var icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath))
        using (var tray = new NotifyIcon { Icon = icon, Text = Name, ContextMenuStrip = menu })
        using (var timer = new System.Windows.Forms.Timer { Interval = 250 })
        using (var node = Process.Start(start)) {
            try {
                string error = null;
                Action<string> send = delegate(string line) {
                    try {
                        node.StandardInput.WriteLine(line);
                        if (line != "quit") return;
                    } catch (IOException ex) {
                        error = ex.Message;
                    }
                    timer.Stop();
                    context.ExitThread();
                };
                string command = null;
                var toggle = menu.Items.Add("暂停机器人", null, delegate {
                    send(command);
                });
                toggle.Enabled = false;
                var login = new ToolStripMenuItem("登录时启动");
                menu.Items.Add(login);
                UpdateLogin(login, false);
                login.Click += delegate { UpdateLogin(login, true); };
                menu.Items.Add("退出 AgentPulse", null, delegate { send("quit"); });

                // 只在 UI 线程取已完成的读操作，退出后没有回调再碰菜单。
                Task<string> read = node.StandardOutput.ReadLineAsync();
                timer.Tick += delegate {
                    if (!read.IsCompleted && !node.HasExited) return;
                    string state = read.Status == TaskStatus.RanToCompletion ? read.Result : null;
                    if (state == null) {
                        error = "机器人进程意外退出或已断开连接。";
                        timer.Stop();
                        context.ExitThread();
                        return;
                    }
                    if (state == "stopped") {
                        timer.Stop();
                        context.ExitThread();
                        return;
                    }
                    if (state == "running" || state == "paused") {
                        command = state == "running" ? "pause" : "resume";
                        toggle.Text = state == "running" ? "暂停机器人" : "恢复机器人";
                        toggle.Enabled = true;
                    }
                    read = node.StandardOutput.ReadLineAsync();
                };
                tray.Visible = true;
                timer.Start();
                Application.Run(context);
                if (error != null) throw new IOException(error);
            } finally {
                timer.Stop();
                tray.Visible = false;
                try { node.StandardInput.Close(); } catch (IOException) { }
                if (!node.WaitForExit(5000)) node.Kill();
            }
        }
    }

    static void UpdateLogin(ToolStripMenuItem item, bool toggle) {
        string command = "\"" + Application.ExecutablePath + "\"";
        try {
            if (!toggle) {
                object value = Registry.GetValue(@"HKEY_CURRENT_USER\" + RunKey, Name, null);
                item.Checked = string.Equals(value as string, command, StringComparison.OrdinalIgnoreCase);
                return;
            }
            using (var key = Registry.CurrentUser.CreateSubKey(RunKey)) {
                if (item.Checked) key.DeleteValue(Name, false);
                else key.SetValue(Name, command);
                item.Checked = !item.Checked;
            }
        } catch (Exception ex) {
            MessageBox.Show("无法访问登录启动设置：" + ex.Message, Name,
                MessageBoxButtons.OK, MessageBoxIcon.Warning);
        }
    }
}
