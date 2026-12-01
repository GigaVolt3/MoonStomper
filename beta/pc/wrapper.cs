using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Linq;
using System.Runtime.InteropServices;
using System.Text.RegularExpressions;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

namespace MoonStomperChat
{
    static class AppUpdater
    {
        public static void InitSecurityProtocol()
        {
            try
            {


                System.Net.ServicePointManager.SecurityProtocol |=
                    System.Net.SecurityProtocolType.Tls12 |
                    (System.Net.SecurityProtocolType)3072 |
                    (System.Net.SecurityProtocolType)12288;
            }
            catch {}
        }

        public static bool CheckAndApply(string[] hosts)
        {
            InitSecurityProtocol();
            try
            {
                var dir = AppDomain.CurrentDomain.BaseDirectory;
                var local = "0.0.0";
                try
                {
                    var vf = Path.Combine(dir, "version.txt");
                    if (File.Exists(vf)) local = File.ReadAllText(vf).Trim();
                }
                catch {}
                foreach (var host in hosts)
                {
                    string remote = null, json = null;
                    try { json = Get(host + "/api/downloads/info"); } catch { continue; }
                    try { remote = Regex.Match(json, "\"pc\"\\s*:\\s*\\{[^}]*\"version\"\\s*:\\s*\"([^\"]+)\"").Groups[1].Value; } catch {}
                    if (string.IsNullOrEmpty(remote)) continue;
                    if (CompareVersions(remote, local) <= 0) continue;
                    return RunInstaller(host);
                }
                return false;
            }
            catch {}
            return false;
        }

        public static bool PerformUpdate(string[] hosts)
        {
            InitSecurityProtocol();
            foreach (var host in hosts)
            {
                try
                {
                    if (RunInstaller(host)) return true;
                }
                catch {}
            }
            return false;
        }

        private static bool RunInstaller(string host)
        {
            var setup = Path.Combine(Path.GetTempPath(), "MoonStomperChat-Setup.exe");
            try
            {
                try { if (File.Exists(setup)) File.Delete(setup); } catch {}
                using (var wc = new System.Net.WebClient())
                {
                    wc.Headers.Add("User-Agent", "MoonStomperChat-Updater/1.0");
                    wc.DownloadFile(host + "/downloads/pc", setup);
                }
            }
            catch { return false; }
            string self = null;
            try { self = System.Windows.Forms.Application.ExecutablePath; } catch {}
            string relaunch = string.IsNullOrEmpty(self)
                ? ""
                : " & start \"\" \"" + self + "\"";
            try
            {

                System.Diagnostics.Process.Start(new System.Diagnostics.ProcessStartInfo(
                    "cmd.exe", "/c ping 127.0.0.1 -n 3 >nul & start /wait \"\" \"" + setup + "\" /S" + relaunch)
                { CreateNoWindow = true, WindowStyle = System.Diagnostics.ProcessWindowStyle.Hidden });
            }
            catch { return false; }
            return true;
        }

        private static string Get(string url)
        {
            var req = (System.Net.HttpWebRequest)System.Net.WebRequest.Create(url);
            req.Timeout = 5000;
            req.ReadWriteTimeout = 5000;
            req.UserAgent = "MoonStomperChat-Updater/1.0";
            using (var res = (System.Net.HttpWebResponse)req.GetResponse())
            using (var sr = new StreamReader(res.GetResponseStream()))
                return sr.ReadToEnd();
        }

        private static int CompareVersions(string a, string b)
        {
            try
            {
                var va = new Version(Normalize(a));
                var vb = new Version(Normalize(b));
                return va.CompareTo(vb);
            }
            catch { return 0; }
        }

        private static string Normalize(string v)
        {
            var parts = Regex.Replace(v ?? "", "[^0-9.]", "").Split(new[] { '.' }, StringSplitOptions.RemoveEmptyEntries);
            while (parts.Length < 2) parts = parts.Concat(new[] { "0" }).ToArray();
            return string.Join(".", parts.Take(4).ToArray());
        }
    }

    public class ChatForm : Form
    {
        private readonly WebView2 web = new WebView2();
        private readonly string[] candidates;
        private int candidateIdx;
        private bool loaded;
        private NotifyIcon tray;
private string pendingNotifyLink = "null";
        private bool allowClose;
        private VoiceOverlayForm voiceOverlay;

