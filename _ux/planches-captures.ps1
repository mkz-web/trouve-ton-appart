param([string]$D)
$ErrorActionPreference="Stop"; Add-Type -AssemblyName System.Drawing
foreach($l in "a","b","c","d"){ $src="$D/$l/captures"; $out="$D/planches/$l"; New-Item -ItemType Directory -Force $out | Out-Null
 $g=Get-ChildItem $src -Filter *.png | Group-Object { $_.Name -replace '-t\d+\.png$','' }
 foreach($k in $g){ $w=[int](($k.Name -split '-')[-1]); $ech= if($w -eq 360){0.5}elseif($w -eq 768){0.8}else{0.7}; $par= if($w -eq 360){6}elseif($w -eq 768){4}else{3}
  $fs=@($k.Group | Sort-Object Name); $n=0
  for($i=0;$i -lt $fs.Count;$i+=$par){ $n++; $lot=$fs[$i..([Math]::Min($i+$par,$fs.Count)-1)]; $im=@($lot | ForEach-Object { [System.Drawing.Image]::FromFile($_.FullName) })
   $W=[int](($im | ForEach-Object { [int]($_.Width*$ech)+12 } | Measure-Object -Sum).Sum); $H=[int](($im | ForEach-Object { [int]($_.Height*$ech) } | Measure-Object -Maximum).Maximum)+22
   $b=[System.Drawing.Bitmap]::new($W,$H); $c=[System.Drawing.Graphics]::FromImage($b); $c.Clear([System.Drawing.Color]::DimGray); $c.InterpolationMode="HighQualityBicubic"; $x=0; $q=0
   $fo=[System.Drawing.Font]::new("Arial",12); foreach($m in $im){ $c.DrawString($lot[$q].Name,$fo,[System.Drawing.Brushes]::White,[float]$x,[float]1); $c.DrawImage($m,$x,22,[int]($m.Width*$ech),[int]($m.Height*$ech)); $x+=[int]($m.Width*$ech)+12; $q++; $m.Dispose() }
   $c.Dispose(); $b.Save("$out/$($k.Name)-p$n.png"); $b.Dispose() } }
 "$l : $((Get-ChildItem $out).Count) planches, $((Get-ChildItem $src -Filter *.png).Count) tranches" }
