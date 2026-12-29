// Windows desktop bridge. No SDK DLL or background service is installed by Resources.
using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Com = System.Runtime.InteropServices.ComTypes;

internal sealed class Desktop : NativeWindow {
    [StructLayout(LayoutKind.Sequential)]
    struct CopyData { public IntPtr tag; public int length; public IntPtr data; }
    [DllImport("user32", CharSet=CharSet.Unicode)]
    static extern IntPtr FindWindow(string name, string title);
    [DllImport("user32")]
    static extern IntPtr SendMessageTimeout(IntPtr target, int msg, IntPtr wp, IntPtr lp, int flags, int ms, out IntPtr result);
    [DllImport("user32")] static extern uint GetClipboardSequenceNumber();
    [DllImport("ole32")] static extern int OleSetClipboard(Com.IDataObject data);
    [DllImport("ole32")] static extern int OleIsCurrentClipboard(Com.IDataObject data);
    public const string Key="SherlockNolan.Resources.Files.v1";
    static readonly Encoding Utf8=new UTF8Encoding(false);
    public static string Encode(string value) {return Convert.ToBase64String(Utf8.GetBytes(value));}
    public static string Decode(string value) {return Utf8.GetString(Convert.FromBase64String(value));}
    bool replied;
    int cookie;
    // voidtools Everything IPC v1, Unicode. Offsets refer to the start of the reply, not the item.
    public void Search(string term, int limit, int offset) {
        var target=FindWindow("EVERYTHING_TASKBAR_NOTIFICATION",null);
        IntPtr loaded;
        if(target==IntPtr.Zero || SendMessageTimeout(target,1024,new IntPtr(401),IntPtr.Zero,2,1000,out loaded)==IntPtr.Zero || loaded==IntPtr.Zero) throw new Exception("Everything unavailable");
        CreateHandle(new CreateParams());
        cookie=Guid.NewGuid().GetHashCode() & 0x7fffffff;
        var stream=new MemoryStream();
        var w=new BinaryWriter(stream);
        w.Write(Handle.ToInt32());w.Write(cookie);w.Write(0);w.Write(offset);w.Write(limit);
        w.Write(Encoding.Unicode.GetBytes(term+"\0"));
        var raw=stream.ToArray();
        var cd=new CopyData { tag=new IntPtr(2),length=raw.Length,data=Marshal.AllocHGlobal(raw.Length) };
        IntPtr ptr=Marshal.AllocHGlobal(Marshal.SizeOf(cd));
        try {
            Marshal.Copy(raw,0,cd.data,raw.Length);Marshal.StructureToPtr(cd,ptr,false);
            IntPtr ack;
            if(SendMessageTimeout(target,74,Handle,ptr,2,2000,out ack)==IntPtr.Zero) throw new Exception("IPC unavailable");
            var timer=new Timer { Interval=2500 };
            timer.Tick+=delegate { Application.ExitThread(); };
            timer.Start(); if(!replied)Application.Run(); timer.Dispose();
            if(!replied)throw new Exception("No response");
        } finally { DestroyHandle();Marshal.FreeHGlobal(ptr);Marshal.FreeHGlobal(cd.data); }
    }
    static string Field(byte[] raw,int i) {
        int off=BitConverter.ToInt32(raw,i), end=off;
        if(off<28 || off>=raw.Length || off%2!=0)throw new InvalidDataException();
        while(end+1<raw.Length && (raw[end]!=0||raw[end+1]!=0))end+=2;
        return Encoding.Unicode.GetString(raw,off,end-off);
    }
    protected override void WndProc(ref Message m) {
        if(m.Msg!=74){base.WndProc(ref m);return;}
        var d=(CopyData)Marshal.PtrToStructure(m.LParam,typeof(CopyData));
        if(d.tag.ToInt64()!=cookie||d.length<28||d.length>64*1024*1024)return;
        byte[] raw=new byte[d.length]; Marshal.Copy(d.data,raw,0,d.length);
        int count=BitConverter.ToInt32(raw,20);
        if(count<0||count>(raw.Length-28)/12)return;
        var lines=new StringBuilder();
        lines.AppendLine(BitConverter.ToUInt32(raw,8).ToString());
        for(int i=0;i<count;i++){
            int pos=28+12*i;
            string file=Path.Combine(Field(raw,pos+8),Field(raw,pos+4));
            lines.Append((raw[pos]&1)!=0?"D":"F").AppendLine(Encode(file));
        }
        Console.Write(lines.ToString());replied=true;m.Result=new IntPtr(1);
        Application.ExitThread();
    }
    [STAThread] static int Main(string[] args){
      Console.OutputEncoding=Utf8;
      try {
        switch(args[0]){
          case "find":new Desktop().Search(Decode(args[1]),int.Parse(args[2]),int.Parse(args[3])); break;
          case "read":
            Console.WriteLine(GetClipboardSequenceNumber());
            if(Clipboard.ContainsData(Key)){
                using(var input=Clipboard.GetData(Key) as Stream) if(input!=null)Console.WriteLine("id "+new StreamReader(input).ReadToEnd().TrimEnd('\0'));
            }else if(Clipboard.ContainsFileDropList())foreach(string p in Clipboard.GetFileDropList())Console.WriteLine("file "+Encode(p));
            break;
          case "local":{
            var paths=new System.Collections.Specialized.StringCollection();
            string line;
            while((line=Console.ReadLine())!=null)paths.Add(Decode(line));
            var data=new DataObject();
            data.SetFileDropList(paths);data.SetData(Key,false,new MemoryStream(Utf8.GetBytes(args[1])));
            Clipboard.SetDataObject(data,true,6,50);break;
          }
          case "remote":{
            Application.OleRequired();var obj=new VirtualFiles(args[1]);Marshal.ThrowExceptionForHR(OleSetClipboard(obj));
            Console.WriteLine("ready");
            var timer=new Timer { Interval=1000 };
            timer.Tick+=delegate { if(OleIsCurrentClipboard(obj)!=0) Application.ExitThread(); };
            timer.Start();Application.Run();GC.KeepAlive(obj);break;
          }
          case "test":{
            var obj=new VirtualFiles("test");
            var format=VirtualFiles.Format("FileGroupDescriptorW",false);
            Com.STGMEDIUM medium;
            obj.GetData(ref format,out medium);
            Console.WriteLine("descriptor "+Marshal.ReadInt32(medium.unionmember));
            format=VirtualFiles.Format("FileContents",true);
            obj.GetData(ref format,out medium);
            var stream=(Com.IStream)Marshal.GetObjectForIUnknown(medium.unionmember);
            var bytes=new byte[4];stream.Read(bytes,4,IntPtr.Zero);Console.WriteLine(Encoding.ASCII.GetString(bytes));break;
          }
          default:return 3;
        }
        return 0;
      }catch(Exception e){Console.Error.WriteLine(e.Message);return 2;}
    }
}