        internal static readonly string[] BakedHosts = new[]
        {
            "https://moonstomper.onrender.com",
            "https://moonstomper2.onrender.com",
            "https://moonstomper3.onrender.com",
            "https://moonstomper4.onrender.com",
            "https://moonstomper5.onrender.com",
            "https://moonstomper6.onrender.com",
        };

        public ChatForm(string[] args)
        {




            AutoScaleMode = AutoScaleMode.Dpi;
            Text = "MoonStomper Chat (Beta)";
            Width = 1280;
            Height = 800;
            MinimumSize = new System.Drawing.Size(900, 600);
            StartPosition = FormStartPosition.CenterScreen;

            candidates = args.Length > 0 && args[0].StartsWith("http", StringComparison.OrdinalIgnoreCase)
                ? args.Concat(BakedHosts).Distinct().ToArray()
                : BakedHosts;

            web.Dock = DockStyle.Fill;
            Controls.Add(web);

            voiceOverlay = new VoiceOverlayForm(this);

            web.NavigationCompleted += OnNavigationCompleted;
            web.CoreWebView2InitializationCompleted += OnCoreReady;
            Shown += async (s, e) => await Init();



            tray = new NotifyIcon();
            tray.Text = "MoonStomper Chat (Beta)";
            try { tray.Icon = System.Drawing.SystemIcons.Application; } catch {}
            tray.Visible = true;
            var menu = new ContextMenuStrip();
            menu.Items.Add("Open", null, (s2, e2) => { Show(); WindowState = FormWindowState.Normal; Activate(); });
            menu.Items.Add("Exit", null, (s2, e2) => { allowClose = true; if (tray != null) tray.Visible = false; Application.Exit(); });
            tray.ContextMenuStrip = menu;
            tray.DoubleClick += (s2, e2) => { Show(); WindowState = FormWindowState.Normal; Activate(); };
            tray.BalloonTipClicked += (s2, e2) =>
{
    Show();
    WindowState = FormWindowState.Normal;
    Activate();

    try
    {
        if (web != null && web.CoreWebView2 != null && pendingNotifyLink != null && pendingNotifyLink != "null")
        {
            web.CoreWebView2.PostWebMessageAsJson(
                "{\"type\":\"notif-click\",\"deepLink\":" + pendingNotifyLink + "}");
        }
    }
    catch {}
    pendingNotifyLink = "null";
};
            FormClosing += (s, fe) =>
            {
                if (!allowClose && fe.CloseReason == CloseReason.UserClosing)
                {
                    fe.Cancel = true;
                    Hide();
                    try { tray.ShowBalloonTip(2000, "MoonStomper Chat", "Running in tray.", ToolTipIcon.Info); } catch {}
                }
                else
                {
                    try { if (voiceOverlay != null && !voiceOverlay.IsDisposed) voiceOverlay.Dispose(); } catch {}
                }
            };
        }

        private static readonly object logLock = new object();
        private static void LogNotify(string line)
        {
            try
            {
                var dir = Path.Combine(
                    Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                    "MoonStomperChat");
                Directory.CreateDirectory(dir);
                lock (logLock)
                {
                    File.AppendAllText(Path.Combine(dir, "notify.log"),
                        DateTime.Now.ToString("HH:mm:ss.fff") + " " + line + Environment.NewLine);
                }
            }
            catch {}
        }

        private async System.Threading.Tasks.Task Init()
        {
            var dataDir = Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "MoonStomperChat", "WebView2");
            Directory.CreateDirectory(dataDir);






            try
            {
                var pref = Path.Combine(dataDir, "EBWebView", "Default", "Preferences");
                if (!File.Exists(pref))
                {
                    diagWipe = "missing";
                }
                else
                {
                    var txt = File.ReadAllText(pref);
                    var probe = Regex.Replace(txt, "\"media_stream_mic\"\\s*:\\s*\\{\\s*\\}", "");
                    diagDirty =
                        probe.Contains("\"media_stream_mic\"") ||
                        Regex.IsMatch(txt, "\"media_stream_mic\"\\s*:\\s*[23]\\s*[,}]") ||
                        txt.Contains("\"mic\"");
                    if (diagDirty)
                    {


                        for (var i = 0; i < 5 && File.Exists(pref); i++)
                        {
                            try { File.Delete(pref); } catch { System.Threading.Thread.Sleep(300); }
                        }
                        diagWipe = File.Exists(pref) ? "fail:locked" : "deleted";
                    }
                    else diagWipe = "clean";
                }
            }
            catch (Exception ex) { diagWipe = "fail:" + ex.GetType().Name; }
            var env = await CoreWebView2Environment.CreateAsync(null, dataDir);
            await web.EnsureCoreWebView2Async(env);
        }



