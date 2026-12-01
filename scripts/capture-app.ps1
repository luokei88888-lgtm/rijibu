param(
  [string]$OutPath,
  [int]$Width = 1100,
  [int]$Height = 920,
  [int]$PosX = 40,
  [int]$PosY = 20
)
if (-not $OutPath) { Write-Output "need -OutPath"; exit 1 }
Add-Type -AssemblyName System.Drawing
if (-not ("RijibuCaptureUtil" -as [type])) {
  Add-Type -TypeDefinition @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public class RijibuCaptureUtil {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc lp, IntPtr lParam);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr h, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr hwnd);
  public static readonly IntPtr HWND_TOPMOST = new IntPtr(-1);
  public static readonly IntPtr HWND_NOTOPMOST = new IntPtr(-2);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
  public static IntPtr FindMain() {
    IntPtr found = IntPtr.Zero;
    int best = 0;
    EnumWindows((h, l) => {
      var sb = new StringBuilder(512);
      GetWindowText(h, sb, 512);
      if (sb.ToString() != "\u65E5\u8BB0\u7C3F") return true;
      if (!IsWindowVisible(h)) return true;
      RECT r;
      GetWindowRect(h, out r);
      int a = (r.Right-r.Left)*(r.Bottom-r.Top);
      if (a > best && (r.Right-r.Left) > 200 && (r.Bottom-r.Top) > 200) {
        best = a;
        found = h;
      }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  public static void FocusTop(IntPtr h, int x, int y, int w, int hh) {
    ShowWindow(h, 9);
    SetWindowPos(h, HWND_TOPMOST, x, y, w, hh, 0x0040);
    IntPtr fg = GetForegroundWindow();
    uint pid = 0;
    uint fgTid = GetWindowThreadProcessId(fg, out pid);
    uint ourTid = GetWindowThreadProcessId(h, out pid);
    if (fgTid != ourTid) AttachThreadInput(fgTid, ourTid, true);
    SetForegroundWindow(h);
    if (fgTid != ourTid) AttachThreadInput(fgTid, ourTid, false);
  }
}
"@
}

[void][RijibuCaptureUtil]::SetProcessDPIAware()
$hwnd = [RijibuCaptureUtil]::FindMain()
if ($hwnd -eq [IntPtr]::Zero) { Write-Output "NO_WINDOW"; exit 2 }
[RijibuCaptureUtil]::FocusTop($hwnd, $PosX, $PosY, $Width, $Height)
Start-Sleep -Milliseconds 1200
$r = New-Object RijibuCaptureUtil+RECT
[RijibuCaptureUtil]::GetWindowRect($hwnd, [ref]$r) | Out-Null
$w=$r.Right-$r.Left; $hh=$r.Bottom-$r.Top
if ($w -lt 200 -or $hh -lt 200) { Write-Output "WINDOW_TOO_SMALL ${w}x$hh"; exit 3 }
$bmp = New-Object System.Drawing.Bitmap $w, $hh
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.CopyFromScreen($r.Left, $r.Top, 0, 0, (New-Object System.Drawing.Size $w, $hh))
$dir = Split-Path $OutPath
if ($dir) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
$bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
$opaque=0; $light=0; $dark=0; $n=0
for ($y=0; $y -lt $hh; $y+=16) {
  for ($x=0; $x -lt $w; $x+=16) {
    $c=$bmp.GetPixel($x,$y); $n++
    if ($c.A -gt 200) { $opaque++ }
    $luma=0.3*$c.R + 0.59*$c.G + 0.11*$c.B
    if ($c.A -gt 200 -and $luma -gt 230) { $light++ }
    if ($c.A -gt 200 -and $luma -lt 80) { $dark++ }
  }
}
$dpi = [RijibuCaptureUtil]::GetDpiForWindow($hwnd)
Write-Output ("SAVED $OutPath ${w}x$hh at $($r.Left),$($r.Top) dpi=$dpi bytes=$((Get-Item $OutPath).Length) opaque=$opaque light=$light dark=$dark")
$g.Dispose(); $bmp.Dispose()
