' Starts Glass Player without a console window.
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
electron = here & "\node_modules\electron\dist\electron.exe"
If fso.FileExists(electron) Then
  Set sh = CreateObject("WScript.Shell")
  sh.Run """" & electron & """ """ & here & """", 0, False
Else
  MsgBox "Some parts of Glass Player are missing here." & vbCrLf & vbCrLf & _
    "Did you open this from inside the ZIP? Right-click the ZIP, choose Extract All, and start it from the folder that comes out." & vbCrLf & vbCrLf & _
    "Did you download it with the green Code button? That's the source code. The ready-made download is on the same page, under Releases: Glass-Player-Merged-Windows.zip" & vbCrLf & vbCrLf & _
    "To run it from the source instead, see the end of the README.", vbInformation, "Glass Player"
End If
