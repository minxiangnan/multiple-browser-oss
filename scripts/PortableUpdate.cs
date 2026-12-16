using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Security.Cryptography;
using System.Threading;

class PortableUpdate {
    const string Browser = "Multi Browser.exe";

    static void Extract(string zip, string expected, string version, string stage) {
        using (var stream = File.OpenRead(zip)) {
            using (var hash = SHA512.Create()) {
                if (Convert.ToBase64String(hash.ComputeHash(stream)) != expected)
                    throw new InvalidDataException("Checksum mismatch");
            }
            stream.Position = 0;
            using (var archive = new ZipArchive(stream)) {
                foreach (var entry in archive.Entries) {
                    string name = entry.FullName.Replace('/', Path.DirectorySeparatorChar);
                    if (name.Contains(":") || Path.IsPathRooted(name) || name.Contains(".."))
                        throw new InvalidDataException("Invalid path");
                    string file = Path.GetFullPath(Path.Combine(stage, name));
                    if (!file.StartsWith(stage + "\\", StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("Invalid destination");
                    if (entry.Name.Length == 0 || name.EndsWith("\\")) continue;
                    Directory.CreateDirectory(Path.GetDirectoryName(file));
                    entry.ExtractToFile(file);
                }
            }
        }
        if (!File.Exists(Path.Combine(stage, Browser)) || !File.Exists(Path.Combine(stage, @"resources\app.asar")) ||
            File.ReadAllText(Path.Combine(stage, @"resources\portable.version")) != version)
            throw new InvalidDataException("Incomplete portable build");
    }

    static void Move(string source, string target) {
        for (int attempt = 0; ; attempt++) {
            try { File.Move(source, target); return; }
            catch (IOException) {
                if (attempt >= 30) throw;
                Thread.Sleep(200);
            }
        }
    }

    static void Restart(string root, string profile) {
        Process.Start(new ProcessStartInfo(Path.Combine(root, Browser), "--user-data-dir=\"" + profile + "\"") {
            WorkingDirectory = root, UseShellExecute = false
        });
    }

    static int Main(string[] args) {
        if (args.Length != 6) return 1;
        string root = Path.GetFullPath(args[0]), profile = args[1];
        string work = Path.Combine(root, ".mb-update-" + Guid.NewGuid().ToString("N"));
        string stage = Path.Combine(work, "new"), backup = Path.Combine(work, "backup");
        var undo = new Stack<Action>();
        bool closed = false;
        try {
            using (var parent = Process.GetProcessById(int.Parse(args[2]))) {
                if (parent.Handle == IntPtr.Zero) return 1;
                Extract(args[3], args[4], args[5], stage);
                Console.WriteLine("READY");
                Console.Out.Flush();
                if (Console.ReadLine() != "APPLY" || !parent.WaitForExit(60000)) {
                    Directory.Delete(work, true);
                    return 2;
                }
            }
            closed = true;
            foreach (string file in Directory.GetFiles(stage, "*", SearchOption.AllDirectories)) {
                string relative = file.Substring(stage.Length + 1);
                string target = Path.Combine(root, relative), saved = Path.Combine(backup, relative);
                for (var dir = new DirectoryInfo(Path.GetDirectoryName(target)); dir.FullName != root; dir = dir.Parent) {
                    if (dir.Exists && (dir.Attributes & FileAttributes.ReparsePoint) != 0)
                        throw new IOException("Unexpected directory link");
                }
                Directory.CreateDirectory(Path.GetDirectoryName(target));
                if (File.Exists(target)) {
                    Directory.CreateDirectory(Path.GetDirectoryName(saved));
                    Move(target, saved);
                    undo.Push(() => Move(saved, target));
                }
                Move(file, target);
                undo.Push(() => Move(target, file));
            }
            Restart(root, profile);
        } catch (Exception error) {
            while (undo.Count != 0) undo.Pop()();
            if (closed) {
                File.WriteAllText(Path.Combine(root, ".mb-update-error"), error.ToString());
                Restart(root, profile);
            }
            if (Directory.Exists(work)) Directory.Delete(work, true);
            return 1;
        }
        Directory.Delete(work, true);
        return 0;
    }
}
