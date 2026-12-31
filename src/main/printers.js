'use strict';
// Consulta as impressoras instaladas. Somente leitura: nada aqui altera impressora ou padrão do Windows.
const { execFile } = require('node:child_process');
const path = require('node:path');

const TIMEOUT_MS = 15000;

const POWERSHELL = path.join(
  process.env.SystemRoot || 'C:\\Windows',
  'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'
);

// Script fixo: nenhum dado do app entra aqui. Cada linha da saída é um JSON completo em UTF-8,
// enviado assim que fica pronto: se o tempo acabar, vale o que já chegou. A impressora padrão vai primeiro.
// Estados "offline": PrinterStatus 7 e o bit 0x80 de PrinterState.
const SCRIPT = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
Add-Type -AssemblyName System.Drawing
$stdout = [Console]::OpenStandardOutput()
function Send-Line($data) {
  $bytes = [System.Text.Encoding]::UTF8.GetBytes((ConvertTo-Json -InputObject $data -Depth 4 -Compress) + [char]10)
  $stdout.Write($bytes, 0, $bytes.Length)
  $stdout.Flush()
}
$default = (New-Object System.Drawing.Printing.PrinterSettings).PrinterName
try {
  Get-CimInstance -ClassName Win32_Printer -Property Name, WorkOffline, PrinterStatus, PrinterState | ForEach-Object {
    $off = [bool]($_.WorkOffline -or $_.PrinterStatus -eq 7 -or ($_.PrinterState -band 0x80))
    Send-Line @{ name = $_.Name; offline = $off; isDefault = ($_.Name -eq $default) }
  }
} catch { }
$names = @([System.Drawing.Printing.PrinterSettings]::InstalledPrinters | Sort-Object { $_ -ne $default })
foreach ($name in $names) {
  try {
    $settings = New-Object System.Drawing.Printing.PrinterSettings
    $settings.PrinterName = $name
    $a4 = $null
    foreach ($size in $settings.PaperSizes) { if ($size.Kind -eq 'A4') { $a4 = $size; break } }
    if ($a4) {
      $page = $settings.DefaultPageSettings
      $page.PaperSize = $a4
      $page.Landscape = $false
      $r = $page.PrintableArea
      Send-Line @{ name = $name; isDefault = ($name -eq $default); area = @{ x = $r.X; y = $r.Y; w = $r.Width; h = $r.Height } }
    }
  } catch { }
}
`;

function runScript() {
  // Um PSModulePath herdado do PowerShell 7 impede o 5.1 de carregar os próprios módulos.
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
  const encoded = Buffer.from(SCRIPT, 'utf16le').toString('base64');
  return new Promise((resolve) => {
    execFile(
      POWERSHELL,
      ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encoded],
      { timeout: TIMEOUT_MS, windowsHide: true, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, env },
      (error, stdout) => {
        if (error) {
          console.error('Consulta de impressoras incompleta:', error.killed ? 'tempo esgotado' : `código ${error.code}`);
        }
        resolve(stdout ?? '');
      }
    );
  });
}

// PrintableArea vem em centésimos de polegada; a folha A4 mede 210 x 297 mm.
function toMargins(area) {
  if (!area) return null;
  const mm = (value) => value * 0.254;
  const round = (value) => Math.max(0, Math.round(value * 10) / 10);
  const margins = {
    top: round(mm(area.y)),
    right: round(210 - mm(area.x + area.w)),
    bottom: round(297 - mm(area.y + area.h)),
    left: round(mm(area.x)),
  };
  // Um driver com resposta absurda não deve bloquear o app.
  const plausible = Object.values(margins).every((value) => Number.isFinite(value) && value < 60);
  return plausible ? margins : null;
}

// Junta as linhas por impressora; a última pode ter sido cortada pelo limite de tempo.
function parse(stdout) {
  const found = new Map();
  for (const line of stdout.split('\n')) {
    if (line.trim() === '') continue;
    try {
      const data = JSON.parse(line);
      found.set(data.name, { offline: false, area: null, ...found.get(data.name), ...data });
    } catch { /* linha incompleta */ }
  }
  return [...found.values()];
}

let running = null;

function query() {
  // Chamadas simultâneas compartilham um único PowerShell.
  running ??= runScript()
    .then(parse)
    .finally(() => { running = null; });
  return running;
}

async function printerDetails() {
  const list = await query();
  return Object.fromEntries(
    list.map((p) => [p.name, { offline: p.offline, margins: toMargins(p.area) }])
  );
}

// O Electron não informa a impressora padrão. O registro responde em milissegundos;
// o PowerShell leva alguns segundos e fica só como reserva.
function defaultFromRegistry(names) {
  const reg = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'reg.exe');
  const key = 'HKCU\\Software\\Microsoft\\Windows NT\\CurrentVersion\\Windows';
  // O reg.exe usa a página de código do console: compara ignorando letras acentuadas.
  const plain = (text) => text.replace(/[^\x20-\x7e]/g, '?');
  return new Promise((resolve) => {
    execFile(
      reg, ['query', key, '/v', 'Device'],
      { timeout: 3000, windowsHide: true, encoding: 'latin1' },
      (error, stdout) => {
        // Valor no formato "nome da impressora,winspool,porta".
        const value = error ? null : /REG_SZ\s+(.*),[^,]*,[^,]*$/m.exec(stdout.replace(/\r/g, ''));
        resolve(value ? names.find((name) => plain(name) === plain(value[1])) : undefined);
      }
    );
  });
}

async function defaultPrinter(names) {
  if (names.length === 0) return undefined;
  const name = await defaultFromRegistry(names);
  return name ?? (await query()).find((p) => p.isDefault)?.name;
}

module.exports = { printerDetails, defaultPrinter };
