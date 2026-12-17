using System;
using System.Runtime.InteropServices;
internal static class Native
{
    [DllImport("shell32.dll",CharSet=CharSet.Unicode)] internal static extern int SetCurrentProcessExplicitAppUserModelID(string id);
}
internal static class ShortcutIdentity
{
    [StructLayout(LayoutKind.Sequential,Pack=4)] private struct Key { public Guid Format; public uint Id; }
    [StructLayout(LayoutKind.Explicit,Size=24)] private struct Variant {
        [FieldOffset(0)] public ushort Type;
        [FieldOffset(8)] public IntPtr Pointer;
    }
    [ComImport,Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99"),InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface Store {
        void GetCount(out uint c); void GetAt(uint i,out Key key);
        void GetValue(ref Key key,out Variant value); void SetValue(ref Key key,ref Variant value); void Commit();
    }
    [DllImport("shell32.dll",CharSet=CharSet.Unicode,PreserveSig=false)]
    private static extern void SHGetPropertyStoreFromParsingName(string path,IntPtr bind,uint flags,ref Guid iid,[MarshalAs(UnmanagedType.Interface)]out Store store);
    internal static void Set(string path,string appId) {
        Guid iid=new Guid("886D8EEB-8CF2-4446-8D02-CDBA1DBDCF99");
        Store store; SHGetPropertyStoreFromParsingName(path,IntPtr.Zero,2,ref iid,out store);
        Key key=new Key { Format=new Guid("9F4C2855-9F79-4B39-A8D0-E1D42DE1D5F3"),Id=5 };
        Variant value=new Variant { Type=31,Pointer=Marshal.StringToCoTaskMemUni(appId) };
        try {
            store.SetValue(ref key,ref value); store.Commit();
            Variant actual; store.GetValue(ref key,out actual);
            try { if(Marshal.PtrToStringUni(actual.Pointer)!=appId) throw new Exception("Shortcut AppUserModelID mismatch."); }
            finally { Marshal.FreeCoTaskMem(actual.Pointer); }
        } finally { Marshal.FreeCoTaskMem(value.Pointer); Marshal.FinalReleaseComObject(store); }
    }
}