[ComVisible(true)] public sealed class VirtualFiles : Com.IDataObject {
    string key;
    byte[] descriptors;
    readonly List<long> sizes=new List<long>();
    public VirtualFiles(string k){key=k;}
    public static Com.FORMATETC Format(string name,bool file) {
        return new Com.FORMATETC {cfFormat=(short)DataFormats.GetFormat(name).Id,dwAspect=Com.DVASPECT.DVASPECT_CONTENT,lindex=file?0:-1,tymed=file?Com.TYMED.TYMED_ISTREAM:Com.TYMED.TYMED_HGLOBAL};
    }
    static readonly Com.FORMATETC[] formats={Format(Desktop.Key,false),Format("FileGroupDescriptorW",false),Format("FileContents",true),Format("CanIncludeInClipboardHistory",false),Format("CanUploadToCloudClipboard",false)};
    static readonly object sync=new object();
    public static string Request(string cmd){
        lock(sync){Console.WriteLine(cmd);string line=Console.ReadLine();if(line==null||line=="error")throw new IOException();return line;}
    }
    void Describe(){
        if(descriptors!=null)return;
        lock(sync){
            int n=int.Parse(Request("list")); if(n<1||n>100000)throw new IOException();
            var buf=new byte[checked(n*592+4)];Buffer.BlockCopy(BitConverter.GetBytes(n),0,buf,0,4);
            sizes.Clear();
            for(int i=0;i<n;i++){
                string[] entry=Console.ReadLine().Split(' ');
                string name=Desktop.Decode(entry[1]);long size=long.Parse(entry[0]);
                if(name.Length>259)throw new PathTooLongException();
                int off=4+i*592;
                // FD_ATTRIBUTES, FD_FILESIZE, FD_PROGRESSUI
                buf[off]=(byte)(size<0?4:68);buf[off+1]=64;
                buf[off+36]=(byte)(size<0?16:128);
                if(size>=0){
                    Buffer.BlockCopy(BitConverter.GetBytes((uint)(size>>32)),0,buf,off+64,4);
                    Buffer.BlockCopy(BitConverter.GetBytes((uint)size),0,buf,off+68,4);
                }
                Encoding.Unicode.GetBytes(name,0,name.Length,buf,off+72);
                sizes.Add(size);
            }
            descriptors=buf;
        }
    }
    [DllImport("kernel32")] static extern IntPtr GlobalAlloc(uint flags,UIntPtr size);
    public int QueryGetData(ref Com.FORMATETC f){
        foreach(var x in formats)if(f.cfFormat==x.cfFormat && (f.tymed&x.tymed)!=0)return 0;
        return unchecked((int)0x80040064);
    }
    public void GetData(ref Com.FORMATETC f,out Com.STGMEDIUM m){
        m=new Com.STGMEDIUM();Marshal.ThrowExceptionForHR(QueryGetData(ref f));
        if(f.cfFormat==formats[2].cfFormat){
            Describe();
            if(f.lindex<0||f.lindex>=sizes.Count||sizes[f.lindex]<0)throw new COMException("Invalid item",unchecked((int)0x80040068));
            m.tymed=Com.TYMED.TYMED_ISTREAM;
            m.unionmember=Marshal.GetComInterfaceForObject(new Content(f.lindex,sizes[f.lindex]),typeof(Com.IStream));return;
        }
        byte[] bytes=new byte[4];
        if(f.cfFormat==formats[0].cfFormat)bytes=Encoding.ASCII.GetBytes(key+"\0");
        else if(f.cfFormat==formats[1].cfFormat){Describe();bytes=descriptors;}
        m.tymed=Com.TYMED.TYMED_HGLOBAL;
        m.unionmember=GlobalAlloc(0x40,(UIntPtr)bytes.Length);if(m.unionmember==IntPtr.Zero)throw new OutOfMemoryException();
        Marshal.Copy(bytes,0,m.unionmember,bytes.Length);
    }
    [DllImport("shell32")] static extern int SHCreateStdEnumFmtEtc(uint n,[In]Com.FORMATETC[] f,out Com.IEnumFORMATETC e);
    public Com.IEnumFORMATETC EnumFormatEtc(Com.DATADIR d){Com.IEnumFORMATETC e;Marshal.ThrowExceptionForHR(SHCreateStdEnumFmtEtc((uint)formats.Length,formats,out e));return e;}
    public int DAdvise(ref Com.FORMATETC f,Com.ADVF a,Com.IAdviseSink b,out int c){c=0;return unchecked((int)0x80040003);}
    public void DUnadvise(int c){throw new NotSupportedException();}
    public int EnumDAdvise(out Com.IEnumSTATDATA d){d=null;return unchecked((int)0x80040003);}
    public void GetDataHere(ref Com.FORMATETC f,ref Com.STGMEDIUM m){throw new NotSupportedException();}
    public int GetCanonicalFormatEtc(ref Com.FORMATETC f,out Com.FORMATETC o){o=f;o.ptd=IntPtr.Zero;return 0x40130;}
    public void SetData(ref Com.FORMATETC f,ref Com.STGMEDIUM m,bool release){throw new NotSupportedException();}
}
[ComVisible(true)] public sealed class Content : Com.IStream {
    int index;long size,pos;
    public Content(int i,long length){index=i;size=length;}
    public void Read(byte[] buffer,int cb,IntPtr read){
        int n=0;
        while(n<cb && pos<size){
            int count=(int)Math.Min(size-pos,Math.Min(cb-n,786432));
            var data=Convert.FromBase64String(VirtualFiles.Request("read "+index+" "+pos+" "+count));
            if(data.Length!=count)throw new EndOfStreamException();
            Buffer.BlockCopy(data,0,buffer,n,count);n+=count;pos+=count;
        }
        if(read!=IntPtr.Zero)Marshal.WriteInt32(read,n);
    }
    public void Seek(long delta,int origin,IntPtr result){
        long p=checked((origin==0?0:origin==1?pos:size)+delta);
        if(p<0)throw new IOException();pos=p;if(result!=IntPtr.Zero)Marshal.WriteInt64(result,p);
    }
    public void CopyTo(Com.IStream target,long count,IntPtr read,IntPtr written){
        long n=0;var b=new byte[65536];
        while(n<count&&pos<size){int len=(int)Math.Min(b.Length,Math.Min(count-n,size-pos));Read(b,len,IntPtr.Zero);target.Write(b,len,IntPtr.Zero);n+=len;}
        if(read!=IntPtr.Zero)Marshal.WriteInt64(read,n);if(written!=IntPtr.Zero)Marshal.WriteInt64(written,n);
    }
    public void Stat(out Com.STATSTG v,int f){v=new Com.STATSTG{type=2,cbSize=size};}
    public void Clone(out Com.IStream other){other=new Content(index,size){pos=this.pos};}
    public void Commit(int flags){}
    public void Write(byte[] b,int n,IntPtr written){throw new NotSupportedException();}
    public void SetSize(long n){throw new NotSupportedException();}
    public void Revert(){throw new NotSupportedException();}
    public void LockRegion(long a,long b,int c){throw new NotSupportedException();}
    public void UnlockRegion(long a,long b,int c){throw new NotSupportedException();}
}
