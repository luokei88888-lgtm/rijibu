param(
  [string]$ShotRoot = "$env:TEMP\rijibu-shots",
  [string]$Exe = "D:\work\vibecoding\rijibu\src-tauri\target\release\rijibu.exe",
  [string]$ShotScript = "D:\work\vibecoding\rijibu\scripts\shot-window.ps1"
)

Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName UIAutomationClient
Add-Type @"
using System;
using System.Runtime.InteropServices;
public class WinPos2 {
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr h, int x, int y, int cx, int cy, uint flags);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT r);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint flags, uint dx, uint dy, uint data, UIntPtr extra);
  public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
}
"@

function Get-RijibuMain {
  $best = $null
  $bestA = 0
  foreach ($pr in @(Get-Process rijibu -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne [IntPtr]::Zero })) {
    $r = New-Object WinPos2+RECT
    [WinPos2]::GetWindowRect($pr.MainWindowHandle, [ref]$r) | Out-Null
    $w = $r.Right - $r.Left
    $h = $r.Bottom - $r.Top
    if (($w * $h) -gt $bestA -and $w -gt 200 -and $h -gt 200) {
      $bestA = $w * $h
      $best = $pr
    }
  }
  return $best
}

function Wait-RijibuMain([int]$Seconds = 25) {
  $deadline = (Get-Date).AddSeconds($Seconds)
  while ((Get-Date) -lt $deadline) {
    $p = Get-RijibuMain
    if ($p) { return $p }
    Start-Sleep -Milliseconds 400
  }
  return $null
}

function Resize-Rijibu([int]$W = 1100, [int]$H = 900) {
  $p = Get-RijibuMain
  if (-not $p) { return $null }
  [WinPos2]::ShowWindow($p.MainWindowHandle, 9) | Out-Null
  [WinPos2]::SetWindowPos($p.MainWindowHandle, [IntPtr]::Zero, 80, 40, $W, $H, 0x0004) | Out-Null
  [WinPos2]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
  Start-Sleep -Milliseconds 600
  return $p
}

function Invoke-Named([string]$Name) {
  $p = Get-RijibuMain
  if (-not $p) { Write-Output "NO_WINDOW_FOR $Name"; return $false }
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)
  $cond = New-Object System.Windows.Automation.PropertyCondition(([System.Windows.Automation.AutomationElement]::NameProperty), $Name)
  $el = $root.FindFirst([System.Windows.Automation.TreeScope]::Descendants, $cond)
  if ($el) {
    try {
      $pat = $el.GetCurrentPattern([System.Windows.Automation.InvokePattern]::Pattern)
      $pat.Invoke()
      Write-Output "INVOKED $Name"
      return $true
    } catch {
      Write-Output ("INVOKE_FAIL " + $Name + " " + $_)
    }
  } else {
    Write-Output "UIA_MISS $Name"
  }
  return $false
}

function Click-Client([int]$X, [int]$Y) {
  $p = Get-RijibuMain
  if (-not $p) { return }
  $r = New-Object WinPos2+RECT
  [WinPos2]::GetWindowRect($p.MainWindowHandle, [ref]$r) | Out-Null
  $sx = $r.Left + $X
  $sy = $r.Top + $Y
  [WinPos2]::SetForegroundWindow($p.MainWindowHandle) | Out-Null
  Start-Sleep -Milliseconds 200
  [WinPos2]::SetCursorPos($sx, $sy) | Out-Null
  [WinPos2]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)
  [WinPos2]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
}

function Shot([string]$Name) {
  New-Item -ItemType Directory -Force -Path $ShotRoot | Out-Null
  $out = Join-Path $ShotRoot $Name
  & $ShotScript -OutPath $out
}

# exported implicitly when dotted
