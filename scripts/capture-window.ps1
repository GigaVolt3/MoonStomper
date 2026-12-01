Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinCapture {
  [StructLayout(LayoutKind.Sequential)]
  public struct RECT { public int Left, Top, Right, Bottom; }
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr h, IntPtr hdc, uint flags);
}
"@
$proc = Get-Process moonstomper_app -ErrorAction SilentlyContinue | Select-Object -First 1
if ($null -eq $proc -or $proc.MainWindowHandle -eq 0) { Write-Output "NO_WINDOW"; exit 1 }
$h = $proc.MainWindowHandle
$r = New-Object WinCapture+RECT
[void][WinCapture]::GetWindowRect($h, [ref]$r)
$w = $r.Right - $r.Left
$hgt = $r.Bottom - $r.Top
Write-Output "RECT=$($r.Left),$($r.Top),$w,$hgt"
$bmp = New-Object System.Drawing.Bitmap($w, $hgt)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$hdc = $g.GetHdc()
$ok = [WinCapture]::PrintWindow($h, $hdc, 2)
$g.ReleaseHdc($hdc)
$g.Dispose()
Write-Output "PRINT_OK=$ok"
$bmp.Save("C:\discordbot\moonstomper_app\desktop-window-capture.png", [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
