param(
  [Parameter(Mandatory = $true)][string]$Action,
  [string]$Path = "/",
  [string]$LocalFile,
  [string]$RemoteFile
)

$ErrorActionPreference = "Stop"
$host_ = "72.61.169.217"
$user = "vaibhav"
$pass = $env:FTP_PASS

function New-FtpRequest([string]$uri, [string]$method) {
  $r = [System.Net.FtpWebRequest]::Create($uri)
  $r.Method = $method
  $r.Credentials = New-Object System.Net.NetworkCredential($user, $pass)
  $r.UsePassive = $false          # Active mode, as instructed
  $r.UseBinary = $true
  $r.KeepAlive = $false
  $r.Timeout = 40000
  $r.ReadWriteTimeout = 120000
  $r.EnableSsl = $false
  return $r
}

switch ($Action) {
  "list" {
    $uri = "ftp://$host_$Path"
    $req = New-FtpRequest $uri ([System.Net.WebRequestMethods+Ftp]::ListDirectoryDetails)
    $resp = $req.GetResponse()
    $sr = New-Object System.IO.StreamReader($resp.GetResponseStream())
    $out = $sr.ReadToEnd()
    $sr.Close(); $resp.Close()
    Write-Output "=== $Path ==="
    Write-Output $out.Trim()
  }
  "upload" {
    if (-not $LocalFile -or -not $RemoteFile) { throw "upload needs -LocalFile and -RemoteFile" }
    $uri = "ftp://$host_$RemoteFile"
    $req = New-FtpRequest $uri ([System.Net.WebRequestMethods+Ftp]::UploadFile)
    $bytes = [System.IO.File]::ReadAllBytes((Resolve-Path $LocalFile))
    $req.ContentLength = $bytes.Length
    $s = $req.GetRequestStream()
    $s.Write($bytes, 0, $bytes.Length)
    $s.Close()
    $resp = $req.GetResponse()
    Write-Output ("uploaded {0} -> {1} [{2}]" -f $LocalFile, $RemoteFile, $resp.StatusDescription.Trim())
    $resp.Close()
  }  "delete" {
    $req = New-FtpRequest "ftp://$host_$Path" ([System.Net.WebRequestMethods+Ftp]::DeleteFile)
    $resp = $req.GetResponse()
    Write-Output ("deleted {0} [{1}]" -f $Path, $resp.StatusDescription.Trim())
    $resp.Close()
  }
  "mkd" {
    $req = New-FtpRequest "ftp://$host_$Path" ([System.Net.WebRequestMethods+Ftp]::MakeDirectory)
    $resp = $req.GetResponse()
    Write-Output ("mkdir {0} [{1}]" -f $Path, $resp.StatusDescription.Trim())
    $resp.Close()
  }
}

