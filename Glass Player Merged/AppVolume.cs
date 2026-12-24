using System;using System.Diagnostics;using System.Runtime.InteropServices;
namespace GlassPlayer {
[ComImport,Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")] class MMDeviceEnumerator {}
[ComImport,Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IMMDeviceEnumerator { [PreserveSig] int EnumAudioEndpoints(int flow,int mask,out IMMDeviceCollection list); }
[ComImport,Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IMMDeviceCollection { [PreserveSig] int GetCount(out int n); [PreserveSig] int Item(int i,out IMMDevice d); }
[ComImport,Guid("D666063F-1587-4E43-81F1-B948E807363F"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IMMDevice { [PreserveSig] int Activate(ref Guid iid,int ctx,IntPtr p,[MarshalAs(UnmanagedType.IUnknown)] out object o); }
[ComImport,Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IAudioSessionManager2 { int a(); int b(); [PreserveSig] int GetSessionEnumerator(out IAudioSessionEnumerator e); }
[ComImport,Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IAudioSessionEnumerator { [PreserveSig] int GetCount(out int n); [PreserveSig] int GetSession(int i,out IAudioSessionControl2 s); }
[ComImport,Guid("BFB7FF88-7239-4FC9-8FA2-07C950BE9C6D"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface IAudioSessionControl2 { int a(); int b(); int c(); int d(); int e(); int f(); int g(); int h(); int i(); int j(); int k(); [PreserveSig] int GetProcessId(out uint pid); }
[ComImport,Guid("87CE5498-68D6-44E5-9215-6DA47EF883D8"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)] interface ISimpleAudioVolume { [PreserveSig] int SetMasterVolume(float v,ref Guid c); [PreserveSig] int GetMasterVolume(out float v); [PreserveSig] int SetMute([MarshalAs(UnmanagedType.Bool)] bool m,ref Guid c); [PreserveSig] int GetMute([MarshalAs(UnmanagedType.Bool)] out bool m); }
public static class AppVolume {
  // Volume of Spotify's own audio sessions (its row in the Windows volume mixer), 0..100, or -1 if it has none yet.
  // set: new volume or -1; mute: 1, 0 or -1 to leave alone. Returns {volume, muted}.
  public static int[] Use(string process,int set,int mute) {
    int vol=-1,muted=0; Guid none=Guid.Empty; Guid iid=typeof(IAudioSessionManager2).GUID;
    var en=(IMMDeviceEnumerator)(object)new MMDeviceEnumerator(); IMMDeviceCollection list; if(en.EnumAudioEndpoints(0,1,out list)!=0) return new[]{-1,0};
    int n; list.GetCount(out n);
    for(int d=0;d<n;d++){ IMMDevice dev; object o; IAudioSessionEnumerator e; if(list.Item(d,out dev)!=0||dev.Activate(ref iid,23,IntPtr.Zero,out o)!=0||((IAudioSessionManager2)o).GetSessionEnumerator(out e)!=0) continue;
      int c; e.GetCount(out c);
      for(int i=0;i<c;i++){ IAudioSessionControl2 s; uint pid; if(e.GetSession(i,out s)!=0) continue; s.GetProcessId(out pid); if(pid==0) continue;
        try { using(var p=Process.GetProcessById((int)pid)) if(!p.ProcessName.Equals(process,StringComparison.OrdinalIgnoreCase)) continue; } catch(ArgumentException) { continue; }
        var v=(ISimpleAudioVolume)s; if(set>=0) v.SetMasterVolume(Math.Min(100,set)/100f,ref none); if(mute>=0) v.SetMute(mute==1,ref none);
        float f; bool m; v.GetMasterVolume(out f); v.GetMute(out m); vol=Math.Max(vol,(int)Math.Round(f*100)); if(m) muted=1; } }
    return new[]{vol,muted};
  } } }