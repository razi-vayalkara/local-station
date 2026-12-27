using DevStation.Launcher;
using Microsoft.Win32.SafeHandles;
using System.Runtime.InteropServices;

static void Require(bool condition, string message)
{
    if (!condition) throw new InvalidOperationException(message);
}

int calls = 0;
await RuntimePlacement.MoveWithRetryAsync(() => ++calls == 1 ? 32 : calls == 2 ? 5 : 0, default);
Require(calls == 3, "Transient sharing/access failure was not retried.");

calls = 0;
try
{
    await RuntimePlacement.MoveWithRetryAsync(() => { calls++; return 183; }, default);
    throw new InvalidOperationException("Unexpected collision success.");
}
catch (RuntimePlacementFailure error)
{
    Require(error.NativeError == 183 && calls == 1, "Collision must fail immediately.");
}

calls = 0;
try
{
    await RuntimePlacement.MoveWithRetryAsync(() => { calls++; return 5; }, default);
    throw new InvalidOperationException("Unexpected access success.");
}
catch (RuntimePlacementFailure error)
{
    Require(error.NativeError == 5 && calls == 6, "Persistent denial must fail after bounded retry.");
}

using (var stop = new CancellationTokenSource())
{
    calls = 0;
    try
    {
        await RuntimePlacement.MoveWithRetryAsync(() => { calls++; stop.Cancel(); return 32; }, stop.Token);
        throw new InvalidOperationException("Unexpected success after cancellation.");
    }
    catch (OperationCanceledException)
    {
        Require(calls == 1, "Cancellation must prevent further moves.");
    }
}

string root = Path.Combine(Path.GetTempPath(), "LocalStation-placement-" + Guid.NewGuid().ToString("N"));
Directory.CreateDirectory(root);
try
{
    string source = Path.Combine(root, "source");
    string target = Path.Combine(root, "target");
    File.WriteAllText(source, "original");
    Task move;
    using (var held = new FileStream(source, FileMode.Open, FileAccess.Read, FileShare.Read))
    {
        move = RuntimePlacement.MoveAsync(source, target, default);
        Require(!move.IsCompleted && File.Exists(source) && !File.Exists(target),
            "Move should wait without changing the locked source.");
    }
    await move;
    Require(!File.Exists(source) && File.ReadAllText(target) == "original", "Move did not recover.");
    File.WriteAllText(source, "candidate");
    try
    {
        await RuntimePlacement.MoveAsync(source, target, default);
        throw new InvalidOperationException("Unexpected overwrite.");
    }
    catch (RuntimePlacementFailure)
    {
        Require(File.ReadAllText(source) == "candidate" && File.ReadAllText(target) == "original",
            "Collision must preserve both files.");
    }
    // Retained reinstall moves whole runtime directories, not just individual files.
    // Hold a real directory handle without FILE_SHARE_DELETE beyond the first retry.
    string sourceDirectory = Path.Combine(root, "runtime-source");
    string targetDirectory = Path.Combine(root, "runtime-target");
    Directory.CreateDirectory(sourceDirectory);
    File.WriteAllText(Path.Combine(sourceDirectory, "payload"), "verified runtime");
    using (var held = Native.OpenDirectoryWithoutDeleteShare(sourceDirectory))
    {
        Require(!held.IsInvalid, "Could not lock the runtime directory.");
        move = RuntimePlacement.MoveAsync(sourceDirectory, targetDirectory, default);
        await Task.Delay(250);
        Require(!move.IsCompleted && Directory.Exists(sourceDirectory) && !Directory.Exists(targetDirectory),
            "Locked runtime directory should remain in place while retrying.");
    }
    await move;
    Require(!Directory.Exists(sourceDirectory) && File.ReadAllText(Path.Combine(targetDirectory, "payload")) == "verified runtime",
        "Runtime directory move did not recover after the transient lock.");
    Directory.CreateDirectory(sourceDirectory);
    File.WriteAllText(Path.Combine(sourceDirectory, "payload"), "candidate runtime");
    try
    {
        await RuntimePlacement.MoveAsync(sourceDirectory, targetDirectory, default);
        throw new InvalidOperationException("Unexpected runtime directory overwrite.");
    }
    catch (RuntimePlacementFailure)
    {
        Require(File.ReadAllText(Path.Combine(sourceDirectory, "payload")) == "candidate runtime" &&
            File.ReadAllText(Path.Combine(targetDirectory, "payload")) == "verified runtime",
            "Runtime directory collision must preserve both trees.");
    }
    Console.WriteLine("Runtime placement retry, cancellation, non-replacement and native file/directory locks verified.");
}
finally
{
    File.Delete(Path.Combine(root, "source"));
    File.Delete(Path.Combine(root, "target"));
    foreach (string name in new[] { "runtime-source", "runtime-target" })
    {
        string directory = Path.Combine(root, name);
        if (!Directory.Exists(directory)) continue;
        File.Delete(Path.Combine(directory, "payload"));
        Directory.Delete(directory);
    }
    Directory.Delete(root);
}

internal static class Native
{
    internal static SafeFileHandle OpenDirectoryWithoutDeleteShare(string path) =>
        CreateFileW(path, 0x80000000, 3, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero);

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    private static extern SafeFileHandle CreateFileW(string path, uint access, uint share, IntPtr security,
        uint disposition, uint flags, IntPtr template);
}