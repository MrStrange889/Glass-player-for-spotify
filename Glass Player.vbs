' Starts Glass Player without a console window.
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
Set sh = CreateObject("WScript.Shell")
sh.Run """" & here & "\node_modules\electron\dist\electron.exe"" """ & here & """", 0, False
