' Starts Glass Player without a console window.
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
electron = here & "\node_modules\electron\dist\electron.exe"
If fso.FileExists(electron) Then
  Set sh = CreateObject("WScript.Shell")
  sh.Run """" & electron & """ """ & here & """", 0, False
Else
  MsgBox "Glass Player isn't set up yet. This only has to be done once:" & vbCrLf & vbCrLf & _
    "1. Open a command window in this folder: click the address bar at the top of the folder window, type cmd and press Enter." & vbCrLf & _
    "2. Type  npm install  and press Enter." & vbCrLf & _
    "3. Type  npm start  and press Enter." & vbCrLf & vbCrLf & _
    "After that, this file starts it. The README has the details.", vbInformation, "Glass Player"
End If
