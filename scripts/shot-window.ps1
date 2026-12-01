param([string]$OutPath)
Add-Type -AssemblyName System.Drawing
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class NativeWin2 {
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool PrintWindow(IntPtr hWnd, IntPtr hdcBlt, uint nFlags);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
}
"@
if (-not $OutPath) { Write-Output "need output path"; exit 1 }
$proc = Get-Process rijibu -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero } | Select-Object -First 1
if (-not $proc) { Write-Output "NO_WINDOW"; exit 2 }
$target = $proc.MainWindowHandle
$rect = New-Object NativeWin2+RECT
[NativeWin2]::GetWindowRect($target, [ref]$rect) | Out-Null
[NativeWin2]::ShowWindow($target, 9) | Out-Null
[NativeWin2]::SetForegroundWindow($target) | Out-Null
Start-Sleep -Milliseconds 500
$w = $rect.Right - $rect.Left
$h = $rect.Bottom - $rect.Top
Write-Output ("HWND size=" + $w + "x" + $h)
$bmp = New-Object System.Drawing.Bitmap $w, $h
$g = [System.Drawing.Graphics]::FromImage($bmp)
$hdc = $g.GetHdc()
$ok = [NativeWin2]::PrintWindow($target, $hdc, 2)
$g.ReleaseHdc($hdc)
if (-not $ok) {
  $size = New-Object System.Drawing.Size $w, $h
  $g.CopyFromScreen($rect.Left, $rect.Top, 0, 0, $size)
  Write-Output "fallback CopyFromScreen"
} else {
  Write-Output "PrintWindow ok"
}
$bmp.Save($OutPath, [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose()
$bmp.Dispose()
Write-Output ("SAVED " + $OutPath)