        private const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        private const string RunName = "MoonStomperChat";

        private string AppVersion()
        {
            try
            {
                var vf = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "version.txt");
                if (File.Exists(vf)) return File.ReadAllText(vf).Trim();
            }
            catch {}
            return "0.0.0";
        }

        private bool IsAutoStart()
        {
            try
            {
                using (var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(RunKey, false))
                {
                    return k != null && k.GetValue(RunName) != null;
                }
            }
            catch { return false; }
        }

        private void SetAutoStart(bool on)
        {
            try
            {
                using (var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(RunKey, true))
                {
                    if (k == null) return;
                    if (on)
                        k.SetValue(RunName, "\"" + System.Windows.Forms.Application.ExecutablePath + "\"");
                    else
                        try { k.DeleteValue(RunName, false); } catch {}
                }
            }
            catch {}
        }

        private void ReplySettings()
        {
            try
            {
                string json = "{\"type\":\"settings\",\"version\":\""
                    + AppVersion().Replace("\\", "\\\\").Replace("\"", "\\\"")
                    + "\",\"autoStart\":" + (IsAutoStart() ? "true" : "false")
                    + ",\"wv2\":\"" + Wv2Version().Replace("\\", "\\\\").Replace("\"", "\\\"") + "\""
                    + ",\"micOs\":\"" + MicConsent() + "\"}";
                web.CoreWebView2.PostWebMessageAsJson(json);
            }
            catch {}
        }

        private string Wv2Version()
        {
            try { return CoreWebView2Environment.GetAvailableBrowserVersionString(); }
            catch { return "?"; }
        }






        private const string MicKey = @"Software\Microsoft\Windows\CurrentVersion\CapabilityAccessManager\ConsentStore\microphone";


        private const string MicKeyNp = MicKey + @"\NonPackaged";
        private const string Wv2PolicyKey = @"SOFTWARE\Policies\Microsoft\Edge\WebView2";
        private static string diagWipe = "not-run";
        private static bool diagDirty = false;

        private static string PolicyMic()
        {
            try
            {
                using (var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(Wv2PolicyKey, false))
                {
                    var v = k == null ? null : k.GetValue("DefaultMicSetting");
                    return v == null ? "none" : v.ToString();
                }
            }
            catch {}
            return "err";
        }

        private static string GpoMic()
        {
            try
            {
                using (var k = Microsoft.Win32.Registry.LocalMachine.OpenSubKey(
                    @"SOFTWARE\Policies\Microsoft\Windows\AppPrivacy", false))
                {
                    var v = k == null ? null : k.GetValue("LetAppsAccessMicrophone");
                    return v == null ? "none" : v.ToString();
                }
            }
            catch {}
            return "err";
        }

        private static string ReadConsent(string path)
        {
            try
            {
                using (var k = Microsoft.Win32.Registry.CurrentUser.OpenSubKey(path, false))
                {
                    var v = ((k == null ? null : k.GetValue("Value") as string) ?? "");
                    if (v.Equals("Allow", StringComparison.OrdinalIgnoreCase)) return "on";
                    if (v.Equals("Deny", StringComparison.OrdinalIgnoreCase)) return "off";
                }
            }
            catch {}
            return "unknown";
        }

        private string MicConsent()
        {

            var a = ReadConsent(MicKey);
            var b = ReadConsent(MicKeyNp);
            if (a == "off" || b == "off") return "off";
            if (a == "on" || b == "on") return "on";
            return "unknown";
        }

        private static void WriteConsent(string path, string val)
        {
            using (var k = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(path))
            {
                if (k != null) k.SetValue("Value", val, Microsoft.Win32.RegistryValueKind.String);
            }
        }

        private string MicEnable()
        {
            try { WriteConsent(MicKey, "Allow"); } catch {}
            try { WriteConsent(MicKeyNp, "Allow"); } catch {}

            try
            {
                using (var k = Microsoft.Win32.Registry.CurrentUser.CreateSubKey(Wv2PolicyKey))
                {
                    if (k != null) k.SetValue("DefaultMicSetting", 1, Microsoft.Win32.RegistryValueKind.DWord);
                }
            }
            catch {}
            return MicConsent();
        }
        private void OnCoreReady(object sender, CoreWebView2InitializationCompletedEventArgs e)
        {
            if (!e.IsSuccess)
            {
                Fail("WebView2 init failed: " + e.InitializationException.Message);
                return;
            }



            try
            {
                web.CoreWebView2.PermissionRequested += (s2, pe) =>
                {
                    try
                    {
                        if (pe.PermissionKind == CoreWebView2PermissionKind.Microphone)
                            pe.State = CoreWebView2PermissionState.Allow;
                    }
                    catch {}
                };
            }
            catch {}



            try
            {
                web.CoreWebView2.WebMessageReceived += (s2, me) =>
                {
                    try
                    {
                        string msg = null;
                        try { msg = me.TryGetWebMessageAsString(); } catch {}
                        if (string.IsNullOrEmpty(msg))
                        {
                            try { msg = me.WebMessageAsJson; } catch {}
                        }
                        if (msg == "open-mic-settings")
                        {
                            System.Diagnostics.Process.Start("ms-settings:privacy-microphone");
                            return;
                        }
                        if (msg != null && msg.Contains("\"overlay-update\""))
                        {
                            try
                            {
                                bool joined = msg.Contains("\"joined\":true");
                                bool muted = msg.Contains("\"muted\":true");
                                bool deafened = msg.Contains("\"deafened\":true");
                                bool speaking = msg.Contains("\"speaking\":true");
                                string room = "vc(beta)";
                                var matchR = Regex.Match(msg, "\"room\"\\s*:\\s*\"([^\"]+)\"");
                                if (matchR.Success) room = matchR.Groups[1].Value;
                                int count = 1;
                                var matchC = Regex.Match(msg, "\"count\"\\s*:\\s*([0-9]+)");
                                if (matchC.Success) int.TryParse(matchC.Groups[1].Value, out count);

                                if (voiceOverlay != null && !voiceOverlay.IsDisposed)
                                {
                                    voiceOverlay.UpdateOverlayState(joined, room, muted, deafened, speaking, count);
                                }
                            }
                            catch {}
                            return;
                        }
                        if (msg != null && msg.Contains("\"overlay-show\""))
                        {
                            try
                            {
                                if (voiceOverlay != null && !voiceOverlay.IsDisposed)
                                {
                                    voiceOverlay.UpdateOverlayState(true, "vc(beta)", false, false, false, 1);
                                }
                            }
                            catch {}
                            return;
                        }
                        if (msg != null && msg.Contains("\"overlay-hide\""))
                        {
                            try
                            {
                                if (voiceOverlay != null && !voiceOverlay.IsDisposed)
                                {
                                    voiceOverlay.HideOverlay();
                                }
                            }
                            catch {}
                            return;
                        }
                        if (msg != null && msg.Contains("\"notify\""))
                        {
                            try
                            {
                                string t = "MoonStomper";
                                string m = "";
                                var matchT = Regex.Match(msg, "\"title\"\\s*:\\s*\"([^\"]+)\"");
                                if (matchT.Success) t = matchT.Groups[1].Value;
                                var matchM = Regex.Match(msg, "\"message\"\\s*:\\s*\"([^\"]+)\"");
                                if (matchM.Success) m = matchM.Groups[1].Value;

                                pendingNotifyLink = "null";
                                var matchL = Regex.Match(msg, "\"deepLink\"\\s*:\\s*(\\{[^}]*\\}|null)");
                                if (matchL.Success) pendingNotifyLink = matchL.Groups[1].Value;
                                LogNotify("hit tray=" + (tray != null)
                                    + " visible=" + (tray != null && tray.Visible)
                                    + " icon=" + (tray != null && tray.Icon != null)
                                    + " title=" + t + " body=" + m);
                                if (tray != null)
                                {
                                    tray.ShowBalloonTip(3000, t, m, ToolTipIcon.Info);
                                    LogNotify("ShowBalloonTip returned");
                                }
                            }
                            catch (Exception ex) { LogNotify("EX " + ex.GetType().Name + ": " + ex.Message); }
                            return;
                        }
                        if (msg != null && msg.Contains("\"settings-get\""))
                        {
                            ReplySettings();
                            return;
                        }
                        if (msg != null && msg.Contains("\"diag-get\""))
                        {
                            web.CoreWebView2.PostWebMessageAsJson(
                                "{\"type\":\"diag\",\"wipe\":\"" + diagWipe + "\""
                                + ",\"dirty\":" + (diagDirty ? "true" : "false")
                                + ",\"top\":\"" + ReadConsent(MicKey)
                                + "\",\"np\":\"" + ReadConsent(MicKeyNp)
                                + "\",\"policy\":\"" + PolicyMic()
                                + "\",\"gpo\":\"" + GpoMic() + "\"}");
                            return;
                        }
                        if (msg != null && msg.Contains("\"settings-set\""))
                        {
                            bool on = msg.Contains("\"autoStart\":true");
                            SetAutoStart(on);
                            ReplySettings();
                            return;
                        }
                        if (msg != null && msg.Contains("\"mic-state\""))
                        {
                            try
                            {
                                web.CoreWebView2.PostWebMessageAsJson(
                                    "{\"type\":\"mic\",\"micOs\":\"" + MicConsent() + "\"}");
                            }
                            catch {}
                            return;
                        }
                        if (msg != null && msg.Contains("\"mic-enable\""))
                        {
                            string st = MicEnable();
                            try
                            {
                                web.CoreWebView2.PostWebMessageAsJson(
                                    "{\"type\":\"mic\",\"micOs\":\"" + st + "\",\"enabled\":" + (st == "on" ? "true" : "false") + "}");
                            }
                            catch {}
                        }
                        if (msg != null && msg.Contains("\"update-now\""))
                        {
                            allowClose = true;
                            if (AppUpdater.PerformUpdate(candidates))
                            {
                                Application.Exit();
                            }
                            return;
                        }
                    }
                    catch {}
                };
            }
            catch {}
            NavigateCurrent();
        }

        private void NavigateCurrent()
        {
            loaded = false;
            var b = candidates[candidateIdx];


            web.CoreWebView2.Navigate(
                b.Contains("?") || b.EndsWith(".html", StringComparison.OrdinalIgnoreCase)
                    ? b
                    : b + "/beta/shell.html");
        }

        private void OnNavigationCompleted(object sender, CoreWebView2NavigationCompletedEventArgs e)
        {
            if (e.IsSuccess)
            {
                loaded = true;
                return;
            }

            candidateIdx++;
            if (candidateIdx < candidates.Length)
            {
                NavigateCurrent();
                return;
            }
            Fail("No MoonStomper host reachable. Check connection and reopen.");
        }

        private void Fail(string message)
        {
            if (loaded) return;
            web.NavigateToString("<html><body style=\"background:#0d1117;color:#e6edf3;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh\"><div><h2>MoonStomper Chat</h2><p>" +
                System.Net.WebUtility.HtmlEncode(message) + "</p></div></body></html>");
        }

        public void ShowAndActivate()
        {
            if (InvokeRequired)
            {
                BeginInvoke(new Action(ShowAndActivate));
                return;
            }
            Show();
            if (WindowState == FormWindowState.Minimized)
            {
                WindowState = FormWindowState.Normal;
            }
            Activate();
            BringToFront();
        }

        public void SendOverlayCommand(string action)
        {
            try
            {
                if (web != null && web.CoreWebView2 != null)
                {
                    string json = "{\"type\":\"overlay-cmd\",\"action\":\"" + action + "\"}";
                    web.CoreWebView2.PostWebMessageAsJson(json);
                }
            }
            catch {}
        }
    }

    public class VoiceOverlayForm : Form
    {
        private readonly ChatForm chatForm;
        private Label lblDrag;
        private Panel pnlDot;
        private Label lblRoom;
        private Button btnMute;
        private Button btnDeafen;
        private Button btnOpen;
        private Button btnLeave;

        private bool isSpeaking = false;
        private bool isMuted = false;
        private bool isDeafened = false;
        private string roomName = "vc(beta)";
        private int memberCount = 1;

        [DllImport("user32.dll")]
        public static extern bool ReleaseCapture();
        [DllImport("user32.dll")]
        public static extern int SendMessage(IntPtr hWnd, int Msg, int wParam, int lParam);
        public const int WM_NCLBUTTONDOWN = 0xA1;
        public const int HT_CAPTION = 0x2;

        [DllImport("Gdi32.dll", EntryPoint = "CreateRoundRectRgn")]
        private static extern IntPtr CreateRoundRectRgn
        (
            int nLeftRect,
            int nTopRect,
            int nRightRect,
            int nBottomRect,
            int nWidthEllipse,
            int nHeightEllipse
        );
        [DllImport("gdi32.dll", EntryPoint = "DeleteObject")]
        private static extern bool DeleteObject(IntPtr hObject);

        public VoiceOverlayForm(ChatForm parent)
        {
            chatForm = parent;



            AutoScaleMode = AutoScaleMode.Dpi;
            FormBorderStyle = FormBorderStyle.None;
            ShowInTaskbar = false;
            TopMost = true;
            StartPosition = FormStartPosition.Manual;
            Size = new Size(330, 48);
            BackColor = Color.FromArgb(17, 18, 22);
            DoubleBuffered = true;

            InitControls();
            ApplyRoundedRegion();
            LoadSavedPosition();
        }

        protected override bool ShowWithoutActivation
        {
            get { return true; }
        }

        protected override CreateParams CreateParams
        {
            get
            {
                CreateParams cp = base.CreateParams;
                cp.ExStyle |= 0x00000008;
                return cp;
            }
        }

        private void ApplyRoundedRegion()
        {
            try
            {
                IntPtr rgn = CreateRoundRectRgn(0, 0, Width, Height, 24, 24);
                Region = Region.FromHrgn(rgn);
                DeleteObject(rgn);
            }
            catch {}
        }

        private void InitControls()
        {
            lblDrag = new Label();
            lblDrag.Text = "🌙";
            lblDrag.Font = new Font("Segoe UI Emoji", 12f, FontStyle.Regular);
            lblDrag.ForeColor = Color.FromArgb(242, 243, 245);
            lblDrag.BackColor = Color.FromArgb(32, 34, 42);
            lblDrag.Cursor = Cursors.SizeAll;
            lblDrag.Width = 34;
            lblDrag.Height = 34;
            lblDrag.Location = new Point(7, 7);
            lblDrag.TextAlign = ContentAlignment.MiddleCenter;
            lblDrag.MouseDown += OnDragMouseDown;
            try
            {
                IntPtr rgn = CreateRoundRectRgn(0, 0, 34, 34, 18, 18);
                lblDrag.Region = Region.FromHrgn(rgn);
                DeleteObject(rgn);
            }
            catch {}
            Controls.Add(lblDrag);

            pnlDot = new Panel();
            pnlDot.Size = new Size(10, 10);
            pnlDot.Location = new Point(48, 19);
            pnlDot.Cursor = Cursors.SizeAll;
            pnlDot.Paint += OnPaintDot;
            pnlDot.MouseDown += OnDragMouseDown;
            Controls.Add(pnlDot);

            lblRoom = new Label();
            lblRoom.Text = "vc(beta)";
            lblRoom.Font = new Font("Segoe UI", 9.5f, FontStyle.Bold);
            lblRoom.ForeColor = Color.FromArgb(242, 243, 245);
            lblRoom.Location = new Point(62, 0);
            lblRoom.Size = new Size(110, 48);
            lblRoom.TextAlign = ContentAlignment.MiddleLeft;
            lblRoom.Cursor = Cursors.SizeAll;
            lblRoom.MouseDown += OnDragMouseDown;
            Controls.Add(lblRoom);

            btnMute = CreateButton("🎙", new Point(176, 7), (s, e) => chatForm.SendOverlayCommand("toggle-mute"));
            Controls.Add(btnMute);

            btnDeafen = CreateButton("🔊", new Point(214, 7), (s, e) => chatForm.SendOverlayCommand("toggle-deafen"));
            Controls.Add(btnDeafen);

            btnOpen = CreateButton("↗", new Point(252, 7), (s, e) => {
                chatForm.ShowAndActivate();
                chatForm.SendOverlayCommand("open");
            });
            Controls.Add(btnOpen);

            btnLeave = CreateButton("📞", new Point(290, 7), (s, e) => {
                chatForm.SendOverlayCommand("leave");
                HideOverlay();
            });
            btnLeave.ForeColor = Color.White;
            btnLeave.BackColor = Color.FromArgb(218, 55, 60);
            btnLeave.FlatAppearance.MouseOverBackColor = Color.FromArgb(186, 45, 50);
            btnLeave.FlatAppearance.MouseDownBackColor = Color.FromArgb(160, 40, 44);
            Controls.Add(btnLeave);

            MouseDown += OnDragMouseDown;

            try
            {
                ToolTip tt = new ToolTip();
                tt.SetToolTip(lblDrag, "MoonStomper Voice — Drag to move overlay anywhere on screen");
                tt.SetToolTip(btnMute, "Toggle Microphone (Mute/Unmute)");
                tt.SetToolTip(btnDeafen, "Toggle Deafen (Mute Incoming Audio)");
                tt.SetToolTip(btnOpen, "Bring MoonStomper Chat to front");
                tt.SetToolTip(btnLeave, "Disconnect from Voice Channel");
            }
            catch {}
        }

        private Button CreateButton(string text, Point location, EventHandler onClick)
        {
            var btn = new Button();
            btn.Text = text;
            btn.Location = location;
            btn.Size = new Size(34, 34);
            btn.FlatStyle = FlatStyle.Flat;
            btn.FlatAppearance.BorderSize = 0;
            btn.Font = new Font("Segoe UI Emoji", 10.5f, FontStyle.Regular);
            btn.ForeColor = Color.FromArgb(219, 222, 225);
            btn.BackColor = Color.FromArgb(43, 45, 49);
            btn.Cursor = Cursors.Hand;
            btn.FlatAppearance.MouseOverBackColor = Color.FromArgb(59, 62, 69);
            btn.FlatAppearance.MouseDownBackColor = Color.FromArgb(78, 81, 90);
            try
            {
                IntPtr rgn = CreateRoundRectRgn(0, 0, 34, 34, 18, 18);
                btn.Region = Region.FromHrgn(rgn);
                DeleteObject(rgn);
            }
            catch {}
            btn.Click += onClick;
            return btn;
        }

        private void OnDragMouseDown(object sender, MouseEventArgs e)
        {
            if (e.Button == MouseButtons.Left)
            {
                ReleaseCapture();
                SendMessage(Handle, WM_NCLBUTTONDOWN, HT_CAPTION, 0);
                SavePosition();
            }
        }

        protected override void OnLocationChanged(EventArgs e)
        {
            base.OnLocationChanged(e);
            if (Visible)
            {
                SavePosition();
            }
        }

        protected override void OnVisibleChanged(EventArgs e)
        {
            base.OnVisibleChanged(e);
            if (Visible)
            {
                TopMost = true;
            }
        }

        private void OnPaintDot(object sender, PaintEventArgs e)
        {
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            Color c;
            if (isDeafened)
                c = Color.FromArgb(218, 55, 60);
            else if (isMuted)
                c = Color.FromArgb(240, 178, 50);
            else if (isSpeaking)
                c = Color.FromArgb(35, 165, 90);
            else
                c = Color.FromArgb(128, 132, 142);

            if (isSpeaking)
            {
                using (var halo = new SolidBrush(Color.FromArgb(60, 35, 165, 90)))
                {
                    e.Graphics.FillEllipse(halo, 0, 0, 10, 10);
                }
                using (var brush = new SolidBrush(c))
                {
                    e.Graphics.FillEllipse(brush, 1, 1, 8, 8);
                }
            }
            else
            {
                using (var brush = new SolidBrush(c))
                {
                    e.Graphics.FillEllipse(brush, 1, 1, 8, 8);
                }
            }
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            base.OnPaint(e);
            e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
            Color borderColor = isSpeaking ? Color.FromArgb(35, 165, 90) : Color.FromArgb(50, 52, 62);
            int penWidth = isSpeaking ? 2 : 1;
            using (var pen = new Pen(borderColor, penWidth))
            using (var path = GetRoundedRectPath(new Rectangle(1, 1, Width - 3, Height - 3), 22))
            {
                e.Graphics.DrawPath(pen, path);
            }
        }

        private GraphicsPath GetRoundedRectPath(Rectangle rect, int radius)
        {
            GraphicsPath path = new GraphicsPath();
            int d = radius * 2;
            path.AddArc(rect.X, rect.Y, d, d, 180, 90);
            path.AddArc(rect.Right - d, rect.Y, d, d, 270, 90);
            path.AddArc(rect.Right - d, rect.Bottom - d, d, d, 0, 90);
            path.AddArc(rect.X, rect.Bottom - d, d, d, 90, 90);
            path.CloseFigure();
            return path;
        }

        public void UpdateOverlayState(bool joined, string room, bool muted, bool deafened, bool speaking, int count)
        {
            if (InvokeRequired)
            {
                BeginInvoke(new Action<bool, string, bool, bool, bool, int>(UpdateOverlayState), joined, room, muted, deafened, speaking, count);
                return;
            }

            if (!joined)
            {
                HideOverlay();
                return;
            }

            isSpeaking = speaking;
            isMuted = muted;
            isDeafened = deafened;
            roomName = string.IsNullOrEmpty(room) ? "vc(beta)" : room;
            memberCount = count > 0 ? count : 1;

            lblRoom.Text = memberCount > 1 ? (roomName + " (" + memberCount + ")") : roomName;

            if (isMuted)
            {
                btnMute.Text = "🔇";
                btnMute.ForeColor = Color.White;
                btnMute.BackColor = Color.FromArgb(218, 55, 60);
            }
            else
            {
                btnMute.Text = "🎙";
                btnMute.ForeColor = Color.FromArgb(219, 222, 225);
                btnMute.BackColor = Color.FromArgb(43, 45, 49);
            }

            if (isDeafened)
            {
                btnDeafen.Text = "🔕";
                btnDeafen.ForeColor = Color.White;
                btnDeafen.BackColor = Color.FromArgb(218, 55, 60);
            }
            else
            {
                btnDeafen.Text = "🔊";
                btnDeafen.ForeColor = Color.FromArgb(219, 222, 225);
                btnDeafen.BackColor = Color.FromArgb(43, 45, 49);
            }

            pnlDot.Invalidate();
            Invalidate();

            if (!Visible)
            {
                Show();
                TopMost = true;
            }
        }

        public void HideOverlay()
        {
            if (InvokeRequired)
            {
                BeginInvoke(new Action(HideOverlay));
                return;
            }
            Hide();
        }

        private string PosFile()
        {
            try
            {
                var dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "MoonStomperChat");
                Directory.CreateDirectory(dataDir);
                return Path.Combine(dataDir, "overlay_pos.txt");
            }
            catch { return null; }
        }

        private void SavePosition()
        {
            try
            {
                var f = PosFile();
                if (f != null)
                {
                    File.WriteAllText(f, Location.X + "," + Location.Y);
                }
            }
            catch {}
        }

        private void LoadSavedPosition()
        {
            try
            {
                var f = PosFile();
                if (f != null && File.Exists(f))
                {
                    var parts = File.ReadAllText(f).Trim().Split(',');
                    if (parts.Length == 2)
                    {
                        int x = int.Parse(parts[0]);
                        int y = int.Parse(parts[1]);
                        var pt = new Point(x, y);
                        foreach (var scr in Screen.AllScreens)
                        {
                            if (scr.WorkingArea.Contains(pt))
                            {
                                Location = pt;
                                return;
                            }
                        }
                    }
                }
            }
            catch {}

            try
            {
                var wa = Screen.PrimaryScreen.WorkingArea;
                Location = new Point(wa.Right - Width - 32, wa.Bottom - Height - 64);
            }
            catch {}
        }
    }

    static class Program
    {
        [STAThread]
        static void Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            AppUpdater.InitSecurityProtocol();
            var hosts = (args.Length > 0 && args[0].StartsWith("http", StringComparison.OrdinalIgnoreCase))
                ? args.Concat(ChatForm.BakedHosts).Distinct().ToArray()
                : ChatForm.BakedHosts;

            if (AppUpdater.CheckAndApply(hosts)) return;
            Application.Run(new ChatForm(args));
        }
    }
}
